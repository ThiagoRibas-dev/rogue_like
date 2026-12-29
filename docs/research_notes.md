# Milestone 254d — Phase 1 Research Notes
## Tier 1/2 Environmental, Hazard, Material & Corpse Profiles

> **Status:** Phase 1 Research Confirmed (Proceeding to Phase 2 Implementation Plan)
> **Scope Reference:** `docs/MILESTONES.md` (Milestone 254d, Tasks 254d.1 & 254d.2) & `docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md` (§2, §4.4, §5 Keep-As-Is Registry)
> **Hard Pre-1.0 Principle (User Mandate):** **No legacy fallbacks.** Never keep compatibility crutches in code for broken/incomplete schemas, ID-sniffing, or untagged JSON. Fix the root schema/JSON across all campaigns, generators, and downstream test fixtures directly.

---

## 0. Executive Problem Summary

Across environmental simulation, tactical floor hazards, special materials, and corpse pipelines, behavior is currently derived by string-sniffing IDs (`fieldType.includes('fire')`), synthetic fallback field creation (`ensureFieldDefinitionExists`, 13-entry `builtInFields` allowlist), hardcoded magic literals (`unpackFluidKindCode(byte) === 2`), duplicated 4-tag lists (`caltrops_hazard` / `marbles_hazard` / `flammable_oil` / `smoke_emitter` repeated in 4 files), parallel `switch (material)` blocks, and 11 D&D-specific `creatureType` checks inside Tier 1 `corpse.system.ts`.

Meanwhile, `FieldComponent` already supports rich runtime zone mechanics (`suppressedTags` for dead-magic/antimagic zones, `hazardDamage`, `spellId`/`casterLevel`, `movementCostMultiplier`, `blocksLoS`, `blocksLoE`, `obscurementProfile`, `illuminationOverride`), and `TrapComponent` already supports `storedSpellPayload` + `ICartridgeHooks.onTrapSpellTrigger` — **but `FieldDefinitionSchema` (`fields.json`) never exposed those zone traits and `spawnFieldRaw` never hydrated them**.

Milestone 254d replaces all scattered conditionals and closes the `FieldDefinition → FieldComponent` bridge with **zero legacy fallbacks**:

1. **Task 254d.1 — Tier 1 Environmental Profiles & `FieldDefinition → FieldComponent` Zone-Trait Bridge:**
   - `FieldBehaviorProfile` (`src/utils/field_profiles.ts`, strictly tag/field-driven — zero ID substring sniffing)
   - `FieldDefinitionSchema` promotion of existing `FieldComponent` zone traits (`suppressedTags`, `movementCostMultiplier`, `blocksLoS`, `blocksLoE`, `hazardDamage`, `spellId`, `casterLevel`, `obscurementProfile`, `illuminationOverride`) + generic `stepHazard` discriminated union (`puncture | slippery | trigger_spell`), hydrated directly in `spawnFieldRaw`
   - Eviction of `ensureFieldDefinitionExists` and `spawnField`'s 13-entry `builtInFields` allowlist; canonical `fields.json` updates across all 5 campaigns + campaign builder scripts + test fixtures
   - `FluidBehaviorProfile` (`src/utils/fluid_profiles.ts` with $O(1)$ `FluidKindCode` index lookup)
   - `CrossingBehaviorProfile` (`src/utils/crossing_profiles.ts` shared by `map/`, `systems/`, and `rulesets/`)
2. **Task 254d.2 — Tactical Floor Hazards, Tool-Apply Strategies, Data-Driven Special Materials & Tag-Driven Corpse Harvesting:**
   - Pure `ItemDefinition.deployment` + `FieldDefinition.stepHazard` floor-hazard resolution (`floor_hazard_item_utils.ts`, `floor_hazard_resolver.ts`, `splash_weapon_resolver.ts` L325–330 only) + M254a SPOC adoption (`queueDamageInstance`, `consumeItemChargeOrRemove`)
   - Tier 2 polymorphic `TOOL_APPLY_STRATEGIES` in `dungeon_skill_verbs.ts`
   - Single-source data-driven `MaterialDefinitionSchema` (`weightMultiplier`, `ignoresHardnessBelow`, `bypassTags`, `aliases`, optional `equipmentModifiers`) in `src/utils/material_registry.ts` — eliminating all 3 `switch (material)` / `isMithral` blocks in `special_materials.ts` and the hardcoded 5-material loop in `weapon_profile_parser.ts`, and widening `DnD35SpecialMaterialSchema` to open `z.string().min(1)`
   - Tag-driven `DEFAULT_CORPSE_HARVEST_RULES` (with `excludeTagsAny`) + `FieldBehaviorProfile.incineratesCorpse` in Tier 1 `corpse.system.ts`

---

## 1. Console-First Composition & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Composition Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Field chemistry, thermal emitters, camp light, corpse incineration, zone traits** (`field.system.ts`, `fluid_physics.ts`, `temperature_physics.ts`, `rest.system.ts`, `corpse.system.ts`, `world.ts`) | Tier 1 `FieldBehaviorProfile` (`src/utils/field_profiles.ts`) + `FieldDefinitionSchema` zone traits (`suppressedTags`, `movementCostMultiplier`, `blocksLoS`, `blocksLoE`, `hazardDamage`, `spellId`, `casterLevel`, `obscurementProfile`, `illuminationOverride`, `stepHazard`) hydrated in `spawnFieldRaw` | Eliminates 15+ `fieldType.includes(...)` sniffs, `ensureFieldDefinitionExists`, and `builtInFields` allowlist. Unlocks dead magic zones (`suppressedTags`), spell-triggered zones (`stepHazard.kind === 'trigger_spell'`), spell emanations (`spellId`), save-gated damage zones (`hazardDamage`), and physical step hazards (`puncture`/`slippery`) purely in `fields.json` or via `ItemDefinition.deployment`. | Keep hidden/disarmable trap Search & Disable Device mechanics on `TrapComponent` (no duplication into fields). Keep D&D 3.5e Foot AC / Balance / spell-cast resolution math in Tier 2 `floor_hazard_resolver.ts` and `dnd35e_lifecycle_adapter.ts`. | **LIFT TO TIER 1** (`src/utils/field_profiles.ts` + `world.ts`) |
| **Fluid viscosity, thermal anchoring, contact damage, phase rules, shallow evaporation** (`fluid_physics.ts`, `temperature_physics.ts`, `chunk_catchup.ts`) | Tier 1 `FLUID_BEHAVIOR_PROFILES` + $O(1)$ `FLUID_BEHAVIOR_PROFILES_BY_CODE` (`src/utils/fluid_profiles.ts`) | Eliminates magic literal `=== 2` in `temperature_physics.ts:150`, hardcoded `Water \| Oil` check in `chunk_catchup.ts:72`, and 4 `kind === 'magma'` checks in `fluid_physics.ts`. | Do **not** widen the 3-bit `FluidKindCode` (`0..7`) packed into `WorldChunk.fluid` `Uint8Array` or serialize profile objects into chunks/saves. Keep phase-transition world mutations in `fluid_physics.ts`. | **LIFT TO TIER 1** (`src/utils/fluid_profiles.ts`) |
| **Crossing render palette, traversal cost, charge blocking, chemistry tags, expiry messages, rig defaults** (`crossing.system.ts`, `movement_displacement.ts`, `map/region_graph.ts`, `field.system.ts`, `terrain_traversal_resolver.ts`) | Tier 1 `CROSSING_BEHAVIOR_PROFILES` (`src/utils/crossing_profiles.ts`) | Eliminates 3× duplicated `crossingKind === 'bridge' ? 1 : 2` (including `src/map/region_graph.ts:116`), fixes hardcoded `'The frozen ice sheet thaws and gives way!'` for non-ice crossings (`crossing.system.ts:237`), and removes `crossingKind === 'frozen_surface'` in `field.system.ts:160`. Placement in `src/utils/` respects `map → utils` downward dependency. | Keep D&D 3.5e `Use Rope` / `Balance` skill resolution in Tier 2 `terrain_traversal_resolver.ts`. | **LIFT TO TIER 1** (`src/utils/crossing_profiles.ts`) |
| **Tactical floor hazards & item deployment** (`floor_hazard_item_utils.ts`, `floor_hazard_resolver.ts`, `splash_weapon_resolver.ts`, `dungeon_skill_verbs.ts`) | Tier 1 `ItemDefinition.deployment` + `FieldDefinition.stepHazard` (`puncture \| slippery \| trigger_spell`) + Tier 2 `isDeployableFieldItem(itemDef)` SPOC | Eliminates 4× duplicated hazard tag lists, synthetic fallback field creation, and legacy tag-to-field fallbacks. Adding `alchemical_tar`, `obsidian_shards`, `dead_magic_orb`, or `fireball_rune_stone` is 100% pure JSON. | Keep d20 Foot AC / Balance / spell-trigger execution in Tier 2. Touch **only** `L325–330` of `splash_weapon_resolver.ts` (Keep-As-Is Registry). | **HYBRID:** Tier 1 schema/hydration; Tier 2 d20 step resolution |
| **Tool `apply` verb dispatch** (`dungeon_skill_verbs.ts:676–815`) | Tier 2 ordered polymorphic `TOOL_APPLY_STRATEGIES: ReadonlyArray<ToolApplyStrategy>` | Replaces 135 lines of nested `target.type` × `toolTags.includes(...)` branches with self-contained units (`reach_probe`, `door_spike`, `rig_crossing`, `deploy_floor_hazard`, `repair_tool`, `identify_potion`, `apply_restraints`). | Stays in Tier 2 (`dnd35e/skills/`) — calls D&D 3.5e skill/hazard resolvers behind `ICartridgeHooks`. | **TIER 2 POLYMORPHIC REGISTRY** |
| **Special material physics & equipment modifiers** (`material_registry.ts`, `special_materials.ts`, `weapon_profile_parser.ts`) | Tier 1 `MaterialDefinitionSchema` extended with `weightMultiplier`, `ignoresHardnessBelow`, `bypassTags`, `aliases`, and optional structured `equipmentModifiers` (`armorCategoryShift`, `maxDexBonusDelta`, `acpReduction`, `asfReductionPercent`, `armorDrByCategory`, `weaponDamagePenalty`, `countsAsMasterwork`) in `DEFAULT_CONSOLE_MATERIALS` + `campaign.rules.materials` | Single source of truth (zero parallel Tier 2 preset tables, zero `switch (material)` blocks, zero hardcoded 5-material loops). Adding `"starmetal"` in `rules.json` works immediately across armor, weapons, weight, hardness, DR bypass, and metallic checks with zero `.ts` edits. | Optional `equipmentModifiers` stays completely optional so non-d20 structural materials (`stone`, `glass`, `wood`) remain clean and lightweight. | **LIFT TO TIER 1 SCHEMA + REGISTRY; TIER 2 CONSUMER** (Q1 Option A confirmed) |
| **Corpse harvesting yield rules** (`corpse.system.ts`) | Tier 1 tag-driven `DEFAULT_CORPSE_HARVEST_RULES: ReadonlyArray<CorpseHarvestYieldRule>` (with `excludeTagsAny`) | Eliminates all 11 hardcoded `creatureType` checks in `deriveHarvestableCorpseTags` (`L70–95`), redundant `creatureType === 'elemental'` check (`L278–288`), and `fieldType.includes('fire')` (`L586`). | Preserve `resolveCorpseDecayTurns` 7-layer decay specificity (`decayTurnsByCreatureType`, etc.). | **KEEP IN TIER 1, DE-LEAK TO PURE TAGS** |

---

## 2. Existing Primitives & Fragmentation Audit (SPOC)

1. **Field sniffing & synthetic fallbacks (7 sites → `src/utils/field_profiles.ts` + real `fields.json`):** `field.system.ts` (`L92–135`, `L176–186`, `L388–389`, `L497–523`), `fluid_physics.ts` (`L126–138`), `temperature_physics.ts` (`L54–96`), `corpse.system.ts:586`, `rest.system.ts:376`.
2. **Fluid checks (4 sites → `src/utils/fluid_profiles.ts`):** `temperature_physics.ts:150` (magic `=== 2`), `chunk_catchup.ts:69–75`, `fluid_physics.ts:102, 155–263, 294, 384`.
3. **Crossing checks (5 sites → `src/utils/crossing_profiles.ts`):** `crossing.system.ts:28–35, 237, 288`, `movement_displacement.ts:331, 346`, `map/region_graph.ts:116`, `field.system.ts:160–166`, `terrain_traversal_resolver.ts:598–615`.
4. **Floor hazards & M254a SPOC adoption (6 sites):** 4× duplicated hazard tag list (`floor_hazard_item_utils.ts`, `floor_hazard_resolver.ts`, `splash_weapon_resolver.ts:326–329`, `dungeon_skill_verbs.ts:727–732`), `floor_hazard_item_utils.ts:74–107` duplicating M254a `consumeItemChargeOrRemove`, and `floor_hazard_resolver.ts:139–150` bypassing M254a `queueDamageInstance`.
5. **Special materials (4 sites → `material_registry.ts` + data-driven `special_materials.ts`):** 3 parallel switches/chains in `special_materials.ts` (`L51–124`, `L136–161`, `L223–264`) + hardcoded 5-material loop in `weapon_profile_parser.ts:222–235`.
6. **Corpse harvesting (3 sites in `corpse.system.ts`):** `L70–95` (11 `creatureType` checks), `L278–288` (redundant `elemental`/`incorporeal` check), `L586` (`fieldType.includes('fire')`).

---

## 3. Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check

All 6 domains pass the **"New Content Mod" Litmus Test** with zero `.ts` edits and zero legacy fallbacks:
- **Custom field / dead magic zone / spell-triggered zone / puncture or slippery hazard:** Author in `fields.json` (and optionally reference via `ItemDefinition.deployment: { fieldId, duration }`).
- **Custom special material (`starmetal`, `orichalcum`, `chitin`):** Author in `rules.json -> materials` with `weightMultiplier`, `ignoresHardnessBelow`, `bypassTags`, `equipmentModifiers`, and set `"specialMaterial": "starmetal"` on any item.
- **Custom corpse harvest yield:** Author in `rules.json -> corpse.harvestYieldRules` using `matchTagsAny` / `excludeTagsAny`.

---

## 4. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| :--- | :--- | :--- | :--- |
| **Evict `ensureFieldDefinitionExists` & `builtInFields`; require explicit `tags` on `fields.json`** | `field.system.ts`, `fluid_physics.ts`, `temperature_physics.ts`, `corpse.system.ts`, `rest.system.ts`, `floor_hazard_*.ts`; 5 test files calling `spawnField` directly (`terrain_fields_hazards`, `area_transitions_and_loader`, `unified_round_clock`, `mechanics_3d`, `reactive_interception`) + `m254a_tier1_status_activation_spoc.test.ts` (item with `flammable_oil` tag) | `FieldDefinitionSchema` gains additive optional zone/stepHazard fields; `spawnFieldRaw` hydrates them onto `FieldComponent`; save/load backward-compatible | Update **all 5 campaigns' `fields.json`** (`default`, `dnd35e-crypt`, `megacampaign`, `realms-of-shroudgarde`, `shroudgarde`) + generator scripts (`scripts/build-realms-of-shroudgarde.ts`, `scripts/data_importers/compile_megacampaign.ts`) + `ai-prompt-kit` (`bun run generate:prompt-kit`) |
| **`FLUID_BEHAVIOR_PROFILES`** | `fluid_physics.ts`, `temperature_physics.ts`, `chunk_catchup.ts` | `WorldChunk.fluid` 8-bit format & worker transfer byte-identical | `docs/ssot/ssot_console.json` + `SSOT_CONSOLE.md` |
| **`CROSSING_BEHAVIOR_PROFILES`** | `crossing.system.ts`, `movement_displacement.ts`, `map/region_graph.ts`, `field.system.ts`, `terrain_traversal_resolver.ts` | `CrossingComponent` unchanged; per-kind `expiryMessage` keeps `'The frozen ice sheet thaws and gives way!'` exact for `frozen_surface` | `docs/ssot/ssot_console.json` + `SSOT_CONSOLE.md` |
| **Data-Driven `MaterialDefinition` + Open `DnD35SpecialMaterialSchema`** | `material_registry.ts`, `special_materials.ts`, `weapon_profile_parser.ts`, `item_inheritance.ts`, `item_crafting.ts` | Widening `DnD35SpecialMaterialSchema` to `z.string().min(1)` is strictly additive; existing item JSONs and saves unaffected | Showcase custom material (`chitin` / `starmetal`) in `public/data/campaigns/default/rules.json`; preserve `lint:parity` (`72/0/0`) |
| **Tag-Driven `DEFAULT_CORPSE_HARVEST_RULES`** | `corpse.system.ts` (`deriveHarvestableCorpseTags`, `spawnCorpseForSlainEntity`, `tickCorpseDecay`) | `CorpseComponent` unchanged; `CorpseHarvestYieldRuleSchema` adds optional `excludeTagsAny` | `resolveCorpseDecayTurns` continues honoring all 7 decay layers |

---

## 5. Task-Specific Research Considerations *(Self-Extending)*

1. **No Legacy Fallbacks Audit of Shipped `fields.json`:** Inspected all 5 campaigns (`default`, `dnd35e-crypt`, `megacampaign`, `realms-of-shroudgarde`, `shroudgarde`). `"fire"` in 4 campaigns lacks `tags: ["fire", "heat", "camp_light"]`, and `oil`, `steam_cloud`, `caltrops`, `marbles`, `grease`, `ice` were relying on `ensureFieldDefinitionExists` / `builtInFields` crutches. Under the No Legacy Fallbacks rule, we author all canonical fields explicitly in `fields.json` across the 5 campaigns (and sync both generator scripts) and fix test fixtures that relied on undeclared field IDs.
2. **Ring-2 / `WorldChunk` $O(1)$ Performance:** `FLUID_BEHAVIOR_PROFILES_BY_CODE` is a fixed numeric lookup table indexed directly by `FluidKindCode` (`0..7`) for zero-allocation hot-loop access in `temperature_physics.ts` and `chunk_catchup.ts`.
3. **Downward Dependency Hygiene (`lint:arch`):** Pure profile modules (`field_profiles.ts`, `fluid_profiles.ts`, `crossing_profiles.ts`) live in `src/utils/` (importing only `types/` and `constants/`) so `src/map/region_graph.ts`, `src/systems/`, and `src/rulesets/` all import downward with zero cycles.
4. **`corpse.system.ts` Verified Exact Yields:** Direct read of `src/systems/corpse.system.ts:75–96` confirmed the exact default yield tags are `bounty_trophy` (always), `zombie_husk` (excluding `undead`/`construct`/`elemental`), `pelt` (`animal`/`magical_beast`/`furred`), `venom_gland` (`vermin`/`poisonous`/`venomous`), and `reagent` (`aberration`/`dragon`/`outsider`/`fey`). Expressing these as `DEFAULT_CORPSE_HARVEST_RULES` using `collectVictimSemanticTags` gives 100% behavioral parity with zero `creatureType` conditionals.
5. **Existing Zone & Spell-Trigger Hooks (`FieldComponent` & `TrapComponent`):** `FieldComponent` already supports `suppressedTags` (e.g. `antimagic_field.json`), `hazardDamage`, `spellId`/`casterLevel` (`evaluateActorAuraEntrySaves`), `movementCostMultiplier`, `blocksLoS`, `blocksLoE`, `obscurementProfile`, `illuminationOverride`; `TrapComponent` already supports `storedSpellPayload` + `ICartridgeHooks.onTrapSpellTrigger`. Promoting these zone traits onto `FieldDefinitionSchema` + adding `stepHazard: puncture | slippery | trigger_spell` unifies item-deployed and campaign-authored zones without duplicating trap detection/disarming.

---

## 6. Confirmed Decisions (Phase 1 Gate — Approved)

1. **Pre-1.0 Principle — No Legacy Fallbacks:** Confirmed as a hard rule. Evict synthetic field builders, 13-entry `builtInFields`, ID-substring fallback crutches, and 4-tag deployment fallbacks; fix root JSON/schemas/campaign generators/tests directly.
2. **Q1 — Data-Driven Special Materials:** **Option A Confirmed** — Extend `MaterialDefinitionSchema` + `DEFAULT_CONSOLE_MATERIALS` with universal physics traits + optional `equipmentModifiers`; zero parallel Tier 2 preset tables, zero `switch (material)` blocks.
3. **Q2 — Generic Floor Hazards & Zone-Trait Bridge:** **Option A + Zone-Trait Bridge Confirmed** — Add `FieldDefinitionSchema.stepHazard` (`puncture | slippery | trigger_spell`) AND promote existing `FieldComponent` zone traits (`suppressedTags`, `movementCostMultiplier`, `blocksLoS`, `blocksLoE`, `hazardDamage`, `spellId`, `casterLevel`, `obscurementProfile`, `illuminationOverride`) onto `FieldDefinitionSchema`, hydrated in `spawnFieldRaw`.
