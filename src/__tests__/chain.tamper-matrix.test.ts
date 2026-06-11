/**
 * Tamper matrix for `verifyChain` (chain.ts).
 *
 * The canary proves the happy path + two tampers; this file is the exhaustive
 * adversary. Every row asserts that a specific mutation flips the chain to
 * `{ valid: false }` and reports the correct `failedAt` index. Plus a
 * key-order-independence proof: the same logical event with object keys in a
 * different insertion order produces the SAME hash and verifies.
 */
import { describe, expect, it } from 'vitest';
import { chain, verifyChain } from '../chain';
import type {
  EventHash,
  EventId,
  GenesisEvent,
  PromiseEvent,
  ResolvePromiseEvent,
  UserId,
} from '../types';

const userId = 'tamper-user' as UserId;

function buildChain(): [GenesisEvent, PromiseEvent, ResolvePromiseEvent] {
  const genesis = chain<GenesisEvent>(null, {
    type: 'genesis',
    id: 'evt-001' as EventId,
    userId,
    timestamp: 1000,
    payload: { publicKey: 'pubkey-test' },
  });
  const promiseEvent = chain<PromiseEvent>(genesis, {
    type: 'promise',
    id: 'evt-002' as EventId,
    userId,
    timestamp: 2000,
    payload: {
      promiseId: 'p-001',
      title: 'tamper target',
      intensity: 'tryhard',
      deadline: 3000,
    },
  });
  const resolveEvent = chain<ResolvePromiseEvent>(promiseEvent, {
    type: 'resolve_promise',
    id: 'evt-003' as EventId,
    userId,
    timestamp: 4000,
    payload: { promiseId: 'p-001', outcome: 'met' },
  });
  return [genesis, promiseEvent, resolveEvent];
}

describe('verifyChain — tamper matrix', () => {
  it('a pristine chain verifies', () => {
    const [g, p, r] = buildChain();
    expect(verifyChain([g, p, r])).toEqual({ valid: true });
  });

  it('REORDER two events → invalid (linkage breaks)', () => {
    const [g, p, r] = buildChain();
    // swap promise and resolve: resolve now sits at index 1 but its prevHash
    // points at the promise (which is now at index 2) → prevHash mismatch.
    const result = verifyChain([g, r, p]);
    expect(result.valid).toBe(false);
    expect(result.failedAt).toBe(1);
    expect(result.reason).toBe('prevHash mismatch');
  });

  it('DEEP-MUTATE a payload field → invalid at the mutated event', () => {
    const [g, p, r] = buildChain();
    const mutated: PromiseEvent = {
      ...p,
      payload: { ...p.payload, deadline: 9999 },
    };
    const result = verifyChain([g, mutated, r]);
    expect(result.valid).toBe(false);
    expect(result.failedAt).toBe(1);
    expect(result.reason).toBe('hash mismatch (tamper detected)');
  });

  it('ADD a field to a payload → invalid at the event', () => {
    const [g, p, r] = buildChain();
    const withExtra: PromiseEvent = {
      ...p,
      payload: { ...p.payload, domain: 'fitness' }, // new optional field, hash not recomputed
    };
    const result = verifyChain([g, withExtra, r]);
    expect(result.valid).toBe(false);
    expect(result.failedAt).toBe(1);
    expect(result.reason).toBe('hash mismatch (tamper detected)');
  });

  it('REMOVE a field from a payload → invalid at the event', () => {
    const [g, p, r] = buildChain();
    const { deadline: _drop, ...rest } = p.payload;
    const stripped = { ...p, payload: rest } as unknown as PromiseEvent;
    const result = verifyChain([g, stripped, r]);
    expect(result.valid).toBe(false);
    expect(result.failedAt).toBe(1);
    expect(result.reason).toBe('hash mismatch (tamper detected)');
  });

  it('OVERWRITE a middle event hash → invalid at that event (own hash mismatch caught first)', () => {
    const [g, p, r] = buildChain();
    // Forge the promise's stored hash. verifyChain checks events in order: at
    // index 1 the prevHash (→ genesis) still matches, but the recomputed
    // hash-of-rest no longer equals the forged stored hash → caught at index 1,
    // BEFORE the downstream prevHash linkage at index 2 is ever reached. The
    // forge is detected as close to the tamper as possible.
    const forged: PromiseEvent = { ...p, hash: 'deadbeef'.repeat(8) as EventHash };
    const result = verifyChain([g, forged, r]);
    expect(result.valid).toBe(false);
    expect(result.failedAt).toBe(1);
    expect(result.reason).toBe('hash mismatch (tamper detected)');
  });

  it('OVERWRITE the tail hash → invalid at that event (own hash mismatch)', () => {
    const [g, p, r] = buildChain();
    const forgedTail: ResolvePromiseEvent = { ...r, hash: 'deadbeef'.repeat(8) as EventHash };
    const result = verifyChain([g, p, forgedTail]);
    expect(result.valid).toBe(false);
    expect(result.failedAt).toBe(2);
    expect(result.reason).toBe('hash mismatch (tamper detected)');
  });

  it('BREAK a prevHash link → invalid at the relinked event', () => {
    const [g, p, r] = buildChain();
    const linkBroken: PromiseEvent = { ...p, prevHash: 'wrong-prev'.padEnd(64, '0') as EventHash };
    const result = verifyChain([g, linkBroken, r]);
    expect(result.valid).toBe(false);
    expect(result.failedAt).toBe(1);
    expect(result.reason).toBe('prevHash mismatch');
  });

  it('genesis prevHash must be null — a non-null genesis prevHash is rejected', () => {
    const [g, p, r] = buildChain();
    const badGenesis = { ...g, prevHash: 'not-null'.padEnd(64, '0') } as unknown as GenesisEvent;
    const result = verifyChain([badGenesis, p, r]);
    expect(result.valid).toBe(false);
    expect(result.failedAt).toBe(0);
    expect(result.reason).toBe('prevHash mismatch');
  });
});

describe('verifyChain — key-order independence', () => {
  it('the same logical event with keys in different insertion order has the SAME hash', () => {
    // Two genesis events whose top-level keys + payload keys are inserted in
    // different orders. canonicalize sorts keys, so chain() must produce an
    // identical hash, and a chain built from the reordered event must verify.
    const ordered = chain<GenesisEvent>(null, {
      type: 'genesis',
      id: 'evt-001' as EventId,
      userId,
      timestamp: 1000,
      payload: { publicKey: 'pubkey-test' },
    });

    // Same fields, keys inserted in a deliberately scrambled order.
    const scrambled = chain<GenesisEvent>(null, {
      payload: { publicKey: 'pubkey-test' },
      timestamp: 1000,
      userId,
      id: 'evt-001' as EventId,
      type: 'genesis',
    } as Omit<GenesisEvent, 'hash' | 'prevHash'>);

    expect(scrambled.hash).toBe(ordered.hash);
    expect(scrambled.prevHash).toBe(ordered.prevHash);

    // And a downstream event chained off the scrambled genesis verifies against
    // a chain built off the ordered genesis — proving hash identity end-to-end.
    const promiseOffScrambled = chain<PromiseEvent>(scrambled, {
      type: 'promise',
      id: 'evt-002' as EventId,
      userId,
      timestamp: 2000,
      payload: { promiseId: 'p-001', title: 't', intensity: 'zen', deadline: 3000 },
    });
    expect(verifyChain([ordered, promiseOffScrambled]).valid).toBe(true);
  });

  it('an undefined optional field does NOT change the hash (schema additive law)', () => {
    // PromiseEvent.payload.domain is `domain?: string | undefined`. An event
    // that sets it explicitly to `undefined` must hash identically to one that
    // omits it — otherwise replaying the same logical promise off two surfaces
    // would forge a tamper.
    const without = chain<PromiseEvent>(null, {
      type: 'promise',
      id: 'evt-002' as EventId,
      userId,
      timestamp: 2000,
      payload: { promiseId: 'p-001', title: 't', intensity: 'zen', deadline: 3000 },
    } as Omit<PromiseEvent, 'hash' | 'prevHash'>);

    const withUndef = chain<PromiseEvent>(null, {
      type: 'promise',
      id: 'evt-002' as EventId,
      userId,
      timestamp: 2000,
      payload: {
        promiseId: 'p-001',
        title: 't',
        intensity: 'zen',
        deadline: 3000,
        domain: undefined,
      },
    });

    expect(withUndef.hash).toBe(without.hash);
  });
});
