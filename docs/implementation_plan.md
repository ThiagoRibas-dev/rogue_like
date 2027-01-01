# Phase 2 Implementation Plan — Task 255.3b-ext: Expanded Psionics & Complete Psionic Deep Parity (161 Feats & 154 Tag-Only Powers)

**Milestone:** Milestone 255 — Full Official Catalog Parity (`Task 255.3b-ext`)  
**Status:** Phase 2 Implementation Plan — Awaiting Explicit User Approval before Phase 3 Coding  
**Confirmed Phase 1 Decisions:**
- **Feat Scope (Q1 = Option B):** All **161** feats — **155** unique missing XPH + *Complete Psionic* corpus rows (including 3 CPsi Epic feats, 3 Guild rows, and 6 Talaire House Wild Talent variants) **plus** **6** non-epic cross-book psionic feats (`azure_talent`, `midnight_augmentation`, `psycarnum_crystal`, `instant_clarity`, `deflective_armor`, `earth_power`).
- **Engine SPOCs (Q2 = Approved):** All **6** reusable SPOC additions/consolidations scheduled as **Step 1** before content authoring.
- **Power Scope (Workstream A):** All **154** currently tag-only XPH/*Complete Psionic* powers upgraded to full mechanical execution, plus populating the **9** empty `description` fields from `docs/dnd35e/corpus/compendium/psionics/powers/`.

---

## 1. Step-by-Step Architecture, Schema Diffs & Integration Snippets

### Step 1 — Engine SPOCs & Live Bug Fixes (Prerequisite Foundation)

#### Step 1a — Tier 1 `adjustResourcePoolCharge` / `transferResourcePoolCharge` & Tier 1 `FieldComponent.inboundResourceSurcharge` + Tier 2 `resource_pool_delta` Effect Unit

1. **Tier 1 Console (`src/core/ecs/ecs_lifecycle.ts`):**
   Add two ruleset-agnostic, pure, immutable resource-pool primitives alongside `canConsumeResourcePool` / `consumeResourcePool`:
   ```ts
   /** Clamped delta adjustment on a named pool (`delta > 0` restores up to `max`, `delta < 0` drains down to `0`). */
   export function adjustResourcePoolCharge(
     state: GameState,
     entityId: EntityId,
     poolId: string,
     delta: number,
     options?: { readonly allowExceedMax?: boolean | undefined }
   ): { readonly state: GameState; readonly appliedDelta: number; readonly previousCurrent: number; readonly nextCurrent: number }

   /**
    * Atomically drains up to `amount` charges from `sourceId`'s `poolId` (or transfers `amount`
    * when `mode: 'give'`) and optionally credits `floor(actual * transferRatio)` to `recipientId`'s
    * `recipientPoolId ?? poolId` (clamped to `max` unless `allowExceedMax`).
    * Strictly Validate -> Commit: returns unchanged `state` with `transferred: 0` if source pool lacks entry.
    */
   export function transferResourcePoolCharge(
     state: GameState,
     sourceId: EntityId,
     recipientId: EntityId,
     poolId: string,
     amount: number,
     options?: {
       readonly recipientPoolId?: string | undefined;
       readonly transferRatio?: number | undefined;
       readonly requireFullAmount?: boolean | undefined;
       readonly allowExceedMax?: boolean | undefined;
     }
   ): { readonly state: GameState; readonly drained: number; readonly credited: number; readonly success: boolean }
   ```
   - **Reuse contract:** Ruleset-agnostic; handles any `poolId` (`power_points`, `ki`, `inspiration`, `turn_undead`, `stamina`, etc.) via `resolveResourcePoolEntry`. Zero D&D math or save/PR logic.
   - **Explicit non-goals:** Does not evaluate saving throws, resistance, dice expressions, or temporary pool creation.

2. **Tier 1 Console (`src/types/components/world_components.types.ts`):**
   Add a generic optional surcharge descriptor on `FieldComponent`:
   ```ts
   export interface FieldInboundResourceSurcharge {
     readonly poolId: string;
     readonly surchargeAmount: number;
     readonly excludeSource?: boolean | undefined;
   }
   // Inside FieldComponent:
   readonly inboundResourceSurcharge?: FieldInboundResourceSurcharge | undefined;
   ```

3. **Tier 2 Cartridge (`src/rulesets/dnd35e/types/system/spell_system.types.ts`, `src/rulesets/dnd35e/magic/spell_cast_effects.ts`, `src/rulesets/dnd35e/magic/spell_cast_units.ts`):**
   - Add `inboundResourceSurcharge` optional field to `spatial_field` in `DnD35SpellEffectUnitSchema` and project it onto `FieldComponent` in `spell_cast_units.ts:225`.
   - Add `resource_pool_delta` variant to `DnD35SpellEffectUnitSchema`:
     ```ts
     SpellEffectUnitBaseSchema.extend({
       type: z.literal('resource_pool_delta'),
       poolId: z.string().min(1).default('power_points'),
       mode: z.enum(['drain', 'restore', 'transfer_to_caster', 'give_from_caster']).default('drain'),
       dice: z.string().default('0'),
       flatBonusScaling: DnD35SpellScalingRuleSchema.optional(),
       transferRatio: z.number().min(0).max(2).default(1),
       recipientPoolId: z.string().min(1).optional(),
       allowExceedMax: z.boolean().default(false),
       saveHalf: z.boolean().default(false)
     })
     ```
   - Route `case 'resource_pool_delta':` in `spell_cast_effects.ts` → `applySpecialSpellUnit` (`spell_cast_units.ts`), delegating to Tier 1 `adjustResourcePoolCharge` / `transferResourcePoolCharge` after checking `saved` (`saveHalf ? floor(rolled / 2) : saved && saveEffect === 'negates' ? 0 : rolled`).
   - **Powers served immediately with zero content-ID branches:** `bestow_power` (`mode: 'restore'`, flat 2 PP + augment), `power_leech` (`transfer_to_caster`, `1d6` PP), `psychic_vampire` (`drain`, `2` PP/ML), `leech_field` (`transfer_to_caster`), `apopsi` (`drain`), `psychic_containment` (`drain`).

---

#### Step 1b — Tier 2 Shared Leaf SPOCs: `resolveResistancePenetrationModifierBonus` & `resolveHdCappedLevelBonus`

- **File:** `src/rulesets/dnd35e/magic/spell_modifiers.ts` (keeps existing downward dependency tree intact; zero new cycles, zero extra tiny files).
- **1. `resolveHdCappedLevelBonus`:**
  Extract the `capByActorMetric === 'total_hd'` clamping logic currently inline at `spell_modifiers.ts:49–58` into a canonical exported leaf SPOC:
  ```ts
  /**
   * Evaluates modifiers matching `targetStat` (and optional `classScopedTargetStat`),
   * applying `capByActorMetric === 'total_hd'` so bonuses like *Practiced Spellcaster*
   * and *Practiced Manifester* cannot raise `baseLevel` above `totalHd`.
   */
  export function resolveHdCappedLevelBonus(params: {
    readonly baseLevel: number;
    readonly totalHd: number;
    readonly modifiers: ReadonlyArray<StatModifier>;
    readonly targetStats: ReadonlyArray<string>;
    readonly context: ModifierEvaluationContext;
  }): number
  ```
  - **Call sites routed through it:**
    - `spell_modifiers.ts` (`resolveSpellCasterLevelAndDcModifiers`) — replaces inline lines 49–58 (**Old-Brain Eviction**).
    - `psionics_resolver.ts:322–334` — replaces raw `resolveTypedModifiers` on `manifester_level` so `practiced_manifester` (with `capByActorMetric: 'total_hd'` and `target: 'manifester_level:<class>'` or `'manifester_level'`) caps cleanly at `totalHd` instead of over-boosting!
    - `psionics_scaling.ts` (`resolvePsionicPowerScale` / `computeActorPsionicsSummary`) — optional support when passing `bonusManifesterLevel`.

- **2. `resolveResistancePenetrationModifierBonus`:**
  ```ts
  /**
   * Canonical Tier 2 SPOC summing DAG `caster_level_check_vs_sr` (and optional `manifester_level_check_vs_pr`)
   * penetration modifiers for Spell Resistance and Power Resistance checks.
   */
  export function resolveResistancePenetrationModifierBonus(params: {
    readonly modifiers: ReadonlyArray<StatModifier>;
    readonly selfTags: ReadonlyArray<string>;
    readonly targetTags?: ReadonlyArray<string> | undefined;
    readonly effectTags?: ReadonlyArray<string> | undefined;
    readonly includePsionicStat?: boolean | undefined;
  }): number
  ```
  - **Call sites consolidated (6 sites, Old-Brain Eviction of 5 inline duplicates + 1 live bug fix):**
    1. `src/rulesets/dnd35e/magic/channel_spell.ts:484`
    2. `src/rulesets/dnd35e/magic/channel_spell.ts:703`
    3. `src/rulesets/dnd35e/magic/spell_cast_resolver.ts:364`
    4. `src/rulesets/dnd35e/magic/spell_cast_resolver.ts:981`
    5. `src/rulesets/dnd35e/magic/spell_cast_resolver.ts:2151`
    6. `src/rulesets/dnd35e/magic/psionics_resolver.ts:805` — **fixes live bug** where `power_penetration.json` (`+2`), `greater_power_penetration.json` (`+2`), and new `epic_power_penetration.json` (`+2`) were previously ignored (`mlPenBonus = armedMl.bonusValue` only)!

---

#### Step 1c — Tier 2 Unified PLA Collection SPOC (`DnD35EffectBundle.plaGrants` + `sharedPoolId`)

Mirrors `sla_scaling.ts` (`collectActorSpellLikeAbilities` + `resolveSlaResourcePoolId`) symmetrically!

1. **Schema (`src/rulesets/dnd35e/types/system/effect_system.types.ts` & `src/rulesets/dnd35e/types/dnd35e.types.ts`):**
   - Add `DnD35PlaGrantDescriptorSchema` and optional `plaGrants: z.array(DnD35PlaGrantDescriptorSchema).default([])` on `DnD35EffectBundleSchema`:
     ```ts
     export const DnD35PlaGrantDescriptorSchema = z.object({
       powerId: z.string().min(1),
       usesPerDay: z.number().int().positive().default(1),
       sharedPoolId: z.string().min(1).optional(),
       manifesterLevelSource: z.enum(['total_hd', 'half_hd', 'class_level', 'fixed']).default('half_hd'),
       fixedManifesterLevel: z.number().int().positive().optional(),
       scalingAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('cha'),
       minHd: z.number().int().positive().optional()
     });
     ```
   - Extend `DnD35ActorPsiLikeAbilityEntry` (`dnd35e.types.ts:664`) with optional backward-compatible fields:
     ```ts
     readonly sharedPoolId?: string | undefined;
     readonly fixedManifesterLevel?: number | undefined;
     readonly manifesterLevelSource: 'total_hd' | 'half_hd' | 'class_level' | 'fixed';
     ```

2. **Canonical SPOC (`src/rulesets/dnd35e/magic/psionics_scaling.ts`):**
   Add `resolvePlaResourcePoolId(entry)` and `collectActorPsiLikeAbilities(dndData, sysContent)`:
   - Collects from `dndData.psiLikeAbilities` (race/template PLAs) **plus** every active feat's `effectBundle.plaGrants` (respecting `minHd` and `suppressedBundleIds`), merging duplicate `powerId` entries with `usesPerDay` additive/max semantics and preserving `sharedPoolId` (for `[Host]` feats like `aggressive_mind` where *"1/day—deja vu OR stomp"* share `sharedPoolId: 'host_aggressive_mind'`).
   - Update `resolvePsionicPowerScale` (`psionics_scaling.ts:376`) to look up `plaEntry` via `collectActorPsiLikeAbilities` and compute ML per `manifesterLevelSource` (`total_hd`, `Math.max(1, Math.floor(totalHd / 2))` for `half_hd` per CPsi `[Host]` / `[Psionic, Racial]` rules, `fixedManifesterLevel`, or `class_level`).

3. **Call Sites Routed Through `collectActorPsiLikeAbilities` + `resolvePlaResourcePoolId`:**
   - `src/rulesets/dnd35e/progression/ledger_resource_pools.ts:1134` (creates shared or per-power `pla:<sharedPoolId | powerId>` pools with `Math.max(existingMax, pla.usesPerDay)` so two Host powers sharing 1 pool share the 1 daily charge!).
   - `src/rulesets/dnd35e/magic/psionics_resolver.ts` (PLA pool lookup & consumption via `resolvePlaResourcePoolId(plaEntry)` instead of hardcoding `pla:${power.id}`).
   - `src/rulesets/dnd35e/ui/dnd35e_quickcast_model.ts:567`, `src/rendering/ui/cartridges/dnd35e/DnD35eSheetAttacksCol.tsx:145`, `src/rendering/ui/cartridges/dnd35e/dnd35e_ui_registration.tsx:197,216` (read via `collectActorPsiLikeAbilities` so feat-granted PLAs appear live in Quickcast & Sheet!).
   - `src/rulesets/dnd35e/builder/builder_draft_prereq_context.ts`, `builder_prereq_context.ts`, `builder_levelup_prereq_context.ts` (count feat-granted PLAs in `psiLikeAbilityCount`!).

---

#### Step 1d — Tier 2 `additionalManifestedWeaponForms` & `grantsPsionicPowerSelection`

1. **Exotic Manifested Weapon Forms (`src/rulesets/dnd35e/types/system/effect_system.types.ts` & `src/rulesets/dnd35e/magic/manifested_weapon.ts`):**
   - Extract `DnD35ManifestedWeaponFormSchema` from `DnD35ManifestedWeaponProfileSchema.shape.forms` and add optional `additionalManifestedWeaponForms` on `DnD35EffectBundleSchema`:
     ```ts
     export const DnD35AdditionalManifestedWeaponFormSchema = DnD35ManifestedWeaponFormSchema.extend({
       targetStackingGroupId: z.string().min(1).default('mind_blade')
     });
     // Inside DnD35EffectBundleSchema:
     additionalManifestedWeaponForms: z.array(DnD35AdditionalManifestedWeaponFormSchema).default([])
     ```
   - In `manifested_weapon.ts` (`collectActorManifestedWeaponProfiles`), collect any non-suppressed feat/class `effectBundle.additionalManifestedWeaponForms` matching `profile.stackingGroupId ?? profile.id` and append them to the resolved `profile.forms` copy (deduplicated by `formId`).
   - **Zero feat-ID checks!** Immediately powers `dire_flail_mind_blade`, `dwarven_urgrosh_mind_blade`, and `orc_double_axe_mind_blade` (and any future exotic Mind Blade mod!).

2. **Bonus Psionic Power Selection on Feats (`src/rulesets/dnd35e/types/dnd35e_system.types.ts`, `src/rulesets/dnd35e/progression/ledger_history_accumulator.ts`, `src/rulesets/dnd35e/progression/ledger_companion_and_mods.ts`, `src/rulesets/dnd35e/builder/builder_validation.ts`, `src/rulesets/dnd35e/builder/builder_levelup_validation.ts`):**
   - Mirrors `grantsManeuverSelection` / `grantsSoulmeldSelection` (`dnd35e_system.types.ts:418–429`):
     ```ts
     grantsPsionicPowerSelection: z
       .object({
         maxPowerLevel: z.number().int().min(1).max(9).optional(),
         maxPowerLevelOffsetFromHighestKnown: z.number().int().max(0).optional(),
         allowAnyClassList: z.boolean().default(true),
         bonusPowerPoints: z.number().int().nonnegative().default(0)
       })
       .optional()
     ```
   - In `ledger_companion_and_mods.ts` (alongside `applyFeatGrantedManeuversAndClassSkills`), add `applyFeatGrantedPsionicPowers(rebuiltFeats, knownPsionicPowersByClass, tracks, sysContent)` invoked from `ledger.ts` right after `accumulateLevelHistory`:
     - Parses parameterized feat ID `expanded_knowledge:<powerId>` or `hidden_talent:<powerId>`.
     - Inserts `<powerId>` into the actor's primary manifesting track (or `'hidden_talent'` innate bucket if actor has no manifesting class, which `psionics_scaling.ts` recognizes via `knownPsionicPowersByClass`!).
   - In `builder_validation.ts` & `builder_levelup_validation.ts`: validate that `targetId` (when provided on a feat with `grantsPsionicPowerSelection`) exists in `sysContent.psionicPowers` and satisfies `maxPowerLevel` / `maxPowerLevelOffsetFromHighestKnown`.

---

#### Step 1e — Tier 2 Psionic Item Creation Kinds, Orthogonal Metapsionic / Focus Rider Extensions & Spatial PP Surcharge (`catapsi`)

1. **7 Official XPH Item Creation Kinds (`src/rulesets/dnd35e/types/system/effect_system.types.ts`):**
   Extend `DnD35ItemCreationProfileSchema.kind` enum with:
   - `'power_stone'` (*Imprint Stone*)
   - `'dorje'` (*Craft Dorje*)
   - `'cognizance_crystal'` (*Craft Cognizance Crystal*)
   - `'psicrown'` (*Craft Psicrown*)
   - `'psionic_arms_and_armor'` (*Craft Psionic Arms and Armor*)
   - `'psionic_construct'` (*Craft Psionic Construct*)
   - `'universal_item'` (*Craft Universal Item*)
   - Verified in Phase 1/2 inspection: `item_construction.ts` (`computeItemConstructionCost`, `executeItemConstruction`) has **zero** hardcoded `kind` switches — all 7 new kinds automatically execute gold, XP, cooperative XP, days, and item entity creation cleanly!

2. **Orthogonal `DnD35MetapsionicDescriptorSchema` & `DnD35PsionicFocusRiderSchema` Extensions (`src/rulesets/dnd35e/types/system/psionics_system.types.ts`, `metapsionic_resolver.ts`, `psionics_resolver.ts`):**
   - Extend `DnD35MetapsionicDescriptorSchema` with clean orthogonal fields (all optional with safe defaults):
     - `rangeMultiplier?: number` (`enlarge_power`: `2`)
     - `areaMultiplier?: number` (`widen_power`: `2`)
     - `chainSecondaryTargets?: number` (`chain_power`: up to ML secondary targets at half damage / -4 DC)
     - `delayRoundsMax?: number` (`delay_power`: `5`)
     - `burrowThroughCover?: boolean` (`burrowing_power`: ignores cover / walls)
     - `allowOpportunityManifesting?: boolean` (`opportunity_power`: AoO manifesting)
     - `proneOnDamage?: boolean` (`knockdown_power`: Trip / prone check on hit)
     - `ppFeeReductionForBoundPower?: number` (`metapower`: `-2` PP fee, min 0, on bound power+metapsionic pair)
     - `energyDamageTypeOverride?: string` (`paraelemental_power`: paraelemental hybrid descriptor)
     - `drainPpOnHitDice?: string` (`phrenic_leech`: `1d6` PP leech via Tier 1 `transferResourcePoolCharge`)
     - `linkSecondaryPowerIdSupported?: boolean` (`linked_power`: manifest linked power next round)
   - Extend `DnD35PsionicFocusRiderSchema` with clean orthogonal fields:
     - `resolveAsTouchAttack?: boolean` (`deep_impact`, `fell_shot`, `unavoidable_strike`)
     - `conDamageOnHit?: number` (`wounding_attack`: `1` Con damage on melee hit)
     - `bypassIncorporealMissChance?: boolean` (`ghost_attack`)
     - `alignmentDamageBypass?: 'good' | 'evil' | 'lawful' | 'chaotic' | 'self_alignment'` (`aligned_attack`)
     - `dazzleRoundsOnEnergyPower?: number` (`dazzling_energy`)
     - `ignoreHardnessBonus?: number` (`focused_sunder`: ignores half hardness)
   - Propagate all new fields in `metapsionic_resolver.ts` (`summarizeMetapsionics`, `resolvePsionicFocusRiders`) and consume them cleanly in `psionics_resolver.ts` (range/area scaling, chain secondary targets, prone on damage, phrenic leech via `transferResourcePoolCharge`, dazzling energy) and melee/ranged strike resolution (touch attack, Con damage, incorporeal bypass, alignment bypass).

3. **Spatial Field Inbound PP Surcharge (`src/rulesets/dnd35e/magic/psionic_pp_surcharge.ts`):**
   - Extend `resolveInboundPsionicPpSurcharge(state, targetIds, options?: { casterId?: EntityId; casterPos?: PositionComponent })` (or add a sibling helper `resolveSpatialFieldResourceSurcharge(state, actorId, poolId)` called inside `psionics_resolver.ts`!) that iterates `ComponentType.Field` entities whose `inboundResourceSurcharge?.poolId === 'power_points'` covers `casterPos` (and respects `excludeSource`), adding `surchargeAmount` (e.g. `+2` PP for `catapsi`) to the manifestation's PP cost cleanly!

4. **Overchannel & Wilder Enervation Modifiers (`psionics_resolver.ts`):**
   - Honor `overchannel_max_ml_boost` / `overchannel_damage_negated` (for `overchannel`, `improved_overchannel`, `talented`) and `enervation_damage_reduction` / `postpone_enervation_rounds` (for `enervation_endurance`, `euphoric_reduction`, `postpone_enervation`, `volatile_escalation`, `volatile_leech`) via pure DAG stat modifiers + `ruleOverrides` — zero feat-ID checks!

---

### Step 2 — Workstream A: Upgrading All 154 Tag-Only Psionic Powers (+ 9 Blank Descriptions)

All **154** currently tag-only powers in `public/data/rulesets/dnd35e/psionic_powers/*.json` will be upgraded in **8 clean discipline/archetype batches** using 100% declarative JSON fields already executed by `psionics_resolver.ts` (`effectUnits`, `modifiers`, `damageDice`/`baseDamageDiceCount`, `healDice`/`baseHealDiceCount`, `appliesStatusId`, `planarTransit`, `resource_pool_delta`, `spatial_field`, `summon`, `information_query`, `form_overlay`, `item_overlay`, `dispel`, `energy_drain`, `save_or_die`, `resurrection`, `cleanse_conditions`, `grant_ally_action`, `retaliation_rider`).

Also populate the **9** empty `description` fields directly from `docs/dnd35e/corpus/compendium/psionics/powers/`:
`intellect_bomb`, `matter_manipulation`, `metamorphosis_greater`, `mind_seed`, `mind_switch_true`, `moment_of_insight`, `psionic_revivify`, `psychic_chirurgery`, `psychic_reformation`.

| Batch | Count | Powers Covered | Primary Declarative Payloads Used |
| --- | ---: | --- | --- |
| **A1. Direct Spell Mirrors (Part 1 — Buffs, Wards & Movement)** | **20** | `darkvision_psionic`, `dimension_door_psionic`, `dimensional_anchor_psionic`, `ethereal_jaunt_psionic`, `etherealness_psionic`, `freedom_of_movement_psionic`, `iron_body_psionic`, `keen_edge_psionic`, `levitate_psionic`, `mind_blank_psionic`, `moment_of_prescience_psionic`, `overland_flight_psionic`, `phase_door_psionic`, `protection_from_evil_psionic`, `protection_from_good_psionic`, `protection_from_spells_psionic`, `psionic_revivify`, `see_invisibility_psionic`, `telekinetic_sphere_psionic`, `death_knell_psionic` | Mirror canonical `spells/*.json`: `planar_transit`, `stat_bundle`, `item_overlay`, `resurrection`, `discharge_buff`, `condition`, `interactionWards`, `modifiers`. |
| **A2. Direct Spell Mirrors (Part 2 — Divination, Control, Creation & Banishment)** | **16** | `analyze_dweomer_psionic`, `animate_plants_psionic`, `banishment_psionic`, `discern_lies_psionic`, `dismissal_psionic`, `divination_psionic`, `fabricate_greater_psionic`, `fabricate_psionic`, `identify_psionic`, `insanity`, `knock_psionic`, `major_creation_psionic`, `minor_creation_psionic`, `modify_memory_psionic`, `suggestion_psionic`, `zone_of_truth_psionic` | `information_query`, `summon`, `save_or_die` (`banished`), `condition` (`confused`, `charmed`), `spatial_field`, `stat_bundle` (`craft` bonus). |
| **A3. Movement, Teleportation & Action Economy** | **16** | `astral_caravan`, `astral_traveler`, `baleful_teleport`, `body_equilibrium`, `catfall`, `deceleration`, `dimension_hop`, `dimension_slide`, `fiery_discorporation`, `hustle`, `inconstant_location`, `retrieve`, `telekinetic_force`, `telekinetic_thrust`, `time_hop`, `time_hop_mass` | `planar_transit` (`short_range_teleport`, `plane_shift`, `astral_projection`), `damageDice: "9d6"` (`baleful_teleport`), `grant_ally_action` (`hustle` extra move action, `excludeSelf: false`), `stat_bundle` (`speed_land` / `fall_damage_reduction`), `condition` (temporal stasis/dazed), `damage` (telekinetic thrust). |
| **A4. Combat Buffs, Defenses, Forms & Senses** | **24** | `adapt_body`, `animal_affinity`, `breathless`, `call_armor`, `call_weaponry`, `concealing_amorpha`, `concealing_amorpha_greater`, `extend_range`, `incite_bravery`, `inspire_mount`, `metamorphosis`, `metamorphosis_greater`, `mind_blank_personal`, `mind_over_energy`, `moment_of_insight`, `open_chakra_psionic`, `perfect_archery`, `perfect_riposte`, `planar_embrace`, `precognition`, `precognition_greater`, `psionic_lions_charge`, `psionic_scent`, `psychofeedback` | `modifiers` (`miss_chance` 20/50%, `ability_*` +4, `ac`, `attack`, `saves`, `resist_*`, `ranged_increment_multiplier`), `ruleOverrides` (`pounce`, `no_ranged_aoo`), `retaliation_rider` (`perfect_riposte`), `form_overlay` (`metamorphosis`/`greater`), `item_overlay` (`call_weaponry`/`call_armor`), `discharge_buff` (`moment_of_insight`). |
| **A5. Weapon Overlays, Claws & Poison/Energy Riders** | **18** | `blackstone_hammer`, `claw_of_energy`, `claws_of_the_beast`, `claws_of_the_vampire`, `deaden_blow`, `living_arrow`, `painful_strike`, `power_claws`, `power_weapon`, `prevenom`, `prevenom_weapon`, `psychokinetic_weapon`, `stygian_bane`, `stygian_disruption`, `telekinetic_boomerang`, `truevenom`, `truevenom_weapon`, `weapon_of_energy` | `item_overlay` + `stat_bundle` (natural weapon claw profile / `weaponStrikeRiders` for energy/poison/Con-damage/vampiric-heal/nonlethal/force riders). |
| **A6. Dispel, Null Fields, PP Drain/Transfer & Power Theft** | **17** | `apopsi`, `bestow_power`, `catapsi`, `co_opt_concentration`, `detain_ectoplasm`, `dismiss_ectoplasm`, `dispel_psionics`, `energy_nullification_field`, `eradicate_invisibility`, `feat_leech`, `leech_field`, `mindlink_thieving`, `null_psionics_field`, `power_leech`, `psychic_containment`, `psychic_vampire`, `power_thief` | `dispel` (`revokesPathPrefix: 'psionic:'`), `spatial_field` (`antimagic_field`, `inboundResourceSurcharge: { poolId: 'power_points', surchargeAmount: 2, excludeSource: true }` for `catapsi`), **`resource_pool_delta`** (`bestow_power`, `power_leech`, `psychic_vampire`, `leech_field`, `apopsi`, `psychic_containment`), `condition` (`entangled` / `dismiss`), `stat_bundle`. |
| **A7. Summons, Constructs & Battlefield Fields** | **17** | `affinity_field`, `affinity_field_pain`, `astral_construct`, `breath_barrier`, `chaos_fissure`, `control_air`, `control_light`, `control_object`, `control_sound`, `create_sound`, `elemental_steward`, `fission`, `larval_flayers`, `my_light`, `planar_champion`, `psionic_lock`, `zone_of_alertness` | `summon` (`astral_construct`, `elemental_steward`, `larval_flayers`, `planar_champion`, `fission` using verified existing `races/` monster IDs), `spatial_field` (`illuminationOverride`, `obscurementProfile`, `hazardDamage`, `suppressedTags`, `interactionWards`), `stat_bundle` (`spot`/`listen` +4). |
| **A8. Conditions, Energy Drain, Save-or-Die, Healing & Telepathy/Divination Utility** | **26** | **Combat/Recovery (15):** `body_purification`, `cloud_mind_mass`, `contrarian_urge`, `crystallize`, `decerebrate`, `deja_vu`, `ethereal_abduction`, `false_sensory_input`, `fate_link`, `intellect_bomb`, `mend_wounds`, `mental_turmoil`, `mindwipe`, `personality_parasite`, `psychotic_break`, `sensory_gloom`, `serenity`, `sever_legacy_psionic`, `stygian_ward`; **Utility/Divination/Telepathy (25 — audited so exact union of A1–A8 = all 154!):** `anchored_navigation`, `call_to_mind`, `clairtangent_hand`, `clairvoyant_sense`, `correspond`, `detect_remote_viewing`, `detect_teleportation`, `divert_teleport`, `eidetic_lock`, `escape_detection`, `ethereal_agent`, `far_hand`, `know_direction_and_location`, `matter_agitation`, `matter_manipulation`, `metaconcert`, `metafaculty`, `mind_probe`, `mind_seed`, `mind_switch_true`, `mindlink`, `missive`, `missive_mass`, `object_reading`, `psychic_chirurgery`, `psychic_reformation`, `psychometry`, `sense_link`, `sense_link_forced`, `stygian_discernment`, `suggestion_implanted`, `telempathic_projection` | `energy_drain` (`mindwipe`), `save_or_die` (`decerebrate`, `crystallize`), `healing` (`mend_wounds`), `cleanse_conditions` (`body_purification`, `psychic_chirurgery`, `serenity`), `condition` (`confused`, `blinded`, `dazed`, `shaken`, `fascinated`), `damage` (`intellect_bomb`, `matter_agitation`), `information_query` (`clairvoyant_sense`, `metafaculty`, `object_reading`, `psychometry`, `stygian_discernment`, `detect_teleportation`, `know_direction_and_location`, `mind_probe`), `stat_bundle` (`call_to_mind`, `telempathic_projection`, `escape_detection`, `stygian_ward`, `metaconcert`). |

*(Note: during Wave 2 implementation, we will run a quick script assertion verifying `0` tag-only psionic powers remain across all 430 files, `0` empty descriptions remain, and every referenced `raceId`, `conditionId`, and `statusId` passes `scripts/run-validator.ts`!)*

---

### Step 3 — Workstream B: Authoring All 161 Remaining Psionic Feats

All **161** feats (**155** missing XPH + CPsi corpus rows + **6** non-epic cross-book psionic feats) will be authored in `public/data/rulesets/dnd35e/feats/<id>.json` in 6 clean batches, strictly referencing `docs/dnd35e/corpus/compendium/` for authentic prerequisites, benefits, categories, and descriptions, and registered alphabetically in `src/rulesets/dnd35e/constants/system_content_feat_ids_{a_to_g,h_to_q,r_to_z}.ts`:

| Batch | Count | Feats Included | Declarative Mechanism Used |
| --- | ---: | --- | --- |
| **B1. Item Creation (7) & Metapsionic (11)** | **18** | `craft_cognizance_crystal`, `craft_dorje`, `craft_psicrown`, `craft_psionic_arms_and_armor`, `craft_psionic_construct`, `craft_universal_item`, `imprint_stone`; `burrowing_power`, `chain_power`, `delay_power`, `enlarge_power`, `knockdown_power`, `linked_power`, `metapower`, `opportunity_power`, `paraelemental_power`, `phrenic_leech`, `widen_power` | `itemCreationProfile` (7 new psionic kinds); `metapsionic` orthogonal descriptor fields (Step 1e). |
| **B2. Manifesting, PP, ML & DC (15) + Focus & Combat Strikes (14)** | **29** | `body_fuel`, `dorje_mastery`, `dual_dorje`, `expanded_knowledge`, `greater_power_specialization`, `hidden_talent`, `improved_combat_manifestation`, `improved_overchannel`, `instinctive_consummator`, `metamorphic_transfer`, `overchannel`, `power_specialization`, `practiced_manifester`, `privileged_energy`, `talented`; `aligned_attack`, `dazzling_energy`, `deadly_precision`, `deep_impact`, `dire_stun`, `fell_shot`, `focused_sunder`, `ghost_attack`, `greater_manyshot`, `return_shot`, `sidestep_charge`, `stand_still`, `unavoidable_strike`, `wounding_attack` | `capByActorMetric: 'total_hd'` (`practiced_manifester`), `grantsPsionicPowerSelection` (`expanded_knowledge`, `hidden_talent`), `psionicFocusRider` orthogonal fields, `modifiers`, `ruleOverrides`, `activatedAbilities`, `weaponStrikeRiders`. |
| **B3. Mind Blade (7) & Class-Support (16)** | **23** | `dire_flail_mind_blade`, `dwarven_urgrosh_mind_blade`, `mind_cleave`, `mind_empowerment`, `mind_strike_focused`, `mind_strike_swift`, `orc_double_axe_mind_blade`; `boost_construct`, `elemental_envoy`, `enervation_endurance`, `enhanced_beneficence`, `envoy_cognizance`, `euphoric_reduction`, `gestalt_anchor`, `improved_psicrystal`, `lurk_augment_extra`, `lurk_augment_ranged`, `lurk_master`, `postpone_enervation`, `skin_of_the_construct`, `stygian_archon`, `volatile_escalation`, `volatile_leech` | `additionalManifestedWeaponForms` (Step 1d), `poolActionCostOverrides` (`mind_strike_swift`), `modifiers`, `scalingPoolContribution`, `summoned_creature:*` modifiers, `ruleOverrides`. |
| **B4. General, Defensive, Armor & Skill (20) + Cross-Book Non-Epic (6)** | **26** | `antipsionic_magic`, `autonomous`, `chaotic_mind`, `cloak_dance`, `deep_vision`, `energize_armor`, `focused_perception`, `focused_shield`, `focused_skill_user`, `hostile_mind`, `hostile_mind_improved`, `inquisitor`, `invest_armor`, `mental_juggernaut`, `mental_leap`, `mental_resistance`, `mind_over_body`, `open_minded`, `psymbiot`, `up_the_walls`; **Cross-book (6):** `azure_talent` (MoI), `midnight_augmentation` (MoI), `psycarnum_crystal` (MoI), `instant_clarity` (ToB), `deflective_armor` (RoS), `earth_power` (RoS) | `modifiers` (`selfTagsAll: ["status:psionically_focused"]`, `bonusSkillPoints`, `power_points_max`, `essentiaPoolBonus`, `essentiaReceptacle` with `allocated_points` valueFormula!), `ruleOverrides`, `retaliationRiders`, `activatedAbilities` (`recover_single_maneuver` for `instant_clarity`). |
| **B5. `[Psionic, Racial]` Feats (27)** | **27** | **Dromite:** `dromite_barrier`, `dromite_ray`; **Duergar:** `duergar_expansion`, `duergar_invisibility`; **Elan:** `elan_repletion_enhanced`, `elan_resilience_enhanced`, `elan_resistance_enhanced`, `elan_retainment`; **Githyanki:** `githyanki_charm`, `githyanki_control`, `githyanki_dismissal`, `githyanki_echolocation`; **Githzerai:** `githzerai_burst`, `githzerai_feedback`, `githzerai_knock`, `githzerai_link`; **Half-Giant:** `half_giant_stomp`, `half_giant_thunderer`; **Maenad:** `maenad_fury`, `maenad_scream`, `maenad_shouting`; **Synad:** `synad_multitask_enhanced`; **Thri-Kreen:** `thri_kreen_carapace`, `thri_kreen_claw`, `thri_kreen_poison`; **Xeph:** `xeph_burst_extra`, `xeph_celerity` | `effectBundle.plaGrants` (Step 1c), `modifiers`, `resourcePool` / `conditionalPoolBonuses`, `activatedAbilities`. |
| **B6. `[Host]` (8), Illithid Heritage (9), Ectopic Form (9), CPsi Epic (3), Guild (3) & Talaire House Wild Talent (6)** | **38** | **Host (8):** `aggressive_mind`, `antagonist`, `defensive_shell`, `host_focus`, `pacifist`, `spiritual_force`, `strength_of_two`, `telepathic_affinity`; **Illithid Heritage (9):** `illithid_blast`, `illithid_compulsion`, `illithid_enthusiast`, `illithid_extraction`, `illithid_grapple`, `illithid_heritage`, `illithid_legacy`, `illithid_legacy_greater`, `illithid_skin`; **Ectopic Form (9):** `ectopic_form` + 8 named Ectopic Forms (`agile_loper`, `alabaster_aerial`, `amber_tunneler`, `anathemic_carapace`, `astral_aquan`, `ebony_stinger`, `emerald_gyre`, `iridescent_serpent`); **CPsi Epic (3):** `automatic_quicken_power`, `epic_power_penetration`, `epic_psionic_endowment`; **Guild (3):** `favored_in_guild`, `favored_in_guild_benefit_diamond_knights`, `favored_in_guild_benefit_the_lodge_luminous`; **Talaire House (6):** `wild_talent_adon`, `wild_talent_celare`, `wild_talent_cogitare`, `wild_talent_incendar`, `wild_talent_novar`, `wild_talent_vaymin` | `effectBundle.plaGrants` with `sharedPoolId` (for all 8 Host feats & `illithid_legacy` & `wild_talent_*`), `valueFormula: { kind: 'feat_count', tagsAny: ['illithid_heritage'] }` (existing SPOC in `effect_system.types.ts:171`!), `summoned_creature:*` modifiers (Ectopic Forms), `caster_level_check_vs_sr` (+2 epic PR penetration), `grantedTags` & `modifiers`. |

---

### Step 4 — Authentic Live-Pipeline Tests, Showcase, Ledgers & 8-Stage Verification

1. **Authentic Live-Pipeline Test Suite:** Create `tests/dnd35e/m255_3b_ext_psionics_deep_parity.test.ts` exercising real `applyCharacterCreationToPlayer` / chronological `applyLevelUpToActor` / `executePsionicPower` / `executeItemConstruction` / `materializeManifestedWeapon` / melee strike hooks across:
   - Tier 1 `transferResourcePoolCharge` + Tier 2 `resource_pool_delta` (`bestow_power`, `power_leech`, `psychic_vampire`).
   - `resolveResistancePenetrationModifierBonus` fixing `power_penetration` + `greater_power_penetration` + `epic_power_penetration` on PR checks AND spell SR penetration parity.
   - `resolveHdCappedLevelBonus` on `practiced_manifester` (multiclass Psion 3 / Fighter 4 → ML 7, capped at Total HD 7; single-class Psion 5 → ML 5, not 9).
   - `DnD35EffectBundle.plaGrants` + `sharedPoolId` (`aggressive_mind` Host feat grants 1 shared daily pool across `deja_vu` / `stomp`; manifesting one consumes the shared charge so the other is blocked).
   - `additionalManifestedWeaponForms` (`dire_flail_mind_blade` unlocks `dire_flail` form in `materializeManifestedWeapon` for a live Soulknife).
   - `grantsPsionicPowerSelection` (`expanded_knowledge:energy_ray` & `hidden_talent:astral_construct` hydrated via live level-up / creation).
   - `item_construction.ts` crafting a Dorje (`craft_dorje`) and Power Stone (`imprint_stone`) with exact GP/XP/days deduction.
   - `catapsi` spatial field applying `+2` inbound PP surcharge to an enemy manifester inside the field while exempting the manifester.
   - Metapsionic & Focus Rider execution (`widen_power`, `enlarge_power`, `knockdown_power`, `phrenic_leech`, `deep_impact` touch attack, `wounding_attack` Con damage).
   - Upgraded psionic powers live execution (`baleful_teleport`, `hustle`, `dispel_psionics`, `null_psionics_field`, `mindwipe`, `decerebrate`, `crystallize`, `mend_wounds`, `astral_construct`, `concealing_amorpha`, `psionic_lions_charge`, `claws_of_the_beast`).
   - Corpus parity assertions: `0` tag-only powers out of 430, `0` empty descriptions out of 430, all 161 new feats load and validate cleanly.
2. **Ledgers, Parity Baselines & Formatting:**
   - Run `bun run format`
   - Run `bun scripts/recompute-primitive-fingerprints.ts`
   - Run `bun scripts/audit-content-parity.ts` (update baseline & `tests/scripts/audit_content_parity.test.ts` exact file/unit count expectations if asserted)
   - Run `bun scripts/map-codebase.ts` if any new `.ts` files or exports are added
   - Run full 8-stage `bash verify.sh` (0 errors across `tsc`, `format`, `lint`, `lint:arch`, `lint:deadcode`, `bun test`, `build`, `run-validator.ts`).

---

## 2. Phase 2 Checklist Audits

### 2.1 Re-Evaluation of Console-First Composition & Polymorphic Units

- **Tier 1 Console (`ecs_lifecycle.ts`, `world_components.types.ts`):**
  - `adjustResourcePoolCharge` & `transferResourcePoolCharge` are pure ruleset-agnostic pool operations. Tier 2 `resource_pool_delta` spell/power effect units and `phrenic_leech` metapsionic compose directly on top of them.
  - `FieldComponent.inboundResourceSurcharge` is a generic spatial resource tax keyed by arbitrary `poolId`. Tier 2 `catapsi` composes directly on top of it (and future mana/ki/stamina tax fields get it for free).
- **Tier 2 Cartridge (`spell_cast_units.ts`, `item_construction.ts`, `psionics_scaling.ts`, `manifested_weapon.ts`, `metapsionic_resolver.ts`):**
  - `resource_pool_delta` plugs directly into `DnD35SpellEffectUnit` exhaustive dispatch (`assertNever` enforced by `tsc`).
  - `DnD35ItemCreationProfile` is already 100% data-driven in `item_construction.ts` (zero `kind` switches).
  - `collectActorPsiLikeAbilities` mirrors `collectActorSpellLikeAbilities` cleanly — zero feat-ID or race-ID branching.
  - `additionalManifestedWeaponForms`, `grantsPsionicPowerSelection`, `DnD35MetapsionicDescriptor`, and `DnD35PsionicFocusRider` carry self-contained orthogonal data read by their canonical SPOCs with zero content-ID branches.
- **Explicit Non-Goals:**
  - Do NOT build a parallel psionic-only effect executor (keep reusing `buildSyntheticCapabilitySpell` → `applyResolvedSpellEffectsToTarget`).
  - Do NOT add D&D-specific save/PR math into Tier 1 `ecs_lifecycle.ts` or `FieldComponent`.
  - Do NOT add special-case feat-ID switches anywhere in `src/`.

### 2.2 SPOC & Reuse Table (with Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Atomic Resource Pool Delta / Transfer** | **EXTEND** Tier 1 `src/core/ecs/ecs_lifecycle.ts` (`adjustResourcePoolCharge`, `transferResourcePoolCharge`) | `spell_cast_units.ts` (`resource_pool_delta`), `psionics_resolver.ts` (`phrenic_leech`) | Eliminates ad-hoc manual `ResourcePoolComponent` clamping/cloning in Tier 2. |
| **SR / PR Penetration Modifiers** | **CREATE** Tier 2 `resolveResistancePenetrationModifierBonus` in `spell_modifiers.ts` | `channel_spell.ts` (×2), `spell_cast_resolver.ts` (×3), `psionics_resolver.ts` (×1) | **Old-Brain Eviction** of 5 duplicate inline `caster_level_check_vs_sr` loops + fixes live `Power Penetration` bug! |
| **HD-Capped Level Bonus** | **EXTRACT** Tier 2 `resolveHdCappedLevelBonus` in `spell_modifiers.ts` | `spell_modifiers.ts`, `psionics_resolver.ts` | **Old-Brain Eviction** of inline `capByActorMetric` loop in `spell_modifiers.ts`; shares exact math between *Practiced Spellcaster* & *Practiced Manifester*. |
| **PLA Collection & Shared Daily Pool ID** | **CREATE** Tier 2 `collectActorPsiLikeAbilities` & `resolvePlaResourcePoolId` in `psionics_scaling.ts` | `ledger_resource_pools.ts`, `psionics_resolver.ts`, `psionics_scaling.ts`, `dnd35e_quickcast_model.ts`, `DnD35eSheetAttacksCol.tsx`, `dnd35e_ui_registration.tsx`, `builder_*_prereq_context.ts` | Prevents feat PLAs (`[Host]`, `[Psionic, Racial]`, `illithid_legacy`) from bypassing PLA pool hydration or Quickcast UI. |
| **Manifested Weapon Form Unlocks** | **EXTEND** Tier 2 `collectActorManifestedWeaponProfiles` in `manifested_weapon.ts` | `materializeManifestedWeapon`, sheet weapon projection | Prevents hardcoding `dire_flail_mind_blade` / `dwarven_urgrosh_mind_blade` / `orc_double_axe_mind_blade` IDs. |
| **Feat-Granted Psionic Power Selection** | **CREATE** `applyFeatGrantedPsionicPowers` in `ledger_companion_and_mods.ts` | `ledger.ts`, `builder_validation.ts`, `builder_levelup_validation.ts` | Mirrors `applyFeatGrantedManeuversAndClassSkills`; eliminates synthetic `knownPsionicPowersByClass` hacks. |
| **Spatial Resource Cost Surcharge** | **EXTEND** Tier 1 `FieldComponent` + Tier 2 `psionic_pp_surcharge.ts` (`resolveSpatialFieldResourceSurcharge`) | `psionics_resolver.ts`, `spell_cast_units.ts` | Prevents hardcoding `if (field.fieldType === 'catapsi')` inside `psionics_resolver.ts`. |
| **Psionic Item Creation** | **REUSE** `item_construction.ts` (`computeItemConstructionCost`, `executeItemConstruction`) | 7 XPH Item Creation feats (`imprint_stone`, `craft_dorje`, etc.) | Zero parallel crafting pipeline. |

### 2.3 Declarative Purity, Generic Mechanism & Canonical Schema Audit

| Behavior | Rejected Specific Branch / Imperative Shortcut | Chosen Generic / Polymorphic Unit / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| **PP Drain / Bestow / Leech** | `if (power.id === 'power_leech') ...` | Tier 1 `transferResourcePoolCharge` + Tier 2 `resource_pool_delta` `DnD35SpellEffectUnit` | **YES** |
| **Catapsi +2 PP Zone** | `if (field.fieldType === 'catapsi') ppCost += 2` | Tier 1 `FieldComponent.inboundResourceSurcharge` (`{ poolId, surchargeAmount, excludeSource }`) | **YES** |
| **Practiced Manifester HD Cap** | `if (hasFeat('practiced_manifester')) ml = Math.min(hd, ml + 4)` | `StatModifier` with `capByActorMetric: 'total_hd'` resolved by `resolveHdCappedLevelBonus` | **YES** |
| **Power Penetration PR Bonus** | `if (hasFeat('power_penetration')) pen += 2` | `StatModifier` (`caster_level_check_vs_sr`) resolved by `resolveResistancePenetrationModifierBonus` | **YES** |
| **Host Feats (1/day A or B)** | Custom Host feat table in `.ts` | `DnD35EffectBundle.plaGrants` with `sharedPoolId` + `collectActorPsiLikeAbilities` | **YES** |
| **Exotic Mind Blade Forms** | `if (hasFeat('dire_flail_mind_blade')) forms.push(...)` | `DnD35EffectBundle.additionalManifestedWeaponForms` + `targetStackingGroupId` | **YES** |
| **Expanded Knowledge / Hidden Talent** | `if (baseFeatId === 'expanded_knowledge') ...` | `DnD35FeatDefinition.grantsPsionicPowerSelection` | **YES** |
| **Illithid Heritage Scaling** | `countIllithidFeats(actor)` hardcoded list | Existing `valueFormula: { kind: 'feat_count', tagsAny: ['illithid_heritage'] }` | **YES** |
| **7 XPH Item Creation Feats** | Separate `psionic_item_construction.ts` | Extend `DnD35ItemCreationProfileSchema.kind` in `effect_system.types.ts` | **YES** |

- **Canonical Schema Discipline:** Zero alias fields added; all new Zod schemas validate strictly at load/edit boundaries (zero uncached `.parse()` in turn, DAG, or render loops).

### 2.4 Cascading Effects & Dependency Check

- **Downward Dependencies (`lint:arch`):**
  - `ecs_lifecycle.ts` (`src/core/ecs/`) imports only `src/types/` & `src/core/` — **compliant**.
  - `spell_modifiers.ts` (`src/rulesets/dnd35e/magic/`) is already imported by `spell_cast_resolver.ts`, `channel_spell.ts`, and `psionics_resolver.ts` — **zero new dependency cycles**.
  - `psionics_scaling.ts` imports only `types/`, `effect_bundle.ts`, `math/`, `progression/chassis` — safe to import from `ledger_resource_pools.ts`, `psionics_resolver.ts`, `builder_*`, and `dnd35e_quickcast_model.ts` (**verify no circular import with `effect_bundle.ts` or `ledger_resource_pools.ts`**).
- **Save-Schema Compatibility:** All newly added fields on `FieldComponent` (`inboundResourceSurcharge?`) and `DnD35ActorPsiLikeAbilityEntry` (`sharedPoolId?`, `fixedManifesterLevel?`) are optional plain JSON-serializable values; existing saves deserialize with 100% backward compatibility.
- **Validator & Editor Parity:** All new Zod enum members (`DnD35ItemCreationProfileSchema.kind`, `DnD35SpellEffectUnitSchema` `'resource_pool_delta'`) propagate automatically to `scripts/run-validator.ts` and schema-driven editor inspectors. Every new feat JSON is registered alphabetically in `system_content_feat_ids_{a_to_g,h_to_q,r_to_z}.ts` (0 orphans).
- **Showcase & Parity Reports:** Regenerate `primitives-cartridge.jsonl` fingerprints and `content_parity_baseline.json` / `CONTENT_PARITY_REPORT.md` cleanly.

### 2.5 Authentic Live-Pipeline Test Strategy

- Zero synthetic `DnD35EntityData` shortcut blobs in integration tests: build actors through `applyCharacterCreationToPlayer` and chronological `applyLevelUpToActor`, grant/equip real gear, and execute real `executePsionicPower`, `executeDnD35eSpellCast`, `executeItemConstruction`, `materializeManifestedWeapon`, and combat strike resolution.
- Unit tests may directly exercise pure leaf SPOCs (`adjustResourcePoolCharge`, `transferResourcePoolCharge`, `resolveHdCappedLevelBonus`, `resolveResistancePenetrationModifierBonus`, `collectActorPsiLikeAbilities`) in addition to end-to-end live-pipeline assertions.

### 2.6 Task-Specific Planning Considerations *(Self-Extending)*

1. **Circular-Import Guard on `collectActorPsiLikeAbilities` (`psionics_scaling.ts`):**
   - *Risk:* `psionics_scaling.ts` is imported by `ledger_resource_pools.ts`, `psionics_resolver.ts`, and `builder_*`. If `collectActorPsiLikeAbilities` calls `parseParameterizedFeatId` from `../effect_bundle.ts`, verify `effect_bundle.ts` does NOT import `psionics_scaling.ts`.
   - *Resolution:* `sla_scaling.ts` (same directory, same dependency tier) already imports `parseParameterizedFeatId` from `../effect_bundle.ts` and passes `lint:arch`. Mirror `sla_scaling.ts`'s exact import graph and verify with `bun run lint:arch`.
2. **Preventing Double-Application on Upgraded Powers (`effectUnits` vs Flat Legacy Fields):**
   - *Risk:* In `psionics_resolver.ts`, `targetEffectUnits` runs inside the per-target loop AND legacy flat fields (`damageDice`, `healDice`, `modifiers`, `appliesStatusId`) ALSO run inside the same loop. If an upgraded power sets BOTH `damageDice` and a `damage` `effectUnit` (or BOTH `modifiers` and a `stat_bundle` `effectUnit`), the effect would double-apply!
   - *Resolution:* Follow strict single-payload discipline on every upgraded power: use **either** clean flat fields (`damageDice`/`healDice`/`modifiers`/`appliesStatusId`/`planarTransit`) **or** `effectUnits` for each specific mechanic, never both for the same effect.
3. **Validating `summon` `raceId` & `condition` `conditionId` References Across All 154 Powers:**
   - *Risk:* Referencing a nonexistent `raceId` (e.g., `astral_construct_1` if the file is named differently) or nonexistent `conditionId` fails `scripts/run-validator.ts`.
   - *Resolution:* Before writing Wave 2 summon/condition powers, inspect `public/data/rulesets/dnd35e/races/` and `conditions/` to use only verified canonical IDs (or valid template overlays on existing base races).
4. **Shared Daily Pool Preservation Across `rebuildDnD35eActorFromLedger` Rest/Level-Up:**
   - *Risk:* When two `[Host]` powers share `sharedPoolId: 'host_aggressive_mind'`, `ledger_resource_pools.ts` loops over both PLA entries. If the second entry overwrites `pools[poolId]` with a naive sum instead of `Math.max(existingMax, pla.usesPerDay)`, a 1/day shared pool would accidentally become 2/day!
   - *Resolution:* Mirror `ledger_resource_pools.ts:1177–1183` (the exact SLA shared-pool pattern): compute `effectiveMax = Math.max(pools[poolId]?.max ?? 0, pla.usesPerDay)` and preserve `previousPoolComp?.pools[poolId]?.current` cleanly.
5. **Handling `grantsPsionicPowerSelection` for Non-Manifesters (`hidden_talent`) vs Manifesters (`expanded_knowledge`):**
   - *Risk:* A Fighter taking `hidden_talent:astral_construct` has **0** manifesting class tracks (`psionicProfile`), yet XPH *Hidden Talent* grants `2` PP and the ability to manifest that 1st-level power at `ML 1` (using Cha)! If `psionics_scaling.ts` requires an owned manifesting class track, a Fighter with `hidden_talent` would get `ML 0` and fail to manifest.
   - *Resolution:* Store feat-granted powers for non-manifesters under a clean innate key (e.g. `knownPsionicPowersByClass['innate']` or via `plaGrants` / `manifester_level` minimum 1 when actor knows a power via `grantsPsionicPowerSelection`), and ensure `computeActorManifesterLevel` / `resolvePowerManifestingClassTrack` returns `ML 1` (Cha-based) when an actor has non-empty `knownPsionicPowersByClass` from `grantsPsionicPowerSelection` (while keeping `Wild Talent` / `Soulknife` / `Elan` at `ML 0`!).

---

## 3. Phase 2 Approval Gate

**STOP HERE:** Awaiting explicit User approval of `./docs/implementation_plan.md` before beginning Phase 3 Coding (Wave 1 Engine SPOCs → Wave 2 154 Psionic Powers → Wave 3 161 Feats → Wave 4 Tests, Ledgers & 8-Stage `verify.sh`).
