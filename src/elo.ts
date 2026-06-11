import type { Intensity, Outcome } from './types';

export const STARTING_ELO = 1500;

export const ELO_DELTAS: Record<Intensity, Record<Outcome, number>> = {
  ghost: { met: 5, exceeded: 8, missed: -2, partial: 3 },
  zen: { met: 10, exceeded: 15, missed: -8, partial: 6 },
  balanced: { met: 15, exceeded: 22, missed: -15, partial: 9 },
  tryhard: { met: 20, exceeded: 30, missed: -25, partial: 12 },
  paranoid: { met: 30, exceeded: 45, missed: -40, partial: 18 },
};

export function eloDelta(intensity: Intensity, outcome: Outcome): number {
  return ELO_DELTAS[intensity][outcome];
}

/** Score sanity bounds (#1055). Master Elo is confined to [ELO_MIN, ELO_MAX].
 * A pathological miss streak must floor at 0, never go negative; an unbounded
 * exceed run must cap at 3000. */
export const ELO_MIN = 0;
export const ELO_MAX = 3000;

/** Clamp a raw Elo value into the sanity bounds [ELO_MIN, ELO_MAX].
 * Pure + replayable: same input always yields the same output, no clock,
 * no I/O. Applied at the reducer's resolve_promise path so derived state
 * never reports an out-of-range master Elo. */
export function clampElo(value: number): number {
  if (value < ELO_MIN) return ELO_MIN;
  if (value > ELO_MAX) return ELO_MAX;
  return value;
}

/**
 * Scale an Elo `delta` by an evidence `confidence` in [0, 1].
 *
 * Auto-verified proof (e.g. 0.8) moves the rating more than a self-reported
 * outcome (e.g. 0.5). This is a pure, opt-in helper: the existing un-weighted
 * reducer path is unchanged. Callers that want confidence weighting wrap their
 * raw {@link eloDelta} in this function before applying it.
 *
 * Rules:
 * - `confidence` is clamped to [0, 1] (out-of-range and NaN clamp to the
 *   nearest bound; NaN → 0 so missing evidence never moves the needle).
 * - Returns `Math.round(delta * confidence)`. Rounding follows `Math.round`'s
 *   half-up rule: positive halves round up and negative halves round toward
 *   zero (e.g. `Math.round(7.5) === 8`, `Math.round(-7.5) === -7`), keeping the
 *   result an integer so ratings stay whole-numbered. `confidence === 1`
 *   returns `delta` exactly; `confidence === 0` returns `0` (signed-zero is
 *   normalized to `+0`).
 */
export function applyConfidence(delta: number, confidence: number): number {
  const clamped = clampConfidence(confidence);
  // `+ 0` normalizes the signed-zero `Math.round` can produce (e.g.
  // `Math.round(-40 * 0) === -0`) to a plain `0`.
  return Math.round(delta * clamped) + 0;
}

function clampConfidence(confidence: number): number {
  if (Number.isNaN(confidence)) return 0;
  if (confidence < 0) return 0;
  if (confidence > 1) return 1;
  return confidence;
}
