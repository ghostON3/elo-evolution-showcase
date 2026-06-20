# elo-evolution — core showcase

> Event-sourced personal OS. Every decision hashed. Every outcome chained.
> An agent fleet ships 90+ PRs/day to a dark factory that auto-merges and never sleeps.

[![Tests](https://img.shields.io/badge/tests-4%20passing-brightgreen)](src/__tests__/truthkeeper.canary.test.ts)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue)](tsconfig.json)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

---

## Quick start

```bash
git clone https://github.com/ghostON3/elo-evolution-showcase.git
cd elo-evolution-showcase
npm install
npm run demo   # live, runnable: log → reducer → derived state → tamper proof
npm test       # the same capability, asserted (4 tests)
```

`npm run demo` builds a real event chain, replays it through the pure reducer
to derive Elo state, verifies the hash-chain, then tampers with one event and
proves verification catches it — exits non-zero if the guarantee ever breaks.

Expected output:

```
✓ src/__tests__/truthkeeper.canary.test.ts  (4 tests) 7ms
  ✓ genesis → promise → resolve → replay → verify → tamper → fail
  ✓ detects prevHash linkage break
  ✓ empty chain is valid (genesis-less edge case)
  ✓ single genesis event is self-consistent

 Test Files  1 passed (1)
      Tests  4 passed (4)
```

---

## The truthkeeper canary

```
genesis → PROMISE → RESOLVE → replay → verify → tamper → assert verify fails
```

This is the **first vertical slice** — the 7-step proof that the chain integrity guarantee holds:

1. **Genesis** — mint the identity event, attach `hash = SHA-256(canonicalize(envelope))`
2. **PROMISE** — link via `prevHash = genesis.hash`, compute a new hash
3. **RESOLVE** — link from promise, carry intensity + outcome into state
4. **Replay** — feed all three through the pure-function reducer, assert `elo = 1520`
5. **Verify** — `verifyChain(events)` walks every link, recomputes every hash → `valid: true`
6. **Tamper** — mutate one payload field without recomputing the hash
7. **Assert failure** — `verifyChain(tampered)` → `{ valid: false, failedAt: 1, reason: 'hash mismatch (tamper detected)' }`

If this test ever goes red, the chain integrity guarantee is broken and nothing else in the system matters until it is green again.

---

## Why event sourcing

**State is the wrong primitive.** An event log is the right one.

| Concern | CRUD (state) | Event sourcing |
|---------|-------------|----------------|
| Audit trail | bolted on | free — just replay |
| Time travel | snapshot + migration | fold the log to any `T` |
| Elo rescoring | full recalculation required | deterministic replay with new formula |
| Tamper detection | impossible without extras | `verifyChain` — one function |
| Concurrent writes | merge conflicts | append-only, no conflicts |

Every user action is **immutable** once written. There is no UPDATE in the domain:

```
genesis ──hash──▶ promise ──hash──▶ resolve_promise ──hash──▶ ...
   │                │                      │
   prevHash: null   prevHash: h1           prevHash: h2
```

The hash covers the *entire envelope* — type, id, userId, timestamp, payload, prevHash.
Mutate a single byte anywhere and `verifyChain` fails immediately at the corrupted index.

---

## Hash-chain guarantee (`src/core/chain.ts`)

```typescript
// chain() attaches prevHash + hash to any event
const genesis    = chain(null,    { type: 'genesis', ...    });
const promise    = chain(genesis, { type: 'promise', ...    });
const resolution = chain(promise, { type: 'resolve_promise', ... });

// verifyChain() walks every link and recomputes every hash
verifyChain([genesis, promise, resolution])
// → { valid: true }

// Tamper one byte — identity escalated post-hoc
const tampered = { ...promise, payload: { ...promise.payload, intensity: 'paranoid' } };
verifyChain([genesis, tampered, resolution])
// → { valid: false, failedAt: 1, reason: 'hash mismatch (tamper detected)' }
```

Canonical serialization (`src/core/hash.ts`):
- Keys sorted lexicographically — JSON.stringify key ordering is unstable
- `undefined` fields omitted — additive-only schema law; adding new optional fields never changes old hashes
- `NaN` / `Infinity` / `bigint` rejected — eliminates silent JSON collision vectors

---

## Elo scoring (`src/core/reducer.ts`)

Commitments carry an **intensity level**. The reducer maps each `(intensity, outcome)` pair to an Elo delta. The full year can be rescored at any time — events are immutable on disk, the reducer runs at replay time.

| Intensity  | met | partial | missed |
|------------|-----|---------|--------|
| `ghost`    | +2  | +1      | −1     |
| `chill`    | +5  | +2      | −2     |
| `default`  | +10 | +4      | −5     |
| `focused`  | +15 | +6      | −8     |
| `tryhard`  | +20 | +8      | −12    |
| `paranoid` | +30 | +12     | −20    |

The reducer is a pure function — same events always produce the same state. No hidden state, no side effects:

```typescript
export function replay(events: Event[]): DomainState {
  return events.reduce(applyEvent, INITIAL);
}
```

---

## Repository layout

```
src/
  core/
    hash.ts      — canonicalize() + sha256() + hashOf()
    chain.ts     — chain() + verifyChain()
    reducer.ts   — replay() → DomainState
    types.ts     — branded scalars (UserId, EventId, EventHash) + event union
  __tests__/
    truthkeeper.canary.test.ts   — the 7-step first vertical slice
```

Zero runtime dependencies. Node.js built-in `crypto` for SHA-256. TypeScript strict mode throughout.

---

## System architecture (full production system)

This showcase extracts the pure domain core. The full system layers on top:

### The four worlds

```
  WORLD 0            WORLD 1           WORLD 2              WORLD 3
  Assimilation  ──▶  Reality Core ──▶  Decision System ──▶  Projection System
  Chaos→Reality      Entities          Question             Timeline · CRM
  raw → candidates   Relations         Recommendation       Jira · Map · Graph
  → minted facts     Events            Decision             Book · Cockpit
                     (the truth)       Outcome · Calibrate  (lenses, never truth)
```

Every "system" is a read lens. It reads Reality Core; it never owns facts.

### Dark factory — CI pipeline

```mermaid
flowchart TB
    subgraph human["Human Layer"]
        Ghost["👤 Ghost (operator)"]
    end

    subgraph creation["Creation World"]
        Vow["Vow Editor\n(annotation + task)"]
    end

    subgraph execution["Execution World"]
        Lanes["Context Lanes\n(compiler / router)"]
        Factory["🏭 Dark Factory\n(run agents, isolate worktrees,\ncollect proof, route PRs)"]
    end

    subgraph infra["CI / Infra"]
        CI["ci.yml (quality gate)"]
        AutoMerge["auto-merge.yml\n(squash + delete)"]
        GH["GitHub main"]
    end

    Ghost -->|dispatch task| Vow
    Vow -->|preheat packet| Lanes
    Lanes -->|isolated worktree| Factory
    Factory -->|opens PR| CI
    CI -->|green → enable merge| AutoMerge
    AutoMerge -->|squash + delete-branch| GH
```

### PR auto-merge state machine

```mermaid
stateDiagram-v2
    [*] --> Draft
    [*] --> Open : normal dispatch
    Draft --> Open : ready
    Open --> CIRunning : pushed
    CIRunning --> MergeReady : all checks green
    CIRunning --> Blocked : check fails
    Blocked --> CIRunning : fix + push
    MergeReady --> Merged : auto-merge squash
    Merged --> [*]
```

Human review is a **rare reserve resource**. Every PR opened by the agent fleet auto-merges as soon as CI is green. Ghost reviews post-hoc via the overnight audit script.

---

## Dark factory numbers

| Metric | Value |
|--------|-------|
| Total PRs merged | **2,200+** |
| Ships last 24h (peak) | **92** |
| Agent sessions (fleet size) | **23–26 concurrent** |
| Worktree isolation | mandatory per parallel dispatch |
| Auto-merge rate | ~95% |
| Event log retention | **forever** (main chain); configurable (tournament) |

---

## Design decisions

**Why SHA-256 and not a library?** Zero runtime dependencies — `node:crypto` is always available. The algorithm is auditable in 40 LOC.

**Why branded scalar types?** `UserId`, `EventId`, `EventHash` — plain strings at runtime, distinct types at compile time. Prevents `chain(event, userId)` type errors that JSON APIs produce silently.

**Why `canonicalize` instead of `JSON.stringify`?** `JSON.stringify` key ordering is implementation-defined and has changed between V8 versions. `canonicalize` sorts keys and rejects `NaN`/`Infinity`/`bigint` to eliminate collision surface.

**Why pure-function reducer?** The same reducer that runs in tests runs in production. Time travel, audit, Elo rescoring, and speculative replay are all free consequences.

---

## Philosophy

> The chain is the contract. Every event is a promise to the past. The hash is the signature. Break the chain and the audit fails immediately — there is no "probably fine."

This is not a productivity app. It is an operating system for a person who ships like a dark factory.

---

*Built by [ghostON3](https://github.com/ghostON3) with an agent fleet. 2,200+ PRs and counting.*
