declare const __brand: unique symbol;
type Brand<T, B> = T & { readonly [__brand]: B };
export type EventHash = Brand<string, 'EventHash'>;
export type UserId = Brand<string, 'UserId'>;
export type EventId = Brand<string, 'EventId'>;

export type Intensity = 'ghost' | 'zen' | 'balanced' | 'tryhard' | 'paranoid';
export type Outcome = 'met' | 'exceeded' | 'missed' | 'partial';

/**
 * §85 element profile identifiers. The seven elements color the canvas
 * palette, set the default intensity, and shape the suggestion voice. Lives
 * in @elo/core because element_chosen events reference it on disk; FE and BE
 * always agree on the same tuple.
 */
export const ELEMENT_IDS = ['fire', 'water', 'earth', 'wind', 'lightning', 'ice', 'void'] as const;
export type ElementId = (typeof ELEMENT_IDS)[number];

/**
 * §88 privacy consent categories. Each browser-permission-backed surface has
 * exactly one category; the user grants/declines/revokes them independently.
 * Snake-case on the wire because event payloads are JSON-stable.
 */
export type ConsentCategory = 'microphone' | 'location' | 'app_tracking' | 'notifications';

export interface BaseEvent {
  id: EventId;
  userId: UserId;
  timestamp: number;
  prevHash: EventHash | null;
  hash: EventHash;
}

export interface GenesisEvent extends BaseEvent {
  type: 'genesis';
  prevHash: null;
  payload: {
    publicKey: string;
  };
}

export interface PromiseEvent extends BaseEvent {
  type: 'promise';
  prevHash: EventHash;
  payload: {
    promiseId: string;
    title: string;
    intensity: Intensity;
    deadline: number;
    /**
     * Canonical domain slug for nightly-snapshot rating partitioning
     * (e.g. 'fitness', 'work'). Optional & additive: events without this
     * field parse identically and the snapshot reducer falls back to
     * `intensity:${intensity}` for backward compatibility.
     */
    domain?: string | undefined;
  };
}

export interface ResolvePromiseEvent extends BaseEvent {
  type: 'resolve_promise';
  prevHash: EventHash;
  payload: {
    promiseId: string;
    outcome: Outcome;
  };
}

export type RecurringCadence = 'daily' | 'weekly' | 'weekly-flex';

export interface RecurringPromiseEvent extends BaseEvent {
  type: 'recurring_promise';
  prevHash: EventHash;
  payload: {
    promiseId: string;
    title: string;
    intensity: Intensity;
    cadence: RecurringCadence;
    deadlineHourUtc: number;
    anchorMs: number;
    /** FE §50 v2 — required when cadence === 'weekly-flex' (1..7 instances
     * per ISO week). Ignored for 'daily' / 'weekly' cadences. Additive-only:
     * old events without this field parse identically (no behavior change
     * for 'daily' / 'weekly'). */
    flexCount?: number | undefined;
  };
}

export interface AmendPromiseEvent extends BaseEvent {
  type: 'amend_promise';
  prevHash: EventHash;
  payload: {
    promiseId: string;
    intensity?: Intensity | undefined;
    title?: string | undefined;
  };
}

export interface BranchPromiseEvent extends BaseEvent {
  type: 'branch_promise';
  prevHash: EventHash;
  payload: {
    promiseId: string;
    parentPromiseId: string;
    title: string;
    intensity: Intensity;
    deadline: number;
  };
}

/**
 * §85 element_chosen — emitted once during onboarding when the user commits a
 * preferred element profile. Pure metadata: does not move Elo, does not open a
 * promise, does not start a streak. The reducer advances `lastEventTs` and
 * `appliedIndex` but otherwise returns state unchanged.
 */
export interface ElementChosenEvent extends BaseEvent {
  type: 'element_chosen';
  prevHash: EventHash;
  payload: {
    elementId: ElementId;
  };
}

/**
 * §87 calibration_default — emitted once during onboarding when the user
 * picks the default intensity for new promises (or accepts the system
 * default). Reducer no-op aside from `lastEventTs`/`appliedIndex`. The
 * canvas's full calibration loop (delta-tracking after 20 promises) is a
 * separate concern; this event only captures the onboarding choice.
 */
export interface CalibrationDefaultEvent extends BaseEvent {
  type: 'calibration_default';
  prevHash: EventHash;
  payload: {
    intensity: Intensity;
  };
}

/**
 * §88 consent_granted / consent_declined / consent_revoked — emitted when the
 * user toggles a privacy category on, off-on-skip, or revokes after granting.
 * Three discrete event types (instead of one with a status field) so the
 * disk-immutable log clearly distinguishes "user agreed", "user actively
 * declined", and "user changed mind". Reducer no-op aside from
 * `lastEventTs`/`appliedIndex`.
 */
export interface ConsentGrantedEvent extends BaseEvent {
  type: 'consent_granted';
  prevHash: EventHash;
  payload: {
    category: ConsentCategory;
  };
}

export interface ConsentDeclinedEvent extends BaseEvent {
  type: 'consent_declined';
  prevHash: EventHash;
  payload: {
    category: ConsentCategory;
  };
}

export interface ConsentRevokedEvent extends BaseEvent {
  type: 'consent_revoked';
  prevHash: EventHash;
  payload: {
    category: ConsentCategory;
  };
}

/**
 * Character-creation arc — emitted once during onboarding when the user commits
 * an archetype/spells/tools/features choice. Reducer is a no-op aside from
 * `lastEventTs`/`appliedIndex`. Payload ids are plain strings (not branded) so
 * core stays decoupled from the web `character-profile.ts` literal unions; the
 * IDB layer is the source of truth for valid id sets.
 */
export interface ArchetypeChosenEvent extends BaseEvent {
  type: 'archetype_chosen';
  prevHash: EventHash;
  payload: {
    archetypeId: string;
  };
}

export interface SpellsChosenEvent extends BaseEvent {
  type: 'spells_chosen';
  prevHash: EventHash;
  payload: {
    spellIds: readonly string[];
  };
}

export interface ToolsSelectedEvent extends BaseEvent {
  type: 'tools_selected';
  prevHash: EventHash;
  payload: {
    toolIds: readonly string[];
  };
}

export interface FeaturesSelectedEvent extends BaseEvent {
  type: 'features_selected';
  prevHash: EventHash;
  payload: {
    featureIds: readonly string[];
  };
}

/**
 * POC A — sync-window inferred causes. Plain-words enemy names per §4 voice
 * doctrine. The shape is on-wire JSON so we list the literal union here
 * (mirrors `syncWindowCauseSchema` in schema.ts).
 */
export type SyncWindowCause =
  | 'engaged'
  | 'presence_absent'
  | 'phone_only'
  | 'offline'
  | 'ig_distraction'
  | 'unknown';

/**
 * §POC-A `sync_window_opened` — emitted by the window-detector worker at the
 * window_open boundary. The HUD overlay subscribes; reducer is a no-op aside
 * from `totalEvents` (no Glicko delta — readiness % is a downstream
 * side-effect).
 */
export interface SyncWindowOpenedEvent extends BaseEvent {
  type: 'sync_window_opened';
  prevHash: EventHash;
  payload: {
    openMs: number;
    closeMs: number;
    confidence: number;
    voiceAnnounced: boolean;
  };
}

/**
 * §POC-A `sync_engaged_auto` — emitted when at least one work-mode capture
 * lands inside an open window. Reducer no-op on ratings (readiness %
 * downstream).
 */
export interface SyncEngagedAutoEvent extends BaseEvent {
  type: 'sync_engaged_auto';
  prevHash: EventHash;
  payload: {
    openMs: number;
    closeMs: number;
    firstCaptureMs: number;
    captureCount: number;
  };
}

/**
 * §POC-A `sync_missed_auto` — emitted at window_close if zero work-mode
 * captures landed. Carries the structured `inferredCause` (plain words).
 */
export interface SyncMissedAutoEvent extends BaseEvent {
  type: 'sync_missed_auto';
  prevHash: EventHash;
  payload: {
    openMs: number;
    closeMs: number;
    inferredCause: SyncWindowCause;
  };
}

/**
 * §POC-B vital_sparkline — emitted by the vital-sparkline worker every N
 * minutes. Snapshot of the autonomic dashboard: 6 vital scores + 24-bucket
 * series for each. Reducer folds this into `DomainState.vitals` so the HUD
 * can render the latest reading without re-computing on every render.
 *
 * Pure derived data — never user-input. No slider / rating UI ever writes
 * this event. Source is the inference pipeline in `@elo/vitals`.
 */
export type VitalKind = 'food' | 'water' | 'sleep' | 'physical' | 'mental' | 'psychology';

export interface VitalScorePayload {
  kind: VitalKind;
  score: number;
  confidence: number;
}

export interface VitalSparklinePayload {
  kind: VitalKind;
  points: number[];
  bucketCount: number;
  windowEndMs: number;
  bucketMs: number;
}

export interface VitalSparklineEvent extends BaseEvent {
  type: 'vital_sparkline';
  prevHash: EventHash;
  payload: {
    /** Latest score per vital (six entries). */
    scores: VitalScorePayload[];
    /** Latest sparkline per vital (six entries). */
    sparklines: VitalSparklinePayload[];
    /** Window end (ms) the snapshot covers. */
    computedAt: number;
  };
}

/**
 * Time-of-day bucket used by the soul-history pattern miner. Six 4h slots
 * with `binge` overlapping the 21:00–01:00 window where the 91-day capture
 * corpus shows the worst attention-debt peak (see
 * `pattern-behavioral-engagement-loop.md`).
 */
export type SoulTodBucket = 'night' | 'morning' | 'midday' | 'afternoon' | 'evening' | 'binge';

/**
 * Ritual phase the operator is in. Drives which historical pattern is
 * relevant: `pre-sync` surfaces look at session-entrance history, `sync`
 * surfaces look at in-session interrupt history, etc.
 */
export type SoulRitualPhase = 'pre-sync' | 'sync' | 'post-sync' | 'recovery' | 'idle';

/**
 * Suggested action carried by every surface event. Single button; never a
 * menu. If no action fits a memory, the miner does NOT surface it (frame §6
 * actionable-surfaces-only contract).
 */
export type SoulSuggestedActionKind =
  | 'open-domain'
  | 'start-ritual'
  | 'resume-promise'
  | 'view-history';

export interface SoulMemorySurfaceEvent extends BaseEvent {
  type: 'soul_memory_surface';
  prevHash: EventHash;
  payload: {
    /** Past event id this surface references (Alfred Effect pointer). */
    pastEventRef: string;
    /** 1-line operator-voice summary; deterministic template output. */
    summary: string;
    /** Match score in [0, 1]; emitter threshold default 0.7. */
    score: number;
    /** Pattern match key — composite of context tuple (audit field). */
    matchKey: string;
    /** Snapshot of context tuple at surface time (audit field). */
    context: {
      activeDomain: string;
      todBucket: SoulTodBucket;
      sleepPrior24h: number;
      mentalPrior24h: number;
      ritualPhase: SoulRitualPhase;
    };
    suggestedAction: {
      kind: SoulSuggestedActionKind;
      label: string;
      ref: string;
    };
  };
}

/**
 * Six-signal capture pipeline (#2 / #304 eight canonical signals / #535 batch).
 *
 * The capture layer names eight canonical signals; today the chain already
 * carries promise/sync/vital/soul/location/place. These three close the
 * remaining capture kinds the pipeline references: calendar, biometric, and
 * nutrition.
 *
 * Like `vital_sparkline` and the onboarding metadata events, all three are
 * PURE captured observations: they ride the hash-chained log so replay
 * determinism holds, but the reducer does NOT move Elo, open/close promises,
 * touch recurring templates, or change streaks (no Elo movement in v0). The
 * reducer advances `lastEventTs` only; the outer `reduce` wrapper advances
 * `appliedIndex`. Additive-only — old replays that pre-date these events
 * project identically.
 */

/** Source the calendar block was ingested from. Snake-case on the wire. */
export type CalendarSource = 'google' | 'ical' | 'outlook' | 'manual';

/**
 * §capture `calendar_block` — a single time-blocked entry pulled from the
 * user's calendar feed. The capture pipeline folds these into context
 * (e.g. `inferred_calendar` mode detection); the reducer keeps them as
 * passive observations.
 */
export interface CalendarBlockEvent extends BaseEvent {
  type: 'calendar_block';
  prevHash: EventHash;
  payload: {
    blockId: string;
    title: string;
    startMs: number;
    endMs: number;
    source: CalendarSource;
    /** Optional free-text location label for the block (room / place). */
    location?: string | undefined;
  };
}

/**
 * Biometric channel the sample measures. Plain-words snake-case on the wire so
 * payloads stay JSON-stable.
 */
export type BiometricKind =
  | 'heart_rate'
  | 'hrv'
  | 'spo2'
  | 'respiration'
  | 'skin_temp'
  | 'steps';

/** Device class that produced the biometric sample. */
export type BiometricDevice = 'watch' | 'ring' | 'band' | 'phone' | 'manual';

/**
 * §capture `biometric_sample` — one reading from a wearable / sensor. The
 * `unit` is carried explicitly so downstream consumers never guess (e.g.
 * `bpm` for heart_rate, `ms` for hrv, `percent` for spo2). Reducer no-op
 * aside from `lastEventTs`.
 */
export interface BiometricSampleEvent extends BaseEvent {
  type: 'biometric_sample';
  prevHash: EventHash;
  payload: {
    kind: BiometricKind;
    value: number;
    unit: string;
    capturedAtMs: number;
    device: BiometricDevice;
  };
}

/** Meal slot a nutrition entry belongs to. */
export type NutritionMeal = 'breakfast' | 'lunch' | 'dinner' | 'snack';

/**
 * §capture `nutrition_log` — a logged food/drink entry. Macros are optional
 * and additive (a bare entry with only `label` + `kcal` parses identically).
 * Reducer no-op aside from `lastEventTs`.
 */
export interface NutritionLogEvent extends BaseEvent {
  type: 'nutrition_log';
  prevHash: EventHash;
  payload: {
    label: string;
    meal: NutritionMeal;
    kcal: number;
    loggedAtMs: number;
    /** Optional macro grams — additive; absent entries parse identically. */
    proteinG?: number | undefined;
    carbsG?: number | undefined;
    fatG?: number | undefined;
  };
}

export type Event =
  | GenesisEvent
  | PromiseEvent
  | ResolvePromiseEvent
  | RecurringPromiseEvent
  | AmendPromiseEvent
  | BranchPromiseEvent
  | ElementChosenEvent
  | CalibrationDefaultEvent
  | ConsentGrantedEvent
  | ConsentDeclinedEvent
  | ConsentRevokedEvent
  | ArchetypeChosenEvent
  | SpellsChosenEvent
  | ToolsSelectedEvent
  | FeaturesSelectedEvent
  | SyncWindowOpenedEvent
  | SyncEngagedAutoEvent
  | SyncMissedAutoEvent
  | VitalSparklineEvent
  | SoulMemorySurfaceEvent
  | CalendarBlockEvent
  | BiometricSampleEvent
  | NutritionLogEvent;
export type EventWithoutHash<T extends Event = Event> = Omit<T, 'hash'>;
