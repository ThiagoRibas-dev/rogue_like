# M214–M217 Runtime Absorption & Pending Lane Digest

- **Live Global Runtime Fingerprint:** `f086a6b17783b6e81ecaa0efe657c3f3bfe86efa4196ee855dfbcacf5441c0ea`
- **Registered Primitive Families:** `220`
- **Families with Stale Recorded Fingerprints:** `51`
- **Anchor Diagnostics (Missing Files / Moved Symbols):** `83`
- **Generated Pending Sub-Lanes:** `49` covering `2435` pending rows

## Domain Ledger Status
| Domain | Total | Complete | Pending |
| :--- | ---: | ---: | ---: |
| `classes` | 360 | 360 | 0 |
| `spells` | 4654 | 2219 | 2435 |
| `feats` | 1966 | 1966 | 0 |
| `items` | 405 | 405 | 0 |
| `psionics` | 430 | 430 | 0 |
| `monsters` | 975 | 975 | 0 |
| `races` | 395 | 395 | 0 |
| `deities` | 38 | 38 | 0 |
| `rules` | 250 | 250 | 0 |

## Anchor Diagnostics (`file#symbol` Verification)
- `console:actor-breath-suffocation` (`schemas`): `src/types/campaign/entity.ts#ConfigSchema` -> **missing-symbol**
- `console:actor-hunger-satiation` (`schemas`): `src/types/campaign/entity.ts#ConfigSchema` -> **missing-symbol**
- `console:actor-life-stage-and-aging` (`runtimeEntryPoints`): `src/systems/lifecycle/age_stage.system.ts#registerActorAgeProfile` -> **missing-symbol**
- `console:actor-needs-motivation` (`runtimeEntryPoints`): `src/constants/schedule.constants.ts#CanonicalNeedKey` -> **missing-symbol**
- `console:actor-turn-lifecycle-windows` (`schemas`): `src/types/components/actor_components.types.ts#ActorTurnStartComponent` -> **missing-symbol**
- `console:actor-turn-lifecycle-windows` (`schemas`): `src/types/components/actor_components.types.ts#ActorTurnEndComponent` -> **missing-symbol**
- `console:ambition-track-and-progress` (`runtimeEntryPoints`): `src/systems/ending/ambition.system.ts#selectActorPrimaryAmbition` -> **missing-symbol**
- `console:ambition-track-and-progress` (`schemas`): `src/types/ending.types.ts#AmbitionComponent` -> **missing-symbol**
- `console:blank-slate-campaign-scaffold` (`runtimeEntryPoints`): `src/editor/workspace_file_service.ts#createBlankSlateCampaign — re-export surfaced through the workspace file service` -> **missing-symbol**
- `console:camp-watch-ambush-maintenance` (`schemas`): `src/types/campaign/entity.ts#ConfigSchema` -> **missing-symbol**
- `console:campaign-end-conditions-and-epilogue` (`runtimeEntryPoints`): `src/systems/ending/ambition.system.ts#resolveMatchingEpilogueFragments` -> **missing-symbol**
- `console:corpse-lifecycle` (`schemas`): `src/types/components/actor_components.types.ts#ComponentToPrune` -> **missing-symbol**
- `console:crime-bounty-jurisdiction` (`schemas`): `src/types/campaign/social.ts#BountyRecordSchema` -> **missing-symbol**
- `console:deceased-actor-archive` (`schemas`): `src/types/components/actor_components.types.ts#ComponentToPrune` -> **missing-symbol**
- `console:deed-witness-reaction` (`runtimeEntryPoints`): `src/constants/social.constants.ts#DEED_TAG_FRIENDLY_FIRE` -> **missing-symbol**
- `console:directed-opinion-calculation` (`schemas`): `src/types/campaign/social.ts#SocialRulesConfigSchema` -> **missing-symbol**
- `console:ecs-core-store` (`spoc`): `src/core/ecs/ecs_core.ts#updateSpatialIndex` -> **missing-symbol**
- `console:ecs-core-store` (`spoc`): `src/core/ecs/ecs_core.ts#getEntitiesAtPosition` -> **missing-symbol**
- `console:ecs-core-store` (`spoc`): `src/core/ecs/ecs_core.ts#resolveEntityDisplayName` -> **missing-symbol**
- `console:ecs-core-store` (`runtimeEntryPoints`): `src/core/ecs/ecs_core.ts#getEntitiesAtPosition — positional lookup used by map, combat, and interaction systems` -> **missing-symbol**
- `console:ecs-core-store` (`runtimeEntryPoints`): `src/core/ecs/ecs_core.ts#resolveEntityDisplayName — shared Name -> id -> icon display cascade consumed by HUD, message log, and inspect cards` -> **missing-symbol**
- `console:ecs-spatial-index` (`spoc`): `src/core/ecs/ecs_core.ts#updateSpatialIndex` -> **missing-symbol**
- `console:ecs-spatial-index` (`spoc`): `src/core/ecs/ecs_core.ts#patchSpatialIndexInPlace` -> **missing-symbol**
- `console:ecs-spatial-index` (`spoc`): `src/core/ecs/ecs_core.ts#getEntitiesAtPosition` -> **missing-symbol**
- `console:ecs-spatial-index` (`runtimeEntryPoints`): `src/core/ecs/ecs_lifecycle.ts#moveToLimbo — patches the index when packing entities into cold storage` -> **missing-symbol**
- `console:gestation-and-egg-incubation` (`runtimeEntryPoints`): `src/systems/lifecycle/gestation_egg.system.ts#advanceGestations` -> **missing-symbol**
- `console:grid-coordinate-math` (`runtimeEntryPoints`): `src/core/ecs/ecs_core.ts#getEntitiesAtPosition — hashes (x, y, z) spatial keys` -> **missing-symbol**
- `console:heir-succession-and-continuation` (`schemas`): `src/types/ending.types.ts#SuccessorCandidateSchema` -> **missing-symbol**
- `console:item-legacy-consecration-and-deeds` (`schemas`): `src/types/ending.types.ts#ItemLegacyComponent` -> **missing-symbol**
- `console:local-elapsed-time-maintenance` (`schemas`): `src/types/campaign/entity.ts#ConfigSchema` -> **missing-symbol**
- `console:local-elapsed-time-maintenance` (`schemas`): `src/types/components/actor_components.types.ts#IdentifierComponent` -> **missing-symbol**
- `console:movement-footprint-occupancy` (`runtimeEntryPoints`): `src/core/ecs/ecs_core.ts#updateSpatialIndex — expands a position into all occupied spatialIndex keys` -> **missing-symbol**
- `console:ownership-limbo-lifecycle` (`spoc`): `src/core/ecs/ecs_lifecycle.ts#collectOwnedEntityIds` -> **missing-symbol**
- `console:ownership-limbo-lifecycle` (`spoc`): `src/core/ecs/ecs_lifecycle.ts#moveToLimbo` -> **missing-symbol**
- `console:ownership-limbo-lifecycle` (`spoc`): `src/core/ecs/ecs_lifecycle.ts#ExtraEntityRefCollector` -> **missing-symbol**
- `console:ownership-limbo-lifecycle` (`runtimeEntryPoints`): `src/core/ecs/ecs_lifecycle.ts#collectOwnedEntityIds — floor transitions, limbo packing, save pruning, and death cleanup all route foreign-key traversal through this one walk` -> **missing-symbol**
- `console:ownership-limbo-lifecycle` (`runtimeEntryPoints`): `src/core/ecs/ecs_lifecycle.ts#moveToLimbo — cold-storage migration of an entity and everything it owns into another area` -> **missing-symbol**
- `console:reproduction-and-fertility` (`runtimeEntryPoints`): `src/systems/lifecycle/reproduction.system.ts#isDivergentGenealogy` -> **missing-symbol**
- `console:reputation-standing-ledger` (`schemas`): `src/types/campaign/meta.ts#RenownSkillConfigSchema` -> **missing-symbol**
- `console:reputation-standing-ledger` (`schemas`): `src/constants/reputation.constants.ts#FameTier` -> **missing-symbol**
- `console:reputation-standing-ledger` (`schemas`): `src/constants/reputation.constants.ts#InfamyTier` -> **missing-symbol**
- `console:rest-safety-evaluation` (`schemas`): `src/types/campaign/entity.ts#ConfigSchema` -> **missing-symbol**
- `console:settlement-economy-and-stockpiles` (`schemas`): `src/types/colony.types.ts#ColonyComponent` -> **missing-symbol**
- `console:sprite-mapping-generation` (`schemas`): `src/types/campaign.types.ts#SpritePackCatalogSchema` -> **missing-symbol**
- `console:sprite-mapping-generation` (`schemas`): `src/types/campaign.types.ts#SpritePack` -> **missing-symbol**
- `console:thought-stack-mood` (`schemas`): `src/types/campaign/meta.ts#ThoughtSlotSchema` -> **missing-symbol**
- `console:thought-stack-mood` (`schemas`): `src/types/campaign/meta.ts#MoodTierConfigSchema` -> **missing-symbol**
- `console:thought-stack-mood` (`schemas`): `src/types/campaign/meta.ts#InspirationTierConfigSchema` -> **missing-symbol**
- `console:thought-stack-mood` (`schemas`): `src/types/campaign/meta.ts#MentalBreakRuleSchema` -> **missing-symbol**
- `console:trigger-graph-evaluation` (`schemas`): `src/types/campaign/social.ts#ScheduleSchema` -> **missing-symbol**
- `console:world-storage-eviction-and-heir-traversal` (`spoc`): `src/core/ecs/ecs_world_storage.ts#mapAllWorldEntityComponents` -> **missing-symbol**
- `console:world-storage-eviction-and-heir-traversal` (`spoc`): `src/core/ecs/ecs_world_storage.ts#someWorldEntityComponents` -> **missing-symbol**
- `console:world-storage-eviction-and-heir-traversal` (`spoc`): `src/core/ecs/ecs_world_storage.ts#wakeEntityIntoActiveArea` -> **missing-symbol**
- `console:world-storage-eviction-and-heir-traversal` (`runtimeEntryPoints`): `src/core/ecs/ecs_world_storage.ts#wakeEntityIntoActiveArea` -> **missing-symbol**
- `console:world-storage-eviction-and-heir-traversal` (`schemas`): `src/types/game-state.types.ts#DormantChunkEntityRecord` -> **missing-symbol**
- `creatures:lifecycle-species-compatibility-and-taming` (`runtimeEntryPoints`): `src/rulesets/dnd35e/handle_animal_resolver.ts#applyAnimalTrainingResult` -> **missing-symbol**
- `skills:leadership-and-command-authority` (`runtimeEntryPoints`): `src/rulesets/dnd35e/command_authority.ts#resolveDnD35eCommandAuthorityMatrix` -> **missing-symbol**
- `console:cache-invalidation-on-bulk-advance` (`existingSpocToExtend`): `src/types/campaign/entity.ts#ConfigSchema` -> **missing-symbol**
- `console:cache-invalidation-on-bulk-advance` (`existingSpocToExtend`): `src/types/components/actor_components.types.ts#IdentifierComponent` -> **missing-symbol**
- `console:camp-watch-ambush-configuration` (`existingSpocToExtend`): `src/types/campaign/entity.ts#ConfigSchema` -> **missing-symbol**
- `console:declarative-breath-configuration` (`existingSpocToExtend`): `src/types/campaign/entity.ts#ConfigSchema` -> **missing-symbol**
- `console:declarative-corpse-yield-and-decay-configuration` (`existingSpocToExtend`): `src/types/components/actor_components.types.ts#ComponentToPrune` -> **missing-symbol**
- `console:declarative-rest-blocking-conditions` (`existingSpocToExtend`): `src/types/campaign/entity.ts#ConfigSchema` -> **missing-symbol**
- `console:spatial-index-epoch-versioning` (`existingSpocToExtend`): `src/core/ecs/ecs_core.ts#updateSpatialIndex` -> **missing-symbol**
- `console:spatial-index-epoch-versioning` (`existingSpocToExtend`): `src/core/ecs/ecs_core.ts#patchSpatialIndexInPlace` -> **missing-symbol**
- `console:spatial-index-epoch-versioning` (`existingSpocToExtend`): `src/core/ecs/ecs_core.ts#getEntitiesAtPosition` -> **missing-symbol**
- `cartridge:aoo-pushback-opposed-strength-displacement` (`existingSpocToExtend`): `src/rulesets/dnd35e/combat/tactical_doctrine.ts#computeDisplacementState` -> **missing-symbol**
- `cartridge:attacker-specific-cover-denial` (`existingSpocToExtend`): `src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts#resolveDnD35eRangedAttack` -> **missing-symbol**
- `cartridge:class-level-age-category-projection` (`existingSpocToExtend`): `src/systems/lifecycle/age_stage.system.ts#resolveActorAgeCategory` -> **missing-symbol**
- `cartridge:class-level-age-category-projection` (`existingSpocToExtend`): `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts#projectLifeStageModifiers` -> **missing-symbol**
- `cartridge:command-authority-duplicate-content-source` (`existingSpocToExtend`): `src/rulesets/dnd35e/command_authority.ts#resolveDnD35eCommandAuthorityMatrix` -> **missing-symbol**
- `cartridge:command-authority-duplicate-content-source` (`existingSpocToExtend`): `src/core/loader.ts#loadCampaignData` -> **missing-symbol**
- `cartridge:feat-granted-social-action-with-settlement-lookup` (`existingSpocToExtend`): `src/rulesets/dnd35e/skills/attitude_projection.ts#resolveAttitude` -> **missing-symbol**
- `cartridge:feat-to-linked-mount-modifier-projection` (`existingSpocToExtend`): `src/rulesets/dnd35e/templates.ts#hydrateCreatureSubtypes` -> **missing-symbol**
- `cartridge:feat-to-scaling-pool-contribution` (`existingSpocToExtend`): `src/rulesets/dnd35e/companions.ts#resolveAnimalCompanionEffectiveLevel` -> **missing-symbol**
- `cartridge:leadership-cohort-binding-enforcement` (`existingSpocToExtend`): `src/rulesets/dnd35e/leadership_resolver.ts#bindCohortEntityToMaster` -> **missing-symbol**
- `cartridge:metamagic-descriptor-extensions` (`existingSpocToExtend`): `src/rulesets/dnd35e/types/system/effect_system.types.ts#DnD35MetamagicDescriptorSchema` -> **missing-symbol**
- `cartridge:mounted-cover-reflex-bonus` (`existingSpocToExtend`): `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts#resolveActorDAG` -> **missing-symbol**
- `cartridge:noncanonical-reproduction-parameter-provenance` (`existingSpocToExtend`): `src/rulesets/dnd35e/lifecycle_resolver.ts#resolveDnD35eGestationProfile` -> **missing-symbol**
- `cartridge:settlement-community-size-eligibility` (`existingSpocToExtend`): `src/systems/labor/farming.system.ts#resolveFarmingYield` -> **missing-symbol**
- `cartridge:spell-created-cover-geometry-and-total-cover-thresholds` (`existingSpocToExtend`): `src/rulesets/dnd35e/skills.ts#resolveCoverState` -> **missing-symbol**
- `cartridge:spell-xp-cost-and-penance-assignment` (`existingSpocToExtend`): `src/rulesets/dnd35e/magic/spell_cast_resolver.ts#resolveSpellCastingPrerequisites` -> **missing-symbol**
- `cartridge:spell-xp-cost-and-penance-assignment` (`existingSpocToExtend`): `src/rulesets/dnd35e/equipment/item_crafting.ts#computeItemCraftingXPCost` -> **missing-symbol**

## Primitive Families Changed vs. Recorded Ledger Fingerprints
- `console:actor-step-routing` (console): `sha256:ed6fe...` -> `sha256:1f9d1...`
- `console:campaign-data-loader` (console): `sha256:d8fef...` -> `sha256:0234f...`
- `console:campaign-validation-pipeline` (console): `sha256:b83d4...` -> `sha256:3fd61...`
- `console:editor-document-controller` (console): `sha256:d95e8...` -> `sha256:60521...`
- `console:editor-reactive-store` (console): `sha256:f4a8b...` -> `sha256:66ba8...`
- `console:entity-displacement-kernel` (console): `sha256:db233...` -> `sha256:7388d...`
- `console:gravity-vertical-support` (console): `sha256:f77ba...` -> `sha256:9c67f...`
- `console:input-scope-priority-dispatch` (console): `sha256:9edf7...` -> `sha256:6a9f9...`
- `console:inspect-tooltip-projection` (console): `sha256:7aa59...` -> `sha256:3544c...`
- `console:keybind-presets-migration` (console): `sha256:d54ce...` -> `sha256:e1c1a...`
- `console:language-comprehension` (console): `sha256:1dffe...` -> `sha256:c9e43...`
- `console:movement-footprint-occupancy` (console): `sha256:4ffaa...` -> `sha256:52456...`
- `console:ruleset-contract-registry` (console): `sha256:673eb...` -> `sha256:7d1df...`
- `console:session-dom-menus` (console): `sha256:a262a...` -> `sha256:48df0...`
- `console:ssot-codebase-mapping` (console): `sha256:d39fd...` -> `sha256:79e3c...`
- `console:tactical-overlay-projection` (console): `sha256:51fc8...` -> `sha256:83580...`
- `console:tile-traversal-evaluation` (console): `sha256:bd8fa...` -> `sha256:7691c...`
- `console:ui-store-reactive-slices` (console): `sha256:40fbc...` -> `sha256:85cf8...`
- `console:validation-path-navigator` (console): `sha256:ea621...` -> `sha256:fd300...`
- `console:viewport-snapshot-projection` (console): `sha256:9195d...` -> `sha256:a256c...`
- `console:zod-form-renderer` (console): `sha256:8a32a...` -> `sha256:b3605...`
- `combat:action-economy` (cartridge): `sha256:7a2be...` -> `sha256:8190e...`
- `combat:attack-resolution` (cartridge): `sha256:f103a...` -> `sha256:975f0...`
- `combat:combat-maneuvers` (cartridge): `sha256:68dd7...` -> `sha256:a0d43...`
- `combat:damage-vitality` (cartridge): `sha256:9c00d...` -> `sha256:1b82e...`
- `combat:immunities-resistances` (cartridge): `sha256:7cbf3...` -> `sha256:b1186...`
- `combat:reactions-auras` (cartridge): `sha256:4c8c9...` -> `sha256:301ee...`
- `combat:saving-throws` (cartridge): `sha256:c3bf0...` -> `sha256:9907e...`
- `combat:special-attacks-breath` (cartridge): `sha256:67843...` -> `sha256:6b693...`
- `composition:declarative-effects` (cartridge): `sha256:34451...` -> `sha256:991c0...`
- `creatures:lifecycle-species-compatibility-and-taming` (cartridge): `sha256:182df...` -> `sha256:46509...`
- `creatures:statblock-hydration` (cartridge): `sha256:c92cd...` -> `sha256:a44da...`
- `creatures:summons-companions` (cartridge): `sha256:303cc...` -> `sha256:353be...`
- `divine:religious-class-patron-enforcement` (cartridge): `sha256:b1323...` -> `sha256:d9722...`
- `divine:turning-domain-powers` (cartridge): `sha256:2978d...` -> `sha256:63cdb...`
- `inventory:crafting-economy` (cartridge): `sha256:b4031...` -> `sha256:f8854...`
- `inventory:equipment` (cartridge): `sha256:c3e98...` -> `sha256:44dd2...`
- `live:cartridge-hooks` (cartridge): `sha256:70f6b...` -> `sha256:1f21d...`
- `magic:psionic-manifestation` (cartridge): `sha256:d40cf...` -> `sha256:2733c...`
- `magic:spell-targeting` (cartridge): `sha256:baee2...` -> `sha256:157a7...`
- `magic:spellcasting` (cartridge): `sha256:cb3a2...` -> `sha256:ea4bc...`
- `progression:class-levels` (cartridge): `sha256:3ed37...` -> `sha256:51c2a...`
- `progression:level-history-ledger` (cartridge): `sha256:c2cec...` -> `sha256:6ee65...`
- `progression:resource-pools-class-features` (cartridge): `sha256:6b1af...` -> `sha256:5d5df...`
- `skills:handle-animal-training` (cartridge): `sha256:af25b...` -> `sha256:e631b...`
- `skills:languages` (cartridge): `sha256:2a313...` -> `sha256:06a79...`
- `skills:leadership-and-command-authority` (cartridge): `sha256:432bf...` -> `sha256:6a50e...`
- `skills:ride-and-mount-handling` (cartridge): `sha256:d55f1...` -> `sha256:67b56...`
- `spatial:movement-reach` (cartridge): `sha256:d069f...` -> `sha256:7682d...`
- `spatial:senses-cover-stealth` (cartridge): `sha256:54832...` -> `sha256:11066...`
- `state:stat-dag-projection` (cartridge): `sha256:7c68e...` -> `sha256:732a8...`
