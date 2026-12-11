// POST /api/ms-sync { account_id } -> { emails, events, shared_emails, shared_events, skipped, incremental }
// Pulls mail + calendar from Microsoft Graph into the app's user_scoped entities.
//
// Performance shape:
//  - INCREMENTAL: once an account has synced, only messages newer than the previous
//    sync (with a 5 minute overlap) are requested, instead of re-downloading the
//    same 50 newest messages every time. The first sync backfills the latest 50.
//  - PARALLEL: the user's own mailbox/calendar and every configured shared target
//    are fetched in small waves instead of one after another.
//  - NO DELETE-AND-REWRITE: rows are de-duplicated by a stable key, so a sync only
//    writes what actually changed. Each mailbox is trimmed to its newest rows.
const CLIENT_ID = (env.MICROSOFT_CLIENT_ID || '').trim();
const CLIENT_SECRET = (env.MICROSOFT_CLIENT_SECRET || '').trim();
if (!CLIENT_ID || !CLIENT_SECRET) {
  return new Response(JSON.stringify({ error: 'not_configured', message: 'Microsoft sign-in is not configured yet.' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
}

const auth = await getAuthContext(request, env);
if (!auth || !auth.userId) {
  return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
}
const accountId = (payload.account_id || '').trim();
if (!accountId) {
  return new Response(JSON.stringify({ error: 'Missing account_id.' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
}
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
const ent = entities(env, auth);

const accountRows = await ent.connector_account.filter({ id: accountId });
const account = accountRows && accountRows[0];
if (!account) return json({ error: 'not_connected', message: 'This Microsoft account was not found.' }, 404);

let memberships;
try { memberships = await getEntitlements(request, env); }
catch (error) { console.error('Could not verify Connect-Me Pro access:', error); return json({ error: 'Could not verify your Connect-Me plan. Try again.' }, 503); }
const PRO_PLAN_IDS = ['plan_euOnMSeypfq6R', 'plan_BzyQDHF4GD9mk'];
const hasPro = (memberships || []).some((item) => PRO_PLAN_IDS.includes(item.plan_id) && ['active', 'trialing'].includes(item.status));

const tokenRows = await ent.graph_token.filter({ account_id: accountId });
const row = tokenRows && tokenRows[0];
if (!row) return json({ error: 'not_connected', message: 'This account has no stored Microsoft token.' }, 404);

const proScopes = ['Mail.Read.Shared', 'Calendars.Read.Shared', 'Files.Read', 'Chat.Read', 'Team.ReadBasic.All', 'Channel.ReadBasic.All', 'ChannelMessage.Read.All'];
const workOnlyScopes = ['Chat.Read', 'Mail.Read.Shared', 'Mail.Send.Shared', 'Mail.ReadWrite.Shared', 'Team.ReadBasic.All', 'Channel.ReadBasic.All', 'ChannelMessage.Read.All'];
const selectedScopes = new Set(String(account.granted_scopes || '').split(/[\s,]+/).filter(Boolean));
const personalAccount = String(account.account_type || '').toLowerCase() === 'personal';
// The token row records what Microsoft actually granted. A shared read that the
// account row has not caught up on still counts, so shared targets sync right
// after a reconnect instead of silently syncing nothing.
for (const scope of String(row.granted_scopes || '').split(/[\s,]+/).filter(Boolean)) selectedScopes.add(scope);
const baseReadScopes = ['Mail.Read', 'Calendars.Read'];
const effectiveReadScopes = hasPro ? baseReadScopes.filter((scope) => selectedScopes.has(scope)) : baseReadScopes;
const enabledProScopes = hasPro ? proScopes.filter((scope) => selectedScopes.has(scope) && !(personalAccount && workOnlyScopes.includes(scope))) : [];
const SCOPES = [...new Set(['openid', 'profile', 'offline_access', 'User.Read', 'Mail.Read', 'Calendars.Read', ...enabledProScopes])].join(' ');
// ---- credential vault (AES-256-GCM at rest) ----
// Stored tokens are sealed with a server-only key. Rows saved before the vault
// existed have no "v1." prefix and still read; they are re-sealed the moment
// Microsoft issues a new token.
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
      scope: SCOPES,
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
void effectiveReadScopes;

const graphGet = async (url) => {
  const resp = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}`, Prefer: 'outlook.body-content-type="text"' } });
  if (!resp.ok) throw new Error(`Graph ${resp.status} for ${url}`);
  return resp.json();
};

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
const sharedMailboxes = parseList(settings && settings.shared_mailboxes);
const sharedCalendars = parseList(settings && settings.shared_calendars);
const ownerEmail = (row.email || account.email || '').toLowerCase();

const toIso = (d) => (d && d.dateTime ? new Date(d.dateTime + 'Z').toISOString() : null);
const normalizeDate = (value) => {
  const parsed = Date.parse(value || '');
  return Number.isNaN(parsed) ? String(value || '') : new Date(parsed).toISOString();
};
const emailKey = (receivedAt, subject, mailbox) =>
  [normalizeDate(receivedAt), String(subject || '').slice(0, 200), String(mailbox || '').toLowerCase()].join('|');
const eventKey = (startAt, subject) => [normalizeDate(startAt), String(subject || '').slice(0, 200)].join('|');

// Existing rows: read once, then use as the de-duplication baseline.
const existingEmails = (await ent.outlook_email.filter({ account_id: accountId })) || [];
const existingEvents = (await ent.calendar_event.filter({ account_id: accountId })) || [];
const knownEmailKeys = new Set(existingEmails.map((e) => emailKey(e.received_at, e.subject, e.mailbox)));
const knownEventKeys = new Set(existingEvents.map((e) => eventKey(e.start_at, e.subject)));
const seenEventKeys = new Set();

const MAIL_SELECT = 'subject,from,receivedDateTime,bodyPreview,isRead,flag,hasAttachments,importance';
const CAL_SELECT = 'subject,start,end,location,isOnlineMeeting,onlineMeeting,organizer,attendees';
const FETCH_TOP = 50;
const KEEP_EMAILS = 300;
const KEEP_EVENTS = 400;

const windowStart = new Date(Date.now() - 7 * 86400000).toISOString();
const windowEnd = new Date(Date.now() + 30 * 86400000).toISOString();

const lastSyncMs = Date.parse(account.last_sync_at || '');
const incremental = Number.isFinite(lastSyncMs) && lastSyncMs > 0;
const since = incremental ? new Date(lastSyncMs - 5 * 60000).toISOString() : '';

const mailUrl = (base, withSince) =>
  `${base}/messages?$top=${FETCH_TOP}&$orderby=receivedDateTime%20desc${withSince ? `&$filter=${encodeURIComponent('receivedDateTime ge ' + since)}` : ''}&$select=${MAIL_SELECT}`;
const calUrl = (base) =>
  `${base}/calendarView?startDateTime=${encodeURIComponent(windowStart)}&endDateTime=${encodeURIComponent(windowEnd)}&$top=50&$orderby=start/dateTime&$select=${CAL_SELECT}`;

// Which targets are in scope this run?
const jobs = [];
const seenJobs = new Set();
const addJob = (job) => {
  const signature = `${job.kind}:${job.mailbox}`;
  if (seenJobs.has(signature)) return;
  seenJobs.add(signature);
  jobs.push(job);
};
const me = 'https://graph.microsoft.com/v1.0/me';
addJob({ kind: 'mail', mailbox: ownerEmail, isShared: false, label: 'your mailbox', base: me });
addJob({ kind: 'cal', mailbox: ownerEmail, isShared: false, label: 'your calendar', base: me });
if (hasPro && selectedScopes.has('Mail.Read.Shared') && !personalAccount) {
  for (const mailbox of sharedMailboxes) {
    const address = String(mailbox || '').toLowerCase();
    if (!address || address === ownerEmail) continue;
    addJob({ kind: 'mail', mailbox: address, isShared: true, label: address, base: `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(address)}` });
  }
}
if (hasPro && selectedScopes.has('Calendars.Read.Shared')) {
  for (const calendar of sharedCalendars) {
    const address = String(calendar || '').toLowerCase();
    if (!address || address === ownerEmail) continue;
    addJob({ kind: 'cal', mailbox: address, isShared: true, label: address, base: `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(address)}` });
  }
}

const skipped = [];
const fetchJob = async (job) => {
  const primary = job.kind === 'mail' ? mailUrl(job.base, incremental) : calUrl(job.base);
  try {
    return { job, data: await graphGet(primary) };
  } catch (error) {
    // A filtered (incremental) request Microsoft will not honour falls back to the
    // plain newest-page request rather than reporting the mailbox as unreachable.
    if (job.kind === 'mail' && incremental) {
      try { return { job, data: await graphGet(mailUrl(job.base, false)) }; }
      catch (fallbackError) {
        console.error('Shared mailbox sync failed:', job.label, fallbackError);
        skipped.push(job.label);
        return null;
      }
    }
    console.error('Mailbox sync failed:', job.label, error);
    skipped.push(job.label);
    return null;
  }
};

// Small waves keep us polite to Graph while staying much faster than a serial loop.
const results = [];
const WAVE = 6;
for (let i = 0; i < jobs.length; i += WAVE) {
  const wave = await Promise.all(jobs.slice(i, i + WAVE).map(fetchJob));
  results.push(...wave);
}

const newEmails = [];
const newEvents = [];
let emailCount = 0;
let eventCount = 0;
let sharedEmailCount = 0;
let sharedEventCount = 0;

for (const entry of results) {
  if (!entry) continue;
  const { job, data } = entry;
  if (job.kind === 'mail') {
    let added = 0;
    for (const m of (data.value || [])) {
      const receivedAt = m.receivedDateTime ? new Date(m.receivedDateTime).toISOString() : new Date().toISOString();
      const subject = m.subject || '(no subject)';
      const key = emailKey(receivedAt, subject, job.mailbox);
      if (knownEmailKeys.has(key)) continue;
      knownEmailKeys.add(key);
      newEmails.push({
        account_id: accountId,
        subject,
        sender_name: (m.from && m.from.emailAddress && m.from.emailAddress.name) || '',
        sender_email: (m.from && m.from.emailAddress && m.from.emailAddress.address) || '',
        body_preview: m.bodyPreview || '',
        received_at: receivedAt,
        is_read: !!m.isRead,
        is_flagged: !!(m.flag && m.flag.flagStatus === 'flagged'),
        has_attachments: !!m.hasAttachments,
        importance: (m.importance || 'normal').toLowerCase(),
        folder: job.isShared ? 'Shared' : 'Inbox',
        mailbox: job.mailbox,
        is_shared: job.isShared,
      });
      added++;
    }
    if (job.isShared) sharedEmailCount += added; else emailCount += added;
  } else {
    let added = 0;
    for (const ev of (data.value || [])) {
      const startAt = toIso(ev.start) || new Date().toISOString();
      const endAt = toIso(ev.end) || startAt;
      const subject = ev.subject || '(no title)';
      const key = eventKey(startAt, subject);
      seenEventKeys.add(key);
      if (knownEventKeys.has(key)) continue;
      knownEventKeys.add(key);
      const attendees = Array.isArray(ev.attendees)
        ? ev.attendees.map((a) => (a.emailAddress && (a.emailAddress.name || a.emailAddress.address)) || '').filter(Boolean).slice(0, 20).join(', ')
        : '';
      newEvents.push({
        account_id: accountId,
        subject,
        start_at: startAt,
        end_at: endAt,
        location: (ev.location && ev.location.displayName) || '',
        is_online: !!ev.isOnlineMeeting,
        join_url: (ev.onlineMeeting && ev.onlineMeeting.joinUrl) || '',
        attendees,
        organizer: (ev.organizer && ev.organizer.emailAddress && (ev.organizer.emailAddress.name || ev.organizer.emailAddress.address)) || '',
        mailbox: job.mailbox,
        is_shared: job.isShared,
      });
      added++;
    }
    if (job.isShared) sharedEventCount += added; else eventCount += added;
  }
}

// Batched writes: one request per chunk instead of one per row.
const insertAll = async (entity, records) => {
  for (let i = 0; i < records.length; i += 25) {
    try { await entity.bulkCreate(records.slice(i, i + 25)); }
    catch (error) { console.error('Batch insert failed:', error); }
  }
};
if (newEmails.length) await insertAll(ent.outlook_email, newEmails);
if (newEvents.length) await insertAll(ent.calendar_event, newEvents);

// Events that vanished from the calendar window (moved or cancelled) are removed,
// but history outside the window is left alone.
const windowStartMs = Date.parse(windowStart);
const windowEndMs = Date.parse(windowEnd);
// Only prune when every target was actually read this run — a single transient
// Graph failure must never be mistaken for "those events were cancelled".
const allRead = skipped.length === 0;
const staleEvents = allRead ? existingEvents.filter((ev) => {
  const at = Date.parse(ev.start_at || '');
  if (Number.isNaN(at) || at < windowStartMs || at > windowEndMs) return false;
  return !seenEventKeys.has(eventKey(ev.start_at, ev.subject));
}) : [];
if (staleEvents.length) {
  try { await ent.calendar_event.bulkDelete(staleEvents.map((ev) => ev.id).filter(Boolean)); }
  catch (error) { console.error('Stale event cleanup failed:', error); }
}

const prune = async (entity, rows, keep, dateField) => {
  if (rows.length <= keep) return;
  const sorted = rows.slice().sort((a, b) => Date.parse(b[dateField] || 0) - Date.parse(a[dateField] || 0));
  const doomed = sorted.slice(keep).map((r) => r.id).filter(Boolean);
  if (!doomed.length) return;
  try { await entity.bulkDelete(doomed); }
  catch (error) { console.error('Trim failed:', error); }
};
await prune(ent.outlook_email, existingEmails.concat(newEmails), KEEP_EMAILS, 'received_at');
await prune(ent.calendar_event, existingEvents.concat(newEvents), KEEP_EVENTS, 'start_at');

await ent.connector_account.update(accountId, { status: 'connected', last_sync_at: new Date().toISOString() });
return json({
  emails: emailCount,
  events: eventCount,
  shared_emails: sharedEmailCount,
  shared_events: sharedEventCount,
  skipped,
  incremental,
});