# Implementation Plan — Task 255.1b-2: Tome of Battle Discipline Batch 2 — Elemental & Shadow Trio (64 Entries + B1–B7 Primitives)

> **Phase:** Phase 2 — Implementation Plan Pass (Concrete Schemas, SPOC Wiring & 64-Entry Authoring Spec)
> **Confirmed Research:** `docs/research_notes.md` (`searing_blade` authored as `actionCost: "swift"` per ToB Boost rules/table; all 7 reusable primitive clusters **B1–B7** approved).
> **Scope:** Wire reusable engine primitive clusters **B1–B7**, author all **64** remaining official maneuvers & stances across **Desert Wind** (24), **Shadow Hand** (22), and **Setting Sun** (18), polish 3 existing JSONs (`child_of_shadow`, `flame_s_blessing`, `hatchlings_flame`), register all 64 new IDs in `system_content_maneuver_ids.ts` (`81` → `145`), and verify with authentic live-pipeline tests + full 8-stage `.\verify.bat`.

---

## Phase 2 Planning Checklist

- [x] **Re-Evaluate Console-First Composition & Polymorphic Units Against Concrete Design** (§1)
- [x] **SPOC & Reuse Table (SPOC-First Step Ordering + Old-Brain Eviction)** (§2)
- [x] **Declarative Purity, Generic Mechanism & Canonical Schema Audit** (§3)
- [x] **Cascading Effects & Dependency Check (`lint:arch` Safe)** (§4)
- [x] **Authentic Live-Pipeline Test Strategy** (§5)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (§6 — 5 concrete implementation traps resolved)

---

## 1. Concrete Architecture & Primitive Specifications (Clusters B1–B7)

### Cluster B1 — Core Strike/Boost Gaps & Unconditional Turn-Start DoT
1. **`ability_harm` save-for-half/partial (`src/rulesets/dnd35e/magic/spell_cast_effects.ts`)**:
   - In `case 'ability_harm'`, when `saved && (saveEffect === 'half' || saveEffect === 'partial')`, halve `rawLoss`: `Math.max(1, Math.floor(rawLoss / 2))`. Unlocks `bloodletting_strike`, `strength_draining_strike`, and `five_shadow_creeping_ice_enervation_strike`.
2. **`strikeProfile.targetCondition` & `self:moved_15ft_this_turn` (`maneuver_system.types.ts`, `maneuver_strike_unit.ts`, `maneuver_strike_modes.ts`, `semantic_tags_context.ts`)**:
   - Add `targetCondition: DnD35ModifierTagConditionSchema.optional()` on `DnD35ManeuverStrikeProfileSchema`.
   - Validate against target's `selfTags` in Validate step (Rule #22 — before card expend / action budget commit!) in both melee `executeStrikeUnit` and ranged `executeManeuverRangedTouchStrike`. Unlocks `death_in_the_dark`, `hand_of_death`, `shadow_garrote`, `shadow_noose`.
   - Emit `'self:moved_15ft_this_turn'` in `semantic_tags_context.ts` (and include in `dnd35e_dag_adapter.ts` `p1SituationalKey`) when `(actionBudget?.distanceMovedThisRoundFt ?? 0) >= 15` (gates `devastating_throw` via `initiationCondition`).
3. **`strikeProfile.targetFlatFooted`, Ranged Touch `'untyped'` Default & Boost `convertsAllWeaponDamageType` (`maneuver_system.types.ts`, `maneuver_strike_unit.ts`, `maneuver_strike_modes.ts`, `strike_on_hit_damage.ts`)**:
   - Add `targetFlatFooted: z.boolean().default(false)` on `DnD35ManeuverStrikeProfileSchema` → forwarded to `strikeOverlay.targetFlatFootedForStrike`. Unlocks `ghost_blade`.
   - In `executeManeuverRangedTouchStrike`, default `dmgType` to `'untyped'` (instead of `'fire'`) when neither `convertsAllWeaponDamageType` nor `aoeDamageType` is set. Unlocks `shadow_garrote` & `shadow_noose`.
   - Add `convertsAllWeaponDamageType: DnD35DamageTypeSchema.optional()` on `DnD35ManeuverBoostProfileSchema` (projected via `capability_status_source.ts` into `strike_on_hit_damage.ts`). Unlocks `burning_brand`.
4. **`extraFullBabAttacks` & `suppress_full_attack` (`maneuver_system.types.ts`, `protocol_keys.constants.ts`, `dnd35e_melee_helpers.ts`, `maneuver_strike_unit.ts`)**:
   - Add `extraFullBabAttacks: z.number().int().nonnegative().optional()` on `DnD35ManeuverStrikeProfileSchema` (appends `N` copies of the primary highest-BAB strike onto `full_attack` in `prepareMeleeAttackCombatantsAndBudget`). Unlocks `flashing_sun`.
   - Add `SuppressFullAttack: 'suppress_full_attack'` to `DND35E_RULE_KEY`; in `prepareMeleeAttackCombatantsAndBudget`, when attacker has `suppress_full_attack === true`, clamp `full_attack` to a single strike (`[strikes[0]]`). Unlocks `hydra_slaying_strike`.
5. **Unconditional Multi-Round Start-of-Turn DoT (`actor_components.types.ts`, `effect_system.types.ts`, `strike_declarative_rider_apply.ts`, `dnd35e_lifecycle_adapter.ts`)**:
   - Add optional `ongoingDamageDice?: string | undefined` and `ongoingDamageType?: string | undefined` to Tier 1 `ActiveStatusEffect` and `apply_status_bundle` in `DnD35WeaponStrikeRiderSchema`.
   - In `onDnD35eActorTurnStart`, tick active status effects carrying `ongoingDamageDice` by rolling damage and queuing a `DamageInstance` of `ongoingDamageType`. Unlocks `lingering_inferno` (and reusable for all burn/bleed/acid DoTs).

### Cluster B2 — Effect Units, Size-Scaled AoE & Dual-d20 Choice
1. **`energy_drain.tempHpPerLevelToCaster` (`spell_system.types.ts`, `spell_cast_units.ts`)**:
   - Add optional `tempHpPerLevelToCaster: z.number().int().nonnegative().optional()` on `energy_drain`; when `> 0`, grant `levels * tempHpPerLevelToCaster` temp HP to `casterId` via `FighterComponent` / `dndData.tempHp` (`Math.max` stacking per RAW). Unlocks `enervating_shadow_strike`.
2. **`random_effect_table` multi-unit & `stat_bundle` (`spell_system.types.ts`, `spell_cast_units.ts`)**:
   - Allow optional `extraUnits: z.array(z.lazy(() => DnD35SpellEffectUnitSchema)).optional()` (or `units` alongside `unit`) and include `stat_bundle` in `random_effect_table` entry outcomes, executing each unit through `applySingleSpellEffectUnit`. Unlocks `five_shadow_creeping_ice_enervation_strike`.
3. **`postHitAoe.radiusFtByTargetSize` (`maneuver_system.types.ts`, `maneuver_strike_modes.ts`)**:
   - Add optional `radiusFtByTargetSize: z.record(SizeCategorySchema, z.number().int().positive()).optional()` on `postHitAoe`; in `executeManeuverPostHitAoe`, resolve radius from defender's effective size when present. Unlocks `death_mark`.
4. **`dualD20ChoiceBonus` (`maneuver_system.types.ts`, `combat_exchange_roll_phase.ts`, `strike_on_hit_damage.ts`)**:
   - Add optional `dualD20ChoiceBonus: z.object({ bonusDice: z.string(), damageType: DnD35DamageTypeSchema }).optional()` on `DnD35ManeuverStrikeProfileSchema` & `StrikeManeuverOverlay`.
   - In `combat_exchange_roll_phase.ts`, roll 2d20 (`d1`, `d2`): if both hit `targetAC`, use the lower roll and flag `dualD20BonusTriggered = true` (+`1d6` cold); otherwise use `Math.max(d1, d2)` with normal damage. Unlocks `shadow_blade_technique`.

### Cluster B3 — Setting Sun Throw Ladder (`opposed_trip_throw` Extensions + Multi-Move Throw)
1. **Extend `opposed_trip_throw` (`effect_system.types.ts`, `strike_declarative_rider_apply.ts`)**:
   - Add optional fields:
     - `throwDamageDice: z.string().optional()` (e.g. `"2d6"`, `"4d6"`, `"6d6"`, `"8d6"`)
     - `extraDistanceFtPerMarginStep: z.number().int().nonnegative().optional()` (5 ft per 5 pts margin)
     - `extraDamageDicePerMarginStep: z.string().optional()` (`"1d6"` per 5 pts margin for `tornado_throw`)
     - `lineCollisionDamageDice: z.string().optional()` (60-ft line throw hitting all creatures along line for `ballista_throw`)
     - `secondaryTargetCollision: z.object({ damageDice: z.string(), saveType: DnD35SaveTypeSchema.default('ref'), saveDcAbility: z.enum(['str', 'dex']).default('str'), applyProneOnFail: z.boolean().default(true) }).optional()` (`comet_throw`)
     - `ignoreOccupiedSquaresOnThrow: z.boolean().default(false)` (throw over/through occupied squares to nearest open square at distance)
   - Wire all 6 fields inside `strike_declarative_rider_apply.ts` (`tripThrows` loop), computing `margin = Math.max(0, attackerRoll - defenderRoll)` and `marginSteps = Math.floor(margin / 5)`. Unlocks `devastating_throw`, `comet_throw`, `soaring_throw`, `ballista_throw`.
2. **`multiMoveThrow` strike profile (`maneuver_system.types.ts`, `maneuver_strike_unit.ts`)**:
   - Add optional `multiMoveThrow: z.object({ maxSpeedMultiplier: z.number().positive().default(2), stepIntervalFt: z.number().int().positive().default(10), tripBonusPer5FtMoved: z.number().int().default(2) }).optional()` on `DnD35ManeuverStrikeProfileSchema`.
   - Moves actor toward `targetPos` (up to `2×` land speed), executing an `opposed_trip_throw` touch attack against an adjacent hostile every `10 ft` moved with `+2` per `5 ft` moved. Unlocks `tornado_throw`.

### Cluster B4 — Counter Trigger Windows & Redirect/Reflect Completion
1. **4 New Reaction Trigger Windows (`actor_components.types.ts`, `maneuver_system.types.ts`, `DnD35eSheetAttacksCol.tsx`, `dnd35e_combat_adapter.ts`, `maneuver_counter_units.ts`)**:
   - Add `'after_melee_hit'`, `'after_any_attack'`, `'on_enemy_charge_attack'`, `'before_incoming_aoo'` to `ImmediateReactionTrigger`, `DnD35CounterTriggerWindowSchema`, and `REACTION_TRIGGER_LABELS`.
   - Wire triggers at their canonical combat sites:
     - `'after_melee_hit'` in `combat_exchange_pipeline.ts` post-hit (`fire_riposte`).
     - `'after_any_attack'` in `dnd35e_combat_adapter.ts` & `dnd35e_ranged_adapter.ts` post-attack (`leaping_flame`).
     - `'on_enemy_charge_attack'` in `charge_resolver.ts` before charge strike (`counter_charge`).
     - `'before_incoming_aoo'` in `dnd35e_combat_adapter.ts` before AoO strike (`feigned_opening`).
2. **Counter Unit Completions (`maneuver_system.types.ts`, `maneuver_counter_registry.ts`, `maneuver_counter_units.ts`)**:
   - `immediate_buff_or_effect`: add optional `selfAcBonus: z.number().int().optional()` (single-attack dodge AC bonus applied to `extraDefenderAcBonus`, unlocking `zephyr_dance`).
   - `deflect_or_redirect_attack`: add `reflectDamageToAttacker: z.boolean().default(false)` (on opposed-roll win, applies attacker's own weapon damage to `attackerId` — unlocking `fools_strike`) and verify redirected target is within `attackerId`'s melee reach (`scorpion_parry`).
   - `evade_step_or_teleport`: add `useActorSpeed: z.boolean().default(false)` and `evadeMode: 'into_vacated_square'` (stepping into foe's prior tile — unlocking `mirrored_pursuit` & `stalking_shadow`).
   - Add `counter_charge` (`opposed_ability_push` counter kind: opposed Str/Dex with +4 size-based bonus; win negates charge + pushes foe 10 ft; loss grants foe +2 attack) and `feigned_opening` (`aoo_provoke_counter` counter kind: forces enemy to provoke AoO from self on miss or threatening allies on hit).

### Cluster B5 — Stance Movement, Free-Hand & Reactive Hooks
1. **Movement & Free-Hand Tags (`semantic_tags_context.ts`, `dnd35e_dag_adapter.ts`, `protocol_keys.constants.ts`)**:
   - Emit `'wielding:free_hand'` in `semantic_tags_context.ts` when at least one `isHandWieldSlot(s)` has `equippedItem === null && !s.suppressed`.
   - Support `movement_speed_fixed:land` in `dnd35e_dag_adapter.ts` (alongside `fly/swim/climb/burrow`).
   - Add `CannotRun: 'cannot_run'` and `IgnoreStealthSpeedPenalty: 'ignore_stealth_speed_penalty'` to `DND35E_RULE_KEY`. Unlocks `balance_on_the_sky`, `step_of_the_dancing_moth`, `dance_of_the_spider`.
2. **Stance Reactive Hooks (`effect_system.types.ts`, `stance_reactive_units.ts`, `combat_exchange_roll_phase.ts`, `dnd35e_combat_adapter.ts`)**:
   - `on_miss_vs_self_free_step`: add optional `consumeAooBudget: z.boolean().default(false)` (checks & deducts `actionBudget.aooRemaining`, unlocking `shifting_defense`).
   - Add `on_miss_chance_redirect` reactive trigger (`stance_reactive_units.ts` + miss-chance failure branch in `combat_exchange_roll_phase.ts`: redirects missed-by-concealment attack to another adjacent creature when not flat-footed, unlocking `ghostly_defense`).
   - Add `on_stationary_full_attack_aoe` reactive trigger (`dnd35e_combat_adapter.ts` full-attack hook: when `distanceMovedThisRoundFt === 0`, deals `3d6` fire to adjacent enemies, unlocking `rising_phoenix`).

### Cluster B6 — Path-Movement Strikes & Fire Trails
1. **`pathMoveStrike` (`maneuver_system.types.ts`, `maneuver_strike_unit.ts`)**:
   - Add optional `pathMoveStrike: z.object({ maxSpeedMultiplier: z.number().positive().default(1), strikeAdjacentOnExit: z.boolean().default(false), preserveStealth: z.boolean().default(false), singleStrikeDuringMove: z.boolean().default(false) }).optional()`.
   - Walks actor toward `targetPos` (up to `landSpeed * maxSpeedMultiplier`):
     - `strikeAdjacentOnExit: true` (`desert_tempest`): executes 1 melee strike against each distinct hostile exited along the path.
     - `singleStrikeDuringMove: true, preserveStealth: true` (`stalker_in_the_night`): moves to melee range of `targetEntityId`, strikes while preserving `StealthStanceState.isStealthed`, and completes remaining move.
2. **`bendableGroundPath` & `enclosingTrailBurst` (`maneuver_system.types.ts`, `maneuver_strike_unit.ts`)**:
   - `bendableGroundPath: z.boolean().optional()` (`firesnake`): routes a 60-ft ground-hugging path from actor toward `targetPos` (honoring difficult terrain movement cost), dealing `aoeDamageDice` (`6d6` fire, Ref half) once per creature on path.
   - `enclosingTrailBurst: z.boolean().optional()` (`ring_of_fire`): moves up to `2×` speed around/enclosing target area and erupts `12d6` fire (Ref half) to enclosed creatures.
3. **`chargeProfile.spawnTrailField` (`effect_system.types.ts`, `charge_resolver.ts`)**:
   - Add optional `spawnTrailField: z.object({ fieldId: z.string(), durationRounds: z.number().int().positive().default(5), inSquareDamageDice: z.string().default('6d6'), adjacentDamageDice: z.string().default('3d6'), damageType: DnD35DamageTypeSchema.default('fire') }).optional()`.
   - Spawns timed `FieldComponent` fire-wall tiles along every traversed charge tile (dismissible / replaced on re-initiation). Unlocks `salamander_charge`.

### Cluster B7 — Ephemeral Flanker Summon (`distracting_ember`)
1. **`summon.ephemeralFlankerOnly` (`spell_system.types.ts`, `spell_cast_units.ts`)**:
   - Add optional `ephemeralFlankerOnly: z.boolean().default(false)` on `summon` effect unit: spawns an allied Small fire elemental token (`duration: 1` round / cleared at end of caster's turn, threatens adjacent squares for flanking, `canAttack: false`, `aooRemaining: 0`). Unlocks `distracting_ember` without needing a full monster race sheet.

---

## 2. SPOC & Reuse Table (SPOC-First Ordering)

| Operation / Concern | Canonical SPOC Unit | Call Sites Routed Through It | Duplication Prevented |
| --- | --- | --- | --- |
| Save-for-half ability damage | **Fix** `case 'ability_harm'` (`spell_cast_effects.ts`) | All spells & maneuvers (`bloodletting_strike`, `strength_draining_strike`, `five_shadow...`) | Zero maneuver-only ability-harm math |
| Start-of-turn DoT ticking | **Extend** `ActiveStatusEffect` + `onDnD35eActorTurnStart` (`dnd35e_lifecycle_adapter.ts`) | `lingering_inferno` + any future burn/bleed/acid effect | Zero separate DoT ticker |
| Setting Sun throw ladder | **Extend** `opposed_trip_throw` (`strike_declarative_rider_apply.ts`) | `mighty_throw`, `devastating_throw`, `comet_throw`, `soaring_throw`, `ballista_throw`, `tornado_throw` | One unified throw/margin/collision/line SPOC for all 6 throws |
| Counter windows & redirect/reflect | **Extend** `MARTIAL_COUNTER_UNITS` (`maneuver_counter_registry.ts`) | `fire_riposte`, `leaping_flame`, `zephyr_dance`, `fools_strike`, `counter_charge`, `feigned_opening`, `mirrored_pursuit`, `stalking_shadow` | Zero scattered counter switches |
| Target preconditions (`flat_footed`, living, `moved_15ft`) | **Extend** `maneuver_strike_unit.ts` / `maneuver_strike_modes.ts` (`targetCondition`) | `death_in_the_dark`, `hand_of_death`, `shadow_garrote`, `shadow_noose`, `devastating_throw` | Rule #22 Validate before commit across all targeted strikes |
| Ranged touch & AoE strikes | **Extend** `maneuver_strike_modes.ts` / `maneuver_strike_unit.ts` | `fan_the_flames`, `shadow_garrote`, `shadow_noose`, `death_mark`, `firesnake`, `ring_of_fire` | Zero parallel AoE or ranged-touch executors |

---

## 3. Declarative Purity, Generic Mechanism & Canonical Schema Audit

- Zero content-ID branches across all 64 new JSONs and all B1–B7 engine extensions.
- Every new field on `DnD35ManeuverStrikeProfileSchema`, `DnD35ManeuverBoostProfileSchema`, `DnD35ManeuverCounterProfileSchema`, `DnD35WeaponStrikeRiderSchema`, `DnD35ChargeProfileSchema`, `DnD35ReactiveCombatTriggerSchema`, and `DnD35SpellEffectUnitSchema` is optional with safe backward-compatible defaults and passes the **"New Content Mod" Litmus Test**.
- `searing_blade.json` authored with `actionCost: "swift"` per confirmed user ruling.
- 3 existing JSONs polished cleanly: `child_of_shadow.json` (gated on `self:moved_10ft_this_turn`), `flame_s_blessing.json` (`descriptors: ["fire"]`), `hatchlings_flame.json` (`saveDcAbility: "wis"`).

---

## 4. Cascading Effects & Dependency Check

- **Tier 1 Console (`actor_components.types.ts`):** Only 4 ruleset-agnostic reaction trigger labels (`after_melee_hit`, `after_any_attack`, `on_enemy_charge_attack`, `before_incoming_aoo`) + 2 optional JSON-serializable fields (`ongoingDamageDice`, `ongoingDamageType`) on `ActiveStatusEffect`. Zero Tier 2 imports (`lint:arch` 100% clean).
- **Content Parity (`scripts/audit-content-parity/ruleset_checks.ts`):** Ensure all new `strikeProfile`/`boostProfile`/`counterProfile`/`stanceProfile` fields are recognized as wired mechanics so `[5d/8] lint:parity` reports **0 blocking findings** across all **1,966** files (`1,902 + 64`).
- **Existing Test Check:** Verify `tests/dnd35e/m221c_batch6_feats_senses_stances.test.ts` with `child_of_shadow.json` gated on `self:moved_10ft_this_turn` (update test if it checks stationary concealment).

---

## 5. Authentic Live-Pipeline Test Strategy

Create `tests/dnd35e/m255_1b_2_elemental_shadow_trio.test.ts` with 7 focused live-pipeline test clusters using real `createLiveDnD35eActor` + `executeDnD35eManeuverInitiation` + `resolveDnD35eMeleeAttack` + `onDnD35eActorTurnStart`:
1. **Catalog & Schema Integrity (all 72 Desert Wind, Shadow Hand & Setting Sun entries):** Verifies all 27 Desert Wind, 25 Shadow Hand, and 20 Setting Sun entries load cleanly from disk, pass `DnD35ManeuverDefinitionSchema`, and verify `searing_blade` is `swift` and `child_of_shadow` requires `self:moved_10ft_this_turn`.
2. **B1 Live Tests:** `bloodletting_strike` / `strength_draining_strike` save-for-half ability damage; `death_in_the_dark` / `hand_of_death` / `shadow_garrote` / `shadow_noose` `targetCondition` Rule #22 rejection & untyped ranged touch; `ghost_blade` flat-footed strike; `burning_brand` fire conversion + reach; `flashing_sun` extra full-BAB attack; `hydra_slaying_strike` `suppress_full_attack`; `lingering_inferno` start-of-turn burn DoT ticking.
3. **B2 Live Tests:** `enervating_shadow_strike` negative levels + 5 temp HP/level to caster; `five_shadow_creeping_ice_enervation_strike` multi-unit random effect table; `death_mark` size-scaled `postHitAoe` radius; `shadow_blade_technique` dual-d20 cold bonus.
4. **B3 Setting Sun Throw Ladder Live Tests:** `devastating_throw` (`self:moved_15ft_this_turn` gate + 2d6 + margin), `comet_throw` (4d6 + secondary target collision), `soaring_throw` (20 ft + 8d6), `ballista_throw` (60-ft line 6d6), `tornado_throw` (multi-move throw).
5. **B4 Counter Live Tests:** `fire_riposte` (`after_melee_hit` 4d6 touch), `leaping_flame` (`after_any_attack` teleport adjacent), `zephyr_dance` (`+4` single-attack dodge AC), `fools_strike` (reflect damage to attacker), `counter_charge` (opposed Str/Dex push), `feigned_opening` (incoming AoO counter), `mirrored_pursuit` & `stalking_shadow`.
6. **B5 Stance Live Tests:** `holocaust_cloak` (unlimited adjacent fire retaliation), `fiery_assault`, `balance_on_the_sky` (`wielding:free_hand`), `step_of_the_dancing_moth` (`movement_speed_fixed:land` 20 ft), `shifting_defense` (AoO-budget-consuming 5-ft step), `ghostly_defense` (miss-chance redirect), `rising_phoenix` (stationary full-attack 3d6 fire).
7. **B6 & B7 Live Tests:** `desert_tempest`, `stalker_in_the_night` (stealth preserved), `firesnake`, `ring_of_fire`, `salamander_charge` (5-rd fire-wall trail), `distracting_ember` (ephemeral flanker summon), plus `shadow_jaunt`/`shadow_stride`/`shadow_blink`, `cloak_of_deception`, `one_with_shadow`, `clever_positioning`, `giant_killing_style`, `inferno_blast`.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **`executeAoEStrike` Self-Exclusion on `blistering_flourish` & `inferno_blast`:**
   - *Trap:* Both maneuvers are `range: "personal"`, `aoeShape: "burst"`, centered on the initiator, and explicitly state the initiator is unharmed.
   - *Resolution:* Verify `executeAoEStrike` in `maneuver_strike_unit.ts` always excludes `actorId` from burst targets!
2. **`ability_harm` Save-for-Half Regression Safety:**
   - *Trap:* Fixing `spell_cast_effects.ts:1244` affects existing spells with `ability_harm` + `saveEffect: 'half' | 'partial'`.
   - *Resolution:* Halving on a successful save is strictly RAW in D&D 3.5e; run the full spell test suite to confirm 0 regressions.
3. **`child_of_shadow.json` Live Test Compatibility:**
   - *Trap:* `m221c_batch6_feats_senses_stances.test.ts` tests `child_of_shadow` directly.
   - *Resolution:* Inspect lines 610-660 of that test when updating `child_of_shadow.json` and ensure the test moves ≥10 ft (or verifies both stationary = 0% and moved ≥10 ft = 20% concealment!).
4. **Preventing File Size Bloat & Circular Imports (`lint:arch`):**
   - *Trap:* Adding B6 path-movement strikes to `maneuver_strike_unit.ts` could push it over maintainability limits or introduce cycles with `movement_displacement.ts` / `field.system.ts`.
   - *Resolution:* Extract path-movement strike helpers cleanly into `maneuver_strike_modes.ts` (or a small dedicated leaf helper registered in `ssot_dnd35e.json` if needed) and verify `depcruise` with 0 violations.
5. **`settlement_demographics_cohorts.test.ts` 15s Timeout Margin:**
   - *Trap:* Adding 64 more JSONs increases full-campaign validation time slightly under parallel test load.
   - *Resolution:* Verify `.\verify.bat` completes cleanly with all 8/8 stages passing!

---

## 7. Complete 64-Entry Authoring Manifest

- **Desert Wind (24):** `blistering_flourish`, `burning_brand`, `death_mark`, `desert_tempest`, `distracting_ember`, `dragons_flame`, `fan_the_flames`, `fiery_assault`, `fire_riposte`, `firesnake`, `flashing_sun`, `holocaust_cloak`, `inferno_blade`, `inferno_blast`, `leaping_flame`, `lingering_inferno`, `ring_of_fire`, `rising_phoenix`, `salamander_charge`, `searing_blade` (`swift`), `searing_charge`, `wind_stride`, `wyrms_flame`, `zephyr_dance`.
- **Shadow Hand (22):** `balance_on_the_sky`, `bloodletting_strike`, `clinging_shadow_strike`, `cloak_of_deception`, `dance_of_the_spider`, `death_in_the_dark`, `drain_vitality`, `enervating_shadow_strike`, `five_shadow_creeping_ice_enervation_strike`, `ghost_blade`, `hand_of_death`, `obscuring_shadow_veil`, `one_with_shadow`, `shadow_blade_technique`, `shadow_blink`, `shadow_garrote`, `shadow_jaunt`, `shadow_noose`, `shadow_stride`, `stalker_in_the_night`, `step_of_the_dancing_moth`, `strength_draining_strike`.
- **Setting Sun (18):** `baffling_defense`, `ballista_throw`, `clever_positioning`, `comet_throw`, `counter_charge`, `devastating_throw`, `feigned_opening`, `fools_strike`, `ghostly_defense`, `giant_killing_style`, `hydra_slaying_strike`, `mirrored_pursuit`, `scorpion_parry`, `shifting_defense`, `soaring_throw`, `stalking_shadow`, `strike_of_the_broken_shield`, `tornado_throw`.
- **Existing JSON Polishes (3):** `child_of_shadow.json`, `flame_s_blessing.json`, `hatchlings_flame.json`.

---

## 8. Step-by-Step Execution Order

1. **Step 1 — Schemas & Protocol Keys Foundation (B1–B7 Schemas):** Update `actor_components.types.ts`, `protocol_keys.constants.ts`, `effect_system.types.ts`, `maneuver_system.types.ts`, `spell_system.types.ts`.
2. **Step 2 — Parallel Engine Wiring (4 disjoint tracks via subagents):**
   - *Track A (B1 + B5 tags/DAG/DoT):* `semantic_tags_context.ts`, `dnd35e_dag_adapter.ts`, `dnd35e_lifecycle_adapter.ts`, `dnd35e_melee_helpers.ts`, `capability_status_source.ts`, `strike_on_hit_damage.ts`, `combat_exchange_roll_phase.ts`.
   - *Track B (B2 + B7 spell/effect units):* `spell_cast_effects.ts`, `spell_cast_units.ts`.
   - *Track C (B3 + B6 strikes/throws/charge trails):* `strike_declarative_rider_apply.ts`, `maneuver_strike_modes.ts`, `maneuver_strike_unit.ts`, `charge_resolver.ts`.
   - *Track D (B4 + B5 counters/stances/combat hooks):* `maneuver_counter_registry.ts`, `maneuver_counter_units.ts`, `dnd35e_combat_adapter.ts`, `combat_exchange_pipeline.ts`, `stance_reactive_units.ts`, `DnD35eSheetAttacksCol.tsx`.
3. **Step 3 — Parallel 64-JSON Authoring + 3 Polishes (3 disjoint discipline subagents):**
   - *Desert Wind* (24 + 2 polishes), *Shadow Hand* (22 + 1 polish), *Setting Sun* (18) + update `system_content_maneuver_ids.ts` (`81` → `145`).
4. **Step 4 — Live-Pipeline Test Suite (`m255_1b_2_elemental_shadow_trio.test.ts`):** Author and run all 7 clusters + check `m221c_batch6_feats_senses_stances.test.ts`.
5. **Step 5 — Parity, SSOT Sync, Milestones & 8-Stage `.\verify.bat`:** Update `ruleset_checks.ts` if needed, regenerate `CONTENT_PARITY_REPORT.md` / `content_parity_baseline.json` (`1,966` files, 0 blocking), update `audit_content_parity.test.ts`, check off Task 255.1b-2 in `docs/MILESTONES.md`, sync SSOT & primitive fingerprints, and pass all 8/8 stages of `.\verify.bat`.
