const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const body = payload && typeof payload === 'object' ? payload : {};
const redirects = Array.isArray(body.redirect_uris) ? [...new Set(body.redirect_uris.map((v) => String(v)))] : [];
if (!redirects.length || redirects.length > 10) return json({ error: 'invalid_client_metadata', error_description: 'Provide between one and ten redirect_uris.' }, 400);
const validRedirect = (value) => { try { const u = new URL(value); return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)); } catch { return false; } };
if (redirects.some((uri) => !validRedirect(uri))) return json({ error: 'invalid_redirect_uri', error_description: 'Redirect URIs must use HTTPS, except loopback addresses for local clients.' }, 400);
const grantTypes = Array.isArray(body.grant_types) ? body.grant_types.map(String) : ['authorization_code', 'refresh_token'];
const responseTypes = Array.isArray(body.response_types) ? body.response_types.map(String) : ['code'];
if (!grantTypes.includes('authorization_code') || !responseTypes.includes('code')) return json({ error: 'invalid_client_metadata' }, 400);
// This route is intentionally unauthenticated (it is the OAuth registration
// step), so cap how many clients can be minted per hour to keep it from being
// used to fill the table.
try {
  const { rows } = await executeTursoQuery(env, 'SELECT COUNT(*) AS total FROM mcp_oauth_registrations WHERE created_at > ?', [new Date(Date.now() - 60 * 60 * 1000).toISOString()]);
  const recent = Number(rows && rows[0] && rows[0].total) || 0;
  if (recent >= 200) return json({ error: 'temporarily_unavailable', error_description: 'Client registration is rate limited right now. Try again shortly.' }, 429);
} catch (error) {
  console.error('OAuth registration throttle check failed:', error);
  return json({ error: 'temporarily_unavailable', error_description: 'Registration is temporarily unavailable.' }, 503);
}
const clientId = 'cmc_' + crypto.randomUUID();
const clientName = String(body.client_name || 'MCP client').slice(0, 120);
const ent = entities(env, { system: true, reason: 'OAuth dynamic client registration metadata' });
await ent.mcp_oauth_registration.create({ client_id: clientId, client_name: clientName, redirect_uris: JSON.stringify(redirects), grant_types: JSON.stringify(grantTypes), response_types: JSON.stringify(responseTypes), token_endpoint_auth_method: 'none' });
return json({ client_id: clientId, client_name: clientName, redirect_uris: redirects, grant_types: grantTypes, response_types: responseTypes, token_endpoint_auth_method: 'none' }, 201);