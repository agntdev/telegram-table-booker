import type { Context } from "grammy";
import {
  inlineButton,
  inlineKeyboard,
  type InlineKeyboardMarkup,
} from "../toolkit/index.js";

export const backMenu = () =>
  inlineKeyboard([[inlineButton("Back to menu", "menu:main")]]);

export function rowsOf(
  items: { text: string; data: string }[],
  cols = 3,
): InlineKeyboardMarkup {
  const rows: { text: string; callback_data: string }[][] = [];
  for (let i = 0; i < items.length; i += cols) {
    rows.push(
      items.slice(i, i + cols).map((it) => ({
        text: it.text,
        callback_data: it.data,
      })),
    );
  }
  return { inline_keyboard: rows };
}

/** Reply or edit depending on whether this update is a callback. */
export async function show(
  ctx: Context,
  text: string,
  reply_markup?: InlineKeyboardMarkup,
): Promise<void> {
  if (ctx.callbackQuery) {
    try {
      await ctx.editMessageText(text, reply_markup ? { reply_markup } : undefined);
      return;
    } catch {
      // Message not editable — fall through to reply.
    }
  }
  await ctx.reply(text, reply_markup ? { reply_markup } : undefined);
}

export function bookingActionsKeyboard(ref: string): InlineKeyboardMarkup {
  return inlineKeyboard([
    [
      inlineButton("Reschedule", `bk:rs:${ref}`),
      inlineButton("Cancel booking", `bk:cx:${ref}`),
    ],
    [inlineButton("Back to menu", "menu:main")],
  ]);
}
