/**
 * Scroll to `#section` after an in-app navigation. Platform-owned.
 *
 * `<Link to="/#pricing">` and `navigate("/#pricing")` change the URL with
 * history.pushState, which never scrolls: the address bar changes and the page
 * stays put. A first visit to `/#pricing` misses too, because the browser looks
 * for the section before React has rendered it.
 *
 * This module fixes all three without touching any page or the router:
 * - history.pushState to a URL with a `#section` (a router link or a
 *   `navigate()` call from a button, on the same route or another one) scrolls
 *   to that element once it exists.
 * - Clicking a router link to the hash the page is ALREADY on (the router
 *   replaces the URL instead of pushing it) scrolls again.
 * - On load with a hash in the URL, it waits for the section to render, then
 *   scrolls to it.
 *
 * Left alone on purpose: plain `<a href="#pricing">` links (the browser already
 * scrolls them), history.replaceState outside such a click (scroll-spy code that
 * rewrites the hash while the visitor scrolls must not yank the page), and a
 * click whose handler cancelled it without navigating (a modal opener).
 *
 * scrollIntoView() honours the page's CSS `scroll-behavior` and each section's
 * `scroll-margin-top`, exactly like a native anchor jump.
 *
 * Imported once from src/main.tsx. DO NOT remove that import.
 */

const NAVIGATION_WAIT_MS = 3000;
const FIRST_LOAD_WAIT_MS = 8000;
const POLL_MS = 50;

type HashScrollWindow = Pick<Window, "location" | "history" | "setTimeout" | "clearTimeout"> & {
  document: Pick<Document, "getElementById" | "addEventListener">;
};

// "#pricing" -> "pricing". A fragment that carries data rather than naming a
// section (`#access_token=...` on /callback, `#/route` hash-router paths) is
// not a scroll target.
export function sectionIdFromHash(hash: string): string | null {
  if (!hash || hash.length < 2 || hash[0] !== "#") return null;
  let id = hash.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    // Keep the raw id if it is not valid percent-encoding.
  }
  if (!id || /[=&/]/.test(id)) return null;
  return id;
}

function findAnchor(target: EventTarget | null): HTMLAnchorElement | null {
  const node = target as (Element & { closest?: (s: string) => Element | null }) | null;
  if (!node || typeof node.closest !== "function") return null;
  return node.closest("a[href]") as HTMLAnchorElement | null;
}

export function installHashScroll(win: HashScrollWindow): void {
  let pending: number | null = null;
  let replacedUrlDuringEvent: string | null = null;

  const sameDocumentUrl = (raw: string | URL | null | undefined): URL | null => {
    if (raw === null || raw === undefined) return null;
    try {
      const url = new URL(String(raw), win.location.href);
      return url.origin === win.location.origin ? url : null;
    } catch {
      return null;
    }
  };

  // Wait (bounded) until the URL still shows this path + hash and the section
  // exists, then scroll. A newer request replaces an older one.
  const scrollWhenReady = (url: URL, waitMs: number) => {
    const id = sectionIdFromHash(url.hash);
    if (!id) return;
    if (pending !== null) win.clearTimeout(pending);
    const deadline = Date.now() + waitMs;
    const attempt = () => {
      pending = null;
      if (win.location.pathname !== url.pathname || win.location.hash !== url.hash) return;
      const el = win.document.getElementById(id);
      if (el) {
        el.scrollIntoView();
        return;
      }
      if (Date.now() < deadline) pending = win.setTimeout(attempt, POLL_MS);
    };
    // Defer one tick so the router has started rendering the new location.
    pending = win.setTimeout(attempt, 0);
  };

  const history = win.history;
  const originalPushState = history.pushState;
  const originalReplaceState = history.replaceState;

  history.pushState = function (data: unknown, unused: string, url?: string | URL | null) {
    originalPushState.call(history, data, unused, url);
    const target = sameDocumentUrl(url);
    if (target) scrollWhenReady(target, NAVIGATION_WAIT_MS);
  } as History["pushState"];

  history.replaceState = function (data: unknown, unused: string, url?: string | URL | null) {
    originalReplaceState.call(history, data, unused, url);
    const target = sameDocumentUrl(url);
    // Remembered for the click handler below only; a replace never scrolls on its own.
    replacedUrlDuringEvent = target ? target.href : null;
    win.setTimeout(() => {
      replacedUrlDuringEvent = null;
    }, 0);
  } as History["replaceState"];

  // Re-clicking a router link to the hash the page is already on: the router
  // REPLACES the identical URL inside the click, so nothing was pushed.
  win.document.addEventListener("click", (event: MouseEvent) => {
    if (!event.defaultPrevented || replacedUrlDuringEvent === null) return;
    const anchor = findAnchor(event.target);
    const target = anchor ? sameDocumentUrl(anchor.href) : null;
    if (target && target.href === replacedUrlDuringEvent) scrollWhenReady(target, NAVIGATION_WAIT_MS);
  });

  if (sectionIdFromHash(win.location.hash)) {
    scrollWhenReady(new URL(win.location.href), FIRST_LOAD_WAIT_MS);
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  installHashScroll(window);
}
