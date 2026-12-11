import { format, isToday, isYesterday } from "date-fns";

/**
 * Parse a stored timestamp as UTC.
 *
 * Entity timestamps arrive as ISO 8601 with a `Z`. A bare `"2026-05-13 00:18:31"`
 * would be read as LOCAL time by `new Date()`, shifting the instant by the
 * viewer's offset and making "today" counts land a day off.
 */
export function parseUTC(value?: string | null): Date | null {
  if (!value) return null;
  const normalised = value.includes("T") ? value : value.replace(" ", "T") + "Z";
  const withZone = /[Zz]|[+-]\d{2}:?\d{2}$/.test(normalised) ? normalised : normalised + "Z";
  const date = new Date(withZone);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Short inbox-style stamp: "3:42 PM" today, "Yesterday", else "Oct 14". */
export function formatEmailDate(value?: string | null): string {
  const date = parseUTC(value);
  if (!date) return "";
  if (isToday(date)) return format(date, "h:mm a");
  if (isYesterday(date)) return "Yesterday";
  return format(date, "MMM d");
}

export function formatTime(value?: string | null): string {
  const date = parseUTC(value);
  return date ? format(date, "h:mm a") : "";
}

export function formatDayLong(value?: string | Date | null): string {
  const date = value instanceof Date ? value : parseUTC(value);
  return date ? format(date, "EEEE, MMMM d, yyyy") : "";
}

export function formatDayShort(value?: string | Date | null): string {
  const date = value instanceof Date ? value : parseUTC(value);
  return date ? format(date, "MMM d") : "";
}

export function formatRange(start?: string | null, end?: string | null): string {
  const a = formatTime(start);
  const b = formatTime(end);
  if (!a && !b) return "All day";
  if (!b) return a;
  return `${a} – ${b}`;
}

export function initialsFrom(name?: string | null): string {
  if (!name) return "?";
  return name
    .trim()
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

/** Stable per-sender avatar hue so a person keeps one colour across the app. */
export function hueFor(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = seed.charCodeAt(i) + ((hash << 5) - hash);
  }
  return Math.abs(hash % 360);
}

export function isoIn(days: number, hour: number, minute = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  date.setHours(hour, minute, 0, 0);
  return date.toISOString();
}