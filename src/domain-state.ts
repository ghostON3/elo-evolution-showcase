// packages/core/src/domain-state.ts
import type { Glicko2Rating, MatchOutcome } from './glicko2';
import type { VitalKind, VitalScorePayload, VitalSparklinePayload } from './types';

/**
 * Latest snapshot of the six autonomic vitals, folded from the most recent
 * `vital_sparkline` event seen on the spine. Per POC B doctrine: read-only
 * derived data, no UI-input writer. `lastComputedAt = 0` means no snapshot
 * has landed yet (clean genesis state).
 */
export interface VitalsSlice {
  scores: Partial<Record<VitalKind, VitalScorePayload>>;
  sparklines: Partial<Record<VitalKind, VitalSparklinePayload>>;
  lastComputedAt: number;
}

/**
 * Lightweight rollup row for the Soul History drawer. Stored on
 * `DomainState.surfacedMemories` and trimmed to the last N entries. Not the
 * canonical record — the canonical record is the `soul_memory_surface` event
 * itself in the spine. This slice exists so the drawer can render <200ms
 * without walking the full event log.
 */
export interface SurfacedMemoryRow {
  /** Event id of the `soul_memory_surface` event itself. */
  surfaceEventId: string;
  /** Event id of the past event the surface referenced. */
  pastEventRef: string;
  /** Surface timestamp (ms). */
  timestamp: number;
  /** Operator-voice summary line. */
  summary: string;
  /** Match score [0,1]. */
  score: number;
  /** Composite pattern key (audit). */
  matchKey: string;
  /** Active domain at surface time. */
  activeDomain: string;
  /** Suggested action kind. */
  actionKind: string;
  /** Suggested action target (domain slug, ritual id, promise id, etc). */
  actionRef: string;
}

export interface DomainState {
  ratings: Record<string, Glicko2Rating>;
  pendingMatches: Record<string, MatchOutcome[]>;
  promiseDomains: Record<string, string>;
  currentDayKey: string;
  totalEvents: number;
  resolvedTotal: number;
  resolvedKept: number;
  /** POC B — last computed vitals snapshot, refreshed by vital_sparkline events.
   *  Optional for backward-compat with pre-vitals snapshots; reducer always
   *  materializes it on `initial()`. */
  vitals?: VitalsSlice;
  /**
   * Last-N (default 30) auto-surfaced memories — newest last. Trimmed by the
   * reducer to bound state size. The drawer renders this slice directly.
   */
  surfacedMemories: SurfacedMemoryRow[];
}
