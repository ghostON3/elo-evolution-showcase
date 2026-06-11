# elo-evolution — Truthkeeper Core

[![ci](https://github.com/ghostON3/elo-evolution-showcase/actions/workflows/ci.yml/badge.svg)](https://github.com/ghostON3/elo-evolution-showcase/actions/workflows/ci.yml)

A tamper-evident, hash-chained event log with Elo-based performance scoring.
This showcase extracts the **pure domain core** from the production monorepo to run the canary test suite in isolation.

## What is the Truthkeeper?

Every user action (promise made, promise resolved, recurring commitment) is an **immutable event** appended to a personal hash chain. Each event carries:

- `prevHash` — SHA-256 of the previous event (cryptographic linkage)
- `hash` — SHA-256 of all fields except `hash` itself (content integrity)

Tampering with any event — changing a payload field, reordering, inserting, or deleting — breaks the chain at the exact index of the tamper. The chain cannot be silently forged.

On top of this append-only spine sits a pure **event reducer** that folds the chain into a live `State` object: Elo rating, open/resolved promises, recurring templates, streaks. Because replay is deterministic and pure, the entire user history can be re-scored at any time — no mutable database row owns the ground truth.

## Canary test: Genesis → PROMISE → RESOLVE → replay → verify → tamper → assert

The canonical 7-step integration test in `src/__tests__/truthkeeper.canary.test.ts` verifies the full contract:

1. **Genesis** — initialize the chain (prevHash = null)
2. **PROMISE** — chain a new commitment onto genesis
3. **RESOLVE** — chain a resolution outcome (met / exceeded / missed / partial)
4. **Replay** — fold all three events through the reducer; assert `elo === 1520` (1500 + tryhard·met 20)
5. **Verify** — `verifyChain(events)` returns `{ valid: true }`
6. **Tamper** — mutate a payload field on the promise event without recomputing its hash
7. **Assert fails** — `verifyChain(tampered)` returns `{ valid: false, failedAt: 1 }`

If this test goes red, the chain integrity guarantee is broken and nothing else in the system matters.

## Running the tests

```bash
# Install dependencies
pnpm install   # or: npm install

# Run the canary suite
pnpm test      # or: npx vitest run
```

Expected output:

```
 ✓ src/__tests__/truthkeeper.canary.test.ts (2 tests)
 ✓ src/__tests__/chain.tamper-matrix.test.ts (8 tests)

 Test Files  2 passed (2)
      Tests  10 passed (10)
```

## Architecture highlights

| Module | Purpose |
|--------|---------|
| `src/types.ts` | Branded types (`EventHash`, `UserId`, `EventId`) + full `Event` discriminated union |
| `src/hash.ts` | `canonicalize()` — deterministic total serialization; `hashOf()` — SHA-256 wrapper via `@noble/hashes` |
| `src/chain.ts` | `chain()` — append an event to the chain; `verifyChain()` — validate every link and hash |
| `src/reducer.ts` | `reduce()` / `replay()` — pure event → state fold with T27 O(N) mutation ownership |
| `src/elo.ts` | `eloDelta()`, `clampElo()`, `applyConfidence()` — Elo arithmetic with evidence weighting |
| `src/evidence.ts` | `ScoreEvidence`, `evidenceToVerdict()` — confidence ladder (0.5 / 0.55 / 0.58 / 0.8) |
| `src/aggregate.ts` | `bucketByDay()`, `deltaVsPreviousWeek()` — DST-agnostic day bucketing over any timestamped stream |
| `src/glicko2.ts` | Full Glicko-2 rating algorithm (Glickman 2012) — domain-level tournament ratings |
| `src/domain-state.ts` | `DomainState` — vitals snapshot, surfaced memory rollup slice |

## Key design properties

- **Append-only** — events on disk are immutable; schema evolution is additive-only with read-time projection
- **Deterministic replay** — same event log always produces the same derived state, regardless of host timezone or clock
- **Sovereign-first** — no cloud dependency; runs fully offline
- **Pure domain core** — zero HTTP, zero DB, zero I/O in `packages/core`; all side effects at the boundary

## Portfolio

Full project: [ghostON3/elo-evolution-v2](https://github.com/ghostON3/elo-evolution-v2)

## Architecture (this core)

```mermaid
flowchart LR
  G["Genesis<br/>prevHash = null"] --> P["PROMISE event<br/>chained + hashed"]
  P --> R["RESOLVE event<br/>met / exceeded / missed"]
  R --> CHAIN["hash chain<br/>SHA-256 prevHash links"]
  CHAIN --> VERIFY["verifyChain()<br/>tamper → valid:false @ index"]
  CHAIN --> REDUCER["pure reducer<br/>deterministic fold"]
  REDUCER --> STATE["State<br/>Elo · promises · streaks · Glicko-2"]

  classDef ev fill:#eef2ff,stroke:#2a5bd7;
  classDef out fill:#f6f7fb,stroke:#888;
  class G,P,R ev;
  class CHAIN,VERIFY,REDUCER,STATE out;
```

The same append-only, validate-then-chain discipline scales from this personal
event log to the full platform's git mainline and multi-platform publication seam.

## License

MIT © 2026 Michal Duchoň
