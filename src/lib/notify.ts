import type { Api } from "grammy";
import { now } from "./clock.js";
import { kv } from "./kv.js";
import type { Booking, ReminderJob } from "./models.js";
import { getConfig, getOwner } from "./restaurant.js";
import { dateInTz, formatDateLabel, localToUtcMs } from "./time.js";
import { todayCapacitySummary } from "./bookings.js";

const KEY_REMINDERS = "reminders:index";
const KEY_REMINDER = (id: string) => `reminder:${id}`;
const KEY_DIGEST = (date: string) => `digest:sent:${date}`;

/** Send a DM; tolerate 403 (blocked / never started) without throwing. */
export async function safeSend(
  api: Api,
  chatId: number,
  text: string,
  extra?: Parameters<Api["sendMessage"]>[2],
): Promise<boolean> {
  try {
    await api.sendMessage(chatId, text, extra);
    return true;
  } catch {
    return false;
  }
}

async function listReminderIds(): Promise<string[]> {
  return (await kv().get<string[]>(KEY_REMINDERS)) ?? [];
}

async function saveReminder(job: ReminderJob): Promise<void> {
  await kv().set(KEY_REMINDER(job.id), job);
  const ids = await listReminderIds();
  if (!ids.includes(job.id)) {
    ids.push(job.id);
    await kv().set(KEY_REMINDERS, ids);
  }
}

async function getReminder(id: string): Promise<ReminderJob | undefined> {
  return kv().get<ReminderJob>(KEY_REMINDER(id));
}

export async function cancelRemindersForBooking(ref: string): Promise<void> {
  const ids = await listReminderIds();
  for (const id of ids) {
    const job = await getReminder(id);
    if (job && job.bookingRef === ref && !job.sent) {
      await kv().set(KEY_REMINDER(id), { ...job, sent: true });
    }
  }
}

export async function scheduleGuestReminder(booking: Booking): Promise<void> {
  const cfg = await getConfig();
  const start = localToUtcMs(booking.date, booking.time, cfg.timezone);
  if (Number.isNaN(start)) return;
  const at = start - cfg.reminderHours * 60 * 60 * 1000;
  const label = formatDateLabel(booking.date, cfg);
  const text =
    `Reminder: your table is in ${cfg.reminderHours} hours — ${label} at ${booking.time}, party of ${booking.partySize}. Code ${booking.ref}.`;
  const job: ReminderJob = {
    id: `gr:${booking.ref}`,
    at,
    kind: "guest_reminder",
    bookingRef: booking.ref,
    chatId: booking.chatId,
    text,
    sent: false,
  };
  // Replace any previous reminder for this booking
  await saveReminder(job);
}

export async function notifyOwnerNewBooking(api: Api, booking: Booking): Promise<void> {
  const owner = await getOwner();
  if (!owner) return;
  const cfg = await getConfig();
  const label = formatDateLabel(booking.date, cfg);
  const guest = booking.guestName ? ` · ${booking.guestName}` : "";
  const phone = booking.phone ? ` · ${booking.phone}` : "";
  await safeSend(
    api,
    owner.ownerChatId,
    `New booking ${booking.ref}: ${label} at ${booking.time}, party of ${booking.partySize}${guest}${phone}.`,
  );
}

export async function notifyOwnerCancelled(api: Api, booking: Booking): Promise<void> {
  const owner = await getOwner();
  if (!owner) return;
  const cfg = await getConfig();
  const label = formatDateLabel(booking.date, cfg);
  await safeSend(
    api,
    owner.ownerChatId,
    `Cancelled ${booking.ref}: ${label} at ${booking.time}, party of ${booking.partySize}.`,
  );
}

export async function notifyOwnerReschedule(
  api: Api,
  booking: Booking,
  prevDate: string,
  prevTime: string,
): Promise<void> {
  const owner = await getOwner();
  if (!owner) return;
  const cfg = await getConfig();
  const label = formatDateLabel(booking.date, cfg);
  const prevLabel = formatDateLabel(prevDate, cfg);
  await safeSend(
    api,
    owner.ownerChatId,
    `Rescheduled ${booking.ref}: ${prevLabel} ${prevTime} → ${label} ${booking.time}, party of ${booking.partySize}.`,
  );
}

/**
 * Deliver due reminders and the owner's daily capacity digest.
 * Safe to call on every update; idempotent via sent flags.
 */
export async function processDueJobs(api: Api): Promise<void> {
  const ts = now();
  const ids = await listReminderIds();
  for (const id of ids) {
    const job = await getReminder(id);
    if (!job || job.sent || job.at > ts) continue;
    await safeSend(api, job.chatId, job.text);
    await kv().set(KEY_REMINDER(id), { ...job, sent: true });
  }

  // Daily capacity digest once per restaurant-local day (morning of that day).
  const cfg = await getConfig();
  const owner = await getOwner();
  if (!owner) return;
  const today = dateInTz(ts, cfg.timezone);
  const already = await kv().get<boolean>(KEY_DIGEST(today));
  if (already) return;
  // Send digest only at/after 09:00 local so we don't spam at midnight.
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: cfg.timezone,
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(new Date(ts));
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  if (hour < 9) return;

  const cap = await todayCapacitySummary(today);
  const text =
    `Daily capacity · ${formatDateLabel(today, cfg)}\n` +
    `${cap.confirmed} confirmed · ${cap.seatsReserved}/${cap.totalSeats} seats held\n` +
    `${cap.noShow} no-show · ${cap.cancelled} cancelled`;
  await safeSend(api, owner.ownerChatId, text);
  await kv().set(KEY_DIGEST(today), true);
}
