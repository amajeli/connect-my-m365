import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { getAuthToken, overskill, useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

type Status = "working" | "success" | "error";

/**
 * Landing page for the Microsoft Entra OAuth round trip (/ms-callback).
 * Microsoft redirects here with ?code=...; we exchange it server-side
 * (/api/ms-exchange), trigger the first sync (/api/ms-sync), then send the
 * user back to the accounts page.
 */
export default function MicrosoftCallbackPage() {
  const { user, loading } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState<Status>("working");
  const [message, setMessage] = useState("Signing you into Microsoft…");
  const started = useRef(false);

  useEffect(() => {
    if (loading || started.current) return;

    const error = searchParams.get("error");
    const errorDescription = searchParams.get("error_description");
    if (error) {
      setStatus("error");
      setMessage(
        error === "access_denied"
          ? "You declined the Microsoft consent screen — nothing was connected."
          : `Microsoft sign-in failed: ${errorDescription || error}`
      );
      return;
    }

    const code = searchParams.get("code");
    if (!code) {
      setStatus("error");
      setMessage("Microsoft did not return an authorization code. Try connecting again.");
      return;
    }

    if (!user) {
      setStatus("error");
      setMessage("You need to be signed in to Connect-Me before connecting a Microsoft account.");
      return;
    }

    started.current = true;

    (async () => {
      try {
        const token = getAuthToken();
        const exchangeResp = await fetch("/api/ms-exchange", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ code, state: searchParams.get("state") || "" }),
        });
        const exchangeData = await exchangeResp.json().catch(() => ({}));
        if (!exchangeResp.ok) {
          throw new Error(exchangeData.error || "Could not finish the Microsoft sign-in.");
        }

        setMessage(`Connected ${exchangeData.email}. Syncing your mail and calendar…`);

        // First sync — if this fails we still count the connection as success
        // (the user can retry from the Accounts page). Look the account id up
        // from the accounts list (ms-exchange upserts by email).
        const accountEmail = exchangeData.email as string;
        const accounts = await overskill.entities.connector_account.filter({ email: accountEmail });
        const accountId = accounts && accounts[0] ? accounts[0].id : "";
        const syncResp = accountId
          ? await fetch("/api/ms-sync", {
              method: "POST",
              headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ account_id: accountId }),
            }).catch(() => null)
          : null;

        setStatus("success");
        setMessage(
          syncResp && syncResp.ok
            ? `${accountEmail} is connected and synced.`
            : `${accountEmail} is connected. The first sync needs a retry from the Accounts page.`
        );
        window.setTimeout(() => navigate("/accounts"), 1600);
      } catch (err) {
        console.error("Microsoft callback failed:", err);
        setStatus("error");
        setMessage((err as Error).message || "Something went wrong finishing the connection.");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, user, searchParams]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-sm p-8 text-center">
        {status === "working" && (
          <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        )}
        {status === "success" && <CheckCircle2 className="mx-auto mb-4 h-8 w-8 text-primary" />}
        {status === "error" && <AlertCircle className="mx-auto mb-4 h-8 w-8 text-destructive" />}
        <h1 className="font-display text-lg font-semibold">
          {status === "working" ? "Connecting Microsoft" : status === "success" ? "Connected" : "Connection failed"}
        </h1>
        <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{message}</p>
        {status === "error" && (
          <div className="mt-5 flex justify-center gap-2">
            <Button variant="outline" size="sm" onClick={() => navigate("/accounts")}>
              Back to accounts
            </Button>
            {!user && (
              <Button size="sm" onClick={() => navigate("/login?redirect=/accounts")}>
                Sign in first
              </Button>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}