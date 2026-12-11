// GET /api/ms-connect?email=&type=&scopes= -> { url }
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const CLIENT_ID = (env.MICROSOFT_CLIENT_ID || '').trim();
const CLIENT_SECRET = (env.MICROSOFT_CLIENT_SECRET || '').trim();
if (!CLIENT_ID || !CLIENT_SECRET) return json({ not_configured: true }, 503);
const auth = await getAuthContext(request, env);
if (!auth || !auth.userId) return json({ error: 'Sign in to connect Microsoft.' }, 401);
let memberships;
try { memberships = await getEntitlements(request, env); }
catch (error) {
  console.error('Could not verify Connect-Me Pro access:', error);
  return json({ error: 'Could not verify your Connect-Me plan. Try again.' }, 503);
}
const PRO_PLAN_IDS = ['plan_euOnMSeypfq6R', 'plan_BzyQDHF4GD9mk'];
const hasPro = (memberships || []).some((item) => PRO_PLAN_IDS.includes(item.plan_id) && ['active', 'trialing'].includes(item.status));
const MAX_ACCOUNTS = 5;
const email = String(payload.email || '').trim().toLowerCase();
const accountType = String(payload.type || 'work').toLowerCase() === 'personal' ? 'personal' : 'work';

// Sign-in scopes. These are not switchable: without them there is no connection
// to grant anything else against.
const identityScopes = ['openid', 'profile', 'offline_access', 'User.Read'];
// Everything the permissions page can offer, sorted by who may be granted it.
const proOnlyScopes = ['Mail.Read.Shared', 'Mail.Send.Shared', 'Mail.ReadWrite.Shared', 'Calendars.Read.Shared', 'Calendars.ReadWrite.Shared', 'Mail.Send', 'Mail.ReadWrite', 'Calendars.ReadWrite', 'Files.Read', 'Files.Read.All', 'Files.ReadWrite', 'Chat.Read', 'Chat.Create', 'Chat.ReadWrite', 'Team.ReadBasic.All', 'Channel.ReadBasic.All', 'ChannelMessage.Read.All', 'ChannelMessage.Send', 'Notes.Read', 'Notes.ReadWrite'];
const personalUnsupportedScopes = ['Mail.Read.Shared', 'Mail.Send.Shared', 'Mail.ReadWrite.Shared', 'Calendars.Read.Shared', 'Calendars.ReadWrite.Shared', 'Chat.Read', 'Chat.Create', 'Chat.ReadWrite', 'Team.ReadBasic.All', 'Channel.ReadBasic.All', 'ChannelMessage.Read.All', 'ChannelMessage.Send'];
const defaultsForPlan = [...identityScopes, 'Mail.Read', 'Calendars.Read'];
if (hasPro) defaultsForPlan.push('Files.Read', 'Notes.Read');
if (hasPro && accountType !== 'personal') defaultsForPlan.push('Mail.Read.Shared', 'Calendars.Read.Shared');

const ent = entities(env, auth);
const existing = email ? await ent.connector_account.filter({ email }) : [];
const alreadyConnected = !!(existing && existing.length > 0);
if (!alreadyConnected) {
  const connected = await ent.connector_account.list();
  if ((connected || []).length >= MAX_ACCOUNTS) {
    return json({ error: 'account_limit', message: 'Connect-Me supports up to ' + MAX_ACCOUNTS + ' connected Microsoft accounts. Disconnect one before adding another.' }, 409);
  }
}

const splitScopes = (value) => String(value || '').split(/[\s,]+/).map((item) => item.trim()).filter(Boolean);
const account = existing && existing[0] ? existing[0] : null;
const explicit = splitScopes(payload.scopes);
const savedSelection = account ? splitScopes(account.scope_selection) : [];
const alreadyGranted = account ? splitScopes(account.granted_scopes) : [];

// The selection the user can see switched on is the selection that gets asked
// for. An explicit list from the permissions page wins; otherwise the saved
// selection; otherwise this plan's defaults. Nothing else is added below except
// the sign-in scopes above — a permission the user turned off stays off.
let chosen;
if (explicit.length > 0) chosen = explicit;
else if (savedSelection.length > 0) chosen = savedSelection;
else if (alreadyGranted.length > 0) chosen = [...alreadyGranted, ...defaultsForPlan];
else chosen = defaultsForPlan;

const requested = new Set(identityScopes);
for (const scope of chosen) {
  if (identityScopes.includes(scope)) continue;
  if (accountType === 'personal' && personalUnsupportedScopes.includes(scope)) continue;
  if (proOnlyScopes.includes(scope) && !hasPro) continue;
  requested.add(scope);
}
const requestedScopes = [...requested];
if (requestedScopes.length <= identityScopes.length) {
  return json({ error: 'Turn on at least one permission before reconnecting Microsoft.' }, 400);
}

const rand = new Uint8Array(24);
crypto.getRandomValues(rand);
const nonce = Array.from(rand, (byte) => byte.toString(16).padStart(2, '0')).join('');
const statePayload = { v: 1, n: nonce, e: email, t: accountType, u: String(auth.userId), s: requestedScopes, exp: Date.now() + 10 * 60 * 1000 };
const encode = (value) => {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
};
const stateBody = encode(JSON.stringify(statePayload));
const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(CLIENT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
const signatureBytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(stateBody)));
let signatureBinary = '';
for (const byte of signatureBytes) signatureBinary += String.fromCharCode(byte);
const signature = btoa(signatureBinary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const state = `v1.${stateBody}.${signature}`;
const origin = new URL(request.url).origin;
const params = new URLSearchParams({ client_id: CLIENT_ID, response_type: 'code', redirect_uri: origin + '/ms-callback', response_mode: 'query', scope: requestedScopes.join(' '), prompt: 'consent', state });
if (email) params.set('login_hint', email);
return { url: `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${params.toString()}`, scopes: requestedScopes };