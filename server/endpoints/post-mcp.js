const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, MCP-Protocol-Version', 'Cache-Control': 'no-store' };
const reply = (body, status = 200, extra = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });
if (request.method === 'OPTIONS') return reply(null, 204);
if (request.method !== 'POST') return reply({ error: 'Use POST with a JSON-RPC MCP message.' }, 405, { Allow: 'POST, OPTIONS' });
// OAuth-minted access token only; users do not generate or paste a personal credential.
const authHeader = request.headers.get('Authorization') || '';
const bearer = authHeader.match(/^Bearer\s+(\S+)$/i)?.[1] || '';
const publicUrl = (env.MCP_PUBLIC_URL || '').replace(/\/$/, '');
const metadataUrl = publicUrl + '/.well-known/oauth-protected-resource/mcp';
const authChallenge = { 'WWW-Authenticate': `Bearer resource_metadata="${metadataUrl}", scope="mcp"` };
if (!publicUrl) return reply({ error: 'MCP OAuth is not configured.' }, 503);
if (!bearer.startsWith('cm_at_')) return reply({ error: 'OAuth authorization required.' }, 401, authChallenge);
const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(bearer));
const tokenHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
let tokenRecord = null;
try {
  // This is a public OAuth resource endpoint. Resolve only the row addressed by
  // the SHA-256 of the caller's unguessable OAuth access token; never enumerate
  // private token records in system context.
  const { rows } = await executeTursoQuery(env, 'SELECT user_id, revoked, expires_at, resource FROM mcp_oauth_accesses WHERE access_token_hash = ? LIMIT 1', [tokenHash]);
  tokenRecord = rows && rows[0];
} catch (error) {
  console.error('MCP OAuth token lookup failed:', error);
  return reply({ error: 'MCP OAuth validation is temporarily unavailable.' }, 503);
}
if (!tokenRecord || !tokenRecord.user_id || tokenRecord.revoked || Date.parse(tokenRecord.expires_at || '') <= Date.now() || tokenRecord.resource !== publicUrl + '/mcp') {
  return reply({ error: 'Invalid, expired, or revoked OAuth access token.' }, 401, authChallenge);
}
const ent = entities(env, { userId: String(tokenRecord.user_id) });
// Summaries stay small so an assistant pays for a handful of fields per hit,
// not for Microsoft's full record. Full text lives behind get_message.
const tools = [
  { name: 'list_connected_accounts', description: 'List Microsoft 365 accounts connected by this Connect-Me user.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'search_outlook_mail', description: 'Search recent Outlook messages. Returns compact results (ids, sender, subject, time, short snippet). Use get_message for the full text of one message. Honors approved-sender and focused-inbox settings.', inputSchema: { type: 'object', properties: { query: { type: 'string' }, account_id: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 20 } }, required: ['query'], additionalProperties: false } },
  { name: 'get_message', description: 'Return the full text of one Outlook message by its id from search_outlook_mail results.', inputSchema: { type: 'object', properties: { message_id: { type: 'string' }, account_id: { type: 'string' } }, required: ['message_id'], additionalProperties: false } },
  { name: 'list_calendar_events', description: 'List Outlook events within a time range, optionally matching text.', inputSchema: { type: 'object', properties: { start: { type: 'string' }, end: { type: 'string' }, query: { type: 'string' }, account_id: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 30 } }, additionalProperties: false } },
  { name: 'search_onedrive_files', description: 'Search OneDrive file/folder metadata within the configured allowed folders; does not return file contents.', inputSchema: { type: 'object', properties: { query: { type: 'string' }, account_id: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 20 } }, required: ['query'], additionalProperties: false } },
  { name: 'list_teams', description: 'List Microsoft Teams this account can access.', inputSchema: { type: 'object', properties: { account_id: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, additionalProperties: false } },
  { name: 'list_team_channels', description: 'List channels in a joined team.', inputSchema: { type: 'object', properties: { team_id: { type: 'string' }, account_id: { type: 'string' } }, required: ['team_id'], additionalProperties: false } },
  { name: 'search_teams_chats', description: 'Search recent messages in the user’s one-to-one and group Teams chats. Returns short excerpts.', inputSchema: { type: 'object', properties: { query: { type: 'string' }, account_id: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 20 } }, required: ['query'], additionalProperties: false } },
  { name: 'search_channel_messages', description: 'Search posts in a joined Teams channel. Returns short excerpts. Microsoft may require administrator consent for this scope.', inputSchema: { type: 'object', properties: { team_id: { type: 'string' }, channel_id: { type: 'string' }, query: { type: 'string' }, account_id: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 20 } }, required: ['team_id', 'channel_id', 'query'], additionalProperties: false } },
  { name: 'list_teams_chats', description: 'List your most recent one-to-one and group Teams chats with their ids, so you can read or reply to one.', inputSchema: { type: 'object', properties: { account_id: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 30 } }, additionalProperties: false } },
  { name: 'get_chat_messages', description: 'Read the most recent messages in one Teams chat. Use list_teams_chats to find a chat_id.', inputSchema: { type: 'object', properties: { chat_id: { type: 'string' }, account_id: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, required: ['chat_id'], additionalProperties: false } },
  { name: 'create_teams_chat', description: 'Create a one-to-one or group Teams chat with the given people. Requires the "Create Teams chats" permission for that account. Creating a chat posts nothing; use send_teams_chat_message to send the first message.', inputSchema: { type: 'object', properties: { members: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 50, description: 'Email address or Microsoft user id of each person to include.' }, chat_type: { type: 'string', enum: ['oneOnOne', 'group'], description: 'Optional. Inferred from the number of people when omitted.' }, topic: { type: 'string', description: 'Group chats only.' }, account_id: { type: 'string' } }, required: ['members'], additionalProperties: false } },
  { name: 'send_teams_chat_message', description: 'Post a message to an existing Teams chat as you. Requires the "Write your Teams chats" permission for that account, and only sends when the user has asked for that message.', inputSchema: { type: 'object', properties: { chat_id: { type: 'string' }, message: { type: 'string' }, content_type: { type: 'string', enum: ['text', 'html'] }, account_id: { type: 'string' } }, required: ['chat_id', 'message'], additionalProperties: false } },
  { name: 'send_channel_message', description: 'Post a message to a Teams channel you belong to, as you. Requires the "Post Teams channel messages" permission for that account. Microsoft may require administrator consent for this scope.', inputSchema: { type: 'object', properties: { team_id: { type: 'string' }, channel_id: { type: 'string' }, message: { type: 'string' }, content_type: { type: 'string', enum: ['text', 'html'] }, account_id: { type: 'string' } }, required: ['team_id', 'channel_id', 'message'], additionalProperties: false } },
];
const rpcError = (id, code, message) => reply({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
let rpc;
try { rpc = await request.json(); } catch { return reply({ error: 'Send a valid JSON-RPC request.' }, 400); }
if (!rpc || Array.isArray(rpc) || rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') return rpcError(rpc && rpc.id, -32600, 'Invalid JSON-RPC request.');
if (rpc.id === undefined && rpc.method.startsWith('notifications/')) return reply(null, 202);
if (rpc.method === 'initialize') {
  const requested = rpc.params && rpc.params.protocolVersion;
  const versions = ['2025-03-26', '2025-06-18', '2025-11-25'];
  if (requested && !versions.includes(requested)) return rpcError(rpc.id, -32602, 'Unsupported MCP protocol version.');
  return reply({ jsonrpc: '2.0', id: rpc.id, result: { protocolVersion: requested || '2025-11-25', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'Connect-Me', version: '1.2.0' }, instructions: 'Microsoft 365 tools for your own connected accounts, subject to your Microsoft permissions and Connect-Me filters. Reads cover Outlook, calendar, OneDrive and Teams. Teams write tools (create_teams_chat, send_teams_chat_message, send_channel_message) work only when that account approved the matching write permission, and only send a message the user asked for — never send anything unprompted. Search tools return compact results; call get_message when you need a message body.' } });
}
if (rpc.method === 'ping') return reply({ jsonrpc: '2.0', id: rpc.id, result: {} });
if (rpc.method === 'tools/list') return reply({ jsonrpc: '2.0', id: rpc.id, result: { tools } });
if (rpc.method !== 'tools/call') return rpcError(rpc.id, -32601, 'Method not found.');
const args = rpc.params && rpc.params.arguments && typeof rpc.params.arguments === 'object' ? rpc.params.arguments : {};
const toolName = rpc.params && rpc.params.name;
if (!tools.some((tool) => tool.name === toolName)) return rpcError(rpc.id, -32602, 'Unknown tool.');
const safe = (value, max = 2000) => String(value || '').slice(0, max);
const snippet = (value, max) => {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max) + '…' : text;
};
const limitFor = (value, fallback, max) => Math.max(1, Math.min(max, Number.isFinite(Number(value)) ? Math.floor(Number(value)) : fallback));
// `meta` carries the "there is more" signal without shipping the extra rows.
const result = (value, meta) => {
  const payload = meta ? { items: value, ...meta } : value;
  return reply({ jsonrpc: '2.0', id: rpc.id, result: { content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload, isError: false } });
};
const toolError = (message) => reply({ jsonrpc: '2.0', id: rpc.id, result: { content: [{ type: 'text', text: safe(message, 500) }], isError: true } });
const page = (items, maximum) => {
  const shown = items.slice(0, maximum);
  return [shown, { returned: shown.length, total_matched: items.length, has_more: items.length > shown.length }];
};
try {
  const accounts = (await ent.connector_account.list({ orderBy: '-created_at', limit: 100 })) || [];
  if (toolName === 'list_connected_accounts') return result(accounts.map((a) => ({ id: a.id, email: a.email, display_name: a.display_name, status: a.status || 'connected' })));
  if (!accounts.length) return toolError('No Microsoft accounts are connected. Connect one in Connect-Me first.');
  let chosen = args.account_id ? accounts.filter((a) => String(a.id) === String(args.account_id)) : accounts.slice(0, 5);
  if (args.account_id && !chosen.length) return toolError('That account is not connected to your Connect-Me user.');
  const settingsRows = await ent.connector_setting.list({ orderBy: '-updated_at', limit: 1 });
  const settings = (settingsRows && settingsRows[0]) || {};
  const list = (value) => String(value || '').split(',').map((v) => v.trim()).filter(Boolean);
  const approved = list(settings.approved_senders).map((v) => v.toLowerCase());
  const legacyFolderPaths = list(settings.allowed_folders).map((v) => v.replace(/^\/+|\/+$/g, '').toLowerCase());
  let allowedFolders = [];
  try {
    const parsedFolders = JSON.parse(String(settings.allowed_folders || '[]'));
    if (Array.isArray(parsedFolders)) allowedFolders = parsedFolders.filter((folder) => folder && typeof folder === 'object' && folder.account_id && folder.drive_id && folder.folder_id).map((folder) => ({ account_id: String(folder.account_id), drive_id: String(folder.drive_id), folder_id: String(folder.folder_id), name: String(folder.name || 'OneDrive folder') }));
  } catch {
    allowedFolders = [];
  }
  const folderJson = JSON.stringify(allowedFolders);
  const folderPolicySecret = String(env.CONNECTOR_FOLDER_POLICY_SECRET || '');
  const folderPolicySignature = String(settings.folder_policy_signature || '');
  let folderPolicyValid = false;
  if (folderPolicySecret && folderPolicySignature) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(folderPolicySecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const signature = new Uint8Array(folderPolicySignature.match(/.{2}/g)?.map((byte) => parseInt(byte, 16)) || []);
    folderPolicyValid = await crypto.subtle.verify('HMAC', key, signature, new TextEncoder().encode(String(tokenRecord.user_id) + ':' + folderJson));
  }
  if (!folderPolicyValid) allowedFolders = [];
  const clientId = (env.MICROSOFT_CLIENT_ID || '').trim();
  const clientSecret = (env.MICROSOFT_CLIENT_SECRET || '').trim();
  const tenant = 'common';
  if (!clientId || !clientSecret) return toolError('Microsoft Graph is not configured.');
  // ---- credential vault (AES-256-GCM at rest) ----
  // Stored Microsoft tokens are ciphertext; only this worker holds the key.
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
    // Rows written before the vault have no "v1." prefix and still read.
    if (!raw.startsWith('v1.')) return raw;
    const key = await vaultKey();
    if (!key) throw new Error('Credential vault is not configured.');
    const [, iv, sealed] = raw.split('.');
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: vaultBytes(iv) }, key, vaultBytes(sealed));
    return new TextDecoder().decode(plain);
  };
  const accessToken = async (account) => {
    const rows = await ent.graph_token.filter({ account_id: account.id });
    const row = rows && rows[0];
    if (!row) throw new Error(`Reconnect ${account.email}; its Microsoft session is missing.`);
    if (row.expires_at && new Date(row.expires_at).getTime() >= Date.now() + 60000) return openToken(row.access_token);
    const refreshToken = await openToken(row.refresh_token);
    if (!refreshToken) throw new Error(`Reconnect ${account.email}; its Microsoft session expired.`);
    const response = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token', scope: String(row.granted_scopes || 'openid profile offline_access User.Read Mail.Read Calendars.Read') }) });
    const renewed = await response.json().catch(() => ({}));
    if (!response.ok || !renewed.access_token) throw new Error(`Reconnect ${account.email}; Microsoft could not refresh its session.`);
    await ent.graph_token.update(row.id, { access_token: await sealToken(renewed.access_token), refresh_token: await sealToken(renewed.refresh_token || refreshToken), expires_at: new Date(Date.now() + (Number(renewed.expires_in) || 3600) * 1000).toISOString() });
    return renewed.access_token;
  };
  const graph = async (token, url) => {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.body-content-type="text"' } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error((data.error && data.error.message) || `Microsoft Graph returned HTTP ${response.status}.`);
    return data;
  };
  const q = safe(args.query, 300).trim().toLowerCase();
  let items = [];
  if (toolName === 'search_outlook_mail') {
    if (!q) return toolError('Enter a search phrase.');
    const maximum = limitFor(args.limit, 8, 20);
    for (const account of chosen) {
      const token = await accessToken(account);
      const search = safe(args.query, 300).replace(/"/g, ' ');
      const data = await graph(token, `https://graph.microsoft.com/v1.0/me/messages?$top=${Math.max(maximum * 2, 20)}&$orderby=receivedDateTime%20desc&$select=id,subject,from,receivedDateTime,bodyPreview,isRead,importance,inferenceClassification,hasAttachments&$search=${encodeURIComponent('"' + search + '"')}`);
      for (const m of data.value || []) {
        const sender = String(m.from && m.from.emailAddress && m.from.emailAddress.address || '').toLowerCase();
        if (approved.length && !approved.includes(sender)) continue;
        if (settings.focused_only && m.inferenceClassification !== 'focused') continue;
        items.push({ account: account.email, account_id: account.id, id: m.id, subject: safe(m.subject, 200), sender, received_at: m.receivedDateTime, preview: snippet(m.bodyPreview, 240), is_read: !!m.isRead, has_attachments: !!m.hasAttachments });
      }
    }
    const [shown, meta] = page(items, maximum);
    return result(shown, { ...meta, next_step: meta.has_more ? 'Narrow the query or add account_id for more specific results; use get_message for full text.' : 'Use get_message with an id for the full text of one message.' });
  }
  if (toolName === 'get_message') {
    const messageId = safe(args.message_id, 400);
    if (!messageId) return toolError('message_id is required.');
    for (const account of chosen) {
      try {
        // The connector filters must hold here too: otherwise knowing an id would
        // be a way around approved-sender and Focused-inbox limits.
        const data = await graph(await accessToken(account), `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(account.email)}/messages/${encodeURIComponent(messageId)}?$select=subject,from,toRecipients,ccRecipients,receivedDateTime,body,hasAttachments,importance,inferenceClassification`);
        const senderAddress = String(data.from && data.from.emailAddress && data.from.emailAddress.address || '').toLowerCase();
        if (approved.length && !approved.includes(senderAddress)) {
          return toolError('That message is outside the approved senders set in Connector Settings, so it is not available through MCP. Adjust the approved senders list in Connect-Me to read it.');
        }
        if (settings.focused_only && data.inferenceClassification !== 'focused') {
          return toolError('That message is in the Other inbox, and Connect-Me is set to Focused inbox only. Change the Focused-inbox setting in Connector Settings to read it.');
        }
        const body = safe(data.body && data.body.content, 6000);
        return result({ account: account.email, id: messageId, subject: safe(data.subject, 200), sender: data.from && data.from.emailAddress && data.from.emailAddress.address, to: (data.toRecipients || []).map((r) => r.emailAddress && r.emailAddress.address).filter(Boolean).slice(0, 20), cc: (data.ccRecipients || []).map((r) => r.emailAddress && r.emailAddress.address).filter(Boolean).slice(0, 20), received_at: data.receivedDateTime, importance: data.importance, has_attachments: !!data.hasAttachments, body, body_truncated: String(data.body && data.body.content || '').length > 6000 });
      } catch (error) {
        continue;
      }
    }
    return toolError('That message could not be read. Run search_outlook_mail again for a current id.');
  }
  const maximum = limitFor(args.limit, toolName === 'list_calendar_events' ? 15 : 10, toolName === 'list_calendar_events' ? 30 : 20);
  if (toolName === 'list_calendar_events') {
    const start = args.start && !Number.isNaN(Date.parse(args.start)) ? new Date(args.start).toISOString() : new Date(Date.now() - 7 * 86400000).toISOString();
    const end = args.end && !Number.isNaN(Date.parse(args.end)) ? new Date(args.end).toISOString() : new Date(Date.now() + 30 * 86400000).toISOString();
    if (Date.parse(end) <= Date.parse(start)) return toolError('The calendar end must be later than its start.');
    for (const account of chosen) {
      const token = await accessToken(account);
      const params = new URLSearchParams({ startDateTime: start, endDateTime: end, '$top': String(Math.max(maximum * 2, 20)), '$orderby': 'start/dateTime', '$select': 'id,subject,start,end,location,isOnlineMeeting,onlineMeeting,organizer,attendees' });
      const data = await graph(token, `https://graph.microsoft.com/v1.0/me/calendarView?${params}`);
      for (const e of data.value || []) {
        const attendees = Array.isArray(e.attendees) ? e.attendees.map((a) => a.emailAddress && (a.emailAddress.name || a.emailAddress.address)).filter(Boolean).slice(0, 12) : [];
        const location = e.location && e.location.displayName;
        const organizer = e.organizer && e.organizer.emailAddress && (e.organizer.emailAddress.name || e.organizer.emailAddress.address);
        if (q && !`${e.subject || ''} ${location || ''} ${attendees.join(' ')}`.toLowerCase().includes(q)) continue;
        items.push({ account: account.email, account_id: account.id, id: e.id, subject: safe(e.subject, 200), start: e.start && e.start.dateTime, end: e.end && e.end.dateTime, time_zone: e.start && e.start.timeZone, location: location || '', organizer: organizer || '', attendees, join_url: e.onlineMeeting && e.onlineMeeting.joinUrl });
      }
    }
    const [shown, meta] = page(items, maximum);
    return result(shown, meta);
  }
  if (toolName === 'search_onedrive_files') {
    if (!q) return toolError('Enter a filename or search phrase.');
    if (!allowedFolders.length) return toolError('OneDrive search is blocked until you select at least one folder in Connector Settings.');
    if (args.account_id && !allowedFolders.some((folder) => folder.account_id === String(args.account_id))) {
      return toolError('No OneDrive folders are allowed for that account. Select a folder in Connector Settings.');
    }
    const folderAccounts = args.account_id
      ? chosen
      : accounts.filter((account) => allowedFolders.some((folder) => folder.account_id === String(account.id))).slice(0, 5);
    const phrase = "'" + safe(args.query, 200).replace(/'/g, "''") + "'";
    const seenFiles = new Set();
    for (const account of folderAccounts) {
      const accountFolders = allowedFolders.filter((folder) => folder.account_id === String(account.id));
      if (!accountFolders.length) continue;
      const token = await accessToken(account);
      const parentItemCache = new Map();
      const isInsideSelectedFolder = async (item, folder) => {
        let current = item;
        const visited = new Set();
        for (let depth = 0; depth < 64; depth++) {
          if (String(current.id || '') === folder.folder_id) return true;
          const parent = current.parentReference;
          if (!parent || String(parent.driveId || '') !== folder.drive_id) return false;
          const parentId = String(parent.id || '');
          if (!parentId) return false;
          if (parentId === folder.folder_id) return true;
          if (visited.has(parentId)) return false;
          visited.add(parentId);
          const cacheKey = `${account.id}:${folder.drive_id}:${parentId}`;
          let lookup = parentItemCache.get(cacheKey);
          if (!lookup) {
            lookup = graph(token, `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(folder.drive_id)}/items/${encodeURIComponent(parentId)}?$select=id,parentReference`);
            parentItemCache.set(cacheKey, lookup);
          }
          current = await lookup;
        }
        return false;
      };
      const responses = await Promise.all(accountFolders.map(async (folder) => {
        const searchUrl = `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(folder.drive_id)}/items/${encodeURIComponent(folder.folder_id)}/search(q=${encodeURIComponent(phrase)})?$top=25&$select=id,name,size,webUrl,lastModifiedDateTime,parentReference,file,folder`;
        return { folder, data: await graph(token, searchUrl) };
      }));
      for (const { folder, data } of responses) {
        for (const file of data.value || []) {
          if (!file.id || String(file.parentReference?.driveId || '') !== folder.drive_id) continue;
          if (!(await isInsideSelectedFolder(file, folder))) continue;
          const key = `${account.id}:${folder.drive_id}:${file.id}`;
          if (seenFiles.has(key)) continue;
          seenFiles.add(key);
          items.push({ account: account.email, account_id: account.id, id: file.id, name: safe(file.name, 200), path: safe(file.parentReference?.path, 300), allowed_folder: folder.name, size: file.size, modified_at: file.lastModifiedDateTime, web_url: file.webUrl, kind: file.folder ? 'folder' : 'file' });
        }
      }
    }
    const [shown, meta] = page(items, maximum);
    return result(shown, meta);
  }
  if (toolName === 'list_teams') {
    const maximum = limitFor(args.limit, 25, 50);
    for (const account of chosen) {
      const data = await graph(await accessToken(account), `https://graph.microsoft.com/v1.0/me/joinedTeams?$top=${maximum}&$select=id,displayName,description`);
      for (const team of data.value || []) items.push({ account: account.email, account_id: account.id, id: team.id, name: safe(team.displayName, 200), description: snippet(team.description, 160) });
    }
    const [shown, meta] = page(items, maximum);
    return result(shown, meta);
  }
  if (toolName === 'list_team_channels') {
    const teamId = safe(args.team_id, 200);
    if (!teamId) return toolError('team_id is required.');
    for (const account of chosen) {
      const token = await accessToken(account);
      const memberships = await graph(token, 'https://graph.microsoft.com/v1.0/me/joinedTeams?$top=100&$select=id');
      if (!(memberships.value || []).some((team) => String(team.id) === teamId)) continue;
      const data = await graph(token, `https://graph.microsoft.com/v1.0/teams/${encodeURIComponent(teamId)}/channels?$top=100&$select=id,displayName,description,membershipType`);
      for (const channel of data.value || []) items.push({ account: account.email, account_id: account.id, team_id: teamId, id: channel.id, name: safe(channel.displayName, 200), description: snippet(channel.description, 120), membership_type: channel.membershipType });
    }
    return result(items.slice(0, 50), { returned: Math.min(items.length, 50), total_matched: items.length, has_more: items.length > 50 });
  }
  if (toolName === 'search_teams_chats') {
    if (!q) return toolError('Enter a search phrase.');
    for (const account of chosen) {
      const token = await accessToken(account);
      // Bounded fan-out: the newest 15 chats, 20 messages each, stopping once full.
      const chats = await graph(token, 'https://graph.microsoft.com/v1.0/me/chats?$top=15');
      for (const chat of chats.value || []) {
        const messages = await graph(token, `https://graph.microsoft.com/v1.0/chats/${encodeURIComponent(chat.id)}/messages?$top=20&$orderby=createdDateTime%20desc`);
        for (const message of messages.value || []) {
          const text = safe(message.body && message.body.content, 4000);
          if (text.toLowerCase().includes(q)) items.push({ account: account.email, account_id: account.id, chat_id: chat.id, chat_topic: safe(chat.topic, 160), message_id: message.id, from: message.from && message.from.user && message.from.user.displayName, created_at: message.createdDateTime, excerpt: snippet(text, 500) });
          if (items.length >= maximum) break;
        }
        if (items.length >= maximum) break;
      }
    }
    const [shown, meta] = page(items, maximum);
    return result(shown, meta);
  }
  if (toolName === 'search_channel_messages') {
    const teamId = safe(args.team_id, 200);
    const channelId = safe(args.channel_id, 200);
    if (!teamId || !channelId || !q) return toolError('team_id, channel_id, and query are required.');
    for (const account of chosen) {
      const token = await accessToken(account);
      const memberships = await graph(token, 'https://graph.microsoft.com/v1.0/me/joinedTeams?$top=100&$select=id');
      if (!(memberships.value || []).some((team) => String(team.id) === teamId)) continue;
      const channel = await graph(token, `https://graph.microsoft.com/v1.0/teams/${encodeURIComponent(teamId)}/channels/${encodeURIComponent(channelId)}?$select=id,displayName`);
      const data = await graph(token, `https://graph.microsoft.com/v1.0/teams/${encodeURIComponent(teamId)}/channels/${encodeURIComponent(channelId)}/messages?$top=40`);
      for (const message of data.value || []) {
        const text = safe(message.body && message.body.content, 4000);
        if (text.toLowerCase().includes(q)) items.push({ account: account.email, account_id: account.id, team_id: teamId, channel_id: channelId, channel: safe(channel.displayName, 160), message_id: message.id, created_at: message.createdDateTime, from: message.from && message.from.user && message.from.user.displayName, excerpt: snippet(text, 500) });
        for (const child of Array.isArray(message.replies) ? message.replies : []) {
          const replyText = safe(child.body && child.body.content, 4000);
          if (replyText.toLowerCase().includes(q)) items.push({ account: account.email, account_id: account.id, team_id: teamId, channel_id: channelId, channel: safe(channel.displayName, 160), message_id: child.id, reply_to: message.id, created_at: child.createdDateTime, from: child.from && child.from.user && child.from.user.displayName, excerpt: snippet(replyText, 500) });
        }
        if (items.length >= maximum) break;
      }
    }
    const [shown, meta] = page(items, maximum);
    return result(shown, meta);
  }
  // ---- Teams chat reads ----
  if (toolName === 'list_teams_chats') {
    const maximum = limitFor(args.limit, 20, 30);
    for (const account of chosen) {
      const data = await graph(await accessToken(account), `https://graph.microsoft.com/v1.0/me/chats?$top=${maximum}`);
      for (const chat of data.value || []) {
        const members = Array.isArray(chat.members)
          ? chat.members.map((m) => m.displayName || m.email || m.userId).filter(Boolean).slice(0, 50)
          : [];
        items.push({ account: account.email, account_id: account.id, chat_id: chat.id, topic: safe(chat.topic, 200), chat_type: chat.chatType, last_updated: chat.lastUpdatedDateTime, members });
      }
    }
    const [shown, meta] = page(items, maximum);
    return result(shown, meta);
  }
  if (toolName === 'get_chat_messages') {
    const chatId = safe(args.chat_id, 400);
    if (!chatId) return toolError('chat_id is required.');
    const maximum = limitFor(args.limit, 20, 50);
    for (const account of chosen) {
      try {
        const data = await graph(await accessToken(account), `https://graph.microsoft.com/v1.0/chats/${encodeURIComponent(chatId)}/messages?$top=${maximum}`);
        for (const message of data.value || []) {
          const text = safe(message.body && message.body.content, 4000);
          items.push({ account: account.email, account_id: account.id, chat_id: chatId, message_id: message.id, from: (message.from && message.from.user && (message.from.user.displayName || message.from.user.id)) || 'unknown', created_at: message.createdDateTime, message_type: message.messageType, text, truncated: String(message.body && message.body.content || '').length > 4000 });
        }
      } catch (error) {
        continue;
      }
    }
    if (!items.length) return toolError('That chat could not be read. Run list_teams_chats for a current chat_id, and check this account has read access to Teams chats.');
    return result(items.slice(0, maximum), { returned: Math.min(items.length, maximum), total_matched: items.length, has_more: items.length > maximum });
  }

  // ---- Teams write tools (opt-in per account) ----
  // A write is only attempted for an account that actually approved the matching
  // Microsoft scope. Microsoft returns resource-qualified spellings, so each
  // granted value is folded to its bare name before it is compared.
  const bareScope = (value) => String(value || '').trim().replace(/^https:\/\/[^/]+\//i, '').replace(/^api:\/\//i, '').toLowerCase();
  const grantedSet = (account) => new Set(String(account.granted_scopes || '').split(/[\s,]+/).map(bareScope).filter(Boolean));
  // A write must run as ONE identifiable person. When the caller names an
  // account, only that account may be used. When it does not, the write is only
  // unambiguous if exactly one connected account holds the scope — otherwise the
  // caller is asked which account, rather than silently sending as someone else.
  const writeAccountFor = (scope, action) => {
    const holders = chosen.filter((account) => grantedSet(account).has(scope.toLowerCase()));
    if (args.account_id) {
      const named = chosen[0];
      if (named && holders.includes(named)) return { account: named };
      return { error: missingScope(scope, action) };
    }
    if (holders.length === 1) return { account: holders[0] };
    if (holders.length > 1) return { error: `More than one connected account has ${scope}. Pass account_id so the message is sent from the account you mean. Nothing was sent.` };
    return { error: missingScope(scope, action) };
  };
  const postGraph = async (account, url, body) => {
    const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${await accessToken(account)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error((data.error && data.error.message) || `Microsoft Graph returned HTTP ${response.status}.`);
    return data;
  };
  if (toolName === 'create_teams_chat') {
    const members = Array.isArray(args.members) ? args.members.map((value) => safe(value, 200).trim()).filter(Boolean).slice(0, 50) : [];
    if (!members.length) return toolError('Provide at least one person (email address or Microsoft user id) to chat with.');
    const pick = writeAccountFor('Chat.Create', 'creating a chat');
    if (pick.error) return toolError(pick.error);
    const account = pick.account;
    const chatType = args.chat_type === 'oneOnOne' || args.chat_type === 'group'
      ? args.chat_type
      : members.length === 1
        ? 'oneOnOne'
        : 'group';
    if (chatType === 'oneOnOne' && members.length !== 1) return toolError('A one-to-one chat takes exactly one other person. Use chat_type "group" for several.');
    // Delegated chat creation identifies people by their Microsoft object id.
    // An email has to be resolved to that id first, and only people in the same
    // organization are addressable — so anything unresolved is reported, not guessed.
    const resolved = [];
    const unresolved = [];
    for (const member of members) {
      if (member.includes('@')) {
        try {
          const found = await graph(await accessToken(account), `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(member)}?$select=id,displayName,mail,userPrincipalName`);
          if (found && found.id) resolved.push({ id: found.id, label: found.displayName || member });
          else unresolved.push(member);
        } catch (error) {
          unresolved.push(member);
        }
      } else {
        resolved.push({ id: member, label: member });
      }
    }
    if (!resolved.length) return toolError(`None of those people could be found in this Microsoft organization: ${unresolved.slice(0, 10).join(', ')}. A Teams chat can only include people in the same organization, by Microsoft user id or work email.`);
    const payload = {
      chatType,
      members: resolved.map((person) => ({ '@odata.type': '#microsoft.graph.aadUserConversationMember', roles: ['owner'], 'user@odata.bind': `https://graph.microsoft.com/v1.0/users('${person.id}')` })),
    };
    if (chatType === 'group' && args.topic) payload.topic = safe(args.topic, 200);
    const created = await postGraph(account, 'https://graph.microsoft.com/v1.0/chats', payload);
    return result({
      account: account.email,
      account_id: account.id,
      chat_id: created.id,
      chat_type: created.chatType || chatType,
      topic: safe(created.topic, 200),
      web_url: created.webUrl,
      members: (created.members || []).map((m) => m.displayName || m.email || m.userId).filter(Boolean).slice(0, 50),
      unresolved_members: unresolved.slice(0, 10),
      next_step: 'Creating a chat sends nothing. Use send_teams_chat_message with this chat_id to post a message, which needs the "Write your Teams chats" permission.',
    });
  }
  if (toolName === 'send_teams_chat_message') {
    const chatId = safe(args.chat_id, 400);
    const content = safe(args.message, 20000).trim();
    if (!chatId) return toolError('chat_id is required. Use list_teams_chats to find it.');
    if (!content) return toolError('message is required. Nothing was sent.');
    const pickChat = writeAccountFor('Chat.ReadWrite', 'posting a chat message');
    if (pickChat.error) return toolError(pickChat.error);
    const account = pickChat.account;
    const sent = await postGraph(account, `https://graph.microsoft.com/v1.0/chats/${encodeURIComponent(chatId)}/messages`, {
      body: { contentType: args.content_type === 'html' ? 'html' : 'text', content },
    });
    return result({ sent: true, account: account.email, chat_id: chatId, message_id: sent.id, created_at: sent.createdDateTime, web_url: sent.webUrl });
  }
  if (toolName === 'send_channel_message') {
    const teamId = safe(args.team_id, 200);
    const channelId = safe(args.channel_id, 200);
    const content = safe(args.message, 20000).trim();
    if (!teamId || !channelId) return toolError('team_id and channel_id are required. Use list_teams and list_team_channels to find them.');
    if (!content) return toolError('message is required. Nothing was sent.');
    const pickChannel = writeAccountFor('ChannelMessage.Send', 'posting a channel message');
    if (pickChannel.error) return toolError(pickChannel.error);
    const account = pickChannel.account;
    // Membership is checked first: a delegated token must not be able to post
    // into a team the signed-in user has not joined.
    const memberships = await graph(await accessToken(account), 'https://graph.microsoft.com/v1.0/me/joinedTeams?$top=100&$select=id');
    if (!(memberships.value || []).some((team) => String(team.id) === teamId)) return toolError('That team is not one this account has joined, so nothing was posted.');
    const sent = await postGraph(account, `https://graph.microsoft.com/v1.0/teams/${encodeURIComponent(teamId)}/channels/${encodeURIComponent(channelId)}/messages`, {
      body: { contentType: args.content_type === 'html' ? 'html' : 'text', content },
    });
    return result({ sent: true, account: account.email, team_id: teamId, channel_id: channelId, message_id: sent.id, created_at: sent.createdDateTime, web_url: sent.webUrl });
  }
  return rpcError(rpc.id, -32602, 'Unknown tool.');
} catch (error) {
  console.error('Connect-Me MCP tool failed:', toolName, error);
  return toolError((error && error.message) || 'Microsoft Graph request failed. Check the connection and granted permissions.');
}