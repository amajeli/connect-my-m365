const raw = request.url;
const parsed = new URL(raw);
const target = new URL('/mcp/authorize', (env.MCP_PUBLIC_URL || parsed.origin).replace(/\/$/, '') + '/');
for (const [key, value] of parsed.searchParams.entries()) target.searchParams.set(key, value);
return Response.redirect(target.toString(), 302);