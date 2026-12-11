// POST /api/ms-shared { action: 'add' | 'remove', account_id, kind: 'mailbox'|'calendar', address }
// Every target is PROVEN against Microsoft Graph before it is stored. Microsoft
// only ever grants delegated access to mailboxes/calendars the user can already
// open, so a failing probe means "you don't have access" — not a bug.
const CLIENT_ID = (env.MICROSOFT_CLIENT_ID || '').trim();
const CLIENT_SECRET = (env.MICROSOFT_CLIENT_SECRET || '').trim();
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

if (!CLIENT_ID || !CLIENT_SECRET) {
  return json({ error: 'not_configured', message: 'Microsoft sign-in is not configured yet.' }, 503);
}

const auth = await getAuthContext(request, env);
if (!auth || !auth.userId) return json({ error: 'unauthorized' }, 401);

const action = String(payload.action || 'add').toLowerCase();
const accountId = String(payload.account_id || '').trim();
const kind = String(payload.kind || '').toLowerCase();
const address = String(payload.address || '').trim().toLowerCase();

if (!accountId) return json({ error: 'Missing account_id.' }, 400);
if (kind !== 'mailbox' && kind !== 'calendar') {
  return json({ error: 'kind must be "mailbox" or "calendar".' }, 400);
}
if (!address || !address.includes('@')) {
  return json({ error: 'Enter the full email address of the shared ' + kind + '.' }, 400);
}

const ent = entities(env, auth);
let memberships;
try { memberships = await getEntitlements(request, env); }
catch (error) { console.error('Could not verify Connect-Me Pro access:', error); return json({ error: 'Could not verify your Connect-Me plan. Try again.' }, 503); }
const PRO_PLAN_IDS = ['plan_euOnMSeypfq6R', 'plan_BzyQDHF4GD9mk'];
if (!(memberships || []).some((item) => PRO_PLAN_IDS.includes(item.plan_id) && ['active', 'trialing'].includes(item.status))) return json({ error: 'pro_required', message: 'Shared mailbox and calendar access requires Connect-Me Pro.' }, 403);
const accountRows = await ent.connector_account.filter({ id: accountId });
const account = accountRows && accountRows[0];
if (!account) return json({ error: 'not_connected', message: 'This Microsoft account was not found.' }, 404);
const granted = new Set(String(account.granted_scopes || '').split(/[\s,]+/).filter(Boolean));
const requiredScope = kind === 'mailbox' ? 'Mail.Read.Shared' : 'Calendars.Read.Shared';
if (String(account.account_type || '').toLowerCase() === 'personal') return json({ error: 'work_account_required', message: 'Shared mailbox and shared calendar access is available for work or school Microsoft accounts.' }, 403);
if (!granted.has(requiredScope)) return json({ error: 'scope_required', message: 'Reconnect this work account and approve ' + requiredScope + ' before configuring shared access.' }, 403);

const tokenRows = await ent.graph_token.filter({ account_id: accountId });
const row = tokenRows && tokenRows[0];
if (!row) return json({ error: 'not_connected', message: 'This account has no stored Microsoft token.' }, 404);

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
let settings = (settingsRows && settingsRows[0]) || null;
const mailboxes = parseList(settings && settings.shared_mailboxes);
const calendars = parseList(settings && settings.shared_calendars);

const saveSettings = async (nextMailboxes, nextCalendars) => {
  const body = {
    shared_mailboxes: JSON.stringify(nextMailboxes),
    shared_calendars: JSON.stringify(nextCalendars),
  };
  if (settings) {
    await ent.connector_setting.update(settings.id, body);
  } else {
    settings = await ent.connector_setting.create(body);
  }
};

if (action === 'remove') {
  const nextMailboxes = kind === 'mailbox' ? mailboxes.filter((m) => m.toLowerCase() !== address) : mailboxes;
  const nextCalendars = kind === 'calendar' ? calendars.filter((c) => c.toLowerCase() !== address) : calendars;
  await saveSettings(nextMailboxes, nextCalendars);

  // Drop the rows that belonged to the removed target so the UI never shows
  // data the user just revoked. Only this account's rows are touched.
  const staleEmails = await ent.outlook_email.filter({ account_id: accountId, mailbox: address });
  const staleEvents = await ent.calendar_event.filter({ account_id: accountId, mailbox: address });
  await Promise.all([
    ...(staleEmails || []).map((e) => ent.outlook_email.delete(e.id)),
    ...(staleEvents || []).map((e) => ent.calendar_event.delete(e.id)),
  ]);

  return json({ removed: address, mailboxes: nextMailboxes, calendars: nextCalendars });
}

// ---- add: prove access before saving ----
const MAX_SHARED_TARGETS = 5;
if (kind === 'mailbox' && !mailboxes.some((m) => m.toLowerCase() === address) && mailboxes.length >= MAX_SHARED_TARGETS) {
  return json(
    { error: 'limit_reached', message: 'Connect-Me reads up to ' + MAX_SHARED_TARGETS + ' shared mailboxes per account. Remove one before adding another.' },
    409
  );
}
if (kind === 'calendar' && !calendars.some((c) => c.toLowerCase() === address) && calendars.length >= MAX_SHARED_TARGETS) {
  return json(
    { error: 'limit_reached', message: 'Connect-Me reads up to ' + MAX_SHARED_TARGETS + ' shared calendars per account. Remove one before adding another.' },
    409
  );
}
let verified = false;
let detail = '';

if (kind === 'mailbox') {
  const probe = await fetch(
    `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(address)}/messages?$top=1&$select=id,subject`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (probe.ok) {
    verified = true;
  } else {
    detail = String(probe.status);
    console.error('Shared mailbox probe failed:', probe.status, address);
  }
} else {
  const now = new Date();
  const start = new Date(now.getTime() - 86400000).toISOString();
  const end = new Date(now.getTime() + 7 * 86400000).toISOString();
  const probe = await fetch(
    `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(address)}/calendarView?startDateTime=${encodeURIComponent(start)}&endDateTime=${encodeURIComponent(end)}&$top=1&$select=id,subject`,
    { headers: { Authorization: `Bearer ${accessToken}`, Prefer: 'outlook.timezone="UTC"' } }
  );
  if (probe.ok) {
    verified = true;
  } else {
    detail = String(probe.status);
    console.error('Shared calendar probe failed:', probe.status, address);
  }
}

if (!verified) {
  return json(
    {
      error: 'no_access',
      message:
        kind === 'mailbox'
          ? `Microsoft says ${address} is not a mailbox you can open. In Outlook, confirm it appears under your shared mailboxes (and that you have Full Access or Read permission on it), then try again.`
          : `Microsoft says ${address} is not a calendar you can open. Confirm it is shared with you in Outlook, then try again.`,
      status: detail,
    },
    403
  );
}

const nextMailboxes =
  kind === 'mailbox' && !mailboxes.some((m) => m.toLowerCase() === address)
    ? [...mailboxes, address]
    : mailboxes;
const nextCalendars =
  kind === 'calendar' && !calendars.some((c) => c.toLowerCase() === address)
    ? [...calendars, address]
    : calendars;

await saveSettings(nextMailboxes, nextCalendars);

return json({ added: address, kind, verified: true, mailboxes: nextMailboxes, calendars: nextCalendars });