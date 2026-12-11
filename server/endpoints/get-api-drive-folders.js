const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const auth = await getAuthContext(request, env);
if (!auth?.userId) return json({ error: 'Sign in to browse OneDrive folders.' }, 401);
const ent = entities(env, auth);
const params = new URL(request.url).searchParams;
const accountId = String(params.get('account_id') || '').trim();
if (!accountId) return json({ error: 'Choose a connected Microsoft account.' }, 400);
const accountRows = await ent.connector_account.filter({ id: accountId });
const account = accountRows && accountRows[0];
if (!account) return json({ error: 'That account is not connected to your Connect-Me user.' }, 404);
const tokenRows = await ent.graph_token.filter({ account_id: accountId });
const tokenRow = tokenRows && tokenRows[0];
if (!tokenRow) return json({ error: 'Reconnect this Microsoft account to browse folders.' }, 409);
const granted = String(account.granted_scopes || tokenRow.granted_scopes || '').split(/[\s,]+/).filter(Boolean);
if (!granted.some((scope) => ['Files.Read', 'Files.ReadWrite', 'Files.Read.All', 'Files.ReadWrite.All'].includes(scope))) return json({ error: 'This account has no OneDrive read permission. Reconnect it and approve Files.Read or Files.ReadWrite.' }, 403);
const clientId = String(env.MICROSOFT_CLIENT_ID || '').trim();
const clientSecret = String(env.MICROSOFT_CLIENT_SECRET || '').trim();
if (!clientId || !clientSecret) return json({ error: 'Microsoft sign-in is not configured.' }, 503);
// ---- credential vault (AES-256-GCM at rest) ----
const vaultKey = async () => {
  const secret = String(env.GRAPH_TOKEN_KEY || '').trim();
  if (!secret) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('connect-me:vault:v1:' + secret));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
};
const vaultB64 = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const vaultBytes = (value) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4)), (c) => c.charCodeAt(0));
const sealToken = async (value) => {
  const raw = String(value || '');
  if (!raw) return '';
  const key = await vaultKey();
  if (!key) throw new Error('Credential vault is not configured.');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(raw)));
  return ['v1', vaultB64(iv), vaultB64(sealed)].join('.');
};
const openToken = async (value) => {
  const raw = String(value || '');
  if (!raw) return '';
  if (!raw.startsWith('v1.')) return raw;
  const key = await vaultKey();
  if (!key) throw new Error('Credential vault is not configured.');
  const [, iv, sealed] = raw.split('.');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: vaultBytes(iv) }, key, vaultBytes(sealed));
  return new TextDecoder().decode(plain);
};

let accessToken = await openToken(tokenRow.access_token);
if (!tokenRow.expires_at || Date.parse(tokenRow.expires_at) < Date.now() + 60000) {
  const refreshToken = await openToken(tokenRow.refresh_token);
  if (!refreshToken) return json({ error: 'Reconnect this Microsoft account; its session has expired.' }, 401);
  const refresh = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token', scope: granted.join(' ') }) });
  const renewed = await refresh.json().catch(() => ({}));
  if (!refresh.ok || !renewed.access_token) return json({ error: 'Microsoft could not refresh this account. Reconnect it and try again.' }, 401);
  accessToken = renewed.access_token;
  await ent.graph_token.update(tokenRow.id, { access_token: await sealToken(accessToken), refresh_token: await sealToken(renewed.refresh_token || refreshToken), expires_at: new Date(Date.now() + (Number(renewed.expires_in) || 3600) * 1000).toISOString() });
}
const graph = async (url) => {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`Microsoft Graph returned HTTP ${response.status}.`);
    error.status = response.status;
    throw error;
  }
  return data;
};
try {
  const drive = await graph('https://graph.microsoft.com/v1.0/me/drive?$select=id,driveType');
  const driveId = String(drive.id || '');
  if (!driveId) return json({ error: 'Microsoft did not return this account’s OneDrive ID.' }, 502);
  const requestedDriveId = String(params.get('drive_id') || '').trim();
  const folderId = String(params.get('folder_id') || '').trim();
  if (requestedDriveId && requestedDriveId !== driveId) return json({ error: 'That folder does not belong to this account’s OneDrive.' }, 403);
  let expectedPath = '/v1.0/me/drive/root/children';
  if (folderId) {
    const folder = await graph(`https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(folderId)}?$select=id,name,folder,parentReference`);
    if (!folder.folder || String(folder.parentReference?.driveId || driveId) !== driveId) return json({ error: 'Choose a folder from this account’s OneDrive.' }, 400);
    expectedPath = `/v1.0/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(folderId)}/children`;
  }
  const nextLink = String(params.get('next_link') || '');
  let childrenUrl = folderId
    ? `https://graph.microsoft.com${expectedPath}?$top=200&$select=id,name,folder,parentReference`
    : `https://graph.microsoft.com${expectedPath}?$top=200&$select=id,name,folder,parentReference`;
  if (nextLink) {
    let cursor;
    try { cursor = new URL(nextLink); } catch { return json({ error: 'Invalid folder-list cursor.' }, 400); }
    if (cursor.origin !== 'https://graph.microsoft.com' || cursor.pathname !== expectedPath) return json({ error: 'Invalid folder-list cursor.' }, 400);
    childrenUrl = cursor.toString();
  }
  const data = await graph(childrenUrl);
  const folders = (data.value || []).filter((item) => item.folder && item.id).map((item) => ({ id: String(item.id), name: String(item.name || 'Untitled folder'), drive_id: driveId }));
  return json({ drive_id: driveId, folders, next_link: data['@odata.nextLink'] || null });
} catch (error) {
  console.error('OneDrive folder listing failed:', error);
  const status = error?.status === 401 || error?.status === 403 ? error.status : 502;
  return json({ error: status === 403 ? 'Microsoft denied access to this OneDrive. Confirm Files.ReadWrite consent and account access.' : 'Could not load OneDrive folders. Reconnect the account or try again.' }, status);
}