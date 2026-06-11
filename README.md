# elo-evolution — core showcase

> Event-sourced personal OS. Every decision hashed. Every outcome chained.
> An agent fleet ships 90+ PRs per day to a dark factory that auto-merges and never sleeps.

---

## The truthkeeper canary

```
genesis → PROMISE → RESOLVE → replay → verify → tamper → assert verify fails
```

This is the **first vertical slice** — the only 7-step proof that matters:

```bash
npm install
npm test
```

```
✓ truthkeeper.canary.test.ts (4 tests) 7ms
  ✓ genesis → promise → resolve → replay → verify → tamper → fail
  ✓ detects prevHash linkage break
  ✓ empty chain is valid (genesis-less edge case)
  ✓ single genesis event is self-consistent
```

If this goes red, the chain integrity guarantee is broken and nothing else in the system matters until it is green again.

---

## Architecture story

### One law

**Don't pretend. Don't reinvent. Don't depend.**

Honesty over theatre. Composition over invention. Sovereignty over convenience.

### Event sourcing — append-only, forever

Every user action is an **immutable event**. There is no UPDATE in the domain:

```
genesis ──hash──▶ promise ──hash──▶ resolve_promise ──hash──▶ ...
   │                │                      │
   └─ prevHash: null└─ prevHash: h1        └─ prevHash: h2
```

The hash covers the *entire envelope* — type, id, userId, timestamp, payload, prevHash. Mutate a single byte and `verifyChain` fails immediately. Audits are free; replay is deterministic; you can rescore the entire history if the Elo formula changes.

### Hash-chain integrity (`src/core/chain.ts`)

```typescript
// chain() attaches prevHash + hash to any event
const genesis     = chain(null,    { type: 'genesis', ...     });
const promise     = chain(genesis, { type: 'promise', ...     });
const resolution  = chain(promise, { type: 'resolve_promise', ... });

// verifyChain() walks every link and recomputes every hash
verifyChain([genesis, promise, resolution])
// → { valid: true }

// Tamper one byte
const tampered = { ...promise, payload: { ...promise.payload, intensity: 'paranoid' } };
verifyChain([genesis, tampered, resolution])
// → { valid: false, failedAt: 1, reason: 'hash mismatch (tamper detected)' }
```

### Elo scoring (`src/core/reducer.ts`)

Commitments have **intensity levels** (`ghost → chill → default → focused → tryhard → paranoid`). The reducer maps each (intensity, outcome) pair to an Elo delta:

| Intensity | met | partial | missed |
|-----------|-----|---------|--------|
| ghost     | +2  | +1      | −1     |
| chill     | +5  | +2      | −2     |
| default   | +10 | +4      | −5     |
| focused   | +15 | +6      | −8     |
| tryhard   | +20 | +8      | −12    |
| paranoid  | +30 | +12     | −20    |

The full year can be rescored at any time — events are immutable on disk, the reducer runs at replay time.

---

## System architecture

### The four worlds

```
  WORLD 0            WORLD 1           WORLD 2              WORLD 3
  Assimilation  ──▶  Reality Core ──▶  Decision System ──▶ Projection System
  Chaos→Reality      Entities          Question            Timeline · CRM
  raw → candidates   Relations         Recommendation      Jira · Map · Graph
  → minted facts     Events            Decision            Book · Cockpit
                     (the truth)       Outcome·Calibration (lenses, never truth)
```

Every "system" is a lens — it reads Reality Core; it never owns facts.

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
| Auto-merge rate | ~95% (CI-green → merged without human touch) |
| Event log retention | **forever** (main chain); configurable (tournament) |

---

## Repository layout

```
src/
  core/
    hash.ts      — canonicalize() + sha256() + hashOf()
    chain.ts     — chain() + verifyChain()
    reducer.ts   — replay() → DomainState
    types.ts     — branded scalars + event union
  __tests__/
    truthkeeper.canary.test.ts   — the 7-step first vertical slice
```

---

## Live surfaces

- **Staging:** [staging.eloevolution.com](https://staging.eloevolution.com)
- **Full repo:** [github.com/ghostON3/elo-evolution](https://github.com/ghostON3/elo-evolution-v2) *(private — agent-fleet source)*

---

## Philosophy

> The chain is the contract. Every event is a promise to the past. The hash is the signature. Break the chain and the audit fails immediately — there is no "probably fine."

This is not a productivity app. It is an operating system for a person who ships like a dark factory.

---

*Built by ghostON3 with an agent fleet. 2,200+ PRs and counting.*
