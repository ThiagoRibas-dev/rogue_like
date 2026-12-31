# Research Notes — Task 255.1b-2: Tome of Battle Discipline Batch 2 — Elemental & Shadow Trio (64 Entries)

> **Phase:** Phase 1 — Research Pass (Problem Space, Corpus Audit & Primitive Gap Discovery)
> **Scope:** Author all **64** remaining official maneuvers & stances across **Desert Wind** (24), **Shadow Hand** (22), and **Setting Sun** (18) from `docs/dnd35e/corpus/compendium/maneuvers/`, plus audit & polish the **8** already-authored maneuvers in those 3 disciplines.
> **Goal:** Zero flavor-only degradation, zero parity findings, 100% generic/reusable primitives, and authentic live-pipeline tests.

---

## Phase 1 Research Checklist

- [x] **Console-First Composition & Anti-Silo Trade-Off Check** (§2)
- [x] **Existing Primitives & Fragmentation Audit (SPOC)** (§3)
- [x] **Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check** (§4)
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`)** (§5)
- [x] **Task-Specific Research Considerations *(Self-Extending)*** (§6 — 5 domain nuances investigated)

---

## 1. Corpus Audit Summary (64 Remaining + 8 Existing Entries)

| Discipline | Compendium Total | Already Authored | Remaining (255.1b-2) | Expressible Today (Pure JSON) | Require Reusable Engine Primitives |
| --- | :-: | :-: | :-: | :-: | :-: |
| **Desert Wind** | 27 | 3 (`burning_blade`, `flame_s_blessing`, `hatchlings_flame`) | **24** | **11** | **13** (`burning_brand`, `death_mark`, `desert_tempest`, `distracting_ember`, `firesnake`, `fire_riposte`, `flashing_sun`, `leaping_flame`, `lingering_inferno`, `ring_of_fire`, `rising_phoenix`, `salamander_charge`, `zephyr_dance`) |
| **Shadow Hand** | 25 | 3 (`assassin_stance`, `child_of_shadow`, `island_of_blades`) | **22** | **9** | **13** (`balance_on_the_sky`, `bloodletting_strike`, `death_in_the_dark`, `enervating_shadow_strike`, `five_shadow_creeping_ice_enervation_strike`, `ghost_blade`, `hand_of_death`, `shadow_blade_technique`, `shadow_garrote`, `shadow_noose`, `stalker_in_the_night`, `step_of_the_dancing_moth`, `strength_draining_strike`) |
| **Setting Sun** | 20 | 2 (`mighty_throw`, `step_of_the_wind`) | **18** | **6** | **12** (`ballista_throw`, `comet_throw`, `counter_charge`, `devastating_throw`, `feigned_opening`, `fools_strike`, `ghostly_defense`, `hydra_slaying_strike`, `mirrored_pursuit`, `shifting_defense`, `soaring_throw`, `tornado_throw`) |
| **Total** | **72** | **8** *(3 minor polishes: `child_of_shadow`, `flame_s_blessing`, `hatchlings_flame`)* | **64** | **26 (41%)** | **38 (59%)** |

### Reusable Primitive Clusters Covering All 38 Gaps (B1–B7)

| Cluster | Generic Primitive / Fix | Batch 2 Maneuvers Unlocked | Future Reuse (Batch 3, M255.2–4, M256) |
| --- | --- | --- | --- |
| **B1: Strike/Boost Core Gaps** | (a) `ability_harm` save-for-half/partial (`spell_cast_effects.ts:1244`); (b) `strikeProfile.targetCondition` + `self:moved_15ft_this_turn`; (c) `strikeProfile.targetFlatFooted`; (d) `executeManeuverRangedTouchStrike` `'untyped'` damage type; (e) `boostProfile.convertsAllWeaponDamageType`; (f) `extraFullBabAttacks` + `suppress_full_attack` `RuleOverride`; (g) unconditional start-of-turn DoT on `apply_status_bundle` (`ongoingDamageDice`/`ongoingDamageType`) | `bloodletting_strike`, `strength_draining_strike`, `death_in_the_dark`, `hand_of_death`, `shadow_garrote`, `shadow_noose`, `ghost_blade`, `burning_brand`, `flashing_sun`, `hydra_slaying_strike`, `lingering_inferno` | Poison/ability-drain spells, *Tiger Claw* extra-attack strikes, burn/bleed DoT strikes, sneak-attack/flat-footed strikes |
| **B2: Effect Units & Dual-d20** | (a) `energy_drain.tempHpPerLevelToCaster`; (b) `random_effect_table` multi-unit (`units[]`) + `stat_bundle` support; (c) `postHitAoe.radiusFtByTargetSize`; (d) `dualD20ChoiceBonus` (roll 2d20; higher = normal, lower/tie = +bonus elemental dice) | `enervating_shadow_strike`, `five_shadow_creeping_ice_enervation_strike`, `death_mark`, `shadow_blade_technique` | Vampiric/enervation spells, Prismatic/Chaos random tables, size-scaled death bursts |
| **B3: Setting Sun Throw Ladder** | Extend `opposed_trip_throw` with `throwDamageDice`, `extraDistanceFtPerMarginStep`, `extraDamageDicePerMarginStep`, `lineCollisionDamageDice`, `secondaryTargetCollision` (Ref half + prone), `ignoreOccupiedSquaresOnThrow`, plus `multiMoveThrow` (`tornado_throw`) | `devastating_throw`, `comet_throw`, `soaring_throw`, `ballista_throw`, `tornado_throw` | *Stone Dragon* / *Tiger Claw* knockback/slam strikes, giant boulder/throw abilities |
| **B4: Counter Windows & Reflect** | (a) `after_melee_hit`, `after_any_attack`, `on_enemy_charge_attack`, `before_incoming_aoo` trigger windows; (b) `selfAcBonus` (single-attack dodge AC) on `immediate_buff_or_effect`; (c) `reflectDamageToAttacker` on `deflect_or_redirect_attack` + `counter_charge` opposed Str/Dex unit + `feigned_opening` AoO-grant unit; (d) `useActorSpeed` + `into_vacated_square` on `evade_step_or_teleport` | `fire_riposte`, `leaping_flame`, `zephyr_dance`, `fools_strike`, `counter_charge`, `feigned_opening`, `mirrored_pursuit`, `stalking_shadow` | *Devoted Spirit* / *Tiger Claw* reactive counters, Duelist/monk parry-riposte features |
| **B5: Stance Movement & Reactive Hooks** | (a) `movement_speed_fixed:land` in `dnd35e_dag_adapter.ts`, `wielding:free_hand` tag in `semantic_tags_context.ts`, `cannot_run` / `ignore_stealth_speed_penalty` ruleKeys; (b) `consumeAooBudget: true` on `on_miss_vs_self_free_step`; (c) `on_miss_chance_redirect` stance hook; (d) `on_stationary_full_attack_aoe` reactive trigger | `balance_on_the_sky`, `step_of_the_dancing_moth`, `dance_of_the_spider`, `shifting_defense`, `ghostly_defense`, `rising_phoenix` | *Stone Dragon* stances, *Air Walk* / hover effects, Duelist mobility |
| **B6: Path-Movement Strikes & Fire Trails** | (a) `pathMoveStrike` (`desert_tempest` move + strike adjacent foes exited; `stalker_in_the_night` move-attack-move preserving stealth); (b) `bendableGroundPath` (`firesnake`); (c) `enclosingTrailBurst` (`ring_of_fire`); (d) `chargeProfile.spawnTrailField` (`salamander_charge` 5-rd fire wall along charge path) | `desert_tempest`, `stalker_in_the_night`, `firesnake`, `ring_of_fire`, `salamander_charge` | Spring Attack, Ride-By Attack, *Wall of Fire* / trail hazards |
| **B7: Ephemeral Flanker Summon** | `ephemeralFlankerOnly: true` on `summon` effect unit (1-turn / end-of-turn duration, provides flanking without taking actions/AoOs) + `fire_elemental_small` summon profile | `distracting_ember` | Illusory/summoned flanking decoys & shadow duplicates |

---

## 2. Console-First Composition & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Composition Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| New counter trigger windows (`after_melee_hit`, `after_any_attack`, `on_enemy_charge_attack`, `before_incoming_aoo`) | Tier 1 `ImmediateReactionTrigger` (`actor_components.types.ts`) | Ruleset-agnostic tactical reaction event labels shared by `TacticalDoctrineComponent.reactionPolicies`, UI policy dropdowns, and `reaction_prompt.ts`. | Keep all D&D 3.5e combat math (opposed Str/Dex, touch damage, AoO provocation) strictly in Tier 2. | **Add 4 labels to Tier 1 `ImmediateReactionTrigger`** |
| Fire-wall charge trail (`salamander_charge`) & ephemeral flanker (`distracting_ember`) | Existing Tier 1 `FieldComponent` + `Entity` summon lifecycle | Reuses existing `FieldComponent` spatial hazards and `summon` ECS spawner with zero new Tier 1 components. | No new Tier 1 component schemas needed. | **Compose on existing Tier 1 `FieldComponent` & ECS** |
| Start-of-turn unconditional burn DoT (`lingering_inferno`) | Existing Tier 1 `StatusEffectsComponent` + Tier 2 `onDnD35eActorTurnStart` | `StatusEffectsComponent` already carries `ActiveStatusEffect` with turn-start ticking in `dnd35e_lifecycle_adapter.ts`; adding generic `ongoingDamageDice`/`ongoingDamageType` on `ActiveStatusEffect` serves burning, bleeding, acid, and poison DoTs across all rulesets/spells. | Keep optional & JSON-serializable (`exactOptionalPropertyTypes: true`). | **Extend `ActiveStatusEffect` / `apply_status_bundle`** |
| Setting Sun throws (`opposed_trip_throw`) & miss-chance redirect (`ghostly_defense`) | Tier 2 `strike_declarative_rider_apply.ts` & `combat_exchange_roll_phase.ts` | D&D 3.5e opposed trip/size/miss-chance rules belong strictly in Tier 2. | Do not leak D&D 3.5e trip math into Tier 1. | **Keep in Tier 2** |

---

## 3. Existing Primitives & Fragmentation Audit (SPOC)

- **`retaliation_resolver.ts`:** Already handles `holocaust_cloak` via `effectUnits: [{ type: 'retaliation_rider', triggerCondition: 'melee_adjacent', ... }]` with zero `.ts` edits!
- **`executeManeuverRangedTouchStrike` (`maneuver_strike_modes.ts`):** Already handles `fan_the_flames`; fixing its default damage type from `'fire'` → `'untyped'` and adding `targetCondition` unlocks `shadow_garrote` & `shadow_noose` cleanly.
- **`planar_transit` (`capability_effect_bridge.ts`):** Already handles `shadow_jaunt`, `shadow_stride`, and `shadow_blink` with zero `.ts` edits!
- **`swap_positions` (`spell_cast_units.ts`):** Already handles `clever_positioning` with zero `.ts` edits!
- **`outgoing_miss_chance` (`dag_resolver.ts`):** Already handles `clinging_shadow_strike` (20%) & `obscuring_shadow_veil` (50%) with zero `.ts` edits!
- **`MARTIAL_COUNTER_UNITS.deflect_or_redirect_attack` (`maneuver_counter_registry.ts`):** Already wired in 255.1b-1; adding `reflectDamageToAttacker` unlocks `fools_strike` and verifying attacker reach improves `scorpion_parry`.
- **Existing 3 Desert Wind / 3 Shadow Hand / 2 Setting Sun JSONs:**
  - `child_of_shadow.json` currently grants unconditional 20% concealment — we can now gate it on `selfTagsAny: ["self:moved_10ft_this_turn"]` (from 255.1b-1 P1!) for exact ToB p. 76 RAW parity.
  - `flame_s_blessing.json`: add `"descriptors": ["fire"]`.
  - `hatchlings_flame.json`: add explicit `"saveDcAbility": "wis"`.

---

## 4. Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check

- **Zero Content-ID Branches:** All 64 new maneuvers & stances are pure Tier 3 JSON files in `public/data/rulesets/dnd35e/maneuvers/*.json` registered in `system_content_maneuver_ids.ts` (`81` → `145` total).
- **Every B1–B7 Extension Passes the "New Content Mod" Litmus Test:** `ability_harm` save-for-half, `targetCondition`, `targetFlatFooted`, `extraFullBabAttacks`, `suppress_full_attack`, `ongoingDamageDice`, `tempHpPerLevelToCaster`, `random_effect_table.units`, `radiusFtByTargetSize`, `opposed_trip_throw` damage/margin/collision/line fields, `reflectDamageToAttacker`, `consumeAooBudget`, and `spawnTrailField` are all 100% generic declarative schema fields.

---

## 5. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| 64 new maneuver JSONs + 3 existing polishes + `system_content_maneuver_ids.ts` | `loader.ts`, `srd_registry.ts`, `dnd35e_validator.ts` | Character builder, hotbar, sheet, `lint:parity`, `content_parity_baseline.json`, `audit_content_parity.test.ts` (`1,902` → `1,966`) | `docs/MILESTONES.md`, `primitives-cartridge.jsonl` |
| 4 new `ImmediateReactionTrigger` values | `actor_components.types.ts`, `maneuver_system.types.ts` | `DnD35eSheetAttacksCol.tsx` (`REACTION_TRIGGER_LABELS`), `maneuver_counter_units.ts`, `dnd35e_combat_adapter.ts` | Zero breaking changes to existing saves/JSONs |
| `ability_harm` save-for-half fix (`spell_cast_effects.ts`) | All spells/maneuvers using `ability_harm` with `saveEffect: 'half' | 'partial'` | Halves rolled ability damage on successful save (fixing latent bug for existing spells too!) | Verify existing spell tests remain 100% green |
| `child_of_shadow.json` gated on `self:moved_10ft_this_turn` | `semantic_tags_context.ts`, `dnd35e_dag_adapter.ts` | Any test asserting `child_of_shadow` concealment must move ≥ 10 ft first (check existing tests in Phase 2!) | Exact ToB p. 76 RAW parity |

---

## 6. Task-Specific Research Considerations *(Self-Extending)*

1. **`searing_blade` (L4 Desert Wind Boost) Action Cost Typo (ToB p. 55):**
   - *Finding:* Compendium `.md` & ToB p. 55 text print `1 standard action` (well-known ToB print typo), whereas the ToB maneuver summary table and Boost rules specify `1 swift action` (matching *Burning Blade* and *Inferno Blade*).
   - *Question for User:* Should we author `searing_blade.json` with **`actionCost: "swift"`** (matching Boost rules & ToB table, recommended) or literal `"standard"`?
2. **Path-Movement Strikes (`desert_tempest`, `firesnake`, `ring_of_fire`, `salamander_charge`, `stalker_in_the_night`):**
   - *Finding:* These 5 maneuvers involve multi-tile paths (bendable line, enclosing fire loop, fire-wall charge trail, move-attack-move). In our grid engine, we can wire clean, deterministic `targetPos`-directed path resolvers for all 5 (`B6`) so **all 64/64** entries execute live with zero stubs.
   - *Question for User:* Confirm we should wire **all 7 clusters (B1–B7)** in this task so all **64/64** entries run at full mechanical fidelity in one unified pass?
3. **`inferno_blast` (L9) & `rising_phoenix` (L8) & `desert_tempest` (L6) & `hydra_slaying_strike` (L7) RAW Corrections:**
   - *Finding:* Verified verbatim from compendium `.md`: `inferno_blast` deals `100` fire damage in a 60-ft burst (NO healing); `rising_phoenix` deals `3d6` fire only on stationary full attacks (not 1d6 passive aura); `desert_tempest` is `(Ex)` with no fire trail; `hydra_slaying_strike` has NO Fort save (pure on-hit `suppress_full_attack`).
4. **`child_of_shadow.json` Regression Check:**
   - *Finding:* Gating `child_of_shadow.json`'s 20% concealment on `self:moved_10ft_this_turn` fixes a RAW gap, so in Phase 2 we will grep all existing tests for `child_of_shadow` to ensure no existing test expects stationary concealment.
5. **Existing `retaliation_rider` Default Cap (`maxUsesPerRound: 1`):**
   - *Finding:* `holocaust_cloak` has no per-round trigger cap in RAW, so authoring `maxUsesPerRound: 99` avoids silently capping retaliation at 1 hit/round.
