const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Pragma: 'no-cache' } });
const body = payload && typeof payload === 'object' ? payload : {};
const publicUrl = (env.MCP_PUBLIC_URL || '').replace(/\/$/, '');
if (!publicUrl) return json({ error: 'server_error', error_description: 'OAuth is not configured.' }, 503);
const expectedResource = publicUrl + '/mcp';
const ent = entities(env, { system: true, reason: 'OAuth token exchange and MCP access-token verification' });
const digest = async (value) => { const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)); return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join(''); };
const randomToken = (prefix) => { const bytes = new Uint8Array(32); crypto.getRandomValues(bytes); let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte); return prefix + btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const resource = String(body.resource || '');
if (resource !== expectedResource) return json({ error: 'invalid_target', error_description: 'The requested resource does not match this MCP server.' }, 400);
// A blank client_id can never identify a registration, so reject it before any lookup.
const clientId = String(body.client_id || '');
if (!clientId) return json({ error: 'invalid_client' }, 400);

if (body.grant_type === 'authorization_code') {
  const code = String(body.code || ''); const verifier = String(body.code_verifier || '');
  if (!code || !verifier || verifier.length < 43 || verifier.length > 128) return json({ error: 'invalid_grant' }, 400);
  const rows = await ent.mcp_oauth_code_record.filter({ code_hash: await digest(code) }); const row = rows && rows[0];
  if (!row || row.used || Date.parse(row.expires_at) <= Date.now() || row.client_id !== clientId || row.redirect_uri !== String(body.redirect_uri || '')) return json({ error: 'invalid_grant' }, 400);
  const challengeBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)); let challengeBinary = ''; for (const byte of new Uint8Array(challengeBytes)) challengeBinary += String.fromCharCode(byte);
  const challenge = btoa(challengeBinary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  if (challenge !== row.code_challenge) return json({ error: 'invalid_grant' }, 400);
  // Single use: only the request that flips used 0 -> 1 may mint credentials.
  const { rows: claimed } = await executeTursoQuery(env, 'UPDATE mcp_oauth_code_records SET used = 1 WHERE id = ? AND used = 0 RETURNING id', [row.id]);
  if (!claimed || claimed.length !== 1) return json({ error: 'invalid_grant' }, 400);
  const access = randomToken('cm_at_'); const refresh = randomToken('cm_rt_');
  await ent.mcp_oauth_access.create({ access_token_hash: await digest(access), refresh_token_hash: await digest(refresh), user_id: String(row.user_id), client_id: row.client_id, scope: 'mcp', resource: expectedResource, expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(), refresh_expires_at: new Date(Date.now() + 30 * 86400000).toISOString(), revoked: false });
  return json({ access_token: access, token_type: 'Bearer', expires_in: 3600, refresh_token: refresh, scope: 'mcp' });
}

if (body.grant_type === 'refresh_token') {
  const refresh = String(body.refresh_token || '');
  // Reject blank/short values before hashing: SHA-256 of '' is a fixed, public
  // constant, so an empty token must never reach the hash lookup.
  if (refresh.length < 20) return json({ error: 'invalid_grant' }, 400);
  const refreshHash = await digest(refresh);
  const rows = await ent.mcp_oauth_access.filter({ refresh_token_hash: refreshHash });
  const row = rows && rows[0];
  if (!row || row.revoked || row.resource !== expectedResource || row.client_id !== clientId || Date.parse(row.refresh_expires_at || '') <= Date.now()) return json({ error: 'invalid_grant' }, 400);
  const access = randomToken('cm_at_'); const refreshNext = randomToken('cm_rt_');
  // Rotation is atomic and conditional on the refresh hash we just validated.
  // Two concurrent refreshes would otherwise both mint credentials and the
  // losing client would be left holding a token that no longer exists.
  const { rows: rotated } = await executeTursoQuery(env, 'UPDATE mcp_oauth_accesses SET access_token_hash = ?, refresh_token_hash = ?, expires_at = ?, refresh_expires_at = ? WHERE id = ? AND refresh_token_hash = ? AND revoked = 0 RETURNING id', [await digest(access), await digest(refreshNext), new Date(Date.now() + 60 * 60 * 1000).toISOString(), new Date(Date.now() + 30 * 86400000).toISOString(), row.id, refreshHash]);
  if (!rotated || rotated.length !== 1) return json({ error: 'invalid_grant' }, 400);
  return json({ access_token: access, token_type: 'Bearer', expires_in: 3600, refresh_token: refreshNext, scope: row.scope || 'mcp' });
}

return json({ error: 'unsupported_grant_type' }, 400);