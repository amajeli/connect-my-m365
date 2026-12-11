import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { addDays, startOfWeek } from "date-fns";
import {
  AlertCircle,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Mail,
  MapPin,
  RefreshCw,
  Users,
  Video,
} from "lucide-react";
import { overskill, useAuth } from "@/lib/auth";
import { AppShell } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/sonner";
import { formatDayLong, formatRange, parseUTC } from "@/lib/format";
import { forgetPrefix, remember } from "@/lib/data-cache";
import { cn } from "@/lib/utils";

interface CalendarEvent {
  id: string;
  account_id: string;
  subject: string;
  start_at: string;
  end_at: string;
  location: string;
  is_online: boolean;
  attendees: string;
  join_url: string;
  organizer: string;
  mailbox?: string;
  is_shared?: boolean;
}

interface AccountOption {
  id: string;
  email: string;
  display_name: string;
}

// Event tones stay inside the design tokens so they follow the theme (and the
// Theme Editor) instead of pinning raw hues. Differentiation comes from the
// accent rail + tint, not from five unrelated palettes.
const EVENT_TONES = [
  "border-l-primary bg-primary/[0.055]",
  "border-l-primary/55 bg-primary/[0.03]",
  "border-l-foreground/35 bg-muted/60",
  "border-l-primary/80 bg-accent/45",
  "border-l-foreground/20 bg-muted/40",
];

export default function CalendarPage() {
  const { user, loading: authLoading } = useAuth();
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  const [accountFilter, setAccountFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState<"all" | "mine" | "shared">("all");
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [refreshing, setRefreshing] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = async (force = false) => {
    try {
      setStatus("loading");
      if (force) forgetPrefix("calendar:");
      const scope = user?.id ?? "anon";
      const [eventRows, accountRows] = await Promise.all([
        remember(`calendar:events:${scope}`, () =>
          overskill.entities.calendar_event.list("start_at")
        ),
        remember(`calendar:accounts:${scope}`, () =>
          overskill.entities.connector_account.list("-created_at")
        ),
      ]);
      setEvents((eventRows || []) as CalendarEvent[]);
      setAccounts((accountRows || []) as AccountOption[]);
      setStatus("success");
    } catch (error) {
      console.error("Failed to load calendar:", error);
      setStatus("error");
      toast.error((error as { message?: string })?.message || "Couldn't load your calendar.");
    }
  };

  useEffect(() => {
    if (authLoading || !user) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user]);

  const hasShared = useMemo(() => events.some((event) => event.is_shared), [events]);

  const filtered = useMemo(
    () =>
      events.filter((event) => {
        if (accountFilter !== "all" && event.account_id !== accountFilter) return false;
        if (sourceFilter === "shared" && !event.is_shared) return false;
        if (sourceFilter === "mine" && event.is_shared) return false;
        return true;
      }),
    [events, accountFilter, sourceFilter]
  );

  const weekStart = startOfWeek(selectedDate, { weekStartsOn: 0 });
  const weekDays = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));

  const eventsForDay = (day: Date) =>
    filtered
      .filter((event) => {
        const start = parseUTC(event.start_at);
        return start ? start.toDateString() === day.toDateString() : false;
      })
      .sort((a, b) => (parseUTC(a.start_at)?.getTime() ?? 0) - (parseUTC(b.start_at)?.getTime() ?? 0));

  const dayEvents = eventsForDay(selectedDate);

  const copyForAi = async () => {
    if (dayEvents.length === 0) return;
    const body = dayEvents
      .map(
        (event) =>
          `Event: ${event.subject}\nTime: ${formatRange(event.start_at, event.end_at)}\nLocation: ${event.location || "N/A"}\n${event.is_online ? "Online meeting" : ""}\nAttendees: ${event.attendees || "N/A"}\n---`
      )
      .join("\n\n");
    const text = `# Calendar for ${formatDayLong(selectedDate)}\n\n${body}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
      toast.success("Copied — paste it into your AI client");
    } catch {
      toast.error("Couldn't copy to your clipboard.");
    }
  };

  const refresh = async () => {
    setRefreshing(true);
    await load(true);
    setRefreshing(false);
    toast.success("Calendar refreshed");
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-5xl px-4 py-5 md:px-6">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight">Calendar</h1>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              {dayEvents.length} event{dayEvents.length === 1 ? "" : "s"} on{" "}
              {formatDayLong(selectedDate)}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={refresh} disabled={refreshing} className="gap-1.5">
              <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
              Refresh
            </Button>
            <Button size="sm" onClick={copyForAi} disabled={dayEvents.length === 0} className="gap-1.5">
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy day for AI"}
            </Button>
          </div>
        </div>

        {(accounts.length > 1 || hasShared) && (
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {accounts.length > 1 && (
              <Select value={accountFilter} onValueChange={setAccountFilter}>
                <SelectTrigger className="h-9 w-full text-[13px] sm:w-56">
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
            )}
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
        )}

        {status === "loading" ? (
          <div className="space-y-3">
            <Skeleton className="h-24 w-full rounded-md" />
            <Skeleton className="h-40 w-full rounded-md" />
          </div>
        ) : status === "error" ? (
          <Card className="p-8 text-center">
            <AlertCircle className="mx-auto mb-3 h-7 w-7 text-destructive" />
            <p className="font-medium">We couldn't load your calendar</p>
            <p className="mt-1 text-[13px] text-muted-foreground">Try again in a moment.</p>
            <Button variant="outline" size="sm" className="mt-4" onClick={() => void load(true)}>
              Retry
            </Button>
          </Card>
        ) : accounts.length === 0 ? (
          <Card className="p-10 text-center">
            <CalendarIcon className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
            <p className="font-medium">No accounts connected</p>
            <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted-foreground">
              Connect a Microsoft account and your meetings will appear here.
            </p>
            <Button asChild size="sm" className="mt-4">
              <Link to="/accounts">Connect an account</Link>
            </Button>
          </Card>
        ) : (
          <>
            {/* Week strip */}
            <Card className="mb-3 overflow-hidden">
              <div className="flex items-center justify-between border-b border-border px-2 py-1.5">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => setSelectedDate((date) => addDays(date, -7))}
                  aria-label="Previous week"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <p className="text-[12px] font-medium">
                  {formatDayLong(weekStart)} – {formatDayLong(addDays(weekStart, 6))}
                </p>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => setSelectedDate((date) => addDays(date, 7))}
                  aria-label="Next week"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
              <div className="grid grid-cols-7">
                {weekDays.map((day) => {
                  const dayCount = eventsForDay(day).length;
                  const isSelected = day.toDateString() === selectedDate.toDateString();
                  const isToday = day.toDateString() === new Date().toDateString();
                  return (
                    <button
                      key={day.toISOString()}
                      onClick={() => setSelectedDate(day)}
                      className={cn(
                        "flex flex-col items-center gap-1 border-r border-border py-2.5 text-[11px] transition-colors last:border-r-0",
                        isSelected ? "bg-accent text-accent-foreground" : "hover:bg-muted/60"
                      )}
                    >
                      <span className="uppercase tracking-wide text-muted-foreground">
                        {day.toLocaleDateString(undefined, { weekday: "short" })}
                      </span>
                      <span
                        className={cn(
                          "grid h-6 w-6 place-items-center rounded-full tabular-nums",
                          isToday && !isSelected && "bg-primary/10 font-semibold text-primary",
                          isSelected && "bg-primary font-semibold text-primary-foreground"
                        )}
                      >
                        {day.getDate()}
                      </span>
                      <span className="flex h-1.5 items-center gap-0.5">
                        {Array.from({ length: Math.min(dayCount, 3) }).map((_, dot) => (
                          <span key={dot} className="h-1 w-1 rounded-full bg-primary/70" />
                        ))}
                      </span>
                    </button>
                  );
                })}
              </div>
            </Card>

            {/* Day agenda */}
            {dayEvents.length === 0 ? (
              <Card className="p-10 text-center">
                <CalendarIcon className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
                <p className="font-medium">Nothing scheduled</p>
                <p className="mx-auto mt-1 max-w-xs text-[13px] text-muted-foreground">
                  {formatDayLong(selectedDate)} is clear.
                </p>
              </Card>
            ) : (
              <div className="stagger-children space-y-2">
                {dayEvents.map((event, index) => (
                  <Card
                    key={event.id}
                    className={cn("border-l-[3px] p-3.5", EVENT_TONES[index % EVENT_TONES.length])}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-[14px] font-semibold leading-snug">{event.subject}</h3>
                        <p className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted-foreground">
                          <Clock className="h-3 w-3" />
                          {formatRange(event.start_at, event.end_at)}
                        </p>
                      </div>
                      {event.is_shared && (
                        <Badge
                          variant="outline"
                          className="h-5 gap-1 rounded-sm px-1.5 text-[10px] font-normal"
                          title={`Shared calendar: ${event.mailbox}`}
                        >
                          <Users className="h-3 w-3" />
                          {event.mailbox || "Shared"}
                        </Badge>
                      )}
                      {event.is_online && (
                        <Badge variant="secondary" className="h-5 gap-1 rounded-sm px-1.5 text-[10px] font-normal">
                          <Video className="h-3 w-3" />
                          Online
                        </Badge>
                      )}
                    </div>

                    <div className="mt-2.5 space-y-1.5 text-[12px] text-muted-foreground">
                      {event.location && (
                        <p className="flex items-center gap-1.5">
                          <MapPin className="h-3 w-3 shrink-0" />
                          <span className="truncate">{event.location}</span>
                        </p>
                      )}
                      {event.attendees && (
                        <p className="flex items-start gap-1.5">
                          <Users className="mt-0.5 h-3 w-3 shrink-0" />
                          <span className="truncate">{event.attendees}</span>
                        </p>
                      )}
                      {event.organizer && (
                        <p className="flex items-center gap-1.5">
                          <Mail className="h-3 w-3 shrink-0" />
                          Organized by {event.organizer}
                        </p>
                      )}
                    </div>

                    {event.join_url && (
                      <Button asChild size="sm" variant="outline" className="mt-3 h-7 gap-1.5 text-[12px]">
                        <a href={event.join_url} target="_blank" rel="noopener noreferrer">
                          <Video className="h-3 w-3" />
                          Join meeting
                        </a>
                      </Button>
                    )}
                  </Card>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}