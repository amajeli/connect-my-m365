import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  Calendar as CalendarIcon,
  CheckCircle2,
  Inbox as InboxIcon,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import { getAuthToken, overskill, useAuth } from "@/lib/auth";
import { AppShell } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/sonner";
import { MAX_CONNECTED_ACCOUNTS, MAX_SHARED_TARGETS } from "@/lib/graph-permissions";
import { forgetPrefix, remember } from "@/lib/data-cache";

interface AccountOption {
  id: string;
  email: string;
  display_name: string;
}

interface CalendarCandidate {
  address: string;
  name: string;
  canEdit: boolean;
}

interface SharedState {
  mailboxes: string[];
  calendars: string[];
  candidates: CalendarCandidate[];
  has_shared_scopes: boolean;
  granted_scopes: string;
}

const emptyState: SharedState = {
  mailboxes: [],
  calendars: [],
  candidates: [],
  has_shared_scopes: false,
  granted_scopes: "",
};

export default function SharedAccessPage() {
  const { user, loading: authLoading } = useAuth();
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [accountId, setAccountId] = useState("");
  const [shared, setShared] = useState<SharedState>(emptyState);
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [mailboxInput, setMailboxInput] = useState("");
  const [calendarInput, setCalendarInput] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const loadAccounts = useCallback(async () => {
    try {
      const rows = (await remember(`accounts:list:${user?.id ?? "anon"}`, () =>
        overskill.entities.connector_account.list("-created_at")
      )) as AccountOption[];
      setAccounts(rows || []);
      setAccountId((current) => current || (rows && rows[0] ? rows[0].id : ""));
      if (!rows || rows.length === 0) setStatus("success");
    } catch (error) {
      console.error("Failed to load accounts:", error);
      setStatus("error");
      toast.error("Couldn't load your connected accounts.");
    }
  }, [user?.id]);

  const loadShared = useCallback(async (id: string, force = false) => {
    if (!id) return;
    try {
      setStatus("loading");
      // Short-lived cache: flipping between accounts or coming back to this page
      // should not re-hit Microsoft every time.
      if (force) forgetPrefix("shared:");
      const data = await remember(`shared:${user?.id ?? "anon"}:${id}`, async () => {
        const resp = await fetch(`/api/ms-shared?account_id=${encodeURIComponent(id)}`, {
          headers: { Authorization: `Bearer ${getAuthToken()}` },
        });
        const body = await resp.json().catch(() => ({}));
        return { ok: resp.ok, body } as { ok: boolean; body: Record<string, unknown> };
      }, 30_000);
      if (!data.ok) {
        const failure = data.body as { error?: string; message?: string };
        if (failure.error === "expired" || failure.error === "not_connected") {
          setStatus("success");
          setShared(emptyState);
          toast.error(failure.message || "Reconnect this Microsoft account.");
          return;
        }
        throw new Error(failure.message || failure.error || "Couldn't load shared access.");
      }
      const payload = data.body as {
        mailboxes?: string[];
        calendars?: string[];
        candidates?: CalendarCandidate[];
        has_shared_scopes?: boolean;
        granted_scopes?: string;
      };
      setShared({
        mailboxes: Array.isArray(payload.mailboxes) ? payload.mailboxes : [],
        calendars: Array.isArray(payload.calendars) ? payload.calendars : [],
        candidates: Array.isArray(payload.candidates) ? payload.candidates : [],
        has_shared_scopes: !!payload.has_shared_scopes,
        granted_scopes: payload.granted_scopes || "",
      });
      setStatus("success");
    } catch (error) {
      console.error("Failed to load shared access:", error);
      setStatus("error");
      toast.error((error as Error).message || "Couldn't load shared access.");
    }
  }, [user?.id]);

  useEffect(() => {
    if (authLoading || !user) return;
    void loadAccounts();
  }, [authLoading, user, loadAccounts]);

  useEffect(() => {
    if (authLoading || !user || !accountId) return;
    void loadShared(accountId);
  }, [authLoading, user, accountId, loadShared]);

  const callShared = async (
    kind: "mailbox" | "calendar",
    address: string,
    action: "add" | "remove"
  ) => {
    if (!accountId) return;
    setBusy(`${action}:${kind}:${address}`);
    try {
      const resp = await fetch("/api/ms-shared", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${getAuthToken()}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action, account_id: accountId, kind, address }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        toast.error(data.message || data.error || "That didn't work. Try again.");
        return;
      }
      setShared((prev) => ({
        ...prev,
        mailboxes: Array.isArray(data.mailboxes) ? data.mailboxes : prev.mailboxes,
        calendars: Array.isArray(data.calendars) ? data.calendars : prev.calendars,
      }));
      if (action === "add") {
        if (kind === "mailbox") setMailboxInput("");
        else setCalendarInput("");
        toast.success(`${address} verified and added`);
      } else {
        toast.success(`${address} removed`);
      }
      // The cached list no longer matches what is saved.
      forgetPrefix("shared:");
    } catch (error) {
      console.error("Shared access request failed:", error);
      toast.error((error as Error).message || "That didn't work. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const syncNow = async () => {
    if (!accountId) return;
    setSyncing(true);
    try {
      const resp = await fetch("/api/ms-sync", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${getAuthToken()}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ account_id: accountId }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        toast.error(data.message || data.error || "Sync failed.");
        return;
      }
      const total = (data.emails || 0) + (data.shared_emails || 0);
      const events = (data.events || 0) + (data.shared_events || 0);
      toast.success(`Synced ${total} messages and ${events} events`);
      if (Array.isArray(data.skipped) && data.skipped.length > 0) {
        toast.error(`Couldn't read: ${data.skipped.join(", ")} — check access in Outlook.`);
      }
      forgetPrefix("inbox:");
      forgetPrefix("calendar:");
    } catch (error) {
      console.error("Sync failed:", error);
      toast.error((error as Error).message || "Sync failed.");
    } finally {
      setSyncing(false);
    }
  };

  const activeAccount = accounts.find((account) => account.id === accountId) || null;
  const candidateSuggestions = shared.candidates.filter(
    (candidate) => !shared.calendars.some((c) => c.toLowerCase() === candidate.address.toLowerCase())
  );

  return (
    <AppShell>
      <div className="mx-auto max-w-2xl px-4 py-5 md:px-6">
        <div className="mb-5">
          <h1 className="font-display text-xl font-semibold tracking-tight">Shared access</h1>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            Read shared mailboxes and team calendars through your AI client
          </p>
          <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
            One Connect-Me login links up to {MAX_CONNECTED_ACCOUNTS} Microsoft accounts. Each work
            account can read up to {MAX_SHARED_TARGETS} shared mailboxes and{" "}
            {MAX_SHARED_TARGETS} shared calendars.
          </p>
        </div>

        {accounts.length === 0 ? (
          <Card className="p-10 text-center">
            <Users className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
            <p className="font-medium">Connect an account first</p>
            <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted-foreground">
              Shared access is granted through one of your Microsoft accounts.
            </p>
            <Button asChild size="sm" className="mt-4">
              <Link to="/accounts">Go to accounts</Link>
            </Button>
          </Card>
        ) : (
          <div className="space-y-3">
            {accounts.length > 1 && (
              <Select value={accountId} onValueChange={setAccountId}>
                <SelectTrigger className="h-9 text-[13px]">
                  <SelectValue placeholder="Choose an account" />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((account) => (
                    <SelectItem key={account.id} value={account.id}>
                      {account.display_name} · {account.email}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            {status === "loading" ? (
              <div className="space-y-3">
                <Skeleton className="h-24 w-full rounded-md" />
                <Skeleton className="h-24 w-full rounded-md" />
              </div>
            ) : status === "error" ? (
              <Card className="p-8 text-center">
                <AlertCircle className="mx-auto mb-3 h-7 w-7 text-destructive" />
                <p className="font-medium">We couldn't load shared access</p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-4"
                  onClick={() => void loadShared(accountId, true)}
                >
                  Retry
                </Button>
              </Card>
            ) : (
              <>
                {!shared.has_shared_scopes && (
                  <Card className="border-primary/30 bg-primary/[0.04] p-3.5">
                    <p className="flex items-start gap-2 text-[12px] leading-relaxed">
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      <span>
                        This account was connected before shared access was available.{" "}
                        <Link
                          to="/accounts"
                          className="font-medium text-primary underline underline-offset-2"
                        >
                          Reconnect it
                        </Link>{" "}
                        to grant the read-only shared scopes, then come back here.
                      </span>
                    </p>
                  </Card>
                )}

                {/* Shared mailboxes */}
                <Card className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
                        <InboxIcon className="h-4 w-4 text-primary" />
                        Shared mailboxes
                      </h2>
                      <p className="mt-0.5 text-[12px] text-muted-foreground">
                        Team inboxes like support@ or info@ you can already open in Outlook.
                      </p>
                    </div>
                    <Badge variant="secondary" className="h-5 shrink-0 rounded-sm px-1.5 text-[10px] font-normal tabular-nums">
                      {shared.mailboxes.length}/{MAX_SHARED_TARGETS}
                    </Badge>
                  </div>

                  <div className="mt-3 space-y-1.5">
                    {shared.mailboxes.length === 0 ? (
                      <p className="rounded-sm bg-muted px-2.5 py-2 text-[12px] text-muted-foreground">
                        None added yet.
                      </p>
                    ) : (
                      shared.mailboxes.map((mailbox) => (
                        <div
                          key={mailbox}
                          className="flex items-center justify-between gap-2 rounded-sm border border-border px-2.5 py-1.5"
                        >
                          <span className="min-w-0 flex-1 truncate text-[12px]">{mailbox}</span>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 shrink-0 text-muted-foreground hover:text-destructive"
                            disabled={busy === `remove:mailbox:${mailbox}`}
                            onClick={() => void callShared("mailbox", mailbox, "remove")}
                            aria-label={`Remove ${mailbox}`}
                          >
                            {busy === `remove:mailbox:${mailbox}` ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Trash2 className="h-3 w-3" />
                            )}
                          </Button>
                        </div>
                      ))
                    )}
                  </div>

                  <Separator className="my-3" />

                  <div className="space-y-1.5">
                    <Label htmlFor="shared-mailbox" className="text-[12px]">
                      Add a mailbox
                    </Label>
                    <div className="flex gap-2">
                      <Input
                        id="shared-mailbox"
                        type="email"
                        value={mailboxInput}
                        onChange={(event) => setMailboxInput(event.target.value)}
                        placeholder="support@yourcompany.com"
                        className="h-9 text-base md:text-[13px]"
                      />
                      <Button
                        size="sm"
                        className="h-9 shrink-0 gap-1.5"
                        disabled={!mailboxInput.trim() || shared.mailboxes.length >= MAX_SHARED_TARGETS || busy === `add:mailbox:${mailboxInput.trim().toLowerCase()}`}
                        title={
                          shared.mailboxes.length >= MAX_SHARED_TARGETS
                            ? `Up to ${MAX_SHARED_TARGETS} shared mailboxes per account`
                            : undefined
                        }
                        onClick={() => void callShared("mailbox", mailboxInput.trim(), "add")}
                      >
                        {busy === `add:mailbox:${mailboxInput.trim().toLowerCase()}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Plus className="h-3.5 w-3.5" />
                        )}
                        Verify
                      </Button>
                    </div>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      Microsoft has no list of shared mailboxes, so we check the address against
                      Graph before saving it. If it fails, confirm you have Full Access or Read
                      permission on it in Outlook.
                    </p>
                  </div>
                </Card>

                {/* Shared calendars */}
                <Card className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
                        <CalendarIcon className="h-4 w-4 text-primary" />
                        Shared calendars
                      </h2>
                      <p className="mt-0.5 text-[12px] text-muted-foreground">
                        Team and colleague calendars already shared with you.
                      </p>
                    </div>
                    <Badge variant="secondary" className="h-5 shrink-0 rounded-sm px-1.5 text-[10px] font-normal tabular-nums">
                      {shared.calendars.length}/{MAX_SHARED_TARGETS}
                    </Badge>
                  </div>

                  <div className="mt-3 space-y-1.5">
                    {shared.calendars.length === 0 ? (
                      <p className="rounded-sm bg-muted px-2.5 py-2 text-[12px] text-muted-foreground">
                        None added yet.
                      </p>
                    ) : (
                      shared.calendars.map((calendar) => (
                        <div
                          key={calendar}
                          className="flex items-center justify-between gap-2 rounded-sm border border-border px-2.5 py-1.5"
                        >
                          <span className="min-w-0 flex-1 truncate text-[12px]">{calendar}</span>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 shrink-0 text-muted-foreground hover:text-destructive"
                            disabled={busy === `remove:calendar:${calendar}`}
                            onClick={() => void callShared("calendar", calendar, "remove")}
                            aria-label={`Remove ${calendar}`}
                          >
                            {busy === `remove:calendar:${calendar}` ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Trash2 className="h-3 w-3" />
                            )}
                          </Button>
                        </div>
                      ))
                    )}
                  </div>

                  {candidateSuggestions.length > 0 && (
                    <>
                      <p className="mt-3 text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                        Calendars Microsoft says you can open
                      </p>
                      <div className="mt-1.5 space-y-1">
                        {candidateSuggestions.map((candidate) => (
                          <button
                            key={candidate.address}
                            type="button"
                            disabled={busy === `add:calendar:${candidate.address}`}
                            onClick={() => void callShared("calendar", candidate.address, "add")}
                            className="flex w-full items-center gap-2 rounded-sm border border-dashed border-border px-2.5 py-1.5 text-left transition-colors hover:border-primary/50 hover:bg-muted/60 disabled:opacity-60"
                          >
                            <Plus className="h-3 w-3 shrink-0 text-primary" />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[12px]">{candidate.name}</span>
                              <span className="block truncate text-[11px] text-muted-foreground">
                                {candidate.address}
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    </>
                  )}

                  <Separator className="my-3" />

                  <div className="space-y-1.5">
                    <Label htmlFor="shared-calendar" className="text-[12px]">
                      Add a calendar by owner address
                    </Label>
                    <div className="flex gap-2">
                      <Input
                        id="shared-calendar"
                        type="email"
                        value={calendarInput}
                        onChange={(event) => setCalendarInput(event.target.value)}
                        placeholder="teammate@yourcompany.com"
                        className="h-9 text-base md:text-[13px]"
                      />
                      <Button
                        size="sm"
                        className="h-9 shrink-0 gap-1.5"
                        disabled={!calendarInput.trim() || shared.calendars.length >= MAX_SHARED_TARGETS || busy === `add:calendar:${calendarInput.trim().toLowerCase()}`}
                        title={
                          shared.calendars.length >= MAX_SHARED_TARGETS
                            ? `Up to ${MAX_SHARED_TARGETS} shared calendars per account`
                            : undefined
                        }
                        onClick={() => void callShared("calendar", calendarInput.trim(), "add")}
                      >
                        {busy === `add:calendar:${calendarInput.trim().toLowerCase()}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Plus className="h-3.5 w-3.5" />
                        )}
                        Verify
                      </Button>
                    </div>
                  </div>
                </Card>

                {/* Sync */}
                <Card className="p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-[14px] font-semibold">Pull shared data in</h2>
                      <p className="mt-0.5 text-[12px] text-muted-foreground">
                        Syncs your mailbox plus every shared target above.
                      </p>
                    </div>
                    <Button
                      size="sm"
                      className="shrink-0 gap-1.5"
                      onClick={syncNow}
                      disabled={syncing || !activeAccount}
                    >
                      {syncing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      {syncing ? "Syncing…" : "Sync now"}
                    </Button>
                  </div>
                  {(shared.mailboxes.length > 0 || shared.calendars.length > 0) && (
                    <p className="mt-3 flex items-start gap-1.5 rounded-sm bg-muted px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
                      <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
                      Shared items are labeled in{" "}
                      <Link to="/inbox" className="text-primary underline underline-offset-2">
                        Inbox
                      </Link>{" "}
                      and{" "}
                      <Link to="/calendar" className="text-primary underline underline-offset-2">
                        Calendar
                      </Link>{" "}
                      so you can tell them apart from your own.
                    </p>
                  )}
                </Card>
              </>
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}