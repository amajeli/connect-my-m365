import { useState } from "react";
import { getAuthToken, useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertCircle, Shield } from "lucide-react";
import { useSearchParams } from "react-router-dom";

const MCP_RESOURCE = String(
  import.meta.env.VITE_MCP_ENDPOINT_URL || `${window.location.origin}/mcp`
).replace(/\/$/, "");

type Decision = "authorize" | "deny";

export default function McpAuthorizePage() {
  const { user, loading } = useAuth();
  const [searchParams] = useSearchParams();
  const [busy, setBusy] = useState<Decision | null>(null);
  const [error, setError] = useState<string | null>(null);

  const clientId = searchParams.get("client_id") || "";
  const redirectUri = searchParams.get("redirect_uri") || "";
  const codeChallenge = searchParams.get("code_challenge") || "";
  const state = searchParams.get("state") || "";
  const resource = searchParams.get("resource") || MCP_RESOURCE;
  const validRequest = Boolean(
    clientId && redirectUri && codeChallenge &&
    searchParams.get("response_type") === "code" &&
    searchParams.get("code_challenge_method") === "S256"
  );

  async function decide(decision: Decision) {
    if (!validRequest || busy) return;
    setBusy(decision);
    setError(null);
    try {
      const token = getAuthToken();
      if (!token) throw new Error("Your Connect-Me session expired. Sign in again to continue.");
      const response = await fetch("/api/mcp/oauth/authorize", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: decision === "deny" ? "deny" : undefined,
          client_id: clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          code_challenge: codeChallenge,
          code_challenge_method: "S256",
          state,
          resource,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.redirect_uri) {
        throw new Error(data.error_description || data.error || "Connect-Me couldn't complete this authorization request.");
      }
      window.location.assign(data.redirect_uri);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Connect-Me couldn't complete this authorization request.");
      setBusy(null);
    }
  }

  if (loading) {
    return <main className="grid min-h-screen place-items-center p-4"><p className="text-sm text-muted-foreground">Checking your Connect-Me session…</p></main>;
  }

  return (
    <main className="grid min-h-screen place-items-center bg-background px-4 py-10 text-foreground">
      <Card className="w-full max-w-lg shadow-[var(--shadow-elegant)]">
        <CardHeader>
          <div className="mb-2 grid h-11 w-11 place-items-center rounded-xl bg-primary text-primary-foreground">
            <Shield className="h-5 w-5" aria-hidden="true" />
          </div>
          <CardTitle className="font-display text-xl">Authorize an MCP client</CardTitle>
          <CardDescription>
            {user ? `Signed in as ${user.email}.` : "Connect-Me sign-in is required to continue."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {validRequest ? (
            <>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Allow this client to use the Microsoft 365 accounts you connected to Connect-Me. It can read your data, and it can create or send Teams chats and messages only where you switched on that write permission for the account. Everything follows your approved Microsoft permissions and Connect-Me filters.
              </p>
              <div className="rounded-md border border-border bg-muted/50 p-3">
                <p className="text-xs font-medium">Requested access</p>
                <p className="mt-1 text-sm">
                  Read connected Outlook, calendar, OneDrive, and Teams data. Send Teams chats and
                  channel messages only for accounts where you enabled that write permission.
                </p>
              </div>
            </>
          ) : (
            <div role="alert" className="flex gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>This authorization request is incomplete or does not use OAuth authorization code with PKCE (S256).</p>
            </div>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => void decide("deny")} disabled={!validRequest || busy !== null}>
              {busy === "deny" ? "Returning to client…" : "Cancel"}
            </Button>
            <Button type="button" onClick={() => void decide("authorize")} disabled={!validRequest || busy !== null}>
              {busy === "authorize" ? "Authorizing…" : "Authorize"}
            </Button>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            You do not need to generate or paste a personal bearer credential. Your MCP client receives its OAuth access token after you approve.
          </p>
        </CardContent>
      </Card>
    </main>
  );
}