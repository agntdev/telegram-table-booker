import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import {
  inlineButton,
  inlineKeyboard,
  registerMainMenuItem,
} from "../toolkit/index.js";
import {
  availableSlots,
  cancelBooking,
  createBooking,
  getBooking,
  isActive,
  listBookingsForUser,
  maxPartyForSlot,
  rescheduleBooking,
} from "../lib/bookings.js";
import { getConfig } from "../lib/restaurant.js";
import {
  cancelRemindersForBooking,
  notifyOwnerCancelled,
  notifyOwnerNewBooking,
  notifyOwnerReschedule,
  processDueJobs,
  scheduleGuestReminder,
} from "../lib/notify.js";
import { formatDateLabel, upcomingDates } from "../lib/time.js";
import { bookingActionsKeyboard, show } from "../lib/ui.js";

registerMainMenuItem({ label: "Book table", data: "booking:start", order: 10 });
registerMainMenuItem({ label: "My bookings", data: "booking:mine", order: 20 });

const composer = new Composer<Ctx>();

// First-loaded handler: deliver due reminders / daily digest on every update.
composer.use(async (ctx, next) => {
  try {
    await processDueJobs(ctx.api);
  } catch {
    /* never block the user on notify failures */
  }
  return next();
});

function clearDraft(ctx: Ctx): void {
  ctx.session.flow = undefined;
  ctx.session.draftDate = undefined;
  ctx.session.draftTime = undefined;
  ctx.session.draftParty = undefined;
  ctx.session.draftRef = undefined;
}

async function dateKeyboard(excludeRef?: string) {
  const cfg = await getConfig();
  const dates = upcomingDates(cfg, 14);
  const items: { text: string; data: string }[] = [];
  for (const d of dates) {
    // Only list dates that still have at least one open slot for 1 guest
    const slots = await availableSlots(d, 1, excludeRef);
    if (slots.length === 0) continue;
    items.push({
      text: formatDateLabel(d, cfg),
      data: `bk:d:${d}`,
    });
  }
  const rows = [];
  for (let i = 0; i < items.length; i += 3) {
    rows.push(
      items.slice(i, i + 3).map((it) => inlineButton(it.text, it.data)),
    );
  }
  rows.push([inlineButton("Back to menu", "menu:main")]);
  return { keyboard: inlineKeyboard(rows), empty: items.length === 0 };
}

function timeKeyboard(times: string[]) {
  const rows = [];
  for (let i = 0; i < times.length; i += 4) {
    rows.push(
      times.slice(i, i + 4).map((t) => inlineButton(t, `bk:t:${t}`)),
    );
  }
  rows.push([inlineButton("Pick another date", "booking:start")]);
  rows.push([inlineButton("Back to menu", "menu:main")]);
  return inlineKeyboard(rows);
}

function partyKeyboard(max: number) {
  const n = Math.min(max, 8);
  const items = [];
  for (let i = 1; i <= n; i++) {
    items.push(inlineButton(String(i), `bk:p:${i}`));
  }
  const rows = [];
  for (let i = 0; i < items.length; i += 4) {
    rows.push(items.slice(i, i + 4));
  }
  rows.push([inlineButton("Back to menu", "menu:main")]);
  return inlineKeyboard(rows);
}

// —— Start booking / reschedule date pick ——
composer.callbackQuery("booking:start", async (ctx) => {
  await ctx.answerCallbackQuery();
  clearDraft(ctx);
  ctx.session.flow = "book";
  const { keyboard, empty } = await dateKeyboard();
  if (empty) {
    await show(
      ctx,
      "No open dates right now — check back later or ask the restaurant to update hours.",
      inlineKeyboard([[inlineButton("Back to menu", "menu:main")]]),
    );
    return;
  }
  await show(ctx, "Choose a date for your table:", keyboard);
});

composer.callbackQuery("booking:mine", async (ctx) => {
  await ctx.answerCallbackQuery();
  const userId = ctx.from?.id;
  if (!userId) return;
  const all = await listBookingsForUser(userId);
  const active = all.filter(isActive);
  if (active.length === 0) {
    await show(
      ctx,
      "No upcoming bookings — tap Book table to reserve one.",
      inlineKeyboard([
        [inlineButton("Book table", "booking:start")],
        [inlineButton("Back to menu", "menu:main")],
      ]),
    );
    return;
  }
  const cfg = await getConfig();
  const lines = active.map(
    (b) =>
      `· ${formatDateLabel(b.date, cfg)} at ${b.time} · party of ${b.partySize} · ${b.ref}`,
  );
  const rows = active.map((b) => [
    inlineButton(`Reschedule ${b.ref}`, `bk:rs:${b.ref}`),
    inlineButton(`Cancel ${b.ref}`, `bk:cx:${b.ref}`),
  ]);
  rows.push([inlineButton("Back to menu", "menu:main")]);
  await show(
    ctx,
    `Your bookings:\n${lines.join("\n")}`,
    inlineKeyboard(rows),
  );
});

// Date selected
composer.callbackQuery(/^bk:d:(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const date = ctx.match![1]!;
  ctx.session.draftDate = date;
  const exclude = ctx.session.flow === "reschedule" ? ctx.session.draftRef : undefined;
  const times = await availableSlots(date, 1, exclude);
  const cfg = await getConfig();
  if (times.length === 0) {
    await show(
      ctx,
      `No free tables on ${formatDateLabel(date, cfg)}. Pick another date.`,
      (await dateKeyboard(exclude)).keyboard,
    );
    return;
  }
  await show(
    ctx,
    `Times on ${formatDateLabel(date, cfg)}:`,
    timeKeyboard(times),
  );
});

// Time selected
composer.callbackQuery(/^bk:t:(\d{2}:\d{2})$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const time = ctx.match![1]!;
  const date = ctx.session.draftDate;
  if (!date) {
    await show(
      ctx,
      "Start by choosing a date.",
      (await dateKeyboard()).keyboard,
    );
    return;
  }
  ctx.session.draftTime = time;
  const exclude = ctx.session.flow === "reschedule" ? ctx.session.draftRef : undefined;

  if (ctx.session.flow === "reschedule" && ctx.session.draftRef) {
    // Keep existing party size for reschedule
    const existing = await getBooking(ctx.session.draftRef);
    const party = existing?.partySize ?? 2;
    const tableOk = await maxPartyForSlot(date, time, exclude);
    if (tableOk < party) {
      await show(
        ctx,
        "That time can't fit your party. Pick another slot.",
        timeKeyboard(await availableSlots(date, party, exclude)),
      );
      return;
    }
    const cfg = await getConfig();
    await show(
      ctx,
      `Reschedule to ${formatDateLabel(date, cfg)} at ${time} for party of ${party}?`,
      inlineKeyboard([
        [
          inlineButton("Confirm", "bk:confirm"),
          inlineButton("Cancel", "menu:main"),
        ],
      ]),
    );
    ctx.session.draftParty = party;
    return;
  }

  const max = await maxPartyForSlot(date, time, exclude);
  if (max < 1) {
    await show(
      ctx,
      "That slot just filled up. Pick another time.",
      timeKeyboard(await availableSlots(date, 1, exclude)),
    );
    return;
  }
  await show(ctx, "How many guests?", partyKeyboard(max));
});

// Party size
composer.callbackQuery(/^bk:p:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const party = Number(ctx.match![1]);
  const date = ctx.session.draftDate;
  const time = ctx.session.draftTime;
  if (!date || !time) {
    await show(ctx, "Let's start over — pick a date.", (await dateKeyboard()).keyboard);
    return;
  }
  ctx.session.draftParty = party;
  const cfg = await getConfig();
  await show(
    ctx,
    `Confirm: ${formatDateLabel(date, cfg)} at ${time}, party of ${party}.`,
    inlineKeyboard([
      [
        inlineButton("Confirm booking", "bk:confirm"),
        inlineButton("Cancel", "menu:main"),
      ],
    ]),
  );
});

// Confirm create or reschedule
composer.callbackQuery("bk:confirm", async (ctx) => {
  await ctx.answerCallbackQuery();
  const date = ctx.session.draftDate;
  const time = ctx.session.draftTime;
  const party = ctx.session.draftParty;
  const userId = ctx.from?.id;
  const chatId = ctx.chat?.id ?? ctx.from?.id;
  if (!date || !time || !party || !userId || !chatId) {
    await show(
      ctx,
      "Something was missing — start again from Book table.",
      inlineKeyboard([[inlineButton("Book table", "booking:start")]]),
    );
    return;
  }

  const cfg = await getConfig();

  if (ctx.session.flow === "reschedule" && ctx.session.draftRef) {
    const prev = await getBooking(ctx.session.draftRef);
    const result = await rescheduleBooking(ctx.session.draftRef, date, time, party);
    if (!result.ok) {
      await show(
        ctx,
        result.reason,
        inlineKeyboard([
          [inlineButton("Pick another date", "booking:start")],
          [inlineButton("Back to menu", "menu:main")],
        ]),
      );
      return;
    }
    await cancelRemindersForBooking(result.booking.ref);
    await scheduleGuestReminder(result.booking);
    if (prev) {
      await notifyOwnerReschedule(ctx.api, result.booking, prev.date, prev.time);
    }
    const b = result.booking;
    clearDraft(ctx);
    await show(
      ctx,
      `Updated. You're now booked for ${formatDateLabel(b.date, cfg)} at ${b.time}, party of ${b.partySize}.\nCode ${b.ref}.`,
      bookingActionsKeyboard(b.ref),
    );
    return;
  }

  const result = await createBooking({
    userId,
    chatId,
    partySize: party,
    date,
    time,
  });
  if (!result.ok) {
    await show(
      ctx,
      result.reason,
      inlineKeyboard([
        [inlineButton("Pick another date", "booking:start")],
        [inlineButton("Back to menu", "menu:main")],
      ]),
    );
    return;
  }
  const b = result.booking;
  await scheduleGuestReminder(b);
  await notifyOwnerNewBooking(ctx.api, b);
  // Flush immediately when the reminder is already due (e.g. seating in ≤2h).
  await processDueJobs(ctx.api);
  clearDraft(ctx);
  await show(
    ctx,
    `You're booked for ${formatDateLabel(b.date, cfg)} at ${b.time}, party of ${b.partySize}.\n` +
      `Code ${b.ref}.\n\n` +
      `We'll remind you 2 hours before. Use the buttons to reschedule or cancel.`,
    bookingActionsKeyboard(b.ref),
  );
});

// Reschedule entry
composer.callbackQuery(/^bk:rs:([A-Z0-9]{6})$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const ref = ctx.match![1]!;
  const booking = await getBooking(ref);
  if (!booking || !isActive(booking)) {
    await show(
      ctx,
      "That booking isn't active anymore.",
      inlineKeyboard([[inlineButton("Back to menu", "menu:main")]]),
    );
    return;
  }
  if (ctx.from?.id !== booking.userId) {
    await show(
      ctx,
      "Only the guest who booked can reschedule.",
      inlineKeyboard([[inlineButton("Back to menu", "menu:main")]]),
    );
    return;
  }
  clearDraft(ctx);
  ctx.session.flow = "reschedule";
  ctx.session.draftRef = ref;
  ctx.session.draftParty = booking.partySize;
  const { keyboard, empty } = await dateKeyboard(ref);
  if (empty) {
    await show(
      ctx,
      "No open dates to move to right now.",
      inlineKeyboard([[inlineButton("Back to menu", "menu:main")]]),
    );
    return;
  }
  await show(ctx, `Reschedule ${ref} — choose a new date:`, keyboard);
});

// Cancel confirm prompt
composer.callbackQuery(/^bk:cx:([A-Z0-9]{6})$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const ref = ctx.match![1]!;
  const booking = await getBooking(ref);
  if (!booking || !isActive(booking)) {
    await show(
      ctx,
      "That booking isn't active anymore.",
      inlineKeyboard([[inlineButton("Back to menu", "menu:main")]]),
    );
    return;
  }
  if (ctx.from?.id !== booking.userId) {
    await show(
      ctx,
      "Only the guest who booked can cancel.",
      inlineKeyboard([[inlineButton("Back to menu", "menu:main")]]),
    );
    return;
  }
  const cfg = await getConfig();
  await show(
    ctx,
    `Cancel ${ref} (${formatDateLabel(booking.date, cfg)} at ${booking.time})?`,
    inlineKeyboard([
      [
        inlineButton("Yes, cancel", `bk:cxok:${ref}`),
        inlineButton("Keep booking", "menu:main"),
      ],
    ]),
  );
});

composer.callbackQuery(/^bk:cxok:([A-Z0-9]{6})$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const ref = ctx.match![1]!;
  const booking = await getBooking(ref);
  if (!booking || ctx.from?.id !== booking.userId) {
    await show(
      ctx,
      "Couldn't cancel that booking.",
      inlineKeyboard([[inlineButton("Back to menu", "menu:main")]]),
    );
    return;
  }
  const result = await cancelBooking(ref);
  if (!result.ok) {
    await show(
      ctx,
      result.reason,
      inlineKeyboard([[inlineButton("Back to menu", "menu:main")]]),
    );
    return;
  }
  await cancelRemindersForBooking(ref);
  await notifyOwnerCancelled(ctx.api, result.booking);
  await show(
    ctx,
    `Cancelled ${ref}. Hope to see you another time.`,
    inlineKeyboard([
      [inlineButton("Book table", "booking:start")],
      [inlineButton("Back to menu", "menu:main")],
    ]),
  );
});

// Free-form text during a booking flow — guide back to buttons (no free-typed dates).
composer.on("message:text", async (ctx, next) => {
  if (ctx.session.flow !== "book" && ctx.session.flow !== "reschedule") {
    return next();
  }
  await ctx.reply(
    "Use the buttons to pick a date and time — typed dates aren't accepted here.",
    {
      reply_markup: inlineKeyboard([
        [inlineButton("Book table", "booking:start")],
        [inlineButton("Back to menu", "menu:main")],
      ]),
    },
  );
});

export default composer;
