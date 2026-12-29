# Milestone 254d — Phase 1 Research Notes
## Tier 1/2 Environmental, Hazard, Material & Corpse Profiles

> **Status:** Phase 1 Research Pass (Awaiting User Confirmation before Phase 2 Implementation Plan)
> **Scope Reference:** `docs/MILESTONES.md` (Milestone 254d, Tasks 254d.1 & 254d.2) & `docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md` (§2, §4.4, §5 Keep-As-Is Registry)

---

## 0. Executive Problem Summary

Across the environmental simulation, tactical floor hazards, special materials, and corpse pipelines, behavior is currently derived by string-sniffing IDs (`fieldType.includes('fire')`), hardcoded magic literals (`unpackFluidKindCode(byte) === 2`), duplicated tag lists (`caltrops_hazard` / `marbles_hazard` / `flammable_oil` / `smoke_emitter` repeated in 4 files), parallel `switch (material)` blocks, and 11 D&D-specific `creatureType` checks sitting inside Tier 1 `corpse.system.ts`.

Milestone 254d replaces these scattered conditionals with **single-point declarative profile resolvers**, **ordered polymorphic strategies**, and **tag-driven tables**:

1. **Task 254d.1 — Tier 1 Environmental Profiles:**
   - `FieldBehaviorProfile` (`resolveFieldBehaviorProfile` + shared `findFieldIdByBehavior` / `findFireFieldId`)
   - `FluidBehaviorProfile` (`FLUID_BEHAVIOR_PROFILES` + `resolveFluidBehaviorProfile`)
   - `CrossingBehaviorProfile` (`CROSSING_BEHAVIOR_PROFILES` + `resolveCrossingBehaviorProfile`)
2. **Task 254d.2 — Tactical Floor Hazards, Tool-Apply Strategies, Special Materials & Corpse Harvesting:**
   - Declarative floor-hazard deployment & step profiles + `TOOL_APPLY_STRATEGIES` in `dungeon_skill_verbs.ts`
   - Data-driven `MaterialDefinition` + Tier 2 `SPECIAL_MATERIAL_PROFILES` unifying `special_materials.ts` & `weapon_profile_parser.ts`
   - Tag-driven `DEFAULT_CORPSE_HARVEST_RULES` + `FieldBehaviorProfile.incineratesCorpse` in Tier 1 `corpse.system.ts`

---

## 1. Console-First Composition & Anti-Silo Trade-Off Check

### Generalization & Anti-Silo Decision Table

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Composition Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Field chemistry, thermal emitters, camp light, corpse incineration** (`field.system.ts`, `fluid_physics.ts`, `temperature_physics.ts`, `rest.system.ts`, `corpse.system.ts`) | Tier 1 `FieldBehaviorProfile` + `resolveFieldBehaviorProfile(def, fieldType)` + `findFieldIdMatchingBehavior(state, pred)` in `src/utils/field_profiles.ts` | Eliminates 15+ `fieldType.includes(...)` sniffs across 5 Tier 1 systems and deduplicates `findFireFieldId` vs `findThermalFireFieldId`. Enables custom campaign fields (e.g., `brimstone_flame`, `glacial_mist`) to participate in chemistry, heat diffusion, camp light, and corpse incineration purely via JSON `tags` or optional `FieldDefinition` properties. | Do **not** embed D&D 3.5e spell save math or `parseSimpleDiceTotal` (scheduled for M254f) in `FieldBehaviorProfile`. Keep it a pure, allocation-light data projection with zero ECS mutation. | **LIFT TO TIER 1** (`src/utils/field_profiles.ts`) |
| **Fluid flow viscosity, thermal anchoring, contact damage, phase rules, shallow evaporation** (`fluid_physics.ts`, `temperature_physics.ts`, `chunk_catchup.ts`) | Tier 1 `FLUID_BEHAVIOR_PROFILES: Readonly<Record<FluidKind, FluidBehaviorProfile>>` + `resolveFluidBehaviorProfile(kindOrCode)` in `src/utils/fluid_profiles.ts` (or `src/systems/physics/fluid_codec.ts`) | Eliminates magic literal `=== 2` in `temperature_physics.ts:150`, hardcoded `Water \| Oil` evaporation check in `chunk_catchup.ts:72`, and 4 separate `kind === 'magma'` checks in `fluid_physics.ts`. Single table governs thermal anchor, equalization cadence (`1` vs `2` turns), contact damage descriptor, shallow evaporation, and phase-transition thresholds. | Do **not** widen the 3-bit `FluidKindCode` (`0..7`) packed into `WorldChunk.fluid` `Uint8Array` or serialize profile objects into chunks/saves. Keep phase-transition *effects* (obsidian tile mutation, `frozen_surface` crossing spawn, fire field spawn) in `fluid_physics.ts` reading parameters from the profile so `fluid_profiles` stays pure and acyclic. | **LIFT TO TIER 1** (pure profile table + code lookup) |
| **Crossing render palette, traversal cost, charge blocking, chemistry tags, expiry messages, rig defaults** (`crossing.system.ts`, `movement_displacement.ts`, `region_graph.ts`, `field.system.ts`, `terrain_traversal_resolver.ts`) | Tier 1 `CROSSING_BEHAVIOR_PROFILES: Readonly<Record<CrossingKind, CrossingBehaviorProfile>>` + `resolveCrossingBehaviorProfile(kind)` in `src/utils/crossing_profiles.ts` | Eliminates 3× duplicated `crossingKind === 'bridge' ? 1 : 2` (including `src/map/region_graph.ts:116`!), fixes the hardcoded `'The frozen ice sheet thaws and gives way!'` bug in `crossing.system.ts:237` for non-ice crossings, and removes hardcoded `crossingKind === 'frozen_surface'` in `field.system.ts:160`. Placing in `src/utils/` lets `src/map/region_graph.ts` import it cleanly under downward dependency rules (`map → utils`). | Do **not** move D&D 3.5e `Use Rope DC 10` / `silk_rope +2` checks out of Tier 2 `terrain_traversal_resolver.ts`; Tier 2 consumes `profile.defaultMaxRigRangeTiles` and `profile.defaultRequiredSkill`/`defaultSkillDc` as defaults while owning d20 skill resolution. | **LIFT TO TIER 1** (`src/utils/crossing_profiles.ts`) |
| **Tactical floor hazards & item deployment** (`floor_hazard_item_utils.ts`, `floor_hazard_resolver.ts`, `splash_weapon_resolver.ts`, `dungeon_skill_verbs.ts`) | Tier 1 `ItemDefinition.deployment` (already exists!) + optional `FieldDefinition.stepHazard` descriptor (generic `kind: 'puncture' \| 'slippery'` + numeric params) + Tier 1/2 `isDeployableFieldItem(itemDef)` SPOC | `ItemDefinition.deployment` (`{ fieldId, duration }`) is ALREADY populated in `caltrops.json`, `marbles.json`, `oil_flask.json`, `smokestick.json`! Checking `itemDef.deployment !== undefined` (+ single-point fallback for legacy tag-only items) removes 4× duplicated 4-tag lists (`caltrops_hazard`, `marbles_hazard`, `flammable_oil`, `smoke_emitter`). Optional `FieldDefinition.stepHazard` lets campaigns author custom hazards (`alchemical_tar`, `bone_shards`) in JSON while Tier 2 `floor_hazard_resolver.ts` runs D&D 3.5e Foot AC / Balance checks against it. | Do **not** move D&D 3.5e Foot AC (`10 + size + dex + footwear`), `Speed` halving status, or `Balance` check rules into Tier 1 Console. Also **respect §5 Keep-As-Is Registry**: touch ONLY L325–330 of `splash_weapon_resolver.ts` to call the shared `hasDeployableFieldConfig` SPOC. | **HYBRID:** Schema/predicate in Tier 1 (`FieldDefinition.stepHazard`, `resolveFieldBehaviorProfile`); d20 combat/skill resolution stays in Tier 2 |
| **Tool `apply` verb dispatch** (`dungeon_skill_verbs.ts:676–815`) | Tier 2 ordered `TOOL_APPLY_STRATEGIES: ReadonlyArray<ToolApplyStrategy>` inside `src/rulesets/dnd35e/skills/` | Flattens 135 lines of nested `if (target.type === ...)` / `toolTags.includes(...)` branches into self-contained polymorphic strategy units (`reach_probe`, `door_spike`, `rig_crossing`, `deploy_floor_hazard`, `repair_tool`, `identify_potion`, `apply_restraints`). Each unit owns its `targetTypes`, `matches(...)`, and `execute(...)`. | Keep in Tier 2 (`dnd35e/skills/`) — these handlers call D&D 3.5e resolvers (`resolveCraftAlchemyPotionIdentify`, `resolveRigCrossingWithGear`, `deployTacticalFloorHazardItem`). Tier 1 `apply.system.ts` already delegates via `ICartridgeHooks`. | **TIER 2 POLYMORPHIC REGISTRY** |
| **Special material physics & equipment modifiers** (`src/utils/material_registry.ts`, `src/rulesets/dnd35e/equipment/special_materials.ts`, `weapon_profile_parser.ts`) | Tier 1 `MaterialDefinition` extensions (`weightMultiplier`, `ignoresHardnessBelow`, `bypassTags`, `aliases`) + optional `equipmentModifiers` vs Tier 2 `SPECIAL_MATERIAL_PROFILES` consuming `resolveMaterialDefinition` | Unifies 3 parallel `switch (material)` / `if (isMithral)` blocks in `special_materials.ts` AND the hardcoded 5-material loop in `weapon_profile_parser.ts:224–235`. Unlocks custom campaign materials (`starmetal`, `orichalcum`, `chitin`) across armor, weapons, weight, hardness, and DR bypass without `.ts` edits. | **Boundary risk (see Q1 below):** D&D 3.5e-specific fields (`maxDexBonusDelta`, `asfDelta`, `armorCategoryShift`, `armorDrByCategory`) should NOT pollute Tier 1 voxel/structural `MaterialDefinition` as top-level mandatory concepts; either nest under an optional `equipmentModifiers` / `rulesetTraits` sub-object or layer a Tier 2 `materials` preset/registry on top of Tier 1 `MaterialDefinition`. | **LIFT GENERIC PHYSICS TO TIER 1; LAYER d20 EQUIPMENT PROFILE IN TIER 2** (confirm Q1) |
| **Corpse harvesting yield rules** (`src/systems/corpse.system.ts`) | Tier 1 tag-driven `DEFAULT_CORPSE_HARVEST_RULES: ReadonlyArray<CorpseHarvestYieldRule>` (with optional `excludeTagsAny`) in `corpse.system.ts` | Eliminates all 11 hardcoded `creatureType` checks in Tier 1 `deriveHarvestableCorpseTags` (`L70–95`) and the redundant `creatureType === 'elemental'` check in `spawnCorpseForSlainEntity` (`L278–288`), reusing the exact same tag-matching engine as `campaign.rules.corpse.harvestYieldRules`. | Preserve `resolveCorpseDecayTurns` reading `decayTurnsByCreatureType` / `matchCreatureTypesAny` for full backward compatibility with `default/rules.json`, `dnd35e-crypt/rules.json`, and existing 7-layer decay tests. | **KEEP IN TIER 1, DE-LEAK TO PURE TAGS** |

---

## 2. Existing Primitives & Fragmentation Audit (SPOC)

Grep-verified fragmentation across `src/`:

### 2.1 Field Sniffing & Fire-Field Lookup (7 fragmented sites → 1 SPOC)
1. `src/systems/field.system.ts:92–135` (`ensureFieldDefinitionExists`) — hardcoded `'steam_cloud' | 'smoke'`, `'oil'`, `'fire'` synthetic fallbacks.
2. `src/systems/field.system.ts:176–186` (`collectTargetTagsAtTile`) — `f.fieldType.includes('oil' | 'fire' | 'water')`.
3. `src/systems/field.system.ts:388–389` (`resolveFieldInteractionsTransaction`) — duplicate `fComp.fieldType.includes('oil' | 'fire')`.
4. `src/systems/field.system.ts:497–523` (`spawnField`) — 13-entry hardcoded `builtInFields` array + `fieldType.includes('fire' | 'cold' | 'ice' | 'elec' | 'lightning' | 'water')`.
5. `src/systems/physics/fluid_physics.ts:126–138` (`isFireOrHeatField`, `findFireFieldId`) — checks `tags` (`fire|heat|lava`) + `id.includes('fire')`.
6. `src/systems/physics/temperature_physics.ts:54–96` (`injectThermalFieldEmitters`, `findThermalFireFieldId`) — **duplicate** of `fluid_physics.ts`'s fire-field search, with subtle drift (`findThermalFireFieldId` misses `'lava'` while `injectThermalFieldEmitters` checks `'lava'`, and `injectThermalFieldEmitters` hardcodes `'cold'|'ice'|'frost'`).
7. `src/systems/corpse.system.ts:586` (`field.fieldType.includes('fire')`) & `src/systems/rest.system.ts:376` (`activeField.field.fieldType.includes(CAMP_FIRE_TAG)`).

**Canonical SPOC to create:** `resolveFieldBehaviorProfile(def, fieldType)` + `findFieldIdByBehavior(state, predicate)` (plus thin `findFireFieldId(state)` convenience wrapper) in `src/utils/field_profiles.ts`.

### 2.2 Fluid Profile Checks (4 fragmented sites → 1 SPOC)
1. `src/systems/physics/temperature_physics.ts:150` — **magic literal** `unpackFluidKindCode(fluidByte) === 2` instead of `FluidKindCode.Magma` / profile `anchoredSourceTempC`.
2. `src/systems/physics/chunk_catchup.ts:69–75` — hardcoded `(kind === FluidKindCode.Water || kind === FluidKindCode.Oil)` for shallow evaporation.
3. `src/systems/physics/fluid_physics.ts:102, 294, 384` — scattered `kind === 'magma'` checks for source temperature (`1000°C`), contact damage (`20` `['fire', 'magma']`), and viscosity interval (`2` turns vs `1`).
4. `src/systems/physics/fluid_physics.ts:155–263` (`resolveFluidPhaseTransitions`) — hardcoded thresholds & transitions for `'water'` and `'oil'`.

**Canonical SPOC to create:** `FLUID_BEHAVIOR_PROFILES` + `resolveFluidBehaviorProfile(kind)` + `resolveFluidBehaviorProfileByCode(code)` in `src/utils/fluid_profiles.ts` (reusing `FluidKind` / `FluidKindCode` from `world_chunk.constants.ts` and `fluid_codec.ts`).

### 2.3 Crossing Profile Checks (5 fragmented sites → 1 SPOC)
1. `src/systems/crossing.system.ts:28–35, 237, 288` — `CROSSING_RENDER_PALETTE`, **buggy hardcoded expiry message** `'The frozen ice sheet thaws and gives way!'` on line 237 for ALL temporary crossings, and `crossingKind === 'bridge' ? 1 : 2`.
2. `src/systems/movement_displacement.ts:331, 346` — duplicate `crossingKind === 'bridge' ? 1 : DIFFICULT_TERRAIN_MIN_MULTIPLIER` and `activeCrossing.crossingKind !== 'bridge'` for `blocksCharge`.
3. `src/map/region_graph.ts:116` — **3rd copy** of `crossing.crossingKind === 'bridge' ? 1 : 2` (discovered via grep!).
4. `src/systems/field.system.ts:160–166` — hardcoded `crossing.crossing.crossingKind === 'frozen_surface'` for adding `'ice'` tag and marking extinguishable by field chemistry.
5. `src/rulesets/dnd35e/spatial/terrain_traversal_resolver.ts:598–615` — `requestedKind === 'ladder_span' ? 2 : 4` range and direct-placement vs Use Rope check.

**Canonical SPOC to create:** `CROSSING_BEHAVIOR_PROFILES` + `resolveCrossingBehaviorProfile(kind)` in `src/utils/crossing_profiles.ts` (accessible to `src/map/`, `src/systems/`, and `src/rulesets/` cleanly under downward dependency rules).

### 2.4 Floor Hazards, Charge Depletion & Damage Queue (6 fragmented sites → 3 SPOCs)
1. **4× duplicated floor-hazard tag list** (`caltrops_hazard`, `marbles_hazard`, `flammable_oil`, `smoke_emitter`):
   - `src/rulesets/dnd35e/combat/floor_hazard_item_utils.ts:157–190`
   - `src/rulesets/dnd35e/combat/floor_hazard_resolver.ts:97–99, 223–241`
   - `src/rulesets/dnd35e/combat/splash_weapon_resolver.ts:326–329` *(touch ONLY these 5 lines per §5 Keep-As-Is!)*
   - `src/rulesets/dnd35e/skills/dungeon_skill_verbs.ts:727–732`
2. **Duplicated item charge depletion (bonus SPOC reuse from M254a!):**
   - `src/rulesets/dnd35e/combat/floor_hazard_item_utils.ts:74–107` (`consumeOneChargeOrDestroyActorItem`) duplicates `src/systems/inventory/item_charges.ts` (`consumeItemChargeOrRemove`, created in M254a)! Routing `consumeOneChargeOrDestroyActorItem` (or its callers) through `consumeItemChargeOrRemove` eliminates parallel inventory-depletion code.
3. **Bypassed Damage Queue SPOC (bonus SPOC reuse from M254a!):**
   - `src/rulesets/dnd35e/combat/floor_hazard_resolver.ts:139–150` manually clones `ComponentType.Damage` and pushes a `DamageInstance` instead of calling M254a's canonical `queueDamageInstance` (`src/systems/combat/damage_queue.ts`).

### 2.5 Special Materials (4 fragmented sites → 1 layered SPOC)
1. `src/rulesets/dnd35e/equipment/special_materials.ts:51–124` (`computeMaterialEquipmentStats` — `switch (material)`)
2. `src/rulesets/dnd35e/equipment/special_materials.ts:136–161` (`applyMaterialPhysics` — `switch (material)`)
3. `src/rulesets/dnd35e/equipment/special_materials.ts:223–264` (`resolveEffectiveArmorStats` — `isMithral` / `isAdamantine` / `isDarkwood` chain)
4. `src/rulesets/dnd35e/equipment/weapon_profile_parser.ts:222–235` — hardcoded 5-material `for (const mat of ['mithral', 'adamantine', 'silver', 'cold_iron', 'darkwood'])` loop + hardcoded `'alchemical_silver' -> 'silver'` alias!
5. `src/utils/material_registry.ts` — already owns `DEFAULT_CONSOLE_MATERIALS`, `resolveMaterialDefinition`, and `isMaterialMetallic`, and ALREADY defines `mithral`, `adamantine`, `darkwood`, `dragonhide`, `cold_iron`, `silver`, `alchemical_silver`!

### 2.6 Corpse Harvesting & Fire Incineration (3 sites in `src/systems/corpse.system.ts`)
1. `corpse.system.ts:70–95` (`deriveHarvestableCorpseTags`) — 11 hardcoded `creatureType` checks in Tier 1 Console, right above the generic tag-matching `harvestYieldRules` loop!
2. `corpse.system.ts:278–288` (`spawnCorpseForSlainEntity`) — redundant `creatureType === 'elemental' || subtypes.includes('incorporeal') || subtypes.includes('elemental')` check already covered by `INCORPOREAL_TAGS` on `semanticTags` at L271.
3. `corpse.system.ts:586` (`tickCorpseDecay`) — `field.fieldType.includes('fire')` instead of `resolveFieldBehaviorProfile(...).incineratesCorpse`.

---

## 3. Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check

| Domain | Tier 1 Console (`src/utils/`, `src/systems/`, `src/types/`) | Tier 2 Cartridge (`src/rulesets/dnd35e/`) | Tier 3 Content (`public/data/`) | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- | :--- |
| **Fields** | `FieldBehaviorProfile` + `resolveFieldBehaviorProfile` (derives `chemistryTags`, `thermalEmitterTempC`, `isFireOrHeat`, `isColdOrIce`, `providesCampLight`, `incineratesCorpse`, `stepHazard` from `FieldDefinition.tags` + optional explicit overrides, falling back to legacy ID conventions ONLY when no explicit tags/overrides exist). | Calls `resolveFieldBehaviorProfile` for step hazards & deployment. | Campaign `fields.json` (author e.g. `"brimstone_cloud": { "tags": ["fire", "heat", "camp_light"] }`). | **YES** — adding a custom fire/cold/slippery/puncture field in JSON requires zero `.ts` edits. |
| **Fluids** | `FLUID_BEHAVIOR_PROFILES` (`Record<FluidKind, FluidBehaviorProfile>`): `code`, `anchoredSourceTempC`, `equalizationIntervalTurns`, `evaporatesWhenShallow`, `contactDamage`, `freezeTempC`, `boilTempC`, `ignitionTempC`, `solidifiesWithFluid`. | Reads fluid depth/kind via `fluid_codec.ts` / `fluid_profiles.ts` as needed. | Fluid tiles/materials (`obsidianTileId` from `material_registry.ts`). | **YES** (within the fixed 3-bit `FluidKindCode` voxel plane; all per-fluid physics parameters live in one exhaustive table). |
| **Crossings** | `CROSSING_BEHAVIOR_PROFILES` (`Record<CrossingKind, CrossingBehaviorProfile>`): `glyph`, `fg`, `bg`, `defaultTraversalCost`, `blocksCharge`, `extraChemistryTags`, `extinguishableByChemistry`, `expiryMessage`, `defaultMaxRigRangeTiles`, `requiresAnchorCheck`. | `terrain_traversal_resolver.ts` uses profile defaults + item `crossingRecipe` + d20 `Use Rope` / `Balance`. | `items/*.json` (`crossingRecipe`). | **YES** (all 4 `CrossingKind` behaviors live in one exhaustive table, and `CrossingComponent.traversalCost`/`requiredSkill`/`skillDc` allow per-instance overrides). |
| **Floor Hazards & Tool Apply** | `ItemDefinition.deployment` + optional `FieldDefinition.stepHazard` (`{ kind: 'puncture' \| 'slippery', attackBonus?, damage?, balanceDc?, ... }`). | `resolveItemDeploymentSpec(itemDef)` SPOC; `floor_hazard_resolver.ts` dispatches on `profile.stepHazard` rather than field IDs; `TOOL_APPLY_STRATEGIES` self-contained strategy units in `dungeon_skill_verbs.ts`. | `caltrops.json`, `marbles.json`, `oil_flask.json`, `smokestick.json`, plus `default/fields.json` showcase. | **YES** — a modder adding `alchemical_tar` (item with `deployment: { fieldId: "tar_slick", duration: 50 }` + field with `stepHazard: { kind: "slippery", balanceDc: 18 }`) needs zero `.ts` edits! |
| **Special Materials** | `MaterialDefinition` in `src/types/campaign/meta.ts` + `DEFAULT_CONSOLE_MATERIALS` in `src/utils/material_registry.ts` (`weightMultiplier`, `ignoresHardnessBelow`, `bypassTags`, `aliases`, plus optional structured equipment modifier block — see Q1). | `resolveSpecialMaterialProfile(materialId, state?)` merging `resolveMaterialDefinition` + Tier 2 SRD preset table; `computeMaterialEquipmentStats`, `applyMaterialPhysics`, `resolveEffectiveArmorStats`, and `weapon_profile_parser.ts` all consume this single profile. Widen `DnD35SpecialMaterialSchema` from closed enum to open `z.string().min(1)` (retaining typed constants for known SRD IDs). | `campaign.rules.materials` (e.g., `chitin`, `starmetal`, `orichalcum`) + `public/data/rulesets/dnd35e/items/*.json`. | **YES** — a modder adding `"starmetal"` in `rules.json` + `"specialMaterial": "starmetal"` on an item gets weight, DR bypass, hardness bypass, armor stats, and metallic checks with zero `.ts` edits! |
| **Corpse Harvesting** | `DEFAULT_CORPSE_HARVEST_RULES` using `matchTagsAny` / `excludeTagsAny` against `collectVictimSemanticTags` (zero `creatureType` conditionals in `deriveHarvestableCorpseTags`). | Projects `creatureType`/`subtypes` into semantic tags (already done via `collectVictimSemanticTags` + `TagsComponent`). | `campaign.rules.corpse.harvestYieldRules`. | **YES** — any creature tagged `animal`, `type:dragon`, `venomous`, or custom tags works identically in Classic and D&D 3.5e campaigns. |

---

## 4. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Planned Change | Upstream (Callers, Emitters, Data Authors, Tests) | Downstream (Renderers, Validators, Serializers, Save Schemas) | Lateral (Sibling Campaigns, Editor, Docs, Parity) |
| :--- | :--- | :--- | :--- |
| **`FieldBehaviorProfile` + `FieldDefinition.stepHazard` / optional profile fields** | `field.system.ts`, `fluid_physics.ts`, `temperature_physics.ts`, `corpse.system.ts`, `rest.system.ts`, `floor_hazard_resolver.ts`. Existing campaigns (`default`, `dnd35e-crypt`, `shroudgarde`, `realms-of-shroudgarde`, `megacampaign`) have `fields.json` entries WITHOUT `tags` on `"fire"`! **Critical:** fallback inference on `id` MUST remain inside `resolveFieldBehaviorProfile` (single point) when `tags` & explicit profile flags are omitted so existing campaigns don't lose fire behavior! | `FieldDefinitionSchema` gains optional additive fields only → 100% backward-compatible with saves and existing JSON. No change to `FieldComponent` serialization. | Update `public/data/campaigns/default/fields.json` to showcase explicit tags/`stepHazard` (e.g. `fire` with `tags: ["fire", "heat", "camp_light"]`, plus showcase hazard field if helpful). Editor auto-discovers Zod fields via schema introspection (`src/editor/` has zero hardcoded `FieldDefinition` forms). Update `docs/ssot/ssot_*.json` for new `src/utils/*_profiles.ts` files. |
| **`FLUID_BEHAVIOR_PROFILES`** | `fluid_physics.ts`, `temperature_physics.ts`, `chunk_catchup.ts`, `tests/world/cellular_physics.test.ts`, `tests/world/terrain_sculpting.test.ts`. | `WorldChunk.fluid` 8-bit `Uint8Array` format (`FluidKindCode` bits 3..5, depth bits 0..2) is **completely unchanged**. Binary chunk v2 serialization and Ring-2 worker transfer stay byte-identical. | Zero campaign JSON schema changes. Pure internal Tier 1 SPOC consolidation. |
| **`CROSSING_BEHAVIOR_PROFILES`** | `crossing.system.ts`, `movement_displacement.ts`, `map/region_graph.ts`, `field.system.ts`, `dnd35e/spatial/terrain_traversal_resolver.ts`. | `CROSSING_RENDER_PALETTE` can be re-exported from `crossing.system.ts` (derived from `CROSSING_BEHAVIOR_PROFILES`) so any existing importer/test keeps working. `CrossingComponent` schema unchanged. | `advanceCrossingsByTurns` message changes from hardcoded `'The frozen ice sheet thaws and gives way!'` to per-kind `profile.expiryMessage` (keeping `'The frozen ice sheet thaws and gives way!'` exact string for `'frozen_surface'` so existing tests remain green!). |
| **Floor Hazard SPOC + `TOOL_APPLY_STRATEGIES`** | `floor_hazard_item_utils.ts`, `floor_hazard_resolver.ts`, `splash_weapon_resolver.ts` (L325–330 ONLY), `dungeon_skill_verbs.ts` (`case 'apply'`), `tests/combat/terrain_fields_hazards.test.ts`, `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts`, `tests/dnd35e/combat/reactive_interception.test.tsx`, `tests/dnd35e/combat/mechanics_3d.test.ts`, `tests/dnd35e/bestiary_benchmarks/l20_triel_remi_myn_benchmark.test.tsx`. | Switching `floor_hazard_resolver.ts` to `queueDamageInstance` and `floor_hazard_item_utils.ts` to `consumeItemChargeOrRemove` preserves exact `DamageComponent` & `InventoryComponent` state shapes. | `caltrops.json`, `marbles.json`, `oil_flask.json`, `smokestick.json` already have `deployment: { fieldId, duration }`! Keep legacy tag fallback inside the single SPOC `resolveFloorHazardDeploymentSpec` so synthetic test items with only `tags: ['flammable_oil']` (e.g., `m254a_tier1_status_activation_spoc.test.ts:592`) continue to work seamlessly. |
| **Data-Driven Special Materials** | `material_registry.ts`, `special_materials.ts`, `weapon_profile_parser.ts`, `item_inheritance.ts`, `item_crafting.ts`, `semantic_tags_context.ts`, `spell_cast_helpers.ts`, `invariant_enforcement.ts`, `on_hit_rider_strategies.ts`, and 6 test suites (`primitives_chassis_templates`, `m250`, `m251`, `m252`, `protocol_keys_and_hygiene`). | Widening `SpecialMaterialType` / `DnD35SpecialMaterialSchema` to accept custom string material IDs (while keeping `KnownSpecialMaterialType` union for SRD presets) is strictly additive and backward-compatible with all saved items and JSON files. Check `item_inheritance.ts:198` cast cleanup. | Update `default/rules.json` (`materials` section) to showcase a custom material with equipment/physics traits (e.g. `chitin` already exists in `default/rules.json:109`!). Ensure `docs/dnd35e/content_parity_allowlist.json` remains untouched (`lint:parity` 72/0/0). |
| **Tag-Driven Corpse Harvesting** | `corpse.system.ts`, `tests/systems/m219b_track_a_declarative_schemas.test.ts`, `tests/dnd35e/magic/dnd35e_resurrection_afterlife_corpse.test.ts`, and any corpse-harvesting tests. | `CorpseComponent` shape unchanged. `CorpseHarvestYieldRuleSchema` optionally gains `excludeTagsAny?: string[]` (backward-compatible). | `resolveCorpseDecayTurns` continues honoring `decayTurnsByCreatureType` / `matchCreatureTypesAny` in `default/rules.json` and `dnd35e-crypt/rules.json`. |

---

## 5. Task-Specific Research Considerations *(Self-Extending)*

### 5.1 Legacy Campaign `fields.json` Compatibility (Un-tagged `"fire"` Field!)
- **Finding:** Inspection of `public/data/campaigns/default/fields.json:2–11` and `public/data/campaigns/dnd35e-crypt/fields.json:2–11` revealed that `"fire"` currently has **no `"tags"` array at all**! Meanwhile `"smoke"` has `tags: ["smoke"]`, and `"sewer_filth"` has `tags: ["env:unsanitary", "water"]`.
- **Implication:** If `resolveFieldBehaviorProfile` checked *only* `def?.tags`, existing campaigns' `"fire"` field would immediately break thermal emission, oil ignition, camp light, and corpse incineration!
- **Resolution:** `resolveFieldBehaviorProfile(def, fieldType)` MUST act as the **single-point default preset resolver** (per `AGENTS.md §0.21`):
  1. First inspect explicit `def` overrides and `def.tags` (`fire`, `heat`, `lava`, `cold`, `ice`, `frost`, `water`, `liquid`, `oil`, `flammable`, `electricity`, `lightning`, `camp_light`, `caltrops_hazard`, `marbles_hazard`, `slippery`, etc.).
  2. When `def?.tags` is omitted/empty (or for built-in legacy field IDs without explicit overrides), apply a single centralized fallback preset/token mapping inside `resolveFieldBehaviorProfile` so legacy `"fire"`, `"oil"`, `"ice"`, `"frozen_surface"`, `"caltrops"`, `"marbles"`, `"grease"`, `"field_grease"` continue working 100% identically—with **zero** callers ever running `.includes(...)` again.
  3. Also add explicit `"tags": ["fire", "heat", "camp_light"]` to `public/data/campaigns/default/fields.json` as our campaign showcase.

### 5.2 Ring-2 / `WorldChunk` Bit-Packing & Analytical Catch-Up Monotonicity
- **Finding:** `chunk_catchup.ts` runs $O(N_{\text{cells}})$ closed-form wake catch-up over raw `Uint8Array` fluid bytes (`(byte & FLUID_KIND_MASK) >> FLUID_KIND_SHIFT`), and `temperature_physics.ts:150` scans raw `fluidByte` directly in a hot per-cell loop.
- **Implication:** Looking up `FLUID_BEHAVIOR_PROFILES` in these inner loops must be **zero-allocation and $O(1)$** (direct `FluidKindCode` numeric index lookup `FLUID_BEHAVIOR_PROFILES_BY_CODE[code]`, NOT `Object.values().find()` or Zod `.parse()`).
- **Monotonicity check:** `evaporateShallowFluidByte` currently requires `depth === 1 && deltaTurns >= SHALLOW_EVAPORATION_TURNS && profile.evaporatesWhenShallow`. Keeping a `shallowEvaporationTurns?: number` (or `evaporatesWhenShallow: boolean` with `SHALLOW_EVAPORATION_TURNS`) preserves exact monotonicity and identical wake behavior for water/oil while never evaporating magma/mud.

### 5.3 Downward Dependency Direction (`lint:arch`) for Shared Tier 1 Profile Modules
- **Finding:** `src/map/region_graph.ts:116` needs `CrossingBehaviorProfile` (`defaultTraversalCost`), while `src/systems/crossing.system.ts`, `src/systems/movement_displacement.ts`, and `src/systems/field.system.ts` also need it.
- **Rule (`AGENTS.md §8`):** `main → core → systems → map/rendering → types/constants/utils`. `src/map/` **cannot** import `src/systems/`.
- **Resolution:** Place pure stateless profile resolvers in `src/utils/`:
  - `src/utils/field_profiles.ts` (imports only `types/`, `constants/`)
  - `src/utils/fluid_profiles.ts` (imports only `types/`, `constants/`)
  - `src/utils/crossing_profiles.ts` (imports only `types/`, `constants/`)
  All three are pure, acyclic, zero-ECS-mutation modules importable by `map/`, `systems/`, `core/`, `rendering/`, and `rulesets/`.

### 5.4 `splash_weapon_resolver.ts` Keep-As-Is Boundary & `weapon_profile_parser.ts` Custom Materials
- **Finding 1 (`splash_weapon_resolver.ts`):** Listed in `docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md §5` Keep-As-Is Registry. We must touch **only** lines 325–330 (replacing the 4-tag inline `hasFieldCfg` expression with a single call to `isDeployableFloorHazardItem(itemDef)` / `resolveFloorHazardDeploymentSpec(itemDef)`), leaving its splash/secondary-burn/area-status logic and local helpers completely untouched.
- **Finding 2 (`weapon_profile_parser.ts:222–235`):** Currently loops over a hardcoded 5-material array `['mithral', 'adamantine', 'silver', 'cold_iron', 'darkwood']`. If we collect candidate material IDs from `[itemDef.specialMaterial, ...tags starting with 'material:' (stripped), ...tags matching known material registry keys]` and resolve each via `resolveSpecialMaterialProfile(matId, state)`, then BOTH SRD materials AND campaign-defined custom materials (`campaign.rules.materials`) flow through the exact same weapon physics & damage-penalty pipeline!

### 5.5 `corpse.system.ts` Tag Equivalence & Edge Cases in `DEFAULT_CORPSE_HARVEST_RULES`
- **Finding:** Comparing the current `deriveHarvestableCorpseTags` (lines 70–95) carefully:
  - Currently returns `[]` immediately if `creatureType === 'undead' || 'construct' || 'elemental'` (BEFORE checking `campaign.rules.corpse.harvestYieldRules`! Wait — look at line 79: `if (creatureType === 'undead' || creatureType === 'construct' || creatureType === 'elemental') return [];` — wait: what if a campaign defines a custom `harvestYieldRule` for a construct like `golem_core` or undead `ectoplasm`? Checking `tests/systems/m219b_track_a_declarative_schemas.test.ts` and `corpse.system.ts:79`: default biological yields (`meat`, `hide`, `bone`, `sinew`, `scales`, `ichor`, `reagent`) should be excluded on `type:undead`/`undead`/`type:construct`/`construct`/`type:elemental`/`elemental` via `excludeTagsAny`, while campaign `harvestYieldRules` can STILL match if the campaign author explicitly opted them in! For existing tests where no custom rule targets undead/construct/elemental, they still yield `[]`.)
  - Also note the `else if` mutual exclusivity in lines 83–94:
    - `animal` / `magical_beast` → `meat`, `hide`, `bone`
    - `vermin` / `aberration` → `ichor`, `reagent`
    - `dragon` → `scales`, `meat`, `bone`, `reagent`
    - `outsider` / `fey` → `reagent`
    - *Fallback (humanoid, giant, monstrous_humanoid, etc., i.e., non-excluded & none of the above):* `meat`, `bone`
  - Expressing this as a priority-ordered tag-driven default table (`DEFAULT_CORPSE_HARVEST_PROFILES` / `DEFAULT_CORPSE_HARVEST_RULES` with `excludeTagsAny` for non-biological types, matching `semanticTags` first, plus a clean fallback yield when no specialized biological profile matched and not excluded) reproduces **100% exact tag parity** with zero `creatureType` checks!

---

## 6. Open Design Decisions for User Confirmation (Before Phase 2)

Before drafting `./docs/implementation_plan.md`, please confirm our direction on these two architectural trade-offs:

1. **Q1 — Special Material Equipment Traits (Tier 1 vs Tier 2 boundary):**
   - **Option A (Recommended):** Extend Tier 1 `MaterialDefinition` (`src/types/campaign/meta.ts` + `src/utils/material_registry.ts`) with ruleset-agnostic physical/combat traits (`weightMultiplier`, `ignoresHardnessBelow`, `bypassTags`, `aliases`) AND an optional structured `equipmentModifiers` sub-object (or Tier 2 `SPECIAL_MATERIAL_PROFILES` preset table merged with optional `MaterialDefinition.equipmentModifiers` for `maxDexBonusDelta`, `acpReduction`, `asfDelta`, `armorCategoryShift`, `armorDrByCategory`, `weaponDamagePenalty`, `weaponDamagePenaltyExemptTags`, `countsAsMasterwork`). Keeps core Tier 1 structural/voxel materials clean while letting campaign mods define custom special materials (e.g. `starmetal`, `orichalcum`, `chitin`) purely in `rules.json` with full D&D 3.5e armor/weapon parity.
   - **Option B:** Keep `MaterialDefinition` strictly voxel/thermal/metallic + `weightMultiplier`/`ignoresHardnessBelow`/`bypassTags`, and put D&D 3.5e equipment overrides in a separate Tier 2 `public/data/rulesets/dnd35e/materials.json` registry (loaded into `DnD35SystemContent`). Cleaner strict Tier 1/2 separation, at the cost of splitting a custom material's definition across two JSON files if a campaign author defines one.
2. **Q2 — Declarative Floor Hazard Step Traits (`FieldDefinition.stepHazard`):**
   - **Option A (Recommended):** Add an optional generic `stepHazard` discriminated union to `FieldDefinitionSchema` (`{ kind: 'puncture', attackBonus?, damage?, damageType?, speedPenaltyStatusId?, halfSpeedBypass? } | { kind: 'slippery', balanceDc?, fallProneOnFail?, proneFailMargin?, allowAcrobaticsBypass? }`) resolved via `resolveFieldBehaviorProfile` (with centralized legacy defaults for `caltrops`, `marbles`, `grease`, `field_grease`, `ice`, `frozen_surface`). Lets campaign authors author custom puncture/slippery hazards in `fields.json` with zero `.ts` edits, consistent with `FieldDefinition`'s existing `hazardPayloadId`/`hazardDc`/`damagePerTurn`.
   - **Option B:** Keep `stepHazard` config out of Tier 1 `FieldDefinitionSchema` and derive it solely in Tier 2 `floor_hazard_resolver.ts` from a Tier 2 tag-to-preset table (`FLOOR_HAZARD_TAG_PROFILES`). Strictly keeps `balanceDc`/`attackBonus` out of Tier 1, but prevents tuning DC/damage per field in `fields.json`.

---

## Phase 1 Checklist Verification
- [x] **Console-First Composition & Anti-Silo Trade-Off Check:** Completed (§1 Generalization & Anti-Silo Decision Table).
- [x] **Existing Primitives & Fragmentation Audit (SPOC):** Completed (§2 — including bonus findings in `map/region_graph.ts`, `floor_hazard_resolver.ts` `queueDamageInstance`, `floor_hazard_item_utils.ts` `consumeItemChargeOrRemove`, and `weapon_profile_parser.ts`).
- [x] **Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check:** Completed (§3 + "New Content Mod" Litmus Test across all 6 domains).
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`):** Completed (§4).
- [x] **Task-Specific Research Considerations *(Self-Extending)*:** Completed (§5.1–§5.5).
