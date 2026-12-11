const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const auth = await getAuthContext(request, env);
if (!auth || !auth.userId) return json({ error: 'login_required' }, 401);
const body = payload && typeof payload === 'object' ? payload : {};
const clientId = String(body.client_id || '');
const redirectUri = String(body.redirect_uri || '');
const challenge = String(body.code_challenge || '');
const state = String(body.state || '');
const action = String(body.action || 'authorize');
const resource = String(body.resource || '');
const publicUrl = (env.MCP_PUBLIC_URL || '').replace(/\/$/, '');
if (!publicUrl) return json({ error: 'oauth_not_configured' }, 503);
if (resource !== publicUrl + '/mcp') return json({ error: 'invalid_target', error_description: 'The requested resource does not match this MCP server.' }, 400);
if (String(body.response_type || '') !== 'code' || String(body.code_challenge_method || '') !== 'S256' || challenge.length < 43 || challenge.length > 128) return json({ error: 'invalid_request', error_description: 'Authorization code flow with PKCE S256 is required.' }, 400);
const ent = entities(env, { system: true, reason: 'OAuth client and authorization-code validation' });
const clients = await ent.mcp_oauth_registration.filter({ client_id: clientId });
const client = clients && clients[0];
if (!client) return json({ error: 'invalid_client' }, 400);
let registered = [];
try { registered = JSON.parse(client.redirect_uris || '[]'); } catch { registered = []; }
if (!registered.includes(redirectUri)) return json({ error: 'invalid_redirect_uri' }, 400);
if (action === 'deny') {
  const destination = new URL(redirectUri);
  destination.searchParams.set('error', 'access_denied');
  if (state) destination.searchParams.set('state', state);
  return json({ redirect_uri: destination.toString() });
}
if (action !== 'authorize') return json({ error: 'invalid_request' }, 400);
const random = new Uint8Array(32); crypto.getRandomValues(random);
let binary = ''; for (const byte of random) binary += String.fromCharCode(byte);
const code = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
const codeHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
await ent.mcp_oauth_code_record.create({ code_hash: codeHash, user_id: String(auth.userId), client_id: clientId, redirect_uri: redirectUri, code_challenge: challenge, scope: 'mcp', expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(), used: false });
const destination = new URL(redirectUri); destination.searchParams.set('code', code); if (state) destination.searchParams.set('state', state);
return json({ redirect_uri: destination.toString() });