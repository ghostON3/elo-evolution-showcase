import { STARTING_ELO, clampElo, eloDelta } from './elo';
import type { Event, Intensity, RecurringCadence } from './types';

export interface PromiseRecord {
  intensity: Intensity;
  title: string;
  status: 'open' | 'resolved';
}

export interface RecurringTemplate {
  cadence: RecurringCadence;
  deadlineHourUtc: number;
  anchorMs: number;
  intensity: Intensity;
  title: string;
  /** Event timestamp at which the template was registered. Materialization
   * never produces instances with deadline strictly before this timestamp. */
  registeredAt: number;
  /** FE §50 v2 — instances per ISO week for cadence === 'weekly-flex'.
   * Undefined for 'daily' / 'weekly' templates (additive: old templates
   * deserialize identically). Materializer reads this only on the flex path. */
  flexCount?: number | undefined;
}

export interface StreakState {
  current: number;
  best: number;
}

export interface State {
  elo: number;
  promises: Map<string, PromiseRecord>;
  recurringTemplates: Map<string, RecurringTemplate>;
  /** Timestamp of the most recently reduced event. Used as the lower bound of
   * the materialization window for the next event. */
  lastEventTs: number;
  initialized: boolean;
  /** Number of events applied so far. -1 before any event has been reduced.
   * Increments by 1 on every `reduce` call regardless of whether the event
   * mutated other fields (no-op cases still advance). FE §41 v2 — consumers
   * (e.g. time-travel scrubber) read this to know how far through the log
   * the state is. NOT an event payload field. */
  appliedIndex: number;
  /** FE §45 v0 — consecutive successful resolves. `current` increments on
   * resolve_promise outcomes 'met' | 'exceeded' and resets to 0 on
   * 'missed' | 'partial'. `best` tracks the highest `current` ever seen.
   * Single per-user app, so a single object is sufficient (no Map keyed by
   * userId). Genesis resets both to 0. Pure derivation, not on disk. */
  streak: StreakState;
}

export function initialState(): State {
  return {
    elo: 0,
    promises: new Map(),
    recurringTemplates: new Map(),
    lastEventTs: 0,
    initialized: false,
    appliedIndex: -1,
    streak: { current: 0, best: 0 },
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** First deadline at-or-after the template's anchor for daily/weekly cadence. */
function firstDeadline(template: RecurringTemplate): number {
  const anchorDate = new Date(template.anchorMs);
  const anchorDayUtc = Date.UTC(
    anchorDate.getUTCFullYear(),
    anchorDate.getUTCMonth(),
    anchorDate.getUTCDate(),
    template.deadlineHourUtc,
    0,
    0,
    0,
  );
  if (anchorDayUtc >= template.anchorMs) return anchorDayUtc;
  // Anchor is past the deadline hour for that day; jump to next instance.
  return anchorDayUtc + (template.cadence === 'weekly' ? 7 * DAY_MS : DAY_MS);
}

/** FE §50 v2 — deterministic spread for weekly-flex.
 *
 * For N instances per ISO week, return the 1-indexed days of the week
 * (1=Monday … 7=Sunday) at which instances materialize. The rule is:
 *
 *     days[i] = round(((i + 1) * 7) / (N + 1))   for i in [0, N)
 *
 * This places N points evenly inside (0, 7], biased to the middle of the
 * week for low N. Yields:
 *   N=1 → [4]               (Thursday — mid-week)
 *   N=2 → [2, 5]
 *   N=3 → [2, 4, 5]
 *   N=4 → [1, 3, 4, 6]
 *   N=5 → [1, 2, 4, 5, 6]
 *   N=6 → [1, 2, 3, 4, 5, 6]
 *   N=7 → [1, 2, 3, 4, 5, 6, 7]  (special-cased: formula collides for N=7)
 *
 * Pure, deterministic, no clock — safe for replay. */
function flexDaysOfWeek(n: number): number[] {
  // N=7 is the every-day case — formula above would collide one day; just
  // emit Mon..Sun.
  if (n >= 7) return [1, 2, 3, 4, 5, 6, 7];
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    out.push(Math.round(((i + 1) * 7) / (n + 1)));
  }
  return out;
}

/** Monday 00:00 UTC of the ISO week containing `ts`. */
function isoWeekStartUtc(ts: number): number {
  const d = new Date(ts);
  const dayUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0);
  // getUTCDay: 0=Sun, 1=Mon, ..., 6=Sat. ISO week starts Monday.
  const dow = new Date(dayUtc).getUTCDay();
  const daysSinceMonday = (dow + 6) % 7; // Mon→0, Tue→1, ..., Sun→6
  return dayUtc - daysSinceMonday * DAY_MS;
}

/** Materialize all virtual instances for a single template whose deadlines
 * fall within (windowStartExclusive, windowEndInclusive], skipping any
 * instances earlier than `template.registeredAt`. Mutates `target`. */
function materializeTemplate(
  templateId: string,
  template: RecurringTemplate,
  windowStartExclusive: number,
  windowEndInclusive: number,
  target: Map<string, PromiseRecord>,
): void {
  if (windowEndInclusive <= windowStartExclusive) return;
  const lowerBound = Math.max(windowStartExclusive, template.registeredAt - 1);

  if (template.cadence === 'weekly-flex') {
    // FE §50 v2 — N instances per ISO week, evenly spread (see flexDaysOfWeek).
    // Iterate ISO weeks intersecting the window; for each week, emit
    // flexCount instances at deadlineHourUtc on the chosen days. flexCount
    // is guaranteed by schema refine() to be 1..7 when cadence is flex.
    const n = template.flexCount;
    if (n === undefined || n < 1) return; // defensive — schema rejects this
    const days = flexDaysOfWeek(n);
    // Anchor week: clamp lowerBound to anchor's week-start so we don't
    // generate weeks before the template existed.
    const startWeek = isoWeekStartUtc(Math.max(lowerBound + 1, template.anchorMs));
    const endWeek = isoWeekStartUtc(windowEndInclusive);
    for (let weekStart = startWeek; weekStart <= endWeek; weekStart += 7 * DAY_MS) {
      for (const day of days) {
        // day is 1..7 (Mon..Sun). Compute instance ts at deadlineHourUtc.
        const instance = weekStart + (day - 1) * DAY_MS + template.deadlineHourUtc * 60 * 60 * 1000;
        if (instance <= lowerBound) continue;
        if (instance > windowEndInclusive) continue;
        if (instance < template.registeredAt) continue;
        const id = `${templateId}@${instance}`;
        if (!target.has(id)) {
          target.set(id, {
            intensity: template.intensity,
            title: template.title,
            status: 'open',
          });
        }
      }
    }
    return;
  }

  const step = template.cadence === 'weekly' ? 7 * DAY_MS : DAY_MS;
  let cursor = firstDeadline(template);
  if (cursor <= lowerBound) {
    const skip = Math.floor((lowerBound - cursor) / step) + 1;
    cursor += skip * step;
  }
  while (cursor <= windowEndInclusive) {
    const id = `${templateId}@${cursor}`;
    if (!target.has(id)) {
      target.set(id, {
        intensity: template.intensity,
        title: template.title,
        status: 'open',
      });
    }
    cursor += step;
  }
}

/** Materialize every registered template's instances into `state.promises`
 * for the window (state.lastEventTs, uptoMs]. Mutates the state's promises
 * Map in place — see REDUCER OWNERSHIP CONTRACT below. `state.lastEventTs`
 * is NOT advanced here; the calling event handler advances it. */
function materializeUpTo(state: State, uptoMs: number): void {
  if (state.recurringTemplates.size === 0) return;
  if (uptoMs <= state.lastEventTs) return;
  for (const [tplId, tpl] of state.recurringTemplates) {
    materializeTemplate(tplId, tpl, state.lastEventTs, uptoMs, state.promises);
  }
}

/**
 * REDUCER OWNERSHIP CONTRACT (T27 — 2026-05-19)
 *
 * `reduce(state, event)` MUTATES `state.promises` and
 * `state.recurringTemplates` Maps in place, then returns a fresh outer state
 * object. The caller MUST NOT hold a reference to the old state's Maps after
 * passing it in — semantically, ownership of those Maps transfers to the new
 * returned state.
 *
 * Why: cloning the promises Map on every event was O(N) per event → O(N²)
 * overall replay. Measured ~2200ms for 10k events. In-place mutation gives
 * true O(N) replay. Pre-T27 callers (audited 2026-05-19) all follow the
 * `state = reduce(state, e)` overwrite pattern — none observe intermediate
 * states. Time-travel scrubber (`replayUpTo`) rebuilds from `initialState()`
 * each call so it never holds a stale Map reference either.
 *
 * The outer state object IS new each call (so `state !== prev`), preserving
 * referential equality semantics for change detection. Only the Maps are
 * reused. The no-op branches inside `reduceInner` (`return state`) return the
 * input object as-is; the outer `reduce` wrapper shallow-copies on that path
 * (`inner === state`) so this guarantee holds for EVERY event — including
 * events before genesis, amend/branch on a missing promise, and neutral
 * captures — and so `reduce` never mutates the caller's retained state.
 */
export function reduce(state: State, event: Event): State {
  const inner = reduceInner(state, event);
  // §41 v2 — every event advances appliedIndex, even when the inner reducer
  // returned a no-op (e.g. amend on resolved, branch with missing parent,
  // any event before genesis). Index counts events seen, not state mutations.
  //
  // The no-op branches (`if (!state.initialized) return state;`) return the
  // SAME object that was passed in. Stamping appliedIndex onto it directly
  // would (a) violate the T27 contract that the outer object is fresh each
  // call — `prev !== next` is what change-detection consumers (React useMemo,
  // time-travel scrubber) rely on — and (b) silently mutate the CALLER's
  // retained state, which corrupts any consumer that reuses a prior state
  // across calls. When `inner === state` we therefore shallow-copy first; the
  // Maps are still shared by reference per the ownership contract (cheap), only
  // the outer wrapper is new. Mutating-event branches already returned a fresh
  // `{ ...state }`, so the common path takes the no-copy branch.
  const next = inner === state ? { ...inner } : inner;
  next.appliedIndex = state.appliedIndex + 1;
  return next;
}

function reduceInner(state: State, event: Event): State {
  switch (event.type) {
    case 'genesis':
      // Genesis always starts from a clean slate. We allocate fresh Maps
      // here rather than clearing in place — genesis is the one event that
      // discards prior accumulated state entirely, so allocation is cheap
      // relative to the semantic break.
      return {
        elo: STARTING_ELO,
        promises: new Map(),
        recurringTemplates: new Map(),
        lastEventTs: event.timestamp,
        initialized: true,
        appliedIndex: state.appliedIndex,
        streak: { current: 0, best: 0 },
      };

    case 'promise': {
      if (!state.initialized) return state;
      materializeUpTo(state, event.timestamp);
      state.promises.set(event.payload.promiseId, {
        intensity: event.payload.intensity,
        title: event.payload.title,
        status: 'open',
      });
      return { ...state, lastEventTs: event.timestamp };
    }

    case 'resolve_promise': {
      if (!state.initialized) return state;
      materializeUpTo(state, event.timestamp);
      const record = state.promises.get(event.payload.promiseId);
      if (!record || record.status === 'resolved') {
        // No-op path: missing record OR already resolved. Streak unchanged
        // here (FE §45 v0 — no double-count on duplicate resolves).
        return { ...state, lastEventTs: event.timestamp };
      }
      const delta = eloDelta(record.intensity, event.payload.outcome);
      state.promises.set(event.payload.promiseId, { ...record, status: 'resolved' });
      // FE §45 v0 — streak update on actual resolve (not the no-op branch).
      const success = event.payload.outcome === 'met' || event.payload.outcome === 'exceeded';
      const nextCurrent = success ? state.streak.current + 1 : 0;
      const nextBest = Math.max(nextCurrent, state.streak.best);
      return {
        ...state,
        // #1055 — score sanity bounds: master Elo must never escape 0..3000.
        // A pathological miss streak floors at 0; an exceed run caps at 3000.
        elo: clampElo(state.elo + delta),
        lastEventTs: event.timestamp,
        streak: { current: nextCurrent, best: nextBest },
      };
    }

    case 'recurring_promise': {
      if (!state.initialized) return state;
      // Materialize any instances owed by previously-registered templates up
      // to (but not past) this event's timestamp, then register the new
      // template. The new template never materializes earlier than its
      // registration timestamp.
      materializeUpTo(state, event.timestamp);
      state.recurringTemplates.set(event.payload.promiseId, {
        cadence: event.payload.cadence,
        deadlineHourUtc: event.payload.deadlineHourUtc,
        anchorMs: event.payload.anchorMs,
        intensity: event.payload.intensity,
        title: event.payload.title,
        registeredAt: event.timestamp,
        // FE §50 v2 — only meaningful for cadence === 'weekly-flex'; undefined
        // for 'daily' / 'weekly' (additive — old events lack the field).
        flexCount: event.payload.flexCount,
      });
      return { ...state, lastEventTs: event.timestamp };
    }

    case 'amend_promise': {
      if (!state.initialized) return state;
      materializeUpTo(state, event.timestamp);
      const record = state.promises.get(event.payload.promiseId);
      if (!record || record.status === 'resolved') {
        // Amend on missing promise OR already-resolved promise is a no-op.
        // Events on disk are immutable; replay-time semantics decide. Still
        // advance lastEventTs so subsequent materialization has the right
        // window lower bound.
        return { ...state, lastEventTs: event.timestamp };
      }
      state.promises.set(event.payload.promiseId, {
        ...record,
        intensity: event.payload.intensity ?? record.intensity,
        title: event.payload.title ?? record.title,
      });
      return { ...state, lastEventTs: event.timestamp };
    }

    case 'branch_promise': {
      if (!state.initialized) return state;
      // FE §42 v0 — branching creates a NEW child promise referencing a
      // parent. If the parent is missing the event is a no-op (replay-
      // determinism: events are immutable on disk; we still advance
      // lastEventTs). If the parent is resolved we still create the child;
      // resolution does not block branching. Parent record is never
      // mutated — child stands alongside it as an independent open promise.
      materializeUpTo(state, event.timestamp);
      const parent = state.promises.get(event.payload.parentPromiseId);
      if (!parent) {
        return { ...state, lastEventTs: event.timestamp };
      }
      state.promises.set(event.payload.promiseId, {
        intensity: event.payload.intensity,
        title: event.payload.title,
        status: 'open',
      });
      return { ...state, lastEventTs: event.timestamp };
    }

    // §85 / §87 / §88 — onboarding metadata events. They live on the chain
    // (so settings can replay them and so an exporter can prove the user
    // consented at time T), but they do not mutate Elo, promises, recurring
    // templates, or streaks. Reducer advances `lastEventTs` only; the outer
    // `reduce` wrapper advances `appliedIndex` for every event.
    case 'element_chosen':
    case 'calibration_default':
    case 'consent_granted':
    case 'consent_declined':
    case 'consent_revoked':
    case 'archetype_chosen':
    case 'spells_chosen':
    case 'tools_selected':
    case 'features_selected':
    case 'vital_sparkline': {
      if (!state.initialized) return state;
      return { ...state, lastEventTs: event.timestamp };
    }

    // POC A — sync-window transition events. Pure markers on the log: no
    // Elo movement, no promise mutation, no streak change. They exist so the
    // HUD overlay subscriber and downstream readiness % computation can read
    // them off the spine. Reducer advances `lastEventTs` only; `appliedIndex`
    // is bumped by the outer `reduce` wrapper.
    // POC C §6 — `soul_memory_surface` is a passive historical record
    // emitted by the surfacer worker. It must not move Elo, open/close
    // promises, or touch recurring templates. The domain-state reducer
    // (separate slice) handles the drawer rollup; here we only advance
    // `lastEventTs`.
    case 'sync_window_opened':
    case 'sync_engaged_auto':
    case 'sync_missed_auto':
    case 'soul_memory_surface': {
      if (!state.initialized) return state;
      return { ...state, lastEventTs: event.timestamp };
    }

    // Six-signal capture pipeline (#2 / #304 / #535). calendar_block,
    // biometric_sample, and nutrition_log are pure captured observations:
    // they ride the chain so replay determinism holds, but the reducer does
    // NOT move Elo, open/close promises, touch recurring templates, or change
    // streaks (no Elo movement in v0). Like vital_sparkline, the reducer only
    // advances `lastEventTs`; the outer `reduce` wrapper bumps `appliedIndex`.
    case 'calendar_block':
    case 'biometric_sample':
    case 'nutrition_log': {
      if (!state.initialized) return state;
      return { ...state, lastEventTs: event.timestamp };
    }
  }
}

export function replay(events: readonly Event[]): State {
  let state = initialState();
  for (const event of events) {
    state = reduce(state, event);
  }
  return state;
}

/** Resume replay from an already-reduced state, applying only the supplied
 * delta events. Useful with a snapshot cache: retrieve the cached state +
 * lastPosition, fetch events with position > lastPosition, then call
 * replayFrom(snapshot.state, deltaEvents) instead of replaying the full log.
 *
 * NOTE: per the T27 ownership contract, the supplied `priorState`'s Maps
 * will be mutated. Pass a fresh deserialization or a deep copy if the caller
 * intends to keep the original snapshot intact. */
export function replayFrom(priorState: State, events: Event[]): State {
  return events.reduce(reduce, priorState);
}

/** Replay events[0..index] inclusive. Returns initialState() if index < 0.
 * If index >= events.length, clamps to events.length - 1 (full replay).
 * FE §41 v2 — consumed by time-travel scrubber. Each call rebuilds from
 * a fresh initialState() — no shared mutable state across calls. */
export function replayUpTo(events: Event[], index: number): State {
  if (index < 0) return initialState();
  const upper = Math.min(index, events.length - 1);
  let state = initialState();
  for (let i = 0; i <= upper; i++) {
    // biome-ignore lint/style/noNonNullAssertion: value is guaranteed by iteration over own keys/structure
    state = reduce(state, events[i]!);
  }
  return state;
}
