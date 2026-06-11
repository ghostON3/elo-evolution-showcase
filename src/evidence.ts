import { z } from 'zod';

/**
 * @drizzle-free — pure scoring-domain contract, no persistence concerns.
 *
 * Canonical `Evidence` type for the SCORING domain (promise resolution,
 * vitals, sensor-backed outcomes). Distinct from `world/trust.ts`'s
 * `TrustEvidence`, which models claim-graph corroboration from external
 * web sources. This module answers "how much do we believe THIS score
 * datum?", not "how much do we believe THIS claim about the world?".
 *
 * Source: #1051, #195, #372 — the 0.5 / 0.55 / 0.58 / 0.8 confidence ladder.
 * #1066 — `evidenceToVerdict` maps a datum to a verdict tier.
 */

/**
 * Where a score datum originated. Drives the default confidence floor.
 *
 *  - `self_report`     user typed/tapped an outcome by hand
 *  - `sensor_weak`     a low-fidelity signal (coarse step count, app open)
 *  - `sensor_med`      a corroborated/medium-fidelity sensor reading
 *  - `auto_verified`   machine-verified against a trusted oracle (GPS fence,
 *                      heart-rate band, integration callback)
 */
export type EvidenceSource = 'self_report' | 'sensor_weak' | 'sensor_med' | 'auto_verified';

/**
 * Canonical confidence ladder. Each `EvidenceSource` maps to its baseline
 * confidence; callers may raise/lower within [0, 1] when extra signal
 * (corroboration, contradiction) is present, but these are the anchors.
 */
export const CONFIDENCE_LEVELS = {
  selfReport: 0.5,
  sensorWeak: 0.55,
  sensorMed: 0.58,
  autoVerified: 0.8,
} as const;

export type ConfidenceLevel = (typeof CONFIDENCE_LEVELS)[keyof typeof CONFIDENCE_LEVELS];

/** Maps each source to its baseline confidence anchor. */
export const SOURCE_CONFIDENCE: Record<EvidenceSource, ConfidenceLevel> = {
  self_report: CONFIDENCE_LEVELS.selfReport,
  sensor_weak: CONFIDENCE_LEVELS.sensorWeak,
  sensor_med: CONFIDENCE_LEVELS.sensorMed,
  auto_verified: CONFIDENCE_LEVELS.autoVerified,
};

/**
 * How a score datum was checked. The classification axis #1066 keys off:
 *  - `auto`   — machine-verified against a trusted oracle
 *  - `manual` — human-asserted
 */
export type EvidenceMethod = 'auto' | 'manual';

/**
 * A single piece of evidence backing a score datum.
 *
 *  - `source`     provenance class (drives the confidence floor)
 *  - `confidence` belief in this datum, in [0, 1]
 *  - `verified`   `'auto'` (machine-checked) | `'manual'` (human-asserted)
 *  - `ref`        optional opaque pointer to the raw signal (event id,
 *                 integration receipt, sensor sample id)
 */
export interface ScoreEvidence {
  readonly source: EvidenceSource;
  readonly confidence: number;
  readonly verified: EvidenceMethod;
  readonly ref?: string;
}

export const evidenceSourceSchema = z.enum([
  'self_report',
  'sensor_weak',
  'sensor_med',
  'auto_verified',
]);

/**
 * Zod schema mirroring {@link ScoreEvidence}. `confidence` is constrained
 * to the inclusive unit interval; out-of-range values are rejected.
 */
export const scoreEvidenceSchema = z
  .object({
    source: evidenceSourceSchema,
    confidence: z.number().min(0).max(1),
    verified: z.enum(['auto', 'manual']),
    ref: z.string().min(1).optional(),
  })
  .strict();

/** Baseline confidence for a source, before any corroboration adjustment. */
export function baselineConfidence(source: EvidenceSource): ConfidenceLevel {
  return SOURCE_CONFIDENCE[source];
}

// ── #1066 evidence-to-verdict mapping ────────────────────────────────────────

/**
 * Verdict tier for a score datum, strongest to weakest.
 *
 *  - `proven`   — a machine check (auto) cleared the high-confidence bar
 *  - `probable` — a human attestation (manual) cleared its bar; a human
 *                 saying "I did this" is corroborated, never machine-proven
 *  - `claimed`  — low-confidence, regardless of method
 */
export type ScoreVerdict = 'proven' | 'probable' | 'claimed';

/** Auto (machine) evidence at or above this confidence is `proven`. */
export const AUTO_PROVEN_MIN = 0.8;

/** Manual (human) evidence at or above this confidence is `probable`. */
export const MANUAL_PROBABLE_MIN = 0.6;

function clamp01(n: number): number {
  if (Number.isNaN(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

function assertNever(x: never): never {
  throw new Error(`unreachable evidence method: ${String(x)}`);
}

/**
 * Map a {@link ScoreEvidence} to its verdict tier (#1066).
 *
 * Keys off the proof method (`verified`) and the confidence:
 *   - auto,   confidence >= {@link AUTO_PROVEN_MIN}    => 'proven'
 *   - manual, confidence >= {@link MANUAL_PROBABLE_MIN} => 'probable'
 *   - everything else (low-confidence either way)       => 'claimed'
 *
 * A manual datum can never be `proven` — human attestation tops out at
 * `probable`. Confidence is clamped to [0, 1] on read, so callers do not have
 * to pre-sanitise.
 *
 * Pure + replayable: no clock, no I/O, no env. The same evidence always maps
 * to the same verdict, so an audit payload built from a replayed event stream
 * is deterministic.
 *
 * Exhaustive over {@link EvidenceMethod}; the `default` branch is an
 * `assertNever`, so adding a new method without handling it is a compile error
 * rather than a silent fall-through.
 */
export function evidenceToVerdict(ev: ScoreEvidence): ScoreVerdict {
  const confidence = clamp01(ev.confidence);

  switch (ev.verified) {
    case 'auto':
      return confidence >= AUTO_PROVEN_MIN ? 'proven' : 'claimed';
    case 'manual':
      return confidence >= MANUAL_PROBABLE_MIN ? 'probable' : 'claimed';
    default:
      return assertNever(ev.verified);
  }
}
