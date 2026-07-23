import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import { inlineButton, inlineKeyboard } from "../toolkit/index.js";

const composer = new Composer<Ctx>();

const HELP =
  "Table Booker helps you reserve a restaurant table and lets the owner manage capacity.\n\n" +
  "Tap /start, then Book table to pick a date, time, and party size. " +
  "You'll get a confirmation code with reschedule and cancel buttons.\n\n" +
  "Owners: open Owner dashboard to set hours, tables, view today's capacity, and flag no-shows.";

const backToMenu = inlineKeyboard([[inlineButton("Back to menu", "menu:main")]]);

composer.command("help", async (ctx) => {
  await ctx.reply(HELP);
});

composer.callbackQuery("menu:help", async (ctx) => {
  await ctx.answerCallbackQuery();
  await ctx.editMessageText(HELP, { reply_markup: backToMenu });
});

export default composer;
