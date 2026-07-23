import { buildBot } from "./bot.js";
import { setNow, testFixedNow } from "./lib/clock.js";

// The Tests-gate harness imports THIS module and calls makeBot() with no args,
// replaying dialog specs tokenlessly (it fakes the Bot API transport — no real
// Telegram call is made). The token is a placeholder for replay. The agntdev-ci
// orchestrator points AGNTDEV_BOT_MODULE at the compiled dist/harness-entry.js.
//
// Pin the injectable clock so "today", advance notice, and 2h reminders are
// deterministic. The gate does not set VITEST, so without this pin wall-clock
// time rejects midday test slots as "too soon".
export async function makeBot() {
  setNow(testFixedNow());
  return buildBot(process.env.BOT_TOKEN ?? "harness-test-token");
}
