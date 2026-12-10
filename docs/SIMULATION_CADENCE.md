# Simulation Cadence Specification

*Canonical three-tier simulation cadence for the roguelike engine. Referenced by `ARCHITECTURE.md` and `EMERGENT_SYSTEMS_INTERACTION.md`.*

---

## Overview

The simulation is partitioned across **three hierarchical cadences** to avoid per-turn spikes and ensure deterministic ordering:

| Tier | Name | Frequency | Purpose |
|------|------|-----------|---------|
| **Tier 1** | Micro / Immediate | Every actor turn (active area) | FOV, movement, combat, damage resolution, anchored fields, immediate triggers |
| **Tier 2** | Local Narrative | Every `LOCAL_NARRATIVE_TICK_INTERVAL` (default 10) global turns | Rumor/knowledge propagation, personality thoughts, needs sync, lifecycle catch-up |
| **Tier 3** | Macro / Global | Coarse intervals (25/50/100) + every turn (macro sync) | Nemesis, rivalries, world events, Ring 2 macro-world sync |

---

## Interval Constants (Console Defaults)

| Constant | Default | Campaign Override Key | Tier |
|----------|---------|----------------------|------|
| `LOCAL_NARRATIVE_TICK_INTERVAL` | 10 | `rules.cadence.localNarrativeTickInterval` | 2 |
| `NEMESIS_EVALUATION_INTERVAL` | 25 | `rules.cadence.nemesisEvaluationInterval` | 3 |
| `RIVALRY_EVALUATION_INTERVAL` | 25 | `rules.cadence.rivalryEvaluationInterval` | 3 |
| `SCHEME_CADENCE_INTERVAL` | 50 | `rules.cadence.schemeCadenceInterval` | 3 (mastermind ROT.js turns) |
| `WORLD_EVENT_TICK_INTERVAL` | 100 | `rules.cadence.worldEventTickInterval` | 3 |
| `DRAMA_BUDGET_REGEN_PER_TURN` | 1 | `rules.cadence.dramaBudgetRegenPerTurn` | Pacing |
| `MAX_GLOBAL_DRAMA_BUDGET` | 200 | `rules.cadence.maxGlobalDramaBudget` | Pacing |

Supporting constants (not campaign-overridable):

| Constant | Value | Role |
|----------|-------|------|
| `MAX_STABILIZATION_ITERATIONS` | 16 | Cap on cascading damage → death → trigger iterations per stabilization pass (`src/constants/pacing.constants.ts`) |
| `DEFAULT_GLOBAL_DRAMA_BUDGET` | 100 | Starting `dramaTracker.globalBudget` on new game / save load / editor state factories (`src/constants/pacing.constants.ts`) |
| `MIN_TURNS_BETWEEN_MAJOR_EVENTS` | 50 | **Declared but unused** — no emit or gate site references it (`src/constants/pacing.constants.ts`) |

Defined in: `src/constants/scheduler.constants.ts`, `src/constants/pacing.constants.ts`

---

## Configuration Resolution

```typescript
resolveSimulationCadenceConfig(state: Readonly<GameState>): ResolvedSimulationCadenceConfig
```

Reads `state.campaign.rules.cadence` (optional) and falls back to Console constants. All intervals clamped to `>= 1`, budget params clamped to `>= 0`.

---

## Tier 1: Micro / Immediate (Every Actor Turn)

**Entry point**: `applyIntentWithCost()` in `src/core/loop/intent_cost_resolver.ts`

Runs for the acting entity's turn in the active area:
1. `dispatchAction()` — resolves intent (move, attack, apply, etc.)
2. `resolveStateStabilization()` — iterative loop (max `MAX_STABILIZATION_ITERATIONS=16`):
   - `processDamageSystem()` — applies `DamageComponent` → HP loss
   - `processReputationOnDamageEvents()` — witness checks, grudges, standing
   - `processDeathSystem()` — `DeathComponent` → `EntityDied` events, XP, drops, nemesis vacancies
   - `processGlobalTriggers()` — evaluates `TriggerDefinition`s from `GameState.events`
3. **If `energyCost > 0`** (action consumed time):
   - `processFieldsTick()` — anchored/stationary field effects (fire, smoke, silence)
   - `processDirtyFluidChunks()` — fluid physics step
   - `processDirtyTemperatureChunks()` — thermal diffusion, ignition
   - `tickTimedTerrainReverts` — temporary terrain expiration
   - `pruneExpiredReservations` — labor job blackboard cleanup
4. `processInvestigationEvents()` — clues, scheme mutations → player knowledge
5. `updateStreamingWorldWindow()` — chunk load/unload around player
6. `processTier2LocalCadence(state, false)` — immediate propagation only (see below)
7. `updateExploredTiles()` — marks tiles explored from the current FOV
8. `evaluateAutoPause()` — RTwP auto-pause signal evaluation

> Immediate non-gameplay intents (`isImmediate` with `energyCost === 0` and no events) return early after `dispatchAction()`, skipping stabilization, physics, investigation, and cadence entirely (`intent_cost_resolver.ts`).

---

## Tier 2: Local Narrative (Every N Global Turns)

**Entry points**:
- `runActorTurnStart()` → `processTier2LocalCadence(state, true)` (player turn start)
- `applyIntentWithCost()` → `processTier2LocalCadence(state, false)` (every action)

```typescript
processTier2LocalCadence(state, didGlobalTurnAdvance: boolean)
```

**Always runs** (both entry points):
- `processKnowledgePropagationEvents()` — NPC knowledge from events
- `processRumorPropagationEvents()` — queue rumors from events

**Runs only when `didGlobalTurnAdvance && globalTurn % localNarrativeTickInterval === 0`**:
- `tickPendingKnowledge()` — decay knowledge propagation delays
- `tickPendingRumors()` — deliver matured rumors to NPCs in current area
- `cullStaleAndConfirmedRumors()` — remove confirmed/stale rumors from NPCs
- `processPersonalitySystem()` — stress, thoughts, core memory promotion, facet mutation
- `syncAllActorsNeedsToTurn(state, globalTurn)` — monotonic needs catch-up
- `evaluateAllActorsPsychologyMood()` — mood tiers, inspiration/mental break checks
- `syncActiveActorsLifeCycleToTurn()` — aging, gestation, lifecycle events
- `evaluateAllActorsAmbitions()` — personal ambition progress
- `applyColonyAreaCatchUp(state, currentAreaId)` — offscreen colony simulation

---

## Tier 3: Macro / Global (Coarse Intervals)

**Entry point**: `runActorTurnStart()` (player turn) → `processTier3GlobalCadence(state, true)`

```typescript
processTier3GlobalCadence(state, didGlobalTurnAdvance: boolean)
```

**Runs only when `didGlobalTurnAdvance`** (player consumed energy):

1. `advanceGlobalTurnCounter()` — increments `globalTurn`, regenerates `dramaTracker.globalBudget`
2. **Nemesis** (`globalTurn % nemesisEvaluationInterval === 0`, default 25):
   - `processNemesisSystem()` — PIS tracking, limbo returns, vacancy filling
3. **Rivalries** (`globalTurn % rivalryEvaluationInterval === 0`, default 25):
   - `processRivalries()` — duel/betrayal resolution, promotions, scarring
4. **World Events** (`globalTurn % worldEventTickInterval === 0`, default 100):
   - `processWorldEvents()` — background narrative events
5. **Every turn**: `syncMacroWorldAtTurnBoundary()` — Ring 2 worker delta merge
   - Consumes `MacroTickDeltaBatch` from `world_sim.worker.ts`
   - Applies site deltas, legends events, macro rumors, area mutations
   - Dispatches next macro tick if `globalTurn` crossed interval boundary

**Bulk time skip**: `flushMacroWorldSyncForBulkTurns()` in `world_time_skip.ts` catches up macro world after rest/skip.

---

## Turn-Start vs. Action-Pipeline Cadence Differences

| Cadence | Turn Start (`runActorTurnStart`) | Action Pipeline (`applyIntentWithCost`) |
|---------|----------------------------------|----------------------------------------|
| **Tier 2** | `processTier2LocalCadence(state, true)` — full periodic work | `processTier2LocalCadence(state, false)` — immediate propagation only |
| **Tier 3** | `processTier3GlobalCadence(state, true)` — full macro cadence | Not called |
| **Global Turn** | Advanced via `advanceGlobalTurnCounter()` inside Tier 3 | Not advanced |
| **Drama Budget** | Regenerated | Unchanged |
| **World Clock** | `applyElapsedWorldHours()` after Tier 3 | Not advanced |

**Key insight**: Only the **player's turn start** advances global time and runs Tier 3. Every action (player or AI) runs Tier 1 + immediate Tier 2 propagation.

---

## Schemes: Separate Cadence

Mastermind schemes run on **ROT.js scheduler turns** via `processSchemeTurn()` in `scheme.system.ts`, not the global cadence. `SCHEME_CADENCE_INTERVAL` (50) is the ROT.js scheduler interval for mastermind entities.

---

## Determinism Guarantees

- **Ring 0/1 (Tier 1-3)**: Single seeded `ROT.RNG` from `src/core/rng.ts`
- **Ring 2 (Macro worker)**: Isolated `Mulberry32` via `createMacroRng(seed, salt)` — never perturbs main RNG
- **Event cursor**: `resolveStateStabilization` and `processGlobalTriggers` use `processedEventIndex` to evaluate each event at most once per stabilization pass
- **Monotonic catch-up**: `syncActorNeedsToTurn`, `syncActiveActorsLifeCycleToTurn` use `lastSyncTurn` to never double-tick

---

## Related Files

| File | Role |
|------|------|
| `src/core/simulation_cadence.ts` | Canonical implementation |
| `src/core/loop/intent_cost_resolver.ts` | Tier 1 + immediate Tier 2 entry |
| `src/systems/lifecycle.system.ts` | Turn start → Tier 2 (full) + Tier 3 |
| `src/systems/gossip.system.ts` | Rumor/knowledge propagation |
| `src/systems/psychology/needs.system.ts` | Needs sync, mood evaluation |
| `src/systems/macro/macro_world_sync.ts` | Ring 2 boundary sync |
| `src/constants/scheduler.constants.ts` | Tier 2/3 interval constants |
| `src/constants/pacing.constants.ts` | Drama budget constants |