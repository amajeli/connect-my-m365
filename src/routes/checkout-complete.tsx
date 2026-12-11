// PLATFORM-MANAGED: /checkout/complete — the canonical post-purchase landing.
//
// This is the page the WhopCheckoutEmbed's `returnUrl` points at
// (`${window.location.origin}/checkout/complete`) AND where CheckoutDialog's
// default onComplete navigates. Register it as a PUBLIC route (the buyer is
// anonymous when they land here) — App.tsx already does this; DO NOT recreate
// this file or add a second `/checkout/complete` route.
//
// WHY THIS EXISTS (bolt-buy QA, app 10685, Jun 2026 — the post-purchase auth
// seam bug, 7 consecutive failed daily QA runs): an anonymous buyer completed
// a $0 test-mode checkout and was dumped straight onto a BARE OAuth sign-in
// page (`/auth/<token>/sign_in`) with:
//   1. no purchase-confirmation messaging, and
//   2. an EMPTY email field (the captured checkout email was never threaded).
// Two prior fixes (#1652 prefill, #1660 returnUrl) never engaged because the
// template shipped NO `/checkout/complete` route at all — the returnUrl
// pointed at a 404, and the in-SPA onComplete blind-navigated to /login.
//
// This route closes the seam: it shows the buyer their purchase succeeded,
// resolves the checkout email, and bridges into the purchase → login/signup →
// access flow (payments-basics Section 2b) with that email prefilled so the
// platform reconciles the purchase to the new account by email match.

import React, { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2, AlertCircle, Clock, Loader2 } from "lucide-react";
import { overskill, useAuth, waitForAppAccess } from "@/lib/auth";
import { pollWalletBalanceUntilChanged } from "@/hooks/useWalletBalance";
import {
  clearPurchaseConfirming,
  markPurchaseConfirming,
  pollUntil,
} from "@/lib/purchase-confirmation";
import {
  captureCheckoutReceiptFromParams,
  chargeDeferredWhopBumps,
  claimPurchase,
  clearFunnelNextStep,
  isErrorCheckoutReturnStatus,
  isPendingCheckoutReturnStatus,
  isSuccessCheckoutReturnStatus,
  postPurchaseRedirect,
  readCheckoutReturnPath,
  readFunnelNextStep,
  resolveCheckoutEmail,
  resolvePostPurchaseDestination,
} from "@/lib/whop";

// ---------------------------------------------------------------------------
// Wait for THIS purchase, not just app access (#4704, Oct 2026).
//
// waitForAppAccess() answers "may this person open the app?", which a public
// app answers "yes" on the first check. That cleared the confirming marker and
// routed the buyer within a second of paying, BEFORE the grant existed
// (measured: the membership was written ~4s after the payment on a real trial
// purchase). The destination's own useEntitlement() gate then asked once, got
// "no", and showed its paywall until the next 30s poll. So the signed-in
// success path also waits, bounded, until the purchase is visible to that same
// entitlement read. The grant lands in under ~6s (measured worst case); past
// the bound (~13s worst case) the buyer is routed on anyway, never stranded.
//
// Kept in THIS file on purpose: it uses only pollUntil (in every shipped
// purchase-confirmation.ts) and `overskill` (in every shipped auth.ts), reads
// the payment backend directly instead of importing isManagedBackend, and
// feature-detects overskill.entitlements (both absent from older SDKs). A new
// import here would break older apps that receive today's
// checkout-complete.tsx from Apps::CheckoutElementsUpgrade.
// ---------------------------------------------------------------------------
const ENTITLEMENT_WAIT_TIMEOUT_MS = 10_000;
// One read may not hold the spinner past the bound: the SDK request has no
// timeout of its own, and pollUntil checks its deadline only between reads.
const ENTITLEMENT_READ_TIMEOUT_MS = 3_000;
const ENTITLED_STATUSES = ["active", "trialing"];

// Can this app read entitlements at all? Only the backends the SDK's
// isManagedBackend() accepts serve them (a preview with no payments does
// not), and overskill.entitlements only exists from overskill-sdk 0.5.0 —
// older apps pin ^0.2-^0.4. Either way there is nothing to wait for.
function canReadEntitlements(): boolean {
  const backend = (window as any)?.OVERSKILL?.PAYMENT_BACKEND;
  if (backend !== "whop" && backend !== "stripe_connect") return false;
  return typeof (overskill as any)?.entitlements?.list === "function";
}

// With a plan id, that exact plan must be active or trialing; without one, any
// active or trialing entitlement. Reads only; grants nothing.
function holdsPurchasedEntitlement(
  list: Array<{ plan_id?: string | null; status?: string | null }> | null | undefined,
  planId?: string | null
): boolean {
  if (!Array.isArray(list)) return false;
  return list.some(
    (e) => !!e && ENTITLED_STATUSES.includes(String(e.status)) && (!planId || e.plan_id === planId)
  );
}

// Only an ANSWERED read counts. The SDK's list() returns [] on a network or
// auth failure, and a failed first read taken as "held nothing" would let the
// buyer's OLD plan pass as the purchase. listResult() (overskill-sdk 0.5.7+)
// says whether the server answered; an unanswered read throws, which
// pollUntil treats as "not yet". Older SDKs only have list(), so that one
// failure mode remains there.
async function answeredEntitlements(): Promise<Array<{ plan_id?: string | null; status?: string | null }>> {
  const client = (overskill as any).entitlements;
  if (typeof client.listResult !== "function") return client.list();
  const result = await client.listResult();
  if (!result || result.resolved !== true) throw new Error("entitlements not answered");
  return result.entitlements;
}

function readEntitlements(): Promise<Array<{ plan_id?: string | null; status?: string | null }>> {
  return Promise.race([
    answeredEntitlements(),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("entitlement read timed out")), ENTITLEMENT_READ_TIMEOUT_MS)
    ),
  ]);
}

// Which entitlement IS this purchase? Never guessed (review rounds 1-2):
//   - The claim names the plan: wait for that exact plan.
//   - No plan (a free trial has no payment to claim; a failed claim) and the
//     buyer held NOTHING at the first read after the claim answered: anything
//     that appears now is this purchase, so wait for it.
//   - No plan and the buyer already holds something: an old plan or a credit
//     pack (which stays `active`) cannot be told apart from the new one, so
//     answer "undecidable" and the caller routes on as before, keeping the
//     confirming marker.
// Nothing is read until the claim has answered; a claim that never answers
// runs the wait to its bound ("timeout"). Worst case ~13s: a read may start
// just before the 10s deadline and get its full 3s.
type PurchaseWait = "seen" | "undecidable" | "timeout";

async function waitForPurchasedEntitlement(claim: {
  settled: boolean;
  planId: string | null;
}): Promise<PurchaseWait> {
  let heldBefore: boolean | null = null;
  const result = await pollUntil(
    async () => {
      if (!claim.settled) return false;
      const list = await readEntitlements();
      if (claim.planId) return holdsPurchasedEntitlement(list, claim.planId);
      const holdsAny = holdsPurchasedEntitlement(list, null);
      if (heldBefore === null) {
        heldBefore = holdsAny;
        return heldBefore; // already held something: stop, undecidable
      }
      return holdsAny;
    },
    { timeoutMs: ENTITLEMENT_WAIT_TIMEOUT_MS }
  );
  if (!result.ok) return "timeout";
  return heldBefore === true ? "undecidable" : "seen";
}

export default function CheckoutCompletePage() {
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const [params] = useSearchParams();

  // Whop's documented returnUrl params are ?payment=<pay_…>&status=…&
  // client_secret=, with status ∈ succeeded|failed|canceled|processing — an
  // off-site bank / wallet / full-page-3DS step navigates the whole tab away
  // and back here. Our own in-SPA paths write status=success|error. This page
  // DISPLAYS the outcome; it never proves payment — fulfillment stays
  // webhook-driven (payment.succeeded).
  const status = params.get("status");
  const isError = isErrorCheckoutReturnStatus(status);
  const isPending = isPendingCheckoutReturnStatus(status);
  const isSuccess = isSuccessCheckoutReturnStatus(status);
  // Where the buyer's checkout page lives (stashed before the off-site step),
  // so the not-charged face can send them back to try again.
  const checkoutPath = readCheckoutReturnPath();

  // Where to send the buyer after they sign in / create their account. The
  // destination is auth-gated, so a signed-out buyer flows through
  // login/signup first (postPurchaseRedirect handles that).
  //
  // Prefer the explicit ?redirect= the in-SPA onComplete carried. When Whop's
  // raw returnUrl top-redirect lands here with only ?status= (no redirect
  // param), resolve the app's REAL primary surface via
  // resolvePostPurchaseDestination (VITE_POST_LOGIN_ROUTE, else /dashboard) so
  // the buyer doesn't dead-end on a placeholder /dashboard (#2524).
  const destination = params.get("redirect") || resolvePostPurchaseDestination();

  const [resolvedEmail, setResolvedEmail] = useState<string | undefined>(undefined);

  // Post-purchase confirmation state for the signed-IN buyer (ticket
  // OS-C7KWQF). "confirming" = we are waiting on the entitlement the payment
  // just bought; "slow" = it did not land inside the bounded window, so we
  // reassure instead of routing into a gate that would show a paywall.
  const [confirmPhase, setConfirmPhase] = useState<"idle" | "confirming" | "slow">(
    "idle"
  );

  // Continue into purchase → login/signup → access. Signed-IN buyer goes
  // straight to the (auth-gated) destination; signed-OUT buyer is routed to
  // /login with the checkout email prefilled so the purchase reconciles by
  // email match.
  const proceed = useCallback(
    (email?: string) => {
      postPurchaseRedirect(navigate, user, { destination, email });
    },
    [navigate, user, destination]
  );

  useEffect(() => {
    // Error path: no charge was made — don't auto-route anywhere; let the
    // buyer read the message and choose to try again.
    if (isError || loading) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // Stash the receipt if the provider's redirect carried one. This is the
    // proof of purchase the built-in claim spends — a signed-OUT buyer can't
    // spend it yet, so it has to survive the trip through login/signup (the
    // same reason the checkout email is stashed).
    captureCheckoutReceiptFromParams(params);

    // Open the post-purchase confirmation window (ticket OS-C7KWQF) BEFORE any
    // navigation. This is the flag every downstream gate reads to decide
    // "confirming" instead of "must buy", so it has to be set while we still
    // know a payment just happened — including on the signed-OUT path, where
    // the gate that used to show the paywall is the destination the buyer
    // reaches minutes later, after the whole OAuth signup round-trip. A
    // PENDING return (processing bank payment) opens it too: the buyer just
    // paid, so no gate should re-sell to them while the charge clears.
    if (isSuccess || isPending) {
      markPurchaseConfirming();
    }

    // Bridge the wallet-SEED lag: buyer credit wallets are seeded by the
    // AppMembership activation webhook, which can trail this post-purchase
    // redirect by a few seconds. A bounded re-poll (auto-stops on the first
    // balance/plan change, or after ~20s) makes the AI-credits counter reflect
    // the new plan without any tight polling — no-op on apps without wallets.
    // Fires for the signed-IN buyer (a signed-out buyer has no wallet to read
    // until they finish signup, at which point the fresh mount reads it).
    if (isSuccess && user) {
      pollWalletBalanceUntilChanged();
    }

    (async () => {
      // Model B: a 3DS full-page redirect lands here before the in-page bump
      // follow-up. Charge stashed selected bumps first. A miss must not hide
      // the already-paid primary — claim and access still proceed.
      if (isSuccess) {
        try {
          await chargeDeferredWhopBumps();
        } catch (error) {
          console.error("[checkout-complete] deferred bump charge failed:", error);
        }

        // Funnel continuation. A multi-page funnel remembered its next step
        // (rememberFunnelNextStep) before the buyer paid; the Elements
        // checkout has no completion callback and a server-minted return
        // URL, so this is the only place that can honour it. Continue into
        // the funnel instead of the login bridge: the step reads the stashed
        // receipt for one-click upsells, and the funnel's thank-you page runs
        // postPurchaseRedirect (login + claim) at the end. Success only.
        const nextStep = readFunnelNextStep();
        if (nextStep) {
          if (cancelled) return;
          clearFunnelNextStep();
          navigate(nextStep, { replace: true });
          return;
        }
      }

      // Email resolution order:
      //   1. Explicit `?email=` on the success return URL. The provider (or a
      //      receipt/return link) can carry the buyer's checkout email in the
      //      query string. The `/login` route already reads `?email=` and
      //      forwards it as the OAuth `login_hint`; honoring it here too makes
      //      this route SYMMETRIC with `/login` so the email isn't dropped at
      //      the first hop when sessionStorage capture is absent (e.g. a buyer
      //      who landed here via a shared/return link rather than the in-SPA
      //      <WhopCheckoutEmbed> onIdentityCaptured path).
      //   2. resolveCheckoutEmail — sessionStorage capture (the normal in-SPA
      //      purchase path) then async server-side receipt lookup. NEVER throws;
      //      null means "no email resolvable", in which case the plain login
      //      flow still claims by email if the buyer signs up with the same
      //      address.
      // Security note: this email is DISPLAY-ONLY prefill of an editable field
      // (see PrefillsAuthEmail server-side). It authenticates nothing and grants
      // nothing — access comes only from MembershipClaimService matching a
      // completed signup (real password + confirmation) to an existing
      // entitlement by email. We only honor `?email=` on the success path
      // (isSuccess, already required for auto-advance) so the confirmation
      // copy can't be trivially deep-linked with an arbitrary address. The
      // server still re-sanitizes the value before reflecting it.
      const queryEmail = isSuccess ? params.get("email") || undefined : undefined;
      const email = queryEmail || (await resolveCheckoutEmail(params)) || undefined;
      if (cancelled) return;
      setResolvedEmail(email);

      if (isPending) {
        // The charge is still being decided (ACH / SEPA / bank transfer can
        // take days; a dismissed 3DS dialog parks at requires_action). Never
        // auto-advance — the pending face explains, and the grant lands via
        // the payment.succeeded webhook when the charge clears. For a
        // signed-in buyer, the claim may already land (fast processing / the
        // webhook won the race), so run the SAME bounded access wait as the
        // success path and route in when it answers "allowed".
        if (user) {
          void claimPurchase();
          setConfirmPhase("confirming");
          const access = await waitForAppAccess();
          if (cancelled) return;
          if (access.allowed) {
            clearPurchaseConfirming();
            proceed(email);
          } else {
            setConfirmPhase("slow");
          }
        }
        return;
      }

      if (user) {
        // Already signed in — start the claim, then wait for the entitlement
        // to be REAL before routing (ticket OS-C7KWQF).
        //
        // The claim itself is still deliberately NOT awaited: awaiting it put
        // the buyer's redirect behind a network call to the worker, so a slow
        // or hanging claim stranded a PAYING customer on the spinner.
        // Its answer (and plan id) gates the entitlement wait below.
        const claim = { settled: false, planId: null as string | null };
        void claimPurchase()
          .then((result) => {
            // Typed loosely: older lib/whop.ts copies return no planId field.
            const claimed = result as { success?: boolean; planId?: string | null } | null;
            if (claimed && claimed.success && claimed.planId) claim.planId = claimed.planId;
          })
          .catch(() => {})
          .finally(() => {
            claim.settled = true;
          });

        // What IS awaited is the app's own access decision, and only for as
        // long as it says "no". This is not the old un-bounded wait:
        //   - a PUBLIC app answers "allowed" on the first synchronous-ish
        //     check, so this adds ZERO delay to the common case
        //   - a `purchase_required` app is exactly the case that used to
        //     redirect the buyer into /purchase — the paywall for the thing
        //     they had just bought — because the destination was entered
        //     before the 1-2s grant landed
        //   - it is bounded, and it fails into an explicit "we have your
        //     payment" message rather than an indefinite spinner
        setConfirmPhase("confirming");
        const access = await waitForAppAccess();
        if (cancelled) return;

        if (access.allowed) {
          // App access is not the purchase (#4704, see the helper above).
          const outcome: PurchaseWait = canReadEntitlements()
            ? await waitForPurchasedEntitlement(claim)
            : "seen";
          if (cancelled) return;
          if (outcome === "timeout") {
            // Not visible yet: reassure here, never route into a gate that
            // would show the buy CTA (rule 3 of the confirming window).
            setConfirmPhase("slow");
            return;
          }
          // The confirming marker is NOT cleared here, even on "seen": the
          // destination's SDK store may still hold a pre-purchase "no"
          // fetched seconds ago (its mount reuses a <10s-old answer), and a
          // platform gate with no marker would decide the paywall on its
          // first render. RequirePurchase / ProtectedRoute clear the marker
          // themselves once they see the grant; otherwise it expires (120s).
          proceed(email);
          // Tell the destination's gates to re-read. Sent AFTER routing so a
          // gate the destination mounts is listening; the second send covers
          // a slow mount. Each is a bounded SDK re-read.
          const notify = () => window.dispatchEvent(new Event("overskill:entitlement-changed"));
          setTimeout(notify, 0);
          setTimeout(notify, 1_000);
        } else {
          setConfirmPhase("slow");
        }
      } else {
        // Signed-out: let the buyer SEE the confirmation for a beat, then
        // auto-advance to signup/login. The button below is the explicit
        // affordance and a fallback if the timer is interrupted.
        timer = setTimeout(() => proceed(email), 1600);
      }
    })();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [isError, isPending, isSuccess, loading, user, params, proceed]);

  if (isError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-muted p-4">
        <div className="bg-card text-card-foreground rounded-xl border border-border shadow-sm p-8 max-w-md w-full text-center">
          <AlertCircle className="mx-auto h-12 w-12 text-destructive mb-4" aria-hidden="true" />
          <h1 className="text-xl font-semibold text-foreground mb-2">
            Checkout didn&apos;t complete
          </h1>
          <p className="text-muted-foreground mb-6">
            No charge was made. You can head back to the checkout and try again.
          </p>
          <button
            onClick={() => navigate(checkoutPath || "/")}
            className="inline-flex justify-center items-center rounded-md bg-primary text-primary-foreground px-5 py-2.5 text-sm font-semibold hover:bg-primary/90 transition-colors w-full sm:w-auto"
          >
            {checkoutPath ? "Back to checkout" : "Back to home"}
          </button>
        </div>
      </div>
    );
  }

  if (isPending) {
    // A redirect payment method whose charge is still being decided. The
    // buyer may already be charged, so this face must never read as an error
    // and never re-sell — access unlocks automatically (webhook-driven) and
    // we email the receipt when the payment is through.
    return (
      <div className="min-h-screen flex items-center justify-center bg-muted p-4">
        <div className="bg-card text-card-foreground rounded-xl border border-border shadow-sm p-8 max-w-md w-full text-center">
          <Clock className="mx-auto h-12 w-12 text-primary mb-4" aria-hidden="true" />
          <h1 className="text-xl font-semibold text-foreground mb-2">
            Confirming your payment
          </h1>
          <p className="text-muted-foreground mb-6">
            Your payment is on its way — some payment methods take longer to
            clear (bank transfers can take a few days). We&apos;ll email you
            when it&apos;s through, and your access unlocks automatically.
          </p>
          {user ? (
            confirmPhase === "slow" ? (
              <button
                onClick={() => {
                  markPurchaseConfirming();
                  proceed(resolvedEmail);
                }}
                className="inline-flex justify-center items-center rounded-md bg-primary text-primary-foreground px-5 py-2.5 text-sm font-semibold hover:bg-primary/90 transition-colors w-full sm:w-auto"
              >
                Continue to your account
              </button>
            ) : (
              <div className="flex items-center justify-center text-muted-foreground text-sm">
                <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />
                Checking for your access…
              </div>
            )
          ) : (
            <>
              <p className="text-muted-foreground mb-6 text-sm">
                Create your account now with the email you paid with — your
                access unlocks as soon as the payment clears.
              </p>
              <button
                onClick={() => proceed(resolvedEmail)}
                className="inline-flex justify-center items-center rounded-md bg-primary text-primary-foreground px-5 py-2.5 text-sm font-semibold hover:bg-primary/90 transition-colors w-full sm:w-auto"
              >
                Create your account
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted p-4">
      <div className="bg-card text-card-foreground rounded-xl border border-border shadow-sm p-8 max-w-md w-full text-center">
        <CheckCircle2 className="mx-auto h-12 w-12 text-primary mb-4" aria-hidden="true" />
        <h1 className="text-xl font-semibold text-foreground mb-2">
          Purchase confirmed
        </h1>

        {user ? (
          confirmPhase === "slow" ? (
            // The grant did not land inside the bounded window. Reassure and
            // offer a manual way in — NEVER route into a gate that would show
            // the buy CTA again (ticket OS-C7KWQF).
            <>
              <p className="text-muted-foreground mb-6">
                We have your payment. Unlocking your access is taking longer than
                usual — check your email for the confirmation and receipt, or try
                again in a moment. You have not been charged twice.
              </p>
              <button
                onClick={() => {
                  // Re-stamp before navigating. A buyer who sat on this screen
                  // longer than the confirming window would otherwise land on
                  // the destination with an EXPIRED marker — and get the
                  // paywall, which is precisely what must never happen to
                  // someone who has paid. An explicit action taken from a
                  // post-payment screen renews the grace period.
                  markPurchaseConfirming();
                  proceed(resolvedEmail);
                }}
                className="inline-flex justify-center items-center rounded-md bg-primary text-primary-foreground px-5 py-2.5 text-sm font-semibold hover:bg-primary/90 transition-colors w-full sm:w-auto"
              >
                Continue to your account
              </button>
            </>
          ) : (
            <>
              <p className="text-muted-foreground mb-6">
                You&apos;re all set — unlocking your access now.
              </p>
              <div className="flex items-center justify-center text-muted-foreground text-sm">
                <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />
                Confirming your purchase…
              </div>
            </>
          )
        ) : (
          <>
            <p className="text-muted-foreground mb-6">
              Create your account (or sign in) to access your purchase.
              {resolvedEmail
                ? " We’ll use the email you checked out with."
                : ""}
            </p>
            <button
              onClick={() => proceed(resolvedEmail)}
              className="inline-flex justify-center items-center rounded-md bg-primary text-primary-foreground px-5 py-2.5 text-sm font-semibold hover:bg-primary/90 transition-colors w-full sm:w-auto"
            >
              Create your account
            </button>
            <p className="text-muted-foreground/70 text-xs mt-4">
              Taking you there automatically…
            </p>
          </>
        )}
      </div>
    </div>
  );
}
