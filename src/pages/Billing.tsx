import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { useEntitlement } from "overskill-sdk";
import { AppShell } from "@/components/AppShell";
import {
  WhopPayments,
  WhopHostEmailInput,
  WhopHostNameInput,
  WhopPaymentElement,
  WhopPayButton,
} from "@/components/WhopPayments";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Check, CreditCard, ExternalLink, Zap } from "lucide-react";
import { cn } from "@/lib/utils";

const MONTHLY_PLAN = import.meta.env.VITE_PLAN_PRO_MONTHLY as string | undefined;
const ANNUAL_PLAN = import.meta.env.VITE_PLAN_PRO_ANNUAL as string | undefined;

const SETTINGS_URL = `${import.meta.env.VITE_PLATFORM_URL || "https://www.overskill.com"}/account/app_subscriptions`;

const FEATURES = [
  "Up to 5 connected Microsoft accounts, including personal and work",
  "Shared mailbox and shared calendar read access on work or school accounts",
  "Read-only OneDrive search within selected folders",
  "Teams chats, teams, and channel reads — plus chat creation and message sending you opt into — for eligible work or school accounts",
  "Unlimited email and calendar reads through your AI client",
];

export default function BillingPage() {
  const { user } = useAuth();
  const entitlement = useEntitlement();
  const [cycle, setCycle] = useState<"monthly" | "annual">("monthly");

  const activePlan = entitlement.activePlan();
  const activeTierName = String(activePlan?.tier_name || "").toLowerCase();
  const currentCycle = activeTierName.includes("annual") || activeTierName.includes("year")
    ? "annual"
    : activeTierName.includes("monthly") || activeTierName.includes("month")
      ? "monthly"
      : null;
  const planId = cycle === "annual" ? ANNUAL_PLAN : MONTHLY_PLAN;
  const priceLabel = cycle === "annual" ? "$190/yr" : "$19/mo";

  return (
    <AppShell>
      <div className="mx-auto max-w-4xl px-4 py-5 md:px-6">
        <div className="mb-5">
          <h1 className="font-display text-xl font-semibold tracking-tight">Billing</h1>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            Manage your Connect-Me subscription
          </p>
        </div>

        {/* Current plan */}
        <Card className="mb-4">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-[14px] font-semibold">
              <CreditCard className="h-4 w-4" />
              Current plan
            </CardTitle>
          </CardHeader>
          <CardContent>
            {entitlement.isLoading ? (
              <p className="text-[13px] text-muted-foreground">Checking your subscription…</p>
            ) : activePlan ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted/40 p-3.5">
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-[13px] font-medium">
                      {activePlan.tier_name || "Pro"}
                    </p>
                    <Badge className="h-5 rounded-sm px-1.5 text-[10px] font-normal">
                      Active
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-[12px] text-muted-foreground">
                    Full connector access enabled
                  </p>
                  <p className="mt-1 text-[12px] text-muted-foreground">
                    Manage billing, review your plan, or cancel from your Connect-Me account.
                  </p>
                </div>
                <Button asChild variant="outline" size="sm" className="gap-1.5">
                  <a
                    href={SETTINGS_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open subscription settings
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted/40 p-3.5">
                <div>
                  <p className="text-[13px] font-medium">Free tier</p>
                  <p className="mt-0.5 text-[12px] text-muted-foreground">
                    Read-only access, up to 20 emails per day
                  </p>
                </div>
                <Badge variant="secondary" className="h-5 rounded-sm px-1.5 text-[10px] font-normal">
                  Free
                </Badge>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Upgrade */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-[14px] font-semibold">
              <Zap className="h-4 w-4" />
              Pro plans
            </CardTitle>
            <CardDescription className="text-[12px]">
              Compare monthly and annual Connect-Me Pro subscriptions
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="mb-4 grid gap-2 sm:grid-cols-2">
              {(["monthly", "annual"] as const).map((option) => (
                <div key={option} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => setCycle(option)}
                    aria-pressed={cycle === option}
                    className={cn(
                      "w-full rounded-md border p-3 text-left transition-colors",
                      cycle === option
                        ? "border-primary bg-accent/60 ring-1 ring-primary/30"
                        : "border-border hover:bg-muted/60"
                    )}
                  >
                    <div className="flex items-baseline justify-between">
                      <span className="text-[13px] font-medium capitalize">{option}</span>
                      <div className="flex items-center gap-1.5">
                        {currentCycle === option && (
                          <Badge className="h-4 rounded-sm px-1 text-[10px] font-normal">
                            Current plan
                          </Badge>
                        )}
                        {option === "annual" && (
                          <Badge variant="secondary" className="h-4 rounded-sm px-1 text-[10px] font-normal">
                            Save 17%
                          </Badge>
                        )}
                      </div>
                    </div>
                    <p className="mt-1 font-display text-lg font-semibold tabular-nums">
                      {option === "annual" ? "$190" : "$19"}
                      <span className="ml-0.5 text-[12px] font-normal text-muted-foreground">
                        {option === "annual" ? "/yr" : "/mo"}
                      </span>
                    </p>
                    {option === "annual" && (
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        $15.83/mo equivalent · save $38/year
                      </p>
                    )}
                  </button>
                  {activePlan && currentCycle !== option && (
                    <p className="mt-1 px-1 text-[11px] text-muted-foreground">
                      Plan changes are managed in subscription settings.
                    </p>
                  )}
                </div>
              ))}
            </div>

            <ul className="mb-4 space-y-1.5">
              {FEATURES.map((feature) => (
                <li key={feature} className="flex items-start gap-2 text-[12.5px]">
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                  <span className="text-foreground/85">{feature}</span>
                </li>
              ))}
            </ul>

            <Separator className="mb-4" />

            {entitlement.isLoading ? (
              <p className="rounded-md border border-border bg-muted/40 p-4 text-center text-[12px] text-muted-foreground">
                Checking your current subscription…
              </p>
            ) : activePlan ? (
              <div className="space-y-3 rounded-md border border-border bg-muted/40 p-4">
                <p className="text-[13px] font-medium">You already have Connect-Me Pro.</p>
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  Your monthly and annual prices are shown above. Selecting a price does not change your current plan. Open subscription settings to review billing, change your plan, or cancel. Review the terms there before confirming a change.
                </p>
                <Button asChild variant="outline" className="w-full">
                  <a href={SETTINGS_URL} target="_blank" rel="noopener noreferrer">
                    Review subscription options
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </Button>
              </div>
            ) : planId ? (
              <WhopPayments key={planId} planId={planId}>
                <div className="space-y-3">
                  <WhopHostEmailInput
                    className="block w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-[13px]"
                    placeholder="Email"
                  />
                  <WhopHostNameInput
                    className="block w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-[13px]"
                    placeholder="Name on card"
                  />
                  <WhopPaymentElement />
                  <div className="rounded-md border border-border bg-muted/40 p-3 text-[12px]">
                    <p className="font-medium">Connect-Me Pro — {priceLabel}</p>
                    <p className="mt-0.5 text-muted-foreground">
                      Before tax · renews automatically, cancel anytime in subscription settings
                    </p>
                  </div>
                  <WhopPayButton className="w-full rounded-md bg-primary px-4 py-2.5 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary/90">
                    Subscribe — {priceLabel}
                  </WhopPayButton>
                  <p className="text-center text-[11px] text-muted-foreground">
                    Secured checkout — your payment is protected
                  </p>
                </div>
              </WhopPayments>
            ) : (
              <div className="rounded-md border border-dashed border-border p-4 text-center text-[12px] text-muted-foreground">
                Checkout isn't configured yet — contact support.
              </div>
            )}

            {!user && (
              <p className="mt-3 text-center text-[12px]">
                Already subscribed?{" "}
                <a href="/login" className="text-primary underline underline-offset-2">
                  Sign in
                </a>
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}