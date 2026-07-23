/**
 * Injectable clock seam for schedules, "today", cutoffs, and reminders.
 * Tests pin this so dialogs are deterministic; production uses wall clock.
 */

const VITEST_FIXED_MS = Date.parse("2026-07-23T10:00:00.000Z");

let override: (() => number) | null = null;

function defaultNow(): number {
  if (typeof process !== "undefined" && process.env.VITEST) {
    return VITEST_FIXED_MS;
  }
  return Date.now();
}

/** Current epoch ms. Override via setNow for tests. */
export function now(): number {
  return override ? override() : defaultNow();
}

/** Pin the clock to a fixed epoch ms (or provider). */
export function setNow(msOrFn: number | (() => number)): void {
  override = typeof msOrFn === "function" ? msOrFn : () => msOrFn;
}

/** Clear any test override. */
export function resetNow(): void {
  override = null;
}

/** Fixed epoch used under Vitest when no override is set. */
export function testFixedNow(): number {
  return VITEST_FIXED_MS;
}
