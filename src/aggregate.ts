/**
 * Pure aggregation helpers over a resolved-event stream — the mirror-screen
 * aggregation primitive consumed by the score / patterns lenses (#550).
 *
 * Both helpers are deterministic and side-effect free: no wall-clock read, no
 * locale lookups, no hidden timezone. Day-bucketing uses an explicit
 * `dayBoundaryHourLocal` offset and UTC-stable math so the same input always
 * produces the same output regardless of where it runs. The caller owns "now"
 * — `deltaVsPreviousWeek` takes `nowMs` so it is replayable.
 *
 * These operate on anything carrying a numeric `timestamp` (epoch ms), which is
 * every `BaseEvent`. Kept generic so non-`@elo/core` streams (chat, tournament)
 * can reuse the same bucketing without a dependency inversion.
 */
import { MS_PER_DAY, MS_PER_HOUR, MS_PER_WEEK } from './time-constants';
import { dayKeyFor, type DayKey } from './day-boundary';

/** Minimal shape `bucketByDay` / `deltaVsPreviousWeek` need: an epoch-ms stamp. */
export interface TimestampedEvent {
  readonly timestamp: number;
}

/** Stable day label, `YYYY-MM-DD`, derived from the shifted day-start. */
export type { DayKey };

/**
 * Group events into local-day buckets.
 *
 * @param events  any stream carrying `timestamp` (epoch ms). Input order is
 *                preserved within each bucket.
 * @param dayBoundaryHourLocal  the hour (0..23) at which a "day" begins. 0 (the
 *                default) means midnight UTC; 4 means a day runs 04:00→04:00 so
 *                a 01:00 capture still counts toward the previous calendar day.
 *                Values are clamped into [0, 23].
 * @returns a `Map<DayKey, Event[]>` keyed by `YYYY-MM-DD` of the day-start, in
 *          ascending chronological order of the day-start.
 *
 * Determinism: the bucket a timestamp falls into is
 * `floor((timestamp - boundaryHour*MS_PER_HOUR) / MS_PER_DAY)`. The label is the
 * UTC date of that shifted day-start, so it never depends on the host timezone.
 */
export function bucketByDay<E extends TimestampedEvent>(
  events: ReadonlyArray<E>,
  dayBoundaryHourLocal = 0,
): Map<DayKey, E[]> {
  const boundaryHour = clampHour(dayBoundaryHourLocal);
  const boundaryOffsetMs = boundaryHour * MS_PER_HOUR;

  // Bucket by integer day-index first so ordering is numeric, not lexical.
  const byDayIndex = new Map<number, E[]>();
  for (const event of events) {
    const dayIndex = Math.floor((event.timestamp - boundaryOffsetMs) / MS_PER_DAY);
    const bucket = byDayIndex.get(dayIndex);
    if (bucket) {
      bucket.push(event);
    } else {
      byDayIndex.set(dayIndex, [event]);
    }
  }

  const result = new Map<DayKey, E[]>();
  for (const dayIndex of [...byDayIndex.keys()].sort((a, b) => a - b)) {
    // Re-derive the label through the canonical primitive so day-key formatting
    // lives in exactly one place. A representative instant inside the bucket (the
    // day-start) maps back to the same key.
    const dayStartMs = dayIndex * MS_PER_DAY + boundaryOffsetMs;
    result.set(dayKeyFor(dayStartMs, { boundaryHour }), byDayIndex.get(dayIndex)!);
  }
  return result;
}

/** Counts of events in the current vs previous rolling 7-day window. */
export interface WeekDelta {
  /** Events in `[nowMs - 7d, nowMs)`. */
  readonly thisWeek: number;
  /** Events in `[nowMs - 14d, nowMs - 7d)`. */
  readonly lastWeek: number;
  /** `thisWeek - lastWeek` (positive = trending up). */
  readonly delta: number;
}

/**
 * Compare event volume across two adjacent rolling 7-day windows ending at
 * `nowMs`. Windows are half-open: the current week is `[nowMs - 7d, nowMs)`,
 * the previous is `[nowMs - 14d, nowMs - 7d)`. An event exactly on a boundary
 * belongs to the later window (`>= start`, `< end`), so the boundary instant is
 * never double-counted nor dropped.
 *
 * @param events  any stream carrying `timestamp` (epoch ms); order-independent.
 * @param nowMs   caller-supplied "now" — keeps the function replayable.
 */
export function deltaVsPreviousWeek<E extends TimestampedEvent>(
  events: ReadonlyArray<E>,
  nowMs: number,
): WeekDelta {
  const thisWeekStart = nowMs - MS_PER_WEEK;
  const lastWeekStart = nowMs - 2 * MS_PER_WEEK;

  let thisWeek = 0;
  let lastWeek = 0;
  for (const { timestamp } of events) {
    if (timestamp >= thisWeekStart && timestamp < nowMs) {
      thisWeek += 1;
    } else if (timestamp >= lastWeekStart && timestamp < thisWeekStart) {
      lastWeek += 1;
    }
  }

  return { thisWeek, lastWeek, delta: thisWeek - lastWeek };
}

/** Truncate to int, clamp into `[0, 23]`; non-finite → midnight (legacy default). */
function clampHour(hour: number): number {
  if (!Number.isFinite(hour)) return 0;
  return Math.min(23, Math.max(0, Math.trunc(hour)));
}
