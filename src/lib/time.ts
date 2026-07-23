import { now } from "./clock.js";
import type { RestaurantConfig } from "./models.js";

/** Format epoch ms as YYYY-MM-DD in the given IANA timezone. */
export function dateInTz(ms: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(ms));
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

/** Local hour (0–23) and minute in timezone. */
export function timePartsInTz(
  ms: number,
  timeZone: string,
): { hour: number; minute: number; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(new Date(ms));
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  const wd = parts.find((p) => p.type === "weekday")?.value ?? "Mon";
  const map: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return { hour, minute, weekday: map[wd] ?? 0 };
}

/**
 * Convert a local restaurant date+time to epoch ms.
 * Uses a binary search against Intl so DST is handled without Node tz data hacks.
 */
export function localToUtcMs(
  date: string,
  time: string,
  timeZone: string,
): number {
  const [y, mo, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  if (!y || !mo || !d || hh === undefined || mm === undefined) {
    return NaN;
  }
  // Guess: treat as UTC then correct.
  let guess = Date.UTC(y, mo - 1, d, hh, mm, 0);
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(guess));
    const gy = Number(parts.find((p) => p.type === "year")?.value);
    const gmo = Number(parts.find((p) => p.type === "month")?.value);
    const gd = Number(parts.find((p) => p.type === "day")?.value);
    const gh = Number(parts.find((p) => p.type === "hour")?.value);
    const gmin = Number(parts.find((p) => p.type === "minute")?.value);
    const asUtc = Date.UTC(gy, gmo - 1, gd, gh, gmin, 0);
    const want = Date.UTC(y, mo - 1, d, hh, mm, 0);
    const delta = want - asUtc;
    if (delta === 0) break;
    guess += delta;
  }
  return guess;
}

/** Human date label relative to "today" in restaurant TZ. */
export function formatDateLabel(
  date: string,
  cfg: RestaurantConfig,
  atMs = now(),
): string {
  const today = dateInTz(atMs, cfg.timezone);
  const tomorrow = dateInTz(atMs + 24 * 60 * 60 * 1000, cfg.timezone);
  if (date === today) return "Today";
  if (date === tomorrow) return "Tomorrow";
  const ms = localToUtcMs(date, "12:00", cfg.timezone);
  if (Number.isNaN(ms)) return date;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: cfg.timezone,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(ms));
}

/** HH:MM from hour/minute numbers. */
export function fmtHm(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** List candidate booking dates (YYYY-MM-DD) for the next `days` days. */
export function upcomingDates(cfg: RestaurantConfig, days = 14, atMs = now()): string[] {
  const out: string[] = [];
  for (let i = 0; i < days; i++) {
    const ms = atMs + i * 24 * 60 * 60 * 1000;
    const date = dateInTz(ms, cfg.timezone);
    // weekday for that local date at noon
    const noon = localToUtcMs(date, "12:00", cfg.timezone);
    const { weekday } = timePartsInTz(noon, cfg.timezone);
    if (cfg.operatingDays.includes(weekday)) out.push(date);
  }
  return out;
}

/** Generate slot start times HH:MM for a config. */
export function slotTimes(cfg: RestaurantConfig): string[] {
  const out: string[] = [];
  const startMin = cfg.openHour * 60;
  const endMin = cfg.closeHour * 60;
  // Last seating must finish by close, or at least start before close.
  const lastStart = endMin - cfg.slotMinutes;
  for (let m = startMin; m <= lastStart; m += cfg.slotMinutes) {
    if (m + cfg.sittingMinutes > endMin && m + cfg.slotMinutes > endMin) {
      // still allow seatings that start before close
    }
    if (m >= endMin) break;
    out.push(fmtHm(Math.floor(m / 60), m % 60));
  }
  return out;
}

/** Whether a seating at date+time is far enough in the future. */
export function meetsAdvanceNotice(
  date: string,
  time: string,
  cfg: RestaurantConfig,
  atMs = now(),
): boolean {
  const start = localToUtcMs(date, time, cfg.timezone);
  if (Number.isNaN(start)) return false;
  const need = atMs + cfg.advanceNoticeHours * 60 * 60 * 1000;
  return start >= need;
}

/** Overlap of two half-open intervals [a, a+dur) [b, b+dur). */
export function intervalsOverlap(
  aStart: number,
  bStart: number,
  durationMs: number,
): boolean {
  const aEnd = aStart + durationMs;
  const bEnd = bStart + durationMs;
  return aStart < bEnd && bStart < aEnd;
}
