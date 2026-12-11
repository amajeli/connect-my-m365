// GET /api/ms-shared?account_id= -> { mailboxes, calendars, candidates, scopes }
// Returns what is already configured for this account, plus the calendars
// Microsoft says the signed-in user can already open (/me/calendars). Microsoft
// has NO endpoint that enumerates delegated shared MAILBOXES, so those are added
// by address and verified against Graph before they are ever stored.
const CLIENT_ID = (env.MICROSOFT_CLIENT_ID || '').trim();
const CLIENT_SECRET = (env.MICROSOFT_CLIENT_SECRET || '').trim();
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

if (!CLIENT_ID || !CLIENT_SECRET) {
  return json({ error: 'not_configured', message: 'Microsoft sign-in is not configured yet.' }, 503);
}

const auth = await getAuthContext(request, env);
if (!auth || !auth.userId) return json({ error: 'unauthorized' }, 401);

const accountId = String(payload.account_id || '').trim();
if (!accountId) return json({ error: 'Missing account_id.' }, 400);
let memberships;
try { memberships = await getEntitlements(request, env); }
catch (error) { console.error('Could not verify Connect-Me Pro access:', error); return json({ error: 'Could not verify your Connect-Me plan. Try again.' }, 503); }
const PRO_PLAN_IDS = ['plan_euOnMSeypfq6R', 'plan_BzyQDHF4GD9mk'];
if (!(memberships || []).some((item) => PRO_PLAN_IDS.includes(item.plan_id) && ['active', 'trialing'].includes(item.status))) return json({ error: 'pro_required', message: 'Shared mailbox and calendar access requires Connect-Me Pro.' }, 403);

const ent = entities(env, auth);

const tokenRows = await ent.graph_token.filter({ account_id: accountId });
const row = tokenRows && tokenRows[0];
if (!row) return json({ error: 'not_connected', message: 'This account has no stored Microsoft token.' }, 404);
const granted = new Set(String(row.granted_scopes || '').split(/[\s,]+/).filter(Boolean));
if (!granted.has('Mail.Read.Shared') && !granted.has('Calendars.Read.Shared')) return json({ error: 'scope_required', message: 'Reconnect this account and approve the shared mailbox or calendar permission first.' }, 403);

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

let accessToken = await openToken(row.access_token);
const expired = !row.expires_at || new Date(row.expires_at).getTime() < Date.now() + 60000;
if (expired) {
  const refreshToken = await openToken(row.refresh_token);
  if (!refreshToken) return json({ error: 'expired', message: 'The Microsoft session expired. Reconnect the account.' }, 401);
  const refreshResp = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
      scope: String(row.granted_scopes || 'openid profile offline_access User.Read Mail.Read Calendars.Read'),
    }),
  });
  const refreshed = await refreshResp.json().catch(() => ({}));
  if (!refreshResp.ok || !refreshed.access_token) {
    console.error('Microsoft token refresh failed:', JSON.stringify(refreshed));
    return json({ error: 'expired', message: 'The Microsoft session expired. Reconnect the account.' }, 401);
  }
  accessToken = refreshed.access_token;
  await ent.graph_token.update(row.id, {
    access_token: await sealToken(accessToken),
    refresh_token: await sealToken(refreshed.refresh_token || refreshToken),
    expires_at: new Date(Date.now() + (Number(refreshed.expires_in) || 3600) * 1000).toISOString(),
  });
}

const parseList = (raw) => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string') : [];
  } catch {
    return [];
  }
};

const settingsRows = await ent.connector_setting.list();
const settings = (settingsRows && settingsRows[0]) || null;
const mailboxes = parseList(settings && settings.shared_mailboxes);
const calendars = parseList(settings && settings.shared_calendars);

// Calendars the user can already open. Microsoft returns owned AND shared
// calendars here, which makes it a genuine candidate list rather than a guess.
const candidates = [];
try {
  const calResp = await fetch(
    'https://graph.microsoft.com/v1.0/me/calendars?$select=id,name,owner,canEdit,canShare',
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (calResp.ok) {
    const calData = await calResp.json().catch(() => ({}));
    const self = (row.email || '').toLowerCase();
    for (const cal of calData.value || []) {
      const ownerAddress = (cal.owner && cal.owner.address) || '';
      // The user's own primary calendar is already synced — skip it.
      if (!ownerAddress || ownerAddress.toLowerCase() === self) continue;
      candidates.push({
        address: ownerAddress,
        name: cal.name || ownerAddress,
        canEdit: !!cal.canEdit,
      });
    }
  } else {
    console.error('Graph /me/calendars failed:', calResp.status);
  }
} catch (error) {
  console.error('Could not enumerate calendars:', error);
}

// De-duplicate candidates by address (several calendars can share one owner).
const seen = new Set();
const uniqueCandidates = candidates.filter((c) => {
  const key = c.address.toLowerCase();
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
});

const grantedScopes = String(row.granted_scopes || '');
const hasSharedScopes = grantedScopes.includes('Mail.Read.Shared') || grantedScopes.includes('Calendars.Read.Shared');

return json({
  mailboxes,
  calendars,
  candidates: uniqueCandidates,
  has_shared_scopes: hasSharedScopes,
  granted_scopes: grantedScopes,
  max_mailboxes: 5,
  max_calendars: 5,
});