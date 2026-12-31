# Research Notes — Task 255.1b-1: Tome of Battle Discipline Batch 1 — Core Martial Trio (53 Entries)

> **Phase:** Phase 1 — Research Pass (Problem Space, Corpus Audit & Primitive Gap Discovery)
> **Scope:** Author all **53** remaining official maneuvers & stances across **Iron Heart** (19), **Diamond Mind** (19), and **White Raven** (15) from `docs/dnd35e/corpus/compendium/maneuvers/`, plus verify the **10** already-authored maneuvers in those 3 disciplines.
> **Goal:** Zero flavor-only degradation, zero parity findings, 100% generic/reusable primitives, and authentic live-pipeline tests.

---

## Phase 1 Research Checklist

- [x] **Console-First Composition & Anti-Silo Trade-Off Check** (§2)
- [x] **Existing Primitives & Fragmentation Audit (SPOC)** (§3)
- [x] **Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check** (§4)
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`)** (§5)
- [x] **Task-Specific Research Considerations *(Self-Extending)*** (§6 — 5 domain nuances investigated)

---

## 1. Corpus Audit Summary (53 Remaining + 10 Existing Entries)

| Discipline | Compendium Total | Already Authored | Remaining (255.1b-1) | Expressible Today (Pure JSON) | Require Reusable Engine Primitives |
| --- | :-: | :-: | :-: | :-: | :-: |
| **Diamond Mind** | 22 | 3 (`moment_of_perfect_mind`, `sapphire_nightmare_blade`, `stance_of_clarity`) | **19** | **17** | **2** (`rapid_counter`, `moment_of_alacrity`) + 1 minor charge AC fix (`bounding_assault`) |
| **White Raven** | 20 | 5 (`bolstering_voice`, `douse_the_flames`, `leading_the_attack`, `leading_the_charge`, `white_raven_strike`) | **15** | **10** | **5** (`lions_roar`, `covering_strike`, `clarion_call`, `swarm_tactics`, `war_masters_charge`) |
| **Iron Heart** | 21 | 2 (`punishing_stance`, `wall_of_blades`) | **19** | **7** | **12** (`steely_strike`, `disarming_strike`, `absolute_steel`, `exorcism_of_steel`, `dancing_blade_form`, `iron_heart_endurance`, `manticore_parry`, `scything_blade`, `adamantine_hurricane`, `lightning_throw`, `supreme_blade_parry`, plus adjacency nuance on `mithral_tornado`) |
| **Total** | **63** | **10** *(all 10 verified RAW-faithful)* | **53** | **34 (64%)** | **19 (36%)** |

### Reusable Primitive Clusters Covering All 19 Gaps

| Cluster | Generic Primitive / Fix | Batch 1 Maneuvers Unlocked | Future Reuse (Batches 2–3, M256+) |
| --- | --- | --- | --- |
| **P1: Turn & Combat Semantic Tags** | `self:below_half_hp`, `self:moved_10ft_this_turn` (persisted until next turn start), `self:dropped_foe_this_turn` (turn-scoped latch), `self:on_turn` + `melee_reach_ft` stat modifier in `footprint_resolver.ts` | `iron_heart_endurance`, `absolute_steel`, `lions_roar`, `clarion_call`, `dancing_blade_form` | Scout Skirmish, *Child of Shadow*, *Desert Wind* movement stances, Cleave/kill triggers, reach-expanding feats/stances |
| **P2: Aura, DR & Rider Parity** | (a) `excludeSourceActorFromTargetGrants` on `DnD35PassiveAuraSchema`; (b) collect `stanceProfile.effectBundle.damageReduction` in `dnd35e_dag_adapter.ts` + optional `condition` on `DnD35DamageReductionSchema`; (c) immediate AoO suppression when `doused_no_aoo` is active + optional `oncePerEncounterPerTarget`; (d) `triggerOnMiss` + `excludeTargetEntityId` on `apply_status_bundle` | `swarm_tactics`, `supreme_blade_parry`, `covering_strike`, `steely_strike` | *Stone Dragon* DR stances (`roots_of_the_mountain`, `immortal_fortitude`), *Devoted Spirit* tank marks, per-encounter debuff immunities |
| **P3: Boost Duration & Charge AC** | Add `'encounter'` to `DnD35ManeuverBoostProfileSchema.duration`; honor `profileOverride.acPenalty === 0` in `charge_resolver.ts` | `moment_of_alacrity`, `bounding_assault` | Encounter-length boosts/abilities, AC-penalty-free charge feats/stances |
| **P4: Strike Modes & Riders** | (a) `attackRoutineMode: 'two_highest_bab'` + `adjacentOnly?: boolean` on `multiTargetMode: 'all_in_reach'`; (b) `opposed_disarm` on `DnD35WeaponStrikeRiderSchema` (reusing `resolveDisarmAttempt` SPOC); (c) `on_first_melee_hit_free_attack_other_target` reactive trigger; (d) line melee-attack-roll-as-Ref-DC strike (`lightning_throw`) + weapon-targeting Will-half damage-penalty strike (`exorcism_of_steel`) | `adamantine_hurricane`, `mithral_tornado` (strict adjacency), `disarming_strike`, `scything_blade`, `lightning_throw`, `exorcism_of_steel` | *Tiger Claw* multi-strike routines, free-disarm-on-hit feats/weapons, *Bloodstorm Blade* thrown-melee returns, sunder/disarm strikes |
| **P5: Counter Windows & Redirect** | (a) `'on_enemy_provokes_aoo'` counter trigger window wired into AoO provocation; (b) complete `MARTIAL_COUNTER_UNITS.deflect_or_redirect_attack` with real opposed melee attack roll, armed-melee check, and redirect onto adjacent creature | `rapid_counter`, `manticore_parry` | *Setting Sun* *Scorpion Parry* & *Fool's Strike* (Batch 2), AoO-triggered counters |
| **P6: Coordinated Ally Actions** | (a) Immediate ally melee-attack-or-move effect unit (`ally_immediate_attack_or_move`); (b) coordinated multi-ally charge (`coordinatedAlliesCharge` on `DnD35ChargeProfileSchema`: allies within 30 ft charge same target without blocking each other, `+2/charger` attack, `+25` ally dmg, dual-hit stun) | `clarion_call`, `war_masters_charge` | Commander/Marshal/Bardic war-cry abilities, squad charge maneuvers |

---

## 2. Console-First Composition & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Composition Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| Turn-scoped combat latches (`moved_10ft_this_turn`, `dropped_foe_this_turn`) | Tier 1 `TacticalDoctrineComponent` vs Tier 2 `DnD35ActionBudget` | `DnD35ActionBudget` already tracks `distanceMovedThisRoundFt`, `hasActedThisRound`, and `movementAoOReactorsThisRound` per D&D 3.5e round; projecting semantic tags from it in `semantic_tags_context.ts` gives zero new Tier 1 component bloat. | Adding D&D 3.5e 10-ft/round movement thresholds to Tier 1 `PositionComponent` would leak grid-scale rules into Console. | **Keep in Tier 2 (`DnD35ActionBudget` + `semantic_tags_context.ts`)** |
| Per-encounter target immunity (`covering_strike` 1/encounter/foe) | Tier 1 `StatusEffectsComponent` or `TacticalDoctrineComponent` vs Tier 2 encounter tracking | Already have `TacticalDoctrineComponent.triggeredUsesThisRound`; an encounter-scoped `encounterImmunityKeys?: ReadonlyArray<string>` on `StatusEffectsComponent` (cleared on encounter end / rest) would also cover Frightful Presence 24h immunity, *Covering Strike*, *Beguiler*/*Hexblade* 1/encounter immunities. | Frightful Presence already uses a timed `StatusEffectsComponent` status effect (`frightful_presence_immune:<sourceId>`, 24h). A short-duration or encounter-scoped immunity status on `StatusEffectsComponent` reuses the exact existing Tier 1 primitive with **zero schema changes**! | **Compose on existing Tier 1 `StatusEffectsComponent`** |
| Coordinated ally charge & AoO-provoked counters | Tier 1 spatial queries (`queryEntities`, `isTargetWithinMeleeReach`) + Tier 2 `charge_resolver.ts` / `maneuver_counter_units.ts` | Spatial adjacency and reach already live in Tier 1/Tier 2 SPOCs; charge geometry, AoO provocation, and opposed attack rolls are D&D 3.5e combat laws. | Do not lift D&D 3.5e charge/AoO rules into Tier 1 Console. | **Keep in Tier 2 composing on Tier 1 ECS/spatial** |
| `melee_reach_ft` stat modifier (`dancing_blade_form`) | Tier 2 `footprint_resolver.ts` (`resolveActorMeleeReachBand`) | Extends existing D&D 3.5e reach resolver via standard `StatModifier` + `self:on_turn` tag condition (Rule #17). | Reach bands (5 ft / 10 ft / 15 ft) are D&D 3.5e rules. | **Extend Tier 2 `footprint_resolver.ts` + `DND35E_STAT_TARGET`** |

---

## 3. Existing Primitives & Fragmentation Audit (SPOC)

- **Maneuver Execution SPOC:** `executeDnD35eManeuverInitiation` (`maneuver_resolver.ts`) → `MANEUVER_TYPE_UNITS` (`maneuver_type_units.ts`) → `executeStrikeUnit` (`maneuver_strike_unit.ts`) / `executeUnifiedCapabilityEffects` (`capability_effect_bridge.ts`). All 53 entries flow through this single pipeline.
- **Disarm SPOC:** `resolveDisarmAttempt` already exists in `src/rulesets/dnd35e/combat/maneuvers_combat.ts` (or `combat_maneuvers.ts` — verify exact path in Phase 2); `opposed_disarm` on `DnD35WeaponStrikeRiderSchema` will delegate directly to it instead of duplicating opposed-roll math.
- **AoO Suppression SPOC:** `onHitTargetStatus: { kind: 'suppress_aoo' }` (`strike_on_hit_effects.ts`) zeroes `actionBudget.aooRemaining` immediately AND applies `doused_no_aoo`; `dnd35e_lifecycle_adapter.ts:573` also checks `doused_no_aoo` at turn start. Having `canMakeAttackOfOpportunity` (or `apply_status_bundle` when applying `doused_no_aoo`) enforce immediate suppression eliminates the divergence between `onHitTargetStatus` and `apply_status_bundle`.
- **Stance DR & Modifiers SPOC:** `dnd35e_dag_adapter.ts` already collects `stanceProfile.modifiers`, `stanceProfile.effectBundle.modifiers`, and `stanceProfile.effectBundle.ruleOverrides`, but omitted `stanceProfile.effectBundle.damageReduction` — adding it closes the last stance-bundle collection gap.
- **Counter Deflect/Redirect SPOC:** `MARTIAL_COUNTER_UNITS.deflect_or_redirect_attack` (`maneuver_counter_registry.ts:382`) already exists as a stub; completing it in place keeps all counter kinds in one exhaustive registry.

---

## 4. Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check

- **Zero Content-ID Branches:** All 53 maneuvers will be authored as pure Tier 3 JSON files in `public/data/rulesets/dnd35e/maneuvers/*.json` registered in `src/rulesets/dnd35e/system_content_maneuver_ids.ts`.
- **Every New Primitive Passes the "New Content Mod" Litmus Test:**
  - `self:below_half_hp`, `self:moved_10ft_this_turn`, `self:dropped_foe_this_turn`, `self:on_turn` are generic semantic tags usable in any feat, spell, stance, or maneuver `condition` / `initiationCondition`.
  - `melee_reach_ft` (`DND35E_STAT_TARGET.MeleeReachFt`) is a stackable `StatModifier` (Rule #17) usable by any reach-granting stance, spell, or feat.
  - `opposed_disarm`, `attackRoutineMode: 'two_highest_bab'`, `adjacentOnly`, `on_enemy_provokes_aoo`, `deflect_or_redirect_attack`, `duration: 'encounter'`, `excludeSourceActorFromTargetGrants`, and `coordinatedAlliesCharge` are all declarative schema fields with zero maneuver-ID checks.
  - `stance_of_alacrity` and `press_the_advantage` directly consume our brand-new Contract C `StatModifier`s (`free_counters_per_round` and `extra_five_foot_steps_per_round`)!

---

## 5. Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| 53 new maneuver JSONs + `system_content_maneuver_ids.ts` | `loader.ts`, `srd_registry.ts`, `dnd35e_validator.ts` | Character builder maneuver pickers, hotbar, sheet, `lint:parity`, `content_parity_baseline.json` | `docs/dnd35e/corpus/catalogue/game/maneuvers.md`, `GAME_CONTENT.md` |
| New semantic tags (`self:below_half_hp`, `self:moved_10ft_this_turn`, `self:dropped_foe_this_turn`, `self:on_turn`) | `semantic_tags_context.ts`, `combat_exchange_pipeline.ts`, `action_budget_hydration.ts` | `dnd35e_dag_adapter.ts`, `maneuver_initiation_helpers.ts`, `stacking_engine.ts` | Zero breaking changes to existing JSONs |
| Schema extensions (`maneuver_system.types.ts`, `effect_system.types.ts`, `spell_system.types.ts`) | `DnD35SystemContentSchema` load-time validation | All optional fields with safe defaults — 100% backward compatible with existing 28 maneuvers & 400+ spells | `primitives-cartridge.jsonl` fingerprints, `ssot_dnd35e.json` |
| `charge_resolver.ts` (`acPenalty: 0`, `coordinatedAlliesCharge`) & `deflect_or_redirect_attack` | `maneuver_strike_unit.ts`, `maneuver_counter_units.ts`, `immediate_reactions.ts` | `dnd35e_combat_adapter.ts`, `pending_reaction_resolver.ts` | Existing charge & counter tests (must remain 100% green) |

---

## 6. Task-Specific Research Considerations *(Self-Extending)*

1. **`diamond_defense` Prerequisite Verified (No Prerequisite in ToB RAW):**
   - *Finding:* Verified against ToB references: `diamond_defense` genuinely has **no prerequisite** (matching our local compendium `.md`, alongside other prerequisite-free high-level maneuvers like *Rapid Counter* and *Mountain Tombstone Strike*). Zero compendium edits needed.
2. **`finishing_move` Additive Dice Trap (`strike_on_hit_damage.ts:490`):**
   - *Finding:* `woundedTargetBonusDice` is added **on top of** `extraDamageDice`. Authoring `extraDamageDice: "4d6"` + `woundedDice: "2d6"` + `belowHalfHpDice: "10d6"` produces exact RAW totals (`+4d6` full HP / `+6d6` wounded / `+14d6` ≤ 50% HP) with zero engine changes.
3. **`white_raven_hammer` 1-Round Stun Trap (`strike_on_hit_effects.ts:214`):**
   - *Finding:* Do **not** use `onHitTargetStatus: { kind: "apply_condition_until_target_turn_start", conditionId: "stunned" }` (which expires at the start of the target's next turn); use top-level `effectUnits: [{ type: "condition", conditionId: "stunned", duration: "1 round" }]` with no `saveType` so the stun lasts a full round with no save per RAW.
4. **Scope & Sequencing of the 19 Engine Primitives vs. 53 JSON Entries:**
   - *Finding:* **34 of 53** entries need zero `.ts` edits, and the **19** remaining entries map cleanly onto **6 small reusable primitive clusters (P1–P6)**. Even the two trickiest maneuvers (`lightning_throw` and `war_masters_charge`) can be wired cleanly via small declarative extensions on `maneuver_strike_unit.ts` and `charge_resolver.ts` without any maneuver-ID hardcoding.
   - *Question for User:* Should we wire **all 6 primitive clusters (P1–P6)** in this task so all **53/53** maneuvers run at full mechanical fidelity in one unified pass (recommended!), or defer any especially niche mechanic (e.g., `exorcism_of_steel` weapon-only targeting or `war_masters_charge` multi-ally coordinated charge)?
5. **Existing 10 Maneuvers Parity Check:**
   - *Finding:* All 10 already-authored maneuvers across Iron Heart (2), Diamond Mind (3), and White Raven (5) were audited against their compendium `.md` files and are RAW-faithful (no regressions or rework required).
