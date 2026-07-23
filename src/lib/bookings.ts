import { now } from "./clock.js";
import { kv } from "./kv.js";
import type { Booking, BookingStatus, RestaurantConfig, Table } from "./models.js";
import {
  getConfig,
  getTable,
  listTables,
  nextRefCode,
} from "./restaurant.js";
import {
  intervalsOverlap,
  localToUtcMs,
  meetsAdvanceNotice,
  slotTimes,
} from "./time.js";

const KEY_BOOKING = (ref: string) => `booking:${ref}`;
const KEY_BY_DATE = (date: string) => `bookings:byDate:${date}`;
const KEY_BY_USER = (userId: number) => `bookings:byUser:${userId}`;
const KEY_ALL_REFS = "bookings:refs";

async function addToIndex(key: string, ref: string): Promise<void> {
  const list = (await kv().get<string[]>(key)) ?? [];
  if (!list.includes(ref)) {
    list.push(ref);
    await kv().set(key, list);
  }
}

async function removeFromIndex(key: string, ref: string): Promise<void> {
  const list = ((await kv().get<string[]>(key)) ?? []).filter((r) => r !== ref);
  await kv().set(key, list);
}

export async function getBooking(ref: string): Promise<Booking | undefined> {
  return kv().get<Booking>(KEY_BOOKING(ref.toUpperCase()));
}

export async function saveBooking(b: Booking): Promise<void> {
  await kv().set(KEY_BOOKING(b.ref), b);
  await addToIndex(KEY_BY_DATE(b.date), b.ref);
  await addToIndex(KEY_BY_USER(b.userId), b.ref);
  await addToIndex(KEY_ALL_REFS, b.ref);
}

export async function listBookingsForDate(date: string): Promise<Booking[]> {
  const refs = (await kv().get<string[]>(KEY_BY_DATE(date))) ?? [];
  const out: Booking[] = [];
  for (const ref of refs) {
    const b = await getBooking(ref);
    if (b) out.push(b);
  }
  return out;
}

export async function listBookingsForUser(userId: number): Promise<Booking[]> {
  const refs = (await kv().get<string[]>(KEY_BY_USER(userId))) ?? [];
  const out: Booking[] = [];
  for (const ref of refs) {
    const b = await getBooking(ref);
    if (b) out.push(b);
  }
  return out.sort((a, b) => {
    const c = a.date.localeCompare(b.date);
    return c !== 0 ? c : a.time.localeCompare(b.time);
  });
}

function activeStatuses(): BookingStatus[] {
  return ["confirmed"];
}

export function isActive(b: Booking): boolean {
  return activeStatuses().includes(b.status);
}

/** Bookings that block a table for a seating window. */
async function blockingOnDate(date: string): Promise<Booking[]> {
  const all = await listBookingsForDate(date);
  return all.filter(isActive);
}

export async function findTableForSlot(
  date: string,
  time: string,
  partySize: number,
  cfg?: RestaurantConfig,
  excludeRef?: string,
): Promise<Table | undefined> {
  const config = cfg ?? (await getConfig());
  const tables = (await listTables())
    .filter((t) => t.seats >= partySize)
    .sort((a, b) => a.seats - b.seats);
  if (tables.length === 0) return undefined;

  const start = localToUtcMs(date, time, config.timezone);
  if (Number.isNaN(start)) return undefined;
  const durationMs = config.sittingMinutes * 60 * 1000;
  const blockers = (await blockingOnDate(date)).filter(
    (b) => b.ref !== excludeRef,
  );

  for (const table of tables) {
    const conflict = blockers.some((b) => {
      if (b.tableId !== table.id) return false;
      const other = localToUtcMs(b.date, b.time, config.timezone);
      return intervalsOverlap(start, other, durationMs);
    });
    if (!conflict) return table;
  }
  return undefined;
}

export async function availableSlots(
  date: string,
  partySize?: number,
  excludeRef?: string,
): Promise<string[]> {
  const cfg = await getConfig();
  const times = slotTimes(cfg);
  const out: string[] = [];
  for (const time of times) {
    if (!meetsAdvanceNotice(date, time, cfg)) continue;
    const table = await findTableForSlot(
      date,
      time,
      partySize ?? 1,
      cfg,
      excludeRef,
    );
    if (table) out.push(time);
  }
  return out;
}

export async function maxPartyForSlot(
  date: string,
  time: string,
  excludeRef?: string,
): Promise<number> {
  const cfg = await getConfig();
  const tables = await listTables();
  const maxSeats = Math.max(0, ...tables.map((t) => t.seats));
  const cap = Math.min(cfg.maxPartySize, maxSeats);
  for (let n = cap; n >= 1; n--) {
    const t = await findTableForSlot(date, time, n, cfg, excludeRef);
    if (t) return n;
  }
  return 0;
}

export interface CreateBookingInput {
  userId: number;
  chatId: number;
  partySize: number;
  date: string;
  time: string;
  guestName?: string;
  phone?: string;
}

export async function createBooking(
  input: CreateBookingInput,
): Promise<{ ok: true; booking: Booking } | { ok: false; reason: string }> {
  const cfg = await getConfig();
  if (!meetsAdvanceNotice(input.date, input.time, cfg)) {
    return {
      ok: false,
      reason: `Bookings need at least ${cfg.advanceNoticeHours}h notice. Pick a later time.`,
    };
  }
  if (input.partySize < 1 || input.partySize > cfg.maxPartySize) {
    return { ok: false, reason: `Party size must be 1–${cfg.maxPartySize}.` };
  }
  const table = await findTableForSlot(
    input.date,
    input.time,
    input.partySize,
    cfg,
  );
  if (!table) {
    return {
      ok: false,
      reason: "No tables free for that time — try another slot.",
    };
  }
  const ref = await nextRefCode();
  const ts = now();
  const booking: Booking = {
    ref,
    userId: input.userId,
    chatId: input.chatId,
    guestName: input.guestName,
    phone: input.phone,
    partySize: input.partySize,
    date: input.date,
    time: input.time,
    tableId: table.id,
    status: "confirmed",
    createdAt: ts,
    updatedAt: ts,
  };
  await saveBooking(booking);
  return { ok: true, booking };
}

export async function rescheduleBooking(
  ref: string,
  date: string,
  time: string,
  partySize?: number,
): Promise<{ ok: true; booking: Booking } | { ok: false; reason: string }> {
  const existing = await getBooking(ref);
  if (!existing || !isActive(existing)) {
    return { ok: false, reason: "That booking isn't active anymore." };
  }
  const cfg = await getConfig();
  if (!meetsAdvanceNotice(date, time, cfg)) {
    return {
      ok: false,
      reason: `Reschedules need at least ${cfg.advanceNoticeHours}h notice. Pick a later time.`,
    };
  }
  const size = partySize ?? existing.partySize;
  const table = await findTableForSlot(date, time, size, cfg, existing.ref);
  if (!table) {
    return {
      ok: false,
      reason: "No tables free for that time — try another slot.",
    };
  }
  // Move date index if needed
  if (existing.date !== date) {
    await removeFromIndex(KEY_BY_DATE(existing.date), existing.ref);
    await addToIndex(KEY_BY_DATE(date), existing.ref);
  }
  const updated: Booking = {
    ...existing,
    date,
    time,
    partySize: size,
    tableId: table.id,
    updatedAt: now(),
  };
  await kv().set(KEY_BOOKING(updated.ref), updated);
  return { ok: true, booking: updated };
}

export async function cancelBooking(
  ref: string,
): Promise<{ ok: true; booking: Booking } | { ok: false; reason: string }> {
  const existing = await getBooking(ref);
  if (!existing || !isActive(existing)) {
    return { ok: false, reason: "That booking isn't active anymore." };
  }
  const updated: Booking = {
    ...existing,
    status: "cancelled",
    updatedAt: now(),
  };
  await kv().set(KEY_BOOKING(updated.ref), updated);
  return { ok: true, booking: updated };
}

export async function flagNoShow(
  ref: string,
): Promise<{ ok: true; booking: Booking } | { ok: false; reason: string }> {
  const existing = await getBooking(ref);
  if (!existing || existing.status !== "confirmed") {
    return { ok: false, reason: "Only confirmed bookings can be marked no-show." };
  }
  const updated: Booking = {
    ...existing,
    status: "no_show",
    updatedAt: now(),
  };
  await kv().set(KEY_BOOKING(updated.ref), updated);
  return { ok: true, booking: updated };
}

export async function todayCapacitySummary(date: string): Promise<{
  date: string;
  confirmed: number;
  noShow: number;
  cancelled: number;
  seatsReserved: number;
  totalSeats: number;
  bookings: Booking[];
}> {
  const all = await listBookingsForDate(date);
  const tables = await listTables();
  const total = tables.reduce((s, t) => s + t.seats, 0);
  const confirmed = all.filter((b) => b.status === "confirmed");
  const seatsReserved = confirmed.reduce((s, b) => {
    // count table seats reserved, not party size
    return s + (tables.find((t) => t.id === b.tableId)?.seats ?? b.partySize);
  }, 0);
  return {
    date,
    confirmed: confirmed.length,
    noShow: all.filter((b) => b.status === "no_show").length,
    cancelled: all.filter((b) => b.status === "cancelled").length,
    seatsReserved,
    totalSeats: total,
    bookings: all,
  };
}

export async function tableLabel(tableId: string): Promise<string> {
  const t = await getTable(tableId);
  return t ? `${t.id} (${t.seats} seats)` : tableId;
}
