// PLATFORM-MANAGED: WhopElementsCheckout — the Whop Elements checkout surface
// (hosted-runtime path). Render this wherever the app sells access to ONE plan.
//
// Usage (planId ALWAYS from import.meta.env.VITE_PLAN_*, never a literal):
//   <WhopElementsCheckout planId={import.meta.env.VITE_PLAN_PRO} />
//
// Contract this component owns so page code never has to:
//   - MINTS THE PURCHASE IDENTITY SERVER-SIDE FIRST (mintCheckoutIdentity from
//     @/lib/whop → /api/whop/checkout-session → Whop::GeneratedAppCheckoutSession).
//     That server seam is the ONE money identity: it refuses a plan that isn't
//     an active plan on THIS app, refuses an origin that isn't one of the
//     app's hosts, inserts the checkout intent, and composes the metadata blob
//     (kind + checkout_intent_token + overskill ids) the fulfillment webhook
//     trusts. The Elements checkout mounts a client-minted checkout session
//     (the element cannot mount from a ch_xxx configuration), so this
//     component passes that server blob to the element VERBATIM — and REFUSES
//     to mount at all when the identity is missing (fail closed: a checkout
//     that cannot be fulfilled must not be able to take money).
//   - Loads the hosted runtime via loadWhopElements() (@/lib/whop-elements) —
//     NEVER hand-roll the script tag or call window.WhopElements directly.
//   - Mounts the Checkout element and destroys it on unmount. The element
//     renders in its OWN iframe; page CSS cannot reach inside it.
//   - EVERY checkout option is CREATE-TIME. Changing planId / quantity /
//     promoCode remounts a fresh checkout (which re-mints the identity).
//     Appearance is the one live-updatable thing and follows the theme prop
//     without a remount.
//   - Uses the SERVER's redirect (the app's own /checkout/complete on an
//     allowed host). onComplete navigates a paid buyer there, with the receipt
//     id; returnUrl remains the off-site payment fallback. Fulfillment is
//     webhook-driven; never grant access from browser code.
//   - Hands off its loading skeleton at onLoaderStart; surfaces onError as an
//     honest inline state (blank space with a console-only error is the
//     documented failure mode we refuse to ship).
//   - NEVER SPINS FOREVER (#7803). The runtime download is bounded by the
//     loader, and a mounted frame that has not reported ready within
//     WHOP_CHECKOUT_FRAME_TIMEOUT_MS becomes the error state with Retry. Every
//     failure after the server mint also offers the hosted page for the SAME
//     server-minted checkout, so a browser that cannot start the embedded
//     frame (content blocker, private-mode restriction) can still pay. The
//     link navigates THIS tab on purpose: the intent token claimPurchase
//     sends lives in sessionStorage, which a new tab does not inherit — a
//     buyer returning to /checkout/complete in a new tab could pay and look
//     unpaid. It is not offered with a promoCode or a quantity above 1,
//     because the hosted page cannot carry either (full price, one unit).
//   - A runtime download that ERRORS (WhopElementsLoadError) is reported as
//     what it almost always is: the payment provider's host blocked on the
//     buyer's side (ad/tracker blocker, DNS filter, HTTPS-inspecting AV). The
//     copy names the host so the buyer can allow it, and points at the
//     hosted button when one is on offer.

import * as React from "react";
import { AlertCircle, Loader2, RefreshCw } from "lucide-react";
import {
  hostedCheckoutUrl,
  loadWhopElements,
  WHOP_CHECKOUT_FRAME_TIMEOUT_MS,
  WHOP_ELEMENTS_BLOCKED_COPY,
  WHOP_ELEMENTS_BLOCKED_HOSTED_HINT,
  WHOP_ELEMENTS_STALLED_COPY,
  WhopElementsLoadError,
  WhopElementsLoadTimeoutError,
  type WhopCheckoutElementError,
  type WhopCheckoutElementHandle,
  type WhopCheckoutGroupHandle,
} from "@/lib/whop-elements";
import {
  CheckoutSessionRateLimitError,
  CheckoutUnavailableError,
  mintCheckoutIdentity,
  type CheckoutIdentity,
} from "@/lib/whop";

// Buyer-visible copy ONLY — never render a raw internal error string here
// (independent review D1: loader failures leak the processor brand and the
// rate-limit error's message is a literal token; the platform rule forbids
// naming the processor in buyer-visible text). The real error goes to
// console + the onError telemetry callback. ONE deliberate exception: the
// blocked-runtime copy (WHOP_ELEMENTS_BLOCKED_COPY, from the loader) names the
// runtime's HOSTNAME, because a buyer whose blocker refused it needs that
// exact host to allow it — the hostname is the instruction, not an error dump.
const GENERIC_CHECKOUT_ERROR_COPY =
  "We couldn't load the checkout. Please try again.";
const CHECKOUT_BUSY_COPY =
  "Checkout is busy right now — please try again in a moment.";
const CHECKOUT_STALLED_COPY = WHOP_ELEMENTS_STALLED_COPY;
const CHECKOUT_BLOCKED_COPY = WHOP_ELEMENTS_BLOCKED_COPY;

// One custom event per stall on the app's own analytics route, so the rate is
// visible per app. Sent directly (not through @/lib/analytics) so this file
// stays self-contained when it is refreshed into an older app. Never throws.
function reportCheckoutStall(stage: "runtime" | "frame" | "frame_slow") {
  try {
    fetch("/__analytics", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      body: JSON.stringify({
        type: "custom",
        path: window.location.pathname,
        eventName: "checkout_frame_stalled",
        properties: { stage },
      }),
    })
      .then((res) => res.text())
      .catch(() => {});
  } catch {
    // Telemetry must never break checkout.
  }
}

// Auto-retry a transient 429 (per-IP mint cap) after the server's Retry-After
// window — parity with the legacy lane's session-hook backoff (same cap).
// Bounded so a genuinely rate-limited buyer still gets a Retry affordance
// rather than an infinite spinner.
const MAX_RATE_LIMIT_BACKOFF_ATTEMPTS = 2;

// Module-owned, like WhopPayments' mintPaymentsIdentity. Retry's cleanup
// must not reject this promise: the next attempt awaits the same one.
function mintCheckoutWithBackoff(plan: string): Promise<CheckoutIdentity> {
  return (async () => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await mintCheckoutIdentity(plan);
      } catch (error) {
        if (
          error instanceof CheckoutSessionRateLimitError &&
          attempt < MAX_RATE_LIMIT_BACKOFF_ATTEMPTS
        ) {
          await new Promise((resolve) =>
            setTimeout(resolve, error.retryAfterMs)
          );
          continue;
        }
        throw error;
      }
    }
  })();
}

function buyerSafeCheckoutErrorCopy(error: unknown): string {
  // CheckoutUnavailableError.message is composed server-aware and already fit
  // to show (it names WHICH cause without naming the processor).
  if (error instanceof CheckoutUnavailableError) return error.message;
  if (error instanceof CheckoutSessionRateLimitError) return CHECKOUT_BUSY_COPY;
  return GENERIC_CHECKOUT_ERROR_COPY;
}

export interface WhopElementsCheckoutProps {
  /** Whop plan id — ALWAYS from import.meta.env.VITE_PLAN_*, never a literal. */
  planId: string;
  /** Default 1. Plans that disallow multiples refuse >1 at mount. */
  quantity?: number;
  /** Applied before the buyer sees a price; invalid codes open at full price. */
  promoCode?: string;
  /** UTM/funnel attribution for the seller's reporting (utmSource, funnelId, …). */
  attribution?: Record<string, string | undefined>;
  theme?: "light" | "dark" | "system";
  className?: string;
  onReady?: () => void;
  onError?: (error: WhopCheckoutElementError) => void;
}

type SurfaceState = "loading" | "ready" | "error";

function resolveThemeAppearance(theme: "light" | "dark" | "system") {
  const resolved =
    theme === "system"
      ? window.matchMedia?.("(prefers-color-scheme: dark)")?.matches
        ? "dark"
        : "light"
      : theme;
  return { theme: { appearance: resolved } };
}

export function WhopElementsCheckout({
  planId,
  quantity,
  promoCode,
  attribution,
  theme = "system",
  className,
  onReady,
  onError,
}: WhopElementsCheckoutProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const groupRef = React.useRef<WhopCheckoutGroupHandle | null>(null);
  const [state, setState] = React.useState<SurfaceState>("loading");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [hostedUrl, setHostedUrl] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  // Keyed by create-time options, not by Retry's attempt. A second click
  // awaits the mint already in flight (including its 429 sleep) instead of
  // clearing a good hosted link and minting again.
  const checkoutMintRef = React.useRef<{
    key: string;
    promise: Promise<CheckoutIdentity>;
    identity: CheckoutIdentity | null;
  } | null>(null);

  // Latest-value refs keep the element's callbacks identity-stable while the
  // mount effect stays keyed on create-time options only.
  const onReadyRef = React.useRef(onReady);
  const onErrorRef = React.useRef(onError);
  React.useEffect(() => {
    onReadyRef.current = onReady;
    onErrorRef.current = onError;
  });

  // Create-time options are serialized into ONE key: any change remounts a
  // fresh checkout (the runtime's own rule — see the header comment), which
  // also re-mints the server identity for the new plan. Theme is deliberately
  // EXCLUDED: appearance updates live without a remount. promoCode stays in
  // the key: the checkout element applies it only at create time (update()
  // is appearance and locale), so a late promo cannot be painted onto the
  // live iframe. That remount is also what drops a full-price hosted link.
  const createKey = React.useMemo(
    () =>
      JSON.stringify([
        planId,
        quantity ?? null,
        promoCode ?? null,
        attribution ?? null,
      ]),
    [planId, quantity, promoCode, attribution]
  );

  React.useEffect(() => {
    if (!planId) {
      setState("error");
      setErrorMessage("This checkout isn't configured yet (missing plan).");
      return;
    }

    let cancelled = false;
    let completionNavigated = false;
    let element: WhopCheckoutElementHandle | null = null;
    let frameTimer: ReturnType<typeof setTimeout> | undefined;
    let loaderStarted = false;
    // THE RULE: the element's own events mean exactly what they meant before
    // the watchdog existed — whatever order they arrive in (ready then error,
    // error then ready; Whop's frame recovers by itself from a late boot).
    // The watchdog adds ONE new terminal state and nothing else: `tornDown`,
    // set only when it destroyed an element that never reported. Two earlier
    // attempts kept extra "settled"/"failed" state over the events and each
    // broke an ordering (a hidden error, then a hidden working form).
    //   frameReported — the element said ready or error at least once, so
    //     there is nothing left for the watchdog to decide (also covers a
    //     runtime that reports from inside mount(), before the timer exists).
    //   tornDown — the element is gone; its late events are ignored.
    let frameReported = false;
    let tornDown = false;
    setState("loading");
    setErrorMessage(null);

    const options = JSON.parse(createKey) as [
      string,
      number | null,
      string | null,
      Record<string, string | undefined> | null,
    ];
    const [plan, qty, promo, attributionInput] = options;
    // The hosted page charges the plan's own price for one unit.
    const hostedAllowed = !promo && (qty ?? 1) <= 1;
    const sameMint =
      checkoutMintRef.current && checkoutMintRef.current.key === createKey
        ? checkoutMintRef.current
        : null;
    const reusedIdentity = sameMint?.identity ?? null;
    if (!hostedAllowed) {
      setHostedUrl(null);
    } else if (reusedIdentity) {
      setHostedUrl(hostedCheckoutUrl(reusedIdentity.sessionId));
    } else if (!sameMint) {
      setHostedUrl(null);
    }

    // The hosted page is offered only for a checkout the server DID mint. A
    // failure can land before the mint resolves (a blocked runtime errors at
    // once), so the offer is remembered and made when the identity arrives.
    // Retry awaits the same promise, including a 429 sleep; cleanup only
    // skips setState and must not reject that mint.
    let mintedSessionId: string | null = reusedIdentity
      ? reusedIdentity.sessionId
      : null;
    let hostedWanted = Boolean(hostedAllowed && reusedIdentity);
    const offerHostedCheckout = () => {
      if (!hostedAllowed) return;
      hostedWanted = true;
      if (!cancelled && mintedSessionId) {
        setHostedUrl(hostedCheckoutUrl(mintedSessionId));
      }
    };

    let mintPromise: Promise<CheckoutIdentity>;
    if (sameMint) {
      mintPromise = sameMint.promise;
    } else {
      const record: {
        key: string;
        promise: Promise<CheckoutIdentity>;
        identity: CheckoutIdentity | null;
      } = { key: createKey, identity: null, promise: undefined! };
      record.promise = mintCheckoutWithBackoff(plan)
        .then((identity) => {
          record.identity = identity;
          return identity;
        })
        .catch((error: unknown) => {
          if (checkoutMintRef.current === record) checkoutMintRef.current = null;
          throw error;
        });
      checkoutMintRef.current = record;
      mintPromise = record.promise;
    }

    // The runtime load and the server identity mint are independent — run them
    // in parallel; the mount waits on both.
    const minted = mintPromise.then((identity) => {
      if (!cancelled) mintedSessionId = identity.sessionId;
      if (hostedWanted) offerHostedCheckout();
      return identity;
    });
    Promise.all([loadWhopElements(), minted])
      .then(([WhopElements, identity]: [
        Awaited<ReturnType<typeof loadWhopElements>>,
        CheckoutIdentity,
      ]) => {
        if (cancelled || !containerRef.current) return;

        // FAIL CLOSED — never mount an identity-less checkout. Without the
        // server metadata (which embeds the checkout_intent_token) the
        // fulfillment webhook refuses the purchase (untrusted_checkout_context)
        // and the buyer would pay and then look unpaid. The redirect is part
        // of the same server-owned identity (independent review D5): a
        // browser-composed returnUrl must never enter the money path, so a
        // missing redirectUrl refuses too. A worker that predates the identity
        // fields returns nulls; refuse and say so.
        if (
          !identity.metadata ||
          !identity.metadata.checkout_intent_token ||
          !identity.redirectUrl
        ) {
          setState("error");
          setErrorMessage(
            "Checkout is temporarily unavailable. Please try again shortly."
          );
          onErrorRef.current?.({ message: "checkout_identity_unavailable" });
          return;
        }

        const whop = WhopElements({
          locale: "en",
          appearance: resolveThemeAppearance(theme),
        });
        const group = whop.checkout.create({
          // The SERVER's plan id (it validated the plan belongs to this app).
          plan: identity.planId,
          ...(qty ? { quantity: qty } : {}),
          ...(promo ? { promoCode: promo } : {}),
          ...(attributionInput ? { attribution: attributionInput } : {}),
          // The server-composed purchase identity, VERBATIM. Never add,
          // remove, or rewrite keys here — the webhook trust gate verifies the
          // embedded intent token against the server's own record.
          metadata: identity.metadata,
          // The SERVER's redirect, unconditionally: the app's own public
          // /checkout/complete on a validated allowed host. No browser-composed
          // fallback (independent review D5) — a missing redirect fails closed
          // above instead. Keep that route public and fulfill from webhooks.
          returnUrl: identity.redirectUrl,
          // Whop may leave a paid buyer on its claim/success screen (#7006).
          // The group event fires before returnUrl navigation. Only a payment
          // result reaches our completion page; setup/waitlist is not a sale.
          onComplete: (completion: { result: string; paymentId?: string }) => {
            if (
              cancelled ||
              completionNavigated ||
              completion.result !== "payment" ||
              !/^pay_[A-Za-z0-9]+$/.test(completion.paymentId ?? "")
            ) return;

            const redirect = new URL(identity.redirectUrl);
            redirect.searchParams.set("payment", completion.paymentId!);
            redirect.searchParams.set("status", "succeeded");
            completionNavigated = true;
            window.location.assign(redirect.toString());
          },
        });
        groupRef.current = group;

        element = group.create("checkout", {
          onLoaderStart: () => {
            // The element's own skeleton has painted — the earliest moment we
            // can hand off our loading state without ever exposing a blank.
            loaderStarted = true;
            if (!cancelled && !tornDown) setState("ready");
          },
          onReady: () => {
            frameReported = true;
            clearTimeout(frameTimer);
            if (cancelled || tornDown) return;
            // A slow or recovered frame that did finish needs no way around it.
            hostedWanted = false;
            setHostedUrl(null);
            setState("ready");
            onReadyRef.current?.();
          },
          onError: (error) => {
            frameReported = true;
            clearTimeout(frameTimer);
            if (cancelled || tornDown) return;
            setState("error");
            offerHostedCheckout();
            // The element's own error messages are internal (e.g. a raw JS
            // TypeError from inside its frame) — buyer-safe copy only; the
            // real error goes to console + the telemetry callback (D1).
            console.error("[WhopElementsCheckout] element error:", error);
            setErrorMessage(GENERIC_CHECKOUT_ERROR_COPY);
            onErrorRef.current?.(error);
          },
        });
        element.mount(containerRef.current);

        // Watchdog: the frame can fail to start with NO event at all. Nothing
        // short of onReady proves it is usable.
        if (frameReported) return;
        frameTimer = setTimeout(() => {
          if (cancelled || frameReported) return;
          offerHostedCheckout();
          if (loaderStarted) {
            // The element painted but never finished. It may still be usable,
            // so it is NOT torn down (the buyer may be typing) — the hosted
            // link is offered beside it.
            reportCheckoutStall("frame_slow");
            return;
          }
          tornDown = true;
          reportCheckoutStall("frame");
          try {
            element?.destroy();
          } catch {
            // Nothing mounted to destroy.
          }
          element = null;
          groupRef.current = null;
          setState("error");
          setErrorMessage(CHECKOUT_STALLED_COPY);
          console.error("[WhopElementsCheckout] checkout frame never started");
          onErrorRef.current?.({
            message: "checkout_frame_timeout",
            code: "timeout",
          });
        }, WHOP_CHECKOUT_FRAME_TIMEOUT_MS);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setState("error");
        // Buyer-safe copy only (D1): CheckoutUnavailableError.message is
        // composed to be shown and says WHICH cause it was; every other error
        // (loader failures, exhausted rate-limit backoff, unexpected throws)
        // maps to generic copy. The real error goes to console + telemetry.
        console.error("[WhopElementsCheckout] checkout failed to load:", error);
        if (error instanceof WhopElementsLoadTimeoutError) {
          reportCheckoutStall("runtime");
          setErrorMessage(CHECKOUT_STALLED_COPY);
        } else if (error instanceof WhopElementsLoadError) {
          // The runtime's host was refused — a blocker or the network, never
          // a failed mint (that is CheckoutUnavailableError and friends).
          setErrorMessage(CHECKOUT_BLOCKED_COPY);
        } else {
          setErrorMessage(buyerSafeCheckoutErrorCopy(error));
        }
        // No-op unless the server minted: a refused mint has nothing to open.
        offerHostedCheckout();
        onErrorRef.current?.({
          message:
            error instanceof Error ? error.message : "checkout_load_failed",
        });
      });

    return () => {
      cancelled = true;
      clearTimeout(frameTimer);
      groupRef.current = null;
      try {
        element?.destroy();
      } catch {
        // The frame may already be gone (tab navigation via returnUrl).
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createKey, attempt]);

  // Theme changes restyle the MOUNTED checkout in place (appearance is the
  // one live-updatable option) — never a remount, never lost buyer input.
  React.useEffect(() => {
    if (!groupRef.current) return;
    try {
      groupRef.current.update({ appearance: resolveThemeAppearance(theme) });
    } catch {
      // Appearance is cosmetic — a failed restyle must never break checkout.
    }
  }, [theme]);

  return (
    <div className={className}>
      {state === "loading" ? (
        <div className="flex items-center justify-center gap-2 py-12 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
          <span className="text-sm">Loading secure checkout…</span>
        </div>
      ) : null}
      {state === "error" ? (
        <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
          <AlertCircle className="h-8 w-8 text-destructive" />
          <p className="max-w-md text-sm text-muted-foreground">
            {errorMessage ?? "We couldn't load the checkout. Please retry."}
            {(errorMessage === CHECKOUT_BLOCKED_COPY ||
              errorMessage === CHECKOUT_STALLED_COPY) &&
            hostedUrl
              ? ` ${WHOP_ELEMENTS_BLOCKED_HOSTED_HINT}`
              : null}
          </p>
          <button
            type="button"
            onClick={() => setAttempt((n) => n + 1)}
            className="inline-flex items-center gap-2 rounded-md border px-4 py-2 text-sm font-medium hover:bg-accent"
          >
            <RefreshCw className="h-4 w-4" />
            Retry
          </button>
          {hostedUrl ? (
            <a
              href={hostedUrl}
              className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              data-testid="checkout-hosted-fallback"
            >
              Continue to secure checkout
            </a>
          ) : null}
        </div>
      ) : null}
      {/* Never display:none while booting — the frame sizes itself and needs
          layout. A zero-height clamp hides the boot without breaking it. */}
      <div
        ref={containerRef}
        data-testid="whop-elements-checkout"
        style={state === "ready" ? undefined : { height: 0, overflow: "hidden" }}
      />
      {state === "ready" && hostedUrl ? (
        <p className="mt-3 text-center text-sm text-muted-foreground">
          Trouble paying here?{" "}
          <a
            href={hostedUrl}
            className="font-medium underline underline-offset-4"
            data-testid="checkout-hosted-fallback"
          >
            Continue on the secure checkout page
          </a>
        </p>
      ) : null}
    </div>
  );
}

export default WhopElementsCheckout;
