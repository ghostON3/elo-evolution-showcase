/**
 * The truthkeeper canary.
 *
 * Genesis → PROMISE → RESOLVE → replay → verify → tamper → assert verify fails.
 *
 * If this test ever goes red, the chain integrity guarantee is broken and
 * nothing else in the system matters until it is green again. Source:
 * docs/decisions/architecture-locks.md § "First vertical slice".
 */
import { describe, expect, it } from 'vitest';
import { chain, verifyChain } from '../chain';
import { replay } from '../reducer';
import type {
  Event,
  EventHash,
  EventId,
  GenesisEvent,
  PromiseEvent,
  ResolvePromiseEvent,
  UserId,
} from '../types';

describe('truthkeeper canary (First vertical slice per architecture-locks.md)', () => {
  it('genesis → promise → resolve → replay → verify → tamper → fail', () => {
    const userId = 'test-user' as UserId;

    // 1. Genesis event
    const genesis = chain<GenesisEvent>(null, {
      type: 'genesis',
      id: 'evt-001' as EventId,
      userId,
      timestamp: 1000,
      payload: { publicKey: 'pubkey-test' },
    });

    // 2. PROMISE chained from genesis
    const promiseEvent = chain<PromiseEvent>(genesis, {
      type: 'promise',
      id: 'evt-002' as EventId,
      userId,
      timestamp: 2000,
      payload: {
        promiseId: 'p-001',
        title: 'ship the canary',
        intensity: 'tryhard',
        deadline: 3000,
      },
    });

    // 3. RESOLVE_PROMISE chained from promise
    const resolveEvent = chain<ResolvePromiseEvent>(promiseEvent, {
      type: 'resolve_promise',
      id: 'evt-003' as EventId,
      userId,
      timestamp: 4000,
      payload: { promiseId: 'p-001', outcome: 'met' },
    });

    const events: Event[] = [genesis, promiseEvent, resolveEvent];

    // 4. Replay all three through the reducer
    const state = replay(events);
    expect(state.initialized).toBe(true);
    expect(state.elo).toBe(1520); // STARTING_ELO 1500 + tryhard.met 20
    expect(state.promises.get('p-001')?.status).toBe('resolved');
    expect(state.promises.get('p-001')?.intensity).toBe('tryhard');

    // 5. Verify the chain
    const verified = verifyChain(events);
    expect(verified.valid).toBe(true);

    // 6. Tamper with the middle event's payload (change intensity)
    const tamperedPromise: PromiseEvent = {
      ...promiseEvent,
      payload: { ...promiseEvent.payload, intensity: 'paranoid' },
    };
    const tampered: Event[] = [genesis, tamperedPromise, resolveEvent];

    // 7. Re-verify the chain — must fail at index 1
    const reverified = verifyChain(tampered);
    expect(reverified.valid).toBe(false);
    expect(reverified.failedAt).toBe(1);
    expect(reverified.reason).toBe('hash mismatch (tamper detected)');
  });

  it('detects prevHash break (linkage tamper)', () => {
    const userId = 'test-user' as UserId;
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
        title: 'linked',
        intensity: 'ghost',
        deadline: 3000,
      },
    });

    // Tamper with the linkage (prevHash) on the second event without
    // recomputing the hash. verifyChain must catch this at index 1.
    const linkBroken: PromiseEvent = { ...promiseEvent, prevHash: 'wrong-prev-hash' as EventHash };
    const result = verifyChain([genesis, linkBroken]);
    expect(result.valid).toBe(false);
    expect(result.failedAt).toBe(1);
    // prevHash mismatch is checked first; hash recomputation would also fail.
    expect(result.reason).toBe('prevHash mismatch');
  });
});
