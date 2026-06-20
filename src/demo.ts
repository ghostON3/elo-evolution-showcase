/**
 * Runnable showcase demo — the truthkeeper canary as a live CLI.
 *
 * Run it:
 *   npm run demo
 *
 * It builds a real event chain (genesis → promise → resolve), replays it
 * through the pure reducer to derive Elo state, verifies the hash-chain,
 * then tampers with one event and proves verification catches it.
 *
 * This is the capability — event log → reducer → derived state → tamper proof —
 * exercised end-to-end with observable output, not just asserted in a test.
 */

import { chain, verifyChain } from './core/chain';
import { replay } from './core/reducer';
import type {
  EventHash,
  EventId,
  GenesisEvent,
  PromiseEvent,
  ResolvePromiseEvent,
  UserId,
} from './core/types';

const userId = 'ghost' as UserId;

function line(s = '') {
  process.stdout.write(s + '\n');
}

function short(h: string): string {
  return h.slice(0, 12) + '…';
}

line('═══ elo-evolution — truthkeeper canary (live) ═══');
line();

// ── Build the chain ──────────────────────────────────────────────────────────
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
    title: 'ship the truthkeeper canary',
    intensity: 'tryhard',
    deadline: 3_000,
  },
});

const resolveEvent = chain<ResolvePromiseEvent>(promiseEvent, {
  type: 'resolve_promise',
  id: 'evt-003' as EventId,
  userId,
  timestamp: 4_000,
  payload: { promiseId: 'p-001', outcome: 'met' },
});

const events = [genesis, promiseEvent, resolveEvent];

line('1) Event chain built:');
for (const e of events) {
  line(`   ${e.type.padEnd(16)} prev=${e.prevHash ? short(e.prevHash) : 'null'.padEnd(13)} hash=${short(e.hash)}`);
}
line();

// ── Replay → derived state ─────────────────────────────────────────────────────
const state = replay(events);
const promise = state.promises.get('p-001');
line('2) Replayed through pure reducer → derived state:');
line(`   initialized: ${state.initialized}`);
line(`   elo:         ${state.elo}  (1500 + tryhard.met +20)`);
line(`   promise:     "${promise?.title}" → ${promise?.status} (${promise?.outcome})`);
line();

// ── Verify ─────────────────────────────────────────────────────────────────────
const verdict = verifyChain(events);
line('3) Verify hash-chain:');
line(`   ${verdict.valid ? 'VALID — every link + hash recomputes clean' : 'INVALID'}`);
line();

// ── Tamper ─────────────────────────────────────────────────────────────────────
const tamperedPromise: PromiseEvent = {
  ...promiseEvent,
  payload: { ...promiseEvent.payload, intensity: 'paranoid' }, // escalated post-hoc, hash NOT recomputed
};
const tampered = [genesis, tamperedPromise, resolveEvent];
const reverdict = verifyChain(tampered);
line('4) Tamper (escalate intensity tryhard→paranoid, leave hash):');
line(`   detected: ${!reverdict.valid}`);
line(`   failedAt: ${reverdict.failedAt}`);
line(`   reason:   ${reverdict.reason}`);
line();

// ── Exit code reflects the capability holding ───────────────────────────────────
const capabilityHolds =
  state.initialized &&
  state.elo === 1520 &&
  verdict.valid === true &&
  reverdict.valid === false &&
  reverdict.failedAt === 1;

if (capabilityHolds) {
  line('✓ CAPABILITY PROVEN: log → reducer → derived state → tamper-detection holds e2e.');
  process.exit(0);
} else {
  line('✗ CAPABILITY BROKEN.');
  process.exit(1);
}
