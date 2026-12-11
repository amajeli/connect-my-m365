import { useEffect, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { overskill } from "@/lib/auth";
import { Card } from "@/components/ui/card";

/**
 * Microsoft sign-in handoff for the editor preview.
 *
 * Microsoft's sign-in page refuses to render inside a frame, so the consent
 * round trip has to happen in a real top-level tab. In the preview the app runs
 * inside a cross-origin iframe whose localStorage is storage-partitioned, so a
 * brand-new tab cannot see the session token the iframe holds — the callback
 * page would land signed out and the exchange would 401.
 *
 * This route is opened top-level with the token in the URL *hash* (never sent
 * to a server, stripped from history immediately), seeds that tab's session,
 * then replaces itself with the Microsoft consent URL. On the way back
 * /ms-callback finds a valid session and finishes the exchange.
 *
 * In production the app is already top-level, so the flow skips this hop.
 */
export default function MicrosoftStartPage() {
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const hash = window.location.hash.replace(/^#/, "");
    const params = new URLSearchParams(hash);
    const token = params.get("t");
    const target = params.get("u");

    // Drop the token from the address bar / history entry before navigating on.
    try {
      window.history.replaceState(null, "", window.location.pathname);
    } catch {
      /* history may be unavailable — the hash is not sent to any server anyway */
    }

    if (token) {
      try {
        overskill.auth.setToken(token);
      } catch (err) {
        console.error("Could not seed the session for the Microsoft tab:", err);
      }
    }

    if (!target) {
      setError("This sign-in link is incomplete. Go back to Connect-Me and try again.");
      return;
    }

    window.location.replace(target);
  }, []);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-sm p-8 text-center">
        {error ? (
          <>
            <AlertCircle className="mx-auto mb-4 h-8 w-8 text-destructive" />
            <h1 className="font-display text-lg font-semibold">Sign-in link expired</h1>
            <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{error}</p>
          </>
        ) : (
          <>
            <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            <h1 className="font-display text-lg font-semibold">Opening Microsoft</h1>
            <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
              Taking you to the Microsoft sign-in page…
            </p>
          </>
        )}
      </Card>
    </div>
  );
}