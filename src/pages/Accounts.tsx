import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  Calendar,
  CheckCircle,
  ExternalLink,
  KeyRound,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  Shield,
  Unplug,
  Users,
} from "lucide-react";
import { overskill, useAuth, getAuthToken } from "@/lib/auth";
import { AppShell } from "@/components/AppShell";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/sonner";
import { hueFor, initialsFrom } from "@/lib/format";
import { forgetPrefix, remember } from "@/lib/data-cache";
import {
  MAX_CONNECTED_ACCOUNTS,
  permissionSummary,
  resolveAccountScopes,
  sharedAccessSupported,
} from "@/lib/graph-permissions";

interface ConnectorAccount {
  id: string;
  email: string;
  display_name: string;
  account_type: string;
  status?: string;
  last_sync_at?: string;
  granted_scopes?: string;
  scope_selection?: string;
}

interface GraphTokenRow {
  id: string;
  account_id: string;
}

export default function AccountsPage() {
  const { user, loading: authLoading } = useAuth();
  const [accounts, setAccounts] = useState<ConnectorAccount[]>([]);
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [tokenAccountIds, setTokenAccountIds] = useState<Set<string>>(new Set());
  const [dialogOpen, setDialogOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ConnectorAccount | null>(null);
  const [form, setForm] = useState({ email: "", account_type: "work" });
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const atAccountLimit = accounts.length >= MAX_CONNECTED_ACCOUNTS;

  const load = async (force = false) => {
    try {
      setStatus("loading");
      if (force) forgetPrefix("accounts:");
      const scope = user?.id ?? "anon";
      const [rows, tokens] = await Promise.all([
        remember(`accounts:list:${scope}`, () =>
          overskill.entities.connector_account.list("-created_at")
        ),
        remember(`accounts:tokens:${scope}`, () => overskill.entities.graph_token.list()),
      ]);
      setAccounts((rows || []) as ConnectorAccount[]);
      setTokenAccountIds(
        new Set(((tokens || []) as GraphTokenRow[]).map((t) => t.account_id))
      );
      setStatus("success");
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

  // Microsoft sign-in finishes in a separate top-level tab. Refresh when the
  // user comes back to this one so the new account shows up right away.
  useEffect(() => {
    if (authLoading || !user) return;
    const refresh = async () => {
      // Coming back from Microsoft sign-in must show the new account instantly;
      // a plain tab switch should just reuse the short-lived cache instead of
      // re-downloading the list every single time.
      if (document.visibilityState !== "visible") return;
      if (authUrl) forgetPrefix("accounts:");
      void load();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user, dialogOpen, accounts.length, authUrl]);

  const handleConnect = async () => {
    if (atAccountLimit) {
      setConnectError(
        `Connect-Me supports up to ${MAX_CONNECTED_ACCOUNTS} connected Microsoft accounts. Disconnect one before adding another.`
      );
      return;
    }
    const email = form.email.trim();
    if (!email || !email.includes("@")) {
      setConnectError("Enter the Microsoft email you want to connect.");
      return;
    }

    const token = getAuthToken();
    if (!token) {
      setConnectError("Your Connect-Me session expired. Reload the page and sign in again.");
      return;
    }

    setConnectError(null);
    setAuthUrl(null);

    // Microsoft's sign-in page sends X-Frame-Options: DENY, so it can never
    // render inside the editor's preview iframe — navigating the frame there
    // looks like "nothing happens". Open a real top-level tab instead, and open
    // it synchronously inside the click so the browser treats it as a gesture.
    let authTab: Window | null = null;
    try {
      authTab = window.open("about:blank", "_blank");
      if (authTab) authTab.opener = null;
    } catch {
      authTab = null;
    }

    setConnecting(true);
    try {
      const params = new URLSearchParams({ email, type: form.account_type });
      const resp = await fetch(`/api/ms-connect?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const raw = await resp.text();
      let data: { url?: string; error?: string; message?: string; not_configured?: boolean } = {};
      try {
        data = raw ? (JSON.parse(raw) as typeof data) : {};
      } catch {
        data = {};
      }

      if (data.not_configured) {
        authTab?.close();
        setConnectError(
          "Microsoft sign-in isn't configured yet — the app owner needs to add the Entra client id and secret in Settings."
        );
        return;
      }

      if (!resp.ok || !data.url) {
        authTab?.close();
        setConnectError(
          data.message ||
            data.error ||
            `Microsoft sign-in couldn't start (HTTP ${resp.status}).`
        );
        return;
      }

      // Inside the editor preview the app runs in a cross-origin iframe whose
      // localStorage is storage-partitioned, so a fresh top-level tab cannot see
      // this session. Route the new tab through /ms-start, which seeds the token
      // (carried in the URL hash, never sent to a server) and then continues to
      // Microsoft. Top-level (production) goes straight to Microsoft.
      const inFrame = (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })();
      const handoff = inFrame
        ? `${window.location.origin}/ms-start#${new URLSearchParams({
            t: token,
            u: data.url,
          }).toString()}`
        : data.url;

      // Keep a manual link visible either way — it is the guaranteed path when
      // the browser blocks the popup or the preview frame is sandboxed. The
      // in-frame handoff URL carries the token in its hash so the new tab can
      // finish the exchange; the hash never reaches a server.
      setAuthUrl(handoff);

      if (authTab && !authTab.closed) {
        authTab.location.href = handoff;
      } else {
        toast.message("Click Open Microsoft sign-in to continue.");
      }
    } catch (error) {
      console.error("Failed to start Microsoft connect:", error);
      setConnectError((error as Error).message || "Couldn't start Microsoft sign-in.");
    } finally {
      setConnecting(false);
    }
  };

  const handleSync = async (account: ConnectorAccount) => {
    setSyncingId(account.id);
    try {
      const resp = await fetch("/api/ms-sync", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${getAuthToken()}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ account_id: account.id }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        if (data.error === "expired" || data.error === "not_connected") {
          toast.error("The Microsoft session expired — reconnect this account.");
          return;
        }
        throw new Error(data.message || data.error || "Sync failed.");
      }
      const newMail = (data.emails || 0) + (data.shared_emails || 0);
      const newEvents = (data.events || 0) + (data.shared_events || 0);
      const added = newMail + newEvents;
      toast.success(
        added === 0
          ? `${account.email} is up to date`
          : `${account.email}: ${newMail} new message${newMail === 1 ? "" : "s"}, ${newEvents} new event${newEvents === 1 ? "" : "s"}`
      );
      forgetPrefix("inbox:");
      forgetPrefix("calendar:");
      await load(true);
    } catch (error) {
      console.error("Sync failed:", error);
      toast.error((error as Error).message || "Couldn't sync this account.");
    } finally {
      setSyncingId(null);
    }
  };

  const handleDisconnect = async () => {
    if (!pendingDelete) return;
    const account = pendingDelete;
    setPendingDelete(null);
    try {
      const emails = await overskill.entities.outlook_email.filter({ account_id: account.id });
      const events = await overskill.entities.calendar_event.filter({ account_id: account.id });
      const tokens = await overskill.entities.graph_token.filter({ account_id: account.id });
      await Promise.all([
        ...(emails || []).map((row) => overskill.entities.outlook_email.delete(row.id)),
        ...(events || []).map((row) => overskill.entities.calendar_event.delete(row.id)),
        ...(tokens || []).map((row) => overskill.entities.graph_token.delete(row.id)),
      ]);
      await overskill.entities.connector_account.delete(account.id);
      forgetPrefix("inbox:");
      forgetPrefix("calendar:");
      await load(true);
      toast.success("Account disconnected");
    } catch (error) {
      console.error("Failed to disconnect account:", error);
      toast.error("Couldn't disconnect that account.");
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-2xl px-4 py-5 md:px-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight">
              Connected accounts
            </h1>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              Manage your Microsoft 365 connections
            </p>
            {status === "success" && accounts.length > 0 && (
              <p className="mt-1 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                <Users className="h-3 w-3" />
                <span className="tabular-nums">
                  {accounts.length} of {MAX_CONNECTED_ACCOUNTS}
                </span>
                accounts connected
                {atAccountLimit && (
                  <span className="text-foreground/70">
                    · limit reached, disconnect one to add another
                  </span>
                )}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <Link to="/shared">
                <Users className="h-3.5 w-3.5" />
                Shared access
              </Link>
            </Button>
            <Button
              size="sm"
              className="gap-1.5"
              onClick={() => setDialogOpen(true)}
              disabled={atAccountLimit}
              title={
                atAccountLimit
                  ? `You can connect up to ${MAX_CONNECTED_ACCOUNTS} Microsoft accounts`
                  : undefined
              }
            >
              <Plus className="h-3.5 w-3.5" />
              Add account
            </Button>
          </div>
        </div>

        {status === "loading" ? (
          <div className="space-y-3">
            {Array.from({ length: 2 }).map((_, index) => (
              <Skeleton key={index} className="h-28 w-full rounded-md" />
            ))}
          </div>
        ) : status === "error" ? (
          <Card className="p-8 text-center">
            <AlertCircle className="mx-auto mb-3 h-7 w-7 text-destructive" />
            <p className="font-medium">We couldn't load your accounts</p>
            <Button variant="outline" size="sm" className="mt-4" onClick={() => void load(true)}>
              Retry
            </Button>
          </Card>
        ) : accounts.length === 0 ? (
          <Card className="p-10 text-center">
            <Shield className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
            <p className="font-medium">No accounts connected</p>
            <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted-foreground">
              Add a Microsoft account to give your AI client access to your mail and calendar.
            </p>
            <Button size="sm" className="mt-4 gap-1.5" onClick={() => setDialogOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Add account
            </Button>
          </Card>
        ) : (
          <div className="stagger-children space-y-3">
            {accounts.map((account) => (
              <Card key={account.id} className="p-4">
                <div className="flex items-start gap-3.5">
                  <Avatar className="h-11 w-11 shrink-0">
                    <AvatarFallback
                      className="text-[12px] font-semibold text-white"
                      style={{ backgroundColor: `hsl(${hueFor(account.email)} 45% 48%)` }}
                    >
                      {initialsFrom(account.display_name)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-[14px] font-medium">{account.display_name}</h3>
                      <Badge variant="secondary" className="h-5 rounded-sm px-1.5 text-[10px] font-normal capitalize">
                        {account.account_type}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="h-5 gap-1 rounded-sm border-primary/40 px-1.5 text-[10px] font-normal text-primary"
                      >
                        <CheckCircle className="h-2.5 w-2.5" />
                        Connected
                      </Badge>
                    </div>
                    <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
                      {account.email}
                    </p>
                    {account.account_type.toLowerCase() === "personal" && (
                      <p className="mt-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
                        Microsoft does not support a few permissions for personal accounts. Those rows are still listed, marked unavailable, and are not included with Pro.
                      </p>
                    )}

                    {(() => {
                      const summary = permissionSummary(
                        resolveAccountScopes(
                          account.scope_selection,
                          account.granted_scopes,
                          { accountType: account.account_type }
                        ),
                        account.account_type
                      );
                      const hasShared =
                        sharedAccessSupported(account.account_type) &&
                        resolveAccountScopes(
                          account.scope_selection,
                          account.granted_scopes,
                          { accountType: account.account_type }
                        ).some((scope) => scope.endsWith(".Shared"));
                      return (
                        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-muted-foreground">
                          <span className="flex items-center gap-1">
                            <Mail className="h-3 w-3" />
                            <span className="tabular-nums">
                              {summary.read}/{summary.readAvailable}
                            </span>
                            read
                          </span>
                          <span className="flex items-center gap-1">
                            <Lock className="h-3 w-3" />
                            {summary.write === 0 ? (
                              "No write access"
                            ) : (
                              <>
                                <span className="tabular-nums">
                                  {summary.write}/{summary.writeAvailable}
                                </span>
                                write
                              </>
                            )}
                          </span>
                          {hasShared && (
                            <span className="flex items-center gap-1">
                              <Users className="h-3 w-3" />
                              Shared mail &amp; calendars
                            </span>
                          )}
                          <Link
                            to="/permissions"
                            className="flex items-center gap-1 text-primary hover:underline"
                          >
                            <KeyRound className="h-3 w-3" />
                            Manage
                          </Link>
                        </div>
                      );
                    })()}

                    <Separator className="my-3" />

                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] text-muted-foreground">
                        {account.last_sync_at ? "Synced recently" : "Awaiting first sync"}
                      </p>
                      <div className="flex items-center gap-1">
                        {tokenAccountIds.has(account.id) && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1.5 px-2 text-[12px]"
                            onClick={() => handleSync(account)}
                            disabled={syncingId === account.id}
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 ${syncingId === account.id ? "animate-spin" : ""}`}
                            />
                            {syncingId === account.id ? "Syncing…" : "Sync"}
                          </Button>
                        )}
                        <Button
                          asChild
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1.5 px-2 text-[12px]"
                        >
                          <Link to="/permissions">
                            <KeyRound className="h-3.5 w-3.5" />
                            Permissions
                          </Link>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1.5 px-2 text-[12px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => setPendingDelete(account)}
                        >
                          <Unplug className="h-3.5 w-3.5" />
                          Disconnect
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Connect dialog */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) {
            setAuthUrl(null);
            setConnectError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display">Connect a Microsoft account</DialogTitle>
            <DialogDescription className="text-[13px]">
              {form.account_type === "personal"
                ? "Connect a personal Microsoft account. New accounts request read access to your own Mail and Calendar by default. Pro applies only to optional permissions Microsoft supports for this account."
                : "Connect a work or school Microsoft account. New accounts request read access to your own mail and calendar, plus read access to shared mailboxes and calendars you can already open in Outlook. OneDrive and Teams stay optional and require Pro; Teams sending is off until you turn it on."}{" "}
              Review scopes on the{" "}
              <Link to="/permissions" className="text-primary underline underline-offset-2">
                permissions page
              </Link>
              .
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 py-1">
            <div className="space-y-1.5">
              <Label htmlFor="account-email" className="text-[12px]">
                Microsoft account email
              </Label>
              <Input
                id="account-email"
                type="email"
                value={form.email}
                onChange={(event) => setForm((prev) => ({ ...prev, email: event.target.value }))}
                placeholder="you@company.com"
                className="h-9 text-base md:text-[13px]"
              />
              <p className="text-[11px] text-muted-foreground">
                Used to pre-fill the Microsoft sign-in screen — your display name comes from your
                Microsoft profile.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label className="text-[12px]">Account type</Label>
              <Select
                value={form.account_type}
                onValueChange={(value) => setForm((prev) => ({ ...prev, account_type: value }))}
              >
                <SelectTrigger className="h-9 text-[13px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="work">Work or school</SelectItem>
                  <SelectItem value="personal">Personal</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <p className="flex items-start gap-1.5 rounded-sm bg-muted px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
              <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" />
              Microsoft's sign-in page opens in a new tab — it can't be shown inside this preview.
            </p>

            {connectError && (
              <p className="flex items-start gap-1.5 rounded-sm bg-destructive/10 px-2.5 py-2 text-[11px] leading-relaxed text-destructive">
                <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                {connectError}
              </p>
            )}
          </div>

          <DialogFooter className="gap-2">
            {authUrl && (
              <div className="w-full space-y-1.5">
                <Button asChild size="sm" className="w-full gap-1.5">
                  <a href={authUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open Microsoft sign-in
                  </a>
                </Button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(authUrl).then(
                      () => toast.success("Sign-in link copied"),
                      () => toast.error("Couldn't copy the link")
                    );
                  }}
                  className="w-full text-center text-[11px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
                >
                  Popup blocked? Copy the sign-in link and paste it into a new tab
                </button>
              </div>
            )}
            <div className="flex w-full justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleConnect} disabled={connecting}>
                {connecting ? "Opening Microsoft…" : authUrl ? "Try again" : "Continue to Microsoft"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Disconnect confirmation */}
      <Dialog open={!!pendingDelete} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display">Disconnect this account?</DialogTitle>
            <DialogDescription className="text-[13px]">
              {pendingDelete?.display_name} will be removed along with its synced mail and calendar
              events. You can reconnect later.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPendingDelete(null)}>
              Cancel
            </Button>
            <Button variant="destructive" size="sm" onClick={handleDisconnect}>
              Disconnect
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}