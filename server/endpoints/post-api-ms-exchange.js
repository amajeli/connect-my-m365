// POST /api/ms-exchange { code, state } -> { email, display_name, account_type }
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const CLIENT_ID = (env.MICROSOFT_CLIENT_ID || '').trim();
const CLIENT_SECRET = (env.MICROSOFT_CLIENT_SECRET || '').trim();
if (!CLIENT_ID || !CLIENT_SECRET) return json({ error: 'Microsoft sign-in is not configured yet.' }, 503);
const auth = await getAuthContext(request, env);
if (!auth || !auth.userId) return json({ error: 'Sign in to Connect-Me first.' }, 401);
const code = String(payload.code || '').trim();
const state = String(payload.state || '').trim();
if (!code || !state) return json({ error: 'Missing Microsoft authorization code or state. Start the connection again.' }, 400);
const decodeBase64UrlBytes = (value) => {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized + '='.repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
};
const decodeBase64UrlText = (value) => new TextDecoder().decode(decodeBase64UrlBytes(value));
const parts = state.split('.');
if (parts.length !== 3 || parts[0] !== 'v1') return json({ error: 'Microsoft sign-in state is invalid. Start the connection again.' }, 400);
let stateData;
try {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(CLIENT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const signature = decodeBase64UrlBytes(parts[2]);
  const valid = await crypto.subtle.verify('HMAC', key, signature, new TextEncoder().encode(parts[1]));
  if (!valid) return json({ error: 'Microsoft sign-in state could not be verified. Start the connection again.' }, 400);
  stateData = JSON.parse(decodeBase64UrlText(parts[1]));
} catch (error) {
  console.error('Could not verify Microsoft OAuth state:', error);
  return json({ error: 'Microsoft sign-in state is invalid. Start the connection again.' }, 400);
}
if (stateData.v !== 1 || stateData.u !== String(auth.userId) || !stateData.exp || stateData.exp < Date.now() || !Array.isArray(stateData.s)) return json({ error: 'Microsoft sign-in expired or belongs to another session. Start the connection again.' }, 400);
const requestedScopes = stateData.s.map((scope) => String(scope));
// Every permission the catalog offers is honored here. Only two rules apply:
// a personal account cannot be granted work-only scopes, and any Pro scope in
// the signed state needs an active Pro plan.
const proScopes = ['Mail.Read.Shared', 'Mail.Send.Shared', 'Mail.ReadWrite.Shared', 'Calendars.Read.Shared', 'Calendars.ReadWrite.Shared', 'Mail.Send', 'Mail.ReadWrite', 'Calendars.ReadWrite', 'Files.Read', 'Files.Read.All', 'Files.ReadWrite', 'Chat.Read', 'Team.ReadBasic.All', 'Channel.ReadBasic.All', 'ChannelMessage.Read.All', 'Notes.Read', 'Notes.ReadWrite'];
const personalUnsupportedScopes = ['Mail.Read.Shared', 'Mail.Send.Shared', 'Mail.ReadWrite.Shared', 'Calendars.Read.Shared', 'Calendars.ReadWrite.Shared', 'Chat.Read', 'Team.ReadBasic.All', 'Channel.ReadBasic.All', 'ChannelMessage.Read.All'];
if (stateData.t === 'personal' && requestedScopes.some((scope) => personalUnsupportedScopes.includes(scope))) return json({ error: 'Teams and shared-mailbox permissions are available for work or school Microsoft accounts only. Start the connection again without those scopes.' }, 403);
if (requestedScopes.some((scope) => proScopes.includes(scope))) {
  let memberships;
  try { memberships = await getEntitlements(request, env); }
  catch (error) {
    console.error('Could not recheck Connect-Me Pro access:', error);
    return json({ error: 'Could not verify your Connect-Me plan. Start the connection again later.' }, 503);
  }
  const PRO_PLAN_IDS = ['plan_euOnMSeypfq6R', 'plan_BzyQDHF4GD9mk'];
  const hasPro = (memberships || []).some((item) => PRO_PLAN_IDS.includes(item.plan_id) && ['active', 'trialing'].includes(item.status));
  if (!hasPro) return json({ error: 'Your Pro access changed during sign-in. Reconnect using the permissions available on your current plan.' }, 403);
}
const scopes = requestedScopes.join(' ');
const origin = new URL(request.url).origin;
const tokenResp = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, code, redirect_uri: origin + '/ms-callback', grant_type: 'authorization_code', scope: scopes }) });
const tokenData = await tokenResp.json().catch(() => ({}));
if (!tokenResp.ok || !tokenData.access_token) {
  console.error('Microsoft token exchange failed:', JSON.stringify(tokenData));
  return json({ error: 'Microsoft rejected the sign-in. Check the requested permissions and try connecting again.' }, 502);
}
const meResp = await fetch('https://graph.microsoft.com/v1.0/me?$select=displayName,mail,userPrincipalName', { headers: { Authorization: `Bearer ${tokenData.access_token}` } });
const me = await meResp.json().catch(() => ({}));
if (!meResp.ok) return json({ error: 'Could not read the signed-in Microsoft profile.' }, 502);
const email = String(me.mail || me.userPrincipalName || '').toLowerCase();
if (!email) return json({ error: 'The Microsoft account did not return an email address.' }, 502);
const displayName = me.displayName || email.split('@')[0];
const accountType = stateData.t === 'personal' ? 'personal' : 'work';
const ent = entities(env, auth);
const existing = await ent.connector_account.filter({ email });
let account = existing && existing[0];
if (!account) {
  // Re-check the cap here, not only when the flow starts: the signed state is
  // valid for ten minutes, so several sign-ins can be in flight at once and
  // would otherwise all land above the limit.
  const connected = await ent.connector_account.list();
  if ((connected || []).length >= 5) {
    return json({ error: 'account_limit', message: 'Connect-Me supports up to 5 connected Microsoft accounts. Disconnect one before adding another.' }, 409);
  }
  account = await ent.connector_account.create({ email, display_name: displayName, account_type: accountType, status: 'connected' });
} else {
  await ent.connector_account.update(account.id, { status: 'connected', display_name: displayName, account_type: accountType });
}
const expiresAt = new Date(Date.now() + (Number(tokenData.expires_in) || 3600) * 1000).toISOString();
const grantedScopes = String(tokenData.scope || scopes);
const prior = await ent.graph_token.filter({ account_id: account.id });
// ---- credential vault (AES-256-GCM at rest) ----
// graph_token is a user-scoped entity, so the stored value must be useless on its
// own: a stolen browser session or an XSS bug can read the row, but without the
// server key it is ciphertext. Only this worker can turn it back into a token.
const vaultKey = async () => {
  const secret = String(env.GRAPH_TOKEN_KEY || '').trim();
  if (!secret) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('connect-me:vault:v1:' + secret));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
};
const vaultB64 = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const sealToken = async (value) => {
  const raw = String(value || '');
  if (!raw) return '';
  const key = await vaultKey();
  if (!key) throw new Error('Credential vault is not configured.');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(raw)));
  return ['v1', vaultB64(iv), vaultB64(sealed)].join('.');
};
let sealedAccess;
let sealedRefresh;
try {
  sealedAccess = await sealToken(tokenData.access_token);
  sealedRefresh = await sealToken(tokenData.refresh_token || '');
} catch (error) {
  console.error('Could not seal the Microsoft credentials:', error);
  return json({ error: 'Microsoft sign-in is not configured yet.' }, 503);
}
const tokenRow = { account_id: account.id, email, access_token: sealedAccess, refresh_token: sealedRefresh, expires_at: expiresAt, granted_scopes: grantedScopes };
if (prior && prior[0]) await ent.graph_token.update(prior[0].id, tokenRow);
else await ent.graph_token.create(tokenRow);
// granted_scopes is what Microsoft actually approved; scope_selection is what
// the user asked for. Keeping both means the permissions page shows the true
// grant without losing the selection that produced it.
await ent.connector_account.update(account.id, { granted_scopes: grantedScopes, scope_selection: requestedScopes.join(','), last_sync_at: new Date().toISOString() });
return json({ email, display_name: displayName, account_type: accountType });