# Phase 2 — Implementation Plan: Milestone 219 (Wave 219A — Tier-1 Console Extensibility, Corpus Blockers & Verification Suite)

*Target Milestone:* [`docs/MILESTONES.md`](MILESTONES.md#L2896-L2904) — Milestone 219 (Wave 219A: `67` of `118` gaps; remaining `51` Console-internal gaps scoped to Wave 219B)  
*Research Baseline:* [`docs/research_notes.md`](research_notes.md)  
*Confirmed Policies:*
1. **Scope:** Batch 13 (`14` gaps) + Task 219.1 (`2` gaps) + Remaining canonical corpus blockers (`8` gaps across Batches 12 & 14) + all `43` Batch 16 live-pipeline verification suites = **`67` gaps**.
2. **Save Versioning Policy:** **Strict version rejection** for unversioned `SerializedStreamingWorldState` / world chunks and unversioned `DeceasedActorArchiveRecord` snapshots (zero silent legacy coercion).
3. **Architecture Policy:** Zero `any`, `exactOptionalPropertyTypes: true` honored via conditional spread, downward-only dependencies verified with `bun run lint:arch`, and deterministic RNG (`src/core/rng.ts`) + world-clock turns.

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

| Generalized Primitive | Concrete Reuse Contract | Explicit Non-Goals | Still Valid at Code Level? |
| :--- | :--- | :--- | :--- |
| **`resolveMergedVocabulary<T>` (`src/utils/vocabulary_registry.ts`)** | `resolveMergedVocabulary<T>(baseline: Readonly<Record<string, T>>, campaignEntries?: Readonly<Record<string, T>>): Readonly<Record<string, T>>` — deterministic shallow-merge where campaign entries extend or tune Console defaults. | Never mutates baseline constants; never executes arbitrary dynamic code strings (`eval`). | **Yes** — shared across 6 open vocabularies (`commandAuthorityDomains`, `gambitConditions`/`Actions`, `farmingVerbs`, `husbandryVerbs`, `settlementRoles`, `settlementPolicies`). |
| **Strict Envelope & Archive Guard (`src/core/save.ts`, `src/map/world_chunk.ts`, `src/systems/deceased_archive.system.ts`)** | Stamps `CURRENT_STREAMING_WORLD_SCHEMA_VERSION` and `CURRENT_ARCHIVE_SCHEMA_VERSION`; throws `IncompatibleSaveVersionError` / returns structured `{ ok: false, reason }` when missing or outside `[MIN, CURRENT]`; uses exhaustive `Record<ComponentType, 'archive' \| 'omit_transient'>`. | Per user decision: **zero auto-migration for unversioned payloads**; no silent best-effort coercion. | **Yes** — catches layout drift and component leaks at the compile/load boundary. |
| **Acyclic Consequence & Clergy Dispatch (`src/systems/trigger/consequence_executor.ts` & `src/systems/religion/clergy_rites.ts`)** | Splits raw consequence execution (`executeConsequenceAction`) out from trigger orchestration (`trigger.system.ts`) and isolates clergy eligibility (`canActorOfficiateRite`) so `religion.system.ts`, `dialogue.system.ts`, and `trigger/social_consequences.ts` share one acyclic flow. | Does **not** interpret D&D alignment/domain math in Console; delegates Cartridge-specific overrides to optional `RulesetContract` hooks. | **Yes** — breaks the latent `religion <-> trigger` runtime cycle (`lint:arch` clean). |
| **`displaceEntitiesTransaction` (`src/systems/movement_displacement.ts`)** | `displaceEntitiesTransaction(state, requests: ReadonlyArray<MultiEntityMoveRequest>, context): DisplacementResult` computes union of origin footprints to ignore, checks symmetric destination occupancy + immovability, and commits via `withEcsBatchState`. | Does **not** roll saving throws, spell resistance, or provoke opportunity checks inline beyond caller-supplied `DisplacementContext`. | **Yes** — preserves `DisplacementResult` and cleanly generalizes single-entity displacement. |
| **Console Vitality Lifecycle & Enriched `EntityDiedEvent` (`src/systems/death.system.ts`)** | Replaces immediate death-strip with `VitalityComponent` (`'alive' \| 'dying' \| 'stable' \| 'dead'`) and emits a single enriched `EntityDiedEvent` (`causeOfDeath`, `xpGranted`, `interaction`) alongside one-pass corpse spawn, deceased archive, XP grant, and social memorial recording. | Does **not** hardcode D&D `-10 HP` or `CON` stabilization DC formulas; ruleset hook defines downed thresholds and stabilization outcome. | **Yes** — eliminates ad-hoc hand-offs and prevents double death/archive triggers. |
| **`ActivationBudgetComponent` & `spawn_actor_link` Item Effect (`src/systems/effects.system.ts`)** | `ActivationBudgetState` keyed by `{ budgetKey, remainingUses, nextResetTurn }` driven by world-clock turns (`per_turn`, `per_day`, `per_week`, `custom_turns`); item effect `spawn_actor_link` spawns/binds via `ControllerLinkComponent` with optional `replaceExisting`. | Zero `Date.now()` checks; zero hardcoded D&D item/figurine IDs. | **Yes** — unifies items, relics, wands, and class daily uses. |
| **Derived Incoming Social-Edge Index (`src/systems/social/social_graph.system.ts`)** | WeakMap index keyed by `state.components` (invalidated naturally by immutable ECS updates) providing O(1) `getIncomingSocialEdges(state, targetId)`. | Never serializes redundant incoming edges into save files. | **Yes** — zero save-bloat, zero component mutation leaks, deterministic across reloads. |

---

## 2. SPOC & Reuse Table (Including Step 1 Ordering & Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Old-Brain Eviction / Bypass Prevented |
| :--- | :--- | :--- | :--- |
| **Open Vocabulary Merge** | **Create (Step 1):** `resolveMergedVocabulary` (`src/utils/vocabulary_registry.ts`) | Authority domains, gambits, farming, husbandry, civic roles, economy policies, editor schema dropdowns | Eliminates 6 duplicate `if/switch` fallback tables and closed TypeScript unions |
| **Chunk & Archive Version Gate** | **Extend:** `assertVersionRange` / `IncompatibleSaveVersionError` (`src/core/save.ts`, `src/map/world_chunk.ts`, `src/systems/deceased_archive.system.ts`) | `serializeStreamingWorldState`, `rehydrateStreamingWorldAsync`, `deserializeWorldChunkFromBuffer`, `archiveDeceasedActor`, `restoreDeceasedActorToWorld` | Evicts unversioned chunk envelope reads and manual 7-item `TRANSIENT_EXCLUDED_COMPONENTS` `Set` |
| **Clergy Rite Eligibility** | **Create (Step 1):** `canActorOfficiateRite` (`src/systems/religion/clergy_rites.ts`) | `performClergyAtonementRite`, `dialogue.system.ts`, `procedural_dialogue.ts`, `trigger/social_consequences.ts` | Evicts hardcoded `CLERGY_OCCUPATIONS` / role-tag sets in `procedural_dialogue.ts` |
| **Religious Consequence Dispatch** | **Create (Step 1) + Consolidate:** `consequence_executor.ts` (`executeConsequenceAction`) | `trigger.system.ts#applyConsequence`, `religion.system.ts` prayer/wrath/rebuke resolution | **Evicts private 3-case consequence switch inside `religion.system.ts`** |
| **Deity Tenet Precedence** | **Consolidate:** `resolveCanonicalDeityTenets` (`src/systems/religion.system.ts`) + validator ambiguity check | `evaluateDeedAgainstActorReligion`, `campaign.validator.ts` | Evicts silent merge across 4 competing sources and hardcoded fallback deed tags |
| **Settlement Roles & Economy** | **Extend:** `assignSettlementRole`, `resolveEffectiveSettlementPolicyProfile` (`src/systems/labor/`) | `settlement.system.ts`, `settlement_hubs.ts`, `settlement_economy.system.ts`, `save.ts#collectColonyStateRefs`, `trigger/social_consequences.ts` | Evicts `'shopkeeper' \| 'innkeeper'` closed union and hardcoded constants in `settlement_economy.system.ts` |
| **Item Use Calendar & Summon Link** | **Extend:** `consumeActivationBudget` / `refreshActivationBudgets` & `applyItemEffect` (`src/systems/effects.system.ts`) | `processUseItemIntent`, `processUseAbilityIntent`, turn-start clock tick | Evicts ad-hoc charge decrements for calendar-paced items |
| **Natural Healing & Bleed** | **Create:** `processNaturalHealingAndBleedTick` (`src/systems/healing.system.ts`) wired into actor maintenance + rest | Turn-end tick, `executeWatchChunkedBulkRest`, item/status healing modifiers | Centralizes bleed + wound healing rather than scattering into combat/rest separately |
| **Atomic Multi-Entity Move** | **Extend:** `displaceEntitiesTransaction` (`src/systems/movement_displacement.ts`) | Swaps, transposition spells, formation shuffles | Prevents multi-step sequential `displaceEntityStep` partial failures |
| **Dying / Stabilization / Death** | **Extend:** `processDyingAndStabilizationTick` & `processDeathSystem` (`src/systems/death.system.ts`) | `processDeathSystem`, damage resolution, turn-end bleed/stabilization, corpse/archive/XP consumers | Single-pass enriched `EntityDiedEvent` + guarded death/archive execution |
| **Inventory Capacity & Encumbrance** | **Extend:** `evaluateInventoryCapacity` (`src/systems/inventory.system.ts`) | `processPickUpIntent`, `executeBuyItem`, inventory grant helpers, `UIInventoryModel` projection | Unifies item-count (`carryBonus`) and weight capacity into one canonical source |
| **Incoming Social Edges** | **Extend:** `getIncomingSocialEdges` (`src/systems/social/social_graph.system.ts`) | Witness lookups, attitude target queries, orphan/death pruning | Evicts whole-world `SocialGraphComponent` linear scans |
| **Global Trigger Ordering** | **Extend:** `sortTriggersByDependencyAndPriority` & `custom_predicate` dispatch (`src/systems/trigger.system.ts`) | `processGlobalTriggers`, `evaluateCondition`, `applyConsequence` | Evicts array-order `startIdx` assumption that caused order-dependent trigger bugs |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| Adding authority domains & gambits | Expanding `CommandAuthorityDomain`, `GambitConditionId`, `GambitActionId` unions | `CampaignDataSchema.commandDomains`, `CampaignDataSchema.gambitVocabulary` + string registry validation | **Yes** |
| Adding crop or livestock verbs | Adding switch cases to `farming.system.ts` / `pasture.system.ts` | `CampaignDataSchema.farmingVerbs` & `CampaignDataSchema.husbandryVerbs` + generic watermark record `verbCooldowns` | **Yes** |
| Adding civic roles & tax policies | Extending `'shopkeeper' \| 'innkeeper'` union & editing constants | `CampaignDataSchema.settlementRoles` + `SettlementPolicyDefinitionSchema.economy` (`taxRate`, `delinquencyCycleLimit`, `shopMarkupMultiplier`, `delegatedRevenueRequirements`) | **Yes** |
| Custom clergy rules & deity tenets | Editing `isActorClergy` arrays or ignoring conflicting `deityTenets` | `ReligionRulesConfigSchema.clergyEligibility` (`requiredOccupationIds`, `requiredRoleTags`, `requiredTags`) + strict `DeityDefinitionSchema` single source | **Yes** |
| Calendar item budgets & summoning | Item ID special cases or custom charge flags | `ItemDefinitionSchema.activationBudget` (`maxUses`, `periodKind`, `periodTurns`, `budgetKey`) + `ItemEffectDefinitionSchema` `'spawn_actor_link'` variant | **Yes** |
| Natural healing, bleed & wound closure | Hardcoding *Periapt* item IDs | `WoundComponent` (`bleedInstances[]`, `lastNaturalHealTurn`) + declarative modifier keys (`natural_healing_multiplier`, `negate_bleed`) | **Yes** |
| Sand/ash terrain & aboard-vessel tags | Checking tile IDs or area name substrings | `TileDefinitionSchema.surfaceLayer` (`material`, `depthInches`) & `AreaDefinitionSchema.vesselContext` (`aboardVessel`, `vesselType`) projected into semantic tags | **Yes** |
| Breath, disguise, stance, predicates | Hardcoding constants `20`, `999`, `100`, `4`, or closed stance unions | `RulesConfigSchema.breath`, `RulesConfigSchema.disguise`, `CampaignDataSchema.stanceGroups`, `TacticalDoctrineSchema`, & `TriggerDefinitionSchema.priority` / `dependsOn` | **Yes** |

---

## 4. Detailed Execution Tracks (`67 / 67` Wave 219A Gaps)

### Track A — Strict Chunk & Archive Schema Versioning (`2` Gaps · Task 219.1)
**Targeted Gaps:**
- [x] `console:world-chunk-schema-versioning-and-migration`
- [x] `console:archive-schema-versioned-restore-validation`

**Concrete Interfaces & Plan:**
1. **`src/types/world-chunk.types.ts`, `src/map/world_chunk.ts`, `src/core/chunk_store.ts`, `src/core/save.ts`:**
   - Export `CURRENT_STREAMING_WORLD_SCHEMA_VERSION = 1` and add `readonly streamingWorldSchemaVersion: number` to `SerializedStreamingWorldState`.
   - In `deserializeWorldChunkFromBuffer`, validate magic/version explicitly via a deterministic `WORLD_CHUNK_MIGRATIONS` dispatch table for explicit supported legacy binary versions while strictly throwing `IncompatibleSaveVersionError` on corrupted headers, truncated plane lengths, or mismatched binary versions.
   - In `rehydrateStreamingWorldAsync` and `deserializeGameState`: if `streamingWorld.streamingWorldSchemaVersion === undefined` or outside `[MIN_SUPPORTED_STREAMING_WORLD_SCHEMA_VERSION, CURRENT_STREAMING_WORLD_SCHEMA_VERSION]`, **reject immediately** with `IncompatibleSaveVersionError` (honoring Confirmed Decision 2: zero silent coercion of unversioned envelopes).
2. **`src/types/game-state.types.ts` & `src/systems/deceased_archive.system.ts`:**
   - Export `CURRENT_ARCHIVE_SCHEMA_VERSION = 1` and add `readonly archiveSchemaVersion: number` to `DeceasedActorArchiveRecord`.
   - Replace `TRANSIENT_EXCLUDED_COMPONENTS: ReadonlySet<ComponentType>` with an exhaustive policy table:
     ```ts
     export type ComponentArchivePolicyAction = 'archive' | 'omit_transient';

     export const COMPONENT_ARCHIVE_POLICY = {
       [ComponentType.Actor]: 'omit_transient',
       [ComponentType.AI]: 'omit_transient',
       // ...every ComponentType member explicitly mapped so TS errors on omission
     } as const satisfies Readonly<Record<ComponentType, ComponentArchivePolicyAction>>;
     ```
   - In `restoreDeceasedActorToWorld(state, archivedEntityId)`: validate `record.archiveSchemaVersion` strictly against `CURRENT_ARCHIVE_SCHEMA_VERSION`, reject unversioned/mismatched records with a typed failure result (`{ ok: false, reason, restoredEntityId: undefined }` or explicit version error depending on existing return contract), and verify every restored component entry validates cleanly against current campaign template/tag schemas before hydrating ECS state.
   - Update existing save/chunk/archive fixtures in tests to include stamped version fields and add negative unversioned-rejection tests.

---

### Track B — Open Living-World Vocabularies & Settlement Economy (`6` Gaps · Batch 13)
**Targeted Gaps:**
- [x] `console:command-authority-domain-taxonomy-extensibility`
- [x] `console:companion-gambit-vocabulary-extensibility`
- [x] `console:farming-verb-vocabulary-extensibility`
- [x] `console:husbandry-verb-vocabulary-extensibility`
- [x] `console:settlement-role-vocabulary-extensibility`
- [x] `console:settlement-economy-policy-authorability`

**Concrete Interfaces & Plan:**
1. **Shared Step 1 Helper (`src/utils/vocabulary_registry.ts`):**
   - Provide `resolveMergedVocabulary<T>(baseline, campaignMap)` and `validateOpenVocabularyRef(id, mergedRegistry)` so all 6 vocabularies share one clean extension and editor-dropdown source.
2. **Command Authority & Gambits (`src/types/command_authority.types.ts`, `src/types/campaign/meta.ts`, `src/systems/companion_commands.system.ts`):**
   - Keep `DEFAULT_COMMAND_AUTHORITY_DOMAINS = ['battle', 'work', 'schedule', 'mount'] as const`, widen `CommandAuthorityDomain = string`, and add `CommandAuthorityDomainDefinitionSchema` + `CampaignDataSchema.commandDomains`.
   - Update `evaluateCommandAuthorityMatrix` and `resolveActorCommandAuthorityProfile` to iterate all resolved baseline + campaign domains dynamically.
   - Widen `GambitConditionId = string` and `GambitActionId = string`; register default Console gambits in `BASELINE_GAMBIT_VOCABULARY` plus `CampaignDataSchema.gambitVocabulary` (and optional cartridge hooks via `RulesetContract.resolveCustomGambit`).
   - Update `upsertCompanionGambitRule` and campaign validators to validate both `conditionId` and `actionId` against the merged vocabulary and reject unknown IDs with a structured error.
3. **Farming & Husbandry Open Verbs (`src/types/campaign/settlement.ts`, `src/constants/verbs.constants.ts`, `src/systems/apply.system.ts`, `src/systems/labor/farming.system.ts`, `src/systems/labor/pasture.system.ts`):**
   - Add `FarmingVerbDefinitionSchema` (`id`, `label`, `actionCost`, `reachTiles`, `requiresTilled?`, `requiresPlanted?`, `moistureDelta?`, `weedDelta?`, `growthDelta?`, `yieldHarvest?`, `statusApplied?`, `customTriggerEventId?`) and `HusbandryVerbDefinitionSchema` (`id`, `label`, `actionCost`, `cooldownTurns`, `requiredSpeciesTags?`, `hungerRestore?`, `qualityDelta?`, `yieldItemId?`, `statusApplied?`).
   - Register shipped defaults (`till`, `sow`, `water`, `tend`, `harvest_crop`, `clear_weed`, `feed`, `milk`, `shear`, `collect_egg`) in baseline maps; merge with `campaign.farmingVerbs` and `campaign.husbandryVerbs`.
   - Extend `CropPlotState` and creature husbandry state with generic `verbWatermarks?: Readonly<Record<string, number>>` so custom verbs track per-verb readiness/cooldowns cleanly without new fields.
   - Route `TOUCH_INTERACTION_VERBS` / verb discovery in `apply.system.ts` dynamically through `getValidFarmingVerbsForTile` and `getValidHusbandryVerbsForEntity` so campaign-added farming/husbandry verbs become interactive without editing `.ts` files.
4. **Settlement Civic Roles & Economy Policies (`src/types/colony.types.ts`, `src/types/campaign/settlement.ts`, `src/systems/labor/settlement.system.ts`, `src/systems/labor/settlement_hubs.ts`, `src/systems/labor/settlement_economy.system.ts`, `src/systems/labor/settlement_policy.system.ts`, `src/core/save.ts`):**
   - Add `SettlementRoleDefinitionSchema` (`id`, `label`, `authorityRequirement?`, `dialoguePrompt?`, `dialogueGreeting?`, `delegatedCommerceWeight?`, `requiredTags?`, `requiredOccupationIds?`) + `CampaignDataSchema.settlementRoles` seeded with `'shopkeeper'` & `'innkeeper'`.
   - Extend `SettlementSiteState` with `assignedRoles?: Readonly<Record<string, ReadonlyArray<EntityId>>>` (keeping `assignedShopkeeperIds` / `assignedInnkeeperIds` synchronized automatically via helper setter/getter for backward save & test compatibility, and updating `collectColonyStateRefs` in `save.ts` to traverse `assignedRoles`).
   - Update `settlement_hubs.ts` to construct hub dialogue choices dynamically from active `settlementRoles` rather than hardcoding 2 branches.
   - Extend `SettlementPolicyDefinitionSchema` with optional `economy?: { taxRatePct?: number; taxCycleDays?: number; delinquencyGraceCycles?: number; shopMarkupMultiplier?: number; delegatedRevenueBaseMultiplier?: number; delegatedSkillRequirements?: ReadonlyArray<{ skillId: string; minModifier: number; bonusPerPoint: number }> }` — falling back to `settlement.constants.ts` defaults when omitted, and replacing raw `settlement_economy.system.ts` constant reads.

---

### Track C — Religion Unification, Item Lifecycle, Healing/Bleed & Environment Context Tags (`8` Gaps · Batch 13)
**Targeted Gaps:**
- [x] `console:religion-clergy-rite-eligibility`
- [x] `console:religion-consequence-action-coverage`
- [x] `console:religion-deity-tenet-source-unification`
- [x] `console:item-activation-use-budget-calendar`
- [x] `console:item-triggered-actor-composition-path`
- [x] `console:natural-healing-rate-and-bleed-wounds`
- [x] `console:terrain-surface-layer-tags`
- [x] `console:vessel-location-context-tags`

**Concrete Interfaces & Plan:**
1. **Religion Unification (`src/systems/trigger/consequence_executor.ts`, `src/systems/religion/clergy_rites.ts`, `src/systems/religion.system.ts`, `src/systems/social/procedural_dialogue.ts`, `src/systems/dialogue.system.ts`, `src/systems/trigger/social_consequences.ts`, `src/types/campaign/social.ts`, `src/types/campaign/meta.ts`):**
   - **Step 1 (Acyclic Refactor):** Extract `executeConsequenceAction(state, consequence, context)` from `trigger.system.ts` into `src/systems/trigger/consequence_executor.ts`, and move canonical `canActorOfficiateRite(state, officiantId, deityId)` into `src/systems/religion/clergy_rites.ts`.
   - **Clergy Eligibility (`ReligionRulesConfigSchema.clergyEligibility`):** Add `clergyEligibility?: { requiredRoleTags?: string[]; requiredOccupationIds?: string[]; requiredEntityTags?: string[]; minPatronFavor?: number }` defaulting cleanly to baseline clergy occupations/tags; route `performClergyAtonementRite`, `procedural_dialogue.ts#isActorClergy`, `dialogue.system.ts`, and `trigger/social_consequences.ts#perform_atonement` through `canActorOfficiateRite` (plus optional `ruleset.canActorOfficiateRite` hook).
   - **Consequence Coverage:** Replace the 3-case switch in `religion.system.ts` with `executeConsequenceAction`, passing `{ targetEntityId, nonlethalFloorHp }` so nonlethal divine rebukes cap damage at `>= 1 HP` when marked nonlethal while lethal strikes follow normal damage. Add campaign loader/validator check rejecting unknown/unsupported religious consequence types.
   - **Deity Tenet Single Source:** Consolidate `evaluateDeedAgainstActorReligion` onto `resolveCanonicalDeityTenets(campaign, deityId)`. Provide a deterministic one-pass adapter for legacy `campaign.rules.religion.deityTenets` when `campaign.deities[deityId]` omits tenets, remove hardcoded fallback deed-tag lists, and reject ambiguous/duplicate deity declarations in campaign validation.
2. **Item Activation Calendar & Composition (`src/types/campaign/item.ts`, `src/types/components/item_components.types.ts`, `src/systems/effects.system.ts`):**
   - Add `ActivationBudgetSchema`:
     ```ts
     export const ActivationBudgetSchema = z.object({
       budgetKey: z.string().min(1),
       maxUses: z.number().int().positive(),
       periodKind: z.enum(['turn', 'day', 'week', 'custom_turns']),
       customTurns: z.number().int().positive().optional(),
     });
     ```
   - Track remaining budget & `nextResetTurn` cleanly on `ItemComponent.activationBudgetState` (for items) or `ResourcePoolComponent` / entity budget map (for `use_ability` / `AbilityDefinition`), resetting deterministically from `state.globalTurn` & `worldClock` turns per day/week. Reject over-budget activations with a surfaced diagnostic reason.
   - Extend `ItemEffectDefinitionSchema` with `'spawn_actor_link'` variant (`templateId`, `serviceDurationTurns?`, `replaceExistingActive?`, `requiresControlContest?`, `controllerTag?`) handled inside `applyItemEffect`: spawns/links actor with `ControllerLinkComponent`, optionally calls `ruleset.resolveActorControlContest`, and enforces one-at-a-time release/despawn cleanly when `replaceExistingActive` is true.
3. **Natural Healing Rate & Bleed Wounds (`src/types/components/actor_components.types.ts`, `src/systems/healing.system.ts`, `src/core/ecs/ecs_lifecycle.ts`, `src/systems/rest.system.ts`):**
   - Add optional `WoundComponent` (`type: ComponentType.Wound`, `readonly bleedWounds: ReadonlyArray<{ id: string; damagePerTick: number; intervalTurns: number; remainingTurns: number; sourcePath: string }>`, `readonly lastNaturalHealTurn: number`) + declarative actor modifier keys `natural_healing_multiplier` and `negate_bleed` (plus `naturalHealAmount` / `naturalHealIntervalTurns` on `RulesConfigSchema.vitality`).
   - Add `processNaturalHealingAndBleedTick(state, actorId, elapsedTurns)` called during turn-end and rest progression: skips bleed damage when `negate_bleed` is active, applies natural healing scaled by `natural_healing_multiplier` (e.g., `2x` for *Periapt of Wound Closure*), and decrements/expires temporary bleed wounds cleanly.
4. **Terrain Surface Layers & Vessel Context Tags (`src/types/campaign/world.ts`, `src/types/ruleset.types.ts`, `src/core/ecs/ecs_tags.ts`, `src/rulesets/dnd35e/semantic_tags.ts`):**
   - Extend `TileDefinitionSchema` (and/or map zone metadata) with `surfaceLayer?: { material: string; minDepthInches?: number }` and `AreaDefinitionSchema` / zone overrides with `vesselContext?: { aboardVessel: boolean; vesselType?: string }`.
   - Project `surface:<material>`, `surface_depth:<tier>` (e.g., `surface:sand`, `surface:ash`, `surface_min_depth:1`), and `context:aboard_vessel` (`vessel_type:<type>`) deterministically through `collectEntityEnvironmentSemanticTags` in Console tag projection and surface into D&D semantic tag context checks.

---

### Track D — Corpus-Blocking Simulation Kernels & Batch 12 Schemas (`8` Gaps · Batches 12 & 14)
**Targeted Gaps:**
- [x] `console:multi-entity-displacement-transaction`
- [x] `console:dying-and-stabilization-state`
- [x] `console:inventory-capacity-encumbrance-parity`
- [x] `console:incoming-social-edge-query`
- [x] `console:declarative-breath-configuration`
- [x] `console:declarative-condition-predicate-registry`
- [x] `console:declarative-stance-and-doctrine-schema`
- [x] `console:declarative-disguise-modifier-hooks`

**Concrete Interfaces & Plan:**
1. **`displaceEntitiesTransaction` (`src/systems/movement_displacement.ts`):**
   - Accept `requests: ReadonlyArray<{ entityId: EntityId; destX: number; destY: number; destZ?: number }>`.
   - Compute `ignoredFootprintEntityIds = new Set(requests.map(r => r.entityId))`.
   - Validate all participants are movable, in bounds, passable, and neither colliding with external occupants nor colliding with each other's final destination footprints.
   - If any check fails, return `{ state, moved: false, ... }` untouched; on success, commit all updated `PositionComponent`s inside one `withEcsBatchState` transaction so `spatialIndex` stays atomic.
2. **Dying / Stabilization / Unified Death Payload (`src/types/components/actor_components.types.ts`, `src/types/events.types.ts`, `src/systems/death.system.ts`, `src/types/ruleset.types.ts`):**
   - Add `VitalityState = 'alive' | 'dying' | 'stable' | 'dead'` tracking on `FighterComponent.vitalityState`, updating damage resolution so reaching `<= 0 HP` (above ruleset instant-death floor) enters `'dying'` or `'stable'` via `ruleset.evaluateActorDownedState` rather than stripping immediately.
   - Add turn-end dying progression (calling `ruleset.evaluateStabilizationCheck`, losing HP if unstable until reaching ruleset death threshold, transitioning to `DeathComponent`).
   - Emit an enriched `EntityDiedEvent` (`causeOfDeath`, `xpGranted`, `interaction`) built once in `processDeathSystem` alongside single-pass `spawnCorpseForSlainEntity`, `archiveDeceasedActor`, `recordSocialTargetDeath`, and `grantXp`. Ensure save/load round-trips preserve dying/stable state identically.
3. **Inventory Capacity & Encumbrance Parity (`src/systems/inventory.system.ts`, `src/systems/shop.system.ts`, UI `UIInventoryModel` projection):**
   - Add `evaluateInventoryCapacity(state, entityId, incomingItem?: { itemDelta?: number; weightDeltaLbs?: number })` checking both slot limit (`getEffectiveCapacity`, preserving `equippable.carryBonus`) and declarative weight limit/encumbrance lock from the active ruleset/campaign capacity rule. Route pickup, buy, inventory grant, and UI `UIInventoryModel` limits through this single SPOC.
4. **Incoming Social-Edge Query (`src/systems/social/social_graph.system.ts`):**
   - Maintain a deterministic `WeakMap<GameState, ReadonlyMap<EntityId, ReadonlyArray<IncomingSocialEdgeRecord>>>` index rebuilt lazily per immutable `GameState` across all 5 world storage buckets via `forEachWorldEntity`. Export `getIncomingSocialEdges(state, targetId)` and route `hasAnySocialGraphReferenceTo` through it.
5. **4 Batch 12 Declarative Schemas:**
   - **Breath Config (`src/types/campaign/meta.ts`, `src/systems/breath.system.ts`, `src/types/ruleset.types.ts`):** Add `BreathRulesConfigSchema` (`defaultMaxBreathTurns`, `defaultSuffocationDamage`, `lowAirWarningTurns`, `submersionThresholdTurns`), plus `ruleset.resolveActorBreathProfile` for HD/CON scaling.
   - **Extensible Trigger Predicates & Ordering (`src/types/trigger.types.ts`, `src/systems/trigger.system.ts`, `src/systems/trigger/consequence_executor.ts`):** Add `custom_predicate` / `custom_consequence` extensible entries + runtime registration helper (`registerTriggerConditionHandler` / `registerTriggerConsequenceHandler`) alongside `priority` & `dependsOnTriggerIds` fields on `TriggerDefinitionSchema`. Sort triggers deterministically via topological Kahn sort + priority before `processGlobalTriggers` executes.
   - **Stance & Doctrine Schema (`src/types/campaign/meta.ts`, `src/types/components/actor_components.types.ts`, `src/systems/stance.system.ts`):** Add `StanceGroupDefinitionSchema` (`id`, `exclusive`, `stances: [{ id, label, projectedTags, modifierBundle }]`) and `TacticalDoctrineSchema` validating `TacticalDoctrineComponent` dials and stance selections; update `toggleConsoleStanceGroup` and `updateActorTacticalDoctrine` to read/validate against the merged campaign + baseline stance registry.
   - **Disguise Observer Modifiers & Decay (`src/types/campaign/meta.ts`, `src/systems/disguise.system.ts`):** Add `DisguiseRulesConfigSchema` (`maxSuspicion`, `scrutinyRadiusTiles`, `baseSuspicionGain`, `familiarityBonus`, `decayPerTurn`) + observer modifier hook evaluation per observer (`disguise_observer_suspicion_mult` / `observerTags`), and wire per-turn suspicion decay into actor maintenance ticks.

---

### Track E — Batch 16 Automated Console Live-Pipeline Verification (`43` Gaps)
All `43` `suggestedBatch: "Console live test and verification coverage"` suites will be authored using Bun's test runner (`tests/core/`, `tests/world/`, `tests/combat/`, `tests/ui/`, `tests/editor/`) exercising genuine entry points, live headless DOM/JSDOM mounts where needed, and `default` campaign loading (never bypassing rules/bootstrap with synthetic component blobs):

1. **Bootstrap, Persistence & Campaign I/O (`11` gaps → `tests/core/m219_track_e1_bootstrap_persistence_io.test.ts`):**
   - [x] `console:new-game-bootstrap-tests` (`startNewGame`, `SpawnOverride`, `continueGame`)
   - [x] `console:sandbox-bootstrap-tests` (`startSandboxEncounter`, `scheduleDebouncedSave`)
   - [x] `console:world-entities-init-tests` (`initializeCampaignWorldEntities`, unique persistent IDs, `continueGame` error paths)
   - [x] `console:blank-slate-campaign-validation-test-coverage` (`validateCampaignData` empty/minimal blank slate checks)
   - [x] `console:campaign-loader-fetch-path-tests` (`loadCampaign`, `fetchManifest`, error diagnostics on malformed packs)
   - [x] `console:campaign-store-test-harness` (`CampaignStore` subscribe, undo/redo notifications, dirty-state tracking)
   - [x] `console:campaign-zip-import-export-test-coverage` (ZIP round-trip + sparse mod patch export/import parity)
   - [x] `console:campaign-link-auditor-test-coverage` (`auditCampaignLinks` dangling ref detection across categories)
   - [x] `console:dataset-import-pipeline-test-coverage` (dataset translation/merge + schema validation failure rejection)
   - [x] `console:debounced-persistence-unit-tests` (timer coalescing, cancel/flush guarantees, visibility flush integration)
   - [x] `console:sprite-pack-loader-fetch-tests` (`loadSpritePackCatalog`, `loadSpritePack`, cache hit, `buildSpritePackBaseUrl`, diagnostic fetch errors)
2. **ECS, Inventory, Pools & Lifecycle (`11` gaps → `tests/core/m219_track_e2_ecs_lifecycle_scheduler_replay.test.ts`):**
   - [x] `console:promoted-entity-identity-verification` (`promoteEntity`, `spawnItem`, `IdentityComponent`/`ChronicleComponent`)
   - [x] `console:equipment-initialization-verification` (initial slot hydration, incompatible slot rejection, anatomy templates)
   - [x] `console:overlay-footprint-projection-tests` (`tickEntityItemOverlays`, `tickControllerLinksAndOverlays`, `restoreSuppressedEquipmentSlots`)
   - [x] `console:inventory-capacity-live-tests` (`getEffectiveCapacity`, `equippable.carryBonus`, pickup/shop agreement)
   - [x] `console:inventory-drop-lifecycle-tests` (`processDropIntent`, ground positioning, stack/charge preservation)
   - [x] `console:point-allocation-pool-direct-tests` (`syncPointAllocationPool`, `reallocatePoolPoints`, turn-flag reset, removal)
   - [x] `console:tactical-deck-lifecycle-direct-tests` (`ensureActorDecksInitialized`, `expendTacticalDeckCard`, `advanceTacticalDecksAtTurnEnd`, `recoverActorTacticalDecks`)
   - [x] `console:per-subsystem-bulk-time-replay-verification` (`advanceWorldTimeBulk`, `advanceWorldTimeBulkAsync`, clock/hunger/needs/cooldown convergence)
   - [x] `console:replay-round-trip-determinism-tests` (`startRecording`, `recordIntent`, `saveCurrentReplay`, `playReplay` bit-identical verification)
   - [x] `console:rtwp-frame-loop-and-engine-mode-switch-tests` (`initEngine`, `switchEngineMode`, `lockEngine`/`unlockEngine`, `RTWP_MS_PER_100_DURATION`)
   - [x] `console:generation-stage-determinism-tests` (seeded map generation stage determinism across repeated runs)
3. **Triggers, Reactions, Traps & Schemes (`6` gaps → `tests/core/m219_track_e3_triggers_schemes_reactions_worldgen.test.ts`):**
   - [x] `console:reaction-orchestration-live-verification` (`matchesEntityTagCondition`, `getValidReactionsForTarget`, `processReactions`, `evaluateTargetMatcher`)
   - [x] `console:trap-state-schema-and-runaway-tests` (`processTraps`, cooldown/disarm/retrigger runaway guard, validator unknown-consequence rejection)
   - [x] `console:global-trigger-engine-loop-tests` (global loop budget, once-per-window firing, condition/consequence parity)
   - [x] `console:trigger-graph-live-verification` (`evaluateCondition`, `applyConsequence`, `processGlobalTriggers`, `evaluatePacing`, `applyPacingCosts`)
   - [x] `console:trigger-template-validation-tests` (`compileTrigger`, `injectTrigger`, `removeTrigger`, unknown placeholder rejection, `validateTriggers`)
   - [x] `console:scheme-phase-live-verification` (`processSchemeTurn`, `compileScheme`, `compilePhases`, `recruitMinion`, `evaluateMinionMoraleAndAwareness`)
4. **Input, Session, Telemetry & UI Primitives (`15` gaps → `tests/ui/m219_track_e4_ui_input_session_tooling.test.tsx` & `tests/core/m219_track_e3_triggers_schemes_reactions_worldgen.test.ts`):**
   - [x] `console:inventory-key-dispatch-tests` (equipment/inventory keyboard dispatch & blocked-slot guards)
   - [x] `console:pointer-dispatch-unit-tests` (`bindCanvasMouseControls`, `setHoveredTile`, `setContextMenuAnchor`, presenter dirty marks)
   - [x] `console:shortcut-dispatch-unit-tests` (`handleGameShortcutKey`, `SHORTCUT_BINDINGS`, `ActionType` parity)
   - [x] `console:auto-pause-evaluation-facade-tests` (auto-pause rules across combat/trap/sight/low-HP events)
   - [x] `console:modal-stack-nesting-and-pause-restoration-tests` (`pushModal`, `openModal`, `closeTopModal`, nested pause-state restoration)
   - [x] `console:session-controller-lifecycle-tests` (`initSession`, `bindStateSubscription`, `startGlobalPresenterLoop`, `applyViewportResize`)
   - [x] `console:session-dom-tests` (`bindDOMControls`, campaign file install/uninstall, `refreshCampaignList`, save import/export)
   - [x] `console:compact-stash-widget-render-test-coverage` (`CompactStashWidget` DOM render, stack labels, click/drop dispatch)
   - [x] `console:item-inspect-popover-render-test-coverage` (`ItemInspectPopover`, `PaperDollWidget` inspect trigger, tooltip anchoring)
   - [x] `console:master-dossier-view-render-test-coverage` (`ConsoleDossierView`, `ConsoleDossierExtraAction`, `ModalShell` integration)
   - [x] `console:toast-and-tooltip-service-test-coverage` (`toastService`, `tooltipService`, `dialogService` injected clock ordering & queue precedence)
   - [x] `console:editor-undo-redo-test-coverage` (`EditorStore` command history undo/redo stack & dirty tracking)
   - [x] `console:validation-path-navigator-test-coverage` (`toFormPath`, `toFormPathString`, `ancestorPaths`, `revealField`, `isPathExpanded`, `dedupeValidationDiagnostics`)
   - [x] `console:performance-and-telemetry-harness-tests` (`perfTracker`, rolling turn/render/AI stats, `buildTelemetryExportPayload`, `pushTelemetryEvents`)
   - [x] `console:file-length-hygiene-check-test-coverage` (automated source-file line budget / architecture hygiene regression check)

---

## 5. Cascading Effects & Dependency Check

- **Architectural Boundaries (`bun run lint:arch`):**
  - Moving raw consequence execution into `src/systems/trigger/consequence_executor.ts` and clergy eligibility into `src/systems/religion/clergy_rites.ts` strictly enforces downward dependencies (`systems/religion` never imports `systems/trigger.system.ts`; `types/` never imports `systems/`).
  - Shared vocabulary helpers live in `src/utils/vocabulary_registry.ts`, keeping `types/` -> `constants/` -> `utils/` -> `systems/` clean.
- **Save-Schema & Fixture Migration (`Task 219.1`):**
  - Increment/stamp explicit `streamingWorldSchemaVersion` and `archiveSchemaVersion`. Audit all existing test helpers creating synthetic chunk states or deceased archives so legitimate tests stamp current versions, while explicit negative tests assert strict rejection of unversioned inputs.
- **Editor, Campaign Validator & `default` Campaign Parity:**
  - Any campaign JSON additions (`commandDomains`, `gambitVocabulary`, `farmingVerbs`, `husbandryVerbs`, `settlementRoles`, `settlementPolicies[].economy`, `stanceGroups`, `rules.breath`, `rules.disguise`, `rules.vitality`) are optional with clean defaults in `CampaignDataSchema` so existing campaigns parse cleanly and the `default` campaign can showcase custom extensions without regressions.
  - Regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts`, update `docs/dnd35e/corpus/catalogue/audit/console-gaps/*.jsonl`, re-merge `gaps-console.jsonl`, and re-run `validate-audit-catalogue.ts` + full 8-stage `./verify.sh` after code lands.

---

## 6. Authentic Live-Pipeline Test Strategy

Every verification test written for Wave 219A obeys `AGENTS.md`:
1. **Real Campaign & Bootstrap Pipelines:** Load `default` (or validated campaign fixtures parsed through `CampaignDataSchema`) via `startNewGame` / `initializeCampaignWorldEntities` rather than constructing minimal mock `GameState` literals unless testing an isolated pure-math helper (e.g., `toFormPath`, topological sort).
2. **Real Intent & Turn Execution:** Execute custom farming/husbandry verbs via `processApplyIntent`, divine prayers/wrath via altar `ApplyIntent`, item budgets via `processUseItemIntent` + `advanceWorldTimeBulk`, dying/bleed via damage -> `processDeathSystem` -> save/load round-trip, and swaps via `displaceEntitiesTransaction`.
3. **Zero Silent No-Ops:** Assert explicit rejection messages/errors on unknown gambit IDs, non-clergy rite callers, unsupported religious consequences, over-budget item activations, blocked multi-entity swaps, and unversioned chunk/archive envelopes.

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

1. **P1 — Backward-Compatible Mirror Sync for `SettlementSiteState` Legacy Role Arrays:**  
   `SettlementSiteState` currently has `assignedShopkeeperIds` and `assignedInnkeeperIds`. Removing them outright breaks existing saves and settlement/economy callers in M218 tests. *Resolution:* Keep both fields as projected mirrors synchronized from `assignedRoles['shopkeeper']` and `assignedRoles['innkeeper']` whenever `assignSettlementRole` or `pruneDeadActorFromColonyRoles` updates roles, and read `assignedRoles` with fallback merge `[...assignedRoles[roleId], ...legacyArray]` cleanly during load/query.
2. **P2 — Avoiding Global Trigger Order Non-Determinism (`dependsOnTriggerIds` Cycles):**  
   If a modder authors cyclic `dependsOnTriggerIds` (`T1 -> T2 -> T1`), topological sorting inside `processGlobalTriggers` would hang or drop triggers. *Resolution:* Detect trigger dependency cycles at campaign validation (`trigger.validator.ts`) as hard errors AND use bounded Kahn topological sort in runtime that falls back deterministically to trigger key sort order if malformed data slips past.
3. **P3 — Protecting `ProcessDeathSystem` From Re-Entrant Double-Kill / Double-Archive:**  
   When an actor enters `vitalityState: 'dying'`, bleed ticks or ongoing hazards can deal damage while already at `<= 0 HP`. *Resolution:* Guard `processDeathSystem` so `DeathComponent` / `vitalityState: 'dead'` processes once per entity ID, firing enriched `EntityDiedEvent`, XP, corpse creation, and archival strictly once before `removeEntity`.
4. **P4 — Headless DOM Reliability for Batch 16 UI Tests:**  
   Bun runs headless without a full browser by default; UI widget tests (`CompactStashWidget`, `ItemInspectPopover`, `ConsoleDossierView`, `ToastHost`, `session_dom`) must work reliably under the repo's existing DOM test setup (`happy-dom` / `jsdom` helper already used by `tests/ui/`). *Resolution:* Inspect existing `tests/ui/` harness setup before writing Track E UI tests so all 15 UI/input suites run fast and cleanly inside `./verify.sh`.

---

## Plan Phase Gate Checklist
- [x] **Re-Evaluate Generalizations Against Concrete Design** completed with explicit Reuse Contracts & Non-Goals.
- [x] **SPOC & Reuse Table** completed, scheduling Step 1 helpers (`vocabulary_registry`, `consequence_executor`, `clergy_rites`) and mapping Old-Brain Eviction.
- [x] **Declarative Purity & Canonical Schema Audit** passed across all 24 implementation gaps.
- [x] **Cascading Effects & Dependency Check** mapped (`lint:arch`, save compatibility, editor/validator parity, SSOT updates).
- [x] **Authentic Live-Pipeline Test Strategy** defined across all `43` Batch 16 test gaps + Track A–D integration tests.
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (4 concrete implementation traps resolved).
