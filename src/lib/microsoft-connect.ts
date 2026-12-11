/**
 * Starting a Microsoft sign-in, in one place.
 *
 * Microsoft's sign-in page sends `X-Frame-Options: DENY`, so it can never render
 * inside the editor's preview frame — the flow has to run in a real top-level
 * tab. Two pages now start it (Accounts for a new connection, Permissions to
 * re-consent after changing scopes), so the tab handling lives here rather than
 * being copied into both.
 */
import { getAuthToken } from "@/lib/auth";

export interface MicrosoftConnectResult {
  /** Microsoft consent URL, usable as a manual fallback link. */
  url: string;
  /** The tab opened for the flow, when the browser allowed one. */
  tab: Window | null;
}

export type MicrosoftConnectError = Error & { notConfigured?: boolean };

/**
 * Resolve the Microsoft authorization URL for an account and hand it to a tab.
 *
 * MUST be called synchronously from the click handler: `window.open` is only
 * treated as a user gesture while the click is still on the stack, so the blank
 * tab is opened before the network round trip begins.
 */
export async function startMicrosoftConnect(
  email: string,
  accountType: string,
  scopes?: string[]
): Promise<MicrosoftConnectResult> {
  const token = getAuthToken();
  if (!token) {
    throw new Error("Your Connect-Me session expired. Reload the page and sign in again.");
  }

  let tab: Window | null = null;
  try {
    tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
  } catch {
    tab = null;
  }

  const params = new URLSearchParams({ email, type: accountType });
  // Microsoft grants what this request asks for and nothing else, so the exact
  // set the user has switched on is sent through. The server still adds the
  // sign-in scopes and drops anything the account type or plan cannot have.
  if (scopes && scopes.length > 0) params.set("scopes", scopes.join(","));
  let resp: Response;
  try {
    resp = await fetch(`/api/ms-connect?${params.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch (error) {
    tab?.close();
    throw new Error("Couldn't reach Connect-Me to start Microsoft sign-in.");
  }

  const raw = await resp.text();
  let data: { url?: string; error?: string; message?: string; not_configured?: boolean } = {};
  try {
    data = raw ? (JSON.parse(raw) as typeof data) : {};
  } catch {
    data = {};
  }

  if (data.not_configured) {
    tab?.close();
    const error = new Error(
      "Microsoft sign-in isn't configured yet — the app owner needs to add the Entra client id and secret in Settings."
    ) as MicrosoftConnectError;
    error.notConfigured = true;
    throw error;
  }

  if (!resp.ok || !data.url) {
    tab?.close();
    throw new Error(
      data.message || data.error || `Microsoft sign-in couldn't start (HTTP ${resp.status}).`
    );
  }

  // The editor preview runs in a cross-origin iframe whose storage is
  // partitioned, so a fresh top-level tab cannot see this session. Route it
  // through /ms-start, which seeds the token (carried in the URL hash, never
  // sent to a server) and then continues to Microsoft. Top-level production
  // goes straight to Microsoft.
  const inFrame = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();
  const handoff = inFrame
    ? `${window.location.origin}/ms-start#${new URLSearchParams({ t: token, u: data.url }).toString()}`
    : data.url;

  if (tab && !tab.closed) {
    tab.location.href = handoff;
  }

  return { url: handoff, tab };
}