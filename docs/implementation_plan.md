# Milestone 210 Implementation Plan — Unified Homestead & Settlement Spine, Hearthstone Policies, Territory Fertility Cap, Farming & Livestock

> **Phase 2 — Implementation Plan Pass (Concrete Solution Design, Schemas, SPOCs & Integration Snippets)**
> Status: **Awaiting Explicit User Approval** (No application source files will be modified until this plan is approved).
> Grounded in confirmed Phase 1 Research (`./docs/research_notes.md`) and user decisions:
> 1. **Save Schema v5 Bump** (`CURRENT_SAVE_SCHEMA_VERSION = 5`, `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 5`) — strict clean fields on `ColonySimulationState`, zero legacy v4 shim sprawl.
> 2. **Background Catch-Up Surplus -> Treasury Abstraction** — analytical catch-up advances plots/animals to ready states and liquidates background surplus cycles directly into `SettlementSiteState.treasuryBaseUnits` via `calculateItemPrice`, preventing `ItemComponent` entity-spam.
> 3. **Source-Agnostic Interaction Triggering** — synthetic hubs (`'__hearthstone__'`, `'__notice_board__'`) are triggered purely via `DialogueComponent.dialogueId` or a generic `{ type: 'open_dialogue', dialogueId }` consequence, with zero source-entity tag sniffing.

---

## 0. Phase 2 Checklist

- [x] **Re-Evaluate Generalizations Against Concrete Design** (Section 1)
- [x] **SPOC & Reuse Table** (Section 2)
- [x] **Declarative Purity & Canonical Schema Audit** (Section 3)
- [x] **Cascading Effects & Dependency Check (`lint:arch`, v5 Save, Editor/Validator, Showcase)** (Section 4)
- [x] **Authentic Live-Pipeline Test Strategy (`Rule #22`)** (Section 5)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (Section 6)
- [x] **Ordered Implementation Steps & Concrete Code Snippets** (Section 7)

---

## 1. Re-Evaluating Generalizations Against Concrete Design

With concrete TypeScript interfaces, Zod schemas, and module boundaries drafted, every Phase 1 Console generalization was stress-tested for code-level cleanliness, reuse contracts, and explicit non-goals:

| Primitive | Still Right at Code Level? | Concrete Reuse Contract | Explicit Non-Goals (Where We Stop) |
| --- | --- | --- | --- |
| **`SettlementSiteState` in `ColonySimulationState.settlements` + Bidirectional `MacroSiteRecord` Bridge** | **Yes.** Keeping `settlements: Record<string, SettlementSiteState>` keyed by `areaId` in `ColonySimulationState` makes all local farming/economy/tax loops O(1) and completely independent of `rules.macroWorld.enabled`, while `syncSettlementWithMacroSite` mirrors only `{ ownerEntityId?, rank?, activePolicies?, linkedAreaId? }` onto `MacroSiteRecord` (`archetype: 'homestead'`). | Any system (farming, pasture, economy, dialogue hub, M211 UI panel, M213 caravans) reads/mutates settlement governance via `settlement.system.ts` SPOCs; Ring-2 worldgen/macro ticks see homestead sites identically to towns/hamlets. | Do NOT store `cropPlots`, `pastures`, `stockpiles`, or entity lists inside `MacroSiteRecord` (preserves Ring-2 Web Worker serialization budget). |
| **`StockpileZone.role?: 'general' \| 'shipping' \| 'shop_stock' \| 'feed_trough'`** | **Yes.** One optional literal union on `StockpileZone` (`src/types/colony.types.ts`) immediately unlocks Shipping Chests, delegated Shop inventory shelves, and Pasture feed troughs using existing `stockpile.system.ts` + `labor.behavior.ts` haulers. | `findStockpilesByRole(state, areaId, role)` lets economy catch-up liquidate items sitting in `'shipping'` stockpiles, sell items from `'shop_stock'` stockpiles, and feed livestock from `'feed_trough'` stockpiles. | Do NOT embed currency balances or pricing logic onto `StockpileZone`. |
| **`furnitureQuality?: number` on `EntityTemplate` & `ItemDefinition` + `resolveActorBedQualityMultiplier`** | **Yes.** One pure numeric field (`> 0`, default `1.0`) avoids magic tags while remaining trivially overridable by M212 craftsmanship/material tiers later. | Consumed uniformly by `preferences.system.ts` (work-rate focus multiplier), `farming.system.ts` (Farmer fertility bonus), and `settlement_economy.system.ts` (Innkeeper guest-bed lodging income). | Do NOT add RimWorld-style BFS room-beauty/impressiveness flood-filling in M210. |
| **`CropPlotState` in `ColonySimulationState.cropPlots` + Extended `TileDesignation` & `apply.system.ts` Verbs** | **Yes.** Separating transient `TileDesignation` work orders (`till, sow, water, tend, harvest_crop, clear_weed` + `cropId?`) from persistent `CropPlotState` avoids losing growth progress when designations clear, while letting players and autonomous workers execute the exact same `apply` verbs (`§B.5`). | `farming.system.ts` owns all plot math (`computeAreaFertilitySummary`, `applyCropPlotCatchUp`, `executeFarmingVerb`); `apply.system.ts` and `labor.behavior.ts` both route directly into it. | Do NOT create a separate `FarmTileComponent` ECS entity per planted tile (would explode entity counts on 100-tile farms; `cropPlots` record is O(1) spatial-keyed data). |
| **`ControllerLinkComponent.role` + Opt-In `HusbandryComponent` + `PastureZone`** | **Yes.** Standard Actors (`Rule #18`) stay 100% unified; `HusbandryComponent` is hydrated by `ecs_spawner.ts` ONLY when `template.husbandryProfile` exists (zero overhead on monsters/NPCs). | Livestock migrate cleanly through `moveToLimbo`, chunk sleep/wake, and v5 save/load; `ControllerLinkComponent.role` (`'companion' \| 'livestock' \| 'resident' \| 'retainer'`) cleanly supports M211 residents and M214 expeditions. | Do NOT implement full Mendelian genetics or multi-generation livestock lineage trees in M210. |
| **Source-Agnostic Synthetic Dialogue Hubs (`'__hearthstone__'`, `'__notice_board__'`) + `open_dialogue` Consequence** | **Yes — refined from User Pushback #3!** Dropping entity-tag sniffing makes hubs completely decoupled from their physical carrier. Any entity with `dialogueId: '__hearthstone__'` or `'__notice_board__'`, or any authored dialogue/trigger emitting `{ type: 'open_dialogue', dialogueId }`, works identically. | Zero bespoke M210 modal UI; M211's dedicated Homestead Management UI panel will read the exact same `SettlementSiteState` & SPOCs later while keeping these diegetic hubs functional. | Do NOT hardcode `if (tags.includes('furniture:hearthstone'))` anywhere in `intent.system.ts` or `dialogue.system.ts`. |

---

## 2. SPOC & Reuse Table

All new/extended SPOC units are scheduled in **Step 1–Step 3** BEFORE any caller, AI behavior, dialogue hub, or catch-up hook consumes them.

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Settlement CRUD, Rank & Macro Sync** | **Create (Step 2):** `src/systems/labor/settlement.system.ts` (`resolveAreaSettlement`, `foundOrBindAreaSettlement`, `toggleSettlementPolicy`, `assignSettlementRole`, `claimSettlementTreasury`, `syncSettlementWithMacroSite`, `resolveBedQualityAtEntity`, `resolveActorBedQualityMultiplier`) | `farming.system.ts`, `pasture.system.ts`, `settlement_economy.system.ts`, `preferences.system.ts`, `dialogue.system.ts`, `social_consequences.ts`, `chunk_catchup.ts` | Prevents parallel `playerHomestead` vs `npcSettlement` code paths and ad-hoc bed-quality lookups. |
| **Policy Aggregation (`policies.json`)** | **Create (Step 2):** `src/systems/labor/settlement_policy.system.ts` (`resolveSettlementPolicies`, `resolveEffectiveSettlementPolicyProfile`) | `farming.system.ts`, `pasture.system.ts`, `settlement_economy.system.ts`, `job_blackboard.ts`, `hearthstone_hub.ts` | Eliminates all `if (activePolicies.includes('soil_enhancement'))` content-ID branches (`Rule #21`). |
| **Stockpile Role Queries** | **Extend (Step 2):** `src/systems/labor/stockpile.system.ts` (`findStockpilesByRole`, `collectStockpileItemEntities`) | `settlement_economy.system.ts` (shipping & shop stock), `pasture.system.ts` (feed troughs), `labor.behavior.ts` | Reuses single spatial stockpile index instead of inventing a separate Shipping Chest container system. |
| **Fertility Cap, Crop Plots & Analytical Crop Catch-Up** | **Create (Step 3):** `src/systems/labor/farming.system.ts` (`resolveCropDefinitions`, `computeAreaFertilitySummary`, `executeFarmingVerb`, `applyCropPlotCatchUp`, `emitDelegatedFarmingDesignations`) | `apply.system.ts`, `job_blackboard.ts`, `labor.behavior.ts`, `chunk_catchup.ts`, `hearthstone_hub.ts` | Single math owner for *Elin*-style `fertilityCap`, season/weather growth rates (`readSeasonalCalendar`, `getActiveOutdoorWeatherAt`), seed-strain propagation, and $O(1)$ catch-up. |
| **Pastures & Livestock Actor Husbandry** | **Create (Step 3):** `src/systems/labor/pasture.system.ts` (`createPastureZone`, `assignLivestockToPasture`, `executeHusbandryVerb`, `applyPastureHusbandryCatchUp`, `buildPastureCareJobs`) | `apply.system.ts`, `job_blackboard.ts`, `labor.behavior.ts`, `chunk_catchup.ts` | Keeps livestock as universal Actors (`Rule #18`) with one unified feed/milk/shear/collect_egg pipeline for player, AI ranchers, and catch-up. |
| **Delegated Shopkeeper, Innkeeper, Shipping & Tax Catch-Up** | **Create (Step 4):** `src/systems/labor/settlement_economy.system.ts` (`applySettlementEconomyCatchUp`, `processShippingChestLiquidation`, `computeDelegatedCommerceBonus`) | `chunk_catchup.ts`, `hearthstone_hub.ts`, `simulation_cadence.ts` | Reuses `RulesetContract.getActorSkillModifier`, `calculateItemPrice`, `addEntityCurrency`, and M208 `crime.system.ts` (jurisdiction-guarded) with zero ruleset branching. |
| **Unified Colony Area Catch-Up** | **Extend (Step 5):** `src/systems/physics/chunk_catchup.ts` (`applyColonyAreaCatchUp` calling monotonic `applyCropPlotCatchUp`, `applyPastureHusbandryCatchUp`, `applySettlementEconomyCatchUp`) | `chunk_streaming.ts`, `map.system.ts`, `world_time_skip.ts`, `simulation_cadence.ts` | Single idempotent watermark-checked catch-up entry point across all 4 simulation horizons; prevents double-ticking. |
| **Civic Notice-Board Jobs & Currency/Fame Quest Rewards** | **Extend (Step 6):** `src/systems/quest.system.ts` (`QUEST_REWARD_APPLIERS.currency`, `.fame`, new objective events) + `src/systems/procedural-quest.system.ts` (`resolveNoticeBoardJobsForArea`, `pruneExpiredNoticeBoardQuests`) | `dialogue.system.ts` (`__notice_board__` hub), `apply.system.ts`, `social_consequences.ts`, `quest.validator.ts` | Reuses existing `QuestLogComponent`, `QUEST_REWARD_APPLIERS`, and `dynamicQuests` without creating a siloed errand system. |
| **Source-Agnostic Synthetic Hubs & Settlement Consequences** | **Create/Extend (Step 6):** `src/systems/labor/settlement_hubs.ts` (`buildHearthstoneHubDialogueTree`, `buildNoticeBoardHubDialogueTree`) wired into `dialogue.system.ts` (`resolveDialogueTree`) + `social_consequences.ts` (`open_dialogue`, `toggle_settlement_policy`, `assign_settlement_role`, `claim_settlement_treasury`, `complete_civic_shift`) | `intent.system.ts` (already calls `startDialogue(state, targetId, dialogueComp.dialogueId)`!), any authored dialogue or trigger | Zero source-entity tag checks; keeps `dialogue.system.ts` under bloat limits by isolating hub builders into a dedicated module. |

**Old-Brain Eviction Check:** No legacy homestead/farming systems exist to evict; all v4 save compatibility shims are intentionally avoided via the approved **v5 save bump**.

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| **Hearthstone Policies** (*Delegated Farming, Weed Control, Soil Enhancement, Open for Business, Auto-Shipping, Auto-Tax*) | `if (policyId === 'soil_enhancement') cap += 15;` | `SettlementPolicyDefinitionSchema` (`policies.json`) with canonical numeric/boolean fields: `fertilityCapBonus`, `cropGrowthMultiplier`, `weedGrowthMultiplier`, `livestockYieldMultiplier`, `workRateBonus`, `tourismAppealBonus`, `taxRateMultiplier`, `upkeepBaseUnitsPerDay`, `delegateFarming`, `openForBusiness`, `autoShipping`, `autoTaxPayment`, `ignoreSeasonPenalty`, `minSettlementRank`. | **YES** |
| **Crops & Seed-Strain Quality** | Hardcoded `switch (cropId)` growth curves or season lists | `CropDefinitionSchema` (`crops.json`) with `id`, `name`, `seedItemId`, `harvestItemId`, `fertilityCost`, `growthTurns`, `preferredSeasons`, `waterNeed`, `regrows`, `regrowTurns`, `baseYield`, `weedChance`, `strainMutationChance`, `requiresSunlight`, `tags`. | **YES** |
| **Livestock Species & Products** | `if (templateId === 'cow') yieldMilk()` | `HusbandryProfileSchema` on `EntityTemplateSchema`: `speciesTag`, `feedTags`, `feedIntervalTurns`, `forageConsumptionPerDay`, `yields: [{ verb, itemId, intervalTurns, baseCount, requiresFed, minQuality }]`. | **YES** |
| **Bed Quality Scaling** | `if (itemId === 'royal_bed') mult = 1.5` | Optional `furnitureQuality: z.number().positive().optional()` on `EntityTemplateSchema` & `ItemDefinitionSchema` (canonical single field; no alias sprawl). | **YES** |
| **Shipping Chest / Shop Stock / Feed Trough** | Hardcoded `entityId === shippingChestId` or `templateId === 'shipping_chest'` | `StockpileZone.role: 'general' \| 'shipping' \| 'shop_stock' \| 'feed_trough'` + standard `StockpileZone` tag filters. | **YES** |
| **Civic Notice-Board Jobs** | Hardcoded town errand switch statements | Extended `ProceduralQuestTemplateSchema` (`quest_templates.json`) with `boardCategory` (`'delivery' \| 'farmhand' \| 'harvest' \| 'tavern_shift' \| 'escort' \| 'street_performance'`), `repeatable`, `skillId`, `skillDc`, `workShiftTurns`, `currencyReward`, `fameReward`, `standingFactionId`, `standingReward`, `targetAreaTags`. | **YES** |
| **Triggering Hearthstone / Notice-Board Hubs** | `if (targetTags.includes('furniture:hearthstone')) openHearthstone()` | `EntityTemplate.dialogueId: '__hearthstone__' \| '__notice_board__'` and generic `ConsequenceAction` `{ type: 'open_dialogue', dialogueId: string, targetId?: string }`. | **YES** |

**Hot-Loop Zod Discipline:** `policies.json` and `crops.json` are validated ONCE at load/import/editor boundaries inside `CampaignDataSchema` (`src/core/loader.ts` / `workspace_file_service.ts`). Zero `.parse()` / `.safeParse()` calls in turn loops, AI behaviors, catch-up, or rendering.

---

## 4. Cascading Effects & Dependency Check

### Downward Dependency Graph Verification (`lint:arch`)
Verified against `AGENTS.md` Section 8 (`main -> core -> systems -> map/rendering -> types/constants/utils`, zero cycles):
- **Types & Constants Layer (`src/types/`, `src/constants/`):**
  - `src/constants/settlement.constants.ts` (new): canonical constants (`HEARTHSTONE_HUB_DIALOGUE_ID = '__hearthstone__'`, `NOTICE_BOARD_HUB_DIALOGUE_ID = '__notice_board__'`, default policies, fertility/tax/catch-up constants).
  - `src/constants/save.constants.ts`: bump `CURRENT_SAVE_SCHEMA_VERSION = 5`, `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 5`.
  - `src/constants/verbs.constants.ts`: add farming & husbandry verbs (`till`, `sow`, `water`, `tend`, `harvest_crop`, `clear_weed`, `feed`, `milk`, `shear`, `collect_egg`).
  - `src/types/campaign/settlement.ts` (new): `SettlementPolicyDefinitionSchema`, `CropDefinitionSchema`, `HusbandryProfileSchema`.
  - `src/types/colony.types.ts`, `src/types/macro_world.types.ts`, `src/types/components/actor_components.types.ts`, `src/types/components.types.ts`, `src/types/quests.types.ts`, `src/types/campaign/social.ts`, `src/types/campaign/entity.ts`, `src/types/campaign/item.ts`, `src/types/campaign.types.ts`, `src/types/trigger.types.ts`.
- **Systems Layer (`src/systems/`):**
  - `settlement_policy.system.ts` -> imports only `types/`, `constants/`.
  - `settlement.system.ts` -> imports `core/ecs.ts`, `settlement_policy.system.ts`, `types/`, `constants/`. *(Note: `preferences.system.ts` imports ONLY the pure `resolveActorBedQualityMultiplier` helper from `settlement.system.ts`, and `settlement.system.ts` NEVER imports `preferences.system.ts` -> strictly acyclic!)*
  - `farming.system.ts` -> imports `settlement.system.ts`, `settlement_policy.system.ts`, `world_clock.system.ts`, `macro/macro_world.system.ts`, `designation.system.ts`, `utils/trade.ts`, `core/ecs.ts`, `core/rng.ts`.
  - `pasture.system.ts` -> imports `settlement.system.ts`, `settlement_policy.system.ts`, `stockpile.system.ts`, `utils/trade.ts`, `core/ecs.ts`, `core/rng.ts`.
  - `settlement_economy.system.ts` -> imports `settlement.system.ts`, `settlement_policy.system.ts`, `stockpile.system.ts`, `crime.system.ts`, `currency.system.ts`, `utils/trade.ts`, `rulesets/registry.ts`, `world_clock.system.ts`.
  - `chunk_catchup.ts` -> imports `farming.system.ts`, `pasture.system.ts`, `settlement_economy.system.ts`. *(None of those 3 import `chunk_catchup.ts` -> strictly acyclic!)*
  - `settlement_hubs.ts` -> imports `settlement.system.ts`, `settlement_policy.system.ts`, `farming.system.ts`, `procedural-quest.system.ts`, `quest.system.ts`, `currency.system.ts`.
  - `dialogue.system.ts` -> imports `settlement_hubs.ts` inside `resolveDialogueTree`. *(And `settlement_hubs.ts` NEVER imports `dialogue.system.ts` -> strictly acyclic!)*
  - `trigger/social_consequences.ts` -> imports `settlement.system.ts`, `settlement_economy.system.ts`, `procedural-quest.system.ts`, `quest.system.ts`, `dialogue.system.ts` (`startDialogue`, `resolveDialogueTree` — already imported at line 12!).

### Verified Cascading Effects & Downstream Parity Checklist
1. **`MacroSiteArchetype` Exhaustiveness:** Update `suffixesByArchetype` in `src/map/worldgen_continent.ts:97` with `homestead: ['stead', 'croft', 'grange', 'hearth']`.
2. **Save v5 & Reference Tracing:**
   - Bump `src/constants/save.constants.ts` to `5`.
   - Update `collectColonyStateRefs` in `src/core/save.ts:273` to trace `settlement.ownerEntityId`, `settlement.hearthstoneEntityId`, `settlement.assignedShopkeeperIds`, `settlement.assignedInnkeeperIds`, and `pasture.assignedEntityIds`.
   - Update `createEmptyColonySimulationState()` in `src/types/colony.types.ts` to initialize `settlements: {}`, `cropPlots: {}`, `pastures: {}`, `noticeBoards: {}`.
   - Update existing v4 save-version assertions in:
     - `tests/social/psychology_needs_registries.test.ts` (lines 148–180)
     - `tests/social/deed_reactions_fame_crime.test.tsx` (lines 601–603)
     - `tests/social/deeds_secrets_hooks.test.tsx` (lines 765–768)
3. **Campaign Loader, Editor, Validator & Prompt Kit Parity:**
   - `src/core/loader.ts` (`optionalFilenames`: `'policies.json'`, `'crops.json'`, plus `normalizeInstalledCampaignData` backfill).
   - `src/editor/workspace_file_service.ts` (`CAMPAIGN_FILES`: `policies`, `crops`).
   - `src/editor/blank_slate_campaign.ts` (`policies: {}`, `crops: {}`).
   - `src/rendering/editor/editor_config.ts` (`CAMPAIGN_CATEGORY_META`: `policies`, `crops` under `'world'` group).
   - `src/editor/campaign_validator.ts`: add `[ComponentType.Husbandry]: true` to `KNOWN_COMPONENT_TYPE_MAP` and cross-reference validate `crops` (`seedItemId`/`harvestItemId` in `items`) and `entities.*.husbandryProfile.yields[].itemId` in `items`.
   - `src/editor/validator/quest.validator.ts:83`: handle `'currency'` and `'fame'` in `switch (reward.type)` and new objective types in `src/editor/reference_index.ts:172`.
   - `scripts/run-validator.ts` & `scripts/generate-ai-prompt-kit.ts` & `tests/_helpers/fixtures.ts`: include `policies` and `crops`.
4. **Viewport Rendering:** Update `src/rendering/viewport_snapshot.ts` to tint shipping/pasture zones cleanly and display tilled/growing/mature crop plot glyphs (`~`, `,`, `"`, `*` or crop glyph) and farming designation markers.
5. **Default Campaign Showcase (`public/data/campaigns/default/`):**
   - Add `policies.json` (6 policies: `delegated_farming`, `weed_control`, `soil_enhancement`, `open_for_business`, `auto_shipping`, `auto_tax`).
   - Add `crops.json` (4 crops: `wheat`, `turnip`, `hearth_berry`, `winter_root`).
   - Update `items.json` (seeds, harvested produce, milk, wool, egg, animal_feed, fine_bed_kit), `entities.json` (homestead hearthstone prop with `dialogueId: '__hearthstone__'`, town notice board prop with `dialogueId: '__notice_board__'`, fine bed furniture with `furnitureQuality: 1.5`, livestock templates `dairy_cow`, `wool_sheep`, `barn_chicken` with `husbandryProfile`, and resident templates), `job_types.json`, `occupations.json`, `quest_templates.json` (6 repeatable civic notice-board job templates: delivery, farmhand, harvest, tavern shift, escort, street performance), and `areas.json` (ensure `default` campaign showcase includes a playable hearthstone, notice board, and farmable plots/livestock).

---

## 5. Authentic Live-Pipeline Test Strategy (`Rule #22`)

Create `tests/economy/homestead_farming_livestock.test.ts` testing all 4 M210 deliverables end-to-end through real game initialization, entity spawning, real intents, dialogue hub interactions, real time skips/area transitions, and save/load round-trips (zero synthetic shortcut blobs):

1. **Unified Homestead Spine, Macro Sync & Policies (`__hearthstone__` Source-Agnostic Hub):**
   - Boot live `GameState` from the `default` campaign (both with and without `macroWorld` enabled).
   - Found/bind a homestead in the current area, verify `MacroSiteRecord` (`archetype: 'homestead'`) mirrors rank & policies when `macroWorld` is active and works cleanly when `macroWorld` is absent.
   - Interact via `processInteractIntent` with an entity carrying `dialogueId: '__hearthstone__'` (and verify triggering `'__hearthstone__'` via `{ type: 'open_dialogue', dialogueId: '__hearthstone__' }` from an unrelated NPC works identically!), toggle declarative policies (`soil_enhancement`, `delegated_farming`, `weed_control`, `open_for_business`, `auto_shipping`, `auto_tax`), and verify `resolveEffectiveSettlementPolicyProfile` updates dynamically.
2. **Bed Quality & Territory Fertility Cap + Farming + $O(1)$ Analytical Catch-Up:**
   - Spawn a Farmer resident and a high-quality bed (`furnitureQuality: 1.6`), bind home via `syncAreaPlaceAnchors` + `bindActorSchedulePlaces`, and verify `resolveActorBedQualityMultiplier` boosts BOTH `computeFocusWorkRateMultiplier` AND the territory's `fertilityCap`.
   - Execute real `apply` verbs (`till`, `sow`, `water`, `tend`) and `designateTile` jobs (`job_blackboard.ts` + `labor.behavior.ts`), plant adjacent higher-strain crops, advance time via `advanceWorldTime` / `applyColonyAreaCatchUp`, and verify:
     - Season (`readSeasonalCalendar`) and outdoor weather (`getActiveOutdoorWeatherAt`) modulate growth rate.
     - Over-cap planting (exceeding `fertilityCap`) slows growth and suppresses surplus yields.
     - Adjacent mature crop strain propagates upward quality on harvest.
     - Re-running catch-up on the same `globalTurn` is 100% idempotent (zero double-ticking), and multi-day background catch-up with `delegated_farming + auto_shipping` abstracts surplus yields directly into `settlement.treasuryBaseUnits` with **zero entity-spam**.
3. **Pastures & Universal-Actor Livestock Husbandry:**
   - Spawn `dairy_cow`, `wool_sheep`, and `barn_chicken` via `spawnEntity` (verifying `ComponentType.Husbandry` auto-hydrates from `template.husbandryProfile`), link them with `ControllerLinkComponent` (`role: 'livestock'`), and register a `PastureZone`.
   - Verify `job_blackboard.ts` emits `feed`, `milk`, `shear`, `collect_egg` jobs; execute manual `apply` verbs to produce physical items; then run a 14-day time skip (`advanceWorldTime`) and verify `applyPastureHusbandryCatchUp` advances animals cleanly and abstracts background surplus yields directly into `settlement.treasuryBaseUnits` without spawning hundreds of floor entities.
4. **Delegated Shopkeeper, Innkeeper Lodging, Property Tax & Notice-Board Civic Jobs:**
   - Assign a companion/resident (using both Classic and D&D 3.5e rulesets via `getRulesetContract(state).getActorSkillModifier`) as Shopkeeper and Innkeeper; stock a `'shipping'` and `'shop_stock'` `StockpileZone` and guest beds.
   - Advance several days via `advanceWorldTime`: verify higher `Charisma + Diplomacy/Appraise` scales passive shop sales & lodging payouts into `treasuryBaseUnits`, verify `auto_shipping` liquidates shipping stockpile items, verify `auto_tax` pays property tax cleanly, and verify tax delinquency in a ruled jurisdiction (vs. tax-exempt frontier) triggers standing loss & M208 bounty guardrail.
   - Interact with a `'__notice_board__'` entity via `processInteractIntent` + `selectDialogueOption` to accept and complete repeatable civic jobs (*delivery, farmhand, harvest, tavern shift, escort, street performance*), verifying `currency` & `fame` rewards via `QUEST_REWARD_APPLIERS`, deterministic board refresh, and pruning of unaccepted `dynamicQuests`.
5. **Save v5 Round-Trip & Orphan Pruning Integrity:**
   - Serialize (`serializeGameState`) and deserialize (`deserializeGameState`) a live homestead with active crops, pastures, livestock, shipping stockpiles, policies, treasury, and notice-board quests; verify `saveSchemaVersion === 5`, v4 saves are cleanly rejected with `IncompatibleSaveVersionError`, and `pruneOrphanEntities` preserves all settlement/pasture/livestock entity references.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

Five concrete implementation traps identified and resolved in advance:

1. **Save v5 Bump & Existing Test Suite Alignment:**
   - Bumping `CURRENT_SAVE_SCHEMA_VERSION` and `MIN_SUPPORTED_SAVE_SCHEMA_VERSION` to `5` in `src/constants/save.constants.ts` will immediately cause 3 existing social tests (`psychology_needs_registries.test.ts`, `deed_reactions_fame_crime.test.tsx`, `deeds_secrets_hooks.test.tsx`) to fail if their literal `expect(CURRENT_SAVE_SCHEMA_VERSION).toBe(4)` assertions aren't updated. Step 1 updates those exact assertions to `5` (and verifies `saveSchemaVersion: 4` is rejected).
2. **Zero-Regression Guarantee for Existing M203/M204 Labor Tests (`computeFocusWorkRateMultiplier`):**
   - Existing colony labor tests spawn residents without beds or with default beds (`furnitureQuality === undefined`). Therefore `resolveActorBedQualityMultiplier(state, actorId)` MUST return `1.0` when an actor has no bed or `furnitureQuality === 1.0`, scaling smoothly above `1.0` for quality beds (e.g., `1 + (quality - 1) * 0.35`, clamped `[0.75, 1.75]`). This ensures 0 regressions in existing labor/need cadence tests while making quality beds meaningfully rewarding.
3. **Classic Ruleset Skill Modifier Parity (`classic_ruleset.ts`):**
   - Currently `getClassicActorSkillModifier` (`src/rulesets/classic/classic_ruleset.ts:45`) only returns non-zero values for `'diplomacy' | 'persuade' | 'bluff' | 'gather_information' | 'intimidate'`. Adding `'appraise' | 'negotiation' | 'perform'` to the diplomacy/renown branch ensures Classic campaigns also get authentic scaling for delegated Shopkeepers, Innkeepers, and street-performance notice-board jobs without breaking any Classic tests.
4. **Livestock vs. Companion Command Separation (`companion_commands.system.ts` & `intent.system.ts`):**
   - `isPlayerControlledCompanion` currently checks for `ControllerLinkComponent` where `controllerEntityId === playerId`. Since livestock now ALSO have `ControllerLinkComponent` (`role: 'livestock'`), `isPlayerControlledCompanion` MUST guard `link.role !== 'livestock'` so talking to a cow doesn't open tactical squad combat orders (`__companion_orders__`) and squad-wide combat commands don't send chickens to charge dragons!
5. **`exactOptionalPropertyTypes: true` & Deterministic RNG Discipline:**
   - Every new interface (`SettlementSiteState`, `CropPlotState`, `PastureZone`, `HusbandryComponent`, `NoticeBoardState`) will declare optional fields as `field?: T | undefined` and construct objects via conditional spreads `...(x !== undefined ? { x } : {})`.
   - All strain mutations, weed spawns, and notice-board job rolls will use `rng` (`src/core/rng.ts`) or deterministic hash seeds (`areaId + cycleDay`) — zero `Math.random()`, zero `Date.now()`.

---

## 7. Ordered Implementation Steps & Concrete Code Snippets

### Step 1 — Types, Constants, Zod Schemas & Save v5 Bump
- **Files:**
  - `src/constants/save.constants.ts` (bump `CURRENT_SAVE_SCHEMA_VERSION = 5`, `MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 5`)
  - `src/constants/settlement.constants.ts` *(new)*
  - `src/constants/verbs.constants.ts` (add farming/husbandry verbs)
  - `src/types/campaign/settlement.ts` *(new)*
  - `src/types/colony.types.ts`, `src/types/macro_world.types.ts`, `src/types/components.types.ts`, `src/types/components/actor_components.types.ts`, `src/types/quests.types.ts`, `src/types/campaign/social.ts`, `src/types/campaign/entity.ts`, `src/types/campaign/item.ts`, `src/types/campaign.types.ts`, `src/types/trigger.types.ts`
  - `src/map/worldgen_continent.ts` (`homestead` suffix list)
  - `src/core/save.ts` (`collectColonyStateRefs` tracing)
  - Update v5 assertions in the 3 existing social save-version tests.

```ts
// src/types/campaign/settlement.ts
export const SettlementPolicyDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(''),
  minSettlementRank: z.number().int().min(1).default(1),
  fertilityCapBonus: z.number().default(0),
  cropGrowthMultiplier: z.number().positive().default(1),
  weedGrowthMultiplier: z.number().nonnegative().default(1),
  livestockYieldMultiplier: z.number().positive().default(1),
  workRateBonus: z.number().default(0),
  tourismAppealBonus: z.number().default(0),
  taxRateMultiplier: z.number().nonnegative().default(1),
  upkeepBaseUnitsPerDay: z.number().int().nonnegative().default(0),
  delegateFarming: z.boolean().default(false),
  openForBusiness: z.boolean().default(false),
  autoShipping: z.boolean().default(false),
  autoTaxPayment: z.boolean().default(false),
  ignoreSeasonPenalty: z.boolean().default(false)
});

export const CropDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  seedItemId: z.string().min(1),
  harvestItemId: z.string().min(1),
  fertilityCost: z.number().nonnegative().default(1),
  growthTurns: z.number().int().positive().default(240),
  preferredSeasons: z.array(z.enum(['spring', 'summer', 'autumn', 'winter'])).default(['spring', 'summer']),
  waterNeed: z.number().min(0).max(1).default(0.5),
  regrows: z.boolean().default(false),
  regrowTurns: z.number().int().positive().optional(),
  baseYield: z.number().int().positive().default(1),
  weedChance: z.number().min(0).max(1).default(0.1),
  strainMutationChance: z.number().min(0).max(1).default(0.15),
  requiresSunlight: z.boolean().default(true),
  glyph: z.string().length(1).default('*'),
  fg: z.string().default('#4ade80'),
  tags: z.array(z.string()).default([])
});

export const HusbandryYieldSchema = z.object({
  verb: z.enum(['milk', 'shear', 'collect_egg']),
  itemId: z.string().min(1),
  intervalTurns: z.number().int().positive().default(400),
  baseCount: z.number().int().positive().default(1),
  requiresFed: z.boolean().default(true)
});

export const HusbandryProfileSchema = z.object({
  speciesTag: z.string().min(1),
  feedTags: z.array(z.string().min(1)).default(['food:feed']),
  feedIntervalTurns: z.number().int().positive().default(300),
  forageConsumptionPerDay: z.number().nonnegative().default(1),
  yields: z.array(HusbandryYieldSchema).default([])
});
```

```ts
// src/types/colony.types.ts (key additions)
export type StockpileRole = 'general' | 'shipping' | 'shop_stock' | 'feed_trough';

export interface SettlementSiteState {
  readonly areaId: string;
  readonly siteId?: string | undefined;
  readonly name: string;
  readonly ownerEntityId?: EntityId | undefined;
  readonly ownerFactionId?: string | undefined;
  readonly taxJurisdictionId?: string | undefined;
  readonly hearthstoneEntityId?: EntityId | undefined;
  readonly rank: number;
  readonly rankProgress: number;
  readonly activePolicies: ReadonlyArray<string>;
  readonly shippingStockpileId?: string | undefined;
  readonly assignedShopkeeperIds: ReadonlyArray<EntityId>;
  readonly assignedInnkeeperIds: ReadonlyArray<EntityId>;
  readonly treasuryBaseUnits: number;
  readonly unpaidTaxBaseUnits: number;
  readonly missedTaxCycles: number;
  readonly lastEconomyCatchUpTurn: number;
  readonly lastTaxCycleDay: number;
}

export interface CropPlotState {
  readonly plotKey: string;
  readonly areaId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly tilled: boolean;
  readonly cropId?: string | undefined;
  readonly growthProgress: number; // 0..1
  readonly moisture: number; // 0..1
  readonly strainQuality: number; // >= 1.0
  readonly weedLevel: number; // 0..1
  readonly isMature: boolean;
  readonly lastUpdatedTurn: number;
}

export interface PastureZone {
  readonly id: string;
  readonly areaId: string;
  readonly name: string;
  readonly cells: ReadonlyArray<GridCoord3D>;
  readonly carryingCapacity: number;
  readonly speciesTags: ReadonlyArray<string>;
  readonly forageLevel: number; // 0..100
  readonly assignedEntityIds: ReadonlyArray<EntityId>;
  readonly lastUpdatedTurn: number;
}

export interface NoticeBoardState {
  readonly areaId: string;
  readonly lastRefreshCycle: number;
  readonly activeQuestIds: ReadonlyArray<string>;
}
```

### Step 2 — Unified Settlement Spine, Policies, Bed Quality & Stockpile Roles (SPOCs)
- **Files:**
  - `src/systems/labor/settlement_policy.system.ts` *(new)*
  - `src/systems/labor/settlement.system.ts` *(new)*
  - `src/systems/labor/stockpile.system.ts` (add `role` parameter & `findStockpilesByRole`, `collectStockpileItemEntities`)
  - `src/systems/psychology/preferences.system.ts` (wire `resolveActorBedQualityMultiplier` cleanly into `computeFocusWorkRateMultiplier`, neutral `1.0` default)
  - `src/core/ecs/ecs_spawner.ts` (hydrate `HusbandryComponent` from `template.husbandryProfile`)
  - `src/systems/companion_commands.system.ts` (guard `isPlayerControlledCompanion` against `role === 'livestock'`)

### Step 3 — Territory Fertility Cap, Farming & Pasture/Livestock Systems
- **Files:**
  - `src/systems/labor/farming.system.ts` *(new)*:
    - `computeAreaFertilitySummary(state, areaId)` -> `{ baseCap, farmerBonus, policyBonus, totalCap, cropDrain, weedDrain, totalUsed, utilizationRatio, growthPenaltyMultiplier }`
    - `executeFarmingVerb(state, actorId, verb, targetCoord, options?)` -> handles `till`, `sow`, `water`, `tend`, `harvest_crop`, `clear_weed`, adjacent seed-strain quality propagation, and `processQuestEvent` hooks.
    - `applyCropPlotCatchUp(state, areaId)` -> $O(1)$ monotonic watermark advancement using `readSeasonalCalendar` & `getActiveOutdoorWeatherAt`; abstracts delegated+autoShipping surplus harvests directly into `settlement.treasuryBaseUnits`.
  - `src/systems/labor/pasture.system.ts` *(new)*:
    - `createPastureZone`, `assignLivestockToPasture`, `executeHusbandryVerb` (`feed`, `milk`, `shear`, `collect_egg`), `applyPastureHusbandryCatchUp` ($O(1)$ monotonic watermark; refreshes pasture forage, updates fed status from feed troughs/forage, advances livestock yield timers to ready, and abstracts multi-cycle background surplus yields directly into `settlement.treasuryBaseUnits`).
  - `src/systems/labor/designation.system.ts` (accept optional `cropId` on `designateTile`), `src/systems/labor/job_blackboard.ts` (auto-emit farming & livestock husbandry jobs), `src/ai/labor.behavior.ts` (execute farming/husbandry jobs), `src/systems/apply.system.ts` (dispatch farming & husbandry verbs through `executeFarmingVerb` & `executeHusbandryVerb`).

### Step 4 — Delegated Shopkeeper, Innkeeper Lodging, Shipping Liquidation & Tax Catch-Up
- **Files:**
  - `src/systems/labor/settlement_economy.system.ts` *(new)*:
    - `computeDelegatedCommerceBonus(state, actorId)` -> reads `getRulesetContract(state).getActorSkillModifier(state, actorId, 'diplomacy')` + `'appraise'`.
    - `processShippingChestLiquidation(state, areaId)` -> values & liquidates items in `'shipping'` stockpiles into `treasuryBaseUnits` using `calculateItemPrice`.
    - `applySettlementEconomyCatchUp(state, areaId)` -> monotonic watermark per `settlement.lastEconomyCatchUpTurn` & `lastTaxCycleDay`: computes passive Shopkeeper sales (selling `'shop_stock'` items or passive craft/market margin scaled by skill + `openForBusiness` + rank), Innkeeper lodging/tourism income (scaled by guest bed quality + `tourismAppealBonus` + skill), policy daily upkeep, and jurisdiction-guarded property tax + M208 crime/standing delinquency hooks.
  - `src/rulesets/classic/classic_ruleset.ts` (extend `getClassicActorSkillModifier` to recognize `'appraise' | 'negotiation' | 'perform'`).

### Step 5 — Unified Analytical Catch-Up Wiring & Live Cadence
- **Files:**
  - `src/systems/physics/chunk_catchup.ts` (export `applyColonyAreaCatchUp(state, areaId)` chaining `applyCropPlotCatchUp`, `applyPastureHusbandryCatchUp`, `applySettlementEconomyCatchUp`).
  - `src/systems/map/chunk_streaming.ts`, `src/systems/map.system.ts`, `src/systems/world_time_skip.ts`, `src/core/simulation_cadence.ts` (invoke `applyColonyAreaCatchUp`).
  - `src/rendering/viewport_snapshot.ts` (render crop plot glyphs, pasture/shipping zone tints, and farming designation markers).

### Step 6 — Repeatable Civic Notice-Board Jobs & Source-Agnostic Synthetic Hubs
- **Files:**
  - `src/systems/quest.system.ts` (add `currency` and `fame` to `QUEST_REWARD_APPLIERS`; support `deliver`, `work_shift`, `escort`, `skill_performance` objective progress via `processQuestEvent`).
  - `src/systems/procedural-quest.system.ts` (add `resolveNoticeBoardJobsForArea`, `pruneExpiredNoticeBoardQuests`, repeatable civic job generation for *delivery, farmhand, harvest, tavern shift, escort, street performance*).
  - `src/systems/labor/settlement_hubs.ts` *(new)* (`buildHearthstoneHubDialogueTree`, `buildNoticeBoardHubDialogueTree`).
  - `src/systems/dialogue.system.ts` (register `HEARTHSTONE_HUB_DIALOGUE_ID` and `NOTICE_BOARD_HUB_DIALOGUE_ID` in `resolveDialogueTree`).
  - `src/systems/trigger/social_consequences.ts` (handle `open_dialogue`, `toggle_settlement_policy`, `assign_settlement_role`, `claim_settlement_treasury`, `complete_civic_shift`).

### Step 7 — Loader, Editor, Validator, Default Campaign Showcase & Live-Pipeline Tests
- **Files:**
  - `src/core/loader.ts`, `src/editor/workspace_file_service.ts`, `src/editor/blank_slate_campaign.ts`, `src/rendering/editor/editor_config.ts`, `src/editor/campaign_validator.ts`, `src/editor/validator/quest.validator.ts`, `src/editor/reference_index.ts`, `scripts/run-validator.ts`, `scripts/generate-ai-prompt-kit.ts`, `tests/_helpers/fixtures.ts`.
  - `public/data/campaigns/default/{policies.json,crops.json,items.json,entities.json,job_types.json,occupations.json,quest_templates.json,areas.json}`.
  - `tests/economy/homestead_farming_livestock.test.ts` *(new — Rule #22 authentic live-pipeline suite)*.
- **Verification & SSOT Sync (Phase 4):**
  - Run `./verify.sh` across all 8 stages (`tsc`, `format`, `lint`, `lint:arch`, `lint:deadcode`, `bun test`, `build`, `scripts/run-validator.ts`).
  - Update `docs/ssot/ssot_console.json`, regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts`, and update `docs/ARCHITECTURE.md` / `docs/MILESTONES.md`.
