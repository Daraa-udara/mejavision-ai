# MejaVision Time Machine — Replay Engine, Assumptions & Extension Guide

**MejaVision Time Machine** (`/time-machine`) is a standalone, deterministic shift-replay and counterfactual decision tool. It runs 100% locally in the browser with zero live restaurant coupling, zero external API calls, and zero login required.

---

## 1. Local Commands

```bash
# Typecheck
npm run typecheck

# Full automated test suite (includes Time Machine acceptance, deadline, and conservation tests)
npm test

# Production build & local server
npm run build
npx next start -p 3001
# Open http://localhost:3001/time-machine
```

---

## 2. Replay Format & Architecture

- **Pure Engine (`src/lib/timeMachine/`):**
  - `types.ts`: Versioned `ShiftScenario` (`modelVersion: 1`), immutable `ShiftTrace`, ordered `ShiftEvent` records with sequence numbers, compact `SimWorldCheckpoint` snapshots, and `SavedComparisonRecipe` recipes.
  - `scenarios.ts`: The two controlled 90-minute dinner shifts (`friday-missed-four-top` and `saturday-more-time`, `19:00:00`–`20:30:00` = `0..5400s`).
  - `engine.ts`: Fixed 1-second deterministic tick loop (`arrive → expire → seat → depart → finish waiter → finish cook → start cook → assign waiter`). Captures checkpoints every 30s and reconstructs any exact second `0..5400` without mutating the original trace.
  - `analysis.ts`: Exact avoided-loss & net-benefit metrics, stable `partyId`-matched journey comparisons, **Copilot · Retrospective simulation** (`recommendBestMove`), and cancellable whole-second **Find last chance** scanning (`scanLastChance`).
  - `storage.ts`: Stores ONLY compact validated comparison recipes (`mv_time_machine_comparisons_v1` in `localStorage`) and regenerates traces cleanly on reopen.

---

## 3. Simulation Assumptions & Limits

- **8 tables (`floorLayout(8)`):** Capacities `4, 2, 6, 2, 4, 6, 4, 2` (`T1..T8`). Parties are never split, merged, or invented, and never seated above capacity.
- **Fixed timings (zero random jitter on reference shifts):**
  - Door eligibility: `60s`; door patience: `1200s` (seatable at `<= 1200s`, walks out strictly `> 1200s`); seated walkaway: `1500s`.
  - Job notice delay: `60s` for every new waiter task (`order`, `deliver`, `clear`).
  - Task durations: `order` `120s`, `cook` `300s`, `deliver` `60s`, `dine` `2100s`, `clear` `120s`.
  - Table cleared on tick `t` becomes seatable on tick `t + 1`.
- **Financial & SLA definitions:**
  - Modeled guest check: `Rp85.000/guest`.
  - Relief runner block: `15 min` (`900s`) starting on `cutSec + 1` at `Rp28.000/hr` = `Rp7.000` (disabled when `cutSec + 1 + 900 > 5400` or when `budgetLimitIdr < 7000`).
  - `Estimated net benefit = original lost sales − alternate lost sales − added payroll`. Completed revenue is tracked separately and never added to avoided losses.
  - First-service SLA (`<= 12 min`) evaluates incoming parties delivered during the shift (opening diners excluded from denominator).
- **Retrospective scope:** Recommendations use the completed shift's known arrivals (`Copilot · Retrospective simulation`), not live prediction or real restaurant data.

---

## 4. Adding a New Shift Scenario

1. Add a new `ShiftScenarioId` union member in `src/lib/timeMachine/types.ts`.
2. Add the scenario object (opening diners, scripted arrivals, `defaultCutSec`, `defaultPriorityTableId`, `featuredTargetPartyId`) to `TIME_MACHINE_SCENARIOS` and `SCENARIO_LIST` in `src/lib/timeMachine/scenarios.ts`.
3. Add a regression test in `src/lib/__tests__/timeMachine.test.ts` verifying its original walkaway, branch outcomes, and conservation invariants.
