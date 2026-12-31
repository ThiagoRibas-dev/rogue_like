# Implementation Plan — Task 255.1b-1: Tome of Battle Discipline Batch 1 — Core Martial Trio (53 Entries + P1–P6 Reusable Primitives)

> **Phase:** Phase 2 — Implementation Plan Pass (Concrete Schemas, SPOC Wiring & 53-Entry Authoring Spec)
> **Confirmed Research:** `docs/research_notes.md` (all 6 reusable primitive clusters P1–P6 approved; `diamond_defense` verified prerequisite-free per ToB RAW; all 10 existing entries verified clean).
> **Scope:** Wire reusable engine primitive clusters **P1–P6**, author all **53** remaining official maneuvers & stances across **Iron Heart** (19), **Diamond Mind** (19), and **White Raven** (15), register them in `system_content_maneuver_ids.ts`, and verify with authentic live-pipeline tests + full 8-stage `.\verify.bat`.

---

## Phase 2 Planning Checklist

- [x] **Re-Evaluate Console-First Composition & Polymorphic Units Against Concrete Design** (§1)
- [x] **SPOC & Reuse Table (SPOC-First Step Ordering + Old-Brain Eviction)** (§2)
- [x] **Declarative Purity, Generic Mechanism & Canonical Schema Audit** (§3)
- [x] **Cascading Effects & Dependency Check (`lint:arch` Safe)** (§4)
- [x] **Authentic Live-Pipeline Test Strategy** (§5)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (§6 — 5 implementation traps resolved)

---

## 1. Concrete Architecture & Primitive Specifications (Clusters P1–P6)

All 6 clusters compose strictly onto existing Tier 1 Console (`StatusEffectsComponent`, `PositionComponent`, `TacticalDoctrineComponent`, `TacticalDeckComponent`) and Tier 2 D&D 3.5e SPOCs (`semantic_tags_context.ts`, `dnd35e_dag_adapter.ts`, `footprint_resolver.ts`, `dnd35e_passive_aura_helper.ts`, `strike_declarative_rider_apply.ts`, `maneuver_strike_unit.ts`, `maneuver_counter_registry.ts`, `charge_resolver.ts`, `spell_cast_units.ts`, `stance_reactive_units.ts`). **Zero Tier 1 Console schema changes are required.**

### Cluster P1 — Turn & Combat Semantic Tags + Reach Stat Modifier
1. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`**:
   - Add `MeleeReachFt: 'melee_reach_ft'` to `DND35E_STAT_TARGET`.
   - Add semantic tag constants (or emit cleanly via `semantic_tags_context.ts`):
     - `self:below_half_hp` — emitted when `fighter.hp <= Math.floor(fighter.maxHp / 2)` (`maxHp > 0`).
     - `self:moved_10ft_this_turn` — emitted when `actionBudget.distanceMovedThisRoundFt >= 10` OR `actionBudget.moved10FtLastTurn === true` (persisted across end-of-turn until start of actor's **next** turn, per *Absolute Steel* / Skirmish RAW).
     - `self:dropped_foe_this_turn` — emitted when `actionBudget.droppedFoeThisTurn === true` (set in `combat_exchange_pipeline.ts` whenever a melee hit drops a hostile target to `< 0 HP`, cleared on next turn hydration).
     - `self:on_turn` — emitted when `isEntityCurrentlyOnTurn(state, entityId)` is true (or `actionBudget?.hasActedThisRound !== undefined && currentTurnActor === entityId`).
2. **`src/rulesets/dnd35e/types/dnd35e.types.ts` & `src/rulesets/dnd35e/action_economy.ts` & `src/rulesets/dnd35e/cartridge/action_budget_hydration.ts`**:
   - Add optional boolean flags on `DnD35ActionBudget`:
     - `readonly moved10FtLastTurn?: boolean | undefined;` (carried from prior round when `prevBudget.distanceMovedThisRoundFt >= 10`, cleared at start of the actor's new turn after movement resets — actually: `distanceMovedThisRoundFt >= 10` stays true throughout the actor's turn AND off-turn until the actor's *next* turn starts, when `hydrateEntityRoundActionBudget` resets `distanceMovedThisRoundFt = 0`! So `actionBudget.distanceMovedThisRoundFt >= 10` ALREADY persists until the start of the actor's next turn — zero extra field needed for `moved10Ft`!)
     - `readonly droppedFoeThisTurn?: boolean | undefined;` (set when attacker drops a foe to `< 0 HP`, automatically cleared to `undefined`/`false` on next round hydration).
3. **`src/rulesets/dnd35e/spatial/footprint_resolver.ts`**:
   - In `resolveActorMeleeReachBand`, resolve `meleeReachBonusFt` from `DND35E_STAT_TARGET.MeleeReachFt` using `{ selfTags: evalRes?.selfTags ?? [] }` (with optional `excludeTurnOnlyReach?: boolean` when resolving off-turn AoOs so `self:on_turn` is excluded off-turn!).
   - Cap maneuver-sourced `melee_reach_ft` bonuses at `+5 ft` (standard `bonusType: 'untyped'` or dedicated `bonusType: 'maneuver_reach'` — even cleaner: use `sourcePath` prefix `maneuver:` cap `Math.min(5, maneuverReachSum)` or `bonusType: 'insight'` / `circumstance` — wait: RAW says *"You cannot stack this stance with other maneuvers to increase your reach by more than 5 feet"*, so capping maneuver-sourced `melee_reach_ft` sum to `<= 5` in `resolveActorMeleeReachBand` honors RAW without breaking non-maneuver reach spells like *Enlarge Person*!).

### Cluster P2 — Aura Self-Exclusion, Stance DR, Immediate AoO Suppression & Miss/Target-Exclude Riders
1. **`src/rulesets/dnd35e/types/system/effect_system.types.ts` & `src/rulesets/dnd35e/cartridge/dnd35e_passive_aura_helper.ts`**:
   - Add `excludeSourceActorFromTargetGrants: z.boolean().default(false)` to `DnD35PassiveAuraSchema`.
   - In `collectPassiveAuraContributions`, when `aura.excludeSourceActorFromTargetGrants === true` and `mod.target === 'target_grants_attacker_attack_bonus' || mod.target === 'target_grants_attacker_damage_bonus'`, attach `excludeSourceEntityId: sourceId` on the emitted `StatModifier` (already honored by `resolveTargetGrantedAttackAndDamageBonuses`!).
2. **`src/rulesets/dnd35e/types/system/base_system.types.ts` (or `effect_system.types.ts`) & `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts`**:
   - Add optional `condition: DnD35ModifierTagConditionSchema.optional()` on `DnD35DamageReductionSchema` (so `supreme_blade_parry` can gate `DR 5/—` on `selfTagsNone: ["condition:flat_footed"]` and `selfTagsAny: ["weapon:proficient", "trait:unarmed_strike_armed"]`).
   - In `dnd35e_dag_adapter.ts`, collect `stanceDef.stanceProfile?.effectBundle?.damageReduction` (evaluating `dr.condition` against `mergedSelfTags` if present) into `stanceDrEntries` and include them in `mergedTempDr`!
   - Also emit `weapon:proficient` in `semantic_tags_context.ts` when the actor's equipped main-hand weapon is proficient (or unarmed + Improved Unarmed Strike via `trait:unarmed_strike_armed`).
3. **`src/rulesets/dnd35e/combat/strike_declarative_rider_apply.ts` & `src/rulesets/dnd35e/types/system/effect_system.types.ts`**:
   - On `apply_status_bundle` in `DnD35WeaponStrikeRiderSchema`:
     - Add `triggerOnMiss: z.boolean().default(false)` (wired in `combat_exchange_pipeline.ts` so `steely_strike` applies its attacker debuff even on a miss!).
     - Fix `excludeSourceActorFromTargetGrants` when `rider.target === 'attacker'`: set `excludeSourceEntityId: defenderId` (instead of `attackerId`) so `steely_strike` grants `+4` attack to all opponents **other than** the struck defender!
     - Add `suppressTargetAoOImmediately: z.boolean().default(false)` and `oncePerEncounterPerTarget: z.boolean().default(false)` (wired in `strike_declarative_rider_apply.ts`: when `suppressTargetAoOImmediately` is true, immediately zero `defender.actionBudget.aooRemaining = 0` just like `suppress_aoo`; when `oncePerEncounterPerTarget` is true, check & apply an encounter-scoped immunity tag status `immune_rider:<rider.id>` on `StatusEffectsComponent` with duration `100` rounds / cleared on rest!).

### Cluster P3 — Boost Duration `'encounter'` & Zero-Penalty Charge (`acPenalty: 0`)
1. **`src/rulesets/dnd35e/types/system/maneuver_system.types.ts` & `src/rulesets/dnd35e/combat/maneuver_type_units.ts`**:
   - Extend `DnD35ManeuverBoostProfileSchema.duration` to `z.enum(['end_of_turn', '1_round', 'encounter']).default('end_of_turn')`.
   - In `executeBoostUnit`, map `'encounter'` → `'10 minutes'` (100 rounds, matching encounter-scoped status duration) so `moment_of_alacrity`'s `+20` initiative shift persists for the entire encounter.
2. **`src/rulesets/dnd35e/combat/charge_resolver.ts`**:
   - When `profileOverride?.acPenalty === 0` (e.g., *Bounding Assault*), do **not** apply the `-2 AC` penalty from `'charging'` (either apply a `charging_no_ac_penalty` variant or skip the `-2` AC modifier when `profile.acPenalty === 0`, while still keeping `stance:charge` / `condition:charging` tag for charge feats/triggers!).

### Cluster P4 — Strike Modes, Disarm Rider, First-Hit Cleave, Line Attack-Roll-DC & Weapon-Target Strikes
1. **`two_highest_bab` & `adjacentOnly` (`maneuver_system.types.ts`, `dnd35e_melee_helpers.ts`, `maneuver_strike_modes.ts`)**:
   - Add `'two_highest_bab'` to `attackRoutineMode` enum (`dnd35e_melee_helpers.ts`: duplicates the primary highest-BAB strike twice at full BAB).
   - Add `adjacentOnly: z.boolean().default(false)` to `DnD35ManeuverStrikeProfileSchema` (`maneuver_strike_modes.ts`: filters `all_in_reach` targets to `measureFootprintDistanceFt <= 5`, used by `mithral_tornado` and `adamantine_hurricane`).
2. **`opposed_disarm` weapon strike rider (`effect_system.types.ts`, `strike_declarative_rider_apply.ts`)**:
   - Add `{ kind: 'opposed_disarm', id, checkBonus: 0, provokesAoO: false, noCounterDisarm: true, requireDamageDealt: true }` to `DnD35WeaponStrikeRiderSchema`.
   - Execute in `strike_declarative_rider_apply.ts` only when `hit && (!rider.requireDamageDealt || damageDealt > 0)`, delegating opposed attack rolls directly to `resolveCombatManeuver({ maneuver: 'disarm', ... })` (`maneuvers_conditions.ts`) and dropping/unequipping the defender's main-hand weapon on success (never triggering counter-disarm when `noCounterDisarm: true`).
3. **`on_first_melee_hit_free_attack_other_target` reactive trigger (`effect_system.types.ts`, `stance_reactive_units.ts`, `maneuver_system.types.ts`)**:
   - Add `{ kind: 'on_first_melee_hit_free_attack_other_target', maxPerInitiation: 1 }` to `DnD35ReactiveCombatTriggerSchema` and allow optional `reactiveTriggers` on `DnD35ManeuverBoostProfileSchema` (collected alongside stance/strike reactive triggers in `stance_reactive_triggers.ts`).
   - On the attacker's first melee hit while the boost is active, resolve 1 free single strike at highest BAB against a different threatened hostile target (`targetId !== defenderId`) and mark the boost latch consumed (via `TacticalDoctrineComponent.triggeredUsesThisRound`).
4. **Line Attack-Roll-as-Reflex-DC Strike (`lightning_throw`) & Manufactured-Weapon Target Strike (`exorcism_of_steel`) (`maneuver_system.types.ts`, `maneuver_strike_unit.ts`)**:
   - Add `aoeUseMeleeAttackRollAsReflexDc: z.boolean().default(false)` and `aoeIncludeFullWeaponDamage: z.boolean().default(false)` to `DnD35ManeuverStrikeProfileSchema`. In `executeAoEStrike`, when enabled: roll one melee attack roll (`1d20 + primaryStrike.attackBonus`) as the Reflex DC for every creature in the 30-ft line, and compute base damage from the equipped melee weapon's full damage (weapon dice + Str mod + flat/magic bonuses) + `aoeDamageDice` (`12d6`), Reflex half!
   - Add `targetManufacturedWeaponOnly: z.boolean().default(false)` and `willHalfPenaltyBundle: z.object({ statusId, displayName, durationRounds, failedSaveModifiers, passedSaveModifiers }).optional()` to `DnD35ManeuverStrikeProfileSchema`: validates target holds a manufactured weapon (blocks against unarmed/natural-only creatures without expending maneuver — Rule #22!), resolves a weapon-strike roll without dealing HP damage to the wielder, and applies `failedSaveModifiers` (`-4` damage) or `passedSaveModifiers` (`-2` damage) based on the target's Will save (`DC = 10 + level + saveDcAbilityMod`)!

### Cluster P5 — AoO-Provocation Counter Window & Real `deflect_or_redirect_attack`
1. **`on_enemy_provokes_aoo` trigger window (`maneuver_system.types.ts`, `dnd35e_combat_adapter.ts`, `dnd35e_lifecycle_adapter.ts`)**:
   - Add `'on_enemy_provokes_aoo'` to `DnD35CounterTriggerWindowSchema` and `ImmediateReactionTrigger` (`src/types/components/actor_components.types.ts` — generic Tier 1 trigger label).
   - In the AoO provocation path (`dnd35e_combat_adapter.ts` `resolveMovementAoOs` / action AoO dispatch), for each threatening hostile actor when an enemy provokes an AoO, invoke `evaluateAttackMartialCounters({ triggerWindow: 'on_enemy_provokes_aoo', ... })` so `rapid_counter` triggers an immediate melee strike without consuming the actor's AoO!
2. **Real `MARTIAL_COUNTER_UNITS.deflect_or_redirect_attack` (`maneuver_counter_registry.ts`, `maneuver_system.types.ts`, `combat_exchange_pipeline.ts`, `pending_reaction_resolver.ts`)**:
   - Add optional `requireArmedMeleeAttack: z.boolean().default(false)`, `opposedAttackRoll: z.boolean().default(false)`, `redirectToAdjacentTarget: z.boolean().default(false)` on `DnD35ManeuverCounterProfileSchema`.
   - In `MARTIAL_COUNTER_UNITS.deflect_or_redirect_attack`:
     - `canTrigger`: verify `attackerId` is defined, and if `requireArmedMeleeAttack`, verify attacker has a wielded manufactured weapon (not natural/unarmed/touch).
     - `execute`: when `opposedAttackRoll`, roll reactor's melee attack (`1d20 + resolveMeleeAttackBonus`) vs attacker's melee attack (`1d20 + attackerAttackBonus`); if reactor wins, set `attackNegated: true` and, when `redirectToAdjacentTarget`, locate another creature adjacent to the reactor (`!== reactorId && !== attackerId`) and return `redirectedToId` (or execute the redirected melee strike against that adjacent creature using the attacker's attack!).

### Cluster P6 — Immediate Ally Attack-or-Move Effect Unit & Coordinated Multi-Ally Charge
1. **`ally_immediate_attack_or_move` effect unit (`spell_system.types.ts`, `spell_cast_units.ts`)**:
   - Add `{ type: 'ally_immediate_attack_or_move', unitId, targetRole, excludeSelf: true, maxAllies: 8 }` to `DnD35SpellEffectUnitSchema` and `SPELL_EFFECT_UNIT_HANDLERS`.
   - For each affected ally: if the ally currently threatens a hostile creature within melee reach, immediately execute 1 free melee attack at highest BAB (without spending an AoO, via `resolveDnD35eMeleeAttack` with `forceSingleStrike: true, skipActionBudgetCheck: true, skipOffTurnReactions: true`); otherwise credit `+1` move action onto the ally's `actionBudget` via `grantExtraActionToBudget(budget, 'move')`!
2. **Coordinated Multi-Ally Charge (`effect_system.types.ts`, `charge_resolver.ts`)**:
   - Add optional `coordinatedAlliesCharge: z.object({ allyRadiusFt: z.number().int().positive().default(30), allyBonusDamage: z.number().int().default(25), bonusAttackPerCharger: z.number().int().default(2), alliesNoAoO: z.boolean().default(true), dualHitStunRounds: z.number().int().positive().default(1) }).optional()` to `DnD35ChargeProfileSchema`.
   - In `charge_resolver.ts`: when `profileOverride?.coordinatedAlliesCharge` is present:
     - Find eligible conscious allies within `allyRadiusFt` (with an available immediate action and valid charge path to `targetId`, ignoring allied blockers on the charge path).
     - Compute `totalChargers = 1 + chargingAllies.length` and grant `+(bonusAttackPerCharger * totalChargers)` attack bonus to the initiator and each charging ally.
     - Execute initiator's charge (`+50` dmg, `noAoO`) + each charging ally's charge (`+25` dmg, `alliesNoAoO`, consuming their immediate action).
     - If the target is hit by the initiator AND at least 1 charging ally, apply `stunned` for `dualHitStunRounds` (no save)!

---

## 2. SPOC & Reuse Table (SPOC-First Ordering)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Turn/HP semantic predicates | **Extend** `semantic_tags_context.ts` | `dnd35e_dag_adapter.ts`, `maneuver_initiation_helpers.ts`, `maneuver_counter_context.ts` | Zero ad-hoc HP/movement/kill checks in maneuver resolvers |
| Melee reach with turn-only stat | **Extend** `resolveActorMeleeReachBand` (`footprint_resolver.ts`) | All melee attack, reach, and AoO checks | Zero parallel reach math for `dancing_blade_form` |
| Stance Damage Reduction | **Extend** `dnd35e_dag_adapter.ts` (`mergedTempDr`) | All damage pipelines via `DnD35EntityData.temporaryDamageReductions` | Zero stance-only DR branches in damage resolution |
| Free Disarm on hit | **Extend** `strike_declarative_rider_apply.ts` → **Reuse** `resolveCombatManeuver('disarm')` (`maneuvers_conditions.ts`) | All `opposed_disarm` riders | Zero duplicated disarm opposed-roll math |
| Passive aura self-exclusion | **Extend** `collectPassiveAuraContributions` (`dnd35e_passive_aura_helper.ts`) → **Reuse** `resolveTargetGrantedAttackAndDamageBonuses` | `swarm_tactics` and any future ally-only target-debuff aura | Zero stance-ID checks in combat roll phase |
| Deflect & redirect counter | **Complete** `MARTIAL_COUNTER_UNITS.deflect_or_redirect_attack` (`maneuver_counter_registry.ts`) | `maneuver_counter_units.ts`, `pending_reaction_resolver.ts` | Evicts stub; shared by `manticore_parry` + Batch 2 Setting Sun |
| AoO-provoked counters | **Extend** `dnd35e_combat_adapter.ts` AoO provocation → **Reuse** `evaluateAttackMartialCounters` | Movement & action AoO provocation | Zero separate counter evaluator for `rapid_counter` |
| Ally attack-or-move burst | **Extend** `SPELL_EFFECT_UNIT_HANDLERS` (`spell_cast_units.ts`) | `capability_effect_bridge.ts` (`clarion_call` + any spell/ability) | Zero maneuver-only boost executor |
| Coordinated group charge | **Extend** `charge_resolver.ts` | `maneuver_strike_unit.ts` (`war_masters_charge`) | Reuses single charge geometry & strike pipeline |

### Old-Brain Eviction
- Evicts the unconditional stub in `MARTIAL_COUNTER_UNITS.deflect_or_redirect_attack` (`maneuver_counter_registry.ts:382`) with real opposed-attack-roll & adjacent-redirect logic.

---

## 3. Declarative Purity, Generic Mechanism & Canonical Schema Audit

| Behavior | Rejected Shortcut | Chosen Generic Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| HP ≤ 50% / Moved ≥ 10 ft / Dropped foe gates | `if (maneuverId === 'iron_heart_endurance')` | Generic semantic tags (`self:below_half_hp`, `self:moved_10ft_this_turn`, `self:dropped_foe_this_turn`, `self:on_turn`) + `initiationCondition` / `condition` | **Yes** |
| Turn-only +5 ft reach (`dancing_blade_form`) | Hardcoded stance check in reach check | `DND35E_STAT_TARGET.MeleeReachFt` `StatModifier` gated on `selfTagsAny: ["self:on_turn"]` | **Yes** |
| Non-flat-footed DR (`supreme_blade_parry`) | Special stance DR branch | `stanceProfile.effectBundle.damageReduction` with `condition` tag filter | **Yes** |
| Free disarm (`disarming_strike`) | Custom strike branch | `opposed_disarm` discriminated union variant on `DnD35WeaponStrikeRiderSchema` | **Yes** |
| Dual highest-BAB adjacent cleave (`adamantine_hurricane`) | Special maneuver handler | `attackRoutineMode: 'two_highest_bab'` + `adjacentOnly: true` | **Yes** |
| Line attack-roll Reflex DC (`lightning_throw`) | Custom line resolver | `aoeUseMeleeAttackRollAsReflexDc` + `aoeIncludeFullWeaponDamage` on `DnD35ManeuverStrikeProfileSchema` | **Yes** |
| Weapon-target Will-half penalty (`exorcism_of_steel`) | Custom strike branch | `targetManufacturedWeaponOnly` + `willHalfPenaltyBundle` on `DnD35ManeuverStrikeProfileSchema` | **Yes** |
| Encounter boost duration (`moment_of_alacrity`) | Hardcoded spell duration override | `duration: 'encounter'` on `DnD35ManeuverBoostProfileSchema` | **Yes** |
| AoO-provocation counter (`rapid_counter`) | Special AoO hook for ID | `'on_enemy_provokes_aoo'` on `DnD35CounterTriggerWindowSchema` | **Yes** |
| Coordinated group charge (`war_masters_charge`) | Dedicated maneuver function | `coordinatedAlliesCharge` on `DnD35ChargeProfileSchema` | **Yes** |

---

## 4. Cascading Effects & Dependency Check

- **Downward Dependencies (`lint:arch`):**
  - Only 1 tiny Tier 1 type addition: `'on_enemy_provokes_aoo'` appended to `ImmediateReactionTrigger` in `src/types/components/actor_components.types.ts` (completely ruleset-agnostic tactical reaction trigger alongside `'before_melee_attack'` and `'on_enemy_adjacent_move'`).
  - All other schema and runtime edits stay strictly within Tier 2 (`src/rulesets/dnd35e/*`) and Tier 3 (`public/data/rulesets/dnd35e/maneuvers/*.json`).
- **Lateral & Parity Updates:**
  - Register all 53 new IDs in `src/rulesets/dnd35e/system_content_maneuver_ids.ts` (bringing total from `28` → `81` maneuvers!).
  - Regenerate content parity baseline/report if required by `[5d/8] lint:parity` (`bun scripts/audit-content-parity.ts --write` / check 0 findings!).
  - Update `docs/MILESTONES.md` (check off Task 255.1b-1), `docs/ssot/ssot_dnd35e.json` (if any new `.ts` files are created — we expect 0 new `.ts` files, only extensions to existing SPOCs!), regenerate `docs/SSOT_*.md` and primitive fingerprints.

---

## 5. Authentic Live-Pipeline Test Strategy

Create a new live-pipeline test file `tests/dnd35e/m255_1b_1_core_martial_trio.test.ts` exercising real character creation (`applyCharacterCreationToPlayer` / real Warblade + Swordsage + Crusader actors), real equipment, and live `executeDnD35eManeuverInitiation` / `resolveDnD35eMeleeAttack` / `resolveActorSavingThrow` / `onDnD35eActorMovementStep` pipelines across 6 focused test clusters:
1. **Catalog & Schema Integrity (all 53 new JSONs + 10 existing):** Verifies all 63 Iron Heart / Diamond Mind / White Raven entries load cleanly from disk via `getDnD35SystemContent`, conform to `DnD35ManeuverDefinitionSchema`, match exact compendium disciplines/levels/types/prerequisites, and have zero orphaned or missing IDs.
2. **P1 & P2 Live Tests:** `iron_heart_endurance` blocked above 50% HP and heals `2 × IL` at ≤ 50% HP; `absolute_steel` grants `+10 ft` speed and `+2` dodge AC only after moving ≥ 10 ft; `dancing_blade_form` grants `+5 ft` reach on-turn only (not off-turn AoOs); `supreme_blade_parry` grants `DR 5/—` when proficient & not flat-footed (suppressed when flat-footed); `swarm_tactics` gives `+5` attack to allies against adjacent foe without boosting the stance bearer; `steely_strike` applies `+4` attack to other enemies even on miss while excluding struck foe; `covering_strike` suppresses target AoOs immediately on hit and enforces 1/encounter/target immunity.
3. **P3 & Diamond Mind Live Tests:** `moment_of_alacrity` persists `+20` initiative beyond 1 round; `bounding_assault` charges with `+2` attack and `0` AC penalty; `action_before_thought` / `mind_over_body` replace Ref/Fort saves with Concentration (no nat-1 fail); `emerald_razor` resolves touch AC; `insightful_strike` / `insightful_strike_greater` replace damage with 1×/2× Concentration; `ruby_nightmare_blade` / `diamond_nightmare_blade` apply 2×/4× damage; `pearl_of_black_doubt` stacks `+2` dodge AC on misses; `stance_of_alacrity` grants 1 free counter/round via Contract C; `time_stands_still` & `avalanche_of_blades` & `quicksilver_motion` & `diamond_defense` & `mind_strike` & `disrupting_blow` & `hearing_the_air`.
4. **P4 & Iron Heart Live Tests:** `disarming_strike` triggers free disarm on damaging hit (skipped on 0-damage DR block); `adamantine_hurricane` makes 2 highest-BAB attacks at `+4` vs adjacent foes only; `mithral_tornado` hits adjacent foes at `+2`; `finishing_move` deals exact `+4d6` / `+6d6` / `+14d6` across full/wounded/≤50% HP; `scything_blade` grants 1 free attack vs another foe on first hit only; `lightning_throw` uses melee attack roll as Reflex DC across 30-ft line with full weapon damage + `12d6`; `exorcism_of_steel` rejects unarmed/natural-only targets without expending maneuver and applies `-4` (or `-2` on Will save) melee damage penalty; `iron_heart_surge`, `iron_heart_focus`, `lightning_recovery`, `steel_wind`, `dazing_strike`, `strike_of_perfect_clarity`.
5. **P5 Counter Live Tests:** `rapid_counter` fires on `on_enemy_provokes_aoo` without spending the actor's AoO; `manticore_parry` rolls opposed melee attack and deflects/redirects an armed melee attack onto an adjacent creature (skipping natural/unarmed attacks).
6. **P6 & White Raven Live Tests:** `lions_roar` & `clarion_call` require `self:dropped_foe_this_turn` (blocked before kill, succeed after kill); `clarion_call` grants immediate melee attack to allies in reach and extra move action to allies out of reach; `war_masters_charge` executes coordinated multi-ally charge (`+50` / `+25` dmg, `+2 × chargers` attack, no AoO, dual-hit stun); `press_the_advantage` grants 2nd 5-ft step via Contract C; `white_raven_tactics`, `order_forged_from_chaos`, `tactical_strike`, `tactics_of_the_wolf`, `flanking_maneuver`, `swarming_assault`, `battle_leaders_charge`, `war_leaders_charge`, `white_raven_hammer` (full 1-round stun, no save).

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **`combat_exchange_pipeline.ts` Ordering for `self:dropped_foe_this_turn`:**
   - *Trap:* Damage in D&D 3.5e is queued via `damageQueue` and applied in `processDnD35eDamage`; checking `defender.hp < 0` *before* `processDnD35eDamage` would miss the kill!
   - *Resolution:* Set `actionBudget.droppedFoeThisTurn = true` inside `processDnD35eDamage` (or the `on_drop_foe` hook in `dnd35e_combat_adapter.ts` right where `evaluateOnDropFoeStanceTriggers` already fires when `prevHp >= 0 && newHp < 0`!) — guaranteed single point of truth!
2. **`steely_strike` Miss Handling Without Double-Triggering on Hit:**
   - *Trap:* If `apply_status_bundle` with `triggerOnMiss: true` runs on BOTH the hit path and the miss path, a hit could apply it twice.
   - *Resolution:* Call `applyMissOnlyDeclarativeWeaponRiders` strictly in the `!hit` branch of `combat_exchange_pipeline.ts`, keeping the existing `hit` path untouched!
3. **`absolute_steel` Movement Persistence Until Next Turn Start:**
   - *Trap:* If `actionBudget.distanceMovedThisRoundFt` were cleared at end-of-turn instead of next-turn start, the `+2` dodge AC would vanish during enemies' turns!
   - *Resolution:* Verify `action_budget_hydration.ts` only resets `distanceMovedThisRoundFt` at the start of the actor's **next** turn; therefore `distanceMovedThisRoundFt >= 10` naturally stays active throughout enemies' turns until the actor's next turn starts!
4. **`lightning_throw` Weapon Return Without Leaving Weapon Permanently Unequipped:**
   - *Trap:* Dropping the weapon onto the end-of-line tile could lose the weapon if combat ends before end-of-round.
   - *Resolution:* Per RAW *"At the end of your turn, the weapon returns to your hand"*, resolve the 30-ft line throw without permanently stripping the equipped weapon slot (optionally logging the throw-and-return in the combat log and checking that the actor is wielding a melee weapon in Validate step).
5. **Preventing File Size Bloat (`AGENTS.md` §8 ~250-line rule):**
   - *Trap:* Adding P4/P5/P6 logic to already-large files (`maneuver_strike_unit.ts`, `charge_resolver.ts`, `spell_cast_units.ts`) could push them further past guideline sizes.
   - *Resolution:* Keep every extension compact and helper-factored (or extract a small dedicated helper if any section exceeds ~40 lines, registering any new file in `ssot_dnd35e.json`).

---

## 7. Complete 53-Entry Manifest (Tier 3 JSONs)

- **Diamond Mind (19):** `action_before_thought`, `avalanche_of_blades`, `bounding_assault`, `diamond_defense`, `diamond_nightmare_blade`, `disrupting_blow`, `emerald_razor`, `hearing_the_air`, `insightful_strike`, `insightful_strike_greater`, `mind_over_body`, `mind_strike`, `moment_of_alacrity`, `pearl_of_black_doubt`, `quicksilver_motion`, `rapid_counter`, `ruby_nightmare_blade`, `stance_of_alacrity`, `time_stands_still`.
- **Iron Heart (19):** `absolute_steel`, `adamantine_hurricane`, `dancing_blade_form`, `dazing_strike`, `disarming_strike`, `exorcism_of_steel`, `finishing_move`, `iron_heart_endurance`, `iron_heart_focus`, `iron_heart_surge`, `lightning_recovery`, `lightning_throw`, `manticore_parry`, `mithral_tornado`, `scything_blade`, `steel_wind`, `steely_strike`, `strike_of_perfect_clarity`, `supreme_blade_parry`.
- **White Raven (15):** `battle_leaders_charge`, `clarion_call`, `covering_strike`, `flanking_maneuver`, `lions_roar`, `order_forged_from_chaos`, `press_the_advantage`, `swarm_tactics`, `swarming_assault`, `tactical_strike`, `tactics_of_the_wolf`, `war_leaders_charge`, `war_masters_charge`, `white_raven_hammer`, `white_raven_tactics`.

---

## 8. Step-by-Step Execution Order

1. **Step 1 — Schema & Protocol Keys Foundation (P1–P6 Schemas):** Update `actor_components.types.ts`, `protocol_keys.constants.ts`, `dnd35e.types.ts`, `base_system.types.ts`, `effect_system.types.ts`, `maneuver_system.types.ts`, `spell_system.types.ts`.
2. **Step 2 — Parallel Engine Wiring (3 independent tracks via subagents):**
   - *Track A (P1 + P2 + P3):* `semantic_tags_context.ts`, `footprint_resolver.ts`, `dnd35e_dag_adapter.ts`, `dnd35e_passive_aura_helper.ts`, `strike_declarative_rider_apply.ts`, `combat_exchange_pipeline.ts`, `dnd35e_combat_adapter.ts` (`droppedFoeThisTurn`), `maneuver_type_units.ts` (`'encounter'`), `charge_resolver.ts` (`acPenalty: 0`).
   - *Track B (P4):* `dnd35e_melee_helpers.ts` (`two_highest_bab`), `maneuver_strike_modes.ts` (`adjacentOnly`), `strike_declarative_rider_apply.ts` (`opposed_disarm`), `stance_reactive_units.ts` + `stance_reactive_triggers.ts` (`on_first_melee_hit_free_attack_other_target`), `maneuver_strike_unit.ts` (`lightning_throw` + `exorcism_of_steel`).
   - *Track C (P5 + P6):* `dnd35e_combat_adapter.ts` (`on_enemy_provokes_aoo`), `maneuver_counter_registry.ts` + `maneuver_counter_units.ts` + `pending_reaction_resolver.ts` (`deflect_or_redirect_attack`), `spell_cast_units.ts` (`ally_immediate_attack_or_move`), `charge_resolver.ts` (`coordinatedAlliesCharge`).
3. **Step 3 — Parallel 53-JSON Authoring (3 independent discipline subagents):**
   - *Diamond Mind* (19 JSONs), *Iron Heart* (19 JSONs), *White Raven* (15 JSONs) + update `system_content_maneuver_ids.ts`.
4. **Step 4 — Live-Pipeline Test Suite (`m255_1b_1_core_martial_trio.test.ts`):** Author and run all 6 test clusters.
5. **Step 5 — Parity, SSOT Sync, Milestones & 8-Stage `.\verify.bat`:** Format, regenerate SSOT docs + primitive fingerprints + content parity baseline/report, check off Task 255.1b-1 in `docs/MILESTONES.md`, and pass all 8/8 stages of `.\verify.bat` with 0 errors.
