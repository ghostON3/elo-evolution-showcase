import type { Event, Intensity, Outcome } from './types';

// ── Elo constants ─────────────────────────────────────────────────────────────

const STARTING_ELO = 1500;

const INTENSITY_DELTA: Record<Intensity, Record<Outcome, number>> = {
  ghost:    { met:  2, partial:  1, missed: -1 },
  chill:    { met:  5, partial:  2, missed: -2 },
  default:  { met: 10, partial:  4, missed: -5 },
  focused:  { met: 15, partial:  6, missed: -8 },
  tryhard:  { met: 20, partial:  8, missed: -12 },
  paranoid: { met: 30, partial: 12, missed: -20 },
};

// ── Domain state ──────────────────────────────────────────────────────────────

export interface PromiseRecord {
  id: string;
  title: string;
  intensity: Intensity;
  deadline: number;
  status: 'open' | 'resolved';
  outcome?: Outcome;
}

export interface DomainState {
  initialized: boolean;
  elo: number;
  promises: Map<string, PromiseRecord>;
}

const INITIAL: DomainState = {
  initialized: false,
  elo: STARTING_ELO,
  promises: new Map(),
};

// ── Reducer ───────────────────────────────────────────────────────────────────

function applyEvent(state: DomainState, event: Event): DomainState {
  switch (event.type) {
    case 'genesis':
      return { ...state, initialized: true };

    case 'promise': {
      const { promiseId, title, intensity, deadline } = event.payload;
      const next = new Map(state.promises);
      next.set(promiseId, { id: promiseId, title, intensity, deadline, status: 'open' });
      return { ...state, promises: next };
    }

    case 'resolve_promise': {
      const { promiseId, outcome } = event.payload;
      const existing = state.promises.get(promiseId);
      if (!existing) return state;
      const delta = INTENSITY_DELTA[existing.intensity][outcome];
      const next = new Map(state.promises);
      next.set(promiseId, { ...existing, status: 'resolved', outcome });
      return { ...state, elo: state.elo + delta, promises: next };
    }

    default:
      return state;
  }
}

/** Deterministic: same events → same state, always. No hidden state. */
export function replay(events: Event[]): DomainState {
  return events.reduce(applyEvent, INITIAL);
}
