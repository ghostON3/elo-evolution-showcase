/**
 * Branded scalar types — zero-cost type safety; plain strings at runtime.
 */
export type UserId = string & { readonly __brand: 'UserId' };
export type EventId = string & { readonly __brand: 'EventId' };
export type EventHash = string & { readonly __brand: 'EventHash' };

/**
 * Every event on the chain shares this envelope.
 * `prevHash` links backward; `hash` covers the whole envelope including prevHash.
 */
export interface BaseEvent {
  readonly type: string;
  readonly id: EventId;
  readonly userId: UserId;
  readonly timestamp: number;
  readonly prevHash: EventHash | null;
  readonly hash: EventHash;
}

export type EventWithoutHash<T extends BaseEvent> = Omit<T, 'hash'>;

// ── Event kinds ──────────────────────────────────────────────────────────────

export interface GenesisEvent extends BaseEvent {
  readonly type: 'genesis';
  readonly payload: { publicKey: string };
}

export type Intensity = 'ghost' | 'chill' | 'default' | 'focused' | 'tryhard' | 'paranoid';
export type Outcome = 'met' | 'missed' | 'partial';

export interface PromiseEvent extends BaseEvent {
  readonly type: 'promise';
  readonly payload: {
    promiseId: string;
    title: string;
    intensity: Intensity;
    deadline: number;
  };
}

export interface ResolvePromiseEvent extends BaseEvent {
  readonly type: 'resolve_promise';
  readonly payload: {
    promiseId: string;
    outcome: Outcome;
  };
}

export type Event = GenesisEvent | PromiseEvent | ResolvePromiseEvent;
