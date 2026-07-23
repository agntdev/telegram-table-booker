import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import { mainMenuKeyboard } from "../toolkit/index.js";

// Main menu — features register their own buttons via registerMainMenuItem.
const composer = new Composer<Ctx>();

export const WELCOME =
  "Welcome to Table Booker. Reserve a table or open the owner dashboard from the menu below.";

composer.command("start", async (ctx) => {
  // Clear any half-finished flow when returning home.
  ctx.session.flow = undefined;
  ctx.session.draftDate = undefined;
  ctx.session.draftTime = undefined;
  ctx.session.draftParty = undefined;
  ctx.session.draftRef = undefined;
  ctx.session.draftTableId = undefined;
  await ctx.reply(WELCOME, { reply_markup: mainMenuKeyboard() });
});

composer.callbackQuery("menu:main", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.flow = undefined;
  ctx.session.draftDate = undefined;
  ctx.session.draftTime = undefined;
  ctx.session.draftParty = undefined;
  ctx.session.draftRef = undefined;
  ctx.session.draftTableId = undefined;
  await ctx.editMessageText(WELCOME, { reply_markup: mainMenuKeyboard() });
});

export default composer;
