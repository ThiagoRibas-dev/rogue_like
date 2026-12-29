# Architecture — Roguelike Project

A traditional turn-based ASCII/grid roguelike game built for modern browsers.

---

## 1. Project Summary

This project is a grid-based traditional roguelike game featuring dual **Turn-Based** and **Real-Time with Pause (RTwP)** engine modes, built using TypeScript, ROT.js, and Vite. It runs natively in web browsers and is structured to compile efficiently and run deterministically. It uses an Entity-Component-System (ECS) architecture for managing game entities and state.

## 2. Core Design Philosophy

Beyond the technical ECS constraints, the development of systemic mechanics (like factions, quests, and background schemes) adheres to two primary philosophies:

- **Prioritize Observability**: Background simulations are notoriously difficult to debug because they fail silently. Never build an invisible system without a window into it. Complex simulation logic (like scheme advancement) must always be paired with explicit UI surfaces (investigation boards, dialogue logs) or dedicated `/debug` cheat commands so its state can be verified.
- **Defensive Simulation (Fail Gracefully)**: In systemic games, unpredictable edge cases _will_ happen. If an intermediary NPC vital to a quest dies or is trapped, the simulation must not crash or soft-lock the campaign. Systems must handle broken chains gracefully—either by generating a new NPC to fill the role, or by explicitly failing the quest and rendering the failure in the UI.

---

## 3. Module Dependency Graph

The dependency graph flows strictly downward. Circular imports are banned. Modules at lower layers (e.g., `types`, `constants`, `utils`) may never import from upper layers.

Since the Campaign Editor is a top-level creator tool rather than a part of the active gameplay loops, the `editor/` controller folder sits at the top tier of the graph alongside the game bootstrap, permitting it to import from any engine layer while keeping the `rendering/` view layer completely isolated.

**Top-Level Tooling Orchestration:** To respect downward dependency constraints, developer tools and builders that coordinate multiple systems (like the map generator, AI behaviors, and dialogue trees) must reside in a dedicated `src/editor/` namespace at the top tier of the graph rather than in lower view layers like `src/rendering/`. The UI view layer remains a dumb component tree that only communicates upward via event dispatching.

```mermaid
graph TD
    %% Styling
    classDef input fill:#2d3436,stroke:#74b9ff,stroke-width:2px,color:#dfe6e9;
    classDef core fill:#0984e3,stroke:#0984e3,stroke-width:2px,color:#ffffff,font-weight:bold;
    classDef ecs fill:#d63031,stroke:#d63031,stroke-width:2px,color:#ffffff,font-weight:bold;
    classDef sys fill:#00b894,stroke:#00b894,stroke-width:2px,color:#ffffff;
    classDef data fill:#fdcb6e,stroke:#fdcb6e,stroke-width:2px,color:#2d3436;
    classDef output fill:#6c5ce7,stroke:#6c5ce7,stroke-width:2px,color:#ffffff;

    subgraph Input Layer
        IH[Keyboard / DOM Events]:::input
        UI[HTML UI Controllers]:::input
    end

    subgraph Core Loop
        GL[Game Loop & Lifecycle Windows]:::core
        Intent(Intent / Action)
        AR[Action Registry]:::core
        SCH[ROT.Scheduler.Action]:::core
    end

    subgraph Systems Layer
        SysMap[Map System]:::sys
        SysMove[Movement System]:::sys
        SysCombat[Combat / Lifecycle Systems]:::sys
        SysDeath[Death System]:::sys
        SysAI[AI, Flow Fields & Labor AI]:::sys
        SysPhysics[Cellular Physics & Support]:::sys
        SysMacro[Schemes, Legends & Macro Sync]:::sys
        SysQuest[Quest & Psychology Systems]:::sys
    end

    subgraph Background Workers
        Wrk[Map Chunks, Macro-World & Legends Workers]:::sys
    end

    subgraph Ruleset Cartridges
        RC[RulesetContract Registry]:::core
        DND[D&D 3.5e / Classic Cartridges]:::sys
    end

    subgraph State & Data
        ECS[(Global GameState)]:::ecs
        Dict[[O_1 Dictionary<br/>Record<string, Component>]]:::ecs
        JSON[Campaign & Ruleset JSON Data]:::data
    end

    subgraph Render Layer
        Render[ROT.js Canvas Renderer]:::output
        FOV[FOV Shadowcasting]:::output
        DOM[Console Host UI & Cartridge Slots]:::output
    end

    %% Input to Core
    IH --> |Keypress| GL
    UI --> |Click| GL
    GL --> |Generates| Intent

    %% Core to Systems & Cartridges
    Intent --> |Dispatched via| AR
    AR --> SysMap
    AR --> SysMove
    AR --> SysCombat
    AR --> SysAI
    SysCombat --> |Delegates ruleset math| RC
    GL --> |TurnStart / Step / EnergyCost| RC
    RC --> DND

    %% Systems interacting with ECS
    SysMove --> |1. getComponent| Dict
    SysMove --> |2. Calculates next pos| SysMove
    SysMove --> |3. addComponent| Dict

    SysCombat --> |Calculates Damage| SysDeath
    SysDeath --> |Emits Event| SysQuest

    %% State to Render
    Dict --- ECS
    ECS --> |ViewportSnapshot| Render
    ECS --> |DTO / CartridgeUIAdapter| DOM
    Render --> FOV

    %% Scheduler loop
    ECS --> SCH
    SCH --> |AI & Labor Turns| SysAI
    SCH --> |Dirty Chunk Physics| SysPhysics
    SCH --> |Background Ticks & Ring 2 Sync| SysMacro
    SysMacro <-.-> |Async DTO Batches| Wrk

    %% JSON Validation
    JSON -.-> |Defines rules/stats| DND
    JSON -.-> |Defines campaign world| SysMap
```

---

## 4. Engine Architecture

### 4.1 ECS-lite

We use a low-overhead, framework-free ECS:

- **Entities** are simple numeric IDs (`EntityId` branded type), not class instances.
- **Components** are pure data objects (TS interfaces) with no methods, stored in a `ReadonlyMap<EntityId, Readonly<Record<string, Component>>>` within the global `GameState` for `O(1)` access. The `GameState` is strictly immutable; systems clone the outer map when adding/removing entities, but only clone and replace the specific dictionary for the modified entity during updates.
- **Component Heuristic**: When deciding if data warrants a new component, evaluate **Reusability** (does it apply to multiple entity types like Actors, Areas, Factions?), **System Querying** (does a system need to iterate over all entities with this specific property?), and **Lifecycle** (is the data conceptually distinct, e.g. a temporary status effect vs intrinsic tags).
- **Systems** are pure functions that query components using `getComponent`, process game state changes, and return new state via `addComponent` / `removeComponent`.
- **Entity Ownership**: Components (like `InventoryComponent`) do not "contain" other entities; they store `EntityId`s as foreign keys. When migrating entities between state boundaries, the engine must traverse and package these owned "child" entities to prevent orphaned references.

### 4.2 Game Loop, Lifecycle Windows & Scheduler

Turn management uses `ROT.Scheduler.Action` (wrapped in `src/core/scheduler.ts`), chosen over `ROT.Scheduler.Simple` to support variable action durations (haste, slow, movement speeds, multi-step round budgets) cleanly across Turn-Based and RTwP modes. Input is decoupled from the engine: keyboard and DOM listeners push `Intents` into a bounded FIFO player intent queue (`src/core/input_queue.ts`). When an entity's turn arrives via `act()`, it pops from the queue or calls `engine.lock()` to await input — enabling seamless RTwP and future multiplayer without restructuring the engine loop. Immediate non-turn intents (e.g. camera zoom, toggle pause, UI modals) bypass world stabilization in `src/core/loop/intent_cost_resolver.ts` and execute immediately with `energyCost = 0`. Mid-session spawned `Actor` entities (such as companions and summons) are idempotently auto-enrolled in `ROT.Scheduler.Action` via `addActor(id)` inside `game-loop.ts`'s `updateState()`.

- **Cooperative Frame-Budgeted Scheduler (`src/core/scheduler.ts`)**: Slices turn execution against a 4ms budget (`FRAME_BUDGET_MS = 4` measured with `performance.now()`). If a turn storm or multi-actor AI turn exceeds 4ms, the scheduler yields control back to the browser event loop via `setTimeout(..., 0)` while holding `isTurnProcessing = true` and `engine.lock()`. This guarantees the browser can present frames at 60Hz without input interleaving or re-entrant state corruption.
- **Bounded RTwP Frame Drain & Area-Transition Integrity**: In Real-Time with Pause mode, `rtwpLoop()` accumulates delta time between animation frames and drains turns in bounded sub-steps (`MAX_RTWP_DRAIN_ITERATIONS = 10`, `FRAME_BUDGET_MS = 4`, `MAX_ACCUMULATED_RTWP_TIME = 1000ms`). When changing floors/areas in RTwP mode (`src/systems/map.system.ts`), the engine invokes `resetSchedulerActors()` rather than `clearScheduler()` so stale floor actors are flushed without locking the engine or cancelling the active `requestAnimationFrame` ticker.
- **Unified Actor Lifecycle Windows (`src/systems/lifecycle.system.ts`)**: Player and AI turns share canonical Console lifecycle hooks (`runActorTurnStart`, `runActorMovementStep`, `resolveActorActionEnergyCost`), resetting per-round Console triggered reaction quotas and delegating optional ruleset turn/step/action-budget hooks through `RulesetContract` (`onActorTurnStart`, `onActorMovementStep`, `resolveActionEnergyCost`).

#### Turn Lifecycle Phase Catalog

Canonical phase ordering contracts from `src/systems/lifecycle.system.ts` (`TURN_WINDOW_START_PHASES`, `TURN_WINDOW_END_PHASES`):

**Turn Start** (`runActorTurnStart`):
1. `reset_actor_turn_window` — `ActorComponent.actedThisTurn = false`, `movementInProgress = false`, `energySpentThisTurn = 0`
2. `tick_statuses_and_vitality` — `processStatusEffectsTick`, `processNaturalHealingAndBleedTick`, `processDyingAndStabilizationTick`, `processActorBreathTick`, `processActorLightEmittersTick`, `tickAIAlertnessDecay`, `tickDisguiseSuspicionDecay`
3. `stabilize_state` — `resolveStateStabilization` (damage → reputation → death → triggers)
4. `init_decks_and_delayed_buffer` — `ensureActorDecksInitialized`, `markDelayedBufferTurnStart`
5. `reset_reactions_and_cooldowns` — `resetTriggeredReactionsForNewRound`, AI cooldown tick
6. `advance_world_cadence_if_player` — (player only) `tickControllerLinksAndOverlays`, `processCrossingsTick`, `tickCorpseDecay`, `processTier2LocalCadence(true)`, `processTier3GlobalCadence(true)`, `applyElapsedWorldHours`, `processLedgerSystem(true)`
7. `ruleset_on_actor_turn_start` — `RulesetContract.onActorTurnStart`

**Turn End** (`runActorTurnEnd`):
1. `advance_tactical_decks` — `advanceTacticalDecksAtTurnEnd`
2. `drain_delayed_damage_buffer` — `drainDelayedDamageBufferAtTurnEnd` → `DamageComponent` with `CONSOLE_DAMAGE_TAG.DelayedBufferDrain`
3. `ruleset_on_actor_turn_end` — `RulesetContract.onActorTurnEnd`
4. `evaluate_player_end_conditions` — (player only) `evaluateActorAmbitions`, `evaluateCampaignEndConditions`
5. `clear_actor_turn_window` — `ActorComponent.actedThisTurn = false`, `movementInProgress = false`, clear `activeTurnEntityId`

**Movement Step** (`runActorMovementStep`):
1. `mark_movement_in_progress` — `ActorComponent.movementInProgress = true` (if not forced/teleport)
2. `sync_anchored_fields` — `syncAnchoredFieldsForEntity`
3. `process_traps` — `processTraps` at destination
4. `ruleset_on_actor_movement_step` — `RulesetContract.onActorMovementStep`
- **Event-Cursor State Stabilization (`src/core/state_stabilizer.ts`)**: Iterative stabilization loops advance a strict `processedEventIndex` cursor into `processGlobalTriggers(nextState, processedEventIndex)` so every emitted event is evaluated at most once across cascading reaction/trigger chains without runaway trigger recursion.
- **Tiered World Simulation Cadence (`src/core/simulation_cadence.ts`)**: Rather than ticking heavy narrative and macro systems on every actor turn sub-step, world simulation is partitioned across three hierarchical cadences. See [`SIMULATION_CADENCE.md`](./SIMULATION_CADENCE.md) for the canonical specification.

### 4.3 Intent → Action → Event Pipeline

All interactions flow through pure data `Intents` pushed into command queues, resolved by a stateless `ActionRegistry` mapping `IntentType` → `ActionHandler`. This replaces OOP Command objects (which would put method closures into the serializable `GameState`) while providing the same architectural decoupling without a massive `switch` router.

Entity interactions funnel through a unified `ApplyIntent` carrying a `verb` (covering world verbs like `apply`, `throw`, `kick`, `open`, `close`, `lock`, `unlock`, `zap`, ruleset skill verbs like `search`, `disarm`, `heal`, `persuade`, `intimidate`, `feint`, and companion command verbs like `command`, `order_attack`, `order_defend`, `order_follow`, `order_hold`, `order_target`), optional `toolEntityId`, and a polymorphic target.

---

### 4.4 Extension Points Registry

The following table lists all runtime extension points (registration functions and declarative JSON schemas) that allow cartridges, mods, or editor tools to inject custom behavior without modifying engine code.

**Runtime Registration Functions** (programmatic — called from cartridge/mod bootstrap):

| Extension Point | Registration Function | File | Callback Signature | Use Case |
|-----------------|-----------------------|------|-------------------|----------|
| Ruleset Cartridge | `registerRuleset(contract)` | `src/rulesets/registry.ts` | `(contract: RulesetContract) => void` | Register a Tier 2 ruleset cartridge (combat, level-up, lifecycle hooks) |
| Cartridge UI | `registerCartridgeUI(uiDef)` | `src/rendering/ui/cartridge_ui_registry.ts` | `(uiDef: CartridgeUIDefinition) => void` | Register cartridge-owned UI panels/dock commands without Console branching on `rulesetId` |
| AI Behavior | `registerAIBehaviorHandler(behaviorId, executor)` | `src/systems/ai.system.ts` | `(behaviorId: string, executor: AIBehaviorFn) => void` | Custom AI behaviors (e.g., unique monster tactics) |
| Utility Consideration | `registerUtilityConsiderationEvaluator(kindId, fn)` | `src/systems/ai.system.ts` | `(kindId: string, fn: UtilityConsiderationEvaluatorFn) => void` | Custom utility AI inputs (e.g., `my_custom_metric`) |
| Need Recovery Driver | `registerNeedRecoveryDriver(driverId, fn)` | `src/systems/psychology/needs.system.ts` | `(driverId: string, fn: NeedRecoveryDriverFn) => void` | Custom need mechanics (e.g., mana regeneration from meditation) |
| Trigger Predicate | `registerTriggerPredicateHandler(predicateKey, fn)` | `src/systems/trigger.system.ts` | `(predicateKey: string, fn: CustomPredicateHandler) => void` | Custom `WHEN/IF` conditions (e.g., `player_has_artifact`) |
| Trigger Consequence | `registerTriggerConsequenceHandler(actionType, fn)` | `src/systems/trigger/consequence_executor.ts` | `(actionType: string, fn: CustomConsequenceHandler) => void` | Custom `THEN` actions (e.g., `grant_unique_trait`) |
| Investigation Extractor | `registerInvestigationEventExtractor(eventType, extractor)` | `src/systems/investigation.system.ts` | `(eventType: string, extractor: InvestigationEventExtractor) => () => void` | Custom clue extraction from any event type |
| Map Invalidation Listener | `registerMapInvalidationListener(listener)` | `src/map/map_invalidation.ts` | `(listener: MapInvalidationListener) => () => void` | React to terrain mutation (e.g., re-bake derived navigation) |
| Derived World Cache Clearer | `registerDerivedWorldCacheClearer(clearer)` | `src/core/cache_invalidation.ts` | `(clearer: ExposureCacheClearer) => () => void` | Evict cartridge-owned derived caches on world invalidation |
| Material Palette Registration | `registerMaterialInPalette(palette, materialId)` | `src/map/material_palette.ts` | `(palette: Readonly<MaterialPaletteRegistry>, materialId: string) => { palette, index, alreadyRegistered }` | Add a physical material to the SoA material plane |

**Declarative JSON Schemas** (data-driven — no code change required):

| Extension Point | Declaration | File | Schema | Use Case |
|-----------------|-------------|------|--------|----------|
| Thought Definition | Declarative: `campaign.rules.psychology.thoughtDefinitions[slotKey]` | `src/systems/psychology/thoughts.system.ts` | JSON: `{ thoughtId, summaryTemplate, moodDelta, stressDelta?, durationTurns?, maxStacks? }` | Custom thought slots (e.g., `witnessed_ritual`) |
| Mental Break Kind | Declarative: `campaign.mentalBreakKinds[id]` | `src/systems/psychology/thoughts.system.ts` | JSON: `{ label, category, durationTurns, aiOverrideBehavior?, aggroRadiusOverride?, hpThresholdOverride?, grantedTags? }` | Custom mental breaks (e.g., `possession`) |
| Inspiration Kind | Declarative: `campaign.inspirationKinds[id]` | `src/systems/psychology/thoughts.system.ts` | JSON: `{ label, category, durationTurns, workRateMultiplier, grantedTags? }` | Custom inspirations (e.g., `divine_favor`) |
| Deed Reaction Rule | Declarative: `MemoryComponent.deedReactionRules` / entity template `deedReactionRules` / `LawProfile.deedReactionRules` | `src/systems/reputation.system.ts` | JSON: `{ id, label, deedTags[], effectTags?, targetTags?, fameDelta?, infamyDelta?, opinionDelta?, axisDeltas?, addsPersonalGrudge?, barkTexts? }` | Personalized witness responses to deed tags |
| Value Tag Binding | Declarative: `campaign.rules.psychology.valueTagBindings[valueKey] = tag[]` | `src/systems/reputation.system.ts` | JSON: `{ "courage": ["deed:bravery"], "greed": ["deed:theft"] }` | Core value ↔ deed tag mapping for `CoreValueViolated` |
| Settlement Category | Declarative: `campaign.settlementCategories[id]` | `src/systems/macro/settlement_registry.ts` | JSON: `{ id, label, demographicProfileId?, spawnWeights?, buildingTemplates? }` | Macro site archetypes (e.g., `mining_outpost`) |
| Demographic Profile | Declarative: `campaign.demographicProfiles[id]` | `src/systems/macro/settlement_registry.ts` | JSON: `{ id, label, raceDistribution?, classDistribution?, stageTableId? }` | Population composition for macro sites |
| Stage Table | Declarative: `campaign.stageTables[id]` | `src/systems/macro/settlement_registry.ts` | JSON: `{ id, stages: [{ stageId, minAgeDays?, minAgeYears?, isJuvenile?, canReproduce?, mortalityEnabled? }] }` | Age-structured population lifecycle |

---

### 4.5 Determinism & RNG

A single seeded `ROT.RNG` instance is exported from `src/core/rng.ts`. All Ring 0/1 gameplay randomness (map generation, combat rolls, AI choices, physics) must use this instance to guarantee deterministic replay given the same seed and input sequence. Off-thread Ring 2 macro-world ticks and multi-century Legends synthesis (`src/map/worldgen_continent.ts`, `src/systems/macro/`, `src/worker/world_sim.worker.ts`) use an isolated Mulberry32 PRNG (`createMacroRng(seed, salt)`) so asynchronous macro ticks never perturb `src/core/rng.ts` state.

### 4.6 Save & Persistence

- **State Serialization & Persistence Service**: The immutable `GameState` contains all active data, making serialization to JSON for `localStorage` via `src/core/save.ts` trivial. Persistence is decoupled from inner turn loops via `src/core/persistence_service.ts`: continuous gameplay updates debounce saves (500ms) to avoid stalling frame rates, while transactional checkpoints trigger synchronously on turn completion, game over, RTwP pause/mode switches, area transitions, and `window.beforeunload` flush. Transient visual effect expirations bypass autosaves entirely to prevent redundant I/O churn.
- **Inactive Areas**: Non-active areas are stored in a compressed/serialized format within `GameState` and swapped into active ECS arrays upon transitions, keeping active queries lightweight.
- **Campaign Data**: Stored as JSON files loaded via `fetch()`. A global `campaigns.json` registry lists all available campaigns. `zod` schemas validate all data, giving precise human-readable errors for malformed mods. The TypeScript schemas defining these structures are strictly modularized into domain-specific files (`meta.ts`, `world.ts`, `item.ts`, `social.ts`, `entity.ts`) under `src/types/campaign/` and aggregated through a central facade to prevent monolithic file bottlenecks.
- **Authoring Continuum (Static, Blueprint, Dynamic Primitives)**: Campaign data structures are categorized into three levels: **Static** data (directly painted tiles, hand-authored dialogues, factions), **Parameterized Blueprints** (spawn pools, quest templates, procedurally generated areas), and **Dynamic Primitives** (trigger templates, reactions, traits). The Campaign Editor provides visual headers, reference suffixes, and a **Bake** controller to resolve procedural blueprints (like generated maps and tokens) into hand-editable static data. The Campaign Validator mock-compiles dynamic templates using context-aware variable bindings (mapping names to type-appropriate dummy variables or existing entity/item IDs) to run strict schema and integrity checks.
- **JSON Patch Caveat**: JSON Patches (RFC 6902) work for editor change tracking, but gameplay turn-rewinding requires checkpointing `src/core/rng.ts` state alongside delta patches, otherwise future random results desync.

### 4.7 Campaign Data Dependency Tree

To guide campaign authors and prevent reference errors, the Campaign Editor UI follows a strict left-to-right/top-to-bottom layout order derived from data dependencies. A campaign record must exist in the database (downstream node) before other records (upstream nodes) can select or reference its string ID.

The following graph maps these structural dependencies:

```mermaid
graph TD
    classDef singleton fill:#1e1e2e,stroke:#89b4fa,stroke-width:1px,color:#cdd6f4;
    classDef dict fill:#11111b,stroke:#a6e3a1,stroke-width:1px,color:#cdd6f4;
    classDef registry fill:#313244,stroke:#f9e2af,stroke-width:1px,color:#cdd6f4;

    subgraph Core Configuration
        Rules[rules.json]:::singleton
        Theme[theme.json]:::singleton
        Manifest[manifest.json]:::singleton
    end

    subgraph World & Encounters
        Areas[areas.json]:::dict
        EncounterProfiles[encounter_profiles.json]:::dict
        SpawnPools[spawn_pools.json]:::dict
        Tiles[tiles.json]:::dict
        Fields[fields.json]:::dict
    end

    subgraph Actors & Inventory
        Entities[entities.json]:::dict
        Factions[factions.json]:::singleton
        Items[items.json]:::dict
        ItemEffects[effects.json]:::dict
        StatusEffects[status.json]:::dict
        AI[ai.json]:::dict
        Traits[trait_registry.json]:::registry
    end

    subgraph Narrative & Social
        Dialogues[dialogues.json]:::dict
        Quests[quests.json]:::dict
        Triggers[triggers.json]:::dict
    end

    subgraph Adversaries & Schemes
        Villains[villains.json]:::dict
        Schemes[schemes.json]:::dict
        Agreements[agreements.json]:::dict
        Hierarchies[nemesis_hierarchies.json]:::dict
    end

    %% Dependency Arrows
    Rules -->|startingAreaId| Areas
    Rules -->|materials/blueprints/recipes| Items
    Rules -->|areaSiteBindings| Areas
    Rules -->|spawnWeights| Entities
    Rules -->|lootTable| Items

    Areas -->|connections.targetAreaId| Areas
    Areas -->|placedEntities.templateId| Entities
    Areas -->|staticMap/streamingConfig| Tiles
    Areas -->|encounterProfileId| EncounterProfiles
    Areas -->|subBiomes / tags| Traits

    EncounterProfiles -->|references| SpawnPools
    SpawnPools -->|references| Entities

    Entities -->|faction| Factions
    Entities -->|dialogueId| Dialogues
    Entities -->|ai.profileId| AI

    Items -->|consumable.effectId| ItemEffects
    Items -->|equippable.onHit.statusId| StatusEffects

    ItemEffects -->|statusId| StatusEffects

    Dialogues -->|conditions/actions| Items
    Dialogues -->|conditions/actions| Factions
    Dialogues -->|conditions/actions| StatusEffects

    Villains -->|mastermind entityId| Entities
    Villains -->|factionId| Factions

    Schemes -->|villainId| Villains
    Schemes -->|phaseBlocks| Areas

    Agreements -->|participants| Factions

    Hierarchies -->|promotionSources| Entities
```

#### Core Data Ordering Constraints:

1. **Low-level Building Blocks (Factions, Status Effects, AI, Dialogues)**: Must be created first. They are the target of references for items and entities.
2. **Game Objects (Entities, Items)**: Require valid faction IDs, dialogue IDs, AI profiles, and effect IDs. These must exist before they can be placed on maps.
3. **World Generators (Spawn Pools, Encounter Profiles, Areas)**: Spend "CR budgets" by referencing entity templates and placed items.
4. **Adversary Layer (Villains, Schemes, Agreements)**: Masterminds are bound to entities, which are mapped to factions. Phase blocks transition between areas. Thus, adversaries sit at the top tier of campaign dependencies.

This tree is directly mapped in `editor_config.ts`'s `VIEW_GROUPS` layout, guiding the designer from left to right along the Activity Bar.

### 4.8 Web Worker Offload & Background Simulation (`src/worker/`)

Computationally intensive operations and persistent Ring 2 background worlds are offloaded to dedicated Web Workers:

- **Worker Bridge (`src/worker/worker_bridge.ts`)**: Manages worker lifecycles (`fuzzer.worker.ts`, `map.worker.ts`, `world_sim.worker.ts`, and `legends_worldgen.worker.ts`). Performs `isWorkerAvailable()` feature detection and falls back deterministically inline on headless or non-Worker runtimes.
- **Batched Chunk Prefetch & Legends Generation**: `map.worker.ts` handles both whole-dungeon async builds and batched `generate_chunk_batch` `streaming_overworld` Ring 1 prefetches via transferable `ArrayBuffer` slices; `legends_worldgen.worker.ts` runs pre-play continental synthesis and multi-century history simulation (`simulateWorldLegendsAsync`); `world_sim.worker.ts` stays persistent across turns to advance Ring 2 caravans, raids, economies, rumors, and weather fronts (`advanceMacroWorldTicks`).
- **Serializable JSON DTO Boundary (`src/worker/worker.types.ts`)**: All worker requests and responses use pure JSON-serializable DTOs or zero-copy transferable `ArrayBuffer` payloads (with `Set<string>` fields flattened to arrays).
- **Non-Blocking Progress Streaming**: Workers emit `WorkerProgressPayload` messages during execution, updating the Preact `LoadingOverlay` (`LoadingOverlay.tsx`) at native frame rates.

### 4.9 Performance Telemetry & Hot-Path Memoization Invariants (`src/core/performance.ts`)

To prevent frame budget overruns ($>16.6\text{ms}$ render or $>4\text{ms}$ turn slice) and diagnose systemic bottlenecks across 750+ JSON definitions and multi-actor turn cascades:

- **Sub-System & Sub-Domain Performance Telemetry (`perfTracker`)**:
  - **Turn Breakdown (`TurnSubsystemsSample`)**: Instruments `applyIntentWithCost` across 6 sub-stages (`dispatchActionMs`, `stabilizationMs`, `fieldsAndInvestigationMs`, `cadenceAndLedgerMs`, `fovAndExploreMs`, `autoPauseMs`) with a 60-sample rolling window (`computeTurnRollingStats`), peak tracking (`maxTurnTimeMs`), and slow-turn counters ($\ge 8\text{ms}$).
  - **Render Domain Breakdown (`RenderSubsystemsSample`)**: Instruments `renderPresenterFrame` across `snapshotBuildMs`, `canvasDrawMs` (with `drawCalls` and `fullRedraw`), `overlaysMs`, `hudDomainMs`, `logDomainMs`, `inventoryDomainMs`, `modalsDomainMs`, and `debugDomainMs` with a 120-frame rolling window (`computeRenderRollingStats`).
  - **One-Click Diagnostic Export (`triggerTelemetryDownload`)**: The Settings menu exposes a **Download Telemetry** button that exports `buildTelemetryExportPayload(state, getRenderDebugMetrics())` as a structured JSON file combining session state, entity/spatial bucket counts, rolling/peak timings, render debug metrics (`missingSprites`, early returns), and recent turn/render/AI sample histories.
- **Hot-Path Schema Memoization, Cross-State Structural DAG Caching & Loop Optimizations**:
  - **Zero Uncached Zod Parsing in Turn/Render Loops**: Validating large ruleset registries (**768+** modular D&D 3.5e SRD definitions in `campaign.systemContent`) with Zod `.safeParse()` takes ~34ms per call. `getDnD35SystemContent(campaign)` and `parseDnD35SystemContent(raw)` memoize the validated `DnD35SystemContent` in a `WeakMap<object, DnD35SystemContent | null>` keyed on the `campaign.systemContent` reference, reducing hot-path lookups to $O(1)$ ($<0.001\text{ms}$) while automatically re-validating whenever the Campaign Editor (`applyPatch` deep-clone) or a test replaces the object reference.
  - **Cross-State, Budget-Resilient Entity DAG Memoization (`src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`)**: `evaluateDnD35eEntityDAG` uses `campaignEntityDagCache` (`WeakMap<object, Map<EntityId, CachedEntityDAGEntry>>`) keyed by `state.campaign` to reuse immutable 4-stage DAG results across unrelated actor movements and action-budget ticks. Entries invalidate strictly on structural component reference changes, equipped item reference diffs, active `Field` snapshots (including `sourceFactionId`), or area environment shifts, while `mergeTransientDndData` overlays fresh `actionBudget` and `flankingRelations` on every hit so stats can never go stale.
  - **Spatial Flanking Fast-Skip & Direct Turn Settlement (`flanking_graph.ts`, `game-loop.ts`)**: `syncSpatialFlankingGraph` defers semantic tag projection to a lazy cache evaluated only for hostile pairs within `maxReachFt`, and `onDnD35eActorMovementStep` skips full graph scans when no neighbor lies within 12 tiles (`60 ft`) and no active flanking edge exists. AI actors ending an intra-turn action with `null` intent settle directly via `settleRemainingActorTurn` without dispatching a duplicate `Wait` cycle, and per-step synchronous `saveCheckpoint` calls are omitted in favor of `updateState` debounced persistence.
  - **Viewport/Player-Scoped Dirty Domains & Menu Guard (`presentation_queue.ts`, `presenter.ts`)**: `markDirtyFromStateDiff` (`classifyPresentationComponentDiff`) ignores off-screen NPC mutations outside `cachedFov` when flagging `Entities`, `HUD`, and `Inventory` dirty domains, and `renderMenus` in `presenter.ts` runs only when `state.uiMode !== UIMode.Game`.

---

## 5. World & Map Systems

*For detailed Phase 45–48 deep-dive architecture covering SoA `WorldChunk` buffers, Multi-Z voxel traversal, dirty-bitset cellular physics, and Ring 2 macro-world sync, see Sections **9.32**, **9.33**, **9.34**, and **9.35**.*

### 5.1 Map Generation, SoA Chunk Substrate & 3D FOV

- **Generators & Unified `MapAccessor` (`src/map/map_accessor.ts`)**: Supports structured dungeons (`ROT.Map.Digger`), organic cave networks (`ROT.Map.Cellular`), Diffusion-Limited Aggregation (`dla`), stacked static multi-Z layouts (`staticMap.zLevels`), and unbounded Ring 0/1 `streaming_overworld` chunk streaming (`src/map/chunk_generator.ts`, `src/systems/map/chunk_streaming.ts`). All read/write terrain, bounds, exploration, cellular physics (`fluid`, `temperature`, `materialId`), and dirty-flag queries route through `MapAccessor`, transparently bridging finite `GameMap.tiles` (with `FinitePhysicsOverlay`) and multi-Z `WorldChunk` `TypedArray` SoA planes indexed via signed coordinate packing (`packWorldCoord` / `packWorldCoord3D`). Tiles resolve from `tiles.json` and `TilePaletteRegistry` without hardcoding terrain IDs.
- **Modular Pipeline & Async Generation (`src/map/generator_stages.ts`, `src/map/generator_async.ts`)**: Finite procedural dungeon generation is decomposed into discrete stages (`resolvePalette`, `carveBaseGeometry`, `carveRoomsAndPortals`, `applyBiomesAndCull`, `computeHotPathDijkstra`), streaming `GenerationProgress` payloads between yields while snapshotting `ROT.RNG` state.
- **Entity & Portal Placement**: Picks topologically open navigable cells rather than hardcoded room centers, and validates stacked multi-Z stairwell alignment across `zLevels`.
- **3D Shadowcasting FOV & HPA\* Routing (`src/map/fov_3d.ts`, `src/map/region_graph.ts`, `src/ai/pathfinding_hpa.ts`)**: Shadowcasting (`computeFOV` / `computeFOV3D`) runs when `GameState.fovNeedsUpdate` is set, tracing horizontal slices fast and vertical openings (`open_air`, `blocksVerticalLoS: false`) across up to `MAX_FOV_Z_RANGE`. Navigable chunks flood-fill into `Uint16Array` `regionId` components connected across boundary and vertical ramp/stair portals (`RegionGrid`) for $O(1)$ reachability detection and shared LRU 3D Dijkstra flow fields (`src/ai/flow_field.ts`).
- **Spatial Rendering**: The renderer queries the incremental $O(k)$ `spatialIndex` (`"x,y,z"` buckets) and `cachedFov` across visible depth strata (`MAX_RENDER_DEPTH_LAYERS = 3`).

### 5.2 Areas, Streaming Chunks, Transitions & Sleep/Wake

The game world spans both discrete "Areas" (dungeons, static hubs, multi-Z towers) and continuous `streaming_overworld` worlds, alongside an optional Ring 2 continental macro-world (`state.macroWorld`) synced via `site_materializer.ts`. Areas are ECS Global Entities carrying `TagsComponent` and `ChronicleComponent`; inactive finite areas pack into `state.areas`, while evicted `streaming_overworld` chunks pack local entities into `evictedChunkEntities` and save mutated (`CHUNK_DIRTY_PERSIST`) SoA chunks as compact binary buffers in IndexedDB (`WORLD_CHUNKS_STORE`, `src/core/chunk_store.ts`).

**Persistent Entities & Limbo (Sleep/Wake):** Entities with a `PersistentComponent` (including Turn-1 seeded Legends figures) live in `persistentEntities`; `moveToLimbo` recursively packages owned foreign-key children (inventory, equipped items, mounts/links) so named NPCs retain equipment and history across area transitions.

**Area Respawn Timers, Analytical Physics Catch-Up & Macro Materialization:**

1. **Delta Calculation**: On transition or chunk wake, the engine compares elapsed world turns against `lastVisitedTurn` / `lastSimulatedTurn`.
2. **Entity Respawning**: If `deltaTurns` exceeds `respawnTimerTurns`, the `EncounterDirector` re-populates non-persistent entities and emits `AreaRespawned` (`map_wake_respawn.ts`).
3. **Analytical Catch-Up & Macro Site Sync**: `catchUpChunkPhysics` (`src/systems/physics/chunk_catchup.ts`) computes closed-form thermal/fluid/burnout settlement over elapsed dormant turns, while `materializeMacroSitesForChunk` and `materializeMacroSitesForArea` (`src/systems/map/site_materializer.ts`) idempotently stamp pending Ring 2 settlement raids, burnt tiles/smoke, tombs/relics, and passing caravans.

### 5.3 Encounter Director

- **Algorithmic Population**: Hooks into map generation to spend "CR budgets" deterministically across tactical axes: objectives (proteins), advantages (appetizers), hazards (sides), and chaos (desserts).
- **Dynamic Content**: Enemy templates and features are scaled using trait costs and sub-biome tags, making procedural rooms feel authored.
- **Scheme Mutability**: Villain schemes can mutate Director parameters (adding encounters, shifting budgets) before generation, providing macro-level world consequences.
- **Hot Path Dijkstra Mapping**: Computes the shortest path from the player's starting coordinate to all exits/portals in the area using `ROT.Path.Dijkstra`. This path is expanded by a configurable/heuristic radius thickness (the "hot path") where major monsters (`protein`) and hazards/traps (`side`) are preferentially spawned to ensure pacing and danger along critical paths, while fodder (`appetizer`) and loot (`dessert`) scatter uniformly to encourage exploration.

---

### 5.4 Console Subsystems Inventory

The following table inventories **every** file in `src/systems/` (all 149 modules, grouped by top-level file vs. subdirectory module). This is a discoverability index — not a deep dive. Each row links the system file to its primary coupling backbone(s), key component types, and key constants file.

| System File | Purpose (1 line) | Primary Backbone(s) | Key Component(s) | Key Constants |
|-------------|------------------|---------------------|------------------|---------------|
| `ai.system.ts` | Composable AI behavior pipeline (hunt, flee, wander, spell, ranged, follow, labor, routine) with utility scoring | Event Ledger, Social/Psychological | `AIComponent`, `MemoryComponent`, `NeedsComponent`, `ScheduleComponent` | `schedule.constants.ts` |
| `apply.system.ts` | Unified `ApplyIntent` verb resolution (`apply`, `throw`, `kick`, `open`, `close`, `lock`, `unlock`, `zap`, skill verbs) | Event Ledger, Physical | `DamageComponent`, `FieldComponent`, `TagsComponent` | `protocol_keys.constants.ts` |
| `breath.system.ts` | Breath/submersion tracking (`BreathComponent`), suffocation damage in water/gas | Physical, Social/Psychological | `BreathComponent`, `FieldComponent` | `world_chunk.constants.ts` |
| `chronicle.system.ts` | `ChronicleComponent` management (PIS, scars, core memories, event excerpts), entity promotion | Social/Psychological, Event Ledger | `ChronicleComponent`, `IdentityComponent`, `MemoryComponent` | `personality.constants.ts` |
| `combat.system.ts` | Ruleset-delegated melee exchanges, damage mitigation, XP awards via `RulesetContract` | Event Ledger, Physical | `FighterComponent`, `DamageComponent`, `TacticalDoctrineComponent` | `protocol_keys.constants.ts` |
| `companion_commands.system.ts` | Player companion order verbs (`command`, `order_attack`, `order_follow`, etc.), stance management | Social/Psychological, Event Ledger | `ControllerLinkComponent`, `AIComponent` | `protocol_keys.constants.ts` |
| `construction.system.ts` | `ConstructionSiteComponent` multi-turn builds, recipe validation, `tickTimedTerrainReverts` | Physical, Event Ledger | `ConstructionSiteComponent`, `TagsComponent` | `world_chunk.constants.ts` |
| `corpse.system.ts` | Corpse spawning, decay ticking, lootable remains | Physical, Event Ledger | `CorpseComponent`, `TagsComponent` | `lifecycle.constants.ts` |
| `crime.system.ts` | `LawProfileComponent`, crime bounties, alias linking, jurisdictional resolution | Social/Psychological, Event Ledger | `LawProfileComponent`, `IdentityMaskComponent`, `MemoryComponent` | `social.constants.ts` |
| `crossing.system.ts` | Zone/area boundary crossing detection, `processCrossingsTick` on turn start | Physical, Event Ledger | `TagsComponent`, `PositionComponent` | `world_chunk.constants.ts` |
| `currency.system.ts` | Multi-denomination currency, coin decomposition, entity balance tracking | Social/Psychological | `CurrencyComponent`, `ItemComponent` | `currency.constants.ts` |
| `damage.system.ts` | Aggregates `DamageComponent` → HP loss, on-hit effects, floating text, `DeathComponent` attachment | Event Ledger, Physical | `DamageComponent`, `FighterComponent`, `StatusEffectsComponent` | `pacing.constants.ts` |
| `death.system.ts` | Death messages, XP, drops, cleanup, `EntityDied`/`NemesisVacancy`/`SchemeNodeDisrupted` events | Event Ledger, Social/Psychological | `DeathComponent`, `NemesisComponent`, `SchemeComponent`, `ChronicleComponent` | `ending.constants.ts`, `nemesis.constants.ts` |
| `deceased_archive.system.ts` | Soul archival, death disposition, reconstructable snapshots for resurrection | Social/Psychological, Event Ledger | `ChronicleComponent`, `MemoryComponent` | `lifecycle.constants.ts` |
| `delayed_damage.system.ts` | `DelayedDamageBufferComponent` per-turn drain with `InteractionChain` provenance | Event Ledger, Physical | `DelayedDamageBufferComponent`, `DamageComponent` | `protocol_keys.constants.ts` |
| `dialogue.system.ts` | Dialogue tree execution, conditional gating via `MemoryComponent`, trigger dispatch | Social/Psychological, Event Ledger | `DialogueComponent`, `MemoryComponent` | `social.constants.ts` |
| `disguise.system.ts` | `IdentityMaskComponent` suspicion tracking, decay, alias bounty isolation | Social/Psychological, Event Ledger | `IdentityMaskComponent`, `MemoryComponent`, `FactionComponent` | `social.constants.ts` |
| `downtime_activity.system.ts` | Ruleset-delegated downtime/crafting activity execution and bulk-time advancement | Physical, Event Ledger | `ActorComponent`, `InventoryComponent` | `protocol_keys.constants.ts` |
| `durability.system.ts` | Item durability tracking, breakage, repair | Physical | `DurabilityComponent`, `ItemComponent` | `durability.constants.ts` |
| `effects.system.ts` | `EffectComponent` application, stat modifiers, duration tracking, `StatModifier` resolution | Event Ledger, Physical, Social/Psychological | `EffectComponent`, `StatModifier` | `modifiers.constants.ts` |
| `environment_tags.ts` | Area/entity tag projection, semantic tag queries for conditional effects | Physical, Social/Psychological | `TagsComponent`, `FieldComponent` | `protocol_keys.constants.ts` |
| `feedback.system.ts` | Floating combat text, barks, message log categorization | Event Ledger | `MessageLogComponent` | `ui.constants.ts` |
| `field.system.ts` | `FieldComponent` anchored/stationary zones (fire, smoke, silence), `spawnField`, `syncAnchoredFieldsForEntity` | Physical, Event Ledger | `FieldComponent`, `PositionComponent` | `field.constants.ts` |
| `gossip.system.ts` | Rumor propagation queue, NPC `rumorPool` delivery, `DEED_GOSSIP_RUMOR_RULE_ID` | Social/Psychological, Event Ledger | `MemoryComponent`, `PendingRumorPropagation` | `knowledge.constants.ts`, `social.constants.ts` |
| `gravity.system.ts` | Falling physics, `GravityComponent`, pit traps | Physical | `GravityComponent`, `PositionComponent` | `world_chunk.constants.ts` |
| `healing.system.ts` | Natural healing, bleed ticks, `processNaturalHealingAndBleedTick` | Physical, Event Ledger | `FighterComponent`, `DamageComponent` | `healing.constants.ts` |
| `hunger.system.ts` | `HungerComponent` satiation/nutrition, separate from `NeedsComponent` | Physical, Social/Psychological | `HungerComponent`, `NeedsComponent` | `hunger.constants.ts` |
| `inspect.system.ts` | Entity inspection UI data projection, component introspection | Event Ledger | (read-only projection) | `ui.constants.ts` |
| `intent.system.ts` | Intent queue management, player input mapping, `InputQueue` | Event Ledger | `Intent` queue | `input_queue.constants.ts` |
| `interaction_provenance.system.ts` | `InteractionChain` provenance tracking for damage/effects/fields | Event Ledger, Physical | `InteractionChain`, `DamageComponent` | `protocol_keys.constants.ts` |
| `invariant_track.system.ts` | `InvariantTrackComponent` vow/oath/taboo progress tracking | Social/Psychological, Event Ledger | `InvariantTrackComponent`, `MemoryComponent` | `social.constants.ts` |
| `inventory.system.ts` | Pickup/drop/equip/unequip, `InventoryComponent`/`EquipmentComponent` management | Physical, Social/Psychological | `InventoryComponent`, `EquipmentComponent`, `ItemComponent` | `protocol_keys.constants.ts` |
| `investigation.system.ts` | Player investigation board, clue/scheme/agreement extraction, `ClueDiscovered` events | Social/Psychological, Event Ledger | `MemoryComponent`, `GameState.investigation` | `investigation.constants.ts` |
| `knowledge.system.ts` | NPC knowledge propagation, `processKnowledgePropagationEvents`, `tickPendingKnowledge` | Social/Psychological, Event Ledger | `MemoryComponent`, `PendingKnowledgePropagation` | `knowledge.constants.ts` |
| `language.system.ts` | Language proficiency, translation, communication barriers | Social/Psychological | `LanguageComponent`, `MemoryComponent` | `social.constants.ts` |
| `ledger.system.ts` | Historical event ledger (`historicalLedger`), `processLedgerSystem` | Event Ledger | `GameState.historicalLedger` | `pacing.constants.ts` |
| `ledger_queries.ts` | Historical ledger query helpers (filter by type, area, entity, turn range) | Event Ledger | `GameState.historicalLedger` | `pacing.constants.ts` |
| `lifecycle.system.ts` | Turn-start/end/movement-step windows, `runActorTurnStart`, `runActorTurnEnd`, `runActorMovementStep` | All three | `ActorComponent`, `AIComponent`, `TacticalDoctrineComponent` | `scheduler.constants.ts`, `protocol_keys.constants.ts` |
| `light_emitter.system.ts` | `LightEmitterComponent` dynamic lighting, FOV integration | Physical | `LightEmitterComponent`, `PositionComponent` | `display.constants.ts` |
| `map.system.ts` | Area transitions, chunk streaming, `updateStreamingWorldWindow`, FOV updates | Physical, Event Ledger | `PositionComponent`, `TagsComponent` | `world_chunk.constants.ts` |
| `message.system.ts` | Message log (`addMessage`), categories, formatting | Event Ledger | `MessageLogComponent` | `ui.constants.ts` |
| `movement.system.ts` | Movement intent resolution, displacement, `runActorMovementStep` integration | Physical, Event Ledger | `PositionComponent`, `ActorComponent` | `protocol_keys.constants.ts` |
| `movement_cost.ts` | Tile movement cost calculation, terrain modifiers | Physical | `PositionComponent`, `TagsComponent` | `world_chunk.constants.ts` |
| `movement_displacement.ts` | Forced displacement (knockback, pull, teleport), `DisplacementContext` | Physical, Event Ledger | `PositionComponent`, `ActorComponent` | `protocol_keys.constants.ts` |
| `movement_footprint.ts` | Multi-tile entity footprint, collision bounds | Physical | `PositionComponent`, `TagsComponent` | `world_chunk.constants.ts` |
| `nemesis.system.ts` | Nemesis hierarchy entry point, `processNemesisSystem`, cheat death, barks | Social/Psychological, Event Ledger | `NemesisComponent`, `ChronicleComponent` | `nemesis.constants.ts` |
| `pacing.system.ts` | Drama budget, cooldowns, foreshadowing evaluation, `evaluatePacing`/`applyPacingCosts` | Event Ledger, Social/Psychological | `DramaTracker`, `MemoryComponent` | `pacing.constants.ts` |
| `personality.system.ts` | Stress accumulation, thought generation, core memory promotion, facet mutation | Social/Psychological, Event Ledger | `MemoryComponent`, `ChronicleComponent` | `personality.constants.ts` |
| `point_allocation.system.ts` | Character creation point buy, attribute allocation | Social/Psychological | `FighterComponent`, `MemoryComponent` | `protocol_keys.constants.ts` |
| `procedural-quest.system.ts` | Procedural quest generation from templates, objective tracking | Social/Psychological, Event Ledger | `QuestLogComponent`, `MemoryComponent` | `quest.constants.ts` |
| `projectile.system.ts` | Ballistic projectiles, collision, `ProjectileComponent` trajectory | Physical, Event Ledger | `ProjectileComponent`, `DamageComponent`, `FieldComponent` | `protocol_keys.constants.ts` |
| `quest.system.ts` | Quest log management, `processQuestEvent`, objective completion | Social/Psychological, Event Ledger | `QuestLogComponent`, `MemoryComponent` | `quest.constants.ts` |
| `reaction.system.ts` | Data-driven reactions (`reactions.json`), tag/verb matching, trigger dispatch | Event Ledger, Physical, Social/Psychological | `ReactionComponent`, `TagsComponent` | `protocol_keys.constants.ts` |
| `religion.system.ts` | `ReligionComponent` deity favor/piety, taboo/virtue deed evaluation | Social/Psychological, Event Ledger | `ReligionComponent`, `MemoryComponent` | `social.constants.ts` |
| `reputation.system.ts` | Unified deed evaluation (`evaluateWitnessedDeed`), standing, grudges, fame/infamy, secrets | Social/Psychological, Event Ledger | `MemoryComponent`, `FactionComponent`, `IdentityMaskComponent` | `reputation.constants.ts`, `social.constants.ts` |
| `rest.system.ts` | Rest action, sleep recovery, `ScheduleActivityKind.Sleep` integration | Physical, Social/Psychological | `NeedsComponent`, `ScheduleComponent` | `schedule.constants.ts` |
| `rivalry.system.ts` | Rivalry hierarchy, `processRivalries`, duel/betrayal scheduling | Social/Psychological, Event Ledger | `RivalryComponent`, `NemesisComponent`, `ChronicleComponent` | `nemesis.constants.ts` |
| `schedule.system.ts` | `ScheduleComponent` blocks, activity resolution, `resolveActiveScheduleBlock` | Social/Psychological, Physical | `ScheduleComponent`, `NeedsComponent`, `MemoryComponent` | `schedule.constants.ts` |
| `scheme.system.ts` | Mastermind scheme ticks, `SchemeComponent` phase advancement, minion recruitment | Social/Psychological, Event Ledger, Physical | `SchemeComponent`, `AgreementComponent`, `DirectorBudgetComponent` | `nemesis.constants.ts` |
| `scheme_compiler.ts` | `PhaseBlock` compilation from `schemeRecipes.json`, dynamic assembly | Social/Psychological | `SchemeComponent`, `SchemeRecipe` | `nemesis.constants.ts` |
| `shop.system.ts` | `ShopComponent` inventory, pricing, restocking, `replenishShopReadyCash` | Social/Psychological, Physical | `ShopComponent`, `MemoryComponent`, `InventoryComponent` | `trade.constants.ts` |
| `social.system.ts` | Social graph entry point, bond/opinion calculation, `SocialGraphComponent` | Social/Psychological, Event Ledger | `SocialGraphComponent`, `MemoryComponent` | `social.constants.ts` |
| `sound.system.ts` | Sound event emission, AI alertness (`Suspicious`/`Alerted`), acoustic investigation | Physical, Social/Psychological, Event Ledger | `AIComponent`, `MemoryComponent` | `schedule.constants.ts` |
| `stance.system.ts` | Console stance groups, `activeStanceGroups`, self-tag projection, reaction quotas | Event Ledger, Social/Psychological | `TacticalDoctrineComponent`, `TagsComponent` | `protocol_keys.constants.ts` |
| `status-effect.system.ts` | `StatusEffectsComponent` tick, `resolveActorConditionSemantics` (`skipTurn`, `confused`, `blocksMovement`) | Physical, Social/Psychological, Event Ledger | `StatusEffectsComponent`, `FighterComponent` | `protocol_keys.constants.ts` |
| `tactical_deck.system.ts` | `TacticalDeckComponent` draw/discard/hand, `random_draw_auto_refresh`, `TacticalDoctrineComponent` | Event Ledger, Social/Psychological | `TacticalDeckComponent`, `TacticalDoctrineComponent` | `protocol_keys.constants.ts` |
| `targeting.system.ts` | Target selection, `TargetingComponent`, reach/LoS validation | Physical, Event Ledger | `TargetingComponent`, `PositionComponent`, `FighterComponent` | `protocol_keys.constants.ts` |
| `targeting_primitives.ts` | Reusable Console targeting mode entry (`enterTargetingMode`), tile target picking (`pickLivingTargetAtPosition`), and scope collection (`collectTargetsInScope`) | Physical, Event Ledger | `TargetingComponent`, `PositionComponent`, `SpatialIndex` | `protocol_keys.constants.ts` |
| `effects/action_transaction.ts` | Generic `Validate → Execute → Commit` transaction runner (`runValidatedAction`) preserving failure diagnostics with zero partial state | Physical, Event Ledger | Pure generic runner | — |
| `trigger.system.ts` | Global trigger orchestrator (`WHEN/IF/THEN`), `processGlobalTriggers`, pacing integration | Event Ledger, Social/Psychological | `TriggerDefinition`, `DramaTracker`, `MemoryComponent` | `trigger.constants.ts`, `pacing.constants.ts` |
| `trigger-composer.system.ts` | Runtime trigger generation from `TriggerTemplate`, variable bindings (`$NEMESIS_NAME`) | Event Ledger, Social/Psychological | `TriggerDefinition`, `TriggerTemplate` | `trigger.constants.ts` |
| `world_clock.system.ts` | `WorldClockComponent` hour/day/season/year/moon, `applyElapsedWorldHours` | All three | `WorldClockComponent`, `GameState` | `world_clock.constants.ts` |
| `world_events.system.ts` | Background world events, `processWorldEvents`, faction schisms | Social/Psychological, Event Ledger | `MemoryComponent`, `FactionComponent` | `world_events.constants.ts`, `pacing.constants.ts` |
| `world_time_skip.ts` | Bulk time advance, `flushMacroWorldSyncForBulkTurns`, catch-up | All three | `GameState`, `MacroWorldState` | `scheduler.constants.ts`, `macro_world.constants.ts` |
| `zap.system.ts` | Zap/ray intent, line/cone AoE, `ZapComponent` | Physical, Event Ledger | `ZapComponent`, `DamageComponent`, `FieldComponent` | `protocol_keys.constants.ts` |
| **Subdirectory Entry Points** | | | | |
| `nemesis/nemesis_tracker.ts` | PIS tracking from events, limbo return timers, vacancy fill coordination | Social/Psychological, Event Ledger | `ChronicleComponent`, `InteractionScoreComponent`, `NemesisComponent` | `nemesis.constants.ts` |
| `nemesis/nemesis_hierarchy.ts` | Hierarchy slot management, `fillVacancy`, promotion/succession logic | Social/Psychological | `NemesisComponent`, `ChronicleComponent` | `nemesis.constants.ts` |
| `nemesis/nemesis_adaptation.ts` | Nemesis trait adaptation from player encounters, bark pool selection | Social/Psychological | `NemesisComponent`, `MemoryComponent`, `TagsComponent` | `nemesis.constants.ts` |
| `nemesis/nemesis_presentation.ts` | Dossier UI data projection, timeline formatting | Social/Psychological | `NemesisComponent`, `ChronicleComponent`, `MemoryComponent` | `nemesis.constants.ts` |
| `rivalry/rivalry_scheduler.ts` | Event-driven rivalry generation, `generateEventDrivenRivalry` | Social/Psychological, Event Ledger | `RivalryComponent`, `NemesisComponent` | `nemesis.constants.ts` |
| `rivalry/resolve.ts` | Duel/betrayal resolution, structural mutations (promotion, scarring) | Social/Psychological, Event Ledger | `RivalryComponent`, `NemesisComponent`, `ChronicleComponent` | `nemesis.constants.ts` |
| `rivalry/query.ts` | Cross-state nemesis/rivalry search (active + sleeping areas) | Social/Psychological | `NemesisComponent`, `RivalryComponent` | `nemesis.constants.ts` |
| `macro/macro_world.system.ts` | Ring 2 simulation kernel (`advanceMacroWorldTicks`), caravans, armies, weather, ecology | Physical, Event Ledger, Social/Psychological | `MacroWorldState`, `MacroSiteRecord`, `MacroCaravanRecord` | `macro_world.constants.ts` |
| `macro/macro_world_sync.ts` | Turn-boundary macro sync, `syncMacroWorldAtTurnBoundary`, `flushMacroWorldSyncForBulkTurns` | Event Ledger, Physical | `MacroWorldState`, `GameState` | `macro_world.constants.ts` |
| `macro/legends_simulator.ts` | Multi-century Legends worldgen input builder, `seedGameStateFromLegends` (Turn-1 figures, grudges, scars) | Social/Psychological, Event Ledger | `persistentEntities`, `MemoryComponent`, `ChronicleComponent` | `macro_world.constants.ts` |
| `macro/settlement_registry.ts` | Macro site ↔ area binding, shop economy profiles, cohort materialization | Social/Psychological, Physical | `MacroSiteRecord`, `ShopComponent`, `ChronicleComponent` | `macro_world.constants.ts` |
| `macro/macro_demographics.ts` | Cohort aging/birth/death, `advanceSiteCohortsForTick`, wild ecology | Social/Psychological, Physical | `CohortComponent`, `WildPopulationRecord` | `macro_world.constants.ts` |
| `macro/population_bridge.ts` | Cohort ↔ ECS promotion (`materializeSiteCohortResidents`), demotion tracking | Social/Psychological, Physical | `ChronicleComponent`, `MemoryComponent`, `NemesisComponent` | `macro_world.constants.ts` |
| `macro/cohort_identity_synth.ts` | Promoted cohort member identity generation, name/title assignment | Social/Psychological | `IdentityComponent`, `ChronicleComponent` | `macro_world.constants.ts` |
| `macro/cohort_demotion_helpers.ts` | Demoted entity handling, cohort count reconciliation | Social/Psychological | `CohortComponent`, `ChronicleComponent` | `macro_world.constants.ts` |
| `labor/designation.system.ts` | `DesignationComponent` mining/logging/farming/construction tiles | Physical, Social/Psychological | `DesignationComponent`, `TagsComponent`, `PositionComponent` | `labor.constants.ts` |
| `labor/job_registry.ts` | Work order management, tool/skill filters, priority queue | Social/Psychological, Physical | `JobComponent`, `TagsComponent` | `labor.constants.ts` |
| `labor/job_blackboard.ts` | Worker reservations, claim/release/expiration, `pruneExpiredReservations` | Social/Psychological | `JobReservationComponent` | `labor.constants.ts` |
| `labor/stockpile.system.ts` | `StockpileComponent` resource storage, capacity, filter tags | Physical, Social/Psychological | `StockpileComponent`, `InventoryComponent` | `labor.constants.ts` |
| `labor/workshop.system.ts` | `WorkshopComponent` production recipes, input→output, work amount | Physical, Social/Psychological | `WorkshopComponent`, `JobComponent` | `labor.constants.ts` |
| `labor/settlement.system.ts` | Settlement work zones, colonist assignment, haul tasks | Social/Psychological, Physical | `DesignationComponent`, `StockpileComponent` | `labor.constants.ts` |
| `ending/ambition.system.ts` | Personal ambition tracking, `evaluateActorAmbitions` | Social/Psychological, Event Ledger | `AmbitionComponent`, `MemoryComponent` | `ending.constants.ts` |
| `ending/end_condition.system.ts` | Campaign victory/defeat evaluation, `evaluateCampaignEndConditions` | Event Ledger, Social/Psychological | `ActiveCampaignEnding`, `MemoryComponent` | `ending.constants.ts` |
| `ending/succession.system.ts` | Heir eligibility, `listEligibleSuccessors` | Social/Psychological | `MemoryComponent`, `ChronicleComponent` | `ending.constants.ts` |
| `ending/item_legacy.system.ts` | Heirloom item history, `ItemLegacyComponent` | Social/Psychological | `ItemLegacyComponent`, `ChronicleComponent` | `ending.constants.ts` |
| `trigger/consequence_executor.ts` | Consequence action execution (`modify_standing`, `spawn_entity`, `set_tag`, etc.) | Event Ledger, Social/Psychological, Physical | `ConsequenceAction`, `GameState` | `trigger.constants.ts` |
| `trigger/player.ts` | Player-specific condition predicates | Event Ledger, Social/Psychological | `MemoryComponent`, `FactionComponent` | `trigger.constants.ts` |
| `trigger/quest.ts` | Quest-specific condition predicates | Event Ledger, Social/Psychological | `QuestLogComponent`, `MemoryComponent` | `trigger.constants.ts` |
| `trigger/social.ts` | Social condition predicates (standing, grudges, bonds) | Social/Psychological, Event Ledger | `MemoryComponent`, `FactionComponent` | `trigger.constants.ts` |
| `trigger/social_consequences.ts` | Social consequence actions (standing, relationship axes, grudges) | Social/Psychological, Event Ledger | `MemoryComponent`, `FactionComponent` | `trigger.constants.ts` |
| `trigger/systemic.ts` | Trap/systemic triggers, physical trap resolution | Physical, Event Ledger | `TagsComponent`, `FieldComponent` | `trigger.constants.ts` |
| `trigger/systemic_entity.ts` | Entity-based systemic triggers | Physical, Event Ledger | `TagsComponent`, `PositionComponent` | `trigger.constants.ts` |
| `trigger/ending_predicates.ts` | Campaign ending condition predicates | Event Ledger | `ActiveCampaignEnding` | `trigger.constants.ts` |
| `psychology/needs.system.ts` | `NeedsComponent` meters (rest, nourishment, shelter, comfort, social, safety), drivers | Physical, Social/Psychological | `NeedsComponent`, `HungerComponent`, `MemoryComponent` | `personality.constants.ts`, `schedule.constants.ts` |
| `psychology/thoughts.system.ts` | `Thought` decaying stackable thoughts, mood/stress, inspiration/mental break | Social/Psychological, Event Ledger | `MemoryComponent`, `Thought` | `personality.constants.ts` |
| `psychology/preferences.system.ts` | `PreferencesComponent` taboo tags, personalized deed reactions | Social/Psychological | `PreferencesComponent`, `MemoryComponent` | `personality.constants.ts` |
| `social/social_graph.system.ts` | `SocialGraphComponent` directed axes (loyalty/fear/respect/debt/resentment/affection), bonds | Social/Psychological, Event Ledger | `SocialGraphComponent`, `MemoryComponent` | `social.constants.ts` |
| `social/deed_reaction.ts` | `DeedReactionRule` evaluation, personalized witness responses | Social/Psychological, Event Ledger | `MemoryComponent`, `FactionComponent` | `social.constants.ts` |
| `social/opinion_calculator.ts` | Opinion modifier stacking, decay, `addOpinionModifier` | Social/Psychological | `OpinionModifierEntry`, `MemoryComponent` | `social.constants.ts` |
| `social/tag_affinity.ts` | Tag-based affinity scoring for social interactions | Social/Psychological | `TagsComponent`, `MemoryComponent` | `social.constants.ts` |
| `social/secrets_hooks.system.ts` | `SecretRecord` creation, knower propagation, exposure | Social/Psychological, Event Ledger | `SecretRecord`, `MemoryComponent` | `social.constants.ts` |
| `social/bond_synergies.ts` | Bond type definitions, synergy effects between bonded entities | Social/Psychological | `BondSlotRecord`, `SocialGraphComponent` | `social.constants.ts` |
| `social/exclusivity.ts` | Bond exclusivity rules (monogamy, rivalry) | Social/Psychological | `SocialGraphComponent`, `BondSlotRecord` | `social.constants.ts` |
| `social/privacy.ts` | Knowledge privacy gates, willingness to share | Social/Psychological | `MemoryComponent`, `SocialGraphComponent` | `social.constants.ts` |
| `social/household.system.ts` | Household membership, shared resources, domestic bonds | Social/Psychological | `HouseholdComponent`, `SocialGraphComponent` | `social.constants.ts` |
| `social/social_action_executor.ts` | Social verb execution (persuade, intimidate, gossip, flirt) | Social/Psychological, Event Ledger | `MemoryComponent`, `SocialGraphComponent` | `social.constants.ts` |
| `social/procedural_dialogue.ts` | Procedural dialogue generation from social state | Social/Psychological, Event Ledger | `DialogueComponent`, `MemoryComponent` | `social.constants.ts` |
| `social/deceased_soul_dialogue.ts` | Dead-soul willingness scoring, *Speak with Dead* corpse Q&A, reluctant-soul resurrection dialogue | Social/Psychological, Event Ledger | `DeceasedActorArchiveRecord`, `SocialGraphComponent`, `ReligionComponent` | `social.constants.ts` |
| `effects/activation_budget.ts` | Effect activation budget tracking, cost management | Event Ledger, Physical | `EffectComponent`, `ActivationBudgetComponent` | `modifiers.constants.ts` |
| `effects/actor_link_effects.ts` | Effects linked between entities (auras, bonds) | Event Ledger, Social/Psychological | `EffectComponent`, `ActorLinkEffectComponent` | `modifiers.constants.ts` |
| `effects/spatial_effects.ts` | Spatially anchored effects, radius queries | Physical, Event Ledger | `EffectComponent`, `PositionComponent` | `modifiers.constants.ts` |
| `combat/friendly_fire.ts` | Friendly fire disposition, companion graduated betrayal curve | Social/Psychological, Event Ledger | `FighterComponent`, `ControllerLinkComponent` | `friendly_fire.constants.ts` |
| `inventory/equipment_slots.ts` | Equipment slot definitions, `EquipmentSlotInstance[]` | Physical | `EquipmentComponent`, `ItemComponent` | `protocol_keys.constants.ts` |
| `lifecycle/age_stage.system.ts` | Age stage transitions, mortality checks | Social/Psychological | `ChronicleComponent`, `MemoryComponent` | `lifecycle.constants.ts` |
| `lifecycle/gestation_egg.system.ts` | Gestation/egg incubation, hatching | Social/Psychological, Physical | `GestationComponent`, `ChronicleComponent` | `lifecycle.constants.ts` |
| `lifecycle/reproduction.system.ts` | Reproduction, pregnancy, offspring generation | Social/Psychological, Physical | `ReproductionComponent`, `ChronicleComponent` | `lifecycle.constants.ts` |
| `map/map_generation_spawner.ts` | Entity/portal placement during map generation | Physical | `PositionComponent`, `TagsComponent` | `world_chunk.constants.ts` |
| `map/chunk_streaming.ts` | Streaming overworld chunk load/unload, prefetch cache eviction, resident window management | Physical, Event Ledger | `PositionComponent`, `GameState.chunkGrid` | `world_chunk.constants.ts` |
| `map/map_wake_respawn.ts` | Area/chunk wake respawn timer, `EncounterDirector` repopulation, `AreaRespawned` emission | Physical, Event Ledger | `GameState.areas`, `TagsComponent` | `world_chunk.constants.ts` |
| `map/site_materializer.ts` | Ring 2 site materialization on chunk/area wake: burnt tiles, smoke fields, ember heat, survivors, relics, caravan shops | Physical, Social/Psychological, Event Ledger | `MacroSiteRecord`, `ChronicleComponent`, `ShopComponent`, `FieldComponent` | `macro_world.constants.ts` |
| `physics/chunk_catchup.ts` | Analytical closed-form sleep catch-up (thermal/fluid/burnout settlement), colony area catch-up | Physical | `WorldChunk`, `GameState.areas` | `world_chunk.constants.ts` |
| `physics/fluid_physics.ts` | Voxel fluid simulation: depth, flow, pressure, evaporation, mixing | Physical | `WorldChunk` fluid plane | `world_chunk.constants.ts` |
| `physics/fluid_codec.ts` | Bit-packed fluid kind/depth codec for the SoA fluid plane | Physical | `WorldChunk` fluid plane | `world_chunk.constants.ts` |
| `physics/temperature_physics.ts` | 3D cellular heat diffusion, ambient convergence, `ignitionTempC` → `burnedTileId` + fire field | Physical | `WorldChunk` temperature plane, `FieldComponent` | `world_chunk.constants.ts` |
| `scheme/scheme_recruitment.ts` | Minion recruitment, morale/confession/abandonment evaluation, `SchemeEscalated` emission | Social/Psychological, Event Ledger | `SchemeComponent`, `AgreementComponent`, `MemoryComponent` | `nemesis.constants.ts` |
| `status/status_apply.ts` | Multi-stage status effect application (e.g., delayed poison progression) | Physical, Social/Psychological | `StatusEffectsComponent` | `protocol_keys.constants.ts` |
| `status/status_condition_semantics.ts` | Rich condition metadata (`blocksActions`, `blocksMovement`, `skipsTurn`, `confused`) for active status effects | Physical, Social/Psychological | `StatusEffectsComponent` | `protocol_keys.constants.ts` |
| `status/status_mutation_helpers.ts` | Status effect removal/clearing helpers (e.g., stance-gated effect pruning) | Physical, Social/Psychological | `StatusEffectsComponent` | `protocol_keys.constants.ts` |
| `status/status_tick.ts` | Active status effect turn advancement (duration, stacking, per-turn effects) | Physical, Event Ledger | `StatusEffectsComponent` | `protocol_keys.constants.ts` |
| `religion/clergy_rites.ts` | Clergy rite eligibility, atonement execution, deity favor adjustments | Social/Psychological, Event Ledger | `ReligionComponent`, `MemoryComponent` | `social.constants.ts` |
| `ending/ambition_state.ts` | Cycle-free pure ECS helpers for reading/mutating `AmbitionComponent` | Social/Psychological | `AmbitionComponent` | `ending.constants.ts` |
| `labor/farming.system.ts` | Territory fertility cap computation, farmer/bed/policy bonuses, crop yield | Physical, Social/Psychological | `DesignationComponent`, `StockpileComponent` | `labor.constants.ts` |
| `labor/pasture.system.ts` | Livestock linking as controlled actors (`ControllerLinkComponent.role = 'livestock'`) | Social/Psychological, Physical | `ControllerLinkComponent`, `ActorComponent` | `labor.constants.ts` |
| `labor/settlement_economy.system.ts` | Commerce multipliers for civic roles (Shopkeeper, Innkeeper, custom) | Social/Psychological | `ShopComponent`, `MemoryComponent` | `labor.constants.ts` |
| `labor/settlement_hubs.ts` | Hearthstone governance hub synthesis (territory, policy, production projections) | Social/Psychological | `GameState.households`, `DesignationComponent` | `labor.constants.ts` |
| `labor/settlement_policy.system.ts` | Merged settlement policy registry (Console defaults + `campaign.policies`) | Social/Psychological | `GameState.settlementPolicies` | `labor.constants.ts` |

---

## 6. Combat & Entity Systems

### 6.1 Unified Damage Pipeline

All damage sources (melee, traps, spells, environment) inject a `DamageComponent` onto the target containing `DamageInstance`s with `amount`, `sourceEntityId`, and semantic `tags` (e.g., `["spell", "lightning"]`). `damage.system.ts` aggregates damage, reduces HP, processes on-hit effects, and generates floating combat text. If HP reaches 0, a `DeathComponent` is attached; `death.system.ts` handles messages, XP, drops, and cleanup. This fully decouples the _cause_ of damage from its _resolution_.

### 6.2 Status Effects Engine

A declarative `StatusEffectDefinition` registry describes effects (duration, stat modifiers, per-turn damage/heal, behavior flags). `status-effect.system.ts` ticks every turn, removing expired effects and modifying stats via `getEffectiveStats()`. Behavioral flags describe _mechanics_ (`skipTurn`, `confused`), not _flavor_ (`stunned`, `frozen`) — so any number of thematic variants reuse `skipTurn: true` without code changes. The game loop queries generic helpers like `shouldSkipTurn()` and never inspects specific effect names.

### 6.3 Items, Equipment & Stat Model

- **Registries**: Items and Effects are defined declaratively in JSON as pure data objects keyed by string ID, enabling trivial serialization and future modding.
- **Inventory**: The player's `InventoryComponent` holds item `EntityId`s. Pickup removes `PositionComponent`; drop restores it.
- **"Bonus at Query Time"**: Equipment bonuses are _never_ baked into `FighterComponent`. `getEffectiveStats()` dynamically sums base stats with equipment and status effect bonuses on demand, preventing desyncs from forced item removal and composing cleanly with future modifiers (level-ups, curses).

- **Console Stances, Quotas & Ruleset Combat Delegation (`src/systems/stance.system.ts`, `src/systems/combat.system.ts`)**: `stance.system.ts` manages Tier 1 Console stance groups (`activeStanceGroups`), self-tag projections, and per-round triggered reaction quotas (`triggeredUsesThisRound`), reset automatically on each actor's `TurnStart` window (`lifecycle.system.ts`). Ruleset-specific melee exchanges, damage mitigation, and XP awards delegate cleanly through `RulesetContract`.

### 6.4 Reactions, Anchored Spatial Fields & Triggers

- **Reaction System**: `reaction.system.ts` evaluates `reactions.json` against source/target entities, matching on `tags` and `verbs` rather than entity IDs — enabling designers to author new mechanics entirely in data. Matched reactions delegate to the Trigger System for consequence execution (e.g., `change_area`, `apply_item_effect`, `emit_event`, `set_companion_stance`, `order_companion_target`).
- **Anchored Spatial Fields (`src/systems/field.system.ts`)**: `FieldComponent` supports stationary zones and `anchorEntityId`-bound mobile emanations synchronized on every `MovementStep` (`syncAnchoredFieldsForEntity`), handling illumination overrides, duration expiry, and ruleset aura entry hooks.
- **Trigger System**: `trigger.system.ts` acts as an orchestrator that executes data-driven `TriggerDefinition`s (`WHEN [event] IF [conditions] THEN [consequences]`). To maintain clean architecture, specific event routing and execution are delegated to domain-specific modules (`player.ts`, `quest.ts`, `social.ts`, `social_consequences.ts`, `systemic.ts`) within `src/systems/trigger/`.
- **Trigger Composer**: `trigger-composer.system.ts` handles runtime trigger generation, compiling reusable templates (`TriggerTemplate`) loaded from `trigger_templates.json` into valid `TriggerDefinition`s using global variable bindings (e.g., `$NEMESIS_NAME`) with support for numeric/boolean auto-unquoting, and injecting/removing them dynamically at runtime while safely rebuilding optimization routing buckets. Pair with an interactive editor panel in `editor_ui.ts` for previewing and baking.
- **Pacing Governor & Drama Director**: The Trigger System leverages a global `DramaTracker` (stored in the immutable `GameState`) to enforce pacing limits on emergent narrative events. Triggers can specify a `dramaCost` and cooldown periods. The pacing governor ensures events don't overwhelm the player, and executing a trigger checks these limits first. If blocked, the system can execute optional `fallbackConsequences`.
- **Interactive Terrain**: Doors, traps, shallow water, and other terrain features define interactions and movement costs directly in JSON definitions.

---

## 7. AI & Social Layer

### 7.1 Composable AI Pipeline, Companion Tactics & Factions

AI logic is split into discrete modules in `src/ai/` (`hunt`, `ranged`, `spell`, `follow`, `flee`, `wander`) composed into data-driven AI Profiles (`BEHAVIOR_REGISTRY` in `src/systems/ai.system.ts`). During an entity's turn, behaviors are evaluated in priority order until one returns an executable `Intent` — replacing monolithic `if/else` blocks and allowing complex archetypes (e.g., cowardly mage, tactical animal companion) to be built by mixing behaviors in data.

**Companion Stances, Follow Routing & Focus Orders (`src/ai/companion_targeting.ts`, `src/ai/follow.behavior.ts`, `src/systems/companion_commands.system.ts`)**: Allied entities linked via `ControllerLinkComponent` evaluate tactical directives (`stance: 'aggressive' | 'defensive' | 'passive' | 'hold'`, `commandTargetId`, `followDistance`, `leashRadius`) uniformly through `resolveAITarget` across `hunt`, `ranged`, and `spell`, while `followBehavior` routes toward the controller via `ROT.Path.AStar` and `canTraverseTile`. Players issue orders via right-click verbs (`command`, `order_attack`, `order_defend`, `order_follow`, `order_hold`, `order_target`), targeting mode, or the synthetic `__companion_orders__` dialogue tree, and swap positions cleanly when bumping into controlled allies in corridors.

**Factions as Global Entities & Attitude Resolution (`src/utils/faction.ts`)**: Factions are modeled as standard ECS Global Entities rather than hardcoded lookup tables. This allows them to naturally possess a `ChronicleComponent` (tracking their historical world events like schisms and alliances), `TagsComponent`, and `MemoryComponent`. Hostility and allied behavior resolve via `getFactionRelation` / `isHostile` combining `FactionComponent`, `HOSTILITY_MATRIX`, and 5-tier `AttitudeComponent`, enabling infighting, neutral NPCs, and allied summons/companions. AI modules utilize FOV for line-of-sight checks, and `AIComponent` tracks ability cooldowns.

**Memory Separation of Concerns**: AI combat tracking data (like `grudges`) is kept strictly separated from narrative state tracking (like boolean `facts` for dialogues). Mixing them creates brittle code that can falsely trigger AI hostility.

### 7.2 Identity, Personality & Chronicle

- **Chronicle, Memory & Pairwise Social Graph**: Important NPCs have a `ChronicleComponent` tracking player interactions, scars, relationships, and history. `MemoryComponent` stores `knowledge` (rumors, locations), `interaction counters`, `grudges`, `thoughts`, and `personality facets`/`values`, while sparse pairwise directed relationship axes (`loyalty`, `fear`, `respect`, `debt`, `resentment`, `affection`, `attraction`, plus open campaign axes), timed decaying `OpinionModifierEntry` records, typed `BondSlotRecord`s, deceased `targetMemorial` snapshots, and persisted `discoveredInsights` live in `SocialGraphComponent` (`src/systems/social/social_graph.system.ts`).
- **Identity Generation**: Promoted NPCs receive `IdentityComponent` via data-driven tables keyed by `{templateId}_identity` convention (e.g., `"orc"` → `"orc_identity"` in `identity_generation.json`).
- **Personality**: NPCs possess values, goals, and facets (cowardice, generosity). Extreme memories mutate facets permanently as "core memories". Personality weights AI behavior selection and gates dialogue options.

### 7.3 Dialogue, Quests & Knowledge Brokering

*For full deep-dive architectural specifications, end-to-end dataflow diagrams, and identified gaps, see [`docs/QUEST_AND_NARRATIVE_ARCHITECTURE.md`](./QUEST_AND_NARRATIVE_ARCHITECTURE.md).*

- **Dialogues**: JSON trees (`DialogueTreeSchema`) with conditional gating against `MemoryComponent` (faction standing, grudges, personality, and relationship axes). Options dispatch configurable effects via the trigger system.
- **Quests**: Data-driven structures with observable objectives tracked via `QuestLogComponent`. Subsystems emit generic events that `quest.system.ts` listens to, decoupling combat from quest logic. Supports `AND`/`OR` logical operators for branching resolutions.
- **Knowledge**: NPCs learn about world events through delayed propagation in the social graph. The player uses dialogue verbs (`ask_about`, `gossip`) to acquire knowledge dynamically. Rumors spread organically and decay over time. Knowledge sharing is gated dynamically: NPCs with high loyalty or fear are more willing to share rumors (evaluated via `getWillingnessToShare()` which considers relationship axes), while high resentment blocks it.

### 7.4 Trade & Barter Economy

Entities with a `ShopComponent` act as merchants. `getEffectivePrice` dynamically evaluates NPC markup, faction standing, personality facets, social states (`annoyed`/`grateful`), and relationship axes (`loyalty`, `fear`, `debt` reduce markups, while `resentment` increases markups). Social verbs (`intimidate`, `persuade`) use personality-weighted contests (boosted by active relationship values like fear and respect) to temporarily modify pricing. Depleted inventories generate procedural fetch quests via the existing quest template system.

### 7.5 Scheme Simulator & Investigation

`scheme.system.ts` ticks independently within the `ROT.Scheduler.Action` loop. Villains pursue JSON-defined `SchemeRecipe`s that are dynamically assembled at runtime by the Scheme Compiler using `PhaseBlock`s. As the player defeats minions, combat drops randomized clues; `investigation.system.ts` updates the `MemoryComponent.knowledge` on the player entity. The Investigation Board UI acts as a filtered view of the player's knowledge (specifically targeting the `clue` type and `scheme` tags), allowing the player to naturally review discovered evidence and expose active schemes without duplicating state. Schemes feature dynamic resilience: recruitment utilizes MICE-based profiling mapped to NPC personality facets, node disruption triggers local repair and confession logic based on `compromiseScore`, and escalating countermeasures trigger via `conspiracyAwareness`. Schemes survive mastermind deaths by transferring ownership and continuing in a leaderless momentum state.

### 7.6 Rivalry & Power Struggles

`rivalry.system.ts` provides autonomous background conflicts for persistent entities and handles the core simulation loop (`processRivalries`, `generateEventDrivenRivalry`). The system delegates heavy lifting to strict domain modules: `query.ts` handles searching across active/inactive states for nemesis entities, and `resolve.ts` applies structural mutations (like promotion and scarring). Outcomes of rivalries (such as death, promotion, or status effect changes) deterministically resolve off-screen and propagate as `RivalryResolved` events.
This connects to the knowledge and gossip systems: major power shifts result in rumor propagation (`gossip.system.ts`) and add verifiable knowledge (`knowledge.system.ts`) to NPCs. Trade mechanics (`trade.ts`) also reflect rivalry impacts by imposing markup penalties on merchants whose suppliers suffer vacancies in the top-tier hierarchy.

### 7.7 Nemesis Surfacing & Narrative UX

The Nemesis Surfacing system makes hierarchy events, rivalries, and combat encounters legibly dramatic and narratively sticky:

- **Combinatorial Bark Pools**: Instead of hardcoding dialogue, barks (encounter, cheat death, victory taunt) are resolved dynamically from the entity's active semantic tags and traits, creating highly varied, emergent dialogues.
- **Narrative Throttling & Throttled Encounters**: Nemesis entities track player encounters via `lastEncounterTurn` to prevent spamming introduction callouts.
- **Player Dossier & Timelines**: The Dossier UI provides a dedicated Player Timeline Section presenting the player's personal chronicle chronologically alongside active faction hierarchies and notable NPC records.
- **Dramatic Pacing & Accessibility**: Resurrection events trigger a controllable visual pause (`DRAMATIC_PAUSE_DURATION_MS`) to give events dramatic weight, which can be bypassed via the `reduceDramaticDelays` accessibility setting.

---

## 8. Rendering & UI

*For UI standards, dark-fantasy theme architecture, and `ICartridgeUIAdapter` contracts, see [`docs/UI_UX_STANDARDS.md`](./UI_UX_STANDARDS.md).*

- **Decoupled 60Hz Presentation Loop & Presenter**: Simulation step loops do not invoke DOM panel updates or canvas draws directly. Instead, `startGlobalPresenterLoop()` in `src/core/session_controller.ts` runs on `requestAnimationFrame` at 60Hz, consuming dirty domains flagged in `src/core/presentation_queue.ts` via `markDirtyFromStateDiff()`. Frame updates dispatch selectively to affected UI panels and canvas passes through `renderPresenterFrame()` in `src/rendering/presenter.ts`. Transient visual effects (VFX) expire at 60Hz in the presentation loop and tag `PresentationDomain.VFX` without triggering state persistence cascades.
- **Presentational Viewport Projector (`src/rendering/viewport_snapshot.ts`)**: Projects the simulation state into an immutable `ViewportSnapshot` DTO (`buildViewportSnapshot(state, viewportW, viewportH)`). Isolates all reads of `GameState`, `spatialIndex`, `cachedFov`, entity component queries, z-ordering, crosshairs, tooltips, and fog metrics, keeping the rendering layer purely presentational.
- **Pure Dumb Canvas Renderer (`src/rendering/renderer.ts`)**: Translates presentational `ViewportSnapshot` cells (including up to `MAX_RENDER_DEPTH_LAYERS = 3` depth-dimmed lower Z strata beneath `open_air` tiles and non-moving `cameraZOffset` peeking) into characters/sprites on `ROT.Display`. Features zero imports from `src/core/ecs/*`, `src/types/components.types.ts`, or `src/types/game-state.types.ts`, and implements cell-level dirty diffing (`drawCell()`) with full invalidation on area switches, theme shifts, or zoom changes.
- **Unified Preact Gameplay UI Host (`src/rendering/ui/`, see Section 9.30)**: All gameplay HUD cards, menus, and modals mount inside `#ui-root` (`<AppUiRoot />`) driven by per-domain `uiStore` selectors and shared semantic primitives (`src/rendering/ui/primitives/*`) across `--ui-*` tokens (`obsidian-brass`, `parchment`, `retro-crt`):
  - **HUD Landmarks (`src/rendering/ui/hud/`)**: `ChronosStrip.tsx` (TB/RTwP, zoom, camera Z-peek, Settings), `VitalsCard.tsx`, `CommandDockCard.tsx` (live `<Keycap>` badges & `🗺️ Legends`), `TacticalScannerCard.tsx`, `ChronicleLogCard.tsx`, `BottomActionDock.tsx` (10 banks, stance dials, action budget pips, End Turn), `AlertsStack.tsx`, and `VerbMenuPopover.tsx`.
  - **Console & Cartridge Modals (`src/rendering/ui/modals/`, `cartridges/`)**: `ConsoleModalHost.tsx`, `ConsoleDossierView.tsx` (4 tabs + `PaperDollWidget` + `CompactStashWidget`), `TradeModal.tsx`, `DialogueModal.tsx`, `QuestsModal.tsx`, `InvestigationModal.tsx`, `FactionsModal.tsx`, `NemesisDossierModal.tsx`, `LedgerModal.tsx`, `LegendsModal.tsx` (`Shift+H`, 5-tab Ring 2/Legends browser), `HelpModal.tsx` (`F1`), plus Cartridge adapters (`DnD35eCharBuilderModal`, `DnD35eLevelUpModal`, `DnD35eSheetModal`, `DnD35eSpellbookModal`, `DnD35eQuickcastOverlay`).
  - **Canvas Overlays (`vfx_overlay.ui.ts`, `tactical_overlay.ui.ts`)**: Pure Canvas/DOM overlays inside `#game-canvas-wrapper` for floating combat text, fog dimming, and tactical reach/AoE highlights. *(Legacy imperative DOM Campaign Editor views in `src/rendering/editor_ui.ts` remain scoped to `#editor-layout` pending Phase 44.)*
- **Fog of War**: Uses a transparent overlay `<canvas>` in sprite mode to dim out-of-sight tiles, while in ASCII mode it falls back to native foreground color dimming.
- **Camera**: Handles viewport offsets, keeping the player centered on maps larger than the screen.
- **Styling**: CSS modularized by domain in `src/styles/`, aggregated via `@import` in `index.css`.
- **View Controls**: CSS 3D transforms (Rotate 45°, 3D Tilt) on the canvas wrapper for 2.5D visuals without complicating the 2D renderer.
- **Aspect Ratio & Viewport-Proportional Zoom (`src/constants/display.constants.ts`, `src/rendering/display.ts`)**: Controlled programmatically by syncing `ROT.Display` grid dimensions and tile pixel/font span (`DEFAULT_VIEWPORT_TILE_HEIGHT_PERCENT = 0.04` scaled by `state.zoomLevel` in `[MIN_ZOOM_LEVEL = 0.5, MAX_ZOOM_LEVEL = 3.0]` with `ZOOM_STEP_DELTA = 0.2`) so tile scale stays proportional across resolutions. Aspect ratio constants are injected via `--game-aspect-ratio`.

### 8.1 RTwP Auto-Pause Pipeline (`src/core/auto_pause.ts`)

- **Purpose**: Stop real-time simulation automatically on player-relevant developments, without polling.
- **Seam**: `evaluateAutoPause(before, after, actorEntityId)` is invoked by `applyIntentWithCost()` in `src/core/game-loop.ts` **after** all stabilisation and cadence systems have run, but **before** the event drain. This guarantees perception events are ledgered, presented, and acted upon in the same turn they occur.
- **Guards**: Only player-initiated intents can pause; turn-based mode never pauses; an already-paused simulation short-circuits.
- **Signals** (evaluated in priority order by `detectAutoPauseSignals()` in `src/core/auto_pause_signals.ts`):
  1. **Sighting** — `getVisibleHostileEntityIds()` (pure query in `src/systems/map.system.ts`) is diffed against a transient `Set<EntityId>` of currently sighted hostiles. Newcomers emit `GameEventType.EntitySpotted` (importance `high` for nemeses, `low` otherwise). The set is rebuilt from the live visible set every evaluation so dead or reused ids cannot suppress future pauses.
  2. **Low health** — player `FighterComponent` ratio compared against `lowHealthThresholdPercent`.
  3. **Detrimental status** — set-difference of the player's `StatusEffectsComponent.activeEffects` against the pre-intent state, filtered by the campaign registry's `detrimental` flag.
  4. **Narrative** — scans the tick's events for clue, dialogue, world-event, investigation-stall, nemesis-promotion, and scheme-escalation types.
- **Configuration**: `AutoPauseSettings` lives in `PlayerSettings` (`localStorage`), never in `GameState`. Defaults and thresholds are in `src/constants/autopause.constants.ts`.
- **Ownership**: The systems layer stays event-free — `map.system.ts` exposes only a pure query; event construction and transient dedupe live in `core`.

### 8.2 Transient Modal Stack (`src/core/modal_manager.ts`)

- **Purpose**: Centralize LIFO modal nesting and RTwP pause synchronization across all overlays.
- **State**: An in-memory `ModalFrame[]` plus a `baselinePaused` snapshot. Never serialized into `GameState`, so no save migration is involved; `GameState.uiMode` remains the authoritative rendered mode.
- **API**: `openModal()` / `closeTopModal()` / `toggleModal()` mutate `uiMode` and RTwP pause state together; `pushModal()` / `popModal()` / `getCurrentModal()` / `hasModalsOpen()` / `clearModals()` expose the stack.
- **Pause invariant**: The pause state in force when the outermost modal opened is restored when the stack empties. A manual pause therefore survives opening and closing any overlay. When no baseline exists (a save loaded with a modal `uiMode`), the pause flag is left untouched rather than force-resumed.
- **Lifecycle**: `clearModals()` runs on new game and save load (`src/core/bootstrap.ts`) so persisted `uiMode` can never desync from an empty stack.
- **Input (`src/core/input/modal_input.ts`)**: `MODAL_BINDINGS` handles stackable panels (`Debug`, `Settings`, `Factions`, `Quests`, `Investigation`, `Dossier`, `Ledger`), while dedicated modal handlers process `UIMode.CartridgeModal` (delegating dock shortcuts & Escape policy to `CartridgeModalDescriptor`), `UIMode.Dialogue` (`Escape` closes, digit keys `1`–`9` select visible options including synthetic companion orders), `UIMode.Trade` / `UIMode.Services` (`Escape` returns to `Game`), `UIMode.Inventory`, and `UIMode.VerbMenu` (`1`–`N`, `Enter`, `Escape`). Modal overlays consume all input; another modal's shortcut opens it on top, enabling nesting (e.g. Dossier over Investigation).

### 8.3 Shared Sprite Packs, Per-`spriteId` Fallback & User Tileset Selection

- **Central Repositories & Catalog (`public/data/sprite_packs/`)**: Shared `32×32` atlas bundles live under `public/data/sprite_packs/<packId>/pack.json` and are indexed declaratively in `public/data/sprite_packs/catalog.json` (`SpritePackCatalogSchema`, including `attribution` and `fallbackPackIds`).
  - `dcss` (`CC0 1.0`, generated via `scripts/pack-dcss-sprites.ts` from `Dungeon Crawl Stone Soup Full` + `Oct-5-2010/spells`): **6,185** unique `32×32` sprites across 9 sheets (`dungeon`, `monsters`, `items`, `actors`, `effects`, `spells`, `misc`, `gui`, `player_layers`) plus **118** canonical aliases matching legacy campaign keys (`tile_*`, `actor_*`, `monster_*`, `item_*`).
  - `32rogues` (`Copyright 2024 Seth Boyles`, non-redistributable free-use terms, synced via `scripts/generate_sprite_mappings.ts`): **8** sheets (`tiles`, `rogues`, `monsters`, `items`, `animals`, `animated_tiles`, `autotiles`, `items_palette_swaps`).
- **Priority-Ordered Per-`spriteId` Fallback (`src/utils/sprite_pack.ts`)**: `resolveThemeSpriteSheets(theme)` orders `theme.spritePacks` from lowest-priority fallback (`length - 1`) to highest-priority primary (`0`), scoping shadowed duplicate `sheetId`s (`<packId>__<sheetId>`) while letting the highest-priority owner keep the bare `sheetId` and applying campaign-local `theme.spriteSheets` overrides last. Because `compositeAtlas` (`src/rendering/sprite_atlas.ts`) populates `mergedTileMap[spriteId]` in sheet iteration order, primary packs override per `spriteId` cleanly while unmapped IDs fall back seamlessly to lower-priority packs.
- **Runtime Pack Switching & Attributions (`src/core/loader/sprite_pack_loader.ts`, `src/rendering/procedural_sprites.ts`, `src/rendering/ui/settings_attributions.ts`)**: `resolveEffectiveThemeWithPreference` applies `settings.visualFeedback.preferredSpritePack` on top of sprite campaigns (leaving ASCII campaigns ASCII by default), `hydrateCampaignSpritePacksForTheme` loads needed packs on demand when `configureDisplayForCampaign` switches atlases live, and Settings renders both the dynamic pack selector and `Credits & Attributions` cards directly from catalog/pack metadata (`CREDITS.md` mirrors all notices at repo root).
- **Disk & Coordinate Integrity Validation (`scripts/run-validator.ts`)**: Validates every pack manifest, `catalog.json` cross-reference, PNG existence on disk, and checks that every `[x, y]` coordinate in every sheet stays strictly within the PNG dimensions.

### 8.4 Contextual Verb Illumination

- `getVerbOptionsForTarget()` in `src/systems/apply.system.ts` returns every engine `Verb` flagged `valid`, delegating validity to `getValidVerbsForTarget()` (including dungeon skill verbs and companion tactical orders `command` / `order_attack` / `order_defend` / `order_follow` / `order_hold` / `order_target`) so interaction resolution has a single source of truth.
- `GameState.verbMenu.verbOptions` carries that DTO to `renderVerbMenu()`, which lists all verbs: applicable ones are illuminated and numerically numbered, inapplicable ones are dimmed and unselectable. Numbering stays aligned with `availableVerbs`, so keyboard selection logic (`1`–`N` / `Enter`) is unchanged.
- `verbMenu` is not part of `SerializedGameState` and load forces `VerbMenu → Game`, so the richer DTO is migration-free.

### 8.5 Investigation Board Filtering

- Chips are declared data-first in `src/constants/investigation_filter.constants.ts` (`INVESTIGATION_FILTERS`) with tag, knowledge-type, and suspect-component predicates — no magic strings in the view.
- `src/rendering/ui/investigation_filters.ui.ts` renders a fixed-height, non-wrapping `#investigation-filters` toolbar so filtering never reflows the panes.
- The active chip lives in module-scope view state in `src/rendering/ui/investigation.ui.ts`, because the board is fully re-rendered on every `PresentationDomain.Modals` dirty frame; a persisted preference would require a `PlayerSettings` field.
- Empty states distinguish "nothing discovered yet" from "nothing matches this filter".

---

### 8.6 Campaign Editor Developer Tooling (Milestone 76 — M76 Subsystems)

- **Path Normalization (`src/editor/validation_path.ts`)** — `toFormPath()` unifies dot, bracket, and slash dialects from sub-validators into canonical `/section/index` paths. `isPathPrefix()` and `splitPath()` provide ancestor/descendant queries. No validator assertions were modified; the normalization is applied at ingestion time so existing test assertions remain intact.
- **Accordion Persistence (`src/editor/validation_navigator.ts` + `zod_form_renderer.ts`)** — A module-level `expandedPaths: Set<string>` survives `renderWorkspace()` DOM replacements. `expandAncestors()` opens all parent sections programmatically for jump-to-error navigation. Each `<details>` wrapper tags its path with `.dataset.fieldPath` for DOM selection by `revealField()`.
- **Reverse-Reference Index (`src/editor/reference_index.ts` + `src/rendering/ui/where_used.ui.ts`)** — `ReferenceIndex` caches over `CampaignData` identity via `WeakMap<CampaignData, ReferenceIndex>` so the index rebuilds only when the controller swaps the active document. `queryUsages()` returns `ReferenceUsage[]` keyed by canonical target ID. `getReferenceOptions()` (forward lookup) and `ReferenceIndex` (reverse lookup) share registry awareness without duplicating resolution logic.
- **Persistent Validation Dock (`src/rendering/ui/validation_panel.ui.ts`)** — Replaces the previous `.innerHTML` hover popup in `editor_toolbar.ts`. The dock uses native `createElement()` / `textContent`; clicking an error row triggers `revealField('', path)` via `onNavigate`. Module-level persistence of errors feeds both `updateToolbarState()` and the workspace sub-editors.
- **Static-Only Playtest Spawn (`src/rendering/ui/area_playtest_menu.ui.ts` + `sessionStorage`)** — Right-click on a static tile resolves coordinates via `display.eventToPosition()`; the menu verifies `tileDef.walkable` before writing `editor_playtest_spawn` JSON to `sessionStorage`. `startNewGame()` accepts an optional `spawnOverride?: { areaId; x; y }` (`SpawnOverride` interface exported from `src/core/bootstrap.ts`) without polluting persistent saves.
- **Strict Touch Scope (D6)** — All six new M76 files contain zero `.innerHTML`; modified files (`editor_toolbar.ts`, `zod_form_renderer.ts`, `dialogue_editor.ts`, `area_editor.ts`) converted their M76-touched components. Pre-existing `.innerHTML` in untouched legacy blocks preserved.
- **Ruleset Cartridge Parity & System Content Hydration** — The Campaign Editor respects the 2-tier (`Ruleset -> Campaign`) and 3-tier (`Engine -> System Content -> Campaign Content`) hierarchy:
  - **Ruleset-Aware Creation**: `#btn-editor-new` opens a modal allowing authors to pick the ruleset (`🐉 D&D 3.5e` or `⚔️ Classic`) and starting template (Blank Slate with appropriate archetypes or cloning an existing campaign).
  - **Dynamic ViewGroup Resolution**: Activity Bar, Sidebar, and Workspace panes resolve view tabs through `ruleset.getEditorViewGroups(VIEW_GROUPS)` rather than static tables.
  - **Bundled Campaign Browser**: The Welcome/Splash screen lists disk campaigns alongside IndexedDB workspaces, grouped by ruleset.
  - **Foreign-Key Dropdowns**: `getReferenceOptions()` resolves system-level `archetypeId` choices from `doc.systemContent.archetypes` with `[ARCHETYPE]` badges.
  - **Automated Re-Hydration**: Switching `manifest.rulesetId` or creating blank campaigns triggers dynamic fetching of Tier 2 system content files (`archetypes`, `classes`, `skills`, `feats`, `spells`) via `loadRulesetSystemContent()`.

### 8.7 Tactical Viewport Overlay, Floating Side HUD & Pointer UX (Milestone 77)

- **Tactical Viewport Projector (`src/rendering/tactical_snapshot.ts`) & View (`src/rendering/ui/tactical_overlay.ui.ts`)** — Computes `TacticalViewportDTO` during `buildViewportSnapshot()` (player screen-space torchlight origin, visible unit HP ratios, `getFactionRelation` hostility attitudes, active status effect color pips, and Bresenham path preview steps). Rendered onto `<canvas id="tactical-overlay">` inside `#effects-overlay` so `renderer.ts` stays 100% ECS-free and `mountDisplayWithFogOverlay` invariants remain untouched.
- **Transient Pointer State (`src/core/hover_state.ts`) & Mouse Controller (`src/core/input/mouse_input.ts`)** — Stores hovered world tile coordinates and right-click popover anchors outside `GameState`. Moving the pointer across tiles marks `PresentationDomain.Map` and `PresentationDomain.HUD` dirty only on tile coordinate transitions; left-click dispatches standard `MoveIntent`/`WaitIntent`/`PickUpIntent`/`FireAimedIntent` actions via `queuePlayerIntent()`; right-click opens `UIMode.VerbMenu` anchored near the pointer.
- **Runtime 2D Sprite Mode & Procedural Atlas (`src/rendering/procedural_sprites.ts`)** — Evaluates `isEffectiveSpriteMode(campaign)` from `getSettings().visualFeedback.renderMode` (`'auto' | 'sprites' | 'ascii'`). Synthesizes a 32×32 pixel-art fallback sprite atlas in memory when 2D Tiles mode is toggled on campaigns without PNG sprite sheets.
- **Decomposed Side HUD Modules (`src/rendering/ui/hud_paperdoll.ui.ts`, `hud_alerts.ui.ts`, `hud_dock.ui.ts`)** — Provide an always-visible mini paper-doll and `[1]–[5]` quick-use belt, RimWorld-style right-edge alert ribbons, a clickable command dock with live keybind badges, and categorized message log filter tabs (`All | Combat | Speech | World`) inside foldable side-stack cards.

---

## 9. Pluggable Ruleset Cartridge Architecture (`src/rulesets/`)

To support multiple tabletop RPG rulesets (starting with the original lightweight roguelike ruleset as `classic` and D&D 3.5e as `dnd35e`, with future support for `pf2e`, `brp_d100`, `gurps`, etc.) without polluting ECS components or inventing a brittle JSON meta-language, the engine separates **The Shared Console Substrate** from **Pluggable Ruleset Cartridges**:

```
src/
├── core/          <-- Shared Console: ECS storage, RNG, Event Bus, Save/Load, Scheduler
├── map/           <-- Shared Console: Generators, FOV, SpatialIndex (N×N footprints), Cover/LOS
├── systems/       <-- Shared World Simulation: Fluids, Weather, Factions, Schemes, Dialogue, Director
├── rendering/     <-- Shared Viewport/ASCII/Sprites/VFX + Ruleset UI Slot Providers
└── rulesets/      <-- Pluggable Ruleset Cartridges (Domain-Driven Contracts)
    ├── ruleset.types.ts  <-- RulesetContract interface & port definitions
    ├── registry.ts       <-- Runtime Ruleset Cartridge Registry & DI resolver
    ├── classic/          <-- Original lightweight roguelike ruleset (Milestones 1–81)
    └── dnd35e/           <-- D&D 3.5e ruleset cartridge (6-Layer Pyramid)
```

### 9.1 Core Principles & Boundaries

- **Domain-Driven `RulesetContract` Injection**: Rather than scattering `if (state.rulesetId === 'dnd35e')` across core loops, `src/core/` and `src/systems/` delegate ruleset-specific resolution (attack/damage/save math, skill/ability checks, turn/action economy budgets, reactive interrupts/AoOs, entity template hydration, and character sheet/HUD/editor views) to the active `RulesetContract` resolved from `state.campaign.rulesetId`.
- **Isolated Ruleset Schemas & Components**: Each cartridge under `src/rulesets/<rulesetId>/` defines its own strict TypeScript interfaces, ECS component payloads, and Zod campaign schemas—avoiding "Uber-Component" optional-property bloat and obeying the **Rule of Three** (only promoting concepts to the shared `RulesetContract` when multiple cartridges share a concrete port).
- **Shared Core Spatial Upgrades**: Tactical grid capabilities discovered during ruleset engineering (such as $N\times N$ creature footprints, multi-entity tile occupancy for `Tiny` creatures, reach rings, and Bresenham corner-to-corner cover raycasting) are implemented in `src/map/` and `src/core/` with backward-compatible defaults (`1×1` footprint for `classic`) so every ruleset benefits from spatial engine enhancements.
- **End-User & Campaign Hierarchy (`New Game -> Ruleset Selection -> Campaign Selection`)**: Every campaign manifest (`campaign.json`) declares a `rulesetId` (`"classic"`, `"dnd35e"`, etc.). Players first select a Ruleset and then choose among campaigns bound to that ruleset; the Campaign Editor similarly scopes its forms and validators to the active campaign's `rulesetId`.
- **Git Integration Trunk**:
  - Multi-ruleset infrastructure (`Phase 13`) and the D&D 3.5e cartridge (`Phases 14–31`, originally developed on the `DND35` branch) are integrated onto `main` behind the strict `RulesetContract` boundary.

### 9.2 Three-Tier Separation: Rules Engine vs. System Content vs. Campaign Content (Milestone 100)

Every ruleset follows a strict **3-Tier Separation** between mechanical laws, ruleset-wide "Core Rulebook" definitions, and adventure-specific "Campaign Module" content:

1. **Tier 1 — Rules Engine (`src/core/`, `src/map/`, `src/systems/`, `src/rulesets/<rulesetId>/`)**:
   - Pure TypeScript mathematical and mechanical building blocks: progression curve formulas (`full`, `three_quarters`, `half` BAB; `good`, `poor` saves), 18-type bonus stacking rules, `d20` roll bounds, `1-2-1-2` diagonal distance & corner blocking, 5-tier round action budgets, LIFO Attack of Opportunity interrupt stack, typed damage mitigation (`DR`, Energy Resistance, Hardness), and Vancian/spontaneous slot state machines.
   - Contains **zero** hardcoded classes, creature statblocks, feat tables, skill lists, or spell definitions in `.ts` files.
2. **Tier 2 — System Content ("Core Rulebooks" — `public/data/rulesets/<rulesetId>/`)**:
   - Declarative JSON registries shared across all campaigns that use `<rulesetId>`:
     - For `dnd35e`: **888** modular JSON files shallow-merged into `campaign.systemContent` across `classes/` (26 core, NPC, and prestige classes), `races/` (87 playable races, monster chassis, True Dragon & Elemental ladders), `domains/` (22 Cleric domains), `skills/` (50 SRD skills), `feats/` (125 feats), `spells/` (257 modular spells across levels 0–9), `items/` (242 mundane/magic items), `conditions/` (31 declarative SRD conditions), `templates/` (13 templates), `creature_types/` (15 creature type engines), and `subtypes/` (20 subtypes), plus root registries (`effects.json`, `status.json`, and `item_enhancements.json` with 16 first-class enhancements) = **891** total JSON files.
     - For other cartridges (e.g. `classic`): Cartridge-specific registries declared via `RulesetContract.getSystemContentFiles()` without fabricating dummy files for foreign concepts like feats or spells (`classic` returns `[]`).
     - Optional base `items.json`, `entities.json`, `status.json`, and `effects.json` shared across all campaigns of that ruleset.
3. **Tier 3 — Campaign Content ("Adventure Modules" — `public/data/campaigns/<campaignId>/`)**:
   - Adventure-specific maps (`areas.json`, `tiles.json`), creature & loot placement (`spawn_pools.json`, `encounter_profiles.json`, `rules.json`), factions, villains, schemes, quests, dialogues, triggers, and campaign-specific entity/item overrides.
   - During campaign loading (`src/core/loader.ts`, `tests/helpers.ts`, `scripts/run-validator.ts`), the loader reads `manifest.rulesetId`, delegates to `RulesetContract.getSystemContentFiles()` to fetch the cartridge's system files into `campaign.systemContent` (shallow-merging multiple file descriptors that share the same `key`), calls `RulesetContract.parseSystemContent()` to validate them with the cartridge's schemas, and merges any base system records beneath the campaign's records (`{ ...systemRecord, ...campaignRecord }`).

### 9.3 Cartridge Isolation for System Content Schemas

To prevent schema contamination across rulesets, System Content schemas are **strictly owned by their respective cartridges**:

- **Shared Campaign Boundary (`src/types/campaign/system_content.ts`, `src/types/campaign.types.ts`)**: The shared `CampaignDataSchema.systemContent` is typed as an opaque record (`GenericSystemContent = Record<string, unknown>`), keeping the shared console completely agnostic of system concepts like BAB curves, spell schools, or feat trees.
- **Cartridge Domain Schemas (`src/rulesets/<rulesetId>/types/`)**: Each ruleset cartridge defines and exports its own typed Zod schemas (e.g., `DnD35ArchetypeSchema`, `DnD35ClassSchema`, `DnD35FeatSchema`, `DnD35SpellSchema` in `src/rulesets/dnd35e/types/dnd35e_system.types.ts`).
- **Contract Seam (`RulesetContract`)**: Each cartridge declares its system file manifest via `getSystemContentFiles(): ReadonlyArray<RulesetSystemFileDescriptor>` and optionally validates them via `parseSystemContent(raw)` and `validateCampaignRuleset(campaign)`.

### 9.4 Shared Console Primitives & Symmetrical Actor Architecture (Phase 21, Milestones 102–105)

In strict accordance with **AGENTS.md Rule 16** (Three-Tier Placement Heuristic), **Rule 17** (Baseline Rules + Declarative Overrides), and **Rule 18** (Universal Actor Symmetry), Phase 21 elevated reusable simulation primitives to the Core Console while keeping tabletop-specific mathematical laws in the Cartridge:

1. **Shared Console Primitives (Tier 1 — `src/types/components.types.ts`, `src/systems/`)**:
   - **`matchesEntityTagCondition` (`src/systems/reaction.system.ts`)**: Pure zero-allocation entity and effect tag matcher (`targetTagsAll`, `targetTagsAny`, `effectTagsAny`) empowering conditional combat bonuses, bane weapons, and saving throw modifiers across all rulesets.
   - **`PropertyOverlayComponent` (`src/types/components.types.ts`)**: Serializable, non-destructive overlay stack for priority-ordered temporary form modifications (*Wild Shape*, *Polymorph*, *Enlarge Person*, templates) with turn-based durations and reversion semantics.
   - **`ControllerLinkComponent` (`src/types/components.types.ts`, `src/core/ecs/ecs_ownership.ts`, `src/core/ecs/ecs_lifecycle.ts`)**: Links minions, familiars, summoned allies, and spiritual weapons to their controller entity, handling automatic turn-counter expiration and foreign-key floor transitions.
   - **`ResourcePoolComponent` (`src/types/components.types.ts`)**: Modular charge pools (`rage`, `turn_undead`, `smite_evil`, `wild_shape`, `ki`) with configurable refresh cycles (`round`, `encounter`, `short_rest`, `rest_8h`).
   - **`TacticalDoctrineComponent` (`src/types/components.types.ts`)**: Stores dynamic tactical stance sliders (*Power Attack*, *Combat Expertise*) and reaction toggles (*Deflect Arrows*, *Cast Defensively*) to preserve fluid RTwP and turn-based flow without mid-combat modal interruptions.
   - **Mobile Spatial Emanations (`src/systems/field.system.ts`)**: `FieldComponent` supports `anchorEntityId` tracking mobile auras (*Silence*, *Magic Circle*), LoS/LoE blocking, and tag suppression (`verbal_casting`, `magical`).
   - **Multi-Mode Movement & 5-Tier Attitude (`src/types/`, `src/utils/faction.ts`)**: Added `MovementModes` (`land`, `fly`, `swim`, `burrow`, `climb`) with flight maneuverability and expanded `AttitudeTier` (`hostile`, `unfriendly`, `indifferent`, `friendly`, `helpful`, `neutral`).
   - **Anatomical Equipment Topologies (`src/systems/inventory.system.ts`, `src/types/campaign/item.ts`)**: Expanded `EquipmentSlotEnum` and added `buildAnatomyEquipmentSlots()` supporting arbitrary anatomies (`humanoid_biped`, `quadruped`, `marilith_6arm`, `avian`, `serpentine`) with `limbGroupId`, `occupiedBySlotId`, and `suppressed` slot melding.

2. **Cartridge Baseline Mechanics & Declarative Overrides (Tier 2 — `src/rulesets/dnd35e/`)**:
   - **Universal Actor Chassis (`DnD35EntityData`, `DnD35ArchetypeSchema`)**: Symmetrical entity data modeling PCs, NPCs, and creatures identically through `creatureType`, `subtypes`, `tracks`, `anatomySlots`, `naturalWeapons`, and `movementModes`.
   - **Manufactured + Natural Weapon Routine (`src/rulesets/dnd35e/combat/attack_resolver.ts`)**: Implements SRD full attacks where primary manufactured weapons take full iterative BAB + offhand attacks without TWF penalty on natural weapons, and unheld natural weapons are demoted to secondary attacks (`-5` baseline, `-2` with *Multiattack* modifier) with `0.5x STR`.
   - **Declarative Maneuver Overrides (`src/rulesets/dnd35e/combat/maneuvers_conditions.ts`)**: Maneuvers (`trip`, `grapple`, `disarm`, `sunder`, `bull_rush`, `overrun`, `feint`) accept `ManeuverRuleOverrides` (`provokesAoO`, `grantedFreeFollowupAttack`, `canBeCounterTripped`), eliminating hardcoded feat checks.
   - **Rider Suppression on Damage Reduction (`shouldTriggerOnHitRider`)**: Automatically suppresses contact and injury riders (poison, disease) when DR absorbs all physical damage.
   - **5-Tier Diplomacy Progression (`resolveDiplomacyCheck`)**: Implements standard SRD DC tables based on initial attitude and target Cha modifier.
   - **Inherited & Acquired Templates (`src/rulesets/dnd35e/templates.ts`)**: Composable template transformers (`applyCreatureTemplate`) for *Celestial*, *Fiendish*, *Skeleton*, *Zombie*, and *Lich*.
   - **Wild Shape & Form Facade (`src/rulesets/dnd35e/wild_shape.ts`)**: Cartridge facade applying non-destructive overlays and equipment slot melding over Console primitives.
   - **Tactical Doctrine Evaluators & Reactions (`src/rulesets/dnd35e/action_economy.ts`, `attack_resolver.ts`)**: Evaluates Power Attack (1:1 one-handed, 1:2 two-handed, 0:1 light) and Combat Expertise; processes immediate defense reactions (*Deflect Arrows*, *Feather Fall*, *Defensive Roll*) with action economy debt.
   - **Metamagic, Concentration & Dispel Mechanics (`src/rulesets/dnd35e/magic/spellcasting.ts`)**: Runtime metamagic damage calculation (`evaluateMetamagicDamage`), spontaneous casting action adjustments, Concentration maintenance, Dispel Magic d20 checks, and readied Counterspell reactions.
   - **Special Material Physics & Sizing (`src/rulesets/dnd35e/equipment_physics.ts`)**: Applies material adjustments (Mithral category shift, Adamantine DR, Silver damage penalty, Cold Iron, Darkwood) and 9-size weapon damage dice scaling (`scaleWeaponDamageDice`).

### 9.5 System Content Pillar 1, Unified Effect Providers & Hierarchical Provenance (Phase 22, Milestones 106–109)

Phase 22 implemented the first foundational content pillar of the D&D 3.5e ruleset alongside the **Unified Effect Provider** and **Hierarchical Provenance (`sourcePath`)** architecture:

1. **Unified Effect Provider Architecture & Self-Tag Conditions (`src/systems/reaction.system.ts`, `src/rulesets/dnd35e/srd_registry.ts`, `src/rulesets/dnd35e/modifiers.ts`)**:
   - Every actor building block (`Size`, `CreatureType`, `Subtype`, `Race`, `Template`, `Class`, `Feat`, `Condition`, `Load/Armor`, `TacticalStance`) operates as a declarative **Effect Provider**:
     - Projects semantic self-tags (`size:<category>`, `type:<creatureType>`, `subtype:<subtype>`, `trait:unencumbered_speed`) via `projectDnD35ActorSemanticTags`.
     - Emits declarative `StatModifier`s conditioned on `selfTagsAll` / `selfTagsAny` / `selfTagsNone`, `targetTagsAll` / `targetTagsAny` / `targetTagsNone`, and `effectTagsAny` (evaluated by `matchesEntityTagCondition` in `src/systems/reaction.system.ts`).
   - For example, the `construct` Creature Type Provider (`buildCreatureTypeAndSubtypeModifiers`) emits `max_hp` modifiers conditioned on `selfTagsAll: ['type:construct', 'size:<size>']` (`+10` Small through `+80` Colossal), and the `incorporeal` Subtype Provider emits a `deflection` AC modifier (`Math.max(1, chaMod)`) conditioned on `selfTagsAll: ['subtype:incorporeal']`.

2. **Hierarchical Effect Provenance (`sourcePath`) & Fast Runtime Index (`src/rulesets/dnd35e/modifiers.ts`)**:
   - Because an Effect Bundle can be temporary or nested (granted by a parent Effect Bundle), every `StatModifier` carries an optional slash-delimited `sourcePath` recording its full causal chain (e.g., `"archetype:iron_golem/type:construct/trait:construct_bonus_hp"`, `"template:ghost/subtype:incorporeal/deflection_ac"`, `"race:dwarf/trait:dodge_vs_giants"`).
   - `appendSourcePath(parentPath, segment)` chains child provider paths onto parent bundle paths.
   - `revokeModifiersByPathPrefix(modifiers, pathPrefix)` removes an entire causal subtree in one pass when a parent spell, template, or item expires or is dispelled.
   - `buildEffectProvenanceIndex(modifiers)` builds an `EffectProvenanceIndex` (`{ byPathPrefix, byNode, byTargetStat }`) for $O(1)$ prefix queries, node inspection, and UI tooltip breadcrumbs.

3. **SRD Playable & Monstrous Races (`public/data/rulesets/dnd35e/races/*.json`, `src/rulesets/dnd35e/races.ts`)**:
   - Authored all 17 SRD races (`human`, `dwarf`, `elf`, `gnome`, `half_elf`, `half_orc`, `halfling`, `drow`, `duergar`, `svirfneblin`, `tiefling`, `aasimar`, `goblin`, `kobold`, `orc`, `hobgoblin`, `bugbear`) in modular per-race files under `public/data/rulesets/dnd35e/races/`.
   - `applyRaceToActorChassis` applies base ability score adjustments (enforcing minimum INT 3 for sentient humanoids), size, land speed, `trait:unencumbered_speed` for Dwarves, vision modes (Darkvision, Low-Light Vision), racial HD tracks, spell resistance formulas (`11 + HD`), energy resistances, and persisted `statModifiers` with `race:<id>/...` provenance paths evaluated in live combat (`computeDnD35eEffectiveStats` and `resolveDnD35eMeleeAttack`).

4. **Expanded Inherited & Acquired Templates (`public/data/rulesets/dnd35e/templates/*.json`, `src/rulesets/dnd35e/templates.ts`)**:
   - Extended `applyCreatureTemplate` to support 13 SRD templates (`celestial`, `fiendish`, `half_dragon_red`, `half_dragon_black`, `half_dragon_gold`, `half_dragon_silver`, `half_fiend`, `half_celestial`, `skeleton`, `zombie`, `lich`, `vampire`, `ghost`) in modular files under `public/data/rulesets/dnd35e/templates/`.
   - Supports declarative size-tiered natural armor, HD-tiered scaling for damage reduction and energy resistances, spell resistance formulas (`min(25, HD + 5)`), Ghost/Incorporeal deflection AC (`max(1, CHA_mod)`), Undead hit dice conversion (stripping class HD tracks and converting racial HD to `d12` for Skeletons, doubling racial HD for Zombies), and ability score overrides/nullification (`CON: null`, `INT: null`).

5. **15 SRD Creature Type Engines, Parametric Advancement & Family Synthesis (`public/data/rulesets/dnd35e/creature_types.json`, `dragon_families.json`, `src/rulesets/dnd35e/creature_advancement.ts`, `family_synthesizer.ts`)**:
   - **`creature_types.json`**: Decomposed all 15 SRD creature types into data-driven progression tracks (`d6` to `d12`, BAB curves, good/poor save maps, skill multipliers, Construct bonus HP by size, and immunities).
   - **`advanceMonsterByHitDice`**: Applies canonical SRD *Changes to Statistics by Size* (`Fine` through `Colossal`), natural weapon die scaling, every-4th-HD ability score increases to the highest ability score, and CR scaling.
   - **True Dragon 12-Age-Category Engine (`synthesizeTrueDragonArchetype`)**: Synthesizes all 10 Chromatic and Metallic dragon varieties across 12 age categories (`Wyrmling` to `Great Wyrm`), unlocking size-gated natural weapons (`wings` $\ge \text{Medium}$, `tail_slap` $\ge \text{Large}$, `crush` $\ge \text{Huge}$, `tail_sweep` $\ge \text{Gargantuan}$) and populating senses (`darkvision 120 ft`, `blindsense 60 ft`) and fly speeds.
   - **Elemental & Golem Engines (`synthesizeElementalArchetype`, `evaluateGolemMagicInteraction`)**: Scales Air, Earth, Fire, and Water Elementals across all 6 steps (`Small` to `Elder`) with element-specific stat growth, natural armor, slam counts, DR (`5/-` at Large, `10/-` at Greater/Elder), and Good Save curves (Ref for Air/Fire, Fort for Earth/Water), plus Golem magic immunity/elemental interaction rules.

6. **SRD Bestiary Expansion (`public/data/rulesets/dnd35e/archetypes/*.json`, `src/rulesets/dnd35e/srd_registry.ts`)**:
   - Comprehensive 50+ archetype bestiary in modular files under `public/data/rulesets/dnd35e/archetypes/` across Low-CR (Kobold, Goblin, Orc, Hobgoblin, Gnoll, Bugbear, Dire Rat, Giant Fire Beetle, Wolf, Black Bear, Dire Wolf, Giant Spider, Giant Centipede, Stirge, Skeleton, Zombie, Ghoul, Ghast, Wight, Shadow, Gelatinous Cube), Mid-CR (Owlbear, Rust Monster, Gargoyle, Displacer Beast, Basilisk, Medusa, Manticore, Ogre, Minotaur, Troll, Ettin, Hill Giant, Wraith, Mummy, Flesh Golem, Mind Flayer), and High-CR (Stone/Frost/Fire Giants, Clay/Stone/Iron Golems, Beholder, 6-Armed Marilith with `anatomyBodyPlan: 'marilith_6arm'`, Balor, Pit Fiend).
   - `getDnD35EntityData` and `getDnD35Archetype` seamlessly resolve both modular `archetypes/*.json` entries and dynamically synthesized `dragon_<variety>_<age>` / `elemental_<element>_<step>` archetypes at runtime.

---

### 9.6 4-Stage Topological Sub-Stat DAG, Size Effect Provider & Provenance Breakdown

To eliminate compound bonus folding bugs and passive size/ability score gaps, stat evaluation in `src/rulesets/dnd35e/modifiers.ts`, `src/rulesets/dnd35e/wild_shape.ts`, and `src/rulesets/dnd35e/dnd35e_ruleset.ts` executes as a **4-Stage Topological Sub-Stat DAG** with single-pass $O(N)$ `targetStat` bucket partitioning:

1. **Stage 1 (`'size'`)**:
   - `resolveEffectiveSizeCategory` resolves size from `baseSize` (from race), `form_override` (emitted by `resolveEffectiveEntityDataWithOverlays` in `wild_shape.ts` with `'form'` `OriginLayer` provenance), and non-stacking `size_step` deltas (`[-4..+4]`).
   - Dynamically mutates `stageContext.selfTags` (`size:<baseSize>` $\to$ `size:<effectiveSize>`) so downstream Stage 4 conditional modifiers (such as Construct Bonus HP scaled by size) evaluate against the actor's true post-Stage-1 size.
   - `buildSizeEffectProviderModifiers` emits declarative `'size'` modifiers to `'ac'`, `'attack'`, `'grapple'`, and `'hide'` with hierarchical `sourcePath`s.
2. **Stage 2 (`'str'..'cha'`)**:
   - Evaluates typed ability modifiers targeting `'str'`, `'dex'`, `'con'`, `'int'`, `'wis'`, and `'cha'`, feeding `typedBonusNet` into `computeEffectiveAbilityScore`, synchronizing `effectiveAbilities[abId].base = effScore`, and updating ability modifiers before downstream consumption (cascading into CON HP, DEX AC capped by `maxDexBonus`, CHA Incorporeal Deflection, and STR attack/damage).
3. **Stage 3 (Compound Defenses)**:
   - Evaluates intermediate sub-stats: `'natural_armor'` (`base + form_override + untyped deltas + max(enhancement)`), `'worn_armor_bonus'` (`base + max(enhancement)`), and `'worn_shield_bonus'` (`base + max(enhancement)`).
   - `buildStage3CompoundEmittedModifier` propagates surviving `effectTags` (such as `'magical'` or `'force'`) into Stage 4, while `refineStage4AcBreakdownOriginLayers` decomposes multi-layer compound totals (e.g. `'racial'` base + `'progression'` feat + `'temporary'` spell enhancement) into accurate per-layer contributions in `acResolution.byOriginLayer`.
4. **Stage 4 (Terminal Combat Stats & Target-Conditional Evaluation)**:
   - Synchronizes dynamic CHA Incorporeal Deflection (`Math.max(1, chaMod)` replacing static hydration values on `subtype:incorporeal:deflection_ac`), resolves the AC triplet (`fullAC`, `touchAC`, `flatFootedAC`) with armor/load `maxDexBonus` capping and single-pass breakdown deduplication, and computes `attackBonus`, `damageBonus`, saves, and `maxHp`.
   - `resolveTypedModifiersWithBreakdown` returns `{ total, activeModifiers, shadowedModifiers, suppressedModifiers, byOriginLayer }`, classifying modifiers into orthogonal `OriginLayer`s (`'base'`, `'racial'`, `'progression'`, `'form'`, `'equipment'`, `'temporary'`, `'environment'`) and preserving `[Force]` armor effects against incorporeal touch attacks.
   - `evaluateDnD35eEntityDAG(state, entityId, contextOverride)` powers both `computeDnD35eEffectiveStats` and `resolveDnD35eMeleeAttack` (passing mutual `targetTags` for attacker and defender so conditional modifiers like Dwarf `+1` attack vs. Orcs, `+4` Dodge AC vs. Giants, and Ranger Favored Enemy damage resolve through the full 4-Stage DAG).

---

### 9.7 System Content Pillar 2: Core 11 Classes, Prestige Classes, ACFs, Domains & Character Builder (Phase 23, Milestones 110–112)

Phase 23 expanded the D&D 3.5e class architecture into a modular, per-class JSON layout and built the interactive Character Creation Wizard and Level-Up Advancement flow:

1. **Multi-File Shallow Merge for System Content (`src/core/loader.ts`, `tests/helpers.ts`, `scripts/run-validator.ts`)**:
   - Multiple `RulesetSystemFileDescriptor` entries sharing the same `key` (such as `key: 'classes'` across `classes.json` and `classes/<classId>.json`) are shallow-merged in declaration order into `systemContent.classes` before Zod validation (`parseDnD35SystemContent`).
2. **11 Base Classes, 10 Prestige Classes & 22 Cleric Domains (`public/data/rulesets/dnd35e/classes/*.json`, `domains.json`)**:
   - Authored full 20-level progressions (`featuresByLevel`, `featureDetails`, `spellsPerDayTable`, `spellsKnownTable`, `bonusFeatLevels`, `proficiencies`, `allowedAlignments`) and 11 Alternate Class Features (`acfSwaps` evaluated via `collectClassFeaturesUpToLevel` and `resolveActiveClassFeatures`) across `barbarian`, `bard`, `cleric`, `druid`, `fighter`, `monk`, `paladin`, `ranger`, `rogue`, `sorcerer`, and `wizard`.
   - Authored 10 Prestige Classes (`arcane_archer`, `assassin`, `blackguard`, `dragon_disciple`, `duelist`, `dwarven_defender`, `eldritch_knight`, `loremaster`, `mystic_theurge`, `shadowdancer`) gated by recursive `PrerequisiteNode` ASTs (`alignment_in`, `min_spell_level`, `race_in`, `min_bab`, `min_skill_ranks`, `has_feat`).
   - Authored all 22 SRD Cleric Domains (`domains.json`) with level 1–9 domain spell lists, resource pools, and Unified Effect Provider `StatModifier`s (`sourcePath: "class:cleric/domain:<id>/<modId>"`).
3. **Multiclass XP Penalty & Prestige Exemption (`src/rulesets/dnd35e/progression.ts`)**:
   - `calculateMulticlassXpMultiplier` ignores Racial HD (`racial_*`), all Prestige Classes (`isPrestige === true`), and the race's `favoredClass` (or highest-level base class when `favoredClass === 'any'`), applying `-20%` per remaining base class more than 1 level below the highest remaining base class (floored at `0.2`), gated by `enforceMulticlassXpPenalty`.
4. **Pure Character Builder, Shared 2-Pane Inspector & UI Modals (`src/rulesets/dnd35e/character_builder.ts`, `src/rendering/ui/dnd35e_char_builder.ui.ts`, `dnd35e_char_builder_steps.ui.ts`, `dnd35e_inspector.ui.ts`, `dnd35e_level_up.ui.ts`)**:
   - `character_builder.ts` provides pure headless helpers for 25/28/32 Point-Buy, Elite Array, Nonelite Array, deterministic `4d6kh3` rolling, skill rank caps/costs (delegated to `skills.ts`), feat slot budgeting (`computeFirstLevelFeatSlotBudget`), class/domain spell eligibility (`getSpellLevelForClass`, `isSpellSelectableForDraft`), effective class skill resolution (`getEffectiveClassSkillIds`), draft sanitization (`sanitizeDraftOnRaceOrClassChange`), Wizard specialist/prohibited school validation, `applyCharacterCreationToPlayer`, and `applyLevelUpToActor`, re-exported via `src/rulesets/registry.ts` to preserve strict `.dependency-cruiser.cjs` cartridge isolation.
   - `dnd35e_inspector.ui.ts` provides reusable right-pane detail inspectors (`renderRaceInspector`, `renderSkillInspector`, `renderFeatInspector`, `renderSpellInspector`) and scroll-preservation utilities (`captureScrollPositions`, `restoreScrollPositions`) shared between the full-screen 2-pane Character Creation Wizard and Level-Up Modal.

### 9.8 Universal Effect Bundles (`DnD35EffectBundleSchema`), Unified Races (`races/<id>.json`), Modular Subtypes/Skills/Domains/Spells & 5 SRD NPC Classes

To complete Universal Actor Symmetry (**AGENTS.md Rule 18**) and Unified Effect Providers (**Rule 19**), the D&D 3.5e System Content registries and evaluators were unified around a single composable mechanical bundle and a single unified Race + RHD progression architecture:

1. **Universal `DnD35EffectBundleSchema` (`src/rulesets/dnd35e/types/dnd35e_system.types.ts`, `srd_registry.ts`, `level_ledger.ts`)**:
   - Reused across Feats (`effectBundle`), Class Features & ACFs (`effectBundle` / `virtualFeatGrants` / `activationCondition`), Cleric Domains (`grantedPowerBundle`), Racial Traits (`traitBundles`), Creature Types (`traitBundle`), Subtypes (`traitBundle`), and Templates (`specialQualityBundles`).
   - Supports 6 usage modes (`'passive' | 'activated' | 'toggle' | 'variable_dial' | 'spell_like' | 'triggered'`), passive/conditional `modifiers`, `ruleOverrides`, `grantedFeats` (`ignorePrerequisites: boolean` for virtual feats like Ranger *Two-Weapon Fighting*), `grantedClassSkills`, `senseGrants`, `immunities`, `vulnerabilities`, `energyResistances`, `activatedAbilities` (including `variableDial` for *Power Attack* / *Combat Expertise* and `spellLikeSpellId` for SLA bundles), and `activationCondition` self-tag gating (e.g., `selfTagsNone: ['armor:medium', 'armor:heavy']` disabling Ranger Combat Style in medium/heavy armor).
   - **Atomic Bundle Identity & Suppression (`suppressedBundleIds`)**: Every bundle has a named `bundleId` (e.g., `"domain_power_war"`) emitted in its provenance path (`"<provider>:<id>/bundle:<bundleId>/<effectId>"`). Class features or prestige classes (such as *Ordained Champion* trading a Domain's granted power for a Fighter bonus feat) can suppress an entire bundle atomically by adding its `bundleId` to `DnD35EntityData.suppressedBundleIds`.

2. **Unified `races/<id>.json` with Explicit Race Chassis vs. `rhdProgression` Separation (`public/data/rulesets/dnd35e/races/*.json`)**:
   - Merged playable races, monster archetypes, True Dragon families, and Elemental ladders into 75 modular files under `public/data/rulesets/dnd35e/races/<id>.json` (eliminating the separate `archetypes/` folder and `dragon_families.json`), tagging the 14 playable races/subraces with `isPlayableRace: true` for default character creation filtering.
   - Each race definition cleanly separates intrinsic **Race Chassis** properties (`size`, `creatureType`, `subtypes`, `abilityAdjustments`, `defaultAbilityScores`, `landSpeed`, `movementModes`, `naturalArmorBonus`, `senses`, `naturalWeapons`, `traitBundles`, `favoredClass`, `levelAdjustment`, `defaultClassLevels`, `defaultFeats`, `defaultSkillRanks`) from its **Racial Hit Dice Progression (`rhdProgression`)**:
     - `baseHdCount`: `0` for 1-HD humanoids whose racial HD is replaced by their first class level (`human`, `dwarf`, `elf`, `orc`, `goblin`, `kobold`, `hobgoblin`), or $\ge 1$ for creatures with intrinsic Racial Hit Dice (`ogre`, `minotaur`, `bugbear`, `skeleton`, `dragon_red`, etc.).
     - `saveCurveOverrides`: Optional per-race overrides to the Creature Type's default good/poor saves (e.g., Air/Fire Elementals overriding Elemental saves to `ref: 'good'`; Earth/Water Elementals overriding to `fort: 'good'`).
     - `advancementByHd`: Explicit Monster Manual HD-to-Size advancement matrix (`Record<string, DnD35AdvancementHdEntry>`).
     - `tiers`: Multi-tier RHD progression tables (`DnD35ProgressionTierSchema`) powering True Dragon 12-Age-Category synthesis (`wyrmling` through `great_wyrm` with creature-specific `unlockedNaturalWeapons` on each tier) and Elemental 6-Step size synthesis (`small` through `elder`).

3. **5 SRD NPC Classes (`warrior`, `expert`, `adept`, `aristocrat`, `commoner`)**:
   - Authored all 5 SRD NPC Classes (`isNpcClass: true`, levels 1–20) under `public/data/rulesets/dnd35e/classes/`.
   - Encodes the 5 mechanical ruleset distinctions between NPC classes and PC classes:
     1. `HitDieTrack.trackCategory`: Distinguishes `'racial_hd' | 'pc' | 'npc' | 'prestige'`.
     2. **CR Scaling (`computeNpcClassCrContribution`)**: $+0.5\text{ CR}$ at NPC level 1 ($\text{Level} - 1$ at $\ge 2$) for creatures with no Racial HD, and $+0.5\text{ CR}$ per nonassociated NPC level for monsters with Racial HD.
     3. **Default Ability Arrays**: `NONELITE_ABILITY_ARRAY` (`[13, 12, 11, 10, 9, 8]`) vs. `ELITE_ABILITY_ARRAY` (`[15, 14, 13, 12, 10, 8]`).
     4. **1-HD Humanoid Replacement**: Races with `rhdProgression.baseHdCount === 0` replace their racial HD with their 1st class level (defaulting to `warrior` 1 for standard monster manual Orc/Goblin/Kobold/Hobgoblin statblocks).
     5. **Template Class-Level Stripping (`stripClassLevels: true`)**: *Skeleton* and *Zombie* templates strip all `'pc' | 'npc' | 'prestige'` tracks while retaining `'racial_hd'` tracks (dropping 0-RHD creatures to 1 base racial HD before Undead conversion/doubling).

4. **Modularized `creature_types/`, `subtypes/`, `domains/`, `skills/` (50 SRD Skills), and `spells/` (254 Spells) Registries**:
   - `creature_types/<id>.json` (15 files), `subtypes/<id>.json` (20 files with `traitBundle`), `domains/<id>.json` (22 files with `grantedPowerBundle`), `skills/<id>.json` (expanded to all 50 SRD skills in Milestone 113 with `actions`, `synergyFromSkills`, `synergyNotes`, `retryAllowed` / `take10Allowed` / `take20Allowed` flags, and `effectBundle` / `rankThresholdModifiers` evaluated via `buildSkillRankThresholdModifiers` and wired to active dungeon/combat verbs in `skill_verbs.ts`), and `spells/<id>.json` (expanded across Milestones 116–117 to 254 modular 0th–9th level spells with `levelByClass`, `levelByDomain`, `levelByAccessTag`, and 100% 22-domain spell list coverage validated in `dnd35e_validator.ts`).

### 9.9 Combat Sequence & Inventory Wiring, Declarative Doctrine Descriptors, Level-Up Decoupling & Multi-Mode Floor Traversal (Milestone 112.6)

Milestone 112.6 bridged the foundational integration gaps between Phase 21/22/23 ruleset primitives and the live gameplay loops:

1. **Equipped Weapon Profile Resolution (`src/rulesets/dnd35e/equipment_physics.ts`)**:
   - `resolveEquippedWeaponProfile(state, entityId, slotType)` inspects `EquipmentComponent.slots` to resolve the equipped item entity, material physics, base weapon dice, size scaling (`scaleWeaponDamageDice`), damage type, threat range, crit multiplier, handedness, and DR bypass tags (`bypass:*`, `material:*`).
   - If unarmed, it computes canonical SRD Unarmed Strike parameters scaled by size (`1d3` Medium, `1d2` Small, `1d4` Large, bludgeoning, 20/x2, light).

2. **Full-Round Attack Sequencing & 5-Foot Step Invariants (`src/rulesets/dnd35e/dnd35e_ruleset.ts`)**:
   - `resolveDnD35eMeleeAttack` queries `distanceMovedThisRoundFt`: if the actor has not moved or took at most a 5-foot step (`<= 5` ft), a Full Attack is executed using `buildFullAttackSequence`, combining primary manufactured iteratives, off-hand weapons, and secondary natural weapons.
   - If the actor has moved $> 5$ ft, the attack downgrades to a single Standard Attack.
   - Each swing rolls attack and damage independently, confirms critical threats, checks DR / energy resistance / incorporeal miss chance, and emits structured combat log messages.

3. **Starting Equipment Physical Materialization (`src/rulesets/dnd35e/character_builder.ts`)**:
   - `applyCharacterCreationToPlayer` instantiates physical item entities into the player's `InventoryComponent` based on `StartingEquipmentPackage` data and equips primary weapons, shields, and armor into `EquipmentComponent.slots`.

4. **Decoupled Interactive Level-Up Progression (`src/rulesets/dnd35e/dnd35e_ruleset.ts`, `src/rendering/ui/dnd35e_level_up.ui.ts`)**:
   - `grantDnD35eXp` strictly increments experience points and emits level-up notifications without mutating `tracks` or HP in the background.
   - `applyLevelUpToActor` remains the sole authority on level advancement, guaranteeing 100% integrity across `levelHistory`, skill points, feat allocations, and HP calculations.

5. **Declarative Tactical Doctrine Descriptors (`src/rulesets/dnd35e/combat/attack_resolver.ts`)**:
   - `evaluateTacticalDoctrineModifiers` evaluates `TacticalDialDescriptor`s on active `DnD35EffectBundle`s rather than hardcoded feat string checks. Feats like *Power Attack* and *Combat Expertise* declaratively specify their penalty formulas, handedness scaling (1:1 one-handed, 1:2 two-handed, 1:0 light), and granted bonus types (`untyped` damage vs `dodge` AC).

6. **Multi-Mode Floor Traversal (`src/systems/movement.system.ts`, `src/types/campaign/world.ts`)**:
   - Added `traversableBy?: ReadonlyArray<string>` to `TileDefinitionSchema`.
   - `canTraverseTile(tileDef, movementModes)` enables actors with `fly > 0` or `swim > 0` to traverse chasms, pits, and liquid hazards without collision blocking.

### 9.10 Stage 4 DAG Attack Routine, Inappropriately Sized Weapon Effort Ladder, Grip Mode Toggles & Multi-Limb Sequencing (Milestone 112.7)

To ensure that weapon handedness, size penalties, limb occupation, and per-strike Power Attack / Strength multipliers react automatically whenever an actor changes size (*Enlarge Person*, *Polymorph*), changes strength (*Bull's Strength*, *Rage*), grows extra limbs, or toggles grip stances, the actor's complete **`attackRoutine: DnD35ResolvedAttackRoutine`** is evaluated as **Stage 4 of `evaluateDnD35eEntityDAG`**:

1. **Stage 1 $\to$ Stage 4 Weapon Size vs. Wielder Size Effort Ladder (`evaluateWeaponWieldingProfile`)**:
   - Consumes post-Stage-1 `dagResult.effectiveSize` (`wielderSize`) and compares it against the weapon's `weaponSize` along the 3-step effort ladder `['light', 'one_handed', 'two_handed']`:
     $$\text{Index}_{\text{eff}} = \text{Index}_{\text{base}} + (\text{Rank}(\text{WeaponSize}) - \text{Rank}(\text{WielderSize}))$$
   - Wieldable if and only if $0 \le \text{Index}_{\text{eff}} \le 2$, applying a $-2 \times |\Delta\text{Size}|$ attack roll penalty per size step difference while scaling weapon damage dice from `weaponSize`.

2. **Two-Stage Effort $\to$ Grip Handedness Pipeline (`TacticalDoctrineComponent.gripMode`)**:
   - Supports `gripMode: 'one_handed' | 'two_handed' | 'double_weapon_twf'`.
   - **Effective `'one_handed'` Weapon + Free Hand**: Toggling `gripMode: 'two_handed'` occupies the free hand's `limbGroupId` and upgrades effective `handedness` to `'two_handed'` ($1.5\times \text{STR}$, $1:2$ Power Attack), while enforcing the SRD **Rapier exception** (`cannot_two_hand_str`: stays $1.0\times \text{STR}$ and $1:1$ Power Attack) and **Bastard Sword / Dwarven Waraxe** (`1H Exotic` vs. `2H Martial`).
   - **Effective `'light'` Weapon**: Always remains `'light'` ($1.0\times \text{STR}$, $0\times$ Power Attack) even if gripped with two hands.
   - **Double Weapons (*Quarterstaff*, *Orc Double Axe*, etc.)**: Toggleable between single-end `'two_handed'` mode ($1.5\times \text{STR}$, $0$ TWF penalty) and `'double_weapon_twf'` mode (`one_handed` primary head + `light` off-hand head).

3. **Multi-Limb Occupation, Armed Natural Weapon Demotion & Per-Strike Power Attack (`resolveActorAttackRoutine`)**:
   - Inspects all `held` / `hand` slots across $1..N$ limbs, collecting `occupiedLimbGroupIds` for hands holding weapons, shields, or the second hand of a two-handed grip.
   - Suppresses natural weapons (`Claws`, `Slams`) on occupied `limbGroupId`s and automatically demotes all remaining unblocked natural weapons (including normally primary ones like `Bite` or `Gore`) to `natural_secondary` (`-5` penalty, or `-2` with *Multiattack*, and $0.5\times \text{STR}$ damage) when armed with a manufactured weapon.
   - Computes Power Attack damage **per strike** (`computeStrikeDoctrineDamageBonus`): $2\times$ for `'two_handed'` strikes, $1\times$ for `'one_handed'`, `'primary_natural_sole'`, unarmed, and natural strikes, and $0\times$ for manufactured `'light'` or manufactured `'off_hand'` weapons.

### 9.11 Single Source of Truth (SSOT) Architecture & Continuous Parity Engine (Milestone 112.8)

To eliminate "split-brain" architecture risks, duplicate implementations, and architectural drift across the TypeScript codebase (**432** source files at Milestone 112.8 introduction; **480** source files currently), the codebase is governed by machine-readable Single Source of Truth (SSOT) registries and automated parity enforcement:

1. **Three-Way Disjoint SSOT Registries (`docs/ssot/`)**:
   - `docs/ssot/ssot_console.json`: Maps **309** Core Console files (`tier1_console`, `tier1_types`) across actions, AI behavior trees, app wiring, editor, constants, ECS systems (including generic `rest.system.ts` & `stance.system.ts`), engine types, map generation, rendering/UI views, workers, and utility helpers.
   - `docs/ssot/ssot_classic.json`: Maps **6** Classic Sci-Fi Cartridge files (`tier2_cartridge`, `tier2_ui`) across ruleset mechanics and UI adapter registration.
   - `docs/ssot/ssot_dnd35e.json`: Maps **165** D&D 3.5e Cartridge files (`tier2_cartridge`, `tier2_types`, `tier2_ui`) across cartridge adapters, core progression, character builder/ledger, math/multipliers, 4-stage stat DAG, spatial geometry, combat maneuvers, Vancian magic (`rest_recovery.ts`, `spellbook_actions.ts`), races/bestiary, and tactical UI.
   - Every file entry defines its domain, tier (`tier1_console`, `tier1_types`, `tier2_cartridge`, `tier2_types`, `tier2_ui`), primary responsibility, canonical entry points, explicit ownership boundary (`includes` / `excludes`), and forbidden anti-patterns.

2. **Automated Markdown Projection (`scripts/map-codebase.ts`)**:
   - `docs/SSOT_CONSOLE.md`, `docs/SSOT_CLASSIC.md`, and `docs/SSOT_DND35E.md` are 100% generated from the JSON registries (`bun run map:ssot`), providing human-readable navigation tables without manual documentation drift.

3. **Continuous Parity Enforcement (`scripts/ssot_parity.ts`, `scripts/run-validator.ts`, `tests/ssot_registry_parity.test.ts`)**:
   - Validates that every TypeScript source file on disk is registered in exactly one registry (3-way disjoint partition, zero orphans) with matching tier tags (`tier1_*` in Console vs. `tier2_*` in Cartridges).
   - Verifies that every declared `canonicalEntryPoint` is actively exported by the underlying TypeScript file **and is claimed by strictly one defining file** (preventing barrel/facade split ownership and duplicate declarations).
   - Verifies that `docs/SSOT_CONSOLE.md`, `docs/SSOT_CLASSIC.md`, and `docs/SSOT_DND35E.md` are in sync with the JSON registries.
   - Enforced automatically in `scripts/run-validator.ts` and automated test suites.

### 9.12 Console UI Slot & Modal Host API, Unified Master Dossier & D&D 3.5e Tactical UI (Phase 26, Milestones 118–120)

To allow ruleset cartridges (`dnd35e`, `classic`, and future systems) to inject custom modals, side-stack HUD panels, command dock items, and RimWorld-style alert ribbons without leaking ruleset-specific `UIMode` enum members or cartridge imports into Tier 1 Console modules (`AGENTS.md` Rule 16), the rendering layer exposes a generic **Console UI Slot & Modal Host API**:

1. **Console UI Slot & Modal Host API (`src/rendering/ui/cartridge_ui_registry.ts`, `src/core/modal_manager.ts`)**:
   - Replaces hardcoded cartridge `UIMode` values with a single generic `UIMode.CartridgeModal = 'cartridge_modal'` paired with `GameState.activeCartridgeModalId?: string | undefined` and `IntentType.ToggleCartridgeModal`.
   - `registerCartridgeUIAdapter` registers each cartridge's `ICartridgeUIAdapter` (`src/rendering/ui/dnd35e_ui_registration.ts` & `src/rulesets/dnd35e/ui/dnd35e_ui_adapter.ts`; `src/rendering/ui/classic_ui_registration.ts` & `src/rulesets/classic/ui/classic_ui_adapter.ts`), supplying `modals`, `dockCommands`, `projectAlerts`, `projectHotbarData`, `projectMasterDossierData`, and `projectInspectCardData`.
   - `presenter.ts`, `session_dom.ts`, `session_controller.ts`, `modal_input.ts`, `shortcut_input.ts`, `hud_alerts.ui.ts`, and `hud_bottom_dock.ui.ts` query the registry dynamically by `state.campaign.manifest.rulesetId` with zero direct cartridge imports.

2. **Unified Console Host Views & D&D 3.5e Projections**:
   - **Tactical HUD Hotbar & Bottom Dock (`console_hotbar.ui.ts`, `hud_bottom_dock.ui.ts`, `dnd35e_doctrine_actions.ts`)**: Renders compact steppers for `variable_dial` abilities (*Power Attack*, *Combat Expertise*), stance group toggles (*Fighting Defensively*, *Total Defense*, `1H/2H` grip, and active spell stances like *Battle Cadence*), quickslots, `[END TURN]` control, and 5-tier action budget pips (`STD`, `MOV`, `SWF`, `AoO`) directly from live `ICartridgeUIAdapter` projections.
   - **Unified 4-Tab Master Character Dossier & Symmetrical Paper Doll (`console_dossier.ui.ts`, `console_inventory.ui.ts`, `equipment.ui.ts`)**: Projects live 4-Stage Topological Stat DAG breakdowns (`Full / Touch / Flat-Footed AC`, active/shadowed modifiers, `sourcePath` provenance), Saving Throws, Full-Attack Routine strike cards, chronological `levelHistory`, dual-column symmetrical Paper Doll with 12-slot stash & ground loot grids, and a 50-skill interactive table, alongside the ruleset's detailed `dnd35e_sheet.ui.ts` inspector tabs.
   - **Class-Tabbed Vancian Spellbook (`dnd35e_spellbook.ui.ts`, `dnd35e_spellbook_actions.ts`)**: Renders per-class spellbook tabs from `spellbooksByClass`, daily Level 0–9 slot preparation/unpreparation, and 8-hour rest (`executeEightHourRest`).

3. **Resizable Layout Panels (`src/rendering/ui/resizable_panels.ui.ts`, `src/styles/layout.css`, `src/core/settings.ts`)**:
   - Provides pointer-driven drag splitters (`#splitter-left-hud`, `#splitter-right-hud`) with clamped min/max bounds, `localStorage` persistence via `updatePanelLayout`, and automatic `syncDisplayLayout` canvas reflow.

### 9.13 Character Creation, Level-Up Conditionals & The 4-Layer Decision Matrix (Milestone 112.9)

To ensure ruleset mechanics remain cleanly composable without spaghetti code, all character advancement and active mechanical effects adhere strictly to the **4-Layer Decision Matrix**:

1. **The 4-Layer Mechanic Placement Pipeline**:
   - **Layer A — Semantic Tags**: Situational, physical, or categorical state predicates with zero numerical logic (`size:large`, `type:undead`, `armor:heavy`, `trait:flanked`). Used exclusively by conditions (`selfTags*`, `targetTags*`, `effectTags*`).
   - **Layer B — Effect Bundles (`DnD35EffectBundle`)**: Declarative packages of `StatModifier`s, `RuleOverride`s, and `virtualFeatGrants` carrying hierarchical `sourcePath` provenance. Feats parameterized by weapon, school, or skill (e.g. `weapon_focus:longsword`) dynamically transform into effect bundles targeting `effectTagsAll: ['weapon:<id>']`.
   - **Layer C — Scaling Pools (`ResourcePoolComponent` / `scalingPools`)**: Numeric progression capacities that scale with class levels or ability scores (e.g. `animal_companion_effective_level`, `turn_undead_level`, `wild_shape_uses`, `ki_pool`), evaluated via `scalingPoolContribution`.
   - **Layer D — Domain Resolvers**: Pure baseline mathematical and simulation resolvers (Attack Resolver, Opposed Maneuvers, Spellcasting Slots, Companion Synchronization). They read Layers A–C as inputs and never hardcode `if (hasFeat(...))` or `if (classId === ...)`.

2. **Typed Feat Slot Descriptors & Pool Restrictions (`src/rulesets/dnd35e/builder/builder_feats.ts`)**:
   - Feat slots in Character Creation and Level-Up are typed via `FeatSlotDescriptor` (`general`, `human_bonus`, `fighter_bonus`, `wizard_bonus`, `monk_bonus`).
   - Restricts slot selection to valid pools (e.g. Fighter Bonus Feats restricted to `isFighterBonusFeat: true`, Wizard Bonus Feats restricted to metamagic and item creation feats, Monk Bonus Feats granting specific choices with `ignorePrerequisites: true`).

3. **Post-Level-Up Prerequisite Context & Same-Level Chaining (`buildPostLevelUpPrerequisiteContext`)**:
   - Level-up feat validation projects the actor's forward state (new ability score increases, advanced BAB, new skill ranks, and class-granted feats like Monk Lv 1 *Improved Unarmed Strike*) so same-level prerequisite chaining succeeds deterministically.

4. **Feature-Driven Class Choices & ACF Reactivity (`ledger_choices.ts`, `builder_validation.ts`, `builder_levelup_validation.ts`)**:
   - All class choice mechanics (Cleric `cleric_domains`, Wizard `arcane_school_specialization`, Ranger `combat_style` / `improved_combat_style` / `combat_style_mastery` and `favored_enemy_*`, Rogue `rogue_special_ability_*` reading from `bonusFeatPool`, and `scalingPoolContribution` pools `animal_companion_effective_level` and `familiar_master_effective_level`) are gated strictly by active features (`collectClassFeaturesUpToLevel`), with zero hardcoded `classId` or level constants.
   - Toggling an Alternate Class Feature (e.g. `wizard_abrupt_jaunt_1` replacing `summon_familiar`) automatically suppresses replaced UI pickers, validation checks, and virtual feat grants.

5. **Tagged Companions & 4-Stage Stat DAG Synchronization (`src/rulesets/dnd35e/companions.ts`, `src/systems/map.system.ts`)**:
   - Servants are stored in a unified, tag-driven `companions: ReadonlyArray<DnD35CompanionEntry>` array (`tags: ['animal_companion', 'familiar']`), allowing a single entity (such as an Arcane Hierophant's Companion Familiar) to accumulate multiple progression tracks.
   - `syncActorCompanionsAndFamiliars` advances servant Hit Die tracks, natural armor, and ability scores per tag and evaluates the servant's full combat stats (`Full/Touch/Flat-Footed AC`, `maxHp`, `attackBonus`, `saves`, `size`) through `evaluateDnD35ActorStatDAG`. Linked via `ControllerLinkComponent`, companions migrate across dungeon floors with their master and spawn on adjacent walkable tiles.

6. **Declarative Tactical Dials, Multi-Step Turn Economy & RTwP Transition Integrity**:
   - Combat dials and steppers (Power Attack, Combat Expertise) are never checked by hardcoded ID in the UI layer; they are projected dynamically from `extractActorTacticalDials` via `variableDial` descriptors on owned feats or abilities. Universal stances (*Fighting Defensively*, *Total Defense*, *1H/2H Grip*) are granted symmetrically to all combatants.
   - Turn-based mode preserves actor turn ownership across discrete 5-ft movements using `DnD35ActionBudget` and `consumeMovementStepFt`, returning `energyCost = 0` until movement is exhausted or manually surrendered via `⌛ END TURN` (`createWaitAction`).
   - Area transitions in RTwP mode invoke `resetSchedulerActors()` rather than `clearScheduler()`, purging stale actor queues without locking the engine or cancelling the active animation frame loop.

### 9.14 Composable Armament Inheritance, First-Class Enhancements & Base Tag Scoping (Milestone 123)

To prevent combinatorial explosions in weapon statblocks and ensure character progression modifiers (Feats, Domains, Specializations) scale seamlessly with magical equipment:

1. **Armament Inheritance (`baseItemId`) & Instance Overrides**:
   - Baseline physical properties (damage dice, critical threat/multiplier, effort, category, weight, reach) are authored once on canonical base items (`longsword.json`, `heavy_steel_shield.json`, `full_plate.json`).
   - Preset variants (`longsword_plus1.json`, `flaming_longsword_plus1.json`) specify `baseItemId: "longsword"` and `enhancements: ["flaming"]`.
   - `resolveEffectiveItemDefinition()` recursively resolves the base chassis and merges preset data with serializable ECS instance overrides on `ItemComponent` (`customName`, `customDescription`, `specialMaterial`, `enhancementBonus`, `enhancements`).

2. **First-Class Item Enhancements (`item_enhancements.json`)**:
   - Weapon and armor special properties are authored as independent records in `public/data/rulesets/dnd35e/item_enhancements.json` conforming to `DnD35ItemEnhancementSchema`.
   - Enhancements declare `damageRiders` (`on_hit` / `on_crit` energy burst dice evaluated through energy resistance/immunity mitigation) and `effectBundle` descriptors.

3. **Base Weapon Tag Matching (`weapon:<baseWeaponId>`)**:
   - Weapon strike profiles emit canonical base weapon tags (`weapon:<baseWeaponId>`) alongside variant item tags (`weapon:<itemId>`).
   - Parameterized weapon feats (*Weapon Focus*, *Weapon Specialization*, *Improved Critical*) and Cleric *War Domain* deity favored weapons check against the base weapon chassis, preserving bonuses across mundane, masterwork, and magic weapon tiers.

### 9.15 Tier 1 Console Companion AI, Tactical Stances & Command Directives (Milestone 131)

To keep companion, familiar, summon, and party-member AI completely ruleset-agnostic while letting cartridges and campaigns parameterize behavior purely through data:

1. **Tactical State on `ControllerLinkComponent` (`src/types/components/actor_components.types.ts`)**:
   - Stores `stance?: 'aggressive' | 'defensive' | 'passive' | 'hold'`, `commandTargetId?: EntityId`, `followDistance?: number`, and `leashRadius?: number` directly on the Tier 1 Console link component.
   - `sanitizeCompanionControllerLink` (`src/ai/companion_targeting.ts`) auto-clears stale or dead `commandTargetId`s at the start of `processAITurn`.

2. **Shared Target Filtering & `follow` Behavior (`src/ai/companion_targeting.ts`, `src/ai/follow.behavior.ts`)**:
   - `resolveAITarget` unifies target selection across `huntBehavior`, `rangedBehavior`, and `spellBehavior`: enforcing `passive` attack suppression, prioritizing `commandTargetId`, enforcing `leashRadius` return-to-master priority over distant enemies, restricting `defensive` engagements to hostiles near controller or self, and preventing `hold` movement.
   - `followBehavior` paths linked companions toward `controllerEntityId` via `ROT.Path.AStar` (with distance-ranked step fallback and `canTraverseTile` checks) whenever Chebyshev distance exceeds `followDistance`.

3. **Zero-Cycle Player Directives & Corridor Swap (`src/systems/companion_commands.system.ts`, `src/systems/movement.system.ts`, `src/core/game-loop.ts`)**:
   - `companion_commands.system.ts` owns the `command` / `order_*` verbs, synthetic `__companion_orders__` dialogue tree (resolved via `resolveDialogueTree` across dialogue UI and actions), and `order_target` aiming designation without importing downstream systems (`apply.system.ts`, `dialogue.system.ts`, `targeting.system.ts`), keeping the Tier 1 system import graph acyclic.
   - Declarative dialogue/trigger consequences (`set_companion_stance`, `order_companion_target`) allow campaign JSON authors to command allied NPCs via conversation nodes.
   - Bumping into a friendly `ControllerLink` companion lacking a custom `DialogueComponent` swaps positions cleanly when both tiles are traversable, preventing corridor deadlocks, while `updateState` in `game-loop.ts` auto-enrolls mid-session spawned `Actor`s into `ROT.Scheduler.Action`.

4. **Turn-Based Pacing, Tactical Land Speed & Declarative `ResourcePoolComponent` (`src/core/loop/intent_cost_resolver.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts`, `src/rulesets/dnd35e/progression/ledger_resource_pools.ts`)**:
   - `applyIntentWithCost` invokes `syncShareInitiativeCompanionsOnMove` whenever a `TurnBased` player `MoveIntent` succeeds with `energyCost === 0`, stepping living, non-holding `shareInitiative` companions not already adjacent to a hostile target smoothly alongside mid-round moves.
   - `resolveDnD35eActionEnergyCost` resolves `actorSpeedFt` from `dndData.movementModes?.land` plus net DAG speed modifiers (keeping `30 ft` = `6` squares per Move action / `12` per Double Move) and scales AI `!isPlayer` movement step energy proportionally (`5 ft` step per tick slice).
   - `buildActorResourcePoolsComponent` / `syncActorResourcePoolsComponent` hydrates `ComponentType.ResourcePool` strictly from active class features and domains declaring a `resourcePool` schema in JSON, keeping passive `scalingPools` (`animal_companion_effective_level`, `familiar_master_effective_level`, `uncanny_dodge_effective_level`) out of hotbar consumable modes.

### 9.16 Console Stance Groups, Lifecycle Windows, 5-Phase Combat Pipeline & Mobile Spell Auras (Milestones 125–126)

1. **Tier 1 Console Stance Groups & Lifecycle Windows (`src/systems/stance.system.ts`, `src/systems/lifecycle.system.ts`, `src/systems/field.system.ts`)**:
   - `TacticalDoctrineComponent` tracks mutually exclusive stance groups (`activeStanceGroups`) and per-round triggered reaction quotas (`triggeredUsesThisRound`), reset cleanly on every actor's `TurnStart` window (`runActorTurnStart`).
   - `runActorMovementStep` synchronizes anchored mobile emanations (`syncAnchoredFieldsForEntity`) immediately on each 5-ft step and triggers `RulesetContract.onActorMovementStep` (evaluating first-entry aura saves and Spell Resistance checks into `field.auraSaveMemory`).

2. **Tier 2 5-Phase Combat Exchange Pipeline (`src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts`, `combat_exchange_phases.ts`)**:
   - Decomposes `resolveDnD35eMeleeAttack` into 5 composable phases: `PreAttackPhase` (illumination precedence via `resolveEffectiveTileIllumination`, concealment, flanking), `StrikeRollPhase` (fortification, crit immunity, Blind-Fight), `OnHitRidersPhase` (`Flaming`, *Bane*, *Holy*), `PostStrikeReactionPhase` (`resolveRetaliationRiders` in `retaliation_resolver.ts`), and `OnDropFollowupPhase` (*Cleave* / *Great Cleave*), alongside isolated iterative spell-attack strikes (`spell_strike_resolver.ts`) and showcase spell *Blade Tempest Invocation*.

### 9.17 Cartridge Boundary Purification, Declarative Golem Exceptions & Monster Armaments (Milestones 127–130)

1. **Strict Tier 1 / Tier 2 Cartridge Isolation (`src/rulesets/registry.ts`, `.dependency-cruiser.cjs`)**:
   - `src/rulesets/registry.ts` exports strictly the Tier 1 `RulesetContract` registry (`registerRuleset`, `getRuleset`, `getAllRulesets`, `getActiveRuleset`), eliminating cross-tier barrel re-exports, duplicate types, and pass-through shims (`no-direct-cartridge-imports-outside-registry`, `no-cross-cartridge-ui-imports`).
   - Declarative Tier 3 JSON rules (`magicImmunityExceptions` on golem races, `templates/*.json` replacing hardcoded TS templates, parameterized `weapon_focus:<weaponId>` / `ability_focus:<abilityId>` feats) eliminated remaining TypeScript content hardcoding.

2. **Universal Actor Symmetry & Monster Armament Initialization (`src/rulesets/dnd35e/archetype/race_hydrator.ts`, `src/core/ecs/ecs_spawner.ts`, `races/*.json`)**:
   - Unified playable and non-player hydration (`applyRaceToActorChassis` and `hydrateRaceAsArchetype`) so PCs, NPCs, companions, and monsters evaluate identical racial `traitBundles`, `defaultClassLevels` class ledger tracks, and Creature Type/Subtype modifiers.
   - `spawnEntity` auto-initializes anatomical `EquipmentComponent` slots (`buildAnatomyEquipmentSlots(bodyPlan)`) and `InventoryComponent` for every `Actor`, equipping `defaultEquipment` loadouts across armed bestiary races so weapon sizing and `weapon:<baseWeaponId>` feats resolve identically for monsters and players.

### 9.18 Declarative Targeted Feats, Special Attack Tagging & Natural Damage Stepping

Per `AGENTS.md` Rule 21 (Zero Content-ID or Bespoke-Property Branching) and [`docs/dnd35e/SPECIAL_ATTACKS_AND_TAGS.md`](./dnd35e/SPECIAL_ATTACKS_AND_TAGS.md):

1. **Declarative Targeted Feat Option Pools (`DnD35FeatRepeatableSchema`, `src/rendering/ui/dnd35e_char_builder_feat_row.ui.ts`)**:
   - `repeatable` descriptors support `targetCategory: 'weapon' | 'natural_weapon' | 'school' | 'skill' | 'ability'`, `weaponProficiencyFilter: 'simple' | 'martial' | 'exotic'`, and `allowedTargets: string[]`.
   - UI feat row pickers (`getFeatTargetOptions`, `getTargetedWeaponOptions`) and `resolveFeatEffectBundle` (`src/rulesets/dnd35e/effect_bundle.ts`) derive target pools and `effectTagsAll` bindings strictly from schema metadata with zero feat-ID branching.
2. **Declarative Special Attack & Domain Tag Harvesting (`src/rulesets/dnd35e/races.ts`, `src/rulesets/dnd35e/semantic_tags.ts`, `src/rulesets/dnd35e/combat/maneuvers_conditions.ts`)**:
   - `breathWeapon`, `OnHitRiderDescriptor`, templates, domains (`grantedPowerBundle`), and class `featureDetails` declare `grantedTags` (such as `"trait:special_attack"` and `"feature:turn_or_rebuke"`), harvested generically by `evaluateRacialModifiers` and `projectDnD35ActorSemanticTags`.
   - `resolveSpecialAbilitySaveDc` resolves `special_ability_save_dc` modifiers scoped via `ability:<id>` tags (e.g., *Ability Focus*).
3. **Two-Handed Martial Equivalence & Natural Weapon Size-Step Scaling (`src/rulesets/dnd35e/builder/builder_prereq_proficiencies.ts`, `src/rulesets/dnd35e/equipment_physics.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_equipped_item_dag.ts`)**:
   - `collectActorProficiencies` derives two-handed martial proficiency eligibility directly from `itemDef.weaponStats.isExotic1HMartial2H === true` when the actor holds `'martial'` category proficiency, while `evaluateNonproficiencyPenalty` enforces `'two_handed'` vs `'one_handed'` grip rules cleanly.
   - `buildActorNaturalWeaponLimbs` applies `natural_damage_size_step` modifiers (scoped via `weapon:<naturalWeaponId>`) through `stepDamageDiceLadder` (`src/rulesets/dnd35e/equipment/weapon_scaling.ts`).

### 9.19 Entity-Agnostic Console Turn Model, Zero-Cost Continuation & Per-Entity Action Budgets (Milestone 133)

1. **Entity-Agnostic Console Turn Lifecycle & Scheduler Continuation (`src/core/game-loop.ts`, `src/core/scheduler.ts`, `src/core/loop/intent_cost_resolver.ts`, `src/systems/lifecycle.system.ts`)**:
   - `processTurn(entityId)` maintains `turnStartProcessedForActor` latching and `MAX_INTRA_TURN_ACTIONS = 24` safety bounds identically for all actors (player, companions, and hostile NPCs). `isPlayer` is isolated strictly to **intent supply** (`inputQueue` vs. `processAITurn` + implicit `Wait`).
   - Because `ROT.Scheduler.Action.setDuration(0)` internally coerces `0` to `_defaultDuration (1)`, `scheduler.ts` intercepts `setTurnDuration(duration <= 0)` via `activeContinuationActor` so intra-turn sub-actions never surrender turn priority or advance scheduler time.
   - `applyIntentWithCost` detects non-displacing `MoveIntent` bumps (`!didDisplaceTile`)—passing `preActionState` to `resolveActorActionEnergyCost`, remapping bump-doors to `IntentType.Interact` for cost accounting, and gating `syncShareInitiativeCompanionsOnMove` strictly on `didDisplaceTile`.
   - `RulesetContract` exposes `canActorPerformIntent`, `hasActorActedThisTurn`, and `hasActorMovementInProgress` via `src/systems/lifecycle.system.ts` so Console AI behaviors respect cartridge budgets without importing cartridge modules.

2. **Symmetric Cartridge Action Economy & Per-Entity Budget Hydration (`src/rulesets/dnd35e/action_economy.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts`, `src/rulesets/dnd35e/magic/spell_cast_helpers.ts`)**:
   - `hydrateEntityRoundActionBudget` builds each entity's 6-second `DnD35ActionBudget` dynamically at turn start from traits (`singleActionsOnly`, `trait:single_actions_only`), conditions (`nauseated`, `staggered`, `flat_footed`), vitality status, off-turn immediate reactions, and `StatModifier`s (`extra_standard_actions`, `extra_move_actions`, `extra_swift_actions`, `extra_aoo`).
   - `resolveDnD35eActionEnergyCost` handles every `IntentType` symmetrically across all entities (`energyCost: 0` while actions/feet remain; `100` on turn completion), while `resolveDnD35eMeleeAttack` and `consumeSpellActionBudget` enforce `moveRemaining >= 1` for Full-Round actions and PHB p. 138 post-attack/spell partial movement forfeiture.

3. **Budget-Aware AI Execution (`src/systems/ai.system.ts`, `src/ai/hunt.behavior.ts`, `src/ai/wander.behavior.ts`)**:
   - `processAITurn` validates candidate intents against `canActorPerformIntent` and restricts barks to `!hasActorActedThisTurn`.
   - `huntBehavior` checks `canActorPerformIntent(attack)` or `hasActorMovementInProgress` before stepping toward distant targets, preventing ranged casters/archers who already spent their Standard action from charging into melee, while `wanderBehavior` caps movement to one unacted wander per round.

### 9.20 Relational Flanking Graph, Immediate Reaction Policies & Active ACF Combat Pipeline (Milestone 136)

1. **Relational Flanking Graph & Continuous Status Synchronization (`src/rulesets/dnd35e/spatial/flanking_graph.ts`)**:
   - `syncSpatialFlankingGraph` recomputes living combatant flanking edges (`flankingTargetIds` / `flankedByEntityIds` in `DnD35EntityData.flankingRelations`) and synchronizes `'flanking'` / `'flanked'` status effects on every movement step, teleport, Bull Rush, turn start, and Distracting Attack hit.
   - `evaluateEntityFlankingTarget` composes standard `180°` opposite-square flanking with declarative overrides (`trait:offset_flanking`, `trait:island_of_blades`, `trait:adaptable_flanker`, `trait:flank_alone` / `rule:flank_alone`, `status:distracted_flanked`) and immunities (`trait:all_around_vision`, `trait:immune_flanking`, `improved_uncanny_dodge`).

2. **Two-Step Targeting & Configurable Off-Turn Immediate Reactions (`src/rulesets/dnd35e/combat/immediate_reactions.ts`, `src/types/components/actor_components.types.ts`)**:
   - `TacticalDoctrineComponent.reactionPolicies` stores per-ability immediate reaction triggers (`'off' | 'before_melee_attack' | 'before_any_attack' | 'on_enemy_adjacent_move'`), evaluated on movement adjacency and prior to incoming attacks.
   - `pool:abrupt_jaunt` initiates two-step spatial targeting (`maxRangeTiles: 2`) without burning Swift/Immediate actions until `FireAimed` confirms an unoccupied walkable destination within Line of Effect, while `pool:invisible_fist` applies 1-round `invisible_active` (`trait:invisible`) with a 3-round `invisible_fist_cooldown`.

3. **Active Combat & Stance ACF Pipelines (`src/rulesets/dnd35e/combat/{bull_rush_resolver,combat_acf_riders,attack_routine,combat_exchange_pipeline}.ts`)**:
   - Integrates **Pounce** (full attack after `>= 10 ft` Charge), **Bull Rush & Dungeon Crasher Tiers 1 & 2** (`4d6 + 2*STR` at L2, `8d6 + 3*STR` at L6 on wall collision), **Penetrating Strike** (`floor(N/2)d6` sneak attack on flanked crit-immune foes), **Charging Smite** (`+CHA` attack, `3 * smiteLevel` damage, pool refund on miss), **Distracting Attack**, **Whirling Frenzy**, and **Decisive Strike** (`2x` single strike + AoO multiplier buff).

### 9.21 World Clock, Area Environment, Declarative `conditionEffects`, SRD Hunger & Light Mechanics

1. **Tier 1 Console World Clock & Bulk Simulation (`src/systems/world_clock.system.ts`, `src/systems/world_time_skip.ts`, `src/systems/lifecycle.system.ts`, `src/systems/hunger.system.ts`)**:
   - `runActorTurnStart` advances 1 global world turn (`globalTurn`, controller links/overlays, Tier 2/3 cadence, and ledger) strictly once per Player Turn Start across both **Turn-Based** and **RTwP** modes, independent of action energy costs.
   - `AreaDefinitionSchema` declares `environmentType?: 'outdoors' | 'indoors' | 'underground'`, `ambientIllumination`, `respawnEscalationPerCycle`, and `maxRespawnEscalation`. `readWorldClock` and `resolveAreaEnvironmentProfile` resolve `'dawn' | 'day' | 'dusk' | 'night'` schedules from `rules.worldClock`, making outdoors track natural daylight (`'bright'`, sunlight) vs night (`'shadowy'`) and underground default to `'darkness'`.
   - `advanceWorldTimeBulk` and `advanceWorldTimeBulkAsync` advance macro simulations (Knowledge/Rumors, Nemesis, Rivalry, World Events) across GCD cadence steps, fast-forward entity durations in $O(entities)$, apply `rules.hunger.satiationLossPerStandardTurn` (`0.035` default = ~1 daily ration of `500` satiation / 24h; apple = `125`), and trigger lazy respawn escalation (`triggerActiveAreaRespawnIfDue`). *Future Milestone Note*: Quest deadlines & expiration timers will integrate directly into `advanceWorldTimeBulk`.

2. **Declarative `conditionEffects` Registry & D&D 3.5e Light Sensitivity / Blindness (`public/data/rulesets/dnd35e/conditions/*.json`, `src/rulesets/dnd35e/spatial/{cover_senses,light_exposure}.ts`)**:
   - All 19 canonical D&D 3.5e conditions live in `conditions/*.json` (`DnD35ConditionDefinitionSchema`), driving `summarizeConditionEffects`, `applyConditionWithEscalation`, and `buildConditionStatModifiers` (including `dazzled` `-1` Attack/Spot/Search) with zero hardcoded `switch` branches.
   - Horizon 3 projection (`semantic_tags_context.ts`, `semantic_tags.ts`) emits `env:*`, `time:*`, and tile `light:*` (`light:sunlight`, `light:bright`, `light:shadowy`, `light:darkness`) tags driving Drow `trait:light_blindness` (`light_exposure.ts` 1-round `blinded` state machine), Kobold/Orc/Duergar `trait:light_sensitivity`, and environment-conditional Knowledge Survival synergies.

### 9.22 Incursion Tactical Mechanics & Unified Skill Snapshot Registry (Milestone 138)

1. **Unified Actor Skill Snapshot (`src/rulesets/dnd35e/skills/skill_synergies.ts`, `cartridge/dnd35e_dag_adapter.ts`)**:
   - `resolveActorSkillsSnapshot` computes all 50 skill totals, 5-rank synergies, armor check penalties, active condition modifiers, *Bardic Knack* effective rank floors, and *Knowledge Devotion* tiers in a single pass stored on `DnD35EntityDAGResult`, eliminating duplicated skill math across UI sheets, skill verbs, and combat resolvers.
2. **Composable Target Category Filtering, Spatial Metamagic & AI Friendly-Fire Guard (`target_category_filter.ts`, `spell.behavior.ts`)**:
   - `target_category_filter.ts` evaluates relational target predicates (`self`, `ally`, `enemy`, `door`, `trap`) shared by spatial metamagic (*Judicious Spell* ally exclusion, *Reach Spell* 30-ft touch projection) and `spell.behavior.ts` AI AoE target prediction.
3. **Off-Turn Counterspelling, *Knowledge Devotion* & Trap Ownership Inversion (`counterspell_interrupt.ts`, `dungeon_skill_verbs.ts`)**:
   - `counterspell_interrupt.ts` handles off-turn reactive counterspelling (*Improved Counterspell*) gated by Immediate Action budget policies and Spellcraft identification; `Disable Device` checks `>= DC + 5` reset and claim trap faction ownership, and *Knowledge Devotion* injects tag-scoped attack/damage modifiers from studied creature categories.

### 9.23 Multi-Tile Creature Footprints, SRD Squeezing & Scaled Tactical Rendering (Milestone 139)

1. **Tier 1 / Tier 2 Multi-Tile Occupancy & Auto-Rotation (`src/systems/movement_footprint.ts`, `src/rulesets/dnd35e/spatial/footprint_resolver.ts`)**:
   - Computes $W \times H$ footprints from size (`Fine`–`Colossal`) or declarative `footprint` / `footprintsBySize` / `isCompletelyFillingSpace` properties (`gelatinous_cube`, `giant_centipede`) with cardinal auto-rotation (`0 | 90 | 180 | 270`) and live multi-tile `spatialIndex` synchronization across spawn, size shifts, and *Wild Shape*/*Shapeshift*.
2. **SRD Squeezing, Pass-Through Physics, Armor Speed Scaling & Sub-Zero Healing (`movement.system.ts`, `action_economy.ts`, `damage_vitality.ts`)**:
   - Enforces SRD Squeezing (`-4` Atk / `-4` AC, `2x`/`4x` step cost) in narrow corridors, hard-corner diagonal blocking, alternating `1-2-1-2` diagonals, pass-through rules (friendly, helpless, `>= 3` size delta, Tiny `0-ft` sharing), armor speed scaling (`30 -> 20`, `20 -> 15`, `trait:unencumbered_speed`), and positive-energy healing below `0 HP` down to `deathHpThreshold`.
3. **Scaled Multi-Tile Canvas Presentation (`viewport_snapshot.ts`, `tactical_snapshot.ts`, `tactical_overlay.ui.ts`)**:
   - Renders multi-tile tactical bounding frames, full-width HP bars, and proportional glyph/sprite scaling across multi-cell entities and sub-tile `Tiny`–`Fine` actors.

### 9.24 Tier 1 Spatial Displacement Kernel & Explicit Triggered Charge (Milestone 152)

1. **Three-Tier Passability & Atomic Displacement (`src/systems/movement_displacement.ts`, `movement_footprint.ts`)**:
   - `evaluateTileTraversal` classifies tiles into `'unimpeded' | 'difficult' | 'hazardous' | 'solid_obstacle'` driven declaratively by `TileDefinition` metadata, world-owned `CrossingComponent` spans at `(state, x, y)`, and active `MovementModes` (queried cleanly via `RulesetContract.getEntityMovementModes`).
   - `displaceEntityStep` and `displaceEntityAlongVector` unify `'voluntary_walk'`, `'charge_step'`, `'forced_push'`, `'forced_pull'`, `'teleport'`, and `'swap'` modes, supporting both anchor translations and same-anchor footprint rotation/squeezing (`anchorMoved: boolean` on `DisplacementContext`), syncing `spatialIndex` & `fovNeedsUpdate`, emitting `TileEntered` events on anchor transitions, and running mode-aware `runActorMovementStep` reaction/AoO hooks.
   - Bull Rush (`bull_rush_resolver.ts`) stops cleanly inside pits (`stopReason === 'hazard_halted'`) and triggers Dungeon Crasher wall slams strictly on `stopReason === 'solid_obstacle'`, while `executeAbruptJauntTeleport` (`immediate_reactions.ts`) validates un-squeezed `baseWidth × baseHeight` placement via `resolveMovementFootprintPlacement` and commits a single transactional displacement.
2. **Explicit Triggered Charge Action (`src/rulesets/dnd35e/combat/charge_resolver.ts`, `dnd35e_combat_adapter.ts`, `public/data/rulesets/dnd35e/conditions/charging.json`)**:
   - Replaced passive distance-based Charge detection with an explicit Full-Round targeted Charge (`validateChargeLine`, `initiateDnD35eChargeTargeting`, `executeDnD35eChargeAction`, hotbar slot `'Charge'`, and opt-in `allowCharge` AI `huntBehavior`), checking declarative `ruleOverrides: [{ ruleKey: "blocks_charge", value: true }]` (`dagResult.canCharge`), highest available charge movement mode (`land` or `fly`), and exact weapon reach bands (`reachFt`, `strikesAdjacent`).
   - Applies `'charging'` (`-2` AC until the start of the charger's next turn) **before** stepping along the charge path so movement AoOs observe the `-2` AC penalty, records actual `distanceMovedThisRoundFt`, and resolves a single charge strike unless the actor has `trait:pounce` (or `rule:pounce_full_attack_on_charge`).

### 9.25 Per-Area Rest Pressure ("Doom Clock"), Bulk Schemes, Watch Ambushes & Logistics (Milestone 153)

1. **Tier 1 Per-Area Rest Pressure & Bulk Scheme Advancement (`src/types/campaign/{world,meta}.ts`, `world_clock.system.ts`, `world_time_skip.ts`, `map_wake_respawn.ts`)**:
   - `RestPressureConfigSchema` defines campaign defaults in `rules.restPressure` and partial per-area overrides via `RestPressureOverrideSchema` in `AreaDefinition.restPressure` (`safeRest`, `ambushChancePerWatch`, `watchDurationHours`, `schemeTickMultiplier`, `respawnRateMultiplier`, `alarmDecayTurns`), merged field-by-field in `resolveAreaRestPressure`.
   - `stepBulkMacroCadence` ticks `processSchemeTurn` across active `SchemeComponent` masterminds scaled by `schemeTickMultiplier` and records `SchemeAdvanced` / `SchemeMutatedArea` digest summaries, while `computeEffectiveRespawnTimerTurns` scales area respawn cadences by `respawnRateMultiplier`.
   - `advanceWorldTimeBulk` runs shared local elapsed-time resolvers (`advanceActorStatusEffectsByTurns`, `advanceActorBreathByTurns`, `advanceActorLightEmittersByTurns`, `advanceCrossingsByTurns`, `advanceAIAlertnessDecayByTurns`, `advanceFieldsByTurns`) alongside macro cadences and interrupts immediately if a ticking hazard/status becomes lethal.
2. **Watch-Chunked Rest Ambushes & Symmetric Sleeping Awareness (`src/systems/rest.system.ts`, `src/rulesets/dnd35e/magic/rest_recovery.ts`)**:
   - `executeWatchChunkedBulkRest` and `executeWatchChunkedBulkRestAsync` divide multi-hour rests into `watchDurationHours` chunks, reducing ambush probability via `evaluatePartyCampPreparedness` (`bedroll`, `winter_blanket`, `tent`, and an active `'campfire'` field or illuminated `LightEmitterComponent`), spawning ambush patrols via `spawnCampAmbushPatrol`, and gating surprise (`RulesetContract.onAmbushSurprise` -> `'flat_footed'`) via `evaluateHighestPartyWatchAwareness` (mirrored symmetrically for sleeping NPCs via `evaluateSleepingActorAwareness` with the SRD `-10` sleeping perception penalty).
3. **Quick-Draw Containers, Two-Stage Poison, `healers_kit` & Captive Restraints (`dnd35e_turn_budget.ts`, `status-effect.system.ts`, `apply.system.ts`, `dungeon_skill_verbs.ts`, `public/data/rulesets/dnd35e/conditions/bound.json`)**:
   - Actors wearing a `'quick_draw_container'` (`bandoleer` / `potion_belt`) receive 1 free `IntentType.EquipItem` per round for items `<= 3 lbs` (non-armor, non-2H).
   - `processStatusEffectsTick` triggers 2-stage secondary poison saving throws (`secondaryTriggerAfterTurns: 10`) via `RulesetContract.resolveStatusSecondaryStage`, projecting declarative `StatusEffectDefinition.saveModifiers` (such as `antitoxin`'s `+5` alchemical Fortitude bonus vs. `effect:poison`) through the 4-stage Stat DAG; `healers_kit` (`'medical_kit'`) provides its declarative `+2` Heal bonus, `2×` Long-Term Care rest recovery (`DC 15` Take-10), `DC 15` `limping` cure, and pending secondary poison neutralization; and `'restraints'` (`manacles` DC 30/26, `masterwork_manacles` DC 35/28) bind helpless/sleeping targets (`bound.json` -> `attemptEscapeOrBreakRestraints`).

---

### 9.26 Symmetric Terrain Traversal, World-Owned Crossings, Field Transmutations & `dip` Floor Hazards (Milestone 154)

1. **World-Owned Crossing Entities & `BreathComponent` (`src/systems/crossing.system.ts`, `src/systems/breath.system.ts`)**:
   - `CrossingComponent` (`'bridge' | 'rope_line' | 'ladder_span' | 'frozen_surface'`) lives on world entities at `(x, y)` in `spatialIndex`. `evaluateTileTraversal` and `canTraverseTile` pass `(state, x, y)` so `'hazardous'` water/pit tiles with an active crossing downgrade to `'unimpeded'` (`'bridge'`) or `'difficult'` (rope/ladder/ice), while `destroyCrossingEntity` / `processCrossingsTick` invokes `RulesetContract.onCrossingCollapsedForOccupant` for any occupant standing on a destroyed or melted span.
   - `BreathComponent` tracks underwater submersion countdowns at Turn Start (`processActorBreathTick`), delegating drowning immunity (`trait:water_breathing`, `type:undead`, `type:construct`) and max breath capacity (`2 * CON` rounds) to `RulesetContract`.
2. **Symmetric D&D 3.5e Terrain Hazards (`src/rulesets/dnd35e/spatial/terrain_traversal_resolver.ts`)**:
   - Evaluates `shallow_water`/`bog` (`2×` movement cost, `-2` Move Silently/Tumble via `getShallowWaterStealthAndTumblePenalty`, non-magical fire extinguishing via `extinguishActorFireInWater`), `deep_water` (`resolveDeepWaterSwimCheck` DC 10/15 with `2×` live M150 ACP, sinking & breath activation on failure), gap `Jump` checks (`resolveGapJumpTraversal` DC 5/5ft running or `2×` standing with `JUMP_LEDGE_CATCH_REFLEX_DC = 15`), pit falls (`applyPitFallConsequences` dealing `1d6` per 10 ft + `'prone'` strictly on pit **entry** or crossing collapse, while turn-start inside a pit attempts `resolvePitClimbTraversal` with `+2` `climbers_kit`), and declarative `ItemCrossingRecipeSchema`-driven rigging (`resolveRigCrossingWithGear` / `deployCrossingGearAtTile` consuming `ladder_10ft` or `grappling_hook` + `rope_hempen_50ft`/`rope_silk_50ft`).
3. **Tag-Driven Field Transmutations, `dip` (`CoatingComponent`) & SRD Floor Hazards (`src/systems/field.system.ts`, `src/rulesets/dnd35e/combat/floor_hazard_resolver.ts`)**:
   - `spawnField` and `evaluateFieldInteractionsAtTile` commit declarative `FieldInteractionRule`s (`oil` + `fire` with orthogonal BFS chain ignition, `water` + `cold` freezing into a temporary `'frozen_surface'` crossing, `water` + `electricity` shock, `fire` + `water` steam cloud with `blocksSight: true`) in a single transaction so transmuted fields replace raw fields cleanly without coexisting duplicates.
   - `resolveDipWeaponCoating` reads declarative `ItemCoatingMetadataSchema` (`oil_flask`, `holy_water`, poison vials) onto `ComponentType.Coating` (with 5% natural-1 mishap without `poison_use`, consumed on hit strictly when the coated `weaponEntityId` strikes in `combat_exchange_pipeline.ts`), `resolveCraftAlchemyPotionIdentification` identifies potions via `Craft (Alchemy)` DC 15, and `evaluateActorFloorStepHazards` triggers symmetric `caltrops` (BAB `+0` vs `dagResult.acBreakdown.footAC`, bypassed at half speed) and `marbles`/`grease`/`ice` (`Balance` DC 10/15 with `+5` charge/run penalty).

---

### 9.27 Acoustic Sound Ripples, Dynamic `LightEmitterComponent` & Symmetric 6s-Cadence Stealth (Milestone 155)

1. **Acoustic Sound Ripple System & AI Alertness (`src/systems/sound.system.ts`, `src/systems/ai.system.ts`)**:
   - `propagateSoundField` executes a bounded BFS from `(originX, originY)` at `dbLevel`, subtracting per-tile acoustic attenuation (`resolveTileSoundAttenuation`: open air `-10` dB, closed door `-25` dB, opaque wall `-45` dB).
   - `emitSoundEvent` evaluates listeners within effective range: sleeping listeners suffer the SRD `-10` `SLEEPING_AWARENESS_PENALTY` on `Listen` and wake up (`removeStatusEffect(state, entityId, 'sleeping')`) when alerted; when the source is stealthed, listeners roll `Listen` vs. the source's `Move Silently` result; otherwise sounds exceeding `SOUND_SUSPICIOUS_THRESHOLD_DB` (`20` dB) or `SOUND_ALERTED_THRESHOLD_DB` (`45` dB) transition `AIComponent.alertnessState` (`'unaware' -> 'suspicious' -> 'alerted'`) and record `lastHeardPos`, while `describeSoundDirection` logs directional audio cues for unseen sources outside `state.cachedFov`.
2. **Dynamic Radial & Directional Light Emitters (`src/systems/light_emitter.system.ts`, `src/rulesets/dnd35e/spatial/cover_senses.ts`)**:
   - `LightEmitterComponent` (`radiusFt`, `shadowyRadiusFt`, `coneAngleDeg`, `facing`, `fuelTurns`, `maxFuelTurns`, `isLit`, `requiresIgnition`) is hydrated from declarative `ItemDefinition.lightSource` metadata (`torch`, `hooded_lantern`, `bullseye_lantern`, `sunrod`) and works symmetrically on ground entities and items carried/equipped by players, companions, and NPC guards (`getActiveLightEmitters`).
   - `evaluateDynamicLightAtTile` checks radial distance, directional cone aperture (`isPointWithinEmitterCone`), and line-of-sight transparency, upgrading `resolveTileLightReading` to `'bright'` or `'shadowy'` (unless suppressed by magical `[Darkness]`). `igniteLightEmitter` (exposed via `'ignite'` verb in `getValidVerbsForTarget` / `processApplyIntent` when carrying `'fire_starter'` items like `flint_and_steel` or self-igniting `tindertwig`/`sunrod`), `refuelLightEmitter` (`'fuel'` + `'refuelable_oil'`: `oil_flask`), and `processActorLightEmittersTick` manage ignition and fuel consumption.
3. **Symmetric 6s-Cadence Stealth & Sensory Counters (`src/rulesets/dnd35e/spatial/stealth_resolver.ts`, `dnd35e_turn_budget.ts`, `combat_exchange_phases.ts`)**:
   - `TacticalDoctrineComponent.stealth` (`StealthStanceState`) tracks `isStealthed`, `fastStealth`, `lastHideRoll`, `lastMoveSilentlyRoll`, `nextStealthCheckRound`, and `reStealthCooldownRound`. Engaging Stealth (`toggleActorStealth`) defaults to half movement speed (`0.5×` in `dnd35e_turn_budget.ts`, avoiding the `-5` `Move Silently` penalty) unless `toggleActorFastStealth` is active.
   - `evaluateStealthDetection` runs opposed `Hide` (size modifier, armor check penalty, invisibility `+20`/`+40`) vs. `Spot` and `Move Silently` (live M150 ACP, shallow water `-2`, fast stealth `-5`) vs. `Listen` once per 6-second round (`round_cadence`) plus immediate state-change triggers (`enter_stealth`, `light_band_change`, `door_opened`, `loud_noise`, `new_observer_los`), accounting for Darkvision, Low-Light Vision, Scent (30 ft pinpointing), and Tremorsense.
   - Stealth breaks immediately (`breakActorStealth`) **without triggering auto-pause** upon attacking, failing an opposed check, or losing cover/concealment while observed, and enforces a 1-round cooldown before manual re-entry. `applyFlourPouchDust` (`'counter_invisibility_dust'`) applies `'dusted'`, negating `Hide` and reducing invisibility concealment miss chance from `50%` to `20%`.

---

### 9.28 Baseline SRD Object/Durability Engine, Structural Doors, Spellbook Rarity, Auto Monster Lore & Corpse/Religion/Disguise Ecology (Milestone 156)

1. **SRD *Smashing an Object* Durability Engine & Opt-In Console Wear (`src/systems/durability.system.ts`, `src/rulesets/dnd35e/combat/object_durability_resolver.ts`, `DurabilityConfigSchema`)**:
   - `StructuralComponent` (`materialTag`, `hardness`, `hp`, `maxHp`, `breakDc`, `objectSize`, `enhancementBonus`, `ruined`, `isDoor`, `isOpen`, `spikedCount`, `storedSpellIds`) is hydrated declaratively from `EntityStructuralConfigSchema` / `ItemStructuralConfigSchema` in `ecs_spawner.ts` and `ecs_item_promoter.ts`, modeling inanimate objects, doors, chests, weapons, shields, and armor across Tier 1 and Tier 2.
   - `computeSrdObjectArmorClass` computes object AC (`10 + sizeMod - 5 [Dex 0] - 2 [inanimate]` or `+7` when held); `resolveEffectiveStructuralStats` adds `+2` Hardness and `+10` Max HP (`effectiveMaxHp`) per `+1` magic enhancement bonus; `evaluateSrdObjectDamage` and `applySrdObjectAttackDamage` (wired into melee and projectile attacks against structural entities) enforce SRD pre-hardness multipliers (Acid/Sonic `1×`, Fire/Electricity `0.5×`, Cold `0.25×`, Ranged `0.5×`), critical/nonlethal immunity, piercing-weapon zeroing against solid objects, and Adamantine hardness bypass (`hardness <= 20`).
   - Objects or gear reduced to `0 HP` enter a **repairable `ruined: true` state** (`applyStructuralDamage` -> `repairRuinedItem` restoring up to `effectiveMaxHp` with `whetstone`/`artisan_tools`) rather than being silently deleted. Optional campaign wear events (`evaluateOptInCombatWear` reading `DurabilityConfigSchema`) default to `0%`.
2. **Structural Doors & Dungeon Engineering (`durability.system.ts`, `object_durability_resolver.ts`, `dungeon_skill_verbs.ts`)**:
   - `openStructuralDoor`, `closeStructuralDoor`, and `syncStructuralDoorState` dynamically synchronize map tile transparency/walkability (`'floor'` vs. `'door'`) and entity `RenderableComponent` glyphs (`'/'` vs. `'+'`), refusing to open locked or spiked doors; `spikeDoorWithWedge` consumes 1 `iron_spike` (requiring a `'hammer_tool'` item) to increase `spikedCount` (`+2` Break DC per spike).
   - `resolveSrdBreakObjectCheck` resolves Strength checks (`1d20 + STR_mod + toolBonus [crowbar/portable_ram +2]`) against `breakDc + spikedCount * 2 - (hp <= effectiveMaxHp * 0.5 ? 2 : 0)` and emits `SOUND_DB_DOOR_KICK` (`75` dB). `probeTrapWithReachTool` enables range-2 trap probing with a `pole_10ft` (`'reach_probe'`).
3. **Spellbook Rarity Tags, Enemy Wizard Grimoires, Class-List Wand Activation & Auto Monster Lore (`src/rulesets/dnd35e/magic/spellbook_loot.ts`, `src/rulesets/dnd35e/skills/monster_lore_tracker.ts`, `skill_verbs.ts`)**:
   - `getSpellRarityTier` classifies spells from declarative `tags` (`rarity:common` default, `rarity:uncommon`, `rarity:rare`, `rarity:forbidden`). Upon death (`RulesetContract.onEntityDied`), `spawnArcaneCasterSpellbookLoot` checks `hasSpellbookScribingArcaneTrack` so only arcane spellbook casters drop an inspectable `wizards_spellbook` (preventing divine-only Clerics/Druids from dropping arcane grimoires).
   - `transcribeSpellFromBook` validates an arcane spellbook-scribing class track and class spell list membership (`spellDef.levelByClass`), consumes 1 `ink_vial` charge (with `inkpen`), checks `Spellcraft (DC 15 + spellLevel)`, adds the spell to `knownSpells` and `spellbooksByClass[scribeClassId]`, and routes study hours through `advanceWorldTimeBulk`.
   - `validateDnD35eWandActivation` checks `zappable.spellId` against the actor's class spell lists (`spellDef.levelByClass[track.classId] !== undefined`) for automatic spell-trigger activation before falling back to `Use Magic Device` (`DC 20`).
   - `evaluateAndRecordMonsterLore` automatically runs at player turn start (`onDnD35eActorTurnStart`) for visible monsters in `state.cachedFov` and on inspect (`projectDnD35eInspectLoreLines`), persisting unlocked DR, SR, immunities, resistances, and vulnerabilities in `MemoryComponent.knowledge`.
4. **Physical Corpse Economy, Piety & Active Disguise (`src/systems/corpse.system.ts`, `src/systems/religion.system.ts`, `src/systems/disguise.system.ts`, `src/utils/faction.ts`)**:
   - `spawnCorpseForSlainEntity` spawns a physical `CorpseComponent` (`freshnessTurns`, `harvestableTags` derived from creature type) on actor death while suppressing corpses for non-corporeal/elemental beings (`creatureType === 'elemental'` or subtypes `'incorporeal'` / `'elemental'`); `'harvest'` (`harvestCorpseEntity` via `processApplyIntent`) spawns concrete yield items into the actor's inventory; `tickCorpseDecay` decomposes expired corpses into skeletal remains.
   - `ReligionComponent` tracks `deityId`, `favor`, `pietyTier` (`'exalted' | 'favored' | 'neutral' | 'penitent' | 'excommunicated'`), and `sinsCount` (`recordDeityFavorDelta`, `recordTabooViolation`, `atonePenanceAtAltar`, and `'pray'` via `prayAtAltarOrShrine` resolving `deity:<id>` tags from altars without silent deity defaults).
   - `IdentityMaskComponent` (`disguisedAsFactionId`, `disguisedAsRaceId`, `disguiseCheckResult`, `suspicion`, `maxSuspicion`, applied via `'apply'` on `disguise_kit` -> `applyDisguiseFromTool`) integrates with `getFactionRelation`'s 5-step precedence order: (1) subject's own faction is never overwritten by subject's mask; (2) personal grudges override target's mask; (3) actual `'friendly'` allies remain `'friendly'` regardless of target mask; (4) valid target `IdentityMaskComponent` (`suspicion < maxSuspicion`) spoofs target faction to suppress baseline hostility; (5) baseline faction relation matrix.

### 9.29 First-Class Multi-Hop `InteractionChain` Provenance (`src/types/interaction_provenance.types.ts`, `src/systems/interaction_provenance.system.ts`)

1. **Causal Frame Chain (`InteractionChain`, `InteractionFrame`)**:
   - Every indirect or multi-step gameplay effect carries an optional JSON-serializable `InteractionChain` (`originatorEntityId: EntityId`, `frames: ReadonlyArray<InteractionFrame>` covering `'intent' | 'action' | 'strike' | 'item' | 'effect' | 'field' | 'trigger'`) threaded across `BaseIntent`, `BaseGameEvent`, `ActiveStatusEffect`, `CoatingComponent`, `DamageInstance`, `DeathComponent`, `FieldComponent`, `CrossingComponent`, and `DisplacementContext`.
   - `createInteractionChain`, `appendInteractionFrame`, `findLastInteractionFrame`, `resolveInteractionOriginator`, and `evaluateInteractionFrameWithHook` (`RulesetContract.beforeInteractionFrame`) enable any multi-hop chain (e.g., *Actor dips dagger in oil -> attacks target -> coats target -> fire field ignites oil -> target dies*) to credit XP, grudges, and event telemetry to `originatorEntityId` while recording every intermediate causal frame.

### 9.30 Preact Gameplay UI Architecture, 3-Theme Semantic Token Engine & Scoped Keyboard Mapping (Phase 43, Milestones 157–165)

1. **Dual-Root Separation (`index.html`, `src/rendering/presenter.ts`, `src/rendering/ui/core/AppUiRoot.tsx`, `ui_store.ts`)**:
   - The pure Vanilla TS ROT.js Canvas2D stage (`renderer.ts`, `viewport_snapshot.ts`, `tactical_overlay.ui.ts`, `vfx_overlay.ui.ts`) renders exclusively inside `#game-canvas-wrapper`, while the entire gameplay UI mounts via Preact into sibling `#ui-root` (`<AppUiRoot />`).
   - `uiStore` (`UIStore`) bridges `renderPresenterFrame` into Preact strictly via per-`PresentationDomain` monotonic version counters (`useUiSelector`), eliminating all 49 superseded imperative DOM `.ui.ts` renderers, all 17 static `<div class="modal-overlay">` blocks in `index.html`, and all gameplay `.innerHTML` / native browser `alert()`/`confirm()`/`prompt()` dialogs.
2. **Unified 3-Theme Semantic Token Engine (`src/styles/tokens.css`, `src/styles/themes/{parchment,retro-crt,obsidian-brass}.css`, `a11y.css`, `apply_settings.ts`, `console_theme.ts`)**:
   - All gameplay views and shared primitives (`src/rendering/ui/primitives/*`) consume exclusively `--ui-*` semantic CSS custom properties with `[data-ui-density="compact"]` later adopted by the Phase 44 Preact Campaign Editor rewrite (`EditorShell.tsx`).
   - `applySettingsToDOM` resolves user theme preference (`'auto' | 'parchment' | 'retro-crt' | 'obsidian-brass'`), UI scale, high contrast, and reduced motion onto `document.documentElement`.
3. **Scoped Input Dispatch, `CommandRegistry`, `F1` Contextual Help & `F6` HUD Focus (`src/core/input/{key_chord,command_registry,input_scope_manager}.ts`, `src/rendering/ui/modals/HelpModal.tsx`, `src/rendering/ui/hud/HudRoot.tsx`)**:
   - One `window` `keydown` listener (`inputScopeManager`) routes chords by strict priority (`rebind_capture > dialog_overlay > help_overlay > text_input > active_modal > hud_focus > world_gameplay`), protecting text inputs via `TextInputGuard` and safely intercepting browser function keys (`F1` Help, `F6` HUD Focus).
   - Cartridge UI adapters (`dnd35e_ui_registration.tsx`, `classic_ui_registration.tsx`) register declarative `commands`, `helpSections`, and `renderPreact` modals (including `DnD35eCharBuilderModal`, `DnD35eLevelUpModal`, `DnD35eSheetModal`, `DnD35eSpellbookModal`, `DnD35eQuickcastOverlay`, `ConsoleDossierView`) into `cartridge_ui_registry.ts` and `ConsoleModalHost.tsx`.

### 9.31 Active Buff/Debuff Duration Lifecycle, Dispel Sync & UI Observability (Milestone 168)

1. **Timed `ActiveStatusEffect` Provenance & $O(1)$ Bulk Advancement (`status-effect.system.ts`, `world_time_skip.ts`, `ruleset.types.ts`)**:
   - `ActiveStatusEffect` carries optional serializable metadata (`displayName`, `summary`, `polarity`, `color`, `sourcePath`, `casterLevel`, `linkedConditionId`, `grantedTags`, `isPermanent`), and `StatusEffectsComponent` fast-forwards non-ticking timed effects in $O(k)$ during `advanceActorStatusEffectsByTurns` without triggering `hasActivePerTurnLocalHazard` bulk step slowdowns.
   - Expiration invokes `RulesetContract.onStatusEffectExpired` (`onDnD35eStatusEffectExpired` in `dnd35e_active_effects.ts`) to revoke matching `statModifiers` by `sourcePath`, clear spell-linked `dndData.conditions` only when no remaining active effect shares the condition, and re-sync spatial footprints.
2. **D&D 3.5e Duration Parsing, Enhancement/Magic Parity & Dispel Sync (`spell_duration.ts`, `spell_cast_effects.ts`, `spell_cast_units.ts`, `dnd35e_dag_adapter.ts`)**:
   - `parseSpellDurationTurns` converts SRD duration formulas (`round/level`, `min/level`, `10 min/level`, `hour/level`, dice/compound, `concentration`, `permanent`, Extend Spell `2×`) into 6-second rounds with zero content-ID branching; `appendTargetModifiers` preserves earlier units sharing the current `castId`; *Dispel Magic* evaluates stored target `casterLevel` and cleans modifiers, status timers, and linked conditions atomically.
   - `campaignEntityDagCache` treats pure status countdown decrements as cache hits (`areStatusEffectsStructurallyEqual`), `getEquippedItemBonuses` emits weapon damage enhancement bonuses into the DAG so *Magic Weapon* and `+1` weapons compete properly, and `grantedTags` (`weapon:magic`) propagate `'magic'` into strike `bypassTags`.
3. **Polarity-Aware HUD, Character Sheet & Inspect Observability (`duration.ts`, `world_clock.system.ts`, `src/rulesets/dnd35e/world_clock.ts`, `VitalsCard.tsx`, `inspect_tooltip.ts`, `hud_alerts.ui.ts`, `auto_pause_signals.ts`, `DnD35eSheetOverviewCol.tsx`)**:
   - `RulesetContract.projectActiveEffects` (`projectDnD35eActiveEffects`) unifies timed status effects, unlinked conditions, `PropertyOverlay` forms, and spatial `activeAuras` (`spell_aura_resolver.ts`) with monotonic compact badges (`Xd -> Xh -> Xm -> X<turnUnit>` / `Perm`) and verbose breakdown tooltips parameterized by `getEffectiveWorldClockConfig(state)` (`campaign.rules.worldClock` -> `RulesetContract.getDefaultWorldClockConfig()` -> `DEFAULT_WORLD_CLOCK_CONFIG`, e.g., D&D 3.5e's 6s `'r'`/`'round'`/`'rounds'` in `dnd35e/world_clock.ts` vs. neutral Console `'t'`/`'turn'`/`'turns'`), while filtering `AlertsStack` warnings and detrimental RTwP auto-pause strictly to debuffs/detrimental effects.

### 9.32 High-Throughput ECS Hot-Path, SoA `WorldChunk` Plane & Streaming Overworld (Phase 45, Milestones 173–175)

1. **Incremental $O(k)$ `spatialIndex` & Opt-In `withEcsBatch` (`src/core/ecs/ecs_core.ts`, `ecs_batch.ts`)**:
   - `addComponent(Position)`, `removeComponent(Position)`, `removeEntity`, and `moveToLimbo` patch `spatialIndex` strictly over each affected entity's prior vs. next multi-tile footprint (`patchSpatialIndexForEntity` / `patchSpatialIndexInPlace`) with copy-on-write per touched coordinate bucket, retaining full-scan `updateSpatialIndex` strictly for initial rehydration.
   - `withEcsBatch` / `withEcsBatchState` allow high-frequency mutations (`spawnEntity`, portal assembly, friendly swaps, chunk sleep/wake) to clone top-level `Map`s once per transaction while preserving strict reference equality for untouched entity component maps (`PresentationEventQueue` & `campaignEntityDagCache`) and full snapshot immutability across mid-batch `snapshot()` points.
2. **Flyweight `WorldChunk` SoA Buffers, Signed World Packing & `MapAccessor` (`src/map/{tile_palette,world_chunk,map_accessor}.ts`, `src/utils/grid.ts`)**:
   - Deterministic `TilePaletteRegistry` encodes campaign tiles (`Uint16Array`) inside Structure-of-Arrays `WorldChunk` planes (`tileType`, `materialId`, `fluid`, `temperature`, `flags`, `regionId` + `dirtyFlags` + `lastSimulatedTurn`). Default chunk size is configurable (`DEFAULT_CHUNK_SIZE = 16`, range `8..64` via `AreaDefinition.streamingConfig.chunkSize`).
   - Signed 26-bit coordinate packing (`packWorldCoord` / `unpackWorldCoord`) prevents bounded `y * width + x` overflow across negative or streaming coordinates, and `MapAccessor` unifies reads, writes, bounds, exploration bitmasks, and FOV lookups across both finite `GameMap.tiles` and `ChunkedWorldGrid` across all 46 tile-lookup sites.
3. **Seamless Overworld Streaming, Pooled Batched Worker & Delta Persistence (`src/map/chunk_generator.ts`, `src/systems/map/chunk_streaming.ts`, `src/core/chunk_store.ts`, `src/core/save.ts`, `src/worker/map.worker.ts`)**:
   - Areas with `generatorType: 'streaming_overworld'` synthesize deterministic continuous fractal biomes on demand, slide a Ring 0 window around player movement (`updateStreamingWorldWindow`), sleep/wake out-of-window entities + owned children (`evictedChunkEntities`), prefetch Ring 1 chunks in a single batched `generate_chunk_batch` transferable `ArrayBuffer` worker message, and persist **only** modified (`CHUNK_DIRTY_PERSIST`) chunks as compact binary buffers in IndexedDB `WORLD_CHUNKS_STORE` (or headless memory fallback) while keeping `localStorage` `SerializedGameState` free of bulk terrain arrays (`endless_frontier` showcased from `outer_crossroads` in `default`).

### 9.33 True Multi-Z Voxel Space, 3D Vision, HPA\* Pathfinding & Z-Aware Cartridges (Phase 46, Milestones 176–179)

1. **Uniform 3D ECS Spatial Index, Voxel `WorldChunk` Slabs & Gravity (`src/utils/grid.ts`, `src/core/ecs/ecs_core.ts`, `src/map/map_accessor.ts`, `src/systems/gravity.system.ts`)**:
   - Every ECS `PositionComponent` supports optional `z` (default `0`) indexed uniformly across `"x,y,z"` `spatialIndex` buckets (`toSpatialKey`, `getEntitiesAtPosition(state, x, y, z)`), while `ChunkedWorldGrid` packs chunk coordinates with signed 3D coordinates (`packWorldCoord3D(cx, cy, cz)`) across configurable Z strata (`minZ..maxZ`, `activeRadiusZ`).
   - Static maps declare stacked `zLevels` slices validated by `area.validator.ts` (vertical shaft alignment + `preserveCoords` cross-area checks). Horizontal steps auto-ascend/descend `verticalLink: 'ramp'` slopes, explicit `<` / `>` intents traverse `stairs_up` / `stairs_down` / `stairs_both` / `ladder` / `climbable` tiles, and unsupported actors over `open_air` or pits drop deterministically via `resolveGravityForEntity`.
2. **3D Shadowcasting, Vertical Light Propagation & Depth-Dimmed Peeking (`src/map/fov_3d.ts`, `src/systems/light_emitter.system.ts`, `src/rendering/viewport_snapshot.ts`, `src/rendering/renderer.ts`)**:
   - `computeFOV3D` and `has3DLineOfSight` preserve fast 2D Precise Shadowcasting on flat maps while tracing true 3D voxel LoS across `open_air` balconies/chasms and solid floor/ceiling boundaries within `MAX_FOV_Z_RANGE` for both actor vision and active `LightEmitter` illumination.
   - `buildViewportSnapshot` renders up to `MAX_RENDER_DEPTH_LAYERS = 3` depth-dimmed lower strata beneath `open_air` tiles, and `AdjustCameraZIntent` (`PageUp`/`[` / `PageDown`/`]` / `Home`) lets players inspect upper/lower Z levels at runtime.
3. **HPA\* 3D Region Connectivity & Shared Dijkstra Flow Fields (`src/map/region_graph.ts`, `src/ai/flow_field.ts`, `src/ai/pathfinding_hpa.ts`)**:
   - Navigable cells within each `(cx, cy, cz)` chunk/sector flood-fill into `Uint16Array` `regionId` components connected across horizontal chunk boundaries and vertical `stairs`/`ramp`/`ladder` portals, giving $O(1)$ disconnectedness detection and hierarchical cross-Z routing.
   - Frequently shared destinations compute LRU-cached 3D Dijkstra flow fields (`DEFAULT_FLOW_FIELD_RADIUS = 24`) sampled in $O(1)$ per AI step and automatically invalidated via `CHUNK_DIRTY_REGION` on structural door/terrain edits.
4. **Z-Aware `RulesetContract` & D&D 3.5e 3D Spatial Mechanics (`src/types/ruleset.types.ts`, `src/rulesets/dnd35e/spatial/{grid_geometry,cover_senses,dnd35e_spatial_3d}.ts`, `src/rulesets/dnd35e/magic/aoe_rest.ts`)**:
   - `RulesetContract` exposes optional 3D hooks (`measureDistance3DFt`, `evaluateElevationCombatModifiers`, `onEntityFallLanded`, `canActorAdjustAltitude`), implemented by D&D 3.5e for 3D `1-2-1-2` distances, 3D cover edge-grazing, spherical `computeAoEAffectedSquares3D`, `+1` High Ground melee advantage, *Fly* DAG hovering (`can_fly`), *Feather Fall* immunity (`immune_falling_damage`) / `1d6` per 10 ft falling damage, and *Climb* skill scaling (`watchtower_overlook` and vertical `endless_frontier` showcased in `default`).

### 9.34 Active-Chunk Cellular Physics, Terrain Sculpting & Colony Labor Substrate (Phase 47, Milestones 180–183)

1. **Dirty-Bitset Cellular Fluids, Thermal Diffusion & Analytical Catch-Up (`src/systems/physics/{fluid_codec,fluid_physics,temperature_physics,chunk_catchup}.ts`, `src/map/{material_palette,map_accessor}.ts`)**:
   - Both streaming `WorldChunk` slices and sparse lazy `FinitePhysicsOverlay` slices expose identical fluid (`fluidBytes`: 3-bit kind + 3-bit `0..7` depth), temperature (`temperatureBytes`), material (`materialIndices`), and dirty-bitset flags (`CHUNK_DIRTY_FLUID`, `CHUNK_DIRTY_TEMP`).
   - Active fluid ticks simulate Z spillover, gravity falling, hydrostatic horizontal equalization (only on depth `>= 2` or gradient `>= 2`), and phase transitions (water+magma -> `obsidian_wall`/steam, freezing water -> ice, superheated oil -> fire field), clearing dirty bits automatically when settled.
   - Dormant chunks record `lastSimulatedTurn` and apply closed-form $O(N)$ analytical sleep catch-up (`catchUpChunkPhysics` / `catchUpLoadedChunks`) on wake or world time skip.
2. **Terrain Sculpting, Bounded Structural Support & D&D 3.5e Earth/Water Spells (`src/systems/construction.system.ts`, `src/map/structural_support.ts`, `src/rulesets/dnd35e/magic/spell_cast_units.ts`)**:
   - Runtime voxel mining, chopping, smoothing, and blueprint construction mutate `tileId`, `materialIndex`, and `CHUNK_DIRTY_* | CHUNK_DIRTY_REGION` flags, spawn yields, and run BFS bounded-span (`MAX_SUPPORT_SPAN_TILES = 6`) structural support checks triggering crush damage and debris drops on cave-ins.
   - Timed terrain reverts restore temporary passages (*Passwall*), and declarative `terrain_sculpt` / `fluid_spawn` spell units power *Stone Shape*, *Passwall*, *Transmute Rock to Mud*, and *Create Water*.
3. **Universal Needs, Thoughts, Mood & Mental Breaks (`src/systems/psychology/{needs,thoughts}.system.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`)**:
   - `NeedsComponent` tracks 6 universal needs (`nourishment`, `rest`, `shelter`, `comfort`, `social`, `safety`) synchronized bi-directionally with `HungerComponent`, feeding into decaying/stacking `Thought` memories on `MemoryComponent`, facet-weighted mood tiers, Inspirations, and Mental Breaks.
   - D&D 3.5e DAG evaluation injects Layer B morale modifiers (`+1` ecstatic / `-2` breaking or catatonic) while `ai.system.ts` intercepts active mental breaks.
4. **Colony Designations, Job Blackboard, Stockpiles & Workshop Labor AI (`src/systems/labor/{job_blackboard,designation,stockpile,workshop}.ts`, `src/ai/labor.behavior.ts`, `src/types/colony.types.ts`)**:
   - `GameState.colonyState` persists spatial designations (`mine`, `chop`, `haul`, `build`, `craft`, `harvest`), tag-filtered stockpile zones, multi-step workshop crafting bills, and atomic entity/coord/item `JobReservationToken` leases (released automatically on entity death or floor eviction).
   - `laborBehavior` scores eligible tasks by actor `LaborProfileComponent` priority (`1..4`) and 3D proximity, emitting standard `ActionIntent` moves and `Apply` verbs (`mine`, `chop`, `build`, `craft`) over 3D HPA*.

### 9.35 Ring 2 Parallel Macro-World Simulation & Offline Legends Worldgen (Phase 48, Milestones 184–186)

1. **Isolated Ring 2 Macro-World Simulation & Persistent Worker (`src/systems/macro/{macro_world.system,macro_world_sync}.ts`, `src/worker/world_sim.worker.ts`, `worker_bridge.ts`)**:
   - `advanceMacroWorldTicks` runs deterministically via `createMacroRng` (Mulberry32 isolated from main-thread `ROT.RNG`) across settlement economies, trade caravans, faction warbands/raids, rumor payloads, and moving seasonal weather fronts (`clear`, `rain`, `storm`, `blizzard`, `drought`, `heatwave`, `fog`).
   - `syncMacroWorldAtTurnBoundary` dispatches Ring 2 intervals to persistent `world_sim.worker.ts` (falling back deterministically inline when `Worker` is unavailable) and applies ordered `MacroTickDeltaBatch`es monotonically at turn boundaries (`processTier3GlobalCadence`) or synchronously during bulk time skips (`flushMacroWorldSyncForBulkTurns`). `temperature_physics.ts` integrates active outdoor weather fronts via `getActiveOutdoorWeatherAt`.
2. **Offline Multi-Century Legends Worldgen (`src/map/worldgen_continent.ts`, `src/systems/macro/legends_simulator.ts`, `src/worker/legends_worldgen.worker.ts`)**:
   - Campaigns opting into `rules.macroWorld.enabled` synthesize a continental heightmap/climate/biome/river/road grid (`generateContinentalMacroWorld`) and execute `simulateWorldLegendsAsync` off-thread in `legends_worldgen.worker.ts` (streaming decade progress to `LoadingOverlay` during `startNewGame`), generating Eras, dynasties, scarred/slain figures, ruins, and forged relics (`LegendsArchive`).
   - `seedGameStateFromLegends` promotes surviving living legends into `persistentEntities` (with `ChronicleComponent` scars & `MemoryComponent` history) and populates `historicalLedger`.
3. **Idempotent Site Materialization & Preact Legends Modal (`src/systems/map/site_materializer.ts`, `src/rendering/ui/modals/LegendsModal.tsx`)**:
   - `materializeMacroSitesForChunk` (`chunk_streaming.ts`) and `materializeMacroSitesForArea` (`map.system.ts`) stamp intact towns, smoldering raided/burnt hamlets (charred tiles, embers, `smoke` fields, scarred survivors with M182 trauma thoughts), ancient artifact tombs, and stocked caravan merchants idempotently using `materializedDeltaIds`.
   - `LegendsModal` (`UIMode.Legends`, `panel.legends` bound to `Shift+H`, Command Dock `🗺️ Legends`, cross-linked from `LedgerModal` and `NemesisDossierModal`) renders searchable World Map, Figures, Sites, Artifacts, and Chronicle tabs on Phase 43 accessible primitives.

### 9.36 Campaign Editor Rewrite on Preact Primitives, Schema Auto-Discovery & Unified Themes (Phase 44, Milestones 169–172)

1. **Schema-Driven Auto-Discovery & Preact Editor Shell (`src/types/campaign.types.ts`, `src/rendering/editor/editor_config.ts`, `src/rendering/ui/editor/{EditorShell,editor_store}.tsx`)**:
   - `CampaignCategorySchemas` and `VIEW_GROUPS` introspect `CampaignDataSchema.shape` directly (`z.ZodRecord -> 'dictionary'`, otherwise `'singleton'` or `customPanel` override) backed by compile-time exhaustive `CAMPAIGN_CATEGORY_META: Record<keyof CampaignData, CampaignCategoryMeta>`, covering all 36 top-level campaign categories automatically.
   - `<EditorShell />` mounts inside `#ui-root` (`<AppUiRoot />`) with `data-ui-density="compact"` whenever `uiMode === UIMode.Editor`, registering an `EditorInputHook` with `inputScopeManager`, routing all prompts/confirms/notifications through `dialogService` + `toastService`, and rendering 3 unified `--ui-*` themes via `src/styles/views/editor.css` (`#editor-layout` and all 29 legacy imperative `.ts` editor modules evicted).
2. **Recursive Preact Zod Form Engine & Unified Reference Index (`src/rendering/ui/editor/forms/*`, `src/editor/reference_index.ts`, `src/rendering/ui/ui_utils.ts`)**:
   - `ZodFormRenderer` renders `ZodObject` accordions synced with `validation_navigator.ts`, reorderable numeric-index `ZodArray` lists, first-class `<ZodRecordEditor />` keyed dictionaries, and `<ZodUnionEditor />` variant switchers for both `z.ZodDiscriminatedUnion` and `z.ZodUnion` while honoring `.default(...)` annotations (`buildDefaultValueForZodSchema`).
   - `resolveFieldReferenceKind` in `reference_index.ts` serves as the single bidirectional foreign-key authority shared by `getReferenceOptions` dropdowns and `buildReferenceIndex` / `<WhereUsedDrawer />`.
3. **Multi-Z Area Painter, Domain Editors & Preact Simulation Labs (`src/rendering/ui/editor/{views,labs}/*`)**:
   - `<AreaStaticPainter />` provides interactive Multi-Z slice management (`staticMap.zLevels`, Z-filtered `placedEntities[].z`, 3D `(x, y, z)` context-menu playtest spawning consumed by `bootstrap.ts`), paired with `<AreaEditor />`, `<WorldGraph />`, `<DialogueEditor />` + `<DialogueSimulatorPanel />`, `<FactionMatrixEditor />`, `<TriggerComposer />`, and unified `<SimulationLab />` (`AiArena`, `DirectorSandbox`, `KnowledgeSimulator`, `NarrativeFuzzer`, `BalanceLab`).

### 9.37 Zero-Dependency 3D Multi-Z Automap & Holistic Campaign Atlas (Phase 49, Milestones 187–189)

1. **Shared Declarative Voxel Scene & Holistic Layout Solver (`src/rendering/automap3d/{automap3d_scene,automap3d_holistic}.ts`, `src/types/automap3d.types.ts`)**:
   - `buildAreaVoxelScene3D` inspects `MapAccessor` (`tiles`, `zSlices`, `chunkGrid`) and declarative `TileDefinition` flags (`verticalLink`, `isClimbable`, `isOpenAir`, `isSolidObstacle`, `walkable`, `liquidDepth`) plus fluid bytes and `LightEmitterComponent` sources to emit hollow-shell corridor walls, walkable floor slabs, 3D stair/ramp prisms, fluid volumes, glowing embers, and vertical red/green/gold plumb-line beacons with zero Rule 21 content-ID branching.
   - `buildCampaignHolisticScene3D` synthesizes every area in a `CampaignData` under a deterministic fixed seed (`DEFAULT_ATLAS_PREVIEW_SEED = 1337`, preserving `ROT.RNG.getState()` cleanly in `try/finally`), positions 3D area clusters via BFS along declarative `connections[].direction` with collision-free 3D AABB packing, and links inter-area transitions via 3D portal splines.
2. **Zero-Dependency `<canvas>` 3D Projector & Reusable Viewport (`src/rendering/automap3d/automap3d_renderer.ts`, `src/rendering/ui/primitives/Automap3DViewport.tsx`)**:
   - Implements perspective & isometric camera projection, back-to-front depth sorting, directional face lighting, `'ghost_above' | 'isolate_z' | 'full_stack'` cutaway modes, and screen-space voxel/beacon hit-testing (`pickAutomapVoxelAtScreenPoint`).
3. **Gameplay Modal, Editor Views & Standalone Offline HTML Atlas (`Automap3DModal.tsx`, `AreaEditor.tsx`, `WorldGraph.tsx`, `scripts/visualize-campaign.ts`)**:
   - `<Automap3DModal />` (`UIMode.Automap`, `panel.automap` on `M` with `action.verb_menu` shifted to `Enter` + `Shift+M` via lossless v1/v2 migration) enforces explored fog-of-war with optional God-Mode reveal and persists player map pins (`GameState.automapNotes` / `SerializedGameState.automapNotes`).
   - `<AreaEditor />` adds a `2D Slice | 3D Dungeon View` toggle (with fixed/rerollable seed preview), `<WorldGraph />` adds a `2D Topology Graph | 3D Campaign Atlas` toggle, and `bun run map:campaign --write` generates `docs/campaign_atlas_3d.html` alongside `docs/CAMPAIGN_TOPOLOGIES.md`.

### 9.38 Dual-Pane Modal Scrolling, Content Provenance, Language Cipher, Social/Shove Verbs & 3-Tier Command Architecture (Phase 50, Milestones 190–192)

1. **Dual-Pane Independent Scrollbars & Content Provenance (`ModalShell.tsx`, `src/types/campaign/meta.ts`, `src/utils/fuzzy_match.ts`)**:
   - `ModalShell` `scrollMode="panes"` locks outer modal body scrolling so two-column wizards, spellbooks, sheets, trade, and dossier panels maintain independent per-pane scrollbars.
   - `ContentSourceOriginSchema` (`'srd' | 'non_srd' | 'second_party' | 'third_party' | 'homebrew'`, default `'srd'`) annotates feats, spells, classes, races, items, and templates declaratively without Rule 21 ID branches, while `scoreFuzzyTextMatch` powers unified fuzzy filtering in `VerbMenuPopover`, Feats, and Skills steps.
2. **Scoped Procedural Door Framing & Gateway Edge Portals (`src/map/generator_stages.ts`, `src/systems/map/map_generation_spawner.ts`)**:
   - `generateDigger` enforces opposing solid wall frames (`W+E` or `N+S`) and blocks orthogonally adjacent doors strictly inside `ROT.Map.Digger`'s `r.getDoors()` loop, leaving magical portals, *Gate* spells, and area-edge transitions completely unconstrained.
3. **Console Language System, D&D 3.5e Creature Speech & Stationary Shove (`src/systems/language.system.ts`, `src/rulesets/dnd35e/skills/language_comprehension.ts`, `src/systems/apply.system.ts`, `src/systems/movement_displacement.ts`)**:
   - `evaluateActorDialogueComprehension` checks shared languages and delegates to `RulesetContract.evaluateLanguageComprehension` (`evaluateDnD35eLanguageComprehension`), deterministically rendering language-flavored phonetic ciphers (`obfuscateDialogueText`) in `DialogueModal` when uncomprehended while recognizing declarative `lang:speak_all`, `lang:comprehend_all`, `lang:speak_creature_type:<type>`, and `trait:telepathy` tags.
   - `VERBS` exposes `'talk'`, `'attack'`, and `'shove'`, `isEntityImmovable` (`EntityTemplate.immovable` / `trait:immovable`) blocks forced displacement, and hostile `shove` delegates to stationary Bull Rush knockback via `RulesetContract.resolveShove`.
4. **3-Tier Command Taxonomy & Default-Off Developer Debug Mode (`src/types/input.types.ts`, `src/core/settings.ts`, `src/core/input/command_catalog.ts`, `shortcut_input.ts`, `keybind_migration.ts`, `HelpModal.tsx`, `CommandDockCard.tsx`)**:
   - Every command carries `tier: 'primary' | 'secondary' | 'tertiary'` plus optional `requiresDebugMode: true`, hiding Debug controls (`Alt+R`, `Alt+G`, `Alt+E`, `Alt+\``, and Omniscient 3D Automap reveal) unless `PlayerSettings.debugModeEnabled` is enabled in `SettingsModal`, with conflict-free `modern` and `classic_vi` presets and lossless `keybindRevision = 3` migration.

### 9.39 Core D&D 3.5e Metamagic, Exalted Stacking, Reserve Formulas, Action Points & Skill Tricks (Phase 51 Phase A, Milestone 193)

1. **Stacking Engine & Configurable Campaign Rules (`stacking_engine.ts`, `provenance.ts`, `base_system.types.ts`, `srd_registry.ts`)**:
   - Supports `'exalted'` (BoED AC competition against mundane/enhanced armor, Touch AC exclusion, Incorporeal/*brilliant energy* preservation) and `'perfection'` bonus types alongside campaign-overridable `RulesConfig.rulesetOptions` validated against `DnD35RulesetOptionsSchema` via `resolveDnD35eRulesetOptions`.
2. **Metamagic Pipeline, HD-Capped CL & PrC Spellbooks (`spell_modifiers.ts`, `spell_duration.ts`, `spell_cast_helpers.ts`, `rest_recovery.ts`, `spellbook_slots.ts`)**:
   - Supports `capByActorMetric: 'total_hd'` prior to uncapped CL bonuses (*Practiced Spellcaster*), `24_hours` duration resolution via `getTurnsPerDay` with fixed/personal range gating (*Persistent Spell*), resource pool substitution via `resourceSubstitutedMetamagic` (*Divine Metamagic*), daily-recharged `metamagicRodDescriptor` items, and PrC `effectiveCasterLevel` lookup in `computeClassLevelSlotSummaries`.
3. **Dynamic Reserve Formulas, `on_level_up` Pools, Action Points & Skill Tricks (`dynamic_formulas.ts`, `action_points.ts`, `ecs_lifecycle.ts`, `level_ledger.ts`, `skills.ts`, `skills/{skill_verb_helpers,monster_lore_tracker}.ts`)**:
   - `resolveDynamicModifierValues` evaluates `highest_available_spell_level` formulas (e.g., *Holy Warrior*) ahead of Stat DAG evaluation; `semantic_tags.ts` projects `deity:<id>`, `deity_offers_domain:<id>`, `pool_active:<poolId>`, and case-compatible `alignment:*` tags; `ecs_lifecycle.ts` isolates `'on_level_up'` pool resets for Eberron/UA Action Points (`action_points.ts`); `SkillCheckParams.context` preserves tag-conditioned modifiers (`skill_trick:collector_of_stories` + `skill_use:monster_lore`) in `resolveSkillCheck` under 2-SP / `floor(HD/2)` level-up validation.

### 9.40 Item Composition, Augment Sockets, MIC Slot-Combining, Overlays & Crafting Workbench (Phase 51 Phase B, Milestone 194)

1. **Tier 1 Console Item Composition & Lifecycle (`item_components.types.ts`, `item.ts`, `ecs_lifecycle.ts`, `save.ts`, `equipment_slots.ts`)**:
   - `ItemComponent` exposes ruleset-agnostic `attachedSockets?: EntityId[]`, `combinedEffects?: AttachedItemEffectRecord[]`, `itemOverlays?: ItemOverlayEntry[]`, and `attunedSinceDay?: number`, alongside `ItemDefinitionSchema` (`fixedLoadedWeightLbs`, `attunementDaysRequired`, `maxSockets`).
   - `collectOwnedEntityIds` and `pruneOrphanEntities` traverse `attachedSockets[]` recursively across `moveToLimbo` and save serialization, `tickControllerLinksAndOverlays` invokes `tickEntityItemOverlays`, and `equipment_slots.ts` maintains `WorldClock` `attunedSinceDay` timestamps and `0`-hand worn garment defaults.
2. **Tier 2 Crafting, MIC Slot-Affinity Engine & Item-Targeted Overlays (`crafting_rules.json`, `item_crafting.ts`, `item_inheritance.ts`, `dnd35e_equipped_item_dag.ts`, `weapon_profile_parser.ts`, `spell_cast_effects.ts`)**:
   - `item_crafting.ts` evaluates SRD weapon/armor pricing (`+5` actual / `+10` effective caps, `+2` hardness / `+10` HP per `+1`, mundane vs. magical `isMundaneModification`, `requiredMaterialTags`, `synergyPrerequisiteIds`), MIC Table 6–11 zero-surcharge slot affinities (`crafting_rules.json`), Augment Crystal permanent-enhancement gating (`resolveEffectiveItemEnhancementBonus`), and optional `simulated_downtime` advancement via `advanceWorldTimeBulk`.
   - `spell_cast_effects.ts` (`'item_overlay'`) targets equipped armor, shields, or explicit `targetItemEntityId` weapons for *Magic Vestment* and *Greater Magic Weapon* without unlocking higher-tier sockets, while `collectEquippedArcaneSpellFailure` inherits base ASF via `resolveEffectiveItemDefinition` and `dag_resolver.ts` computes `initiativeBonus` from `'initiative'` modifiers.
3. **Activated Item Actions, Pool Boosters & Workbench Modal (`item_activation.ts`, `ledger_resource_pools.ts`, `rest_recovery.ts`, `DnD35eWorkbenchModal.tsx`, `dnd35e_ui_registration.tsx`)**:
   - `item_activation.ts` executes `item_ability:<itemEntityId>:<abilityId>` (projected directly onto the hotbar by `dnd35e_ui_hotbar.ts` alongside all `N` `isHandWieldSlot` hands and dispatched verbatim in `dnd35e_ui_registration.tsx`), enforcing ownership, lazy per-pool init, and Turn-Based/RTwP `grantBudgetAction` budget creation (*Belt of Battle*) plus timed overlays (*Blurring* / *Greater Blurring*), recharged alongside metamagic rods in `rest_recovery.ts` (which also honors 2-hour `trait:sleep_2h_full_rest` fast rest, medium/heavy armor sleep fatigue gated by `trait:sleep_without_armor_fatigue` and `fatigue` immunity, and unconditional pool resync).
   - `ledger_resource_pools.ts` (`collectActorItemPoolModifiers`) inspects equipped and slotless inventory items for `conditionalPoolBonuses` (*Reliquary Holy Symbol*) and `sameSourceStackKey` deduplication (*Nightstick*), synchronized automatically via `RulesetContract.onActorGearChanged` on equip/unequip/pickup/drop/grant, while `<DnD35eWorkbenchModal />` (`Shift+W`) uses `getDnD35ItemsRegistry`, `collectItemEnhancementIds`, `resolveHostItemCraftCategory`, multi-tier MIC buttons, and `Grant Magic Glow`.
4. **Unified Tier 1 Multi-Limb / Multi-Hand Sub-Target Picker & Per-Limb Overlays (Milestone 194.1 — `SubTargetPickerModal.tsx`, `targeting.system.ts`, `spell_subtarget.ts`, `spell_cast_effects.ts`, `attack_routine.ts`, `spell_cast_units.ts`, `dnd35e_active_effects.ts`)**:
   - `targeting.system.ts` delegates to `RulesetContract.collectSubTargetCandidates` before resolving aimed actions: 0 candidates cancel cleanly, single-candidate player casts and autonomous NPC casts auto-select immediately with explicit ownership log messages (`"<Spell> (+N) was cast on <Target> worn/wielded/carried by / of <Owner>."`), and multi-candidate player casts pause into `<SubTargetPickerModal />` (`pendingSubTargetSelection`, zero turn/slot expenditure until confirmed).
   - `SubTargetRef` (`'item' | 'natural_limb' | 'all_matching' | 'batch'`) and declarative `allMatchingOption` on `'item_overlay'` let any item class or anatomical natural-weapon limb be targeted individually (e.g., *Greater Magic Weapon* across 6 hands, coexisting *Magic Fang* casts on `Claw #1` and `Claw #2` via `natural_limb:<id>#<idx>` and `natural_limb_magic:<key>` in `attack_routine.ts`) or class-wide (*Greater Magic Fang* `+1` to all natural weapons). Active `itemOverlays` are projected onto HUD buff pills (`dnd35e_active_effects.ts`), reflected in `getEquippedItemBonuses`, and dispellable via targeted `Dispel Magic` (`spell_cast_units.ts`).

5. **Canonical `as const` Protocol Key Registries & DR Bypass Normalization (Milestone 194.2 — `src/constants/protocol_keys.constants.ts`, `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`, `damage_vitality.ts`, `scripts/run-validator.ts`)**:
   - Tier 1 Core Console (`CONSOLE_EFFECT_ID_PREFIX`, `CONSOLE_ACTION_EFFECT_ID`, `CONSOLE_TAG_PREFIX`, `CONSOLE_TRAIT_TAG`, `CONSOLE_CREATURE_TYPE_TAG`, `CONSOLE_LANG_TAG`, `CONSOLE_EFFECT_TAG`, plus `buildPoolEffectId`, `buildItemAbilityEffectId`, `parseItemAbilityEffectId`, `buildSpeakCreatureTypeTag`) and Tier 2 D&D 3.5e Cartridge (`DR_BYPASS_KEY`, `VALID_DR_BYPASS_KEYS`, `buildBypassTag`, `normalizeBypassTag`, `hasBypassTag`, `DND35E_TAG_PREFIX`, `DND35E_ARMOR_TAG`, `DND35E_LOAD_TAG`, `DND35E_ALIGNMENT_TAG`, `DND35E_WIELDING_TAG`, `DND35E_NATURAL_LIMB_KEY`, `DND35E_TRAIT_TAG`, `DND35E_IMMUNITY_KEY`, `buildWeaponTag`, `buildNaturalLimbTag`, `buildNaturalLimbMagicTag`) centralize engine/ruleset mechanical keys without Tier 3 content IDs (Rule #21).
   - `doesAttackBypassDR`, `mitigateIncomingDamage`, and `combat_exchange_pipeline.ts` normalize both `'bypass:*'`/`'material:*'` item/enhancement tags and bare creature DR keys via `normalizeBypassTag` / `hasBypassTag`, and allow DR-ignoring effects (`DR_BYPASS_KEY.All` / `'bypass:all'`) to bypass `DR X/-` per SRD rules, backed by Stage 8 validator checks in `scripts/run-validator.ts`.

6. **Multi-Level ACFs, Domain Trades, Tag-Unified Smites, Weapon-Stored `Channel Spell` & Harrier Quasi-Familiars (Milestone 195 — `level_ledger.ts`, `pool_ability_resolver.ts`, `channel_spell.ts`, `companions.ts`, `harrier_orders.ts`)**:
   - **Progression & Pools:** Multi-level ACFs (`stagedSwaps`), idempotent `baseDomains` + granted-power trades (`tradedDomainPowers`) vs. whole-domain Devotion trades (`tradedDomainsForDevotion`, `allowRelaxedDomainTradeOrder`), explicit `1..N` `level_matrix` dynamic formulas, and `targetPoolTag`-scoped boosters distributing symmetrically across coexisting turning pools (`turningPoolBoostDistribution`).
   - **Combat & Magic:** `consumeActionCostFromBudget` routes arbitrary declarative pool action costs (`aoe_damage_burst`, `aoe_ally_buff`, `self_heal`, `arm_smite`, `spell_slot_sacrifice_buff`, `modal_allocation_buff`, `status_buff`); `combat_acf_riders.ts` and `channel_spell.ts` resolve tag-gated `DnD35SmiteProfile`s and weapon-bound `storedSpellPayload` single-target discharges; `stacking_engine.ts` (`includeShieldInTouchAc`) + `attack_routine.ts` (`attack_ability_override`/`damage_ability_override`) + `damage_vitality.ts` (`temporaryDamageReductions`) support *Parrying Shield*, *Holy Warrior*, and timed DR buffs.
   - **Companions & Harriers:** `companions.ts` and `harrier_orders.ts` synchronize Master-scaled quasi-familiars (`effectiveTotalHdOverride`, `inheritMasterBaseSaves`, `half_master_max_hp`, `respawnPolicy: 'next_dawn'`) and tactical Harrier orders (`harry` Swift 30 ft., automatic turn-start `baffle`, automatic `falter` follow + 5-ft step AoO provocation).

### 9.41 Tome of Battle Initiator Engine & Single-Point-of-Contact (SPOC) Consolidations (Phase 51 Phase D, Milestones 196–196.1)

1. **Tier 1 Tactical Deck, Delayed Damage Buffer & Turn-End Lifecycle (`tactical_deck.system.ts`, `delayed_damage.system.ts`, `lifecycle.system.ts`, `game-loop.ts`)**:
   - Provides ruleset-agnostic `TacticalDeckComponent` (`known`/`readied`/`granted`/`withheld`/`expended` card-hand cycling) and `DelayedDamageBufferComponent` (`pendingDrainAmount`, self-turn `deferredNextTurnAmount`, `hp_first`/`buffer_first` healing priority via `applyHealingWithDelayedBuffer`), driven at round close by `RulesetContract.onActorTurnEnd` (`runActorTurnEnd`).
2. **Tier 2 Initiator Engine & 6 Canonical SPOC Primitives (`initiator.ts`, `maneuver_healing.ts`, `maneuver_resolver.ts`, `footprint_resolver.ts`, `dnd35e_combat_adapter.ts`, `saving_throw_resolver.ts`, `action_economy.ts`)**:
   - Consolidates melee reach bands (`resolveActorMeleeReachBand`/`isTargetWithinMeleeReach`), melee strike orchestration (`resolveDnD35eMeleeAttack` with `strikeOverlay`/`forceSingleStrike`/`enforceReach`), acyclic saving throws (`resolveActorSavingThrow` unifying Evasion/Mettle/*Zealous Surge*), delayed-buffer healing, action affordability (`canAffordActionCost`), and shared maneuver/stance/feat validation across Creation, Level-Up, and `<DnD35eSharedManeuversStep />`.

### 9.42 Incarnum, Psionics, Invariant-Guarded Vows, Playable Dragons & Multi-Mode Breath SPOC (Phase 51 Phase E, Milestones 197.1–197.8)

1. **Tier 1 Mutable Point Allocator, Slot-Locking Overlays & Invariant Tracks (`point_allocation.system.ts`, `equipment_slots.ts`, `invariant_track.system.ts`)**:
   - `PointAllocationComponent` manages Swift-action mutable point pools (`totalPoints`, `allocations`, `capacityByReceptacle`, `reallocatedThisRound`), while `EquipmentSlotInstance.lockedByOverlayId` blocks mundane equipment on physically bound chakras while preserving non-locking virtual slots (`totem`).
   - `InvariantTrackComponent` watches declarative actor invariants across gear changes, turn-start checks, and combat resolution, triggering `RulesetContract.onActorInvariantStateChanged` to revoke/restore provenance-scoped modifiers (`sourcePath`), suppress/restore dependent feat bundles, and apply replacement violation statuses (`replaceExisting: true`).
2. **Incarnum Meldshaping, XPH Psionics & Declarative Immediate Reactions (`magic/incarnum.ts`, `magic/resistance_resolver.ts`, `magic/psionics_scaling.ts`, `magic/psionics_resolver.ts`, `combat/immediate_reactions.ts`, `protocol_keys.constants.ts`)**:
   - `magic/incarnum.ts` evaluates `allocated_points` dynamic formulas, HD-by-HD Essentia capacity caps, extra-limb `limbGroupId` natural weapons, `suppressedBundleIds` filtering on bound chakra effects, and `stackWithSameTypeGroup` forwarding.
   - `magic/resistance_resolver.ts` (`resolveEffectiveResistanceAgainstEffect`, `applyMagicPsionicDamageMitigation`) enforces campaign `psionicsMagicTransparency` across spells, channeled spells, and psionics; `psionics_resolver.ts` enforces Manifester Level augmentation caps, directional cone AoE (`computeAoEAffectedSquares`), and tag-aware Save DC bonuses (`resolveActorSaveDcBonusFromModifiers`); `immediate_reactions.ts` dispatches off-turn triggers purely via declarative reaction windows and `DND35E_REACTION_KEY` / `DND35E_PSIONICS_KEY` protocol constants.
3. **BoED Vows, *Sanctified Creature*, Playable True Dragons & Directional Multi-Mode Breath SPOC (`combat/invariant_enforcement.ts`, `combat/invariant_scaling.ts`, `dnd35e_active_effects.ts`, `families/dragon_tier_effects.ts`, `combat/breath_weapon_resolver.ts`, `templates.ts`, `pool_ability_resolver.ts`)**:
   - `invariant_enforcement.ts` routes *Shatter Weapons*, *Touch of Golden Ice* (dice-rolled initial damage + deferred secondary save on `onDnD35eStatusEffectExpired`), *Aura of Menace*, and *Aura of Calm* (mind-affecting immunity gate, *Vow of Nonviolence* `+4` DC via `resolveActorSaveDcBonusFromModifiers`, and `'calmed'` condition escalation) through live DAG saves and `resolveActorSavingThrow`, while preserving independent cohort breaches on master atonement.
   - `templates.ts` evaluates declarative `stripSpecialAttacksPolicy` (`'campaign_option'` resolved via `sanctifiedStripAbilitiesPolicy`: RAW `'all_su_and_sla'` adds `DND35E_BREATH_KEY.RacialBreathSuppressedToken` and strips pre-existing racial/template Su/Sp modifiers; `'preserve_breath_weapon'` retains breath modes).
   - `breath_weapon_resolver.ts` & `dragon_tier_effects.ts` drive chronological Dragon RHD + LA progression, per-weapon reach, directional cone/line AoE (`computeAoEAffectedSquares`), shared `computeBreathAbilityDamageCount` SPOC (`Math.ceil(tier / divisor)`), generic `activeMetaBreathFeatIds` (restricting *Entangling Exhalation* to damaging breaths), pre-action cooldown gating, and full Quickcast / Sheet / PaperDoll / Builder / Companion UI integration.

### 9.43 Reactive Interception UX, Track 6 Spells & Level-20 Benchmark Suite (Phase 51 Phase F, Milestones 198.1–198.4)

1. **Tier 1 `PendingReactionPrompt`, Dual-Mode Auto-Pause & Lethal Interception SPOC (`game-state.types.ts`, `auto_pause.ts`, `PendingReactionPromptModal.tsx`, `combat/lethal_interception.ts`, `magic/pending_reaction_resolver.ts`, `dnd35e_combat_adapter.ts`)**:
   - Extends `ImmediateReactionPolicy` with `mode: 'auto_trigger' | 'auto_pause_prompt' | 'pre_arm_next_roll'` and triggers `'on_lethal_hp_threshold' | 'on_skill_check' | 'on_any_save'`, backed by a ruleset-agnostic `GameState.pendingReactionPrompt` + RTwP `'reaction_opportunity'` auto-pause + `<PendingReactionPromptModal />` + `resolvePendingReactionPrompt` continuation SPOC across Turn-Based and RTwP.
   - `evaluateLethalDamageInterception` runs pre-death inside `processDnD35eDamage`, discharging *Fortunate Fate* (`min(150, 10*CL)` Heal + condition cure) before `ComponentType.Death` is attached, supporting `suppress_hp_death_threshold` (*Delay Death* + *Diehard* conscious-below-`-9` + expiry vitality re-check in `onDnD35eStatusEffectExpired`), and unifying dischargeable buff reactions (`resolveActorSkillCheckWithReactions`, `resolveActorSavingThrow`, live-DAG *Lliira's Blessing* retry).
2. **Track 6.1–6.4 Spell Primitives, Live DAG Immunities & Entry-Only PrC Prerequisite Enforcement (`magic/spell_turning.ts`, `combat/item_overlay_triggers.ts`, `magic/spell_cast_helpers.ts`, `magic/spell_cast_effects.ts`, `dnd35e_dag_adapter.ts`, `dnd35e_lifecycle_adapter.ts`, `families/dragon_tier_effects.ts`, `combat/floor_hazard_resolver.ts`, `builder/builder_hydrator_levelup.ts`, `builder/builder_levelup_validation.ts`)**:
   - Adds real `reflects_targeted_spells` level-pool turning (`spell_turning.ts`), personal modal spell `toggleGroup` projection (*Holy Star*), `preparedSlots[].remainingCasts` slot multiplication (*Triadspell*), `swap_positions` (*Protective Interposition*), melee/retaliation `ItemOverlayTriggerDescriptor` (*Sacred Item*), `brilliant_energy` defender DAG gating (*Brilliant Aura*), and `relation:same_deity`/`different_deity`/`wears_caster_holy_symbol` tags (*Recitation*, *Hand of the Faithful*).
   - Projects active spell `immunities`, CL-scaled `energyResistances`, and spell-granted breath modes (*Dragon Breath*) into the live DAG and breath SPOC; adds turn-start `fast_healing` (*Mass Lesser Vigor*), `halves_weapon_damage` (*Sublime Revelry*), declarative `FieldComponent.slipperyBalanceDc` (*Ice Slick*, *Grease*), multi-ray `projectileCountScaling` healing (*Irian's Light*), ongoing catch-on-fire burns (*Lava Missile*), merged Tier 2 metamagic rod catalog lookup (`getDnD35ItemDefinition`), and DMG p. 176 entry-only prestige class prerequisite enforcement (`nextClassLevel === 1`, while keeping `allowedAlignments` checked at every level).
   - Validated end-to-end via the authentic Level-20 **Triel Fitheaben / Remi / Myn** live-pipeline benchmark suite (`tests/phase51_phaseF4_l20_benchmark.test.tsx`).

---

### 9.44 Save Versioning, Psychology SPOC Consolidation & Open Life-Sim Registries (Phase 53, Milestone 201)

1. **Save Schema Versioning & Payload Budget Guardrails (`src/constants/save.constants.ts`, `src/core/save.ts`, `src/core/ecs/ecs_lifecycle.ts`)**:
   - `serializeGameState` stamps `saveSchemaVersion = CURRENT_SAVE_SCHEMA_VERSION` (`1`), while `deserializeGameState` invokes pure `migrateSerializedGameState` (`v0 -> v1` normalization for legacy untimed thoughts with `THOUGHT_DURATION_MEDIUM` expiry backfill and normalized `colonyState`).
   - `saveGame` enforces `MAX_SAVE_SIZE_BYTES` (`5 MB`) via `measureSaveSizeBytes` and proactive expired-thought pruning (`pruneExpiredThoughtsFromState`), while `collectOwnedEntityIds` accepts an extensible `extraCollectors` registry for future social-graph/household references.
2. **Unified Thought SPOC & Campaign-Bound Psychology Facets (`src/core/loader.ts`, `src/systems/psychology/thoughts.system.ts`, `src/systems/personality.system.ts`, `src/utils/psychology_facets.ts`)**:
   - `loader.ts` hydrates `personality_generation.json`; duplicate `personality.system.ts:recordThought` is retired so every thought (including combat harm & kick indignity) routes through `addTimedThought` + `recalculateActorMood` with `deedTags`.
   - `psychology_facets.ts` resolves `rules.psychology.facetBindings`, `valueTagBindings`, and `socialTraitModifiers` declaratively across `thoughts.system.ts`, `personality.system.ts`, `social.system.ts`, and `utils/trade.ts` without hardcoded facet/trait literals (`Rule #21`).
3. **Open `NeedDefinition`, `JobType`, `Occupation` & `PreferencesComponent` Registries (`needs.system.ts`, `job_registry.ts`, `preferences.system.ts`, `workshop.system.ts`, `dnd35e_ruleset.ts`)**:
   - `createNeedsComponentForActor` and `processActorNeedsTick` evaluate `resolveNeedDefinitions(campaign)` (`need_definitions.json` + `rules.psychology.needDefinitions`) supporting `exemptTagsAny` (`type:undead`, `type:construct`), `optInTagsAny`, declarative `recoveryDriver`s, and threshold `thoughtTriggers[]`.
   - Open `JobType` (`job_types.json`) and `Occupation` (`occupations.json`) registries replace closed `LaborKind` / `DesignationKind` / `Verb` constraints and `.ts`-embedded `DEFAULT_CRAFTING_RECIPES`, populating `LaborProfileComponent.occupationId` / `primaryJobTypeId` / `hobbyId`.
   - `PreferencesComponent` is deterministically seeded in `ecs_spawner.ts` via 3-layer `preference_pools.json` (`species -> culture -> individual -> template.preferences`) and feeds `computeFocusWorkRateMultiplier` / `computeCampaignCraftingStepGain` alongside per-campaign `rules.workRate` (`WorkRateConfigSchema`) and `RulesetContract.evaluateStatModifierTotal('work_rate_multiplier')`.

### 9.45 Utility AI Response Curves, `ScheduleComponent`, Place Tags & Analytical LOD Catch-Up (Phase 53, Milestone 202)

1. **Backward-Compatible Utility AI Scorer & Hysteresis (`src/constants/schedule.constants.ts`, `src/systems/ai.system.ts`, `src/types/campaign/entity.ts`, `src/rendering/ui/modals/DebugOverlay.tsx`)**:
   - Extends `AIBehaviorEntrySchema` with optional `considerations: UtilityConsideration[]` (`ResponseCurveKind`: `linear`, `quadratic`, `logistic`, `threshold` + `invert`) across 11 `UtilityConsiderationKind` inputs (`need_deficit`, `hp_ratio`, `schedule_match`, `threat_proximity`, `ally_hp_low`, `bond_present`, `trait_tag`, `facet_value`, `place_tag_match`, `cohesion`, `has_available_job`), additive weighted scoring with `hysteresisBonus` anti-thrashing, and `lastUtilitySnapshot` telemetry inspected in the Developer Debug Overlay (`DebugOverlay.tsx`) and stripped in `save.ts`. Legacy `weightModifiers` profiles remain 100% invariant.
2. **Modulo-Hour & Calendar-Aware `ScheduleComponent`, Place Anchors & 3D HPA* Routine Behavior (`src/systems/schedule.system.ts`, `src/systems/world_clock.system.ts`, `src/systems/labor/job_blackboard.ts`, `src/ai/pathfinding_hpa.ts`, `src/ai/routine.behavior.ts`)**:
   - `ScheduleComponent` resolves active `ScheduleBlockSpec` via `resolveActiveScheduleBlock` supporting wrap-around `[startHour, endHour)` windows, modulo `everyHours`, diurnal phase aliases (`rules.worldClock.phases`), `seasons`, cyclic `WeekdayKind` (`getWeekdayForDay`), and `rules.calendarFestivals` date overrides, hydrated by precedence `scheduleOverrides > scheduleId > occupation.defaultScheduleTemplateId` from `schedules.json`.
   - `syncAreaPlaceAnchors` indexes spatial `place:*` entity/tile anchors (`place:home`, `place:workplace`, `place:shop`, `place:tavern`, `place:shrine`, `place:patrol_route`) into `ColonyState.placeAnchors`, while `computeHpaStepForActor` provides a single Tier 1 3D HPA* stepping SPOC (`Rule #23`) shared by `follow.behavior.ts` and `routine.behavior.ts` (`Work`, `Eat`, `Worship`, `Sleep`, `Patrol`, `Socialize`, `Leisure`, and declarative `block.applyVerb`).
3. **Monotonic `NeedsComponent.lastSyncTurn` & 3-Boundary Analytical LOD Catch-Up (`src/systems/psychology/needs.system.ts`, `src/systems/physics/chunk_catchup.ts`, `src/systems/world_time_skip.ts`, `src/systems/map.system.ts`, `src/systems/map/chunk_streaming.ts`)**:
   - `syncActorNeedsToTurn` (`lastSyncTurn`) makes both per-turn `processTier2LocalCadence` and bulk analytical jumps strictly monotonic and idempotent, syncing player `HungerComponent` with `NeedsComponent.nourishment` and evaluating declarative need thought triggers on both online and offscreen paths.
   - `applyAnalyticalActorCatchUp` executes in $O(1)$ per actor across all 3 wake boundaries (`advanceWorldTimeBulk`, `processChangeAreaIntent`, and `updateStreamingWorldWindow`), updating needs/mood and relocating actors (respecting spatial footprint and destination-FOV guards) to their active scheduled `placeTag` anchor strictly when outside the player's FOV (`!isTileKeyInFov`).

---

### 9.46 Unified Friendly-Fire Policy SPOC, AI Dispositions & Ally-Hit Reactions (Phase 53, Milestone 203)

1. **Tier 1 Friendly-Fire Policy & Exposure SPOC (`src/constants/friendly_fire.constants.ts`, `src/systems/combat/friendly_fire.ts`, `src/types/campaign/meta.ts`, `src/types/ruleset.types.ts`)**:
   - Consolidates all friendly-fire gating into `resolveEffectiveFriendlyFirePolicy`, `canAttackHarmTarget`, `isActorRecklessOverrideActive`, `isOffensiveItemEffect`, `predictFriendlyFireExposure`, `resolveActorFriendlyFireDisposition`, `evaluateDispositionAllowsAttack`, and `evaluateTargetingModeFriendlyFire`.
   - Policy precedence evaluates actor mental break/confusion (`'always'`, overriding `skipAllies`) → spell/ability override → campaign `rules.combat.friendlyFirePolicy` (`'never' | 'aoe_only' | 'line_of_fire' | 'always'`) → `RulesetContract.resolveFriendlyFirePolicy?(state)` (`dnd35e` default `'aoe_only'`) → `DEFAULT_CONSOLE_FRIENDLY_FIRE_POLICY`. Under `'never'`, off is off for allies across all delivery kinds.
   - Wires all 6 core pipelines (`target_category_filter.ts` + `spell_cast_resolver.ts`, `breath_weapon_resolver.ts`, `combat_exchange_phases.ts` Cleave, `spatial_effects.ts`, `zap.system.ts`, `projectile.system.ts`) plus `psionics_resolver.ts` and `pool_ability_resolver.ts` (`excludeAllies`) through `canAttackHarmTarget`.
2. **Unified Magic/Psionics Targeting, AI Dispositions & Diegetic Warnings (`src/rulesets/dnd35e/magic/target_category_filter.ts`, `src/ai/spell.behavior.ts`, `src/ai/ranged.behavior.ts`, `src/rendering/tactical_snapshot.ts`, `src/rendering/viewport_snapshot.ts`, `src/rendering/ui/editor/forms/ZodFormPrimitives.tsx`)**:
   - Unifies Magic (`dnd35e_spell_cast_ui.ts`) and Psionics (`psionics_resolver.ts`) targeting metadata through `buildDnD35eTargetingSpec`, and delegates exact D&D 3.5e 90° cone/line/burst/spread preview geometry via `RulesetContract.computeTargetingPreviewTiles` (`computeDnD35eTargetingPreviewTiles`).
   - Replaces inline Euclidean ally checks with `predictFriendlyFireExposure` + `evaluateDispositionAllowsAttack` across `cautious`, `pragmatic` (2:1 enemy:ally ratio), `reckless`, and `fanatic` dispositions, with automatic `Reckless` escalation for `confused` / `berserk` actors.
   - Projects multi-tile footprint & Z-filtered `TacticalCursorDTO.friendlyFireWarning` and ASCII `!` highlights from `evaluateTargetingModeFriendlyFire(state)`, and adds `ZodNativeEnum` dropdown + default-value support in the Campaign Editor (`ZodFormPrimitives.tsx`, `zod_form_helpers.ts`, `blank_slate_campaign.ts`).
3. **Inline-Damage Event Stabilization Window, Graduated Ally-Hit Reactions & Cartridge Infighting Matrix (`src/core/loop/intent_cost_resolver.ts`, `src/core/state_stabilizer.ts`, `src/systems/reputation.system.ts`, `src/rulesets/dnd35e/combat/npc_infighting_matrix.ts`)**:
   - `applyIntentWithCost` captures `preDispatchEventCount` before `dispatchAction` and passes it to `resolveStateStabilization(nextState, preDispatchEventCount)` so inline D&D 3.5e spell/breath/ability `EntityDamaged` events are never skipped by `processReputationOnDamageEvents`.
   - Emits `'act:friendly_fire'`, `ThoughtSlot.HitByFriendlyFire`, relationship axis shifts (`resentment`/`loyalty`), overhead floating barks, and a graduated companion reaction curve (Strike 1 warning → Strike 2 `'passive'` stance + cleared `commandTargetId` → Strike 3+ or `>= 50%` max HP severing `ControllerLink` and provoking hostility; fatal blows defer cleanly to `processReputationOnKill`).
   - NPC-vs-NPC friendly-fire infighting is disabled by default at the Console level (`0%`) and hooks into optional `RulesetContract.evaluateNpcFriendlyFireInfightingChance`, implemented in the D&D 3.5e Cartridge (`npc_infighting_matrix.ts`) as a declarative condition matrix over alignment, Intelligence (mindless immunity), psychology facets, mood/mental breaks, damage ratio, and repeated friendly-fire history.

---

### 9.47 Sparse Pairwise `SocialGraphComponent`, Opinion Ledger, Grudge Interoperability, Deceased Soul Archive & Insight Gating (Phase 54, Milestone 204)

1. **Sparse Pairwise `SocialGraphComponent`, Linear Decay Modifiers & Zero Backwards Compatibility (`src/constants/social.constants.ts`, `src/systems/social/social_graph.system.ts`, `src/core/save.ts`, `src/core/session/session_dom.ts`)**:
   - Permanently evicts player-only `MemoryComponent.relationshipAxes` and migrates all callers (`utils/trade.ts`, `utils/faction.ts`, `trigger/social.ts`, `trigger/social_consequences.ts`, `social.system.ts`, `reputation.system.ts`, `ai.system.ts`, `inspect_tooltip.ts`, `TradeModal.tsx`) to sparse pairwise `SocialGraphComponent` (`getDirectedSocialAxes`, `adjustDirectedSocialAxis`, `addOpinionModifier`, `addOrUpdateSocialBond`, `recordDiscoveredSocialInsight`), enabling asymmetric NPC-to-NPC and NPC-to-Player relationships, stacking timed `OpinionModifierEntry` ledgers with linear daily decay (`getTurnsPerDay`), and typed `BondSlotRecord`s.
   - Bumps `CURRENT_SAVE_SCHEMA_VERSION = 2` and `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 2` with `validateSaveSchemaVersion` / `IncompatibleSaveVersionError`, strictly rejecting incompatible saves (`< 2` or `> 2`), retiring obsolete `v0 -> v1` shims, and surfacing an explicit incompatibility dialog on Continue.
2. **4-Quadrant Interpersonal Matrix, Declarative/Cartridge Grudge Policy, Diplomacy SPOC & Hostility Unification (`src/systems/social/opinion_calculator.ts`, `src/utils/faction.ts`, `src/systems/map.system.ts`, `src/core/auto_pause_signals.ts`, `src/rulesets/dnd35e/skills/attitude_projection.ts`, `src/rulesets/dnd35e/skills/trade_social_checks.ts`, `src/rulesets/dnd35e/skills/social_combat_skill_verbs.ts`)**:
   - `computeDirectedOpinion` combines faction baseline, weighted directed axes (including open campaign axes via `rules.social.axisOpinionWeights`), decaying opinion modifiers, shared values/facets compatibility, `PreferencesComponent` tag affinities/taboos/attraction, active bonds, and active personal grudge penalty into a clamped `-100..+100` score, itemized breakdown, and 4-quadrant classification (`RomanticDevotion`, `AntagonisticIntimacy`, `PlatonicKinship`, `CoerciveDominance`, `Neutral`).
   - `resolveEffectiveGrudgePolicy` layers Console defaults -> declarative `campaign.rules.social` (`grudgeOpinionPenalty`, `grudgeForgivenessThreshold`, `grudgeAttitudeStepMap`, `authoredAttitudeOpinionAnchors`, `diplomacyOpinionStepBonus`, `witnessedCrimeOpinionPenalty`) -> Cartridge `RulesetContract.resolveGrudgePolicy?` (in D&D 3.5e, driven by declarative `StatModifier`s targeting `'grudge_opinion_penalty'` and `'grudge_forgiveness_threshold'`).
   - `resolveEffectiveActorAttitude` anchors explicitly authored non-neutral player-facing attitudes, projects the **ungrudged** score via `RulesetContract.projectAttitudeFromOpinion` (preventing double-penalty), applies `applyGrudgeAttitudeStep` once (stepping `friendly`/`helpful` -> `indifferent` and `indifferent`/`unfriendly` -> `hostile` by default), and re-applies non-destructive temporary magic floors (`charmed`, `dominated`, `fascinated`, `calmed`, strictly requiring `sourceEntityId === targetId` when `attitudeAppliesToSourceOnly` is true). `getFactionRelation` / `isHostile`, `getVisibleHostileEntityIds`, `buildSpottedEvent`, `TradeModal`, and D&D 3.5e Diplomacy (`applyDnD35eDiplomacyAttitudeShift`) all route through this SPOC.
3. **Normalized Deceased Actor Archive, Afterlife Routing, Streaming Sync & Exact-ID Resurrection (`src/systems/deceased_archive.system.ts`, `src/systems/death.system.ts`, `src/systems/corpse.system.ts`)**:
   - `death.system.ts` consults `RulesetContract.resolveActorDeathDisposition` (routing D&D 3.5e mortals to deity/Great Wheel Outer Planes, summons to `banished_native_plane`, and tagged souls to `soul_destroyed` / `phylactery_reforming`), links physical corpses via `CorpseComponent.sourceEntityId`, stamps lightweight `DirectedSocialEdge.targetMemorial` records across active areas, dormant areas, persistent entities, evicted streaming chunks, and archived souls, and archives one stripped ECS snapshot (excluding transient `StatusEffects`) per notable/bonded/unique/religious dead actor in `GameState.deceasedActors`.
   - `save.ts` preserves bonded/significant memorials & archived souls, prunes stale `discoveredInsights` targeting pruned entities, and advances `computeSafeNextEntityId` past all archived/memorial IDs to prevent ID recycling. `restoreDeceasedActorToWorld` revives archived actors on their exact original `EntityId`, removes active or dormant-area corpses when requested, invokes `RulesetContract.onActorResurrected?` (clearing lethal/transient D&D 3.5e conditions & `nonlethalDamage`), and clears `targetMemorial` across all surviving graphs including evicted chunks.
4. **Cartridge-Gated Diegetic Tooltip & Developer Debug Inspector (`src/rendering/inspect_tooltip.ts`, `src/rendering/ui/modals/DebugOverlay.tsx`)**:
   - `buildInspectTooltip` gates `Disposition` (`canSeeDisposition`), `Impression`, label-only `Key Motives`, and public third-party `Kin / Ties` (including `(Deceased)` memorials, never exposing `'secret'` bonds or raw numbers) via `RulesetContract.evaluateSocialInsightAccess` (D&D 3.5e passive Take-10 `sense_motive` DC 15/20 + `knowledge_local`/`nobility`/`history` DC 15 + persisted `discoveredInsights`).
   - `DebugOverlay.tsx` bypasses insight gating to display raw Opinion totals, itemized breakdowns, `[SECRET]` bonds, deceased memorials, and the global Deceased / Afterlife Soul Archive summary.

---

### 9.48 Declarative `SocialAction` Registry, Composable Procedural Dialogue Engine (`§T`), Multi-Dimensional Exclusivity & Bond Synergies (Phase 54, Milestone 205)

1. **Unified `executeSocialAction` SPOC, URR Conversation Patience & AwSW Momentum (`src/systems/social/social_action_executor.ts`, `src/systems/social.system.ts`, `src/systems/trigger/social_consequences.ts`, `src/types/campaign/social.ts`)**:
   - Replaces legacy hardcoded `'intimidate' | 'persuade' | 'feint'` branches in `social.system.ts` with declarative `SocialActionDefinition` execution (`chat, compliment, insult, gift, share_meal, joke, flirt, confess, propose, break_up, console, boast, intimidate, persuade, feint, spend_the_night, soothe_beast`) merged over campaign `social_actions.json` overrides.
   - Enforces URR-style conversation patience (`DirectedSocialEdge.currentPatience`, hourly recovery via `rules.lifeSim.socialPatienceRecoveryPerHour`, and lockout windows), per-action hourly cooldowns (`actionCooldownsUntilHour`), AwSW-style positive encounter momentum (`encounterPositiveMomentum`), min/max axis bounds (`requiredAxesMin`, `requiredAxesMax`), gift item consumption with `PreferencesComponent.tagAffinities` matching (`loved` / `liked` / `disliked`), and `RulesetContract.resolveSocialSkillCheck` delegation.
2. **Two-Stage Composable Procedural Dialogue Engine (`src/systems/dialogue.system.ts`, `src/actions/dialogue.actions.ts`, `src/systems/social/procedural_dialogue.ts`, `src/systems/language.system.ts`, `src/rendering/ui/modals/DialogueModal.tsx`, `src/core/input/modal_input.ts`)**:
   - **Stage 1 Topology Synthesizer**: Replaces static `"They have nothing to say."` with a dynamic `__procedural_hub__` for any living, conscious (`!shouldSkipTurn`), non-hostile actor—exposing `[Trade]`, `[Ask About...]`, `[Ask for Rumors]`, `[Companion Orders...]` (for controlled companions), `[Make Small Talk]`, `[Offer a Gift...]`, and `[Social & Personal...]`—injects `[Social & Personal...]` into authored static quest dialogue trees unless `suppressProceduralHub: true`, clears stale `textOverride` before consequence routing in `processSelectDialogueOptionIntent`, and synthesizes a non-verbal Beast Interaction Hub (`Soothe Beast`, `Offer Food / Gift`, `Intimidate`, `Leave`) for creatures speaking `animal_speech` / `plant_speech` that unlocks full makeup-driven dialogue under *Speak with Animals / Plants*. Both `DialogueModal.tsx` and `modal_input.ts` filter options by `evaluateCondition(opt.condition)`.
   - **Stage 2 Ruskin Fuzzy Pattern Matching & Slot-Grammar Composer**: Projects 11 actor/context building blocks (species/race/subtypes/creatureType, occupation/jobTypeId/class/faction, INT/WIS/CHA, alignment/deity/sameDeity/values/vows, 50-facet personality & vocal register, live `NeedMeterState` satisfaction & mood score/tier, preferences/ideals, 4-quadrant pairwise `SocialGraph` opinion/axes/bonds/grudge/patience, nemesis rank/scars, environment/schedule activity/weather/privacy/action context, and language comprehension) into a flat `DialogueContextFactBag`, scores `DialogueSnippetRule`s (`allOf.length * 100` + weighted `scoreBoostIf` predicates) with recursive `{{slot:category}}` / `{{fact:key}}` expansion, selectively ciphers only quoted speech (`"..."`) via `obfuscateQuotedSpeechOnly` inside `composeProceduralDialogueLine` (keeping third-person English body-language cues and non-verbal beast narration unscrambled without double-ciphering in `DialogueModal.tsx`), and consolidates `getEntityBarks` and `DEFAULT_DEFLECTION_LINES` behind `composeProceduralDialogueLine`.
3. **Cartridge Eligibility, Multi-Dimensional Exclusivity, 3D LoS Spatial Privacy & Bond Tactical Synergies (`src/systems/social/exclusivity.ts`, `src/systems/social/privacy.ts`, `src/systems/social/bond_synergies.ts`, `src/rulesets/dnd35e/skills/attitude_projection.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`, `src/rulesets/classic/classic_stats.ts`)**:
   - `evaluateActorInterpersonalEligibility` and `RulesetContract.evaluateInterpersonalEligibility` gate `'general' | 'romance' | 'intimacy' | 'reproduction' | 'taming'` by living/conscious status, creature type (mindless construct/undead/ooze/plant immunity, `INT >= 3` sentient consent, Wild Empathy / *Speak with Animals* beast handling), and `PreferencesComponent` attraction/taboo tags.
   - `evaluateActorBondExclusivityBreaches` and `RulesetContract.evaluateBondExclusivityBreach` evaluate declarative `ExclusivityClause[]` on `BondTypeDefinition` (`bond_types.json`) split by **`dimension`** (`'emotional' | 'physical'`) and **`allowedScope`** (`'none' | 'strict_dyad' | 'within_household' | 'within_clan_or_faction' | 'within_culture' | 'rank_asymmetric'`, supporting `maxPartners > 1` without false self/co-partner breaches and never assuming monogamy when `exclusivityClauses` is empty), applying betrayal opinion modifiers, resentment shifts, and thoughts only when the third-party partner has 3D Line-of-Sight (`has3DLineOfSight`) or discovers the breach.
   - `isPrivateLocation` combines 3D Line-of-Sight witness scanning (`has3DLineOfSight`) across conscious non-participant actors with enclosing room/home anchor bounds (`rules.lifeSim.privacyMode`), and `collectActiveBondTacticalSynergies` projects active social bonds into Layer B `StatModifier`s with hierarchical `sourcePath: "bond:<bondKind>/<targetId>/<synergyId>"` (`Rule #19`) in both D&D 3.5e `evaluateEntityDAG` and Classic `computeClassicEffectiveStats`.

---

### 9.49 Unified `WitnessedDeed` Evaluator SPOC, Diegetic Morality, CK3/URR Secrets & Hooks, Decoupled Relational Pricing & Save Schema v3 (Phase 54, Milestone 206)

1. **Unified `evaluateWitnessedDeed` SPOC & Internal Ethos/Vow Watches (`src/systems/reputation.system.ts`, `src/systems/religion.system.ts`, `src/systems/invariant_track.system.ts`, `src/rulesets/dnd35e/skills/attitude_projection.ts`, `src/systems/gossip.system.ts`)**:
   - Generalizes `findCrimeWitnesses` into `findDeedWitnesses` + `evaluateWitnessedDeed(state, deed)` (with `applyReputationCrime` delegating cleanly to it) so a single 3D LoS + `IdentityMaskComponent` sweep evaluates: (1) internal divinity (`evaluateDeedAgainstActorReligion` combining campaign `rules.religion` deity tenets with `RulesetContract.evaluateDeedAgainstReligion?`) and sworn vow/oath watches (`evaluateDeedAgainstInvariantTracks` combining `watchedDeedTags` with `RulesetContract.evaluateDeedAgainstInvariants?`) even when unwitnessed or disguised, (2) cross-faction kin (`×2.0`) and positive-bond (`×1.5`) harm vengeance grudges/thoughts, personal `PreferencesComponent.tabooTags`, `MemoryComponent.values` clashes, faction-allied crime grudges, and virtuous-deed respect, (3) `factionStandings` & allied ripples, (4) normalized `SecretRecord` creation & `DEED_GOSSIP_RUMOR_RULE_ID` pending gossip seeding, and (5) `GameEventType.DeedWitnessed`.
   - Implements alignment-axis D&D 3.5e religion & invariant evaluators (`evaluateDnD35eDeedAgainstReligion`, `evaluateDnD35eDeedAgainstInvariants`) with zero hardcoded deity/class/feat IDs (`Rule #21`).
2. **Leaf `secrets_hooks.system.ts` SPOC, URR Gossip Gate & Strict Save Schema v3 (`src/systems/social/secrets_hooks.system.ts`, `src/actions/dialogue.actions.ts`, `src/systems/investigation.system.ts`, `src/systems/social/social_action_executor.ts`, `src/core/save.ts`)**:
   - Stores normalized `GameState.socialSecrets` (`SecretRecord`) and `GameState.socialHooks` (`HookRecord`) with configurable `rules.social.weakHookDurationDays` (default `4` days, single-use) and `rules.social.strongHookCooldownDays` (default `2` days, reusable until the underlying secret is exposed), bumping `CURRENT_SAVE_SCHEMA_VERSION = 3` and `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 3` with safe `computeSafeNextEntityId` scanning and orphan/expired pruning in `save.ts`.
   - Gates secret-linked gossip rumors behind URR `getWillingnessToShare >= SECRET_GOSSIP_MIN_WILLINGNESS_TO_SHARE` (or active hook leverage), links `investigation.system.ts` `ClueDiscovered` suspects to `'scheme'` secrets, routes exclusivity breaches through `evaluateWitnessedDeed` so third-party witnesses seed secrets/gossip, and adds declarative `confront_secret`, `expose_secret`, `call_in_hook` (merchant `sessionMarkupModifier` discount, annoyance reset, secret rumor extraction, and `AgreementComponent` scheme-minion confession) plus inline `useHookId` social check bonuses (`+5` weak / `+10` strong DC reduction).
3. **Decoupled Relational Pricing, Diegetic Dialogue & Developer Debug Overlay (`src/systems/social/opinion_calculator.ts`, `src/rulesets/classic/classic_ruleset.ts`, `src/systems/social/procedural_dialogue.ts`, `src/systems/dialogue.system.ts`, `src/rendering/ui/modals/DebugOverlay.tsx`)**:
   - Keeps `src/utils/trade.ts` completely decoupled from `secrets_hooks.system.ts` and `religion.system.ts`: passive blackmail/favor hook pressure flows through `SocialGraphComponent` axes (`fear`/`resentment`/`debt`), active hook spend flows through `call_in_hook` (`sessionMarkupModifier`), and shared-deity piety (`classifyDeityFavorTier`) flows once through `computeDirectedOpinion` → `resolveEffectiveActorAttitude` → D&D 3.5e & Classic `evaluateTradePriceModifier`.
   - Projects standing tiers, deity favor tiers, penance debt, clergy/guard roles, secrets, and hooks strictly diegetically into `buildDialogueContextFactBag`, Ruskin greetings/replies, and `[Seek Counsel on Atonement]` with zero raw leaks in `inspect_tooltip.ts`, while exposing full Player Standing/Piety/Vows, Secrets Registry, Hooks Registry, and new event formatters strictly inside `DebugOverlay.tsx`.

---

### 9.50 Unified `DeedReactionRule` Engine, Orthogonal Fame/Infamy, Jurisdictional `crime.system.ts` & Save Schema v4 (Phase 56, Milestone 208)

1. **Pure `DeedReactionRule` & Target Tag SPOC (`src/systems/social/deed_reaction.ts`, `src/systems/reputation.system.ts`)**:
   - Introduces `projectDeedTargetTags` (`faction:<id>`, `deity:<id>`, Console `TagsComponent`, and `RulesetContract.projectActorSemanticTags?`) and `evaluateDeedReactionRules` (`deedTagsAny/All`, `effectTagsAny`, `targetTagsAny/All/None`), evaluated inside `evaluateWitnessedDeed` across individualized witness rules, `LawProfileDefinition.deedReactionRules`, and M209 deity edicts.
   - Routes hostile kills through `processReputationOnKill` -> `evaluateWitnessedDeed` (`act:kill`, `act:kill_hostile`, `skipStandingPenalty: true`) so heroic renown and faction/deity rivalries fire on combat kills without triggering neutral crime penalties.
   - Stores orthogonal non-canceling `fame` (`obscure..legendary`) and `infamy` (`clean..notorious`) totals and per-faction breakdowns on `MemoryComponent`, wired into campaign-configurable `rules.reputation.renownSkillModifiers` (`DEFAULT_RENOWN_SKILL_MODIFIERS` fallback) for D&D 3.5e Layer B `StatModifier`s (with `renownSignature` DAG cache invalidation) and Classic skill/trade channels.
2. **Jurisdictional `crime.system.ts` SPOC, Alias Isolation & Guard Warrant Settlement (`law_profiles.json`, `src/systems/crime.system.ts`, `src/systems/disguise.system.ts`, `src/systems/dialogue.system.ts`, `src/systems/trigger/social_consequences.ts`, `src/core/save.ts`)**:
   - Adds `LawProfileDefinition` (`law_profiles.json`, validated in `campaign_validator.ts` and `run-validator.ts`) and persistent `GameState.bounties` (`BountyRecord`), isolating disguised crimes to `IdentityMaskComponent.aliasId` and linking alias bounties onto `trueEntityId` (`linkAliasBountiesToTrueActor`) when disguises blow or `expose_secret` fires on a `SecretRecord.linkedAliasId`.
   - Implements `[Address Active Warrant...]` (`__hub_guard_warrant__`) and `resolve_bounty` calling `resolveGuardBountySettlement`: `pay_fine` (confiscates `'stolen'` items via `processUnequipItemIntent`), contextual `bribe` (`0.65` default multiplier; failed bribes shift opinion & `Resentment` rather than hardcoding instant hostility), and `serve_jail` (`advanceWorldTimeBulk` + interruption guard + confiscation), always preserving `infamy` and witness grudges; bumps `CURRENT_SAVE_SCHEMA_VERSION = 4` (`MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 4`).

---

### 9.51 Shared-Primitive `DeityDefinition` Registry, *Elona/Elin* Worship Loop & D&D 3.5e Patron Enforcement (Phase 56, Milestone 209)

1. **Shared-Primitive `DeityDefinition` Registry & Indirect System Hooks (`deities.json`, `src/systems/social/tag_affinity.ts`, `src/systems/religion.system.ts`, `src/systems/social/opinion_calculator.ts`)**:
   - Defines Cartridge-extensible `DeityDefinition` (`patronKind: 'deity' | 'pantheon' | 'philosophy' | 'spirit' | 'patron'`, optional `avatarTemplateId`) resolved via `resolveDeityDefinition(state, deityId)` (campaign `deities.json` overriding `RulesetContract.getBaseDeityDefinitions?`).
   - Reuses **`tagAffinities: Record<string, number>` + `tabooTags: string[]`** (`evaluateItemTagAffinity`, `evaluateDeityRelationPolarity`), **`DeedReactionRule[]`** (`evaluateDeedReactionRules`), **`Tier1StatModifierSpec[]`** (`collectActiveDeityFavorBoons` with `sourcePath: "religion:<deityId>/tier:<tier>"`), **`ConsequenceAction[]`** (`prayerInterventions`, `apostasyWrath`), and Ruskin **`DialogueSnippetRule[]`** (`whisperSnippets`).
   - Merges Cartridge `projectActorSemanticTags` into `collectActorSocialTags` and projects clergy/devout observer patron `tagAffinities`/`tabooTags` onto target social tags at read-time inside `computeDirectedOpinion`.
2. **Altar Offerings, Rival Shrine Conversion, Prayer Intervention & Apostasy (`src/systems/religion.system.ts`, `src/systems/apply.system.ts`, `src/systems/targeting.system.ts`)**:
   - Adds the `'offer'` verb (`offerAtAltarOrShrine` via direct `toolEntityId` or `SubTargetPickerModal` fallback), rival altar conversion (`convertRivalAltarOrShrine` mutating `deity:<id>` tag, routing `act:desecration` through `evaluateWitnessedDeed`, and applying rival wrath), cooldown-gated prayer aid vs. rebuke (`lastInterventionTurn`), and apostasy switching (`adoptOrSwitchPatronDeity`).
3. **D&D 3.5e 19-Deity Pantheon, Cleric/Paladin/Druid Invariant Enforcement & Clergy Atonement (`public/data/rulesets/dnd35e/deities/*.json`, `src/rulesets/dnd35e/combat/invariant_enforcement.ts`, `src/systems/dialogue.system.ts`)**:
   - Authors all 19 core PHB/SRD Greyhawk deities; wires `cleric_patron_grace` (1-step alignment, non-anathema, opposed-descriptor divine spell block), `paladin_code_of_conduct` (`LG`, evil-association & dishonorable-act checks), and `druid_oath` (`isMetal: true` armor/shield with 24h post-removal lock & hourly auto-recovery + nature desecration) onto `InvariantTrackComponent` and `suppressedBundleIds`; adds actionable `[Undergo Rite of Atonement]` (`perform_atonement` consequence calling `performClergyAtonementRite`).

---

### 9.52 Unified Homestead & Settlement Spine, Hearthstone Policies, Farming, Livestock, Civic Economy & Save Schema v5 (Phase 57, Milestone 210)

1. **Unified `SettlementSiteState` + `MacroSiteRecord` Spine & Source-Agnostic Hubs (`policies.json`, `src/systems/labor/settlement_policy.system.ts`, `src/systems/labor/settlement.system.ts`, `src/systems/labor/settlement_hubs.ts`, `src/core/save.ts`)**:
   - Binds player homesteads and NPC settlements onto the same `ColonySimulationState.settlementsByArea` + `MacroWorldState.sites` spine (`foundOrBindAreaSettlement`, `syncSettlementWithMacroSite`) with declarative `policies.json` modifiers (`resolveEffectiveSettlementPolicyProfile`), role rosters (`farmer`, `rancher`, `shopkeeper`, `innkeeper`), treasury balances, and shared `resolveActorBedQualityMultiplier` scaling both resident labor output (`computeFocusWorkRateMultiplier`) and innkeeper lodging revenue.
   - Routes synthetic management hubs (`__hearthstone__`, `__notice_board__`) purely via `DialogueComponent.dialogueId` or the generic `{ type: 'open_dialogue', dialogueId, targetId? }` `ConsequenceAction` without source-entity tag sniffing; bumps `CURRENT_SAVE_SCHEMA_VERSION = 5` and `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 5`.
2. **Territory Fertility Cap, Farming Verbs & Analytical Catch-Up (`crops.json`, `src/systems/labor/farming.system.ts`, `src/systems/physics/chunk_catchup.ts`, `src/systems/apply.system.ts`)**:
   - Implements *Elin*-style scalar `computeAreaFertilitySummary` (`fertilityCap` scaled by rank, Farmer residents, bed quality, and policies; soft-capped growth slowdown when over budget rather than hard-locking planting), `CropPlotState` verbs (`till`, `sow`, `water`, `tend`, `harvest_crop`, `clear_weed`), adjacent seed-strain quality propagation (`CROP_STRAIN_MUTATION_STEP`), seasonal/weather moisture updates, and $O(1)$ `applyCropPlotCatchUp` liquidating multi-cycle background surpluses directly into settlement treasury via `resolveItemBaseValueInBaseUnits`.
3. **Universal Actor Livestock Husbandry & Pastures (`src/systems/labor/pasture.system.ts`, `src/systems/companion_commands.system.ts`)**:
   - Models farm animals as standard ECS Actors (`Rule #18`) with opt-in `HusbandryComponent` (`EntityTemplate.husbandryProfile`), non-combat `ControllerLinkComponent` (`role: 'livestock'`, excluded from tactical combat companion targeting), `PastureZone` carrying capacity and daily forage regeneration, `feed_trough` stockpile consumption, and `feed`/`milk`/`shear`/`collect_egg` verbs + analytical `applyPastureHusbandryCatchUp`.
4. **Delegated Commerce, Frontier-Exempt Property Tax & Repeatable Notice-Board Jobs (`src/systems/labor/settlement_economy.system.ts`, `src/systems/procedural-quest.system.ts`, `src/systems/quest.system.ts`)**:
   - Executes shipping chest liquidation (`role: 'shipping'`), delegated Shopkeeper/Innkeeper revenue scaled by ruleset-agnostic `IRuleset.getActorSkillModifier` (`diplomacy`/`appraise`/`perform`) and guest bed quality, and frontier-exempt jurisdictional property taxes (delinquency triggers faction standing loss and M208 `recordCrimeBounty`).
   - Expands procedural quests with repeatable civic jobs (`delivery`, `farmhand`, `harvest`, `tavern_shift`, `escort`, `street_performance`) and `currency`/`fame` quest rewards, surfaced on the `__notice_board__` hub.

---

### 9.53 Declarative Settlement Categories (DMG Table 5–2), Cultural Demographic Profiles & Ring-2 Cohort Ledger (Phase 59, Milestone 214)

1. **Three-Tier Settlement & Demographic Schemas (`src/types/campaign/settlement_demographics.ts`, `src/rulesets/dnd35e/`, `public/data/rulesets/dnd35e/{settlement_categories,demographic_profiles}.json`)**:
   - Defines ruleset-agnostic `SettlementCategoryDefinition` (`minAdultPopulation`, `maxAdultPopulation`, `nonAdultMultiplier`, `gpLimitInBaseUnits`, `readyCashFormulaDivisor`, `garrisonRatio`, `militiaRatio`, `communityModifier`, `highestLevelRollCount`, generic `bonusRollRules`), `DemographicProfileDefinition` (`speciesWeights`, `stageWeights`, `occupationWeights`, `highestLevelNpcTable`, `defaultExclusivityClauses` reusing `ExclusivityClauseSchema`, `culturalTabooTags`), and `WildEcologyRule` (`biomes`, `trophicRole`, `preySpeciesIds`, `baseCarryingCapacity`, `naturalGrowthRate`, `predationRate`, `minRecoveryFloor`).
   - D&D 3.5e Cartridge exposes `resolveSettlementCategory` / `resolveAllSettlementCategories` / `resolveDemographicProfile` / `resolveAllDemographicProfiles` over DMG Table 5–2 (`thorp`..`metropolis` in `cp` base units `4,000`–`10,000,000`, `readyCashFormulaDivisor: 20`) and 6 cultural profiles (`human_frontier`, `dwarven_hold`, `elven_enclave`, `halfling_shire`, `gnomish_warren`, `orcish_war_camp`), overlaid by campaign JSON registries (`default` in gold units, `dnd35e-crypt` bound to `village` / `human_frontier`) and validated across `campaign_validator.ts`, `reference_index.ts`, and `run-validator.ts`.
2. **Trade & Shop Economy Wiring (`src/systems/macro/settlement_registry.ts`, `src/utils/trade.ts`, `src/systems/shop.system.ts`, `src/systems/map/site_materializer.ts`, `src/core/ecs/ecs_spawner.ts`, `TradeModal.tsx`)**:
   - `resolveShopEconomyProfile` and `resolveMacroSiteForArea` serve as the canonical SPOC binding settled areas/sites (`area.macroSiteId` / `areaSiteBindings` / `area.settlementCategoryId`) while leaving unbound dungeon merchants unconstrained.
   - Enforces settlement `gpLimitInBaseUnits` across `restockShop`, arriving caravans (`site_materializer.ts`), and `executeSellItem`; initializes and tracks independent per-shop `readyCashRemainingBaseUnits` / `readyCashCapBaseUnits` (`floor((gpLimit * adultPop) / divisor)` with `caravan_arrived` + `restockShop` liquidity replenishment); applies a bounded linear scarcity multiplier clamped to `[0.80, 1.25]` (`computeSettlementScarcityMultiplier`) driven by live `MacroSiteRecord.prosperity` and `foodStock`; and projects GP limits, per-shop ready cash, and scarcity notes directly inside `<TradeModal />`.
3. **Compact Ring-2 `UrbanPopulationCohort` & `WildPopulationBucket` Kernel (`src/utils/dice.ts`, `src/systems/macro/macro_demographics.ts`, `src/systems/macro/macro_world.system.ts`, `src/systems/macro/legends_simulator.ts`, `LegendsModal.tsx`)**:
   - Extracts worker-safe `rollDeterministicDice` (`src/utils/dice.ts`) and packs compact M212 `MacroStageTableSummary` tables plus settlement/profile definitions into `MacroSimCampaignContext` via `buildMacroSimContextWithRuleset` so Ring-2 Web Workers stay decoupled from `src/rulesets/`.
   - Seeds integer-exact `UrbanPopulationCohort[]` (`sum(count) === site.population`), rolls DMG Table 5–3 `highestLevelLocals` (`rollHighestLevelLocals`), advances probabilistic stage aging, food/season-modulated births, proportional raid casualties (`applyRaidCasualtiesToSite`), and clamped `[0, carryingCapacity]` regional `WildPopulationBucket` predator-prey dynamics inside `advanceMacroWorldTicks`, and projects cohorts, notable locals, and settlement tiers inside `<LegendsModal />`.

---

### 9.54 Deterministic Cohort Promote/Demote Bridge & Classic Life-Sim Showcase (Phase 59, Milestone 215)

1. **Canonical Tier 1 Population Bridge (`src/systems/macro/population_bridge.ts`, `ComponentType.CohortOrigin`, `MacroSiteRecord.demotedDeltas`)**:
   - Bridges Ring-2 `UrbanPopulationCohort` statistical buckets and Ring-1 active ECS actors without unbounded entity bloat: `promoteCohortMemberToEntity` deterministically synthesizes `Identity`, 3-layer `Preferences`, `Memory` facets/values, Turn-0-anchored `LifeCycle` (`birthTurn = Math.round(-initialAgeDays * turnsPerDay)`), `Schedule`, and `LaborProfile` from `hashCohortSeed(cohortId, memberIndex)` while saving/restoring global `ROT.RNG` state around `spawnEntity`.
   - Resolves cohort actor templates declaratively via `DemographicProfileDefinition.cohortTemplateByOccupation` / `fallbackTemplateId` (zero hardcoded content IDs) and overlays stored `DemotedIndividualDelta` records (custom name/title, scars, and up to 4 notable social edges).
   - `evaluateDemotionEligibility` enforces the 6-gate Significance Gate (`Player`, `Persistent`, `ControlledCompanion`, `Nemesis`, `PlayerHousehold`, `QuestParticipant`, `PlayerBonded`) so player-linked or narrative-critical NPCs keep permanent `EntityId`s across chunk eviction and area departure; eligible low-significance residents demote via `demoteEntityToCohort`, capping `site.demotedDeltas` at `MAX_DEMOTED_DELTAS_PER_SITE` (`32`) ranked by `(significanceScore, lastDemotedTurn)` and cleaning up worker reservations, colony roles, and unpositioned owned items cleanly.
2. **Lifecycle Hook Parity (`site_materializer.ts`, `chunk_streaming.ts`, `map.system.ts`, `death.system.ts`, `save.ts`)**:
   - `materializeMacroSitesForChunk` and `materializeMacroSitesForArea` invoke `materializeSiteCohortResidents` idempotently on waking intact sites (prioritizing stored `demotedDeltas` before fresh adult cohort residents).
   - `chunk_streaming.ts` (pre-eviction) and `map.system.ts` (`processChangeAreaIntent` pre-pack) invoke `demoteEligibleCohortEntities`; `death.system.ts` invokes `recordCohortMemberDeath` to permanently remove `memberIndex` without recycling `cohort.count` and purge stale deltas; `save.ts` prunes invalid target references via `pruneDemotedDeltasOnSave` and guards ID allocation via `collectDemotedDeltaEntityIds`.
3. **Campaign Capability Flags & Classic Showcase (`CampaignManifestFeaturesSchema`, `CampaignSelectModal.tsx`, `public/data/campaigns/shroudgarde/`)**:
   - Adds optional `manifest.features` (`lifeSim`, `schedules`, `ecology`) projected declaratively via `CAMPAIGN_FEATURE_ORDER` / `CAMPAIGN_FEATURE_LABELS` in `<CampaignSelectModal />`.
   - Enables the full Classic life-sim showcase in `shroudgarde` (settlement categories, `shroudgarde_borderfolk` profile with non-persistent `border_farmer` / `border_watch` cohort templates, `worldClock` at 60 s/turn, `macroWorld` + `wildEcologyRules`, `lifeSim` rules, crops, civic policies, social bond types & actions, hearthstone, notice board, and pasture livestock) plus cohort template mappings in `default`.

---

### 9.55 Declarative Zod Editor Metadata, Reference Parity & Layered Mod Merging (Phase 60, Milestone 216)

1. **Direct Schema Metadata & Cycle-Safe AST Trie Indexer (`src/types/editor_metadata.types.ts`, `src/editor/schema_metadata_index.ts`, `docs/EDITOR_UX_RESEARCH.md`)**:
   - Attaches declarative `EditorFieldMeta` (`referenceLookup`, `inlineCreateTarget`, `widgetHint`, `workbenchGroup`) directly onto Zod schema `_def.editorMeta` via immutable clone helpers (`withEditorMeta`, `zRef`, `zRefArray`, `zTagArray`, `zColor`) that survive `.optional()`, `.nullable()`, `.default()`, `.describe()`, and `.refine()` wrapper chains without mutating underlying schemas.
   - `buildSchemaFieldMetaIndex(CampaignDataSchema)` builds a cycle-safe, `WeakMap`-cached AST trie resolving concrete JSON pointer paths across `ZodObject`, `ZodRecord`, `ZodArray`, `ZodTuple`, `ZodUnion`, and `ZodDiscriminatedUnion` (using `rootDocument` discriminator disambiguation for polymorphic fields like `ConditionPredicateSchema.target` while flagging unresolved branch conflicts via `ambiguousReferenceLookup`).
2. **100% Reference Parity & Form Renderer Wiring (`src/editor/reference_index.ts`, `src/rendering/ui/editor/editor_store_helpers.ts`, `src/rendering/ui/ui_utils.ts`, `src/rendering/ui/editor/forms/`)**:
   - Unifies `ReferenceTargetKind = EditorReferenceKind` with exhaustive `assertNever(kind)` resolution across all 54 campaign/ruleset target kinds (`CATEGORY_TO_EDITOR_REFERENCE` / `EDITOR_REFERENCE_TO_CATEGORY`), fixing legacy `currency` (`denominations`) and `lawProfile` (`name`) option labels and wiring `editorMeta` through `<ZodFormRenderer />`, `<ZodFormContainers />`, `<ZodFormPrimitives />`, and scalar `<ZodRecordEditor />` (`cohortTemplateByOccupation.*`, `staticMap.legend.*`, `staticMap.entityLegend.*`) with `data-widget-hint`, `data-inline-create-target`, and `data-workbench-group` DOM hooks for M217 drawers and workbenches.
3. **Sparse Layered Mod Manifests (`src/utils/campaign_mod_merge.ts`, `src/core/loader.ts`, `src/editor/workspace_file_service.ts`, `src/editor/{campaign_validator,campaign_link_auditor}.ts`)**:
   - Adds `manifest.baseCampaignId` inheritance (bounded to `MAX_MOD_LAYER_DEPTH = 3` with cycle detection) and `manifest.deletedRecords` tombstones via `applyCampaignModLayer` and `extractCampaignModDelta`, supporting sparse disk mod directories, sparse IndexedDB packages, minimal mod patch ZIP export (`writeCampaignModPatchToZip`), layered ZIP import (`readCampaignFromZip`), and validator/link-auditor checks across `manifest`, `deities`, and `lawProfiles`.

---

### 9.56 Tier-1 Console Closure — Unified Geometry, Material, Invalidation & Cost-Aware Pathfinding SPOCs (Phase 61, Milestone 219)

1. **Five Canonical Tier-1 Console SPOC Modules**:
   - **Non-Rectangular Footprints & Multi-Tile Crossings (`src/utils/footprint_geometry.ts`)**: Single projection authority (`getPositionFootprintCells`, `getCrossingCoveredCells`, `rotateFootprintCells`) shared across `ecs_spatial.ts`, `movement_footprint.ts`, `movement_displacement.ts`, `crossing.system.ts` (`validateCrossingChain`), `pathfinding_hpa.ts`, and `friendly_fire.ts`, retaining a zero-allocation `1×1×1` fast path.
   - **Unified Material Registry (`src/utils/material_registry.ts`)**: Precedence-merged `resolveMaterialDefinition` and `isMaterialMetallic` unifying metal-affinity checks (`religion.system.ts`), durability wear/repair tools (`durability.system.ts`), graded material-aware structural spans (`structural_support.ts`), and bidirectional `MaterialPaletteRegistry` parity (`material_palette.ts`).
   - **Atomic Map Mutation & Derived Cache Invalidation (`src/map/map_invalidation.ts`, `src/core/cache_invalidation.ts`)**: `mutateMapTile` / `mutateMapTilesBatch` atomically update tile IDs, bump `GameMap.mapMutationEpoch`, set `fovNeedsUpdate: true`, and notify registered listeners (`RegionGraph`, `FlowField`, `areaExposureIndexCache`) without circular imports; `invalidateDerivedWorldCaches` flushes derived caches after bulk time skips and area transitions.
   - **Cumulative Terrain Cost & Mode-Aware 3D Pathfinding (`src/systems/movement_cost.ts`, `src/map/region_graph.ts`, `src/ai/flow_field.ts`, `src/ai/pathfinding_hpa.ts`)**: `evaluateTileMovementCost` and `accumulateRouteTerrainCost` drive cost-weighted `RegionGraph` edges, movement-mode-keyed Dial's-bucket `FlowField`s, and full `planPath3D` paths with footprint-safe string-pulling smoothing and `RangeError`-guarded `packWorldCoord*` bounds (`src/utils/grid.ts`).
2. **Deterministic Spatial Indexing, Console Lifecycle & Open Registries (`src/core/ecs/ecs_spatial.ts`, `src/systems/{lifecycle,status-effect,sound}.system.ts`, `src/types/campaign/vocabularies.ts`)**:
   - `ecs_spatial.ts` tracks pure per-index deterministic epochs via `WeakMap` (`cloneSpatialIndex`, `getSpatialIndexEpoch`) and lazy `8×8` coarse buckets (`queryEntitiesInRadius`) while `friendly_fire.ts` isolates `areaExposureIndexCache` per `spatialIndex` identity.
   - Console `runActorTurnEnd` owns delayed-damage buffer draining (with `InteractionChain` provenance), status expiry FIFO history (`20`), Console secondary-stage save/dice resolution, strict `CONSOLE_STATUS_KEY` suspension + `unsuspendable` immunity, 3D multi-Z acoustics, per-zone `gravityMultiplier`, infinite procedural macro terrain sampling, `PersistenceService` `visibilitychange`/`pagehide` flushing, and 12 additional open `CampaignData` registries wired through loader, ZIP I/O, and `EditorReferenceKind`.

---

### 9.57 Cartridge Combat, Action-Economy, Unified Maneuver Picker & Companion/Mount Spine (Phase 61, Milestone 220)

1. **Unified Action Taxonomy, Ranged Attack Pipeline, Charge Geometry & Declarative Strike Riders (`action_economy.ts`, `attack_roll.ts`, `charge_resolver.ts`, `combat_exchange_pipeline.ts`, `action_economy_reactions.ts`)**:
   - `executeDnD35TacticalAction` and `resolveDnD35TacticalActionCost` unify 12 tactical actions (`ready_action`, `delay_turn`, `aid_another_attack`, `aid_another_ac`, `draw_weapon`, `sheathe_weapon`, `drop_item`, `mount_steed`, `dismount_steed`, `concentrate_spell`, `activate_magic_item`, `feint_in_combat`, `demoralize_opponent`, `total_defense`, `fight_defensively`) onto `DnD35ActionBudget` and `DnD35ReadiedActionState`.
   - `resolveRangedWeaponAttack` computes range increments (`-2` per increment up to 5 thrown / 10 projectile), firing-into-melee (`-4` unless *Precise Shot*), soft cover (`+4` AC unless *Improved Precise Shot* or `ignoresCoverUpTo`), *Point Blank Shot* within 30 ft, *Rapid Shot* / *Manyshot* full-round volleys, projectile ammo consumption, and 50% post-combat thrown/ammunition recovery (`recoverExpendedAmmunition`).
   - `charge_resolver.ts` supports custom `ChargeBonusProfile` overrides, single-turn 90° pivot charge paths (`validateChargePathWithTurns` gated by `charge_max_turns` `StatModifier`), and `executeSpringAttackSequence` move-attack-move without provoking from the designated target; `combat_exchange_pipeline.ts` evaluates 7 declarative weapon strike riders (`critGatedOnHit`, `delayedSecondarySave`, `encounterStateOnHit`, `alignedDamageRider`, `extraAttacks`, `sustainedDamageRider`, `drPenetration`).
2. **Movement-Mode DAG Speeds, Unified Maneuver-Granting Feat Picker & *Tome of Battle* Multiclass Initiator Level (`dag_resolver.ts`, `prerequisites.ts`, `initiator.ts`, `DnD35eSharedManeuversStep.tsx`)**:
   - `evaluateDnD35ActorStatDAG` computes `derivedMovementSpeedsFt` across `land`, `fly`, `swim`, `climb`, and `burrow` (applying `fly_speed`, `swim_speed`, `climb_speed`, and `burrow_speed` `StatModifier`s while preserving `input.baseSpeed` for `dagResult.speed`), and `evaluatePrerequisiteAST` evaluates `min_movement_speed` against effective post-modifier movement speeds.
   - Feats declaring `grantsManeuverSelection` (*Martial Study*, *Martial Stance*) automatically surface the shared `DnD35eSharedManeuversStep` tab in Character Creation and Level-Up (`DnD35eCharBuilderModal.tsx`, `DnD35eLevelUpModal.tsx`) instead of a flat `<Select>` dropdown in `DnD35eSharedFeatsStep.tsx`, enforcing *Tome of Battle* p. 39 per-class Initiator Level (`computeClassInitiatorLevel`: `classLevel + floor((totalHD - classLevel) / 2)`) and per-class recovery deck binding (`knownManeuversByClass`, `readiedManeuversByClass`, `featManeuverClassBindings`).
3. **Tier-3 Command/Leadership/Familiar JSON Unification, Companion Lifecycle & Cross-Actor Mount Projection (`public/data/rulesets/dnd35e/{command_authority,leadership,familiars}.json`, `command_authority.ts`, `companions.ts`, `leadership_resolver.ts`, `handle_animal_resolver.ts`, `ride_mount_resolver.ts`, `dnd35e_dag_adapter.ts`)**:
   - Evicts duplicate TypeScript tables into canonical Tier-3 JSON registries (`command_authority.json`, `leadership.json`, `familiars.json`) and replaces `if (taskId === ...)` branches in `ride_mount_resolver.ts` with declarative `MountRideTaskDefinition` properties.
   - Implements companion Share Spells (`resolveShareSpellCastOnCompanions`), psicrystal PP reserve transfer (`transferMasterPpToPsicrystal`), Exalted Companion effective level adjustment, familiar/psicrystal/special-mount/feat-summon acquisition, declarative `cohortGrantProfile` cohort recruitment (*Leadership*, *Dragon Cohort*, class-feature *Thralls*), Handle Animal/Wild Empathy parity, Ride mounted combat lifecycle (`Mounted Combat` reactive negation, mounted cover AC + Reflex modifiers, `self:mounted` condition tag), and cross-actor rider-to-mount `StatModifier` projection (`projectToLinkedRole: 'mount'`) in `evaluateDnD35eEntityDAG`.

---

### 9.58 Magic Integrity, Spatial Spell Fields, Planar Transit, 7-Layer Corpse Decay & Dead-Soul Resurrection Bridge (Phase 61, Milestone 221 Wave 221A)

1. **Spell Components, XP Level Floor & Concentration Lifecycle (`spell_cast_components.ts`, `xp_expenditure.ts`, `concentration_lifecycle.ts`, `spell_cast_resolver.ts`, `dnd35e_lifecycle_adapter.ts`, `dnd35e_damage_processor.ts`)**:
   - `validateAndConsumeSpellComponents` enforces costly material components, non-consumed foci, divine foci, and cheap component pouches (honoring `DND35E_RULE_KEY.IgnoreMaterialCostGpThreshold` / *Eschew Materials* and SLA exemptions) before slot deduction.
   - `evaluateAndSpendDnD35eXp` enforces the SRD current-level XP floor across both spellcasting and item crafting (`item_crafting.ts`) so XP costs can never trigger a level drop.
   - `beginSpellConcentration`, `onActorDamagedConcentrationCheck`, `tickActorConcentrationOnTurnStart`, and `voluntarilyReleaseConcentration` manage active concentration spells, standard-action maintenance, damage/condition interruption checks, and atomic teardown of maintained `FieldComponent`s, statuses, `sourcePath` modifiers, and controlled summons.
2. **Declarative Metamagic, Voluntary SR, Spatial Cover Fields, Templated Summons & Planar Transit (`spell_cast_helpers.ts`, `resistance_resolver.ts`, `cover_senses.ts`, `companion_spawning.ts`, `planar_transit_resolver.ts`, `pool_ability_resolver.ts`)**:
   - Extends `DnD35MetamagicDescriptorSchema` for *Rapid Spell*, *Repeat Spell* (`pendingSpellEchoes`), *Sacred/Purify/Searing/Sanctum/Sculpt/Smiting Spell* (`imbuedTouchSpell` discharged via `strike_on_hit_effects.ts`), and `dnd35e:designate_sanctum` / `dnd35e:clear_sanctum` ruleset actions.
   - Adds voluntary SR suppression (`dnd35e:lower_spell_resistance`), item-CL override (`scroll`/`wand`/`staff`), `FieldComponent.coverGeometry` evaluation (`Blade Barrier` / `Wall of Force` cover in `evaluateSpatialCoverInState`), templated `summonPool` spawning with per-pool HD control budgets and `dnd35e:command_summon:<id>:<stance>`, and `planar_transit` (*Dimension Door*, *Teleport*, *Ethereal Jaunt*, *Blink*, *Astral Projection*) enforcing `transit_lock:*` tags and overlapping *Dimensional Lock* `FieldComponent.suppressedTags` at both origin and destination.
3. **7-Layer Corpse Decay Ladder, Dead-Soul Dialogue Bridge & Resurrection/Reincarnation (`corpse.system.ts`, `social/deceased_soul_dialogue.ts`, `resurrection_resolver.ts`, `public/data/rulesets/dnd35e/reincarnate_tables.json`)**:
   - `resolveCorpseDecayTurns` evaluates a 7-layer priority override ladder (`campaign default -> biome/climate -> creature type -> subtype -> template -> race/species -> entity/tag override`) with `-1` permanent-corpse sentinel support.
   - Tier-1 `deceased_soul_dialogue.ts` evaluates soul willingness from `GameState.deceasedActors` (`SocialGraphComponent`, `ReligionComponent`, `MemoryComponent`, `AmbitionComponent`, `killerEntityId`) and synthesizes M205 `UIMode.Dialogue` trees for `corpse_commune` (*Speak with Dead*) and `resurrection_negotiation` without spawning ghost entities.
   - Tier-2 `resurrection_resolver.ts` implements `resurrection` (*Revivify*, *Raise Dead*, *Resurrection*, *True Resurrection*, *Reincarnate* with full physical trait/size/speed/tag projection from `reincarnate_tables.json` and `resurrected_by` opinion modifier) and `corpse_commune` (with 1-week cooldown, undead/construct exclusion, and alignment-mismatch Will save), paired with transient spell-state sanitization in `sanitizeDnD35eResurrectedActor`.
4. **Automated Orphan & Test-Only Export Auditing (`scripts/audit-orphan-exports.ts`, `verify.sh` / `verify.bat` Stage `5b/8`)**:
   - Walks `src/`, `tests/`, and `scripts/` via TypeScript AST, propagating re-export chains and intra-file call chains from live exports to report test-only and dead runtime function exports continuously on every verification run.

---

### 9.59 Creature Advancement, Maintenance DAG, Universal Roll Interventions, Divine Invariants & Epistemic Lifecycle Provenance (Phase 61, Milestone 221 Wave 221B)

1. **Explicit HD Advancement, Template Eligibility, SLA/Meta-SLA & Epistemic Lifecycle Provenance (`creature_advancement.ts`, `archetype_resolver.ts`, `templates.ts`, `lifecycle_resolver.ts`, `dnd35e_validator.ts`, `magic/{sla_scaling,sla_resolver}.ts`, `public/data/rulesets/dnd35e/{stage_tables,species_compatibility}.json`)**:
   - `advanceMonsterByHitDice` and `applyCreatureTemplate` resolve explicit per-HD advancement matrices (`Rule #18`), declarative template eligibility matrices (type/subtype/HD/alignment/conflict rules), and class-level age-category projection.
   - `sla_scaling.ts` and `sla_resolver.ts` execute monster/racial/class Spell-Like Abilities and daily Meta-SLA (`Quicken SLA`, `Empower SLA`) usage budgets (`metaSlaUsesRemainingByKey`), projected directly into `DnD35eQuickcastOverlay` via `dnd35e_quickcast_model.ts`.
   - **Epistemic Lifecycle Provenance (`LifecycleProvenanceSchema` vs. `ContentSourceOriginSchema`)**: `stage_tables.json` and `species_compatibility.json` carry `provenance: 'canonical' | 'simulation_assumption' | 'homebrew'` plus optional `sourceReference` (enforced non-empty for `'canonical'` rows in `validateDnD35eSystemContentIntegrity`), keeping **epistemic rules-fidelity** strictly orthogonal to **legal/publication origin** (`ContentSourceOriginSchema`: `'srd' | 'non_srd' | 'homebrew'`).
2. **Single-Pass Maintenance, Condition & Equipped-Item DAG, Scaling Pools & Universal Roll-Intervention SPOC (`combat/{maneuver_healing,condition_registry,pool_ability_resolver,roll_intervention}.ts`, `magic/rest_recovery.ts`, `cartridge/{dnd35e_dag_adapter,dnd35e_equipped_item_dag}.ts`)**:
   - Healing and natural rest share a single SPOC honoring `healing_subschool_denied` and ability-modifier self-heal formulas; condition modifiers (including SRD `-2` saves on fear/sickened and `-2` damage on sickened) and equipped-item energy resistances project into the Stat DAG once with zero double-counting.
   - `pool_ability_resolver.ts` and `ledger_resource_pools.ts` support feat-to-scaling-pool contributions, repeatable feat stacking per copy, `owned_feat_count` dynamic formulas, feat-granted pool action-cost overrides, Wild Shape feat expenditure, cross-feat `variableDialAdjustments`, alignment-conditional / single-ally buffs, reserve-gated saves/conditions, and Bardic Performance eligibility/duration modifiers.
   - `roll_intervention.ts` (`tryExecuteDeclarativeRollReroll`, `resolveDeclaredRollBonus`) provides the single Cartridge SPOC for d20 rerolls and pre-roll declared luck bonuses across attacks (`combat_exchange_roll_phase.ts`), saving throws (`saving_throw_resolver.ts`), and skill checks (`skill_verb_helpers.ts`) with trigger-condition scoping and `allowReroll: false` anti-recursion.
3. **Turning Attribution, Dual-Scope Religious Invariants, Patron Favor & Language Comprehension (`combat/{invariant_enforcement,invariant_scaling}.ts`, `systems/invariant_track.system.ts`, `skills/{attitude_projection,language_comprehension}.ts`, `magic/spell_cast_units.ts`)**:
   - Unifies Turn/Rebuke Undead semantic attribution (`turning_undead` event/pool attribution) and rebuke-driven corpse animation composition; enforces religious class alignment/neutrality/cohort gates, opposed-alignment casting blocks, level-progression gating, patron-favor feat/pool revocation & restoration, and dual-scope (`'temporary'` vs. `'full'`) invariant suppression with class-feature category scoping (`['su', 'sp']` leaving `'ex'` intact) and forbidden-deed escalation from `'temporary'` to `'full'`.
   - Declares canonical language metadata (`languages.json`, `language_comprehension.ts`) verified live across speak/read/understand comprehension checks.

---

### 9.60 Cartridge Completion Wave 221C: Alternate Magic, Psionics, Subsystems, Settlement Economy & Purity Sweep (Phase 61, Milestone 221C)

1. **Six Targeted Tier 1 Console Extensions & Zero Content-ID Purity (`src/types/`, `src/core/`, `src/systems/`, `src/rulesets/dnd35e/`)**:
   - Extended Tier 1 Console primitives (`ResourcePoolEntry.lockedUntilRest` & `manualRechargeOnly`, `TacticalCardState` deck-recovery, organic nutrition `DigestibleNutrientProfile` without item-ID hardcoding, `ActiveStatusEffect` `dismissible`/`maxCharges`/`remainingCharges`/`triggerRelease`/`isPermanent`, and `SettlementEconomyResolver` policies) alongside `sourcePath` Option 3 domain provenance (`class:/feat:/status:`) eliminating Tier-2 content-ID checks across 25 sites.
2. **M220 Residuals & Settlement Social Economy (`equipment/item_activation.ts`, `cartridge/dnd35e_ranged_adapter.ts`, `ride_mount_resolver.ts`, `settlement_economy_resolver.ts`)**:
   - Added item-granted special-attack execution, canonical 50% miss-breakage ammunition lifecycle, all 17 Ride tasks with *PHB* p. 80 footnote-1 RAW ACP parity (`fast_mount_dismount`), settlement community-size/GP-limit predicates, and temporary social attitude shifts.
3. **Batch 6 Feats, Taint, Soulknife/Incarnum, Spellthief, Rituals & Item Construction (`combat/{tactical_options,opposed_social,steal_arcana}.ts`, `spatial/sense_resolver.ts`, `magic/{taint,manifested_weapon,ritual_resolver,incarnum}.ts`, `equipment/item_construction.ts`)**:
   - Added `min_manifester_level` and `class_selection` prerequisite ASTs, feat-authored tactical dials (`Heedless Charge` AC redirection, *Raptor School*), maritime opposed Intimidate decay, Scent & *Scorpion's Sense* overlays, prayerbook list expansions, Quick Reconnoiter free Spot/Listen, ingested save scoping, Martial Stances/Preferred Weapons, HoH Corruption/Depravity Taint, Mind Blade & Rapid Meldshaping, Spellthief/Psithief stealing, and cooperative XP rituals/relic crafting.
4. **Batch 8 Psionics, XP/Permanence, Interplanar Travel & Wish-Like Effects (`magic/{psionic_focus,psionic_pp_surcharge,aura_detection_resolver,effect_lifecycle_resolver,wish_effect_resolver,planar_transit_resolver}.ts`)**:
   - Delivered the full XPH Psionic Focus economy (`manualRechargeOnly: true`), Psicrystal max-2 capacity, explicit PLA augmentation steppers, 55 skills (`knowledge_psionics`, `psicraft`, `use_psionic_device`, `truespeak`), Take-10 ML checks, Inbound PP surcharge (*Psionic Hole*), Metapsionic stacking fees, *Psychic Renewal*, *Sense Quintessence* & `min_affiliation`, non-restorable Psionic XP economy, Permanence/Dismissal/Trigger Release, Dream/Demiplane/Astral Seed planar transit with *Transdimensional Power* & O(1) gestation, and declarative *Wish / Miracle / Bend Reality / Reality Revision*.
5. **Batch 9 Alternate Class Magic (`magic/{alternate_magic_helpers,pact_magic,pact_magic_dag,shadow_magic,truename_magic}.ts`, `classes/{binder,shadowcaster,truenamer}.json`)**:
   - Implemented **Pact Magic** (24h Soul Binding surviving 8h rest, rushed `-10` poor pact, Suppress Sign, disobedience `-1` stacking, Pact Augmentation, 5-round cooldowns, DAG & companion sync in `pact_magic_dag.ts`), **Shadow Magic** (*Tome of Magic* RAW: dual MAD Int cast gate / Cha Save DC, Spell `1/day` → SLA `2/day` → Su `3/day` escalation, duplicate-mystery daily uses without inflating `floor(distinctPaths / 2)` bonus feats, biological *Sustaining Shadow*, zero Magic Points), and **Truename Magic** (all 3 Lexicons, Law of Resistance `+2/success` reset on 8h rest, cross-entity Law of Sequence, vocal-only silence gate).
6. **Inverted `UseAbility` Dispatch & Acyclic Modularization (`cartridge/{ability_dispatch_registry,ability_handler.types,action_budget_hydration,ability_handlers_*}.ts`, `magic/{metapsionic_resolver,wish_effect_handlers,taint_summary}.ts`, `combat/steal_arcana_state.ts`)**:
   - Inverted `IntentType.UseAbility` and targeting-verb dispatch out of monolithic `if/else` chains in `dnd35e_turn_budget.ts` and `dnd35e_ruleset.ts` into the ordered registry in `ability_dispatch_registry.ts` backed by 5 handler modules and acyclic leaf hydration (`action_budget_hydration.ts`), keeping all Wave 221C and dispatch SPOC files strictly under 300 lines with `0` open Cartridge gaps (`153 / 153` closed).

---

### 9.61 Emergent Reproduction Overrides, Hybrid Synthesis, Pasture AI & Genealogy Graph (Task 222.6)

1. **Layered `PropertyOverlayComponent` SPOC (`src/core/ecs/property_overlay.ts`, `wild_shape.ts`, `shapeshift.ts`, `ecs_lifecycle.ts`)**:
   - Upgrades `PropertyOverlayComponent` with a canonical `layers: PropertyOverlayLayer[]` stack composed by `upsertPropertyOverlayLayer` / `removePropertyOverlayLayersBySource` / `tickEntityPropertyOverlayLayers`, ensuring temporary shapeshift overlays (`wild_shape:*`, `shapeshift:*`) stack above and expire independently of permanent biological layers (`lifecycle:hybrid_blend`) without mutating base entity data.
2. **Layer-3 Runtime Compatibility Map Overrides (`reproduction.system.ts`, `exclusivity.ts`, `attitude_projection.ts`, `lifecycle_resolver.ts`)**:
   - Extends `collectAllSpeciesCompatibilityRules` across Layer 1 (ruleset), Layer 2 (`campaign.speciesCompatibility`), and Layer 3 (`GameState.runtimeSpeciesCompatibilityRules` with `sourcePath`/`areaId`/`expiresAtTurn`, parent active `StatusEffects`, parent equipped `Items`, and optional `RulesetContract.resolveRuntimeSpeciesCompatibilityRules`), honoring `(priority, specificity)` precedence and `overridesRuleId`.
   - Orders `resolveReproductionAttempt` to resolve species/tags and match Layer 1–3 compatibility rules before creature-ontology filtering so `bypassOntologyGate: true` permits mythic/magical crossbreeding while strictly preserving `fertilityMode === 'off'`, juvenile protection (`canReproduce: false`), and additive contraception (`fertility/virility <= 0`).
3. **Race-Only Delivery & Dynamic Parent-Blending Offspring Synthesis (`gestation_egg.system.ts`, `lifecycle_resolver.ts`)**:
   - Removes the hard `campaign.entities[templateId]` gate so `deliverDueGestation` and `hatchIncubatingEgg` deliver `raceId`-only outcomes (`minotaur`) via D&D 3.5e race hydration and `synthesisMode: 'blend_parents'` hybrids via synthetic Console actor shells (unioned `species:*` tags, `lifecycle:hybrid`, inherited `HusbandryComponent.customProfile` yields/feed tags) plus blended D&D 3.5e abilities, natural weapons, movement modes, senses, and permanent `PropertyOverlayLayer`.
4. **Immutable Genealogy DAG & Pasture AI/Breeding (`genealogy.system.ts`, `pasture_navigation.ts`, `{wander,routine,follow}.behavior.ts`, `pasture.system.ts`, `save.ts`)**:
   - Persists compact `GenealogyRecord` entries (`GameState.genealogy`) lazily registering Gen-0 founders across death, entity removal, and severed `SocialGraphComponent` bonds, with cycle-safe BFS queries (`getAncestors`, `getDescendants`, `getBloodRelatives`, `getBloodRelativeDetails`) and Save v5 round-trip safety (`computeSafeNextEntityId`).
   - Keeps `assignedZoneId` livestock bounded inside `PastureZone.cells` (replacing `ROT.RNG` in `wander.behavior.ts` with deterministic `rng`), exempts pastured animals from companion `followBehavior`, auto-enrolls pasture newborns, and adds manual `'breed'` + bounded capacity-capped `applyPastureHusbandryCatchUp` autonomous breeding.

---

### 9.62 Unified Living-World Campaign Primitives, Deity Leaf SPOC & Contraband Concealment (Milestone 223)

1. **Authored Continent Sites & Civilized Factions (`src/types/campaign/meta.ts`, `src/map/worldgen_continent.ts`, `src/systems/macro/macro_world.system.ts`)**:
   - `macroWorld.authoredSites` places named cultural hubs with biome preferences and preset categories/demographics before procedural sites fill remaining slots; `macroWorld.civilizedFactionIds` prevents peaceful cultural factions from being auto-flagged into `raiderFactionIds`.
2. **Acyclic Deity Registry Leaf SPOC (`src/systems/religion/deity_registry.ts`, `src/rulesets/dnd35e/dnd35e_ruleset.ts`, `DeityLawWorkbench.tsx`)**:
   - Centralizes `resolveDeityDefinition`, `resolveMergedDeitiesForCampaign`, and `resolveAllDeities` across campaign overrides and `RulesetContract.resolveAllDeities?` (37 ruleset deities + campaign overrides).
3. **3-Level Contraband, Item Concealment & Dual Creature-or-Item Sub-Targeting (`src/systems/crime.system.ts`, `src/utils/trade.ts`, `src/rulesets/dnd35e/magic/spell_subtarget.ts`, `spell_cast_effects.ts`)**:
   - Evaluates `LawProfileDefinition.contrabandItemTags` against `collectEffectiveItemTags` (respecting `PropertyOverlayComponent.suppressedTags`), skips concealed items unless inspector `senses:*` tags pierce the item's `concealed:*` tags, enforces L2 merchant refusal (`black_market` / `role:fence` bypass), exposes L3 `inspect_contraband`, and supports `allowCreatureTarget: true` on `item_overlay` `effectUnits` (`SubTargetRef.kind === 'entity'`).
4. **Unified Primary Settlement SPOC (`src/systems/labor/settlement.system.ts`)**:
   - Routes `homestead_rank` ending predicates and legacy chronicle summaries through `resolveActorPrimarySettlement` (explicit → owned → household home → current → first).

---

### 9.63 Controls, Keybind Rev 4 & Diegetic UX Coherence Audit (Phase 62, Milestone 224)

1. **Verb Presentation Registry & List-First `VerbMenuPopover` (`src/constants/verbs.constants.ts`, `src/systems/apply.system.ts`, `src/rendering/ui/hud/VerbMenuPopover.tsx`, `src/core/input/{gameplay_input,mouse_input}.ts`)**:
   - Centralizes `VerbCategory`, `VERB_CATEGORY_ORDER`, `VERB_CATEGORY_LABELS`, `VERB_METADATA` (covering all `KnownVerb` IDs), `resolveVerbPresentation` (campaign custom-verb aware), and `sortVerbsForDisplay`.
   - `getVerbOptionsForTarget` preserves dynamic campaign/ruleset verbs returned by `getValidVerbsForTarget` and sorts canonically so `availableVerbs`, `handleVerbMenuKey`, and `<VerbMenuPopover />` stay synchronized.
   - `<VerbMenuPopover />` groups verbs under category headers with human-readable labels, `1–9` `<Keycap />` quick-pick badges, list-first keyboard focus (`/` or letter jumps to fuzzy filter, `Escape` clears non-empty filter before closing), and dynamic Cancel `<Keycap />`.
2. **Keybind Revision 4, Unified Modal Scopes & Dynamic Copy (`src/core/input/command_catalog.ts`, `src/core/input/keybind_migration.ts`, `src/core/settings.ts`, `src/core/input/{modal_input,input_scope_manager}.ts`, `public/data/campaigns/*/keybinds.json`)**:
   - Bumps `CURRENT_KEYBIND_REVISION = 4`, upgrading untouched `panel.homestead` `[o, p]` → `[o]`, fixing `classic_vi` migration backfill, adding `clearCommandBindings(commandId)` so 3-chord bindings clear cleanly, normalizing stock campaign `keybinds.json` files to `{}`, removing legacy `shortcut?: ActionType` paths from `modal_input.ts`, and registering `UIMode.CampaignEnding` inside `InputScopeManager` (`active_modal` + `Escape` hook).
   - Replaces stale hardcoded key labels (`Backspace`, `[`/`]`, `[U]`, `O/P`) with live `formatPrimaryCommandBinding` / `<Keycap />` lookups and migrates `HomesteadModal` tabs onto accessible `<Tabs />`.
3. **Diegetic Descriptors SPOC & Blocked-Action Feedback Rollout (`src/rendering/diegetic_descriptors.ts`, `src/rendering/inspect_tooltip.ts`, `src/rendering/ui/modals/{Factions,NemesisDossier,Homestead}Modal.tsx`, `src/rendering/ui/menus/CampaignEndingModal.tsx`)**:
   - Introduces `diegetic_descriptors.ts` (aligned to canonical `DEITY_FAVOR_*`, `*_LOYALTY_*`, `STRESS_CORE_MEMORY_THRESHOLD`, and `FERTILITY_STRAINED_GROWTH_THRESHOLD` constants) to format all player-facing social, psychology, morality, husbandry, crop, loyalty, bed-quality, heirloom fame, and faction states qualitatively outside `getDebugModeEnabled()`, while mirroring active targeting friendly-fire warnings inside `buildInspectTooltip`.
   - Routes player-initiated blocked, cooldown, exhausted-resource, authority-refused, invalid-tool/fuel, and ineligible actions across `apply.system.ts`, `gameplay_input.ts`, `social_action_executor.ts`, `religion.system.ts`, `clergy_rites.ts`, `companion_commands.system.ts`, `settlement.system.ts`, `farming.system.ts`, `pasture.system.ts`, `construction.system.ts`, `corpse.system.ts`, `light_emitter.system.ts` (including `refuelLightEmitter`), `disguise.system.ts` (`applyDisguiseFromTool`), and `resurrection_resolver.ts` through `reportActorActionBlocked` while keeping autonomous background AI ticks silent.

### 9.64 Schema-Driven Cartridge Editor IoC & Self-Updating Workbenches (Phase 63, Milestone 226)

1. **Cartridge Editor Contract & Bridge (`src/types/ruleset.types.ts`, `src/types/editor_metadata.types.ts`, `src/editor/ruleset_editor_bridge.ts`, `src/editor/blank_slate_campaign.ts`)**:
   - Extends `RulesetContract` with optional `getRulesetDataSchemas?()`, `getReferenceOptions?()`, and `createBlankSlateSeed?()` hooks, splitting `CoreEditorReferenceKind` (exhaustive Tier-1 union) from open `CartridgeEditorReferenceKind` so new ruleset content registries work without editing Tier-1 switches.
   - `ruleset_editor_bridge.ts` caches per-ruleset overlaid `SchemaMetadataIndex` tries without mutating `CampaignDataSchema`, dynamically discovers `doc.systemContent` dictionaries via plural/case-insensitive matching, overlays `/entities/<id>/rulesetData`, `/items/<id>`, and `/rules/rulesetOptions` onto `ZodFormRenderer` and `reference_index.ts`, and aligns `spell:<id>` options across `ui_utils.ts` and `campaign_link_auditor.ts`.
   - Evicts hardcoded `rulesetId === 'dnd35e'` branches from `blank_slate_campaign.ts` in favor of `classic` and `dnd35e` cartridge seeds.
2. **Typed D&D 3.5e `rulesetData` Forms & Form Safety (`src/rulesets/dnd35e/types/system/entity_ruleset_data.types.ts`, `src/rulesets/dnd35e/types/system/{item_system,base_system}.types.ts`, `src/rendering/ui/editor/forms/*`)**:
   - Models `DnD35EntityTemplateRulesetDataSchema` as a `.passthrough()` schema combining spawn-hydrator shorthands (`classLevels`, `templates`, `targetHitDice`) and partial `DnD35EntityData` overrides annotated with `zRef`/`zRefArray`/`zTagArray`, plus item/rulesetOptions annotations.
   - Adds `z.ZodLazy` cycle guards and recursion caps to `zod_form_helpers.ts`, `default_record_builder.ts`, and `ZodFormRenderer.tsx`, and separates `isNullable` from `isExplicitlyOptional` so clearing nullable non-optional fields writes `null`.
3. **Self-Updating Compound Workbenches (`src/rendering/ui/editor/workbenches/{WorkbenchShell,SettlementWorkbench,DeityLawWorkbench,NpcWorkbench}.tsx`, `src/styles/views/editor.css`)**:
   - Introduces shared `<WorkbenchRulesetDefaultBanner />` (`[Ruleset]` + 1-click `"Override in Campaign"`) and `<WorkbenchAdditionalFieldsCard />` (diffing `Object.keys(shape) - curatedKeys - hiddenKeys`, prioritizing `workbenchGroup` matches, auto-expanding on validation errors).
   - Upgrades `SettlementWorkbench` with merged ruleset defaults and a `Macro World & Sites` tab (`rules.macroWorld`), and expands curated cards across `DeityLawWorkbench` (canonical `DeityDefinitionSchema` fields) and `NpcWorkbench`.

---

### 9.65 Unified Multi-Stage Affliction Primitives & D&D 3.5e Disease/Poison Engine (Phase 64 Pass 1, Milestones 229–232)

1. **Tier-1 Console `StatusProgressionState`, $O(\text{stages})$ Jump Cap & Tag-Based Purge/Treatment (`src/types/components/actor_components.types.ts`, `src/systems/status/{status_tick,status_mutation_helpers}.ts`, `src/systems/world_time_skip.ts`)**:
   - Extends `ActiveStatusEffect` with pure JSON-serializable `progressionState: StatusProgressionState` (`kind`, `payloadId`, `stage`, `turnsUntilNextCheck`, `intervalTurns`, `consecutiveSuccesses`, `totalSuccesses`, `recoverySavesRequired`, `maxStages`, `treatmentSaveBonus`, `lockedByTags`, `isHiddenUntilOnset`, `diagnosed`, `overrideDc`, `origin`, `deliveryVector`, `interruptsTimeSkip`).
   - Upgrades `advanceActorStatusEffectsByTurns` (`getNextStatusProgressionJumpCap`) to jump directly to each non-suspended `turnsUntilNextCheck` or finite `suspend_status_tag:` ward expiration in $O(\text{stages})$, skipping multi-day disease incubations cleanly without per-turn loops while halting rest/time-skip when due onset/stage callbacks return an interruption signal.
   - Adds `purgeStatusEffectsMatchingTag` and `applyTreatmentToStatusEffects` delegating ruleset-gated lock clearing, CL checks, and save-credit overrides via `RulesetContract.tryPurgeStatusEffect?` and `RulesetContract.resolveStatusProgressionStage?` while keeping `expiredHistory` auditable.

2. **Tier-2/3 D&D 3.5e Disease, Poison, Ravage & Ability-Loss Engine (`src/rulesets/dnd35e/afflictions/*`, `src/rulesets/dnd35e/combat/ability_loss_helper.ts`, `public/data/rulesets/dnd35e/{diseases,poisons}/*.json`)**:
   - Authors `DnD35AfflictionDefinitionSchema` (`affliction_schemas.ts`) and loads `diseases/` and `poisons/` registries across `loader.ts`, `srd_registry.ts`, `dnd35e_validator.ts`, and `run-validator.ts` (`11` core SRD diseases and `30` core SRD + bestiary poisons, plus `spells/poison.json`).
   - Consolidates ability damage/drain mutations and `0`-score collapse checks (`paralyzed` / `unconscious` / `dead`) through `applyDnD35eAbilityLossToActor` (`ability_loss_helper.ts`), replaces the legacy `resolveExpiredRavageSecondarySave` silo and `durationRounds: 10` monster riders, routes natural weapons (`combat_exchange_phases.ts`), weapon coatings (`weapon_coating_resolver.ts` / `weapon_coating_on_hit.ts`), `Contagion`, and `Poison` through `exposeActorToAffliction` and `resolveDnD35eAfflictionStage`, enforces `Ex`/`Su`/`Sp` immunity distinctions (`affliction_immunity.ts`) and `lock:curse` / `Heal` CL gates (`affliction_cure.ts`), splits First Aid from RAW **Treat Poison / Treat Disease** (`+4 competence` bonus), and surfaces stage/countdown/lock diagnostics and optional `hiddenDiseaseIncubation` blind-incubation filtering (`dnd35e_active_effects.ts`, `VitalsCard.tsx`, `inspect_tooltip.ts`, `DnD35eSheetOverviewCol.tsx`).

---

## Cross-Reference Index

| Topic | See Also |
|-------|----------|
| Simulation Cadence | [`SIMULATION_CADENCE.md`](./SIMULATION_CADENCE.md), `EMERGENT_SYSTEMS_INTERACTION.md` §1 |
| Event Pipeline & Ledger | `EMERGENT_SYSTEMS_INTERACTION.md` §1 (Event Ledger backbone) |
| AI & Social Couplings | `EMERGENT_SYSTEMS_INTERACTION.md` §2 (Interaction Graph, Social/Psychological layer) |
| Emergent Multi-Hop Chains | `EMERGENT_SYSTEMS_INTERACTION.md` §4 |
| Direct Coupling Matrix | `EMERGENT_SYSTEMS_INTERACTION.md` §3 |
| Architectural Gaps | `EMERGENT_SYSTEMS_INTERACTION.md` §8 |
| Emergence Validity Test (author-independence) | `EMERGENT_SYSTEMS_INTERACTION.md` §5 |
| Cross-Game Emergence Benchmark (*Dwarf Fortress*) | `EMERGENT_SYSTEMS_INTERACTION.md` §6 |
| Engine-Specific Emergence Candidates | `EMERGENT_SYSTEMS_INTERACTION.md` §7 |

---

## 10. Key Design Decisions

> **📋 Key design decisions and their detailed rationale are documented in [DECISIONS.md](./DECISIONS.md).**




