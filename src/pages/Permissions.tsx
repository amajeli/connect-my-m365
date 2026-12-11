import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useEntitlement } from "overskill-sdk";
import {
  AlertCircle,
  Calendar,
  ExternalLink,
  FileText,
  KeyRound,
  Lock,
  Mail,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  User,
} from "lucide-react";
import { overskill, useAuth } from "@/lib/auth";
import { startMicrosoftConnect } from "@/lib/microsoft-connect";
import { AppShell } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import {
  configurablePermissionsForAccount,
  GRAPH_PERMISSIONS,
  PERMISSION_SURFACES,
  accessLabel,
  defaultScopesForAccount,
  isIdentityScope,
  normalizeScopes,
  resolveAccountScopes,
  serializeSelection,
  supportsAccountType,
  type PermissionSurface,
} from "@/lib/graph-permissions";

interface AccountRow {
  id: string;
  email: string;
  display_name: string;
  account_type: string;
  /** What Microsoft actually approved at the last sign-in. */
  granted_scopes?: string;
  /** What the user switched on here — what a reconnect will ask for. */
  scope_selection?: string;
}

const SURFACE_ICONS: Record<PermissionSurface, typeof Mail> = {
  identity: User,
  mail: Mail,
  calendar: Calendar,
  files: FileText,
  teams: MessageSquare,
  onenote: FileText,
};

export default function PermissionsPage() {
  const { user, loading: authLoading } = useAuth();
  const entitlement = useEntitlement();
  const activePlan = entitlement.activePlan();
  const activePlanName = String(activePlan?.tier_name || "").toLowerCase();
  const proPlanIds = [
    import.meta.env.VITE_PLAN_PRO_MONTHLY,
    import.meta.env.VITE_PLAN_PRO_ANNUAL,
  ];
  const hasPro =
    proPlanIds.some((planId) => typeof planId === "string" && planId.length > 0 && entitlement.has(planId)) ||
    entitlement.hasTier("Pro") ||
    entitlement.hasTier("pro") ||
    activePlanName.includes("pro");
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [scopes, setScopes] = useState<string[]>([]);
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [pendingScope, setPendingScope] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [applyUrl, setApplyUrl] = useState<string | null>(null);

  const load = async () => {
    try {
      setStatus("loading");
      const rows = (await overskill.entities.connector_account.list(
        "-created_at"
      )) as AccountRow[];
      const list = rows || [];
      setAccounts(list);
      setStatus("success");
      if (list.length > 0) {
        setSelectedId((current) => current || list[0].id);
      }
    } catch (error) {
      console.error("Failed to load accounts:", error);
      setStatus("error");
      toast.error((error as { message?: string })?.message || "Couldn't load your accounts.");
    }
  };

  useEffect(() => {
    if (authLoading || !user) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user]);

  const selected = accounts.find((account) => account.id === selectedId) ?? null;
  const storedSelection = selected?.scope_selection ?? "";
  const storedGranted = selected?.granted_scopes ?? "";

  /**
   * The switch state IS the request. A saved selection is used exactly as saved
   * — switching something off sticks and nothing is added back on the user's
   * behalf. An account that has never been edited shows what it was granted plus
   * this plan's defaults, so every switch shown as on is genuinely requested.
   */
  useEffect(() => {
    if (!selected) {
      setScopes([]);
      return;
    }
    setScopes(
      resolveAccountScopes(storedSelection, storedGranted, {
        hasPro,
        accountType: selected.account_type,
      })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, selected?.account_type, storedSelection, storedGranted, hasPro]);

  const toggleScope = async (scope: string) => {
    if (!selected) return;
    const permission = GRAPH_PERMISSIONS.find((item) => item.scope === scope);
    if (!permission || !supportsAccountType(permission.scope, selected.account_type)) {
      toast.error("That permission isn't available for this Microsoft account type.");
      return;
    }
    if (entitlement.isLoading) return;
    // Free read permissions can be switched on and off by anyone. Pro
    // permissions — every write scope among them — need an active plan.
    if (permission.tier === "pro" && !hasPro) {
      toast.error("This permission requires Connect-Me Pro.");
      return;
    }
    const previous = scopes;
    const next = scopes.includes(scope)
      ? scopes.filter((item) => item !== scope)
      : [...scopes, scope];
    // Saving the SELECTION, not the grant. What Microsoft has approved only
    // changes when the account goes back through sign-in, so this is the set a
    // reconnect will ask for — and the only set it will ask for.
    const serialized = serializeSelection(next);

    setScopes(next);
    setPendingScope(scope);
    try {
      await overskill.entities.connector_account.update(selected.id, {
        scope_selection: serialized,
      });
      setAccounts((prev) =>
        prev.map((account) =>
          account.id === selected.id ? { ...account, scope_selection: serialized } : account
        )
      );
      toast.success(
        next.includes(scope) ? `${scope} added to this account` : `${scope} removed`
      );
    } catch (error) {
      console.error("Failed to update permission:", error);
      setScopes(previous);
      toast.error((error as { message?: string })?.message || "Couldn't save that change.");
    } finally {
      setPendingScope(null);
    }
  };

  /**
   * Send the account back through Microsoft so the switches above actually get
   * granted. Ticking a switch only records the choice — Microsoft issues
   * permissions at consent time — so this passes the exact list that is on, and
   * the sign-in asks for that list and nothing more.
   */
  const handleApply = async () => {
    if (!selected) return;
    const requested = scopes.filter((scope) => !isIdentityScope(scope));
    if (requested.length === 0) {
      toast.error("Turn on at least one permission before reconnecting.");
      return;
    }
    setApplying(true);
    setApplyUrl(null);
    try {
      const { url, tab } = await startMicrosoftConnect(
        selected.email,
        selected.account_type,
        requested
      );
      setApplyUrl(url);
      if (!tab || tab.closed) {
        toast.message("Open Microsoft sign-in to finish applying these permissions.");
      }
    } catch (error) {
      console.error("Failed to start Microsoft reconnect:", error);
      toast.error((error as Error).message || "Couldn't start Microsoft sign-in.");
    } finally {
      setApplying(false);
    }
  };

  // Microsoft sign-in finishes in a separate tab. Refresh the granted list when
  // the user comes back so this page shows what Microsoft actually approved.
  useEffect(() => {
    if (authLoading || !user) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      if (applyUrl) void load();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user, applyUrl]);

  const optionalPermissions = configurablePermissionsForAccount(selected?.account_type);
  // Not every catalog permission can be granted for every account type. They all
  // stay listed; the ones Microsoft will not grant for this account are marked
  // and locked rather than filtered out.
  const availablePermissions = optionalPermissions.filter((permission) =>
    supportsAccountType(permission.scope, selected?.account_type)
  );
  // Read is the default, write is opt-in. These are the scopes a fresh
  // connection asks for, used to label each row honestly.
  const defaultScopes = new Set(
    defaultScopesForAccount({ hasPro, accountType: selected?.account_type })
  );
  const writePermissions = availablePermissions.filter(
    (permission) => permission.access === "write"
  );
  const optionalSurfaces = PERMISSION_SURFACES.filter(
    (surface) =>
      surface.key !== "identity" &&
      optionalPermissions.some((permission) => permission.surface === surface.key)
  );
  const grantedCount = availablePermissions.filter((permission) =>
    scopes.includes(permission.scope)
  ).length;
  const writeCount = writePermissions.filter((permission) =>
    scopes.includes(permission.scope)
  ).length;
  // What Microsoft has actually approved. A switch that is on but absent here
  // has been chosen and not yet granted, which is exactly what a reconnect fixes.
  const approvedScopes = new Set(
    storedGranted ? normalizeScopes(storedGranted.split(/[\s,]+/).filter(Boolean)) : []
  );
  const pendingScopes = availablePermissions.filter(
    (permission) => scopes.includes(permission.scope) && !approvedScopes.has(permission.scope)
  );
  const pendingCount = pendingScopes.length;

  return (
    <AppShell>
      <div className="mx-auto max-w-2xl px-4 py-5 md:px-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight">
              Microsoft permissions
            </h1>
            <p className="mt-0.5 max-w-lg text-[13px] leading-relaxed text-muted-foreground">
              Reading is on by default. Sending and editing are opt-in — turn each one on for this
              account when you want your AI client to be able to do it. Reconnecting asks Microsoft
              for exactly what is switched on here.
            </p>
          </div>
          <Button asChild variant="outline" size="sm" className="gap-1.5">
            <Link to="/accounts">
              <KeyRound className="h-3.5 w-3.5" />
              Accounts
            </Link>
          </Button>
        </div>

        {status === "loading" ? (
          <div className="space-y-3">
            <Skeleton className="h-16 w-full rounded-md" />
            <Skeleton className="h-64 w-full rounded-md" />
          </div>
        ) : status === "error" ? (
          <div className="rounded-md border border-border bg-card p-8 text-center">
            <AlertCircle className="mx-auto mb-3 h-7 w-7 text-destructive" />
            <p className="font-medium">We couldn't load your permissions</p>
            <p className="mt-1 text-[13px] text-muted-foreground">Try again in a moment.</p>
            <Button variant="outline" size="sm" className="mt-4" onClick={load}>
              Retry
            </Button>
          </div>
        ) : accounts.length === 0 ? (
          <div className="rounded-md border border-border bg-card p-10 text-center">
            <ShieldCheck className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
            <p className="font-medium">No accounts connected yet</p>
            <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted-foreground">
              Permissions are granted per account. Connect a Microsoft account and its scope
              list will appear here.
            </p>
            <Button asChild size="sm" className="mt-4">
              <Link to="/accounts">Connect an account</Link>
            </Button>
          </div>
        ) : (
          <>
            {accounts.length > 1 && (
              <div className="mb-3">
                <Select value={selectedId} onValueChange={setSelectedId}>
                  <SelectTrigger className="h-9 w-full text-[13px] sm:w-64">
                    <SelectValue placeholder="Choose an account" />
                  </SelectTrigger>
                  <SelectContent>
                    {accounts.map((account) => (
                      <SelectItem key={account.id} value={account.id}>
                        {account.display_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {selected?.account_type.toLowerCase() === "personal" && (
              <div className="mb-3 flex items-start gap-2.5 rounded-md border border-border bg-muted/40 p-3">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  Microsoft does not support a few permissions for personal accounts. Those rows stay listed and are marked "Unavailable for Personal Accounts" — they are not included with Pro and cannot be turned on.
                </p>
              </div>
            )}

            <div className="mb-3 grid gap-2 sm:grid-cols-3">
              <div className="rounded-md border border-border bg-card p-3.5">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Turned on
                </p>
                <p className="mt-1 font-display text-lg font-semibold tabular-nums">
                  {grantedCount}
                  <span className="ml-0.5 text-[12px] font-normal text-muted-foreground">
                    / {availablePermissions.length}
                  </span>
                </p>
              </div>
              <div className="rounded-md border border-border bg-card p-3.5">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Write access
                </p>
                <p className="mt-1 font-display text-lg font-semibold tabular-nums">
                  {writeCount === 0 ? "None" : writeCount}
                  <span className="ml-0.5 text-[12px] font-normal text-muted-foreground">
                    / {writePermissions.length}
                  </span>
                </p>
              </div>
              <div className="rounded-md border border-border bg-card p-3.5">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Account
                </p>
                <p className="mt-1 truncate text-[13px] font-medium">{selected?.email}</p>
              </div>
            </div>

            <div className="mb-3 flex items-start gap-2.5 rounded-md border border-border bg-muted/40 p-3">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                {selected?.account_type.toLowerCase() === "personal"
                  ? "Read access is on by default. Send and edit permissions are opt-in and stay off until you turn them on here. Connect-Me Pro applies only to the optional permissions shown for this personal account. Reconnecting asks Microsoft for exactly the permissions switched on in this list — nothing else."
                  : "Read access is on by default. Send and edit permissions are opt-in and stay off until you turn them on here. Everything else listed requires Connect-Me Pro, and some work or school permissions may also need Microsoft 365 administrator consent. Reconnecting asks Microsoft for exactly the permissions switched on in this list — nothing else."}
              </p>
            </div>

            {!entitlement.isLoading && !hasPro && optionalPermissions.some((permission) => permission.tier === "pro") && (
              <p className="mb-3 rounded-md border border-border bg-card px-3 py-2 text-[12px] text-muted-foreground">
                {selected?.account_type.toLowerCase() === "personal"
                  ? "The optional permissions listed for this personal account are a Connect-Me Pro feature."
                  : "The optional permissions listed for this account are a Connect-Me Pro feature."}{" "}
                <Link to="/billing" className="text-primary underline underline-offset-2">View Pro plans</Link>
              </p>
            )}

            <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 rounded-md border border-border bg-card px-3.5 py-3">
              <div className="min-w-0">
                <p className="text-[12.5px] font-medium">Applying a change</p>
                <p className="mt-0.5 max-w-md text-[11.5px] leading-relaxed text-muted-foreground">
                  {pendingCount > 0
                    ? `Reconnecting asks Microsoft for exactly the ${scopes.filter((scope) => !isIdentityScope(scope)).length} permissions switched on above — nothing extra. ${pendingCount} of them ${pendingCount === 1 ? "hasn't" : "haven't"} been approved by Microsoft yet.`
                    : "Reconnecting asks Microsoft for exactly the permissions switched on above — nothing extra is requested."}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {applyUrl && (
                  <Button asChild variant="outline" size="sm" className="gap-1.5">
                    <a href={applyUrl} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open sign-in
                    </a>
                  </Button>
                )}
                <Button
                  size="sm"
                  className="gap-1.5"
                  onClick={handleApply}
                  disabled={applying || scopes.filter((scope) => !isIdentityScope(scope)).length === 0}
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", applying && "animate-spin")} />
                  {applying ? "Opening…" : "Reconnect to apply"}
                </Button>
              </div>
            </div>

            <div className="space-y-3">
              {optionalSurfaces.map((surface) => {
                const Icon = SURFACE_ICONS[surface.key];
                const permissions = optionalPermissions.filter((permission) => permission.surface === surface.key);
                return (
                  <div key={surface.key} className="rounded-md border border-border bg-card">
                    <div className="flex items-start gap-2.5 border-b border-border px-4 py-3">
                      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-md bg-accent text-accent-foreground">
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0">
                        <h2 className="font-display text-[13.5px] font-semibold tracking-tight">
                          {surface.label}
                        </h2>
                        <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                          {surface.blurb}
                        </p>
                      </div>
                    </div>

                    <div className="divide-y divide-border">
                      {permissions.map((permission) => {
                        // The switch is the truth: what is on here is exactly
                        // what a reconnect asks Microsoft for.
                        const isOn = scopes.includes(permission.scope);
                        const unavailable = !supportsAccountType(
                          permission.scope,
                          selected?.account_type
                        );
                        return (
                          <div
                            key={permission.scope}
                            className="flex items-start justify-between gap-3 px-4 py-3"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <code className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-foreground/80">
                                  {permission.scope}
                                </code>
                                <span className="text-[12.5px] font-medium">
                                  {permission.label}
                                </span>
                                <Badge variant="secondary" className="h-4 rounded-sm px-1 text-[9.5px] font-normal">
                                  {permission.tier === "pro" ? "Pro" : "Free"}
                                </Badge>
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    "h-4 rounded-sm px-1 text-[9.5px] font-normal",
                                    permission.access === "write"
                                      ? "border-amber-500/50 text-amber-600 dark:text-amber-500"
                                      : "text-muted-foreground"
                                  )}
                                >
                                  {permission.access === "write" ? (
                                    <Lock className="mr-0.5 h-2.5 w-2.5" />
                                  ) : null}
                                  {accessLabel(permission.access)}
                                </Badge>
                                {permission.access === "read" &&
                                  isOn &&
                                  defaultScopes.has(permission.scope) && (
                                    <Badge
                                      variant="outline"
                                      className="h-4 rounded-sm border-primary/40 px-1 text-[9.5px] font-normal text-primary"
                                    >
                                      On by default
                                    </Badge>
                                  )}
                                {permission.access === "write" && (
                                  <Badge
                                    variant="outline"
                                    className="h-4 rounded-sm border-dashed px-1 text-[9.5px] font-normal text-muted-foreground"
                                  >
                                    Opt-in
                                  </Badge>
                                )}
                                {isOn && approvedScopes.size > 0 && !approvedScopes.has(permission.scope) && (
                                  <Badge
                                    variant="outline"
                                    className="h-4 rounded-sm border-amber-500/50 px-1 text-[9.5px] font-normal text-amber-600 dark:text-amber-500"
                                  >
                                    Needs reconnect
                                  </Badge>
                                )}
                                {unavailable && (
                                  <Badge
                                    variant="outline"
                                    className="h-4 rounded-sm border-dashed px-1 text-[9.5px] font-normal text-muted-foreground"
                                  >
                                    Unavailable for Personal Accounts
                                  </Badge>
                                )}
                              </div>
                              <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                                {permission.description}
                              </p>
                            </div>
                            <Switch
                              checked={isOn}
                              onCheckedChange={() => toggleScope(permission.scope)}
                              disabled={
                                unavailable ||
                                entitlement.isLoading ||
                                (permission.tier === "pro" && !hasPro) ||
                                pendingScope === permission.scope
                              }
                              aria-label={`${isOn ? "Revoke" : "Grant"} ${permission.scope}`}
                              className="mt-0.5 shrink-0"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <p className="mt-4 text-[11.5px] leading-relaxed text-muted-foreground">
              Changes here decide what Connect-Me asks for the next time an account signs in.
              You can also revoke the whole app from{" "}
              <a
                href="https://account.live.com/consent/Manage"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline underline-offset-2"
              >
                your Microsoft account permissions
              </a>
              .
            </p>
          </>
        )}
      </div>
    </AppShell>
  );
}