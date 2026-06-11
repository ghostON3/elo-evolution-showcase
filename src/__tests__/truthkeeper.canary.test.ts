/**
 * The truthkeeper canary.
 *
 * Genesis → PROMISE → RESOLVE → replay → verify → tamper → assert verify fails.
 *
 * This is the first vertical slice of elo-evolution.
 * If this test ever goes red, the chain integrity guarantee is broken and
 * nothing else in the system matters until it is green again.
 *
 * Source: architecture-locks.md § "First vertical slice"
 */

import { describe, expect, it } from 'vitest';
import { chain, verifyChain } from '../core/chain';
import { replay } from '../core/reducer';
import type {
  EventHash,
  EventId,
  GenesisEvent,
  PromiseEvent,
  ResolvePromiseEvent,
  UserId,
} from '../core/types';

describe('truthkeeper canary — first vertical slice', () => {
  it('genesis → promise → resolve → replay → verify → tamper → fail', () => {
    const userId = 'ghost' as UserId;

    // ── Step 1: genesis ──────────────────────────────────────────────────────
    const genesis = chain<GenesisEvent>(null, {
      type: 'genesis',
      id: 'evt-001' as EventId,
      userId,
      timestamp: 1_000,
      payload: { publicKey: 'ed25519:abc123' },
    });
    expect(genesis.prevHash).toBeNull();
    expect(genesis.hash).toBeTruthy();

    // ── Step 2: promise ──────────────────────────────────────────────────────
    const promiseEvent = chain<PromiseEvent>(genesis, {
      type: 'promise',
      id: 'evt-002' as EventId,
      userId,
      timestamp: 2_000,
      payload: {
        promiseId: 'p-001',
        title: 'ship the truthkeeper canary',
        intensity: 'tryhard',
        deadline: 3_000,
      },
    });
    expect(promiseEvent.prevHash).toBe(genesis.hash);

    // ── Step 3: resolve ──────────────────────────────────────────────────────
    const resolveEvent = chain<ResolvePromiseEvent>(promiseEvent, {
      type: 'resolve_promise',
      id: 'evt-003' as EventId,
      userId,
      timestamp: 4_000,
      payload: { promiseId: 'p-001', outcome: 'met' },
    });
    expect(resolveEvent.prevHash).toBe(promiseEvent.hash);

    const events = [genesis, promiseEvent, resolveEvent];

    // ── Step 4: replay ───────────────────────────────────────────────────────
    const state = replay(events);
    expect(state.initialized).toBe(true);
    expect(state.elo).toBe(1520); // 1500 + tryhard.met(+20)
    expect(state.promises.get('p-001')?.status).toBe('resolved');
    expect(state.promises.get('p-001')?.outcome).toBe('met');

    // ── Step 5: verify ───────────────────────────────────────────────────────
    const result = verifyChain(events);
    expect(result.valid).toBe(true);

    // ── Step 6: tamper (payload mutation) ────────────────────────────────────
    const tamperedPromise: PromiseEvent = {
      ...promiseEvent,
      payload: { ...promiseEvent.payload, intensity: 'paranoid' }, // escalated post-hoc
    };
    const tampered = [genesis, tamperedPromise, resolveEvent];

    // ── Step 7: assert tamper is detected ────────────────────────────────────
    const reverified = verifyChain(tampered);
    expect(reverified.valid).toBe(false);
    expect(reverified.failedAt).toBe(1);
    expect(reverified.reason).toBe('hash mismatch (tamper detected)');
  });

  it('detects prevHash linkage break', () => {
    const userId = 'ghost' as UserId;
    const genesis = chain<GenesisEvent>(null, {
      type: 'genesis',
      id: 'evt-001' as EventId,
      userId,
      timestamp: 1_000,
      payload: { publicKey: 'ed25519:abc123' },
    });
    const promiseEvent = chain<PromiseEvent>(genesis, {
      type: 'promise',
      id: 'evt-002' as EventId,
      userId,
      timestamp: 2_000,
      payload: {
        promiseId: 'p-001',
        title: 'linked event',
        intensity: 'ghost',
        deadline: 3_000,
      },
    });

    const linkBroken: PromiseEvent = {
      ...promiseEvent,
      prevHash: 'badc0de-not-the-real-prev' as EventHash,
    };

    const result = verifyChain([genesis, linkBroken]);
    expect(result.valid).toBe(false);
    expect(result.failedAt).toBe(1);
    expect(result.reason).toBe('prevHash mismatch');
  });

  it('empty chain is valid (genesis-less edge case)', () => {
    expect(verifyChain([])).toEqual({ valid: true });
  });

  it('single genesis event is self-consistent', () => {
    const genesis = chain<GenesisEvent>(null, {
      type: 'genesis',
      id: 'evt-001' as EventId,
      userId: 'ghost' as UserId,
      timestamp: 1_000,
      payload: { publicKey: 'ed25519:abc123' },
    });
    expect(verifyChain([genesis])).toEqual({ valid: true });
  });
});
