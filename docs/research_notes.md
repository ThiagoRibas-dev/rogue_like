# Phase 1 — Research Notes: Milestone 219 (Wave 219A — Tier-1 Console Extensibility, Corpus Blockers & Verification Coverage)

*Target Milestone:* [`docs/MILESTONES.md`](MILESTONES.md#L2896-L2904) — Milestone 219 (`67` of `118` Console gaps selected in Wave 219A; remaining `51` Console-internal gaps deferred to Wave 219B)  
*Source Backlog:* [`docs/dnd35e/corpus/catalogue/audit/gaps-console.jsonl`](dnd35e/corpus/catalogue/audit/gaps-console.jsonl)  
*Confirmed User Choices:*
1. **Wave 219A Scope (`67` Gaps):** Execute **Batch 13 (`14` gaps)**, **Task 219.1 Save-Schema Versioning (`2` gaps)**, the **remaining canonical D&D 3.5e entry-blocking gaps (`8` gaps across Batches 12 & 14)**, and **all `43` Batch 16 automated Console verification suites**. Defer the remaining `51` Console-internal non-blocking gaps (non-blocking Batch 12 schemas, Batch 14 geometry/physics extensions, Batch 15 tooling) to **Wave 219B**.
2. **Task 219.1 Save Compatibility Policy:** **Strict version rejection for unversioned saves** — no silent legacy coercion or auto-migration for unversioned `SerializedStreamingWorldState` / world-chunk envelopes or unversioned `DeceasedActorArchiveRecord` snapshots. Supported explicit older versions may map deterministically if defined, while missing/unversioned or out-of-range payloads raise explicit typed validation errors.
3. **Batch 16 Verification Schedule:** Land **all `43` Batch 16 automated Console test suites** in Wave 219A through live gameplay/controller/UI pipelines.

---

## 1. Wave 219A Gap Inventory (`67` Gaps Mapped Across 5 Tracks)

| Track | Scope Summary | Gap Count | Exact `gapId` Inventory |
| :--- | :--- | :---: | :--- |
| **Track A** | Task 219.1 Strict Chunk & Archive Schema Versioning | `2` | `console:world-chunk-schema-versioning-and-migration`, `console:archive-schema-versioned-restore-validation` |
| **Track B** | Open Vocabularies & Settlement Economy Authorability | `6` | `console:command-authority-domain-taxonomy-extensibility`, `console:companion-gambit-vocabulary-extensibility`, `console:farming-verb-vocabulary-extensibility`, `console:husbandry-verb-vocabulary-extensibility`, `console:settlement-role-vocabulary-extensibility`, `console:settlement-economy-policy-authorability` |
| **Track C** | Religion Unification, Item Lifecycle, Healing/Bleed & Environment Context Tags | `8` | `console:religion-clergy-rite-eligibility`, `console:religion-consequence-action-coverage`, `console:religion-deity-tenet-source-unification`, `console:item-activation-use-budget-calendar`, `console:item-triggered-actor-composition-path`, `console:natural-healing-rate-and-bleed-wounds`, `console:terrain-surface-layer-tags`, `console:vessel-location-context-tags` |
| **Track D** | Corpus-Blocking Simulation Kernels & Batch 12 Declarative Schemas | `8` | `console:multi-entity-displacement-transaction`, `console:dying-and-stabilization-state`, `console:inventory-capacity-encumbrance-parity`, `console:incoming-social-edge-query`, `console:declarative-breath-configuration`, `console:declarative-condition-predicate-registry`, `console:declarative-stance-and-doctrine-schema`, `console:declarative-disguise-modifier-hooks` |
| **Track E** | Batch 16 Automated Console Live-Pipeline Verification Coverage | `43` | All `43` `suggestedBatch: "Console live test and verification coverage"` suites covering Bootstrap/Persistence/IO (`11`), ECS/Inventory/Pools/Lifecycle (`11`), Triggers/Reactions/Traps/Schemes (`6`), and Input/Session/Telemetry/UI Primitives (`15`) |

---

## 2. Codebase Discovery & Bottleneck Audit

### Track A — Persistence, Chunk Buffers & Deceased Archive Validation (`2` gaps)
- **World Chunks & Streaming State (`src/types/world-chunk.types.ts`, `src/map/world_chunk.ts`, `src/core/chunk_store.ts`, `src/core/save.ts`):**
  - `serializeWorldChunkToBuffer` writes a binary header with `WORLD_CHUNK_BINARY_VERSION`, and `deserializeWorldChunkFromBuffer` throws on mismatch instead of reading a declared version-transform registry (`WorldChunkMigrationRegistry`) for supported older binary layouts while strictly rejecting malformed/unversioned layouts.
  - `SerializedStreamingWorldState` (`src/types/world-chunk.types.ts#L84-L99`) has **no `streamingWorldSchemaVersion` field at all**, meaning `rehydrateStreamingWorldAsync` (`src/core/chunk_store.ts`) and `deserializeGameState` (`src/core/save.ts`) cannot reject unversioned delta envelopes or detect SoA plane mismatches before hydrating chunks.
  - Note that `src/core/save.ts#L677-L682` already defines `IncompatibleSaveVersionError` and strict `[MIN_SUPPORTED_SAVE_SCHEMA_VERSION, CURRENT_SAVE_SCHEMA_VERSION]` checking for `SerializedGameState.saveSchemaVersion` — an existing canonical pattern to mirror cleanly.
- **Deceased Actor Archives (`src/types/game-state.types.ts#L171-L186`, `src/systems/deceased_archive.system.ts#L68-L76`):**
  - `DeceasedActorArchiveRecord` lacks an `archiveSchemaVersion` integer stamp. `restoreDeceasedActorToWorld` blindly restores archived components without validating version range or checking restored components against current campaign schemas.
  - `TRANSIENT_EXCLUDED_COMPONENTS` (`src/systems/deceased_archive.system.ts#L68-L76`) is a manual `Set<ComponentType>` listing 7 transient components; whenever new ECS components are added to `ComponentType`, developers can accidentally leak transient runtime state (or strip durable identity state) into saves because TypeScript does not enforce completeness across `ComponentType`.

### Track B — Closed Living-World Unions & Settlement Policy Constants (`6` gaps)
- **Command Authority & Gambits (`src/types/command_authority.types.ts`, `src/systems/companion_commands.system.ts`):**
  - `CommandAuthorityDomain` is a closed TypeScript union (`'battle' | 'work' | 'schedule' | 'mount'`). `evaluateCommandAuthorityMatrix` and `resolveActorCommandAuthorityProfile` only project these 4 keys.
  - `GambitConditionId` and `GambitActionId` are closed TS unions checked via switches inside `companion_commands.system.ts`; `upsertCompanionGambitRule` accepts arbitrary values or relies on static union typing without runtime campaign/ruleset registry validation.
- **Farming & Husbandry Verbs (`src/systems/labor/farming.system.ts`, `src/systems/labor/pasture.system.ts`, `src/systems/apply.system.ts`, `src/constants/verbs.constants.ts`):**
  - `FARMING_VERBS` (`till`, `sow`, `water`, `tend`, `harvest_crop`, `clear_weed`) and `HUSBANDRY_VERBS` (`feed`, `milk`, `shear`, `collect_egg`) are closed `const` sets/unions. Both `getValidFarmingVerbsForTile`/`executeFarmingVerb` and `getValidHusbandryVerbsForEntity`/`executeHusbandryVerb` branch directly on literal IDs, and `apply.system.ts#L62-L113` hardcodes those literals in `TOUCH_INTERACTION_VERBS` and dispatch switches.
  - `PastureZone` / `CropPlotState` lack a generic per-verb cooldown/readiness watermark map so campaign-authored verbs can track readiness cleanly without schema changes.
- **Settlement Civic Roles & Economy Policies (`src/types/colony.types.ts#L101-L120`, `src/systems/labor/settlement.system.ts`, `src/systems/labor/settlement_hubs.ts`, `src/systems/labor/settlement_economy.system.ts`, `src/systems/labor/settlement_policy.system.ts`, `src/constants/settlement.constants.ts`, `src/core/save.ts#L296-L301`):**
  - `assignSettlementRole` only allows `'shopkeeper' | 'innkeeper'`, `SettlementSiteState` stores separate `assignedShopkeeperIds` / `assignedInnkeeperIds` arrays, `settlement_hubs.ts` hardcodes dialogue choices for only those two roles, and `collectColonyStateRefs` in `save.ts` walks only those two arrays during sleep/wake foreign-key traversal.
  - `settlement_economy.system.ts` reads hardcoded tax intervals/delinquency constants from `settlement.constants.ts`, raw shop markups, and implicit skill ranks instead of reading a declarative economy policy block resolved through `resolveEffectiveSettlementPolicyProfile`.

### Track C — Religion Silos, Item Activation Lifecycle, Healing/Bleed & Environment Tags (`8` gaps)
- **Religion Unification (`src/systems/religion.system.ts`, `src/systems/dialogue.system.ts`, `src/systems/social/procedural_dialogue.ts#L61-L86`, `src/systems/trigger/social_consequences.ts#L34`, `src/systems/trigger/systemic.ts#L59`):**
  - **Clergy eligibility fragmentation:** `procedural_dialogue.ts` maintains hardcoded clergy occupation/role ID sets in `isActorClergy`, while `performClergyAtonementRite` in `religion.system.ts` checks patron deity compatibility without enforcing officiant clergy eligibility, letting direct or trigger callers bypass clergy rules.
  - **Duplicate Consequence Switcher + Import Cycle Risk:** `religion.system.ts` owns a private 3-case consequence handler (`heal`, `damage`, `apply_status`) that silently ignores any other consequence declared by `DeityDefinition` or prayer/wrath outcomes, and does not enforce nonlethal rebuke caps (`>= 1 HP`). Simply importing `applyConsequence` from `trigger.system.ts` inside `religion.system.ts` would create a **circular dependency** (`religion.system.ts` -> `trigger.system.ts` -> `trigger/social.ts` -> `trigger/social_consequences.ts` -> `religion.system.ts`). Extract a lower-level shared consequence-dispatch contract or isolate `performClergyAtonementRite` / consequence executor cleanly to keep dependency direction acyclic!
  - **Deity Tenet Fragmentation:** `evaluateDeedAgainstActorReligion` blends 4 overlapping sources (`DeityDefinition` reactions/taboos, cartridge `evaluateDeedAgainstReligion`, legacy `campaign.rules.religion.deityTenets`, and hardcoded fallback deed-tag sets), causing order-dependent favor/penance divergence and failing to reject duplicate declarations.
- **Item Activation Calendar & Composition (`src/types/campaign/item.ts`, `src/types/components/item_components.types.ts`, `src/systems/effects.system.ts`):**
  - Item & ability schemas cannot declare calendar-paced budgets (`maxUses` per `day | week | turn | custom` interval), so items like *Horn of Valhalla* or *3/week figurines* have no serializable world-clock refresh tracker.
  - `applyItemEffect` only supports mutations on existing targets (`ItemEffectTypeEnum`: `heal | damage | damage_nearest | damage_area | apply_status | identify | satiate`) and has no generic unit to spawn/resolve a bound creature, establish `ControllerLinkComponent`, enforce one-at-a-time uniqueness, or delegate control-contest checks to the active ruleset hook.
- **Natural Healing Rate & Bleed (`src/core/ecs/ecs_lifecycle.ts`, `src/systems/rest.system.ts`, `src/types/components/actor_components.types.ts`):**
  - HP recovery exists only inside rest/spell actions and delayed buffers; there is no Console per-round/cadence natural healing tracker, bleed wound component (`WoundComponent` or bleed instance ledger), or modifier hooks (`naturalHealingMultiplier`, `negateBleed`) needed for items like *Periapt of Wound Closure* or bleed-inducing weapons/feats.
- **Terrain Surface Layers & Vessel Context (`src/types/ruleset.types.ts`, `src/rulesets/dnd35e/semantic_tags.ts`, `src/types/campaign/world.ts`, `src/core/ecs/ecs_tags.ts`):**
  - Tile and area/zone projections lack optional `surfaceLayer` metadata (`material`: `'sand' | 'ash' | 'dust' | 'loose_earth' | string`, `depthInches` / `depthFeet`) and `vesselContext` (`aboardVessel`, `vesselType`) needed to project Layer-A semantic self-tags (`surface:sand`, `surface:ash`, `context:aboard_vessel`).

### Track D — Corpus-Blocking Simulation Kernels & Batch 12 Declarative Schemas (`8` gaps)
- **Atomic Multi-Entity Displacement (`src/systems/movement_displacement.ts`, `src/core/ecs/ecs_batch.ts`):**
  - `displaceEntityStep` and `displaceEntityAlongVector` operate on one entity at a time. Swapping two entities fails mid-way because each entity still occupies the other's destination footprint until the first move commits. Needs `displaceEntitiesTransaction(state, requests)` computing symmetric exclusion of all co-moving participants' origin footprints and committing all moves atomically through `withEcsBatchState`.
- **Dying, Stabilization & Unified Death Payload (`src/systems/death.system.ts`, `src/types/components/actor_components.types.ts`, `src/types/events.types.ts`):**
  - Any actor with `DeathComponent` is removed synchronously in one pass in `processDeathSystem`. Corpse creation, deceased archive snapshotting, and memorial logging pass ad-hoc fields instead of consuming one canonical `ActorDeathEventPayload`. Adding a Console `VitalityState` lifecycle (`alive | dying | stable | dead`) with ruleset-delegated downed thresholds & stabilization rolls keeps 0 HP / negative HP actors in world play cleanly while firing death, corpse, archive, and XP hooks strictly once upon final death.
- **Reconciled Inventory Capacity (`src/systems/inventory.system.ts`, `src/systems/shop.system.ts`, UI inventory projection):**
  - `getEffectiveCapacity` computes item-count capacity (`baseCapacity + equipped carryBonus`) while UI displays weight (`currentWeightLbs / maxWeightLbs`), creating drift between pickup rejection, shop buy checks, and HUD indicators. Both must read one shared `evaluateInventoryCapacity(state, entityId, candidateItemWeight?)` SPOC combining count capacity (with `equippable.carryBonus`) and weight capacity/encumbrance tier.
- **Indexed Incoming Social Edges (`src/systems/social/social_graph.system.ts`):**
  - `SocialGraphComponent` stores outgoing edges per actor (`edges[targetKey]`), forcing O(N) whole-world scans (`hasAnySocialGraphReferenceTo`) and leaving reverse queries (*who admires/fears/hates X?*) missing. Keeping `SocialGraphComponent`'s serialized shape unchanged preserves save compatibility while deriving/maintaining an in-memory/transient reverse-lookup index (`getIncomingSocialEdges(state, targetId)`), rebuilt on load/deserialization and kept in sync inside `writeSocialEdge` / `removeSocialEdge` / `pruneDeadActor`.
- **4 Batch 12 Corpus-Blocking Declarative Schemas:**
  - `console:declarative-breath-configuration`: Replace hardcoded `20` turns and `999` drowning damage in `src/systems/breath.system.ts` with `rules.breath` campaign defaults + `ruleset.resolveActorBreathProfile` hook.
  - `console:declarative-condition-predicate-registry`: Add extensible custom predicate/consequence schema variants (`custom_predicate` / registry handlers) + `priority` / `dependsOnTriggerIds` topological evaluation order in `src/systems/trigger.system.ts` (replacing fragile array-order linear loop).
  - `console:declarative-stance-and-doctrine-schema`: Add `stanceGroups` to `CampaignDataSchema` (group ID, exclusive toggle rule, members, projected self tags) and add `TacticalDoctrineSchema` in campaign/actor schemas so persisted `TacticalDoctrineComponent` dials and stance selections validate cleanly at load/save boundaries.
  - `console:declarative-disguise-modifier-hooks`: Move hardcoded `MAX_DISGUISE_SUSPICION = 100`, `DISGUISE_SCRUTINY_RADIUS_TILES = 4`, observer suspicion rate, and per-turn suspicion decay into declarative `rules.disguise` config + `observerModifier` hooks in `src/systems/disguise.system.ts`.

### Track E — Batch 16 Automated Console Test Coverage (`43` gaps)
- Audit of `tests/` confirms active Bun test infrastructure is healthy, with 43 named Console families lacking direct verification (11 Bootstrap/Persistence/IO, 11 ECS/Inventory/Pools/Lifecycle, 6 Triggers/Reactions/Traps/Schemes, 15 Input/Session/Telemetry/UI). Consolidating them into focused domain test files matching each gap's `requiredTests` guarantees every Console SPOC is exercised via genuine runtime paths rather than mocks.

---

## 3. Console Generalization & Anti-Silo Decision Table (`AGENTS.md` Phase 1.1)

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| Closed living-world vocabularies (`command`, `gambit`, `farming`, `husbandry`, `settlementRole`, `economyPolicy`) | Shared Baseline + Campaign Merged Registry pattern (`resolveOpenRegistry<T>(baseline, campaignMap)`) | Eliminates 6 brittle TS unions in one consistent pattern; editor dropdowns and validators auto-discover custom mod entries | Keep action executors bounded to declarative preconditions, costs, yields, statuses, and triggers — **do not** build an imperative scripting VM | **Generalize** |
| Religious consequences (`religion.system.ts` 3-case switch) | Canonical `applyConsequence` dispatcher (extracted cleanly below trigger orchestration) | Eliminates silent drops on divine prayers/curses; unlocks quests, summons, items, faction shifts, and nonlethal rebukes automatically | Do **not** couple D&D alignment/domain math into Console dispatch; keep patron-specific flavor in `RulesConfig` & Cartridge hooks | **Consolidate** |
| Clergy eligibility & deity tenets | Single `canActorOfficiateRite(state, actorId, deityId)` + single canonical tenet resolver | Removes divergent checks between procedural dialogue, triggers, and direct rites; enforces deterministic ambiguity errors | Do **not** break D&D 3.5e domain/prestige nuances — expose an optional Cartridge override (`ruleset.canActorOfficiateRite`) | **Consolidate** |
| Item calendar budgets & summoning composition | Generic `ActivationBudgetState` + `spawn_actor_link` `ItemEffect` schema | Serves figurines, relics, wands, class 1/day abilities, and binding items identically using world-clock turns | Do **not** store system wall-clock timestamps; derive all resets strictly from `globalTurn` / `worldClock` ticks | **Generalize** |
| Natural healing, bleed wounds & dying/stabilization | `WoundState` + `VitalityLifecycleState` + unified `ActorDeathEventPayload` | Separates unconscious/dying/stable play from synchronous corpse removal; unifies corpse, archive, XP, and memorial hooks | Keep D&D exact `-10 HP` and `CON` stabilization DC formula in the D&D Cartridge; Console holds generic threshold & turn-tick contract | **Generalize** |
| Atomic multi-entity displacement | `displaceEntitiesTransaction(state, requests)` sharing `withEcsBatchState` & `DisplacementResult` | Unblocks swaps, transpositions, grapples, and formation shifts using existing footprint collision geometry | Do **not** merge targeting/save checks into movement kernel; caller supplies validated move tuples | **Generalize** |
| Terrain surface layers & aboard-vessel tags | Environment context projection fields (`surfaceLayer`, `vesselContext`) in tag projector | Feeds Sandstorm/Stormwrack and biome mechanics declaratively through Layer-A self-tags without physics rewrites | **Scope-Bound:** Do **not** build fluid/sand-dune particle physics or ship helm navigation in Wave 219A | **Scope-Bound** |
| Chunk envelope & deceased archive versioning | Explicit schema version headers + exhaustive `Record<ComponentType, ArchivePolicy>` | Prevents silent SoA plane corruption and prevents future ECS components from leaking transient runtime handles into archives | **Strict Gate:** Per confirmed decision, unversioned payloads fail loudly with structured errors — zero silent coercion | **Strict Gate** |
| Derived incoming social-edge lookup | WeakMap/transient reverse index keyed cleanly off `SocialGraphComponent` + load-time rebuild | Gives O(1) reverse social queries without bloating serialized save files or changing save component schemas | Do **not** persist duplicate reverse-edge maps into save JSON | **Generalize** |

---

## 4. Existing Primitives & Fragmentation Audit (SPOC)

| Concern | Existing SPOC Anchor(s) | Fragmentation / Duplication Discovered | Phase 2 Action |
| :--- | :--- | :--- | :--- |
| **Save Schema Version Gate** | `src/core/save.ts#deserializeGameState` (`IncompatibleSaveVersionError`) | Streaming world envelope (`SerializedStreamingWorldState`) and `DeceasedActorArchiveRecord` lack version checks | Extend pattern to chunk envelope (`streamingWorldSchemaVersion`) and archive records (`archiveSchemaVersion`) |
| **Clergy Eligibility** | `src/systems/social/procedural_dialogue.ts#isActorClergy` vs `src/systems/religion.system.ts#performClergyAtonementRite` | Hardcoded role/occupation lists in dialogue, bypassed completely by direct `performClergyAtonementRite` and `perform_atonement` triggers | Move canonical `canActorOfficiateRite` SPOC to `religion.system.ts`; route dialogue, triggers, and direct rites through it |
| **Consequence Dispatch** | `src/systems/trigger.system.ts#applyConsequence` vs private switch in `religion.system.ts` | Private 3-case consequence switch inside `religion.system.ts` ignores non-combat trigger consequences | Extract acyclic shared consequence executor helper; route both `trigger.system.ts` and `religion.system.ts` through it |
| **Deity Tenets** | `src/systems/religion.system.ts#evaluateDeedAgainstActorReligion` | Merges 4 competing tenet maps + hardcoded deed tags with undefined precedence | Consolidate onto single canonical `resolveCanonicalDeityTenets` SPOC + load validation rejecting conflicts |
| **Settlement Role Assignment** | `settlement.system.ts#assignSettlementRole`, `settlement_hubs.ts`, `save.ts#collectColonyStateRefs` | Hardcoded `'shopkeeper' | 'innkeeper'` branches across assignment, hub dialogue, economy catch-up, and save pruning | Replace with open `settlementRoles` registry + `assignedRoles` map (keeping synced legacy array mirrors for shopkeeper/innkeeper) |
| **Inventory Capacity & Encumbrance** | `src/systems/inventory.system.ts#getEffectiveCapacity` vs UI `UIInventoryModel` weight calculator | Item-count slot limits vs weight-lbs encumbrance calculated separately and can disagree at pickup/shop boundaries | Unify onto shared `evaluateInventoryCapacity(state, entityId, incomingItemWeightLbs?)` SPOC |
| **Death & Corpse/Archive Hand-Off** | `src/systems/death.system.ts#processDeathSystem` | Ad-hoc inline calls to `recordSocialTargetDeath`, `archiveDeceasedActor`, `spawnCorpseForSlainEntity`, and `grantXp` | Route through canonical `ActorDeathEventPayload` builder and `VitalityState` lifecycle guard |

---

## 5. Three-Tier & Declarative Purity Check ("New Content Mod" Litmus Test)

> *"If a campaign author adds a brand-new JSON entry with this same behavior tomorrow, would they have to edit a `.ts` file?"*

- **Tier 1 Console (`src/types/`, `src/core/`, `src/systems/`):** Owns all generic schemas, open registry resolution helpers (`resolveOpenRegistry`), world-clock activation calendars, atomic multi-displacement, vitality states, incoming social index, and strict save/archive validation. Zero D&D 3.5e class/feat/spell IDs.
- **Tier 2 Ruleset Cartridge (`src/rulesets/dnd35e/`, `src/rulesets/classic/`):** Supplies optional hooks (`resolveActorBreathProfile`, `resolveVitalityThresholdAndStabilization`, `resolveControlContest`, `canActorOfficiateRite`, `projectEnvironmentTags`) without modifying Console loops.
- **Tier 3 System Content (`public/data/campaigns/default/`, campaign JSONs):** Authors custom domains, gambits, farming/husbandry verbs, civic roles, settlement economy policies, deity tenets, stance groups, breath/disguise overrides, surface-layer tile attributes, and item activation budgets declaratively. **Litmus Result:** **PASS** across all 24 implementation gaps — no TypeScript changes required for modders adding new entries.

---

## 6. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| :--- | :--- | :--- | :--- |
| Strict `streamingWorldSchemaVersion` & `archiveSchemaVersion` + exhaustive `ComponentType` policy map | Chunk writers, save serializer, `archiveDeceasedActor`, test fixture builders | `rehydrateStreamingWorldAsync`, `deserializeGameState`, `restoreDeceasedActorToWorld` reject invalid/unversioned inputs cleanly | Save round-trip tests (`save.test.ts`, `chunk_streaming*.test.ts`, `deceased_archive*.test.ts`) must emit valid stamped versions |
| Open registries for command authority, gambits, farming, husbandry, civic roles, economy policies | `CampaignDataSchema`, `loader.ts` normalization, `VERBS` / `TOUCH_INTERACTION_VERBS` open lookup | Companion orders AI/UI, `apply.system.ts` verb discovery, `settlement_hubs.ts`, `settlement_economy.system.ts`, `collectColonyStateRefs` | Campaign Editor dropdown discovery, campaign validator reference checks, `default` campaign showcase compatibility |
| Cycle-free Religion Consequence Dispatch + Clergy Eligibility + Tenet Unification | `DeityDefinitionSchema`, `ReligionRulesConfigSchema`, `trigger/social_consequences.ts` | Altar pray/offer intents, procedural dialogue atonement offers, reputation deed scoring, `applyConsequence` | Campaign validator flags duplicate/conflicting tenets and unsupported religion consequences cleanly |
| Item Activation Calendar + Actor Composition Path | `ItemDefinitionSchema`, `ItemEffectDefinitionSchema`, `use_ability` / `use_item` intents | `processUseItemIntent`, `processUseAbilityIntent`, `ControllerLinkComponent`, `worldClock` tick resets | Campaign editor forms for items/effects, `ControllerLink` cleanup on expire/replacement |
| Natural Healing/Bleed + Dying/Stabilization + Unified Death Payload | Combat/hazard damage pipeline, turn-end maintenance, `WoundComponent` / status modifiers | `VitalityState` transitions, `processDeathSystem`, corpse spawn, deceased archive, XP grant, Chronicle logs | HUD vitality badges (`Dying` / `Stable` / `Bleeding`), save round-trip preservation of dying/wound components |
| Atomic Multi-Displacement + Surface/Vessel Tags + Batch 12 Schemas | Spell/ability transposition callers, tile/area JSON metadata, `breath`/`disguise`/`stance`/`trigger` configs | `ecs_spatial` batch index updates, Layer-A tag projection, priority-ordered global triggers, suspicion decay | Batch 16 tests + `lint:arch` dependency validation + SSOT regeneration |

---

## 7. Task-Specific Research Considerations *(Self-Extending)*

1. **Q1 — How do we prevent a circular runtime dependency when routing `religion.system.ts` consequences through the trigger consequence engine?**  
   *Finding:* Currently `trigger/social_consequences.ts#L34` imports `performClergyAtonementRite` from `religion.system.ts`, while `religion.system.ts#L59` imports `applyHealAndCureConsequence` from `trigger/systemic.ts`. Direct import of `applyConsequence` from `trigger.system.ts` inside `religion.system.ts` creates a cycle violating clean modular architecture (`religion -> trigger -> trigger/social -> trigger/social_consequences -> religion`).  
   *Resolution:* Introduce a clean dispatch injection or split consequence handlers into a shared lower module (`src/systems/trigger/consequence_registry.ts` registered at bootstrap/trigger load, or move `performClergyAtonementRite` + clergy eligibility into `src/systems/religion/clergy_rites.ts` so `trigger/social_consequences.ts` calls `clergy_rites.ts`, while `religion.system.ts` delegates consequences via an acyclic `consequence_executor.ts` without back-edges). Verify with `bun run lint:arch`.

2. **Q2 — How does `DeceasedActorArchiveRecord` guarantee future ECS components never silently leak transient runtime handles into archives?**  
   *Finding:* `TRANSIENT_EXCLUDED_COMPONENTS` in `deceased_archive.system.ts` is an incomplete `Set` (7 entries). Any newly created runtime-only component is silently archived by default.  
   *Resolution:* Replace the hardcoded `Set` with an exhaustive `COMPONENT_ARCHIVE_POLICY: Record<ComponentType, 'archive' | 'omit_transient'>` typed via `satisfies Record<ComponentType, ...>` in `deceased_archive.system.ts` (or `src/constants/archive.constants.ts`). TypeScript compile (`tsc --noEmit`) will immediately fail if any future `ComponentType` is omitted without an explicit archival decision.

3. **Q3 — How do we preserve backward behavior for shipped campaigns while making 6 closed vocabularies open (`Batch 13`)?**  
   *Finding:* Shipped campaigns (`default`, `shroudgarde`, etc.) omit explicit campaign definitions for default farming verbs (`till`, `sow`, `water`, `tend`, `harvest_crop`, `clear_weed`), husbandry verbs (`feed`, `milk`, `shear`, `collect_egg`), authority domains (`battle`, `work`, `schedule`, `mount`), and civic roles (`shopkeeper`, `innkeeper`).  
   *Resolution:* Define canonical Console baseline maps in `src/constants/` and merge via `resolveMergedRegistry(BASELINE, campaignSection)`. Campaign entries with matching keys override baseline tuning safely while custom keys extend the vocabulary without breaking existing campaigns. Keep `assignedShopkeeperIds` / `assignedInnkeeperIds` projected in sync with `assignedRoles` until legacy callers are retired.

4. **Q4 — Will derived incoming social-edge indexing hurt determinism or save size?**  
   *Finding:* Storing reverse social edges inside `GameState` save payloads duplicates `SocialGraphComponent.edges`, risking desync and larger saves.  
   *Resolution:* Keep `SocialGraphComponent` save format untouched. Maintain a deterministic derived cache (`WeakMap<GameState['components'], Map<EntityId, IncomingSocialEdgeEntry[]>>` or incremental index rebuilt cleanly on deserialization and updated/invalidated immutably via `writeSocialEdge` / component updates) so save serialization size is zero bytes heavier and replay/load results are 100% deterministic.

5. **Q5 — How should existing chunk/archive tests be reconciled under Confirmed Decision 2 (Strict Rejection for Unversioned Saves)?**  
   *Finding:* Any unit test constructing raw fake `SerializedStreamingWorldState` or `DeceasedActorArchiveRecord` objects without `streamingWorldSchemaVersion` / `archiveSchemaVersion` will trigger the strict rejection gate once Track A lands.  
   *Resolution:* Update all legitimate test save/archive builders in `tests/` to stamp `CURRENT_STREAMING_WORLD_SCHEMA_VERSION` / `CURRENT_ARCHIVE_SCHEMA_VERSION`, and add explicit negative assertions verifying that unversioned/corrupt envelopes throw `IncompatibleSaveVersionError` (or structured rejection diagnostics) cleanly rather than coercing bad data.

---

## Research Phase Gate Checklist
- [x] **Console Generalization & Anti-Silo Trade-Off Check** completed with full Verdict Matrix.
- [x] **Existing Primitives & Fragmentation Audit (SPOC)** completed across all 24 implementation gaps + 43 Batch 16 suites.
- [x] **Three-Tier & Declarative Purity Check** + *"New Content Mod" Litmus Test* verified.
- [x] **Cascading Effects Matrix (`Upstream / Downstream / Lateral`)** mapped across schemas, systems, validators, and saves.
- [x] **Task-Specific Research Considerations *(Self-Extending)*** (5 explicit questions investigated and answered).
