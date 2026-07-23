import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import {
  inlineButton,
  inlineKeyboard,
  registerMainMenuItem,
} from "../toolkit/index.js";
import {
  flagNoShow,
  listBookingsForDate,
  todayCapacitySummary,
} from "../lib/bookings.js";
import {
  getConfig,
  getOwner,
  isOwner,
  listTables,
  nextTableId,
  removeTable,
  resolveOwnerId,
  saveConfig,
  saveTable,
  setOwner,
  totalSeats,
} from "../lib/restaurant.js";
import { now } from "../lib/clock.js";
import { dateInTz, formatDateLabel } from "../lib/time.js";
import { show } from "../lib/ui.js";
import type { RestaurantConfig } from "../lib/models.js";

registerMainMenuItem({
  label: "Owner dashboard",
  data: "owner:dashboard",
  order: 30,
});

const composer = new Composer<Ctx>();

function ownerNav() {
  return inlineKeyboard([
    [inlineButton("Today's bookings", "owner:bookings")],
    [inlineButton("Opening hours", "owner:hours")],
    [inlineButton("Tables", "owner:tables")],
    [inlineButton("Flag no-show", "owner:noshow")],
    [inlineButton("Back to menu", "menu:main")],
  ]);
}

async function dashboardText(): Promise<string> {
  const cfg = await getConfig();
  const today = dateInTz(now(), cfg.timezone);
  const cap = await todayCapacitySummary(today);
  const tables = await listTables();
  const seats = await totalSeats();
  return (
    `Owner dashboard · ${formatDateLabel(today, cfg)}\n\n` +
    `${cap.confirmed} confirmed today · ${cap.seatsReserved}/${cap.totalSeats || seats} seats held\n` +
    `${cap.noShow} no-show · ${cap.cancelled} cancelled\n` +
    `Open ${String(cfg.openHour).padStart(2, "0")}:00–${String(cfg.closeHour).padStart(2, "0")}:00 · ${tables.length} tables\n` +
    `Timezone ${cfg.timezone}`
  );
}

async function requireOwner(ctx: Ctx): Promise<boolean> {
  const userId = ctx.from?.id;
  if (!userId) return false;
  if (await isOwner(userId)) return true;

  const existing = await resolveOwnerId();
  if (existing !== undefined) {
    await show(
      ctx,
      "This dashboard is for the restaurant owner only.",
      inlineKeyboard([[inlineButton("Back to menu", "menu:main")]]),
    );
    return false;
  }

  // First claimant becomes owner (or env OWNER_TELEGRAM_ID already resolved above).
  await setOwner({
    ownerId: userId,
    ownerChatId: ctx.chat?.id ?? userId,
    claimedAt: now(),
  });
  return true;
}

composer.callbackQuery("owner:dashboard", async (ctx) => {
  await ctx.answerCallbackQuery();
  const userId = ctx.from?.id;
  if (!userId) return;

  const existing = await resolveOwnerId();
  if (existing === undefined) {
    // Offer claim
    await show(
      ctx,
      "No owner is set yet. Claim this restaurant to configure tables, hours, and bookings.",
      inlineKeyboard([
        [inlineButton("Claim ownership", "owner:claim")],
        [inlineButton("Back to menu", "menu:main")],
      ]),
    );
    return;
  }

  if (!(await isOwner(userId))) {
    await show(
      ctx,
      "This dashboard is for the restaurant owner only.",
      inlineKeyboard([[inlineButton("Back to menu", "menu:main")]]),
    );
    return;
  }

  // Keep owner chat id fresh for notifications
  const meta = await getOwner();
  if (meta && meta.ownerChatId !== (ctx.chat?.id ?? userId)) {
    await setOwner({
      ...meta,
      ownerChatId: ctx.chat?.id ?? userId,
    });
  }

  await show(ctx, await dashboardText(), ownerNav());
});

composer.callbackQuery("owner:claim", async (ctx) => {
  await ctx.answerCallbackQuery();
  const userId = ctx.from?.id;
  if (!userId) return;
  const existing = await resolveOwnerId();
  if (existing !== undefined && existing !== userId) {
    await show(
      ctx,
      "Someone else already owns this restaurant.",
      inlineKeyboard([[inlineButton("Back to menu", "menu:main")]]),
    );
    return;
  }
  await setOwner({
    ownerId: userId,
    ownerChatId: ctx.chat?.id ?? userId,
    claimedAt: now(),
  });
  await show(ctx, await dashboardText(), ownerNav());
});

composer.callbackQuery("owner:bookings", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireOwner(ctx))) return;
  const cfg = await getConfig();
  const today = dateInTz(now(), cfg.timezone);
  const list = await listBookingsForDate(today);
  if (list.length === 0) {
    await show(
      ctx,
      `No bookings for ${formatDateLabel(today, cfg)} yet.`,
      inlineKeyboard([
        [inlineButton("Owner dashboard", "owner:dashboard")],
        [inlineButton("Back to menu", "menu:main")],
      ]),
    );
    return;
  }
  const lines = list.map((b) => {
    const guest = b.guestName ? ` · ${b.guestName}` : "";
    const phone = b.phone ? ` · ${b.phone}` : "";
    return `· ${b.time} · ${b.ref} · party ${b.partySize} · ${b.status}${guest}${phone}`;
  });
  await show(
    ctx,
    `Today's bookings · ${formatDateLabel(today, cfg)}\n${lines.join("\n")}`,
    inlineKeyboard([
      [inlineButton("Owner dashboard", "owner:dashboard")],
      [inlineButton("Back to menu", "menu:main")],
    ]),
  );
});

composer.callbackQuery("owner:hours", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireOwner(ctx))) return;
  const cfg = await getConfig();
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    .filter((_, i) => cfg.operatingDays.includes(i))
    .join(", ");
  await show(
    ctx,
    `Opening hours\n` +
      `${String(cfg.openHour).padStart(2, "0")}:00–${String(cfg.closeHour).padStart(2, "0")}:00\n` +
      `Days: ${days || "none"}\n` +
      `Sitting ${cfg.sittingMinutes} min · slots every ${cfg.slotMinutes} min\n` +
      `Advance notice ${cfg.advanceNoticeHours}h · timezone ${cfg.timezone}`,
    inlineKeyboard([
      [inlineButton("Set open hour", "owner:set_open")],
      [inlineButton("Set close hour", "owner:set_close")],
      [inlineButton("Set timezone", "owner:set_tz")],
      [inlineButton("Owner dashboard", "owner:dashboard")],
    ]),
  );
});

composer.callbackQuery("owner:set_open", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireOwner(ctx))) return;
  ctx.session.flow = "owner_open";
  await show(
    ctx,
    "Send the opening hour as a number 0–23 (for example 12).",
    inlineKeyboard([[inlineButton("Cancel", "owner:hours")]]),
  );
});

composer.callbackQuery("owner:set_close", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireOwner(ctx))) return;
  ctx.session.flow = "owner_close";
  await show(
    ctx,
    "Send the closing hour as a number 1–24 (for example 22).",
    inlineKeyboard([[inlineButton("Cancel", "owner:hours")]]),
  );
});

composer.callbackQuery("owner:set_tz", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireOwner(ctx))) return;
  ctx.session.flow = "owner_tz";
  await show(
    ctx,
    "Send an IANA timezone (for example Europe/London or UTC).",
    inlineKeyboard([[inlineButton("Cancel", "owner:hours")]]),
  );
});

composer.callbackQuery("owner:tables", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireOwner(ctx))) return;
  const tables = await listTables();
  if (tables.length === 0) {
    await show(
      ctx,
      "No tables yet — add one to start taking bookings.",
      inlineKeyboard([
        [inlineButton("Add table", "owner:table_add")],
        [inlineButton("Owner dashboard", "owner:dashboard")],
      ]),
    );
    return;
  }
  const lines = tables.map((t) => `· ${t.id} · ${t.seats} seats`);
  const rows = tables.map((t) => [
    inlineButton(`Edit ${t.id}`, `owner:tedit:${t.id}`),
    inlineButton(`Remove ${t.id}`, `owner:tdel:${t.id}`),
  ]);
  rows.push([inlineButton("Add table", "owner:table_add")]);
  rows.push([inlineButton("Owner dashboard", "owner:dashboard")]);
  await show(
    ctx,
    `Tables (${tables.length})\n${lines.join("\n")}`,
    inlineKeyboard(rows),
  );
});

composer.callbackQuery("owner:table_add", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireOwner(ctx))) return;
  ctx.session.flow = "owner_table_seats";
  ctx.session.draftTableId = undefined;
  await show(
    ctx,
    "How many seats should the new table have? Send a number 1–12.",
    inlineKeyboard([[inlineButton("Cancel", "owner:tables")]]),
  );
});

composer.callbackQuery(/^owner:tedit:([A-Za-z0-9]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireOwner(ctx))) return;
  const id = ctx.match![1]!;
  ctx.session.flow = "owner_table_seats";
  ctx.session.draftTableId = id;
  await show(
    ctx,
    `Send the new seat count for ${id} (1–12).`,
    inlineKeyboard([[inlineButton("Cancel", "owner:tables")]]),
  );
});

composer.callbackQuery(/^owner:tdel:([A-Za-z0-9]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireOwner(ctx))) return;
  const id = ctx.match![1]!;
  await removeTable(id);
  await show(
    ctx,
    `Removed table ${id}.`,
    inlineKeyboard([
      [inlineButton("Tables", "owner:tables")],
      [inlineButton("Owner dashboard", "owner:dashboard")],
    ]),
  );
});

composer.callbackQuery("owner:noshow", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireOwner(ctx))) return;
  const cfg = await getConfig();
  const today = dateInTz(now(), cfg.timezone);
  const list = (await listBookingsForDate(today)).filter(
    (b) => b.status === "confirmed",
  );
  if (list.length === 0) {
    await show(
      ctx,
      "No confirmed bookings today to flag.",
      inlineKeyboard([
        [inlineButton("Owner dashboard", "owner:dashboard")],
        [inlineButton("Back to menu", "menu:main")],
      ]),
    );
    return;
  }
  const rows = list.map((b) => [
    inlineButton(
      `${b.time} ${b.ref} p${b.partySize}`,
      `owner:ns:${b.ref}`,
    ),
  ]);
  rows.push([inlineButton("Owner dashboard", "owner:dashboard")]);
  await show(
    ctx,
    "Tap a booking to mark it as no-show:",
    inlineKeyboard(rows),
  );
});

composer.callbackQuery(/^owner:ns:([A-Z0-9]{6})$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireOwner(ctx))) return;
  const ref = ctx.match![1]!;
  const result = await flagNoShow(ref);
  if (!result.ok) {
    await show(
      ctx,
      result.reason,
      inlineKeyboard([[inlineButton("Flag no-show", "owner:noshow")]]),
    );
    return;
  }
  await show(
    ctx,
    `Marked ${ref} as no-show.`,
    inlineKeyboard([
      [inlineButton("Flag another", "owner:noshow")],
      [inlineButton("Owner dashboard", "owner:dashboard")],
    ]),
  );
});

// Typed config inputs
composer.on("message:text", async (ctx, next) => {
  const flow = ctx.session.flow;
  if (
    flow !== "owner_open" &&
    flow !== "owner_close" &&
    flow !== "owner_tz" &&
    flow !== "owner_table_seats"
  ) {
    return next();
  }

  const userId = ctx.from?.id;
  if (!userId || !(await isOwner(userId))) {
    ctx.session.flow = undefined;
    return next();
  }

  const text = ctx.message.text.trim();

  if (flow === "owner_open") {
    const n = Number(text);
    if (!Number.isInteger(n) || n < 0 || n > 23) {
      await ctx.reply("Send a whole hour from 0 to 23 — for example 12.");
      return;
    }
    const cfg = await getConfig();
    if (n >= cfg.closeHour) {
      await ctx.reply(
        `Open hour must be before close (${cfg.closeHour}). Try again.`,
      );
      return;
    }
    const nextCfg: RestaurantConfig = { ...cfg, openHour: n };
    await saveConfig(nextCfg);
    ctx.session.flow = undefined;
    await ctx.reply(
      `Opening hour set to ${String(n).padStart(2, "0")}:00.`,
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Opening hours", "owner:hours")],
          [inlineButton("Owner dashboard", "owner:dashboard")],
        ]),
      },
    );
    return;
  }

  if (flow === "owner_close") {
    const n = Number(text);
    if (!Number.isInteger(n) || n < 1 || n > 24) {
      await ctx.reply("Send a whole hour from 1 to 24 — for example 22.");
      return;
    }
    const cfg = await getConfig();
    if (n <= cfg.openHour) {
      await ctx.reply(
        `Close hour must be after open (${cfg.openHour}). Try again.`,
      );
      return;
    }
    await saveConfig({ ...cfg, closeHour: n });
    ctx.session.flow = undefined;
    await ctx.reply(
      `Closing hour set to ${String(n).padStart(2, "0")}:00.`,
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Opening hours", "owner:hours")],
          [inlineButton("Owner dashboard", "owner:dashboard")],
        ]),
      },
    );
    return;
  }

  if (flow === "owner_tz") {
    // Validate by attempting a format
    try {
      Intl.DateTimeFormat("en-US", { timeZone: text }).format(new Date());
    } catch {
      await ctx.reply(
        "That timezone isn't valid. Try UTC or Europe/London.",
      );
      return;
    }
    const cfg = await getConfig();
    await saveConfig({ ...cfg, timezone: text });
    ctx.session.flow = undefined;
    await ctx.reply(`Timezone set to ${text}.`, {
      reply_markup: inlineKeyboard([
        [inlineButton("Opening hours", "owner:hours")],
        [inlineButton("Owner dashboard", "owner:dashboard")],
      ]),
    });
    return;
  }

  if (flow === "owner_table_seats") {
    const n = Number(text);
    if (!Number.isInteger(n) || n < 1 || n > 12) {
      await ctx.reply("Send a whole number of seats from 1 to 12.");
      return;
    }
    const id = ctx.session.draftTableId ?? (await nextTableId());
    await saveTable({ id, seats: n });
    ctx.session.flow = undefined;
    ctx.session.draftTableId = undefined;
    await ctx.reply(`Table ${id} set to ${n} seats.`, {
      reply_markup: inlineKeyboard([
        [inlineButton("Tables", "owner:tables")],
        [inlineButton("Owner dashboard", "owner:dashboard")],
      ]),
    });
  }
});

export default composer;
