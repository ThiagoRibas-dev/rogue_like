# Emergent Systems Interaction & Coupling Architecture

*Architectural reference tracing how gameplay, narrative, psychology, cellular physics, and macro-world subsystems couple both directly and indirectly across the Core Console Engine and Ruleset Cartridges.*

## Contents

| § | Section | What it answers |
|---|---------|-----------------|
| 1 | The Three Coupling Backbones | *How* do systems communicate? |
| 2 | Systems Interaction Graph | *What* talks to what? |
| 3 | Direct Coupling Matrix & Event Type Catalog | *Where* exactly are the verified contracts? |
| 4 | Emergent Multi-Hop Indirect Chains | *What* chains result? |
| 5 | The Author-Independence Test | *Is it actually emergent?* (the gate) |
| 6 | Benchmark: *Dwarf Fortress* Folklore | *Would it count outside this codebase?* |
| 7 | Candidate Emergent Behaviors Unique to This Engine | *What could we build that others cannot?* |
| 8 | Observed Architectural Gaps & Remaining Considerations | *What is missing?* |

Sections 1–4 are engineering descriptions. Sections 5–7 are the design argument — read them in order if the question is **"does this game have emergent gameplay?"** rather than "how is it wired?"

---

## 1. The Three Coupling Backbones

Rather than wiring subsystems together with tight point-to-point function imports, the engine achieves emergence through **three shared communication substrates** executed across deterministic cadence boundaries:

1. **The Event Ledger (`GameState.events` & `GameEventType`)**: Pure serializable events (`EntityDied`, `EntityDamaged`, `NemesisPromoted`, `NemesisVacancy`, `NemesisScarred`, `RivalryResolved`, `SchemeAdvanced`, `SchemeMutatedArea`, `SchemeNodeDisrupted`, `AreaRespawned`, `ClueDiscovered`, `WorldEventFired`, `CoreValueViolated`, `SiteMaterialized`) drained per action by `resolveStateStabilization`, `processInvestigationEvents`, `processTier2LocalCadence`, and `telemetry.ts`.
2. **Per-Entity Social & Psychological State (`MemoryComponent`, `ChronicleComponent`, `AttitudeComponent`, `NeedsComponent`)**: Shared ECS records storing `factionStandings`, `grudges`, `relationshipAxes` (`loyalty`, `fear`, `respect`, `debt`, `resentment`), personality `facets`/`values`, `knowledge`, `thoughts`, `mood`/`moodTier`, `pis`, and `scars`.
3. **Physical Environment Substrate (`TagsComponent`, `FieldComponent`, `WorldChunk` / `MapAccessor`)**: Spatial tags, anchored/stationary fields (`fire`, `smoke`, `silence`, etc.), and voxel temperature/fluid/tile state mutated by spells, combat, cellular physics, and Ring 2 site materialization.

### Cadence Execution Order

The simulation cadence is partitioned across three hierarchical tiers. See [`SIMULATION_CADENCE.md`](./SIMULATION_CADENCE.md) for the canonical specification.

---

**Summary**: 
- **Tier 1 (Micro/Immediate)**: Every actor turn — `dispatchAction()`, `resolveStateStabilization()`, fields/fluid/temperature physics (if energy cost > 0), investigation events, streaming window update, immediate Tier 2 propagation.
- **Tier 2 (Local Narrative)**: Every action — immediate knowledge/gossip queuing. Every 10 global turns (`LOCAL_NARRATIVE_TICK_INTERVAL`) — rumor decay, personality thoughts, needs sync, lifecycle catch-up, ambitions.
- **Tier 3 (Macro/Global)**: Player turn start only — Nemesis (25), Rivalries (25), World Events (100), Ring 2 macro sync (every turn), global turn advance, drama budget regen.
- **Schemes**: Separate ROT.js scheduler cadence per mastermind (`SCHEME_CADENCE_INTERVAL` — canonical value in [`SIMULATION_CADENCE.md`](./SIMULATION_CADENCE.md)).

---

## 2. Systems Interaction Graph

```mermaid
flowchart LR
    classDef core fill:#0984e3,stroke:#0984e3,color:#fff;
    classDef social fill:#6c5ce7,stroke:#6c5ce7,color:#fff;
    classDef macro fill:#00b894,stroke:#00b894,color:#fff;
    classDef phys fill:#e17055,stroke:#e17055,color:#fff;
    classDef store fill:#2d3436,stroke:#74b9ff,color:#dfe6e9;

    %% Shared Substrates
    Events[["GameState.events Ledger"]]:::store
    Memory[["MemoryComponent and ChronicleComponent"]]:::store
    Env[["Voxel Grid, Temperature and Fields"]]:::store

    %% Tactical / Physical Layer
    Combat["Combat and Death Systems"]:::core
    Physics["Fluid, Heat and Fire Physics"]:::phys
    Weather["Macro Weather Fronts"]:::macro

    %% Macro / World Layer
    Schemes["Villain Schemes and Director"]:::macro
    Macro["Ring 2 Macro Worker and Legends"]:::macro
    Mat["Site Materializer (Chunk/Area Wake)"]:::macro

    %% Narrative / Social / Psychological Layer
    Nemesis["Nemesis Tracker and Hierarchy"]:::social
    Rivalry["Rivalry Duel / Betrayal System"]:::social
    Gossip["Gossip and Knowledge Propagation"]:::social
    Invest["Investigation Board and Foreshadowing"]:::social
    Psych["Needs, Thoughts, Mood and Stress"]:::social
    Trade["Shop Pricing and Trade"]:::social
    Faction["getFactionRelation Hostility"]:::social
    AI["AI Behaviors and Mental Breaks"]:::core
    Triggers["Global Triggers and Pacing Governor"]:::core

    %% Combat & Death -> Substrates
    Combat -->|EntityDamaged and EntityDied| Events
    Combat -->|Minion or Mastermind death| Schemes
    Combat -->|Witnessed crime standing and witness grudges| Memory

    %% Physics & Weather -> Env -> Psych
    Weather -->|Outdoor tempDeltaC| Physics
    Physics -->|Ignition, burnedTileId and smoke| Env
    Env -->|Extreme temp and shelter needs| Psych

    %% Macro & Legends -> Turn 1 & Chunk Wake
    Macro -->|Turn 1 Figures, Scars and Grudges| Memory
    Macro -->|Macro rumors| Gossip
    Macro -->|Pending site deltas| Mat
    Mat -->|Burnt terrain and smoke| Env
    Mat -->|Trauma thought and scars| Memory
    Mat -->|Caravan Shop and stock| Trade

    %% Nemesis, Rivalry, Hierarchy & Schemes
    Events -->|PIS score from hits and kills| Nemesis
    Events -->|Area or Faction chronicles| Macro
    Nemesis -->|Vacancies and Limbo returns| Events
    Nemesis -->|Hierarchy promotions| Rivalry
    Rivalry -->|Duels, scars and promotions| Events
    Schemes -->|Area tags and budgetModifier| Env
    Schemes -->|Compromise score +10| Memory
    Schemes -->|SchemeAdvanced and MutatedArea| Events

    %% Events -> Gossip, Knowledge, Triggers, Psych, Investigation
    Events -->|EntityDied, Scheme, Rivalry, Respawn| Gossip
    Gossip -->|Delivers rumors on area entry| Memory
    Events -->|ClueDiscovered and SchemeMutatedArea| Invest
    Invest -->|clue and rumor knowledge| Memory
    Memory -->|Foreshadowing knowledge tags| Triggers
    Events -->|Paced by dramaCost and cooldowns| Triggers
    Triggers -->|standings, axes, facts, spawns| Memory
    Events -->|Damage and defeat stress| Psych

    %% Memory / Hierarchy -> Downstream Gameplay Consumers
    Nemesis -->|Top-tier supplier vacancy markup| Trade
    Memory -->|Standing, axes, facets and markup| Trade
    Memory -->|Grudges, facets and morale DAG| AI
    Memory -->|Mental break intercept| AI
    Memory -->|Grudges and IdentityMask| Faction
    Faction -->|Hostility check| AI
    Faction -->|Target resolution| Combat
```

---

### Interaction Graph → ARCHITECTURE.md Cross-Reference Index

Each node in the Mermaid diagram above maps to its implementation section in `ARCHITECTURE.md`:

| Graph Node | ARCHITECTURE.md Section | Key Implementation Files |
|------------|-------------------------|--------------------------|
| Combat and Death Systems | §6.1 Unified Damage Pipeline, §6.2 Status Effects | `damage.system.ts`, `death.system.ts`, `combat.system.ts` |
| Fluid, Heat and Fire Physics | §5.1 MapAccessor (cellular physics) | `temperature_physics.ts`, `fluid_physics.ts`, `field.system.ts` |
| Macro Weather Fronts | §4.8 Web Worker Offload (`world_sim.worker.ts`) | `macro_world.system.ts`, `macro_demographics.ts` |
| Villain Schemes and Director | §7.5 Scheme Simulator & Investigation | `scheme.system.ts`, `scheme_compiler.ts`, `map/encounter_director.ts` |
| Ring 2 Macro Worker and Legends | §4.8 Web Worker Offload, §5.2 Area Respawn | `macro_world.system.ts`, `legends_simulator.ts`, `macro_world_sync.ts` |
| Site Materializer (Chunk/Area Wake) | §5.2 Analytical Catch-Up & Macro Site Sync | `site_materializer.ts`, `population_bridge.ts` |
| Nemesis Tracker and Hierarchy | §7.7 Nemesis Surfacing & Narrative UX | `nemesis_tracker.ts`, `nemesis_hierarchy.ts`, `nemesis.system.ts` |
| Rivalry Duel / Betrayal System | §7.6 Rivalry & Power Struggles | `rivalry.system.ts`, `rivalry/resolve.ts`, `rivalry_scheduler.ts` |
| Gossip and Knowledge Propagation | §7.3 Dialogue, Quests & Knowledge | `gossip.system.ts`, `knowledge.system.ts` |
| Investigation Board and Foreshadowing | §7.5 Scheme Simulator & Investigation | `investigation.system.ts` |
| Needs, Thoughts, Mood and Stress | §7.2 Identity, Personality & Chronicle | `needs.system.ts`, `thoughts.system.ts`, `personality.system.ts` |
| Shop Pricing and Trade | §7.4 Trade & Barter Economy | `utils/trade.ts`, `shop.system.ts` |
| getFactionRelation Hostility | §7.1 Factions as Global Entities | `utils/faction.ts`, `social.system.ts` |
| AI Behaviors and Mental Breaks | §7.1 Composable AI Pipeline | `ai.system.ts`, `thoughts.system.ts` |
| Global Triggers and Pacing Governor | §6.4 Reactions, Anchored Spatial Fields & Triggers | `trigger.system.ts`, `pacing.system.ts`, `trigger-composer.system.ts` |

---

## 3. Direct Coupling Matrix

Verified direct callers and shared-state contracts across `src/`:

| Source System | Target / Channel | Exact Mechanism & Symbol(s) | ARCHITECTURE.md Ref |
| :--- | :--- | :--- | :--- |
| **`death.system.ts`** | Quests, Schemes, Nemesis, Reputation, Events | Emits `EntityDied`, `NemesisVacancy`, and `SchemeNodeDisrupted`; transfers `SchemeComponent` on mastermind death; triggers `evaluateCheatDeath`, `processReputationOnKill`, and `processQuestEvent(state, 'kill', ...)` | §6.1, §7.5, §7.7, §7.4 |
| **`reputation.system.ts`** | `MemoryComponent.factionStandings`, Witness `grudges`, `IdentityMaskComponent`, Events | Subscribes to non-lethal `EntityDamaged` (post-damage in `state_stabilizer.ts`) and lethal kills (`death.system.ts`), checking non-hostile status, 3D LoS witnesses, disguise suspicion, attacker standing, and allied faction ripple across both `classic` and `dnd35e` | §7.4, §7.1 |
| **`nemesis_tracker.ts`** | `ChronicleComponent`, `InteractionScore`, Nemesis Hierarchy | Scans `EntityDamaged` (`+1`) and `EntityDied` (`+2` player kill, `+5` entity killed player) to increment `pis` on entities, `factionEntityIds`, and `areaEntityIds`; ticks `returnDelay` in limbo to emit `NemesisReturned`; calls `fillVacancy` when `VACANCY_FILL_DELAY` elapses | §7.7 |
| **`simulation_cadence.ts`** | Tier 3 Ordering | Executes strictly in sequence per turn boundary: `processNemesisSystem` (`% 25`) $\rightarrow$ `processRivalries` (`% 25`) $\rightarrow$ `processWorldEvents` (`% 100`) $\rightarrow$ `syncMacroWorldAtTurnBoundary` (and `flushMacroWorldSyncForBulkTurns` in `world_time_skip.ts`) | §4.2, `SIMULATION_CADENCE.md` |
| **`rivalry.system.ts` & `rivalry/resolve.ts`** | Nemesis Hierarchy & Events | Resolves pending duels/betrayals; emits `RivalryResolved`, `RivalryFailed`, `NemesisPromoted`, `NemesisScarred`, and `NemesisVacancy` | §7.6 |
| **`scheme.system.ts`** | Encounter Director & Minion `MemoryComponent` | Applies `PhaseBlock` mutations (`addedTags`, `budgetModifier` on `DirectorBudgetComponent`), adds `+10` `compromiseScore` to active minions, and emits `SchemeMutatedArea` + `SchemeAdvanced` | §7.5, §5.3 |
| **`gossip.system.ts` & `knowledge.system.ts`** | Pending Rumors $\rightarrow$ NPC `MemoryComponent` | Subscribes to `EntityDied`, `SchemeAdvanced`, `RivalryScheduled`, `RivalryResolved`, `AreaRespawned`, plus Ring 2 `MACRO_WORLD_RUMOR_RULE_ID`; delivers pending rumors/knowledge into NPC `MemoryComponent.knowledge` upon area entry | §7.3 |
| **`investigation.system.ts`** | Player `MemoryComponent` & `GameState.investigation` | Consumes `ClueDiscovered` and `SchemeMutatedArea` to populate `knowledge`, suspect `knownActors`, and `InvestigationStalled` detector | §7.5 |
| **`pacing.system.ts` & `trigger.system.ts`** | `GameState.dramaTracker`, `MemoryComponent` | Gates global `TriggerDefinition`s by `dramaCost`, `activeCooldowns`, and `evaluateForeshadowing` (checking tags in player `MemoryComponent.knowledge`); applies `socialConsequences` (`modify_standing`, `modify_relationship_axis`, `set_social_state`, etc.). **Dormant in shipped campaigns** — no campaign authors `TriggerDefinition`s (see §6), so this row is a capability, not a live coupling. | §6.4 |
| **`utils/trade.ts`** | `ShopComponent`, Hierarchy, `MemoryComponent` | Computes `TradePriceBreakdown` from `hasTopTierVacancy(state, shop.supplierHierarchyId)` (`+HIERARCHY_VACANCY_MARKUP_PENALTY`), `sessionMarkupModifier`, `annoyedDuration`/`gratefulDuration`, bilateral `getEffectiveStandingBetween(state, shop, buyer)`, personality `greedy`/`generous`, and `relationshipAxes` (`loyalty`/`fear`/`debt`/`resentment`) | §7.4 |
| **`utils/faction.ts` (`getFactionRelation`)** | AI, Combat, UI | Evaluates 5-step precedence: `subject` intrinsic state $\rightarrow$ `subjectMemory.grudges` (EntityId, faction, or templateId) $\rightarrow$ standing-adjusted `'friendly'` allies (`>= +50`) $\rightarrow$ unblown `target` `IdentityMaskComponent` $\rightarrow$ standing-adjusted hostility (`<= -50`) / `campaign.factions` matrix / `AttitudeComponent` | §7.1 |
| **`personality.system.ts` & `psychology/{needs,thoughts}.system.ts`** | `MemoryComponent`, `NeedsComponent`, `ai.system.ts`, D&D 3.5e DAG | `personality.system.ts` turns `EntityDamaged`, `EntityDied`, and `'kick'` `ApplyResolved` into `thoughts`/`stress`, decays `annoyed`/`grateful`, promotes core memories (`stress >= 100`), mutates a facet, and emits `CoreValueViolated`; `needs.system.ts` evaluates temperature, beds, threats, and shelters into mood tiers, Inspirations, and Mental Breaks (`ai.system.ts` intercepts `activeMentalBreak`; D&D 3.5e DAG injects Layer B `+1`/`-2` morale modifiers) | §7.2, §7.1 |
| **`temperature_physics.ts` & `macro_world.system.ts`** | Weather $\rightarrow$ Thermal Cells $\rightarrow$ Fire | `processDirtyTemperatureChunks` queries `getActiveOutdoorWeatherAt` to shift regional outdoor ambient temperature, triggering tile `ignitionTempC` $\rightarrow$ `burnedTileId` + fire field spawn | §5.1, §4.8 |
| **`site_materializer.ts` & `legends_simulator.ts`** | Macro World $\rightarrow$ ECS Entities, Terrain & Merchants | Turn-1 `seedGameStateFromLegends` converts surviving Legends figures into `persistentEntities` (with `rivalFigureIds` copied into `grudges`, scars, PIS); `materializeMacroSitesForChunk`/`Area` stamp ruins/burns, `smoke` fields, ember heat, scarred traumatized survivors (`addTimedThought`), custom-named relic items, and `ShopComponent` caravans | §5.2, §4.8 |

---

### Event Type Catalog

Complete inventory of all 47 `GameEventType` values (from `src/types/events.types.ts`, payloads in `src/types/events/{combat,interaction}_events.types.ts`) with emitting systems, consuming systems, and key payload fields.

All events extend `BaseGameEvent`, which contributes optional `id`, `importance` (`'low' | 'normal' | 'high'`), `summary`, and `interaction` (`InteractionChain` provenance) fields — these are omitted from the per-type payload columns below.

**Core Cross-System Coupling Events** (high fan-out — these drive the emergent chains in §4):

| Event Type | Emitting System(s) | Consuming System(s) | Key Payload Fields |
|------------|-------------------|---------------------|-------------------|
| `EntityDied` | `death.system.ts` | `nemesis_tracker.ts`, `reputation.system.ts`, `gossip.system.ts`, `investigation.system.ts`, `quest.system.ts`, `personality.system.ts` | `victimId`, `killerId?`, `causeOfDeath?`, `xpGranted?`, `tags[]` |
| `EntityDamaged` | `damage.system.ts` (via `state_stabilizer.ts`) | `nemesis_tracker.ts`, `reputation.system.ts`, `personality.system.ts`, `trigger.system.ts` | `entityId`, `amount`, `sourceEntityId?` |
| `NemesisPromoted` | `rivalry/resolve.ts` | `gossip.system.ts`, `nemesis_tracker.ts` | `entityId`, `hierarchyId`, `newRankId`, `previousRankId?` |
| `NemesisVacancy` | `death.system.ts`, `nemesis_tracker.ts` | `nemesis_tracker.ts`, `utils/trade.ts` (vacancy markup) | `hierarchyId`, `rankId`, `vacatedByEntityId` |
| `NemesisScarred` | `rivalry/resolve.ts`, `nemesis/nemesis_adaptation.ts` | `gossip.system.ts` | `entityId`, `scarId` |
| `NemesisCheatedDeath` | `nemesis/nemesis_adaptation.ts` | `rivalry/rivalry_scheduler.ts` | `entityId`, `killerId?`, `scarId?` |
| `NemesisReturned` | `nemesis_tracker.ts` | `gossip.system.ts` | `entityId`, `areaId` |
| `RivalryScheduled` | `rivalry/rivalry_scheduler.ts` | `gossip.system.ts` | `rivalryId`, `rivalryType`, `sourceEntityId`, `targetEntityId?`, `resolutionTurn` |
| `RivalryResolved` | `rivalry/resolve.ts` | `gossip.system.ts`, `nemesis_tracker.ts` | `rivalryId`, `rivalryType`, `sourceEntityId`, `targetEntityId?`, `winnerId?`, `loserId?`, `consequences[]` |
| `RivalryFailed` | `rivalry/resolve.ts` | `gossip.system.ts` | `rivalryId`, `reason` |
| `SchemeAdvanced` | `scheme.system.ts` | `gossip.system.ts`, `investigation.system.ts` | `schemeId`, `newPhase`, `targetAreaId?` |
| `SchemeEscalated` | `scheme/scheme_recruitment.ts` | `core/auto_pause_signals.ts` | `schemeId`, `mastermindId` |
| `SchemeMutatedArea` | `scheme.system.ts` | `investigation.system.ts`, `gossip.system.ts` | `areaId`, `tagsAdded[]`, `budgetModifier` |
| `SchemeNodeDisrupted` | `death.system.ts` | `investigation.system.ts`, `gossip.system.ts` | `schemeId`, `mastermindId`, `minionId` |
| `AreaRespawned` | `map/map_wake_respawn.ts` | `gossip.system.ts` | `areaId`, `newEntitiesSpawned` |
| `ClueDiscovered` | (triggers, investigation) | `investigation.system.ts` | `clueId`, `sourceEntityId`, `implicatesEntityId?` |
| `AgreementExposed` | (triggers, investigation) | `investigation.system.ts`, `gossip.system.ts` | `agreementId`, `partyEntityIds[]`, `exposerEntityId?`, `areaId?` |
| `InvestigationRecorded` | `trigger.system.ts` (custom/declarative) | `investigation.system.ts` | `ruleId`, `sourceEventType`, `subjectEntityId?`, `areaId?` |
| `InvestigationStalled` | `investigation.system.ts` | `trigger.system.ts` | `turnsStalled` |
| `WorldEventFired` | `world_events.system.ts` | `gossip.system.ts`, `trigger.system.ts` | `entityId?` |
| `CoreValueViolated` | `personality.system.ts` | `trigger.system.ts` | `entityId`, `eventSummary` |
| `SiteMaterialized` | `map/site_materializer.ts` | (ledger) | `siteId`, `areaId`, `materializedCount` |
| `DeedWitnessed` | `reputation.system.ts` | `gossip.system.ts`, `trigger.system.ts` | `actorId`, `targetEntityId?`, `deedTags[]`, `severity`, `polarity`, `areaId`, `witnessIds[]`, `secretId?` |
| `SecretExposed` | `social/secrets_hooks.system.ts` | (gossip, triggers) | `secretId`, `subjectEntityId`, `exposerEntityId`, `deedTags[]` |
| `HookAcquired` | `social/secrets_hooks.system.ts` | (social system) | `hookId`, `holderEntityId`, `targetEntityId`, `strength`, `origin` |
| `MacroWorldTickSynced` | `macro/macro_world.system.ts` (`applyMacroTickBatchToGameState`) | `historicalLedger` | `fromTick`, `toTick`, `deltaCount` |

**Action, Item & Interaction Events**:

| Event Type | Emitting System(s) | Consuming System(s) | Key Payload Fields |
|------------|-------------------|---------------------|-------------------|
| `ApplyResolved` | `actions/action.registry.ts` (Apply intent), `systems/apply.system.ts` | `personality.system.ts`, `trigger.system.ts` | `entityId`, `verb`, `target`, `toolEntityId?` |
| `ApplyFailed` | `systems/apply.system.ts`, `rulesets/dnd35e/skills/dungeon_skill_verbs.ts` | (triggers, feedback) | `entityId`, `verb`, `target`, `toolEntityId?`, `reason` |
| `ReactionResolved` | `reaction.system.ts` | `trigger/player.ts`, `trigger/systemic_entity.ts` | `reactionId`, `verb`, `sourceId`, `target`, `whyMatched` |
| `ItemUsed` | `systems/effects.system.ts`, `trigger/player.ts` | `core/telemetry.ts` | `entityId`, `itemId` |
| `ItemEquipped` | `inventory/equipment_slots.ts` | (telemetry, triggers) | `entityId`, `itemId` |
| `ItemUnequipped` | `inventory/equipment_slots.ts` | (telemetry, triggers) | `entityId`, `itemId` |
| `ItemKill` | `rulesets/classic/classic_combat.ts` | (artifact promotion) | `entityId`, `itemId`, `targetEntityId` |
| `InventoryOverflow` | `inventory.system.ts` | (feedback, ledger) | `entityId`, `itemId`, `itemName`, `reason`, `x?`, `y?`, `z?` |
| `SayResolved` | `message.system.ts` | (dialogue, telemetry) | `entityId`, `message` |
| `DialogueSelected` | `actions/dialogue.actions.ts`, `core/input/modal_input.ts` | `core/auto_pause_signals.ts`, `dialogue.system.ts` | `dialogueId`, `optionId` |
| `TrapTriggered` | `trigger/systemic.ts` | `trigger.system.ts` | `entityId`, `triggerId`, `resetByEntityId?` |
| `TileEntered` | `movement_displacement.ts` | (triggers, exploration) | `entityId`, `x`, `y`, `tileTag` |
| `EntitySpotted` | `core/auto_pause_signals.ts` | (auto-pause, UI) | `entityId`, `x`, `y`, `isNemesis`, `tags[]` |
| `DebugTriggerTrace` | `trigger.system.ts` | (debug tooling) | `triggerId`, `triggeringEvent`, `executedConsequences[]`, `rejectionReason?` |

**Quest Events**:

| Event Type | Emitting System(s) | Consuming System(s) | Key Payload Fields |
|------------|-------------------|---------------------|-------------------|
| `QuestStageChanged` | `quest.system.ts` | (quest log UI, triggers) | `questId`, `objectiveId` |
| `QuestCompleted` | `quest.system.ts` | (triggers, ledger, endings) | `questId` |
| `QuestFailed` | `quest.system.ts` | (triggers, ledger, endings) | `questId` |

**Declared but never emitted** (reserved enum members — no `GameEventType.X` emit site exists in `src/`):

| Event Type | Intended Payload | Notes |
|------------|------------------|-------|
| `EntityMoved` | `entityId`, `x`, `y` | Reserved; movement currently has no ledger event |
| `EntityHealed` | `entityId`, `amount` | Reserved; healing is observable via HP projection only |
| `ItemPickedUp` | `entityId`, `itemId` | Reserved; pickup has no ledger event |
| `ItemDropped` | `entityId`, `itemId` | Reserved; drop has no ledger event |

---

## 4. Emergent Multi-Hop Indirect Chains

1. **The Decapitation Ripple**: Slaying an enemy captain in combat triggers `NemesisVacancy`, immediately raising merchant prices linked via `supplierHierarchyId` (`trade.ts`). In Tier 2/3, the death generates gossip rumors (`gossip.system.ts`), schedules or resolves successor promotions/rivalries (`nemesis_tracker.ts`, `rivalry.system.ts`), and — if the target held a scheme `AgreementComponent` — emits `SchemeNodeDisrupted`, leaving the conspiracy damaged or leaderless while dropping clues for the Investigation Board.
2. **Conspiracy to Encounter to Nemesis**: A mastermind's `Scheme` phase adds hazard tags and increases `DirectorBudgetComponent.budgetModifier` in a target area. On area entry or respawn, the Encounter Director spends that extra CR budget on harder encounters; prolonged fighting feeds `nemesis_tracker.ts` PIS scores, promoting surviving enemies into scarred nemeses who enter faction hierarchies and background rivalries.
3. **Ring 2 Macro Raid to Personal Breakdown & Early Gossip**: A Ring 2 faction raid burns a settlement in `world_sim.worker.ts`, queuing both a `site_burned` `MacroSiteDelta` and a `MacroRumorPayload`. Distant townsfolk can learn of the disaster via gossip before the player arrives; when the player enters the chunk or bound area, `site_materializer.ts` stamps charred ground, embers, and `smoke`, and spawns survivors bearing chronicle scars plus negative mood thoughts that can cascade into Mental Breaks (`ai.system.ts`) and `-2` D&D 3.5e combat/skill morale penalties.
4. **Meteorology to Thermodynamics to Colony Survival**: A Ring 2 `heatwave` or `blizzard` front shifts outdoor cellular ambient temperature (`temperature_physics.ts` via `markOutdoorRegionsTempDirtyForWeather`). Extreme heat can ignite flammable tiles into fire fields and `burnedTileId` tiles, while freezing or scorching cells drain actors' `comfort`/`shelter` meters (`needs.system.ts`), emit negative thoughts, and alter colonists' `laborBehavior` / survival priorities.
5. **Pre-Play Legends to Turn-1 Active Conflict**: Centuries simulated off-thread in `legends_worldgen.worker.ts` leave surviving heroes/raiders with mutual `rivalFigureIds` copied directly into `MemoryComponent.grudges`. Because `getFactionRelation` checks `grudges` before baseline faction alignment, historical rivals seeded onto Turn 1 already treat one another as `'hostile'` and carry authentic PIS/scars/ledger history into the live simulation.
6. **Pacing Governor Cross-System Coupling**: All global scripted consequences share `dramaTracker.globalBudget` and `activeCooldowns` (`pacing.system.ts`), meaning a major side-quest trigger can temporarily throttle unrelated scheme/world triggers via `fallbackConsequences` until budget regenerates or required foreshadowing knowledge tags are discovered.

> **⚠ Dormant in shipped content.** This chain is the one exception in this section: the `TriggerDefinition` / pacing / foreshadowing machinery it describes is implemented but **unused by every shipped campaign** (see §6). It is listed as an architectural capability, not as a live producer of emergent outcomes. The other five chains are author-independent and run in every session.

### Which Chains Are Genuinely Emergent?

Applying the author-independence test in §5, the six chains sort as follows:

| Chain | Author-independent? | Notes |
|-------|:---:|---|
| 1. Decapitation Ripple | **Yes** | Price, gossip, hierarchy, and investigation all read generic state. No author declared the connection. |
| 2. Conspiracy → Encounter → Nemesis | **Yes** | `PhaseBlock` mutations are authored per *scheme*, but the chain from scheme → director budget → PIS → rivalries is generic. |
| 3. Ring 2 Raid → Breakdown → Early Gossip | **Yes** | Macro deltas are simulation-generated; materialization and psychological cascade are generic. |
| 4. Meteorology → Thermodynamics → Colony | **Yes** | Purely generic. No author writes a heatwave's consequence. |
| 5. Pre-Play Legends → Turn-1 Conflict | **Yes** | `legends_simulator.ts` generates figures and grudge keys procedurally. |
| 6. Pacing Governor Coupling | **No** | Requires authored `TriggerDefinition`s. Dormant in shipped content. |

---

## 5. The Author-Independence Test

Sections 2–4 demonstrate that systems **couple**. Coupling is not the same thing as emergence. Before claiming emergent gameplay, each connection must be tested against four conditions:

| # | Condition | What it rules out |
|---|-----------|-------------------|
| **C1 — Author independence** | No author declared this connection. The consequence arises from generic systems reading shared state. | Scripted chains (`TriggerDefinition`s, quest scripts, authored events) |
| **C2 — Indirection** | The two systems never call each other. They couple through a shared substrate. | Direct call-site coupling (`death.system.ts` calling `quest.system.ts`) |
| **C3 — Unexpected composition** | The specific combination was not anticipated or designed. | Combinations a designer planned for |
| **C4 — Local coherence** | Every individual step is explainable from game rules. | Random noise, bugs, incoherent output |

**C1 is the gate, and it is measurable.** The right question about this engine is not "do systems couple?" (they demonstrably do) but **"how much of the cross-system consequence surface is authored?"**

### Measured Verdict: The Authored-Consequence Surface Is Empty

`TriggerDefinition` is the engine's scripted-consequence mechanism — `WHEN <eventType> THEN <consequence>` declared as campaign data, with optional `pacing` (`dramaCost`, `cooldownId`, `requiresSafeContext`), `foreshadowing` gates, and `fallbackConsequences`.

Counted across every shipped campaign:

| Campaign | Authored `TriggerDefinition`s |
|----------|:---:|
| `default` | 4 |
| `dnd35e-crypt` | 4 |
| `shroudgarde` | 1 |
| `megacampaign` | **0** |
| `realms-of-shroudgarde` | **0** |
| **Total** | **9** |

Their shape — one condition, one consequence, no plot:

```
trigger_drop_clue_on_death    eventType=EntityDied    conds=1  conseq=1
trigger_ambush_pacing_test     eventType=AreaEntered    conds=0  conseq=1   pacing=yes
fail_safe_barkeeper_death      eventType=EntityDied     conds=0  conseq=1
fail_safe_scholar_death        eventType=EntityDied     conds=0  conseq=1
```

Two of the four are named `fail_safe_*` (regression scaffolding) and `trigger_ambush_pacing_test` is a pacing fixture. These are demo/test data, not authored narrative.

The machinery that *would* constitute plot protection is fully implemented — `PacingSchema`, `ForeshadowingSchema`, `evaluatePacing()` returning `{ allowed: false, reason: 'insufficient_budget' | 'cooldown_active' | 'foreshadowing_missing' | 'unsafe_context' }`, and `TriggerTemplateSchema` for runtime templated trigger generation — and **no shipped campaign uses any of it**.

> **Conclusion: every cross-system consequence in the running game is engine-generic. There is no authored plot protecting the simulation from itself.**

This is the precondition that made *Dwarf Fortress*' Boatmurdered inevitable. Our engine is architecturally in the same regime: systems write to shared substrates, and whatever reads those substrates reacts, with no author veto.

### The Grudge Policy Layer (an under-reported emergence primitive)

`MemoryComponent.grudges` is `ReadonlyArray<string>` — an **open, untyped key list**, not a structured record. Observations add `attackerKey` (`reputation.system.ts`), `String(targetId)` on betrayal (`social_action_executor.ts`), and procedural `rivalFigureIds` from Legends seeding (`legends_simulator.ts`). Any subsystem may write a grudge key and any reader may interpret it, which makes grudges a genuinely open coupling substrate rather than a fixed schema.

What governs a grudge's effect is a three-layer resolvable policy (`systems/social/opinion_calculator.ts`):

1. **Console defaults** — `GRUDGE_OPINION_PENALTY = -50`, `GRUDGE_FORGIVENESS_OPINION_THRESHOLD = 25`, `DEFAULT_GRUDGE_ATTITUDE_STEP_MAP`
2. **Declarative campaign overrides** — `rules.social.grudgeOpinionPenalty`, `grudgeForgivenessThreshold`, `grudgeAttitudeStepMap`
3. **Active Cartridge `RulesetContract.resolveGrudgePolicy?`** — dynamic per-context overrides (e.g. `resolveDnD35eGrudgePolicy`)
4. Plus `STAT_TARGET_GRUDGE_OPINION_PENALTY` as a `StatModifier` target, so the penalty itself stacks

The `GRUDGE_FORGIVENESS_OPINION_THRESHOLD = 25` is the significant one: **reaching a permanent +25 opinion clears the grudge.** Grievance is therefore *reversible through sustained good treatment*, which is the one primitive in the engine that can run counter to the entire PIS/nemesis accumulation machine.

---

## 6. Benchmark: Cross-Game Emergence — *Dwarf Fortress* Folklore

This section tests our engine against the canonical reference class of emergent gameplay. Each anecdote is translated into its mechanical precondition, then tested against source.

### The Reference Anecdotes

**Why *Dwarf Fortress* is the benchmark.** It generated gaming's most famous emergent folklore because its historical generator and fortress physics run **without authored plot protection**. Its community folklore is useful here because each story is a *specific outcome*, not a system description — which is exactly the form our own documentation was missing.

*Sourcing note: these anecdotes come from community accounts and a 2019 Kotaku retrospective; the "dead drunken cats" bug is widely cited on Hacker News. They are player folklore, not verified engine behaviour, and are used here only as a qualitative benchmark for what "emergent" looks like in practice.*

- **Boatmurdered** — a *Something Awful* succession game in which players governed one save file a year apiece; the definitive tale of cascading administrative failure, opening with rampages of murderous elephants and ending in total destruction by magma and fire.
- **Bronzemurder** — a fell beast landed directly atop a manual water pump required to supply the settlement, forcing ordinary dwarves into a bloody battle just to keep water flowing.
- **Hamlet of Tyranny** — miners accidentally breached the lair of Ashmalice, an ancient fire demon credited with 500+ pre-historical kills; rather than abandoning the site, the surviving dwarves stayed to avenge their dead.
- **Archcrystal** — players breached a portal to Hell and, instead of sealing it, built a clear glass fortress *inside Hell* and lived there permanently.
- **The puppy boom** — failing to neuter male dogs during a starvation spiral caused an explosive puppy boom that severely lagged the game; the player solved the famine and the lag simultaneously by ordering the butcher to turn the puppies into dog-meat pies and puppy-leather armor.
- **Cacame Awemedinade Monípalóthi** — Legends mode revealed a dwarven fortress ruled by an elf despite traditional dwarf–elf hostility, with a generated backstory in which Cacame's wife was wounded and cannibalized by another elf during an elven war, driving him to renounce his kin, join the dwarves, and rise to King of the Mountainhomes.
- **Tholtig Cryptbrain** — a dwarven queen who killed 2,000+ beings in a genocidal war against elves, only to lose her entire family and fortress.
- **The "dead drunken cats" bug** — a bug-class anecdote, cited as shorthand for how deeply layered unintended interactions produce bizarre outcomes.

### Tested Against This Engine

| Benchmark scenario | Mechanically reachable? | Verified basis / blocking condition |
|---|:---:|---|
| Puppy boom → famine → dog-meat pies | **Yes — strongest** | `reproduction.system.ts` + `gestation_egg.system.ts`; `contraception_active` is **opt-in and never auto-applied** (0 refs in `src/`); `HungerComponent`/`satiation`; labor jobs `mining, chopping, hauling, building, harvesting, crafting, farming, ranching` + `workshop.system.ts` |
| Fire / magma destruction cascade | **Yes — strongest** | weather front → `markOutdoorRegionsTempDirtyForWeather` → `temperature_physics.ts` → `ignitionTempC` → `burnedTileId` + fire field → `needs.system.ts` shelter/comfort → mood tiers → thoughts → mental breaks → `ai.system.ts` intercept → morale DAG |
| Structural collapse from digging | Partial | `construction.system.ts` `sculptTerrainVoxel` → `resolveCaveInAroundVoxel` + entity gravity; mining is a job type — but no goal-criticality |
| Accidental breach → forced combat | Partial | `PhaseBlock` hazard tags + `DirectorBudgetComponent.budgetModifier` exist; missing the survival-stakes framing |
| Glass fortress in a lethal realm | Structurally yes | Construction is area-agnostic (no safety gating found); Ring 2 can materialize burned terrain, smoke, ember heat; but only **2 blueprints** (`stone_wall_blueprint`, `stone_floor_blueprint`) and **3 materials** (`stone`, `obsidian`, `chitin`) — and building is consequence-free |
| Fell beast on the water pump | **No** | **No thirst** (0 refs in `src/`); **no infrastructure nodes**; **no supply chains**. Fluid exists as *terrain physics*, not as a *survival dependency* — nothing built in the world is load-bearing |
| Dwarven defection after atrocity | **No** | No faction-allegiance mutation primitive exists (the only `renounce*` symbols, `renounceItemLegacyBond` and its `renounced` flag, sever a *wielder's bond to an item*, not allegiance); no procedural history generator |
| Dead drunken cats | N/A | Bug-class. Not assessable from source and not a design goal |

### The Single Highest-Leverage Gap

**Water-pump sabotage is the only gap that blocks three of eight scenarios at once.** It is the same root cause behind the fell-beast case, the breach case, and the reason Archcrystal is a curiosity rather than a decision: *consequence-free construction*.

Introducing one survival dependency that flows through a destructible infrastructure node would convert "build infrastructure" from an aesthetic act into a risk-bearing one, and simultaneously give mining, construction, and combat survival stakes. Note that `obsidian` — volcanic glass — already exists as a material.

---

## 7. Candidate Emergent Behaviors Unique to This Engine

These are possibilities this architecture specifically enables that *Dwarf Fortress* structurally **cannot** produce, because they require primitives it does not have. Reachability is marked honestly: **Ready** (primitives exist and couple), **Content** (primitives exist, needs authored content), **Primitive** (needs one new engine primitive).

### Information & evidence

**1. The market as an unwitting informant.** `utils/trade.ts` reads bilateral `getEffectiveStandingBetween`, `relationshipAxes` (`loyalty`/`fear`/`debt`/`resentment`), personality `greedy`/`generous`, `annoyedDuration`/`gratefulDuration`, *and* `hasTopTierVacancy(state, shop.supplierHierarchyId)` for `+HIERARCHY_VACANCY_MARKUP_PENALTY`. A price is therefore a readout of the social graph.

*Emergent consequence:* news arrives through the shop **before** gossip — a markup change tells you someone died in that hierarchy, and a merchant charging you more reveals a grudge they would never voice. Reconnaissance becomes obsolete because you cannot reach a town before the market knows. **Ready.** (Also: `NemesisVacancy` → `trade.ts` is already a documented chain in §4.)

**2. Objects that testify.** `item_legacy.system.ts` bonds items to wielders (`bondActorToItemLegacy`), ITEM_LEGACY rumors propagate provenance, and renouncing a bond does not erase it — `renounced: true` persists.

*Emergent consequence:* your inventory is an evidence locker you cannot easily dispose of. You can be implicated *by your gear*, and refusing a cursed inheritance is itself a recorded act. **Content.**

**3. Convicting the dead.** `targetMemorial` snapshots (8 files), `discoveredInsights` (3 files), and clue `implicatesEntityId`.

*Emergent consequence:* you can build a complete case against someone who has died. Combined with `NemesisCheatedDeath` → `rivalry_scheduler`, killing the suspect does not close the case — it converts it into a future scheduled duel carrying personal history. **Content.**

**4. Curiosity as a paced liability.** `evaluateForeshadowing` gates triggers on tags in player `MemoryComponent.knowledge`, and `dramaCost` delays firing until a dramatic moment.

*Emergent consequence:* investigating *enables* future targeting. The investigation board you build becomes the targeting mechanism; knowledge is a door you open for the world. **Primitive** (the gating exists; nothing uses it — see §6).

### Identity & perception

**5. Disguise as a liability amplifier.** `IdentityMaskComponent` suppresses the hostility step in `getFactionRelation`'s 5-tier precedence. But `grudges`, faction standings, and nemesis PIS all keep accumulating underneath.

*Emergent consequence:* if the mask unblows during a witnessed deed, every witness flips from friendly (`>= +50`) to hostile (`<= -50`) **with full stored grievance**, and `DEFAULT_GRUDGE_ATTITUDE_STEP_MAP` steps their attitude down further. Your cover became your worst enemy by letting you commit crimes under a friendly label. **Ready.**

**6. The NPC voice is a UI state.** Barks resolve dynamically from active semantic tags and traits — `social/procedural_dialogue.ts`, `social/deed_reaction.ts`, `reputation.system.ts`, `nemesis/nemesis_adaptation.ts`, `nemesis/nemesis_presentation.ts`, `feedback.system.ts`.

*Emergent consequence:* a single status effect or tag grant changes how the world *speaks* to you, and a combinatorial pool (nemesis + scarred + mental-break + owed-a-debt) yields a distinct utterance composed by subsystems that never coordinated. Dialogue without dialogue authors. **Ready.**

### Grievance & time

**7. The karma calendar.** Nemesis PIS is scored per-entity, per-faction (`factionEntityIds`), and per-area (`areaEntityIds`), with limbo `returnDelay`, `fillVacancy`, scars, and cheat-death. Rivalries are *scheduled* with `resolutionTurn`.

*Emergent consequence:* violence generates **scheduled future violence**, spaced by turns, and areas remember systematically. A massacre produces a personal multi-year storyline written entirely by playstyle; clearing an area creates an area-level nemesis pipeline that outlives the visit. **Ready** (this is the single most likely source of genuine folklore).

**8. Reconciliation against the machine.** `GRUDGE_FORGIVENESS_OPINION_THRESHOLD = 25` clears a grudge on a permanent +25 opinion, and the whole grudge policy is a three-layer overridable (Console defaults → `rules.social` → Cartridge `resolveGrudgePolicy`, plus `STAT_TARGET_GRUDGE_OPINION_PENALTY` as a stacking `StatModifier`).

*Emergent consequence:* this is the only primitive in the engine that can run **counter** to PIS accumulation. The player faces a genuine strategic fork — keep killing and harvest a karma calendar, or invest in sustained good treatment and un-make a nemesis. Also makes grudge behaviour a *cartridge-tunable* axis, so two rulesets can produce opposite social philosophies from identical inputs. **Ready.**

**9. Retroactive ambition failure.** `AmbitionComponent` carries failure conditions evaluated against late-game world state; `succession.system.ts` resolves household members, kin, and spouses across five world storages.

*Emergent consequence:* an ambition unlocked at hour two can invalidate at hour twenty with no notification — the player must notice their own obsolescence, and a household member they never met in another area may decide it. Emergent agency you cannot audit. **Content.**

### Corruption & consequence

**10. Paranoia loops from conspiracy involvement.** `compromiseScore` sits on `MemoryComponent` (`actor_components.types.ts`), `scheme.system.ts` adds `+10` per participating minion, and `scheme_recruitment.ts` gates on `> 50` for recruitment behaviour.

*Emergent consequence:* joining a scheme makes *your own people* discoverable, and `SchemeNodeDisrupted` implicates everyone who touched it including you. The player must reason — *should I silence my own minions?* — and silencing is itself another `DeedWitnessed`, feeding gossip, reputation, and possibly PIS. A spiral that starts with pragmatism. **Ready.**

**11. Apostasy propagates through the DAG.** `revokeModifiersByPathPrefix` plus slash-delimited `sourcePath` provenance plus the `DeityDefinition` registry, the *Elona/Elin* worship loop, and D&D patron enforcement.

*Emergent consequence:* losing standing strips *exactly* the modifiers that organization granted — domain powers, weapon focus, everything under that path prefix vanishes at once, and the player must diagnose the degraded arithmetic themselves. **Primitive** (the revocation reader exists; the standing-change writer does not).

**12. Demoralization as a combat strategy.** The D&D 3.5e DAG injects Layer B `+1`/`-2` morale modifiers from stress/thoughts, and `activeMentalBreak` sets `aiOverrideBehavior` + `aggroRadiusOverride`.

*Emergent consequence:* killing someone an enemy cares about makes them *mathematically* weaker, possibly charging the wrong target or not fighting at all. War crimes as tactics, unscripted, flowing psychology → combat math. **Ready.**

### Also worth tracking

**13. Two resource chains, one shape.** The food chain (`hunger` ↔ reproduction ↔ butchering) and the construction chain (`mining`/`chopping` ↔ shelter need) are structurally similar but independent. Over-populate → famine. Over-mine → no materials → no shelter → mood crash. The player must diagnose *which* chain broke, and the symptom (mood crash) is identical. **Ready.**

---

## 8. Observed Architectural Gaps & Remaining Considerations

Audit of the cross-system links above resolved the unified reputation loop and declarative thought catalog (`reputation.system.ts`, `getEffectiveStandingBetween`, standing-aware `getFactionRelation`, and `resolveConfiguredThought`), leaving two deliberate architectural boundaries:

1. **One-Way Decoupling Between Ring 2 Macro Events and Schemes/Rivalries**: Ring 2 raids/conquests do not spawn `PendingRivalry` duels or weaken `SchemeComponent` strength directly; Ring 2 → Ring 1 coupling runs via direct `pendingRumors` injection, site materialization (`site_materializer.ts`), `areaMutations` (`DirectorBudgetComponent.budgetModifier` and area `TagsComponent`), outdoor weather fronts, and `historicalLedger` entries.
2. **Implicit Same-Tick Cadence Ordering**: On player turn start, `runActorTurnStart` (`src/systems/lifecycle.system.ts`) runs `processTier2LocalCadence` before `processTier3GlobalCadence` (`Nemesis -> Rivalry -> WorldEvents -> MacroSync`). Consequently, `GameState.events` emitted by Tier 3 wait until the player's next `applyIntentWithCost` pass to be queued by `gossip.system.ts`/`knowledge.system.ts`, while Ring 2 macro rumors appended directly to `state.pendingRumors` by `applyMacroTickBatchToGameState` wait for the next `LOCAL_NARRATIVE_TICK_INTERVAL` (10-turn) `tickPendingRumors` tick (in addition to async Web Worker batch latency in browser mode).

The author-independence audit (§5) and the cross-game benchmark (§6) surfaced three further gaps, ranked by leverage:

3. **No survival-critical infrastructure dependency** *(highest leverage — see §6)*. Fluid simulation exists as *terrain physics*, but there is no thirst, no infrastructure node whose destruction matters, and no supply chain. Consequently nothing the player builds is load-bearing for survival, which is why construction is unrestricted, why breaches are merely inconvenient, and why a "glass fortress in Hell" is a curiosity rather than a decision. Three of eight benchmark scenarios are blocked by this single gap.
4. **No faction-allegiance mutation primitive.** Grievance can be *perceived* (grudges override baseline alignment in `getFactionRelation`) but allegiance cannot be *changed*. The grudge policy layer (§5) makes reversal possible for relationships; the same is not true for membership. This is the receiving end of a *Dwarf Fortress* Cacame-class outcome without the causing end.
5. **Dormant scripted-consequence machinery.** `TriggerDefinition`, `PacingSchema`, `ForeshadowingSchema`, `fallbackConsequences`, and `TriggerTemplateSchema` are fully implemented and entirely unused. This is currently a *virtue* for emergence (§5), but it means the "curiosity as a paced liability" and "foreshadowing-gated ambush" candidate behaviors (§7) have no content to exercise them, and any future campaign that authors triggers will begin eroding the C1 surface measured in §5.

### Recommended Sequencing

1. **Documentation first (hours).** Convert the six chains in §4 and the candidates in §7 into written scenarios — each with a specific opening circumstance, the chain of reasoning the player must perform, and the unexpected outcome. This verifies the document can faithfully *describe* emergence before more is added.
2. **Then the water/infrastructure primitive.** The single architectural change that most raises cross-game emergence potential (§6).
3. **Then faction-allegiance mutation**, which propagates through existing rivalry, nemesis, gossip, and trade substrates with no new substrate.
4. **Widen the construction vocabulary after step 2, not before** — more blueprints without survival dependencies only add consequence-free decoration.
