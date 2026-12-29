# Implementation Plan — Milestone 254d: Tier 1/2 Environmental, Hazard, Material & Corpse Profiles

> **Status:** Phase 4 — Implemented & Verified
> **Scope Reference:** `docs/MILESTONES.md` (`Task 254d.1` & `Task 254d.2`), `docs/PHASE_66_BEHAVIORAL_TRAITS_AUDIT.md`, confirmed `docs/research_notes.md`.
> **Hard Rule:** **No legacy fallbacks.** Fix root schemas, campaign JSONs, generator scripts, and downstream test fixtures directly rather than keeping ID-sniffing or synthetic fallback crutches in code.

---

## Phase 2 Planning Checklist

- [x] **Re-Evaluate Console-First Composition & Polymorphic Units Against Concrete Design** (§1)
- [x] **SPOC & Reuse Table + Old-Brain Eviction** (§2)
- [x] **Declarative Purity, Generic Mechanism & Canonical Schema Audit** (§3)
- [x] **Cascading Effects & Dependency Check** (§4)
- [x] **Authentic Live-Pipeline Test Strategy** (§5)
- [x] **Concrete File-by-File Implementation Plan & Snippets** (§6)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (§7)

---

## 1. Re-Evaluate Console-First Composition & Polymorphic Units

| Unit / Primitive | Tier | Reuse Contract | Explicit Non-Goals |
| :--- | :---: | :--- | :--- |
| **`FieldBehaviorProfile`** (`src/utils/field_profiles.ts`) + **`FieldDefinitionSchema` zone traits & `stepHazard`** (`src/types/campaign/world.ts`) | **Tier 1** | Pure projection over `FieldDefinition` (strictly from `def.tags` + explicit schema fields — zero ID substring sniffing). `spawnFieldRaw` auto-hydrates all declared zone traits (`suppressedTags`, `movementCostMultiplier`, `blocksLoS`, `blocksLoE`, `gravityMultiplier`, `hazardDamage`, `spellId`, `casterLevel`, `obscurementProfile`, `illuminationOverride`, `stepHazard`) onto `FieldComponent`. Shared by `field.system.ts`, `fluid_physics.ts`, `temperature_physics.ts`, `corpse.system.ts`, `rest.system.ts`, and Tier 2 `floor_hazard_resolver.ts`. | Do **not** duplicate `TrapComponent` hidden Search/Disable Device mechanics inside fields. Do **not** put d20 Foot AC / Balance math in Tier 1. Do **not** keep `ensureFieldDefinitionExists` or `builtInFields`. |
| **`FLUID_BEHAVIOR_PROFILES` & `FLUID_BEHAVIOR_PROFILES_BY_CODE`** (`src/utils/fluid_profiles.ts`) | **Tier 1** | Exhaustive `Record<FluidKind, FluidBehaviorProfile>` + $O(1)$ array indexed by `FluidKindCode` (`0..7`). Consumed by `fluid_physics.ts`, `temperature_physics.ts`, and `chunk_catchup.ts` with zero per-cell allocations. | Do **not** alter `WorldChunk.fluid` 8-bit packing or serialize profile data into saves/chunks. |
| **`CROSSING_BEHAVIOR_PROFILES`** (`src/utils/crossing_profiles.ts`) | **Tier 1** | Exhaustive `Record<CrossingKind, CrossingBehaviorProfile>` (`glyph`, `fg`, `bg`, `defaultTraversalCost`, `blocksCharge`, `extraChemistryTags`, `extinguishableByChemistry`, `expiryMessage`, `defaultMaxRigRangeTiles`, `requiresAnchorCheck`). Placed in `src/utils/` so `src/map/region_graph.ts`, `src/systems/`, and `src/rulesets/` all import downward cleanly. | Do **not** move d20 `Use Rope` / `Balance` checks out of Tier 2 `terrain_traversal_resolver.ts`. |
| **`MaterialDefinitionSchema` physics + optional `equipmentModifiers`** (`src/types/campaign/meta.ts`, `src/utils/material_registry.ts`) | **Tier 1 schema & registry; Tier 2 consumer** | Single source of truth for all shipped & custom materials (`DEFAULT_CONSOLE_MATERIALS < campaign.rules.materials`), including `weightMultiplier`, `ignoresHardnessBelow`, `bypassTags`, `aliases`, and optional `equipmentModifiers`. `special_materials.ts` and `weapon_profile_parser.ts` resolve directly via `resolveMaterialDefinition` — zero `switch (material)` blocks, zero hardcoded 5-material lists. | `equipmentModifiers` is strictly optional so non-combat structural materials (`stone`, `glass`) stay minimal. |
| **`TOOL_APPLY_STRATEGIES`** (`src/rulesets/dnd35e/skills/tool_apply_strategies.ts`) | **Tier 2** | Ordered `ReadonlyArray<ToolApplyStrategy>` where each self-contained polymorphic unit owns `{ id, targetTypes, matches(ctx), execute(ctx) }` (`reach_probe`, `door_spike`, `rig_crossing`, `deploy_floor_hazard`, `repair_tool`, `identify_potion`, `apply_restraints`). `dungeon_skill_verbs.ts` `case 'apply'` simply finds and invokes `strategy.execute(ctx)`. | Stays in Tier 2 behind `ICartridgeHooks.resolveApplyIntent`; Tier 1 `apply.system.ts` decomposition remains `M254f`. |
| **`DEFAULT_CORPSE_HARVEST_RULES`** (`src/systems/corpse.system.ts`) | **Tier 1** | Pure tag-driven `ReadonlyArray<CorpseHarvestYieldRule>` (with `excludeTagsAny`) evaluated through the exact same loop as `campaign.rules.corpse.harvestYieldRules`. | Keep `resolveCorpseDecayTurns`'s 7-layer decay resolution intact. |

---

## 2. SPOC & Reuse Table + Old-Brain Eviction

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Old-Brain Evicted |
| :--- | :--- | :--- | :--- |
| **Field trait projection & fire-field lookup** | **Create (Step 1):** `resolveFieldBehaviorProfile`, `findFieldIdByBehavior`, `findFireFieldId` (`src/utils/field_profiles.ts`) | `field.system.ts`, `fluid_physics.ts`, `temperature_physics.ts`, `corpse.system.ts`, `rest.system.ts`, `floor_hazard_resolver.ts` | Evicts 15+ `.includes(...)` sniffs, `ensureFieldDefinitionExists`, `builtInFields` (13-entry allowlist), `isFireOrHeatField`, `findFireFieldId`, `findThermalFireFieldId`. |
| **Fluid physics parameters** | **Create (Step 1):** `FLUID_BEHAVIOR_PROFILES`, `resolveFluidBehaviorProfile`, `resolveFluidBehaviorProfileByCode` (`src/utils/fluid_profiles.ts`) | `fluid_physics.ts`, `temperature_physics.ts`, `chunk_catchup.ts` | Evicts magic literal `=== 2` (`temperature_physics.ts:150`), hardcoded `Water \| Oil` check (`chunk_catchup.ts:72`), and 4 `kind === 'magma'` branches. |
| **Crossing parameters & render palette** | **Create (Step 1):** `CROSSING_BEHAVIOR_PROFILES`, `resolveCrossingBehaviorProfile` (`src/utils/crossing_profiles.ts`) | `crossing.system.ts`, `movement_displacement.ts`, `map/region_graph.ts`, `field.system.ts`, `terrain_traversal_resolver.ts` | Evicts 3× `crossingKind === 'bridge' ? 1 : 2`, hardcoded `'frozen ice sheet'` expiry message, and `crossingKind === 'frozen_surface'` check. |
| **Item charge consumption & damage queueing** | **Reuse (M254a):** `consumeItemChargeOrRemove` (`src/systems/inventory/item_charges.ts`) & `queueDamageInstance` (`src/systems/combat/damage_queue.ts`) | `floor_hazard_item_utils.ts`, `floor_hazard_resolver.ts` | Evicts duplicated `consumeOneChargeOrDestroyActorItem` body (thin wrapper delegating to `consumeItemChargeOrRemove`) and manual `DamageComponent` clone in `floor_hazard_resolver.ts:139–150`. |
| **Deployable field item check** | **Create:** `resolveItemDeploymentSpec` / `isDeployableFieldItem` (`floor_hazard_item_utils.ts`) | `floor_hazard_item_utils.ts`, `splash_weapon_resolver.ts` (`L325–330` only), `tool_apply_strategies.ts` | Evicts 4× duplicated 4-tag lists (`caltrops_hazard`, `marbles_hazard`, `flammable_oil`, `smoke_emitter`) and synthetic field creation (`L173–192`). |
| **Special material equipment & physics math** | **Extend (Step 1):** `resolveMaterialDefinition` (`src/utils/material_registry.ts`) + `resolveItemSpecialMaterialIds` (`special_materials.ts`) | `special_materials.ts` (`computeMaterialEquipmentStats`, `applyMaterialPhysics`, `resolveEffectiveArmorStats`), `weapon_profile_parser.ts` | Evicts 3 parallel `switch (material)` / `isMithral` blocks and hardcoded 5-material loop + `'alchemical_silver'` special-case in `weapon_profile_parser.ts:222–235`. |
| **Tool `apply` verb dispatch** | **Create:** `TOOL_APPLY_STRATEGIES` (`src/rulesets/dnd35e/skills/tool_apply_strategies.ts`) | `dungeon_skill_verbs.ts` (`case 'apply'`) | Evicts 135-line nested `target.type` × `toolTags.includes(...)` waterfall (including duplicated `door_spike` & `repair_tool` branches). |
| **Corpse harvest tag derivation** | **Create:** `DEFAULT_CORPSE_HARVEST_RULES` (`src/systems/corpse.system.ts`) | `deriveHarvestableCorpseTags`, `spawnCorpseForSlainEntity`, `tickCorpseDecay` | Evicts 11 hardcoded `creatureType` checks (`L70–95`), redundant `elemental` check (`L278–288`), and `fieldType.includes('fire')` (`L586`). |

---

## 3. Declarative Purity, Generic Mechanism & Canonical Schema Audit

| Behavior | Rejected Imperative / Legacy Shortcut | Chosen Generic / Polymorphic / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :---: |
| Fire / Cold / Oil / Dead Magic / Spell-Trigger Fields | `fieldType.includes('fire')`, `ensureFieldDefinitionExists`, 13-entry `builtInFields` allowlist | Explicit `FieldDefinition` entries in `fields.json` + `FieldDefinitionSchema` zone traits (`suppressedTags`, `hazardDamage`, `spellId`, `stepHazard`) + `resolveFieldBehaviorProfile` | **Yes** |
| Floor step hazards (puncture, slippery, trigger_spell) | `fieldType === 'caltrops' \| 'marbles' \| 'grease'`, hardcoded DCs (`10`/`15`) and attack bonus (`+0`) | `FieldStepHazardSchema` discriminated union (`puncture \| slippery \| trigger_spell`) on `FieldDefinitionSchema`, hydrated onto `FieldComponent.stepHazard` / `slipperyBalanceDc` and dispatched via `STEP_HAZARD_HANDLERS` in `floor_hazard_resolver.ts` | **Yes** |
| Deployable field items | Checking 4 hardcoded tags (`caltrops_hazard`, etc.) | Canonical `ItemDefinition.deployment: { fieldId, duration }` | **Yes** |
| Custom special materials (`starmetal`, `chitin`, `orichalcum`) | `switch (material)` on 5 closed literals + separate Tier 2 table | `MaterialDefinitionSchema` (`weightMultiplier`, `ignoresHardnessBelow`, `bypassTags`, `aliases`, `equipmentModifiers`) + open `DnD35SpecialMaterialSchema = z.string().min(1)` | **Yes** |
| Tool application on tiles / items / entities | Nested `if (target.type === ...) { if (toolTags.includes(...)) }` cascade | Self-contained polymorphic `ToolApplyStrategy` units (`strategy.matches(ctx)` → `strategy.execute(ctx)`) | **Yes** |
| Corpse harvest tags | 11 hardcoded `creatureType === '...'` checks in Tier 1 `corpse.system.ts` | `DEFAULT_CORPSE_HARVEST_RULES` using `matchTagsAny` / `excludeTagsAny` over `collectVictimSemanticTags` | **Yes** |

**Hot-Loop Validation Check:** Zero uncached Zod `.parse()` in turn/tick/physics/DAG loops; `FLUID_BEHAVIOR_PROFILES_BY_CODE` and `CROSSING_BEHAVIOR_PROFILES` are static `const` tables, and `resolveFieldBehaviorProfile` / `resolveMaterialDefinition` perform pure $O(1)$ property/tag reads.

---

## 4. Cascading Effects & Dependency Check

- **`lint:arch` (Downward Dependencies):**
  - `src/utils/field_profiles.ts`, `src/utils/fluid_profiles.ts`, `src/utils/crossing_profiles.ts`, `src/utils/material_registry.ts` import **only** `src/types/` and `src/constants/` (and `vocabulary_registry.ts`).
  - `src/map/region_graph.ts` imports `resolveCrossingBehaviorProfile` downward from `src/utils/crossing_profiles.ts`.
  - `src/rulesets/dnd35e/skills/tool_apply_strategies.ts` stays inside `dnd35e/skills/` with zero upward or cyclic imports.
- **All 5 Campaigns & Generator Scripts (No Legacy Fallbacks!):**
  - Update `public/data/campaigns/{default,dnd35e-crypt,megacampaign,realms-of-shroudgarde,shroudgarde}/fields.json` to ensure:
    - Existing `"fire"` / `"fire_field"` carry explicit `"tags": ["fire", "heat", "camp_light"]`
    - Canonical chemistry & tactical fields (`smoke`, `steam_cloud`, `oil`, `caltrops`, `marbles`, `grease`, `ice`) are declared cleanly with `tags` and `stepHazard` (and `default/fields.json` also showcases a declarative `dead_magic_zone` with `suppressedTags: ["magical", "spell", "sp", "su"]`!).
  - Sync `scripts/build-realms-of-shroudgarde.ts:301` and `scripts/data_importers/compile_megacampaign.ts:451` so re-running campaign generators produces identical `fields.json`.
  - Update `public/data/campaigns/default/rules.json` (`materials`) to showcase custom material equipment/physics traits (e.g., `chitin` with `weightMultiplier`, `bypassTags`, `equipmentModifiers`).
- **Downstream Test Fixtures Calling `spawnField` or Creating Tag-Only Items:**
  - Audit and update the 5 direct `spawnField` test files (`tests/combat/terrain_fields_hazards.test.ts`, `tests/core/area_transitions_and_loader.test.ts`, `tests/core/unified_round_clock.test.ts`, `tests/dnd35e/combat/mechanics_3d.test.ts`, `tests/dnd35e/combat/reactive_interception.test.tsx`) + `tests/dnd35e/m254a_tier1_status_activation_spoc.test.ts:592` (`flammable_oil` test item → add `deployment: { fieldId: 'oil', duration: 50 }`) if any test builds a synthetic campaign missing `fields` entries or tags.
- **Parity, Prompt-Kit & SSOT Sync:**
  - Run `bun run generate:prompt-kit` after updating `default/fields.json` & `default/rules.json` so Stage 8 `ai-prompt-kit` mirror passes 48/48.
  - Register new `.ts` files (`field_profiles.ts`, `fluid_profiles.ts`, `crossing_profiles.ts`, `tool_apply_strategies.ts`) in `docs/ssot/ssot_console.json` & `docs/ssot/ssot_dnd35e.json`, run `bun scripts/map-codebase.ts`, and refresh `primitives-console.jsonl` / `primitives-cartridge.jsonl` fingerprints.
  - Confirm `[5d/8] lint:parity` stays at **0 blocking findings, 0 Tier A/C drift, 72 allowlisted, 0 stale**.

---

## 5. Authentic Live-Pipeline Test Strategy

Create **`tests/dnd35e/m254d_environmental_hazard_material_corpse_profiles.test.ts`** exercising real creation (`createLiveDnD35eActor`), real equip, live movement steps (`onDnD35eActorMovementStep`), live field/fluid/temperature/crossing ticks, live `IntentType.Apply` tool dispatch, live DAG/weapon evaluation, and JSON save/load round-trips:
1. **Environmental Profiles (`Field`, `Fluid`, `Crossing`):**
   - Custom JSON field (`brimstone_flame` with `tags: ['fire', 'heat', 'camp_light']`) ignites oil, heats cells, provides camp light for rest, and incinerates corpses with zero `.ts` edits.
   - Fluid profile $O(1)$ lookup: magma anchors `1000°C` & deals contact fire damage; shallow water/oil evaporate on analytical catch-up while magma does not.
   - Crossing profile: `bridge` cost `1` (`blocksCharge: false`) vs `rope_line`/`frozen_surface` cost `2` (`blocksCharge: true`); temporary `bridge` expiry logs non-ice collapse message while `frozen_surface` logs `'The frozen ice sheet thaws and gives way!'`.
2. **Zone-Trait Bridge & All 3 `stepHazard` Variants (`puncture`, `slippery`, `trigger_spell`) + Dead Magic Zone:**
   - Author a custom `dead_magic_zone` field (`suppressedTags: ['magical', 'spell', 'sp', 'su']`) deployed by a custom item (`deployment: { fieldId: 'dead_magic_zone', duration: 20 }`) → stepping inside suppresses spellcasting / magical bonuses via existing `FieldComponent.suppressedTags`!
   - Author a custom `obsidian_shards` (`stepHazard: { kind: 'puncture', attackBonus: 4, damage: 3, damageType: 'slashing', statusEffectId: 'limping' }`) and `alchemical_tar` (`stepHazard: { kind: 'slippery', balanceDc: 18 }`) → live movement step resolves exact custom attack bonus, damage, and DC 18 Balance check!
   - Author a custom `fireball_rune_zone` (`stepHazard: { kind: 'trigger_spell', spellId: 'burning_hands', casterLevel: 5, consumeFieldOnTrigger: true }`) deployed by an item → stepping onto the tile discharges the spell via `executeDnD35eSpellCast` and consumes the field!
   - Also verify shipped `caltrops` & `marbles` via `IntentType.Apply` (`TOOL_APPLY_STRATEGIES`), charge deduction via `consumeItemChargeOrRemove`, and damage via `queueDamageInstance`.
3. **Data-Driven Custom Special Material ("New Content Mod" Litmus Test):**
   - Add custom `"starmetal"` in `campaign.rules.materials` (`isMetal: true`, `hardness: 18`, `weightMultiplier: 0.75`, `ignoresHardnessBelow: 15`, `bypassTags: ['bypass:adamantine', 'bypass:good']`, `equipmentModifiers: { maxDexBonusDelta: 1, acpReduction: 2, asfReductionPercent: 5, armorCategoryShift: -1, armorDrByCategory: { heavy: 2 } }`) + custom heavy armor and weapon with `specialMaterial: 'starmetal'` → live equip & DAG/weapon profile evaluation confirms category shift (`heavy -> medium`), Max Dex `+1`, ACP `-2`, ASF `-5%`, DR `2/-`, `0.75x` weight, and `bypass:good` with zero `.ts` edits!
   - Confirm SRD `mithral`, `adamantine`, `silver` / `alchemical_silver`, `cold_iron`, and `darkwood` parity.
4. **Tag-Driven Corpse Harvesting & Save/Load Round-Trip:**
   - Slay live creatures tagged `animal`, `vermin`, `dragon`, `undead`, and a custom `crystal_golem` with a custom `harvestYieldRules` entry (`excludeTagsAny` honored) → verify exact harvest tags (`bounty_trophy`, `zombie_husk`, `pelt`, `venom_gland`, `reagent`, custom yield) and corpse incineration by a custom `fire`-tagged field, plus full `serializeGameState` / `deserializeGameState` round-trip of hydrated `FieldComponent` zone traits and `stepHazard`.

---

## 6. Concrete File-by-File Implementation Plan & Snippets

### Step 1 — Schemas & Tier 1 Profile SPOCs (`src/types/`, `src/utils/`)

#### 1A. `src/types/campaign/world.ts` & `src/types/components/world_components.types.ts`
Add `FieldStepHazardSchema` and promote existing `FieldComponent` zone traits onto `FieldDefinitionSchema` (and add `stepHazard?: FieldStepHazard` to `FieldComponent`):

```ts
/** Declarative per-step physical or spell-trigger hazard attached to a field definition/component. */
export const FieldStepHazardSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('puncture'),
    attackBonus: z.number().int().default(0),
    damage: z.number().int().positive().default(1),
    damageType: z.string().min(1).default('piercing'),
    statusEffectId: z.string().min(1).optional(),
    statusDurationTurns: z.number().int().positive().optional(),
    allowHalfSpeedBypass: z.boolean().default(true)
  }),
  z.object({
    kind: z.literal('slippery'),
    balanceDc: z.number().int().positive().default(10),
    triggerOnTurnStart: z.boolean().optional(),
    label: z.string().min(1).optional()
  }),
  z.object({
    kind: z.literal('trigger_spell'),
    spellId: z.string().min(1),
    casterLevel: z.number().int().positive().default(1),
    consumeFieldOnTrigger: z.boolean().default(true)
  })
]);
export type FieldStepHazard = z.infer<typeof FieldStepHazardSchema>;

export const FieldHazardDamageSchema = z.object({
  dice: z.string().min(1),
  flatBonus: z.number().int().optional(),
  damageType: z.string().min(1),
  saveType: z.enum(['fort', 'ref', 'will']).optional(),
  saveEffect: z.enum(['half', 'negates']).optional(),
  triggerOn: z.array(z.enum(['enter', 'turn_start'])).min(1)
});

export const FieldIlluminationOverrideSchema = z.object({
  level: z.enum(['bright', 'shadowy', 'darkness']),
  spellLevel: z.number().int().nonnegative(),
  descriptors: z.array(z.string().min(1)).optional(),
  yieldsToDescriptors: z.array(z.string().min(1)).optional()
});
```

On `FieldDefinitionSchema`, add optional fields:
`blocksLoS`, `blocksLoE`, `suppressedTags`, `movementCostMultiplier`, `hazardDamage`, `spellId`, `casterLevel`, `obscurementProfile`, `illuminationOverride`, `stepHazard`.

#### 1B. `src/types/campaign/meta.ts`
Extend `MaterialDefinitionSchema` (additive optional fields) and `CorpseHarvestYieldRuleSchema`:
```ts
export const MaterialEquipmentModifiersSchema = z.object({
  armorCategoryShift: z.number().int().min(-2).max(2).optional(),
  maxDexBonusDelta: z.number().int().optional(),
  acpReduction: z.number().int().nonnegative().optional(),
  asfReductionPercent: z.number().int().nonnegative().optional(),
  armorDrByCategory: z
    .object({
      light: z.number().int().nonnegative().optional(),
      medium: z.number().int().nonnegative().optional(),
      heavy: z.number().int().nonnegative().optional()
    })
    .optional(),
  weaponDamagePenalty: z.number().int().nonnegative().optional(),
  countsAsMasterwork: z.boolean().optional()
});

// Added to MaterialDefinitionSchema:
weightMultiplier: z.number().positive().optional(),
ignoresHardnessBelow: z.number().int().nonnegative().optional(),
bypassTags: z.array(z.string().min(1)).optional(),
aliases: z.array(z.string().min(1)).optional(),
equipmentModifiers: MaterialEquipmentModifiersSchema.optional()

// Added to CorpseHarvestYieldRuleSchema:
excludeTagsAny: zTagArray().optional()
```

#### 1C. New Pure Profile Modules in `src/utils/`
- **`src/utils/field_profiles.ts`**:
  - `FieldBehaviorProfile`: `{ tags: ReadonlySet<string>, isFireOrHeat, isColdOrIce, isOilOrFlammable, isWaterOrLiquid, isElectricity, providesCampLight, incineratesCorpse, thermalEmitterTempC?: number, stepHazard?: FieldStepHazard }`
  - `resolveFieldBehaviorProfile(def: FieldDefinition | undefined): FieldBehaviorProfile` — **strictly reads `def.tags` and explicit `def` fields (zero ID substring sniffing!)**.
  - `findFieldIdByBehavior(fields, predicate)` and `findFireFieldId(fields)`.
- **`src/utils/fluid_profiles.ts`**:
  - `FluidBehaviorProfile`: `{ kind, code, anchoredSourceTempC?, equalizationIntervalTurns, evaporatesWhenShallow, contactDamage?: { amount, tags }, freezeTempC?, boilTempC?, ignitionTempC?, solidifiesWithFluid?: FluidKind }`
  - `FLUID_BEHAVIOR_PROFILES: Readonly<Record<FluidKind, FluidBehaviorProfile>>`
  - `FLUID_BEHAVIOR_PROFILES_BY_CODE: ReadonlyArray<FluidBehaviorProfile | undefined>` (direct $O(1)$ numeric index lookup)
  - `resolveFluidBehaviorProfile(kind)` & `resolveFluidBehaviorProfileByCode(code)`.
- **`src/utils/crossing_profiles.ts`**:
  - `CrossingBehaviorProfile`: `{ kind, glyph, fg, bg, defaultTraversalCost, blocksCharge, extraChemistryTags, extinguishableByChemistry, expiryMessage, defaultMaxRigRangeTiles, requiresAnchorCheck }`
  - `CROSSING_BEHAVIOR_PROFILES: Readonly<Record<CrossingKind, CrossingBehaviorProfile>>`
  - `resolveCrossingBehaviorProfile(kind)`.
- **`src/utils/material_registry.ts`**:
  - Populate `weightMultiplier`, `ignoresHardnessBelow`, `bypassTags`, `aliases` (`alchemical_silver` aliased cleanly onto `silver` or sharing identical traits), and `equipmentModifiers` directly on `DEFAULT_CONSOLE_MATERIALS` entries (`mithral`, `adamantine`, `silver`, `alchemical_silver`, `cold_iron`, `darkwood`), and support alias resolution + deep-merging `equipmentModifiers` inside `resolveMaterialDefinition`.

---

### Step 2 — Tier 1 Environmental & Corpse Systems (`src/systems/`, `src/map/`)
1. **`src/systems/field.system.ts`**:
   - **Delete** `ensureFieldDefinitionExists` and `spawnField`'s 13-entry `builtInFields` allowlist. Require `state.campaign.fields[fieldType]` to exist (`console.warn` + return `[state, -1]` if unknown).
   - Hydrate all zone traits (`blocksLoS`, `blocksLoE`, `suppressedTags`, `movementCostMultiplier`, `gravityMultiplier`, `hazardDamage`, `spellId`, `casterLevel`, `obscurementProfile`, `illuminationOverride`, `stepHazard`, plus `slipperyBalanceDc`/`triggerSlipOnTurnStart` when `stepHazard?.kind === 'slippery'`) directly inside `spawnFieldRaw`.
   - Replace all `fieldType.includes(...)` checks (`collectTargetTagsAtTile`, `resolveFieldInteractionsTransaction`, `spawnField`) with `resolveFieldBehaviorProfile(def)`.
   - Replace `crossing.crossing.crossingKind === 'frozen_surface'` (`L160`) with `resolveCrossingBehaviorProfile(crossing.crossing.crossingKind)`.
2. **`src/systems/physics/fluid_physics.ts`, `temperature_physics.ts`, `chunk_catchup.ts`**:
   - Replace `isFireOrHeatField` / `findFireFieldId` / `findThermalFireFieldId` / `injectThermalFieldEmitters` tag/ID sniffing with `resolveFieldBehaviorProfile` & `findFireFieldId`.
   - Replace magic `unpackFluidKindCode(fluidByte) === 2`, `kind === 'magma'`, `Water || Oil` checks, and inline phase constants with `resolveFluidBehaviorProfile` / `resolveFluidBehaviorProfileByCode`.
3. **`src/systems/crossing.system.ts`, `movement_displacement.ts`, `src/map/region_graph.ts`, `rest.system.ts`**:
   - Route `CROSSING_RENDER_PALETTE`, `advanceCrossingsByTurns` expiry message (`resolveCrossingBehaviorProfile(crossing.crossingKind).expiryMessage`), `evaluateCrossingChainCell`, `movement_displacement.ts:331, 346`, and `map/region_graph.ts:116` through `resolveCrossingBehaviorProfile`.
   - Route `rest.system.ts:376` camp-fire check through `resolveFieldBehaviorProfile(def).providesCampLight`.
4. **`src/systems/corpse.system.ts`**:
   - Replace all 11 hardcoded `creatureType` checks in `deriveHarvestableCorpseTags` (`L70–95`) with `DEFAULT_CORPSE_HARVEST_RULES` + `excludeTagsAny` support in the shared rule loop over `collectVictimSemanticTags`.
   - Remove redundant `creatureType === 'elemental'` check at `L278–288` (already covered by `INCORPOREAL_TAGS` on `semanticTags`).
   - Replace `field.fieldType.includes('fire')` (`L586`) with `resolveFieldBehaviorProfile(state.campaign.fields[field.fieldType]).incineratesCorpse`.

---

### Step 3 — Tier 2 Special Materials, Floor Hazards, Crossing Rigging & `TOOL_APPLY_STRATEGIES` (`src/rulesets/dnd35e/`)
1. **`src/rulesets/dnd35e/types/system/item_system.types.ts`**:
   - Widen `DnD35SpecialMaterialSchema` from closed enum to `z.string().min(1)` (keeping `KNOWN_SRD_SPECIAL_MATERIALS` constants for autocomplete/docs).
2. **`src/rulesets/dnd35e/equipment/special_materials.ts` & `weapon_profile_parser.ts`**:
   - Replace all 3 `switch (material)` / `isMithral` / `isAdamantine` / `isDarkwood` blocks with direct reads of `resolveMaterialDefinition(state, materialId)` (`weightMultiplier`, `ignoresHardnessBelow`, `bypassTags`, `equipmentModifiers`).
   - Add `resolveItemSpecialMaterialIds(itemDef, tags, state)` reading `specialMaterial`, `material:<id>` tags, and matching registry keys from `resolveMaterialRegistry(state)` — replacing the hardcoded 5-material loop + `'alchemical_silver'` special case in `weapon_profile_parser.ts:222–235`.
   - Clean up `item_inheritance.ts` / `item_crafting.ts` callers if any still narrow to the old 5-literal union.
3. **`src/rulesets/dnd35e/combat/floor_hazard_item_utils.ts`, `floor_hazard_resolver.ts`, `splash_weapon_resolver.ts`**:
   - Add `resolveItemDeploymentSpec(itemDef)` & `isDeployableFieldItem(itemDef)` reading strictly `itemDef.deployment` (**evicting** 4-tag fallback and synthetic field creation!).
   - Delegate `consumeOneChargeOrDestroyActorItem` to M254a's `consumeItemChargeOrRemove`.
   - Touch **only** `L325–330` of `splash_weapon_resolver.ts` to call `isDeployableFieldItem(itemDef)`.
   - Refactor `floor_hazard_resolver.ts` to resolve `stepHazard` strictly from `field.stepHazard` / `fieldDef.stepHazard` / `field.slipperyBalanceDc` (and dropped item's `deployment.fieldId -> campaign.fields[fieldId].stepHazard`!), routing damage through M254a's `queueDamageInstance` and dispatching `puncture`, `slippery`, and `trigger_spell` (calling `executeDnD35eSpellCast` and removing field when `consumeFieldOnTrigger` is true).
4. **`src/rulesets/dnd35e/spatial/terrain_traversal_resolver.ts`**:
   - Replace `requestedKind === 'ladder_span' ? 2 : 4` with `resolveCrossingBehaviorProfile(requestedKind).defaultMaxRigRangeTiles` & `requiresAnchorCheck`.
5. **`src/rulesets/dnd35e/skills/tool_apply_strategies.ts` (new) & `dungeon_skill_verbs.ts`**:
   - Extract `TOOL_APPLY_STRATEGIES: ReadonlyArray<ToolApplyStrategy>` (`reach_probe`, `door_spike`, `rig_crossing`, `deploy_floor_hazard`, `repair_tool`, `identify_potion`, `apply_restraints`) and simplify `dungeon_skill_verbs.ts` `case 'apply'` to a flat ~15-line dispatch loop.

---

### Step 4 — Root Campaign Data, Builders, Fixtures, Tests & SSOT Sync
1. Update `fields.json` across all 5 campaigns (`default`, `dnd35e-crypt`, `megacampaign`, `realms-of-shroudgarde`, `shroudgarde`) + `scripts/build-realms-of-shroudgarde.ts` + `scripts/data_importers/compile_megacampaign.ts` with canonical `fire`/`fire_field` (`tags: ["fire", "heat", "camp_light"]`), `smoke`, `steam_cloud`, `oil`, `caltrops`, `marbles`, `grease`, `ice` (plus `dead_magic_zone` showcase in `default/fields.json`).
2. Update `public/data/campaigns/default/rules.json` to showcase custom material traits on `chitin`.
3. Update any downstream test fixtures that relied on deleted synthetic field fallbacks or tag-only `flammable_oil` items.
4. Write `tests/dnd35e/m254d_environmental_hazard_material_corpse_profiles.test.ts`.
5. Run `bun run generate:prompt-kit`, update `docs/ssot/ssot_{console,dnd35e}.json`, run `bun scripts/map-codebase.ts`, refresh `primitives-{console,cartridge}.jsonl`, update `docs/MILESTONES.md` (`M254d` `✅`) & `docs/DECISIONS.md` (if needed), and verify all 8 stages of `.\verify.bat`.

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

1. **`trigger_spell` Infinite Re-Trigger & Self-Cast Safety:** When `stepHazard.kind === 'trigger_spell'` fires in `floor_hazard_resolver.ts` (invoked from `onDnD35eActorMovementStep`), remove the field **before** or cleanly with `consumeFieldOnTrigger: true` and use `bypassSlotSpend: true, bypassActionCost: true, isSpellLikeAbility: true, casterLevelOverride` against the stepping actor's tile so a spell that displaces or ticks never double-triggers the same single-use field! For non-consumed (`consumeFieldOnTrigger: false`) repeatable spell zones, rely on `spellId` + `auraSaveMemory` (or 1 trigger per entry step, never firing on stationary turns).
2. **`FieldComponent.stepHazard` Save Serialization:** `FieldComponent.stepHazard` is a plain JSON discriminated union (`puncture | slippery | trigger_spell`) with primitive fields only — 100% JSON-serializable, zero `Map`/`Set`, and optional so all existing saves deserialize cleanly.
3. **`applyMaterialPhysics` Backward Compatibility of Emitted Tags:** Existing tests may check emitted material tags (`mithral_acp_reduce:3`, `bypass:adamantine`, `bypass:hardness_20`, `bypass:silver`, `bypass:cold_iron`, `weapon_damage_penalty:1`). `applyMaterialPhysics` will derive these tags generically from `MaterialDefinition` (`bypassTags`, `ignoresHardnessBelow`, `equipmentModifiers.acpReduction`, `maxDexBonusDelta`, `asfReductionPercent`, `weaponDamagePenalty`) rather than hardcoding 5 `case` blocks, preserving exact emitted tag compatibility for SRD materials AND generalizing automatically to custom materials!
4. **No Accidental Regressions in `m254a` / `terrain_fields_hazards` Tests:** Because we are removing `ensureFieldDefinitionExists` and `builtInFields` cleanly (No Legacy Fallbacks), we must grep every test that constructs a minimal `campaign.fields` object and ensure those fixtures declare the fields they spawn (`oil`, `fire`, `steam_cloud`, `caltrops`, `marbles`, `grease`, `ice`, `water`, `cold`, `electricity`).
5. **`scripts/audit-content-parity.ts --check` (`[5d/8] lint:parity`):** Any new tags added to `default/fields.json` or `default/rules.json` must be consumed by `src/` (`dead_tag_no_src_consumer === 0`) and not introduce Tier A/C campaign drift.
