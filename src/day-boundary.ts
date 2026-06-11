/**
 * Canonical day-boundary primitive for the elo-evolution-v2 monorepo.
 *
 * "When does a day start?" is a single decision (#345 — default 04:00 local),
 * and the day-close rhythm (#387 / #1063) depends on it. Before this module the
 * answer was scattered: the reducer sliced ISO strings at UTC midnight,
 * `aggregate.bucketByDay` reimplemented the shifted-day math inline. This file
 * is the one place that turns an epoch-ms instant into a stable `YYYY-MM-DD`
 * day key, honouring a configurable boundary hour and an explicit timezone
 * offset.
 *
 * Design constraints (Tier-0 + architecture-locks):
 *   - Pure + replayable: no wall-clock read (no `Date#now`), no host-locale
 *     lookups, no implicit timezone. The caller owns "now" and the offset.
 *   - DST-agnostic: the timezone offset is an explicit number of minutes the
 *     caller supplies for the instant in question. We never call
 *     `Date#getTimezoneOffset()` (host-dependent, DST-dependent). If a caller
 *     needs DST correctness it computes the right offset for that instant and
 *     passes it in.
 *   - Deterministic: same `(ms, opts)` → same key, everywhere it runs.
 */

import { MS_PER_DAY, MS_PER_HOUR, MS_PER_MINUTE } from './time-constants';

/**
 * The default hour (local) at which a day begins. A capture at 03:59 belongs to
 * the day that started at 04:00 the *previous* calendar morning; 04:00 starts a
 * fresh day. Source of truth for #345 / #387 / #1063.
 */
export const DEFAULT_DAY_BOUNDARY_HOUR = 4;

/** Stable day label, `YYYY-MM-DD`. */
export type DayKey = string;

/** Options for {@link dayKeyFor}. All fields optional; sensible defaults apply. */
export interface DayKeyOptions {
  /**
   * Hour (0..23) at which a day begins. Defaults to
   * {@link DEFAULT_DAY_BOUNDARY_HOUR} (4). A fractional value is truncated; an
   * out-of-range value is clamped into `[0, 23]`.
   */
  readonly boundaryHour?: number;
  /**
   * Minutes to add to UTC to reach the caller's local wall-clock for this
   * instant (i.e. the standard `local = utc + tzOffsetMinutes` convention, the
   * negation of JavaScript's `Date#getTimezoneOffset()`). Defaults to `0` (UTC).
   *
   * Pass the offset valid *for this instant* — supplying it explicitly is what
   * makes the function DST-agnostic and replayable. `+60` = CET, `-300` = EST.
   * A fractional value is truncated.
   */
  readonly tzOffsetMinutes?: number;
}

/**
 * Map an epoch-ms instant to the `YYYY-MM-DD` key of the day it belongs to,
 * where a "day" runs `boundaryHour → boundaryHour` in the caller's local time
 * and the local wall-clock is `utc + tzOffsetMinutes`.
 *
 * An instant strictly before the boundary hour rolls into the *previous* day; an
 * instant exactly on the boundary starts the new day (half-open lower bound).
 *
 * @example
 *   // 1970-01-08T03:59Z, default 04:00 boundary, UTC → previous day
 *   dayKeyFor(Date.parse('1970-01-08T03:59:00Z'))            // '1970-01-07'
 *   dayKeyFor(Date.parse('1970-01-08T04:00:00Z'))            // '1970-01-08'
 *   // same instant read in CET (+60) shifts the local wall-clock forward
 *   dayKeyFor(Date.parse('1970-01-08T03:30:00Z'), { tzOffsetMinutes: 60 }) // '1970-01-08'
 */
export function dayKeyFor(ms: number, opts: DayKeyOptions = {}): DayKey {
  const boundaryHour = clampHour(opts.boundaryHour ?? DEFAULT_DAY_BOUNDARY_HOUR);
  const tzOffsetMs = truncMinutesToMs(opts.tzOffsetMinutes ?? 0);
  const boundaryOffsetMs = boundaryHour * MS_PER_HOUR;

  // Shift the instant into "local boundary time": apply the timezone offset to
  // get local wall-clock, then subtract the boundary so a sub-boundary instant
  // lands in the previous day-index. Integer day-index keeps it lexical-safe.
  const shifted = ms + tzOffsetMs - boundaryOffsetMs;
  const dayIndex = Math.floor(shifted / MS_PER_DAY);

  // Label is the date of the day-start expressed in the same local frame, so the
  // YYYY-MM-DD never depends on the host timezone — only the offset we were told.
  return utcDateLabel(dayIndex * MS_PER_DAY);
}

/** Truncate to int, clamp into `[0, 23]`; non-finite → {@link DEFAULT_DAY_BOUNDARY_HOUR}. */
function clampHour(hour: number): number {
  if (!Number.isFinite(hour)) return DEFAULT_DAY_BOUNDARY_HOUR;
  return Math.min(23, Math.max(0, Math.trunc(hour)));
}

/** Truncate a minutes value to whole minutes, in ms; non-finite → 0. */
function truncMinutesToMs(minutes: number): number {
  if (!Number.isFinite(minutes)) return 0;
  return Math.trunc(minutes) * MS_PER_MINUTE;
}

/**
 * `YYYY-MM-DD` of an epoch-ms instant read in UTC. The caller has already folded
 * any timezone/boundary shift into `ms`, so reading UTC here is correct and
 * host-independent.
 */
function utcDateLabel(ms: number): DayKey {
  const date = new Date(ms);
  const year = date.getUTCFullYear().toString().padStart(4, '0');
  const month = (date.getUTCMonth() + 1).toString().padStart(2, '0');
  const day = date.getUTCDate().toString().padStart(2, '0');
  return `${year}-${month}-${day}`;
}
