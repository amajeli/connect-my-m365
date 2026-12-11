import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Clock,
  Copy,
  Inbox as InboxIcon,
  Mail,
  Paperclip,
  RefreshCw,
  Search,
  Star,
  Users,
} from "lucide-react";
import { overskill, useAuth } from "@/lib/auth";
import { AppShell } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/sonner";
import { formatEmailDate, hueFor, initialsFrom } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { forgetPrefix, remember } from "@/lib/data-cache";

// One page at a time so a large mailbox paints instantly.
const INBOX_PAGE_SIZE = 25;

interface OutlookEmail {
  id: string;
  account_id: string;
  subject: string;
  sender_name: string;
  sender_email: string;
  body_preview: string;
  received_at: string;
  is_read: boolean;
  is_flagged: boolean;
  has_attachments: boolean;
  importance: string;
  folder: string;
  mailbox?: string;
  is_shared?: boolean;
}

interface AccountOption {
  id: string;
  email: string;
  display_name: string;
}

function formatEmailForAi(email: OutlookEmail): string {
  return `From: ${email.sender_name} <${email.sender_email}>\nSubject: ${email.subject}\nReceived: ${email.received_at}\nPreview: ${email.body_preview}`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Clipboard API access can be blocked in an embedded or insecure context.
  }

  let fallback: HTMLTextAreaElement | null = null;
  try {
    fallback = document.createElement("textarea");
    fallback.value = text;
    fallback.setAttribute("readonly", "");
    fallback.style.position = "fixed";
    fallback.style.left = "-9999px";
    fallback.style.top = "0";
    fallback.style.opacity = "0";
    document.body.appendChild(fallback);
    fallback.focus();
    fallback.select();
    fallback.setSelectionRange(0, fallback.value.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    fallback?.remove();
  }
}

export default function InboxPage() {
  const { user, loading: authLoading } = useAuth();
  const [emails, setEmails] = useState<OutlookEmail[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [accountFilter, setAccountFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState<"all" | "mine" | "shared">("all");
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [refreshing, setRefreshing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFallbackText, setCopyFallbackText] = useState("");
  const [visibleCount, setVisibleCount] = useState(INBOX_PAGE_SIZE);

  const load = async (force = false) => {
    try {
      setStatus("loading");
      if (force) forgetPrefix("inbox:");
      const scope = user?.id ?? "anon";
      const [emailRows, accountRows] = await Promise.all([
        remember(`inbox:emails:${scope}`, () =>
          overskill.entities.outlook_email.list("-received_at")
        ),
        remember(`inbox:accounts:${scope}`, () =>
          overskill.entities.connector_account.list("-created_at")
        ),
      ]);
      setEmails((emailRows || []) as OutlookEmail[]);
      setAccounts((accountRows || []) as AccountOption[]);
      setStatus("success");
    } catch (error) {
      console.error("Failed to load inbox:", error);
      setStatus("error");
      toast.error((error as { message?: string })?.message || "Couldn't load your inbox.");
    }
  };

  useEffect(() => {
    if (authLoading || !user) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user]);

  const hasShared = useMemo(() => emails.some((email) => email.is_shared), [emails]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return emails.filter((email) => {
      const matchesAccount = accountFilter === "all" || email.account_id === accountFilter;
      if (!matchesAccount) return false;
      if (sourceFilter === "shared" && !email.is_shared) return false;
      if (sourceFilter === "mine" && email.is_shared) return false;
      if (!term) return true;
      return (
        email.subject?.toLowerCase().includes(term) ||
        email.sender_name?.toLowerCase().includes(term) ||
        email.sender_email?.toLowerCase().includes(term) ||
        email.body_preview?.toLowerCase().includes(term)
      );
    });
  }, [emails, search, accountFilter, sourceFilter]);

  const selected = filtered.find((email) => email.id === selectedId) || null;
  // Only the first page is rendered, so the DOM stays small on big mailboxes.
  const visible = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);

  useEffect(() => {
    setVisibleCount(INBOX_PAGE_SIZE);
  }, [search, accountFilter, sourceFilter]);

  const unreadCount = filtered.filter((email) => !email.is_read).length;
  const copyAndNotify = async (text: string, successMessage: string, afterCopy?: () => void) => {
    const success = await copyTextToClipboard(text);
    if (!success) {
      setCopyFallbackText(text);
      return;
    }
    afterCopy?.();
    toast.success(successMessage);
  };

  const markRead = async (email: OutlookEmail) => {
    setSelectedId(email.id);
    if (email.is_read) return;
    setEmails((prev) =>
      prev.map((row) => (row.id === email.id ? { ...row, is_read: true } : row))
    );
    try {
      await overskill.entities.outlook_email.update(email.id, { is_read: true });
    } catch (error) {
      console.error("Failed to mark email read:", error);
      toast.error("Couldn't update that email.");
    }
  };

  const toggleFlag = async (email: OutlookEmail) => {
    const next = !email.is_flagged;
    setEmails((prev) =>
      prev.map((row) => (row.id === email.id ? { ...row, is_flagged: next } : row))
    );
    try {
      await overskill.entities.outlook_email.update(email.id, { is_flagged: next });
    } catch (error) {
      console.error("Failed to update flag:", error);
      toast.error("Couldn't update that email.");
    }
  };

  const copyForAi = async () => {
    if (filtered.length === 0) return;
    const emailsToCopy = filtered.slice(0, 25);
    const body = emailsToCopy.map(formatEmailForAi).join("\n\n---\n\n");
    const text = `# Outlook inbox summary (${emailsToCopy.length} of ${filtered.length} matching email previews)\n\n${body}`;
    await copyAndNotify(text, "Copied inbox previews — paste them into your AI client", () => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    });
  };

  const refresh = async () => {
    setRefreshing(true);
    await load(true);
    setRefreshing(false);
    toast.success("Inbox refreshed");
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-6xl px-4 py-5 md:px-6">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight">Inbox</h1>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              {filtered.length} message{filtered.length === 1 ? "" : "s"}
              {filtered.length > visible.length && ` · showing ${visible.length}`}
              {unreadCount > 0 && ` · ${unreadCount} unread`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={refresh}
              disabled={refreshing}
              className="gap-1.5"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
              Refresh
            </Button>
            <Button
              size="sm"
              onClick={copyForAi}
              disabled={filtered.length === 0}
              className="gap-1.5"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy for AI"}
            </Button>
          </div>
        </div>

        <div className="mb-3 flex flex-wrap gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search subject, sender, or body"
              className="h-9 pl-8 text-base md:text-[13px]"
            />
          </div>
          <Select value={accountFilter} onValueChange={setAccountFilter}>
            <SelectTrigger className="h-9 w-full text-[13px] sm:w-52">
              <SelectValue placeholder="All accounts" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All accounts</SelectItem>
              {accounts.map((account) => (
                <SelectItem key={account.id} value={account.id}>
                  {account.display_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {hasShared && (
            <div className="flex h-9 shrink-0 items-center rounded-md border border-input p-0.5">
              {([
                { key: "all", label: "All" },
                { key: "mine", label: "Mine" },
                { key: "shared", label: "Shared" },
              ] as const).map((option) => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setSourceFilter(option.key)}
                  aria-pressed={sourceFilter === option.key}
                  className={cn(
                    "rounded-sm px-2.5 py-1 text-[12px] font-medium transition-colors",
                    sourceFilter === option.key
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {status === "loading" ? (
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-[76px] w-full rounded-md" />
            ))}
          </div>
        ) : status === "error" ? (
          <Card className="p-8 text-center">
            <AlertCircle className="mx-auto mb-3 h-7 w-7 text-destructive" />
            <p className="font-medium">We couldn't load your inbox</p>
            <p className="mt-1 text-[13px] text-muted-foreground">
              Something interrupted the request. Try again.
            </p>
            <Button variant="outline" size="sm" className="mt-4" onClick={() => void load(true)}>
              Retry
            </Button>
          </Card>
        ) : accounts.length === 0 ? (
          <Card className="p-10 text-center">
            <InboxIcon className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
            <p className="font-medium">No accounts connected</p>
            <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted-foreground">
              Connect a Microsoft account and your mail will show up here.
            </p>
            <Button asChild size="sm" className="mt-4">
              <Link to="/accounts">Connect an account</Link>
            </Button>
          </Card>
        ) : (
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
            {/* List */}
            <div className={cn("space-y-2", selected && "hidden lg:block")}>
              {filtered.length === 0 ? (
                <Card className="p-8 text-center">
                  <Mail className="mx-auto mb-3 h-7 w-7 text-muted-foreground" />
                  <p className="font-medium">No messages match</p>
                  <p className="mt-1 text-[13px] text-muted-foreground">
                    Try a different search or account.
                  </p>
                </Card>
              ) : (
                visible.map((email) => (
                  <button
                    key={email.id}
                    onClick={() => void markRead(email)}
                    className={cn(
                      "w-full rounded-md border border-border bg-card p-3 text-left transition-colors hover:bg-muted/60",
                      selectedId === email.id && "border-primary/40 bg-accent/60",
                      !email.is_read && "border-l-[3px] border-l-primary"
                    )}
                  >
                    <div className="flex items-start gap-2.5">
                      <Avatar className="mt-0.5 h-8 w-8 shrink-0">
                        <AvatarFallback
                          className="text-[10px] font-semibold text-white"
                          style={{ backgroundColor: `hsl(${hueFor(email.sender_email || email.sender_name)} 45% 48%)` }}
                        >
                          {initialsFrom(email.sender_name)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <p
                            className={cn(
                              "truncate text-[13px]",
                              email.is_read ? "text-foreground/80" : "font-semibold text-foreground"
                            )}
                          >
                            {email.sender_name}
                          </p>
                          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                            {formatEmailDate(email.received_at)}
                          </span>
                        </div>
                        <p
                          className={cn(
                            "truncate text-[13px]",
                            email.is_read ? "text-foreground/70" : "font-medium text-foreground"
                          )}
                        >
                          {email.subject}
                        </p>
                        <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-muted-foreground">
                          {email.body_preview}
                        </p>
                        <div className="mt-1.5 flex items-center gap-2">
                          {email.is_shared && (
                            <Badge
                              variant="outline"
                              className="h-4 gap-1 rounded-sm px-1.5 text-[10px] font-normal"
                              title={`Shared mailbox: ${email.mailbox}`}
                            >
                              <Users className="h-2.5 w-2.5" />
                              {email.mailbox || "Shared"}
                            </Badge>
                          )}
                          {email.importance === "high" && (
                            <Badge variant="destructive" className="h-4 rounded-sm px-1.5 text-[10px] font-medium">
                              High
                            </Badge>
                          )}
                          {email.has_attachments && (
                            <Paperclip className="h-3 w-3 text-muted-foreground" />
                          )}
                          {email.is_flagged && (
                            <Star className="h-3 w-3 fill-primary text-primary" />
                          )}
                        </div>
                      </div>
                    </div>
                  </button>
                ))
              )}
              {filtered.length > visible.length && (
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => setVisibleCount((count) => count + INBOX_PAGE_SIZE)}
                >
                  Show {Math.min(INBOX_PAGE_SIZE, filtered.length - visible.length)} more
                </Button>
              )}
            </div>

            {/* Detail */}
            <div className={cn(!selected && "hidden lg:block")}>
              {selected ? (
                <Card className="sticky top-[60px] overflow-hidden">
                  <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="gap-1.5 px-2 text-[12px] lg:hidden"
                      onClick={() => setSelectedId(null)}
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Back
                    </Button>
                    <div className="ml-auto flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        onClick={() => void toggleFlag(selected)}
                        aria-label={selected.is_flagged ? "Remove flag" : "Flag email"}
                        title={selected.is_flagged ? "Remove flag" : "Flag"}
                      >
                        <Star
                          className={cn(
                            "h-3.5 w-3.5",
                            selected.is_flagged && "fill-primary text-primary"
                          )}
                        />
                      </Button>
                    </div>
                  </div>

                  <div className="p-4">
                    <h2 className="font-display text-[15px] font-semibold leading-snug">
                      {selected.subject}
                    </h2>
                    <div className="mt-3 flex items-start gap-2.5">
                      <Avatar className="h-8 w-8">
                        <AvatarFallback
                          className="text-[10px] font-semibold text-white"
                          style={{ backgroundColor: `hsl(${hueFor(selected.sender_email || selected.sender_name)} 45% 48%)` }}
                        >
                          {initialsFrom(selected.sender_name)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium">{selected.sender_name}</p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {selected.sender_email}
                        </p>
                      </div>
                      <span className="ml-auto flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                        <Clock className="h-3 w-3" />
                        {formatEmailDate(selected.received_at)}
                      </span>
                    </div>

                    <Separator className="my-3" />

                    <p className="whitespace-pre-line text-[13px] leading-relaxed text-foreground/85">
                      {selected.body_preview}
                    </p>

                    {selected.has_attachments && (
                      <div className="mt-4 flex items-center gap-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-[12px] text-muted-foreground">
                        <Paperclip className="h-3.5 w-3.5" />
                        This message has an attachment
                      </div>
                    )}

                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        className="gap-1.5"
                        onClick={() =>
                          void copyAndNotify(
                            formatEmailForAi(selected),
                            "Copied email preview — paste it into your AI client"
                          )
                        }
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Copy for AI
                      </Button>
                      <Badge variant="outline" className="h-8 gap-1 rounded-sm px-2 font-normal">
                        {selected.is_shared ? <Users className="h-3 w-3" /> : <Mail className="h-3 w-3" />}
                        {selected.is_shared ? selected.mailbox || "Shared mailbox" : selected.folder}
                      </Badge>
                    </div>
                  </div>
                </Card>
              ) : (
                <Card className="sticky top-[60px] hidden place-items-center p-12 text-center lg:grid">
                  <Mail className="mb-3 h-8 w-8 text-muted-foreground" />
                  <p className="font-medium">Select a message</p>
                  <p className="mt-1 max-w-xs text-[13px] text-muted-foreground">
                    Pick a message from the list to read it, flag it, or copy it into your AI client.
                  </p>
                </Card>
              )}
            </div>
          </div>
        )}
      </div>
      <Dialog
        open={Boolean(copyFallbackText)}
        onOpenChange={(open) => {
          if (!open) setCopyFallbackText("");
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Copy the text manually</DialogTitle>
            <DialogDescription>
              Automatic clipboard access is blocked here. Click the text, then copy it with Ctrl+C or ⌘C.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            autoFocus
            readOnly
            value={copyFallbackText}
            onFocus={(event) => event.currentTarget.select()}
            onClick={(event) => event.currentTarget.select()}
            aria-label="Email previews to copy for AI"
            className="max-h-[55vh] min-h-64 resize-y font-mono text-base md:text-sm"
          />
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}