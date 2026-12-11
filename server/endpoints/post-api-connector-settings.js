const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const auth = await getAuthContext(request, env);
if (!auth?.userId) return json({ error: 'Sign in to save connector settings.' }, 401);
const ent = entities(env, auth);
const inputFolders = Array.isArray(payload?.folders) ? payload.folders : null;
if (!inputFolders) return json({ error: 'The folder selection must be a list of folder IDs.' }, 400);
if (inputFolders.length > 50) return json({ error: 'Select no more than 50 OneDrive folders.' }, 400);
const clientId = String(env.MICROSOFT_CLIENT_ID || '').trim();
const clientSecret = String(env.MICROSOFT_CLIENT_SECRET || '').trim();
if (inputFolders.length && (!clientId || !clientSecret)) return json({ error: 'Microsoft sign-in is not configured.' }, 503);
const accountCache = new Map();
const tokenCache = new Map();
const driveCache = new Map();
const getAccountToken = async (accountId) => {
  if (tokenCache.has(accountId)) return tokenCache.get(accountId);
  const accountRows = await ent.connector_account.filter({ id: accountId });
  const account = accountRows && accountRows[0];
  if (!account) throw new Error('A selected folder belongs to an account that is not connected to your user.');
  const tokenRows = await ent.graph_token.filter({ account_id: accountId });
  const tokenRow = tokenRows && tokenRows[0];
  if (!tokenRow) throw new Error('Reconnect one of the selected Microsoft accounts before saving folders.');
  const granted = String(account.granted_scopes || tokenRow.granted_scopes || '').split(/[\s,]+/).filter(Boolean);
  if (!granted.some((scope) => ['Files.Read', 'Files.ReadWrite', 'Files.Read.All', 'Files.ReadWrite.All'].includes(scope))) throw new Error('Reconnect the selected account and approve Files.Read or Files.ReadWrite before selecting folders.');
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
    if (!refreshToken) throw new Error('Reconnect a selected Microsoft account; its session has expired.');
    const refresh = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token', scope: granted.join(' ') }) });
    const renewed = await refresh.json().catch(() => ({}));
    if (!refresh.ok || !renewed.access_token) throw new Error('Microsoft could not refresh a selected account. Reconnect it and try again.');
    accessToken = renewed.access_token;
    await ent.graph_token.update(tokenRow.id, { access_token: await sealToken(accessToken), refresh_token: await sealToken(renewed.refresh_token || refreshToken), expires_at: new Date(Date.now() + (Number(renewed.expires_in) || 3600) * 1000).toISOString() });
  }
  const result = { account, accessToken };
  accountCache.set(accountId, account);
  tokenCache.set(accountId, result);
  return result;
};
const graph = async (accessToken, url) => {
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
  const canonicalFolders = [];
  const seen = new Set();
  for (const input of inputFolders) {
    if (!input || typeof input !== 'object') return json({ error: 'A selected folder entry is invalid.' }, 400);
    const accountId = String(input.account_id || '').trim();
    const driveId = String(input.drive_id || '').trim();
    const folderId = String(input.folder_id || '').trim();
    if (!accountId || !driveId || !folderId) return json({ error: 'Each selected folder needs an account ID, drive ID, and folder ID.' }, 400);
    const { accessToken, account } = await getAccountToken(accountId);
    if (!driveCache.has(accountId)) driveCache.set(accountId, await graph(accessToken, 'https://graph.microsoft.com/v1.0/me/drive?$select=id'));
    const drive = driveCache.get(accountId);
    if (String(drive.id || '') !== driveId) return json({ error: `A selected folder is not in ${account.email}’s own OneDrive.` }, 403);
    const item = await graph(accessToken, `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(folderId)}?$select=id,name,folder,parentReference`);
    if (!item.folder || String(item.id || '') !== folderId || String(item.parentReference?.driveId || driveId) !== driveId) return json({ error: 'A selected item is not a folder in the selected account’s OneDrive.' }, 400);
    const key = `${accountId}:${driveId}:${folderId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    canonicalFolders.push({ account_id: accountId, drive_id: driveId, folder_id: folderId, name: String(item.name || input.name || 'OneDrive folder') });
  }
  const focusedOnly = payload?.focused_only === true;
  const approvedSenders = typeof payload?.approved_senders === 'string' ? payload.approved_senders.slice(0, 10000) : '';
  const settingsRows = await ent.connector_setting.list({ orderBy: '-updated_at', limit: 100 });
  const current = settingsRows && settingsRows[0];
  const folderJson = JSON.stringify(canonicalFolders);
  const policySecret = String(env.CONNECTOR_FOLDER_POLICY_SECRET || '');
  if (!policySecret) return json({ error: 'Server folder-policy signing is not configured.' }, 503);
  const signatureKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(policySecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signatureBytes = new Uint8Array(await crypto.subtle.sign('HMAC', signatureKey, new TextEncoder().encode(String(auth.userId) + ':' + folderJson)));
  const folderSignature = Array.from(signatureBytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const values = { focused_only: focusedOnly, approved_senders: approvedSenders, allowed_folders: folderJson, folder_policy_signature: folderSignature };
  if (current) {
    const saved = await ent.connector_setting.update(current.id, values);
    if (!saved) return json({ error: 'Connector settings were not saved. Reload and try again.' }, 409);
  } else {
    await ent.connector_setting.create(values);
  }
  return json({ success: true, folders: canonicalFolders });
} catch (error) {
  console.error('Connector settings save failed:', error);
  const status = error?.status === 401 || error?.status === 403 ? error.status : 400;
  return json({ error: error?.message || 'Could not save connector settings.' }, status);
}