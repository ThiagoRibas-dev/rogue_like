# Implementation Plan — Task 255.1b-3: Tome of Battle Discipline Batch 3 — Brute & Devotion Trio (63 Remaining + 5 Existing Polishes + C1–C8 Primitives)

> **Phase:** Phase 2 — Implementation Plan Pass (Concrete Schemas, SPOC Wiring & 63-Entry Authoring Spec)
> **Confirmed Research:** `docs/research_notes.md` with all 4 user decisions locked in:
> 1. **Q1:** Enforce `relation:alignment_differs` strictly on all 5 Devoted Spirit alignment-gated strikes, defaulting unaligned/unspecified actors to True Neutral (`neutral / neutral`).
> 2. **Q2:** Wire `divine_surge_greater` voluntary Con sacrifice as a variable tactical dial (`TacticalDoctrineComponent.settings` + `ManeuverInitiationOptions`, matching Power Attack).
> 3. **Q3:** `aura_of_tyranny` deals 2 real attributed damage to every living non-hostile ally within 10 ft via `DamageComponent` + `processDnD35eDamage` (can kill allies; naturally interacts with NPC provocation/hostility systems).
> 4. **Q4:** Deliver all 8 reusable primitive clusters (**C1–C8**), all **63** remaining maneuvers/stances, and all **5** existing polishes in one unified pass, completing **208 / 208 (100%)** official Tome of Battle maneuvers & stances.

---

## Phase 2 Planning Checklist

- [x] **Re-Evaluate Console-First Composition & Polymorphic Units Against Concrete Design** (§1)
- [x] **SPOC & Reuse Table (SPOC-First Step Ordering + Old-Brain Eviction)** (§2)
- [x] **Declarative Purity, Generic Mechanism & Canonical Schema Audit** (§3)
- [x] **Cascading Effects & Dependency Check (`lint:arch` Safe)** (§4)
- [x] **Authentic Live-Pipeline Test Strategy** (§5)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (§6 — 5 concrete implementation traps resolved)

---

## 1. Concrete Architecture & Primitive Specifications (Clusters C1–C8)

### Tier 1 Console Primitives (Step 1a — Ruleset-Agnostic Foundation)
1. **`ActiveStatusEffect` Lifecycle & Shared-Square Anchor (`src/types/components/actor_components.types.ts`, `src/systems/status/status_condition_semantics.ts`, `src/systems/status-effect.system.ts`)**:
   - Add two optional, pure JSON-serializable fields to `ActiveStatusEffect` and `ActiveStatusEffectMetadata`:
     ```ts
     /** When true, this status effect is automatically removed once the bearer is healed to full HP. */
     readonly clearOnFullHp?: boolean | undefined;
     /** Optional host entity ID whose footprint this actor is permitted to share (e.g. underfoot tactics). */
     readonly sharedSquareAnchorEntityId?: EntityId | undefined;
     ```
   - **Reuse contract:** Any ruleset can attach `clearOnFullHp: true` to grievous wounds or `sharedSquareAnchorEntityId` to underfoot/riding-in-square effects. **Non-goal:** Tier 1 does NOT compute D&D 3.5e cover (`+4 AC`) or AoOs.
2. **Opt-In Shared-Square Overlap (`src/systems/movement_footprint.ts`)**:
   - In `evaluateFootprintOccupancy`, check whether `moverId` (or `otherId`) holds an active `StatusEffectsComponent` entry with `sharedSquareAnchorEntityId === otherId` (or `=== moverId`). When present and `!otherProfile.isCompletelyFillingSpace`, classify `otherId` into `friendlyShareIds` instead of `meleeTargetId` so the occupant can occupy/remain in the host's square cleanly without breaking normal collision.

---

### Cluster C1 — Alignment Diffing, Conditional Charges, Save-DC Modes, Voluntary Con Sacrifice & Strike Riders
1. **Relational Alignment Tag (`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`, `src/rulesets/dnd35e/magic/spell_cast_helpers.ts`, `src/rulesets/dnd35e/combat/maneuver_strike_unit.ts`)**:
   - Add `DND35E_RELATION_TAG.AlignmentDiffers = 'relation:alignment_differs'` and `DND35E_RELATION_TAG.AlignmentSame = 'relation:alignment_same'`.
   - In `buildCasterTargetRelationalTags(state, casterId, targetId)`:
     ```ts
     const cAlign = casterDnd.alignment ?? { lawChaos: 'neutral', goodEvil: 'neutral' };
     const tAlign = targetDnd.alignment ?? { lawChaos: 'neutral', goodEvil: 'neutral' };
     const differs = cAlign.lawChaos !== tAlign.lawChaos || cAlign.goodEvil !== tAlign.goodEvil;
     tags.push(differs ? DND35E_RELATION_TAG.AlignmentDiffers : DND35E_RELATION_TAG.AlignmentSame);
     ```
   - Project `buildCasterTargetRelationalTags(state, actorId, targetId)` into `effectTags` when evaluating `strikeProfile.targetCondition`, `onHitHeal.targetCondition`, `postHitAoe.targetCondition`, and `weaponStrikeRiders` conditions. Unlocks `crusaders_strike`, `revitalizing_strike`, `rallying_strike`, `castigating_strike`, `strike_of_righteous_vitality`.
2. **Conditional Charge Bonuses & Conditional Riders (`effect_system.types.ts`, `maneuver_system.types.ts`, `charge_resolver.ts`, `strike_on_hit_damage.ts`, `strike_declarative_rider_apply.ts`)**:
   - Add optional `conditionalTargetBonuses` on `chargeProfile` and `strikeProfile`:
     ```ts
     conditionalTargetBonuses: z.array(z.object({
       targetCondition: DnD35ModifierTagConditionSchema,
       attackBonus: z.number().int().default(0),
       extraDamageDice: z.string().optional(),
       damageType: DnD35DamageTypeSchema.optional()
     })).optional()
     ```
   - Add optional `targetCondition: DnD35ModifierTagConditionSchema.optional()` on `apply_status_bundle` in `DnD35WeaponStrikeRiderSchema` (so `doom_charge`/`radiant_charge`/`law_bearer`/`tide_of_chaos` only grant DR/AC/concealment on hit vs opposing alignment, and `stone_vise`/`crushing_vise` only immobilize targets on `terrain:solid_ground`).
   - Also allows `stone_dragons_fury` to grant `+4d6` against `targetTagsAny: ['type:construct', 'target:object']` (`allowStructuralTarget: true`).
3. **Initiation Self-Status & Voluntary Con Sacrifice Dial (`maneuver_system.types.ts`, `maneuver_strike_unit.ts`, `maneuver_type_units.ts`, `combat_exchange_roll_phase.ts`)**:
   - Add `onInitiateSelfStatusBundle: DnD35WeaponStrikeRiderSchema.optional()` (applied to initiator before the attack roll so `-4 AC` on `rabid_wolf_strike`/`rabid_bear_strike` and `flat_footed` on `divine_surge_greater` apply even on a miss).
   - Add `voluntaryConSacrifice` on `DnD35ManeuverStrikeProfileSchema`:
     ```ts
     voluntaryConSacrifice: z.object({
       settingKey: z.string(),
       maxByInitiatorLevel: z.boolean().default(true),
       attackBonusPerPoint: z.number().int().default(1),
       extraDamageDicePerPoint: z.string().default('2d8')
     }).optional()
     ```
   - Reads `options?.voluntaryConSacrificeAmount ?? doctrine.settings?.[settingKey] ?? 0`, clamps to `0..Math.min(il, Math.max(0, effectiveCon - 1))` (or `0` if Con is null/immune), applies that Con damage via `applyDnD35eAbilityLossToActor` in Execute/Commit, and injects `+N` attack & `+(2N)d8` damage into the strike overlay. Unlocks `divine_surge_greater`.
4. **Dynamic Save DC Modes, Ability Damage, Speed Reduction, Crit-Confirm & Instant-Death Riders (`effect_system.types.ts`, `strike_declarative_rider_apply.ts`, `combat_exchange_roll_phase.ts`, `action_budget_hydration.ts`, `maneuver_healing.ts`)**:
   - Extend `DnD35WeaponStrikeRiderSchema`:
     - On `apply_status_bundle`: optional `clearOnFullHp`, `immuneIfCritImmune`, `durationEqualsCritMultiplierOnCrit`, `saveDcMode: z.enum(['standard', 'damage_dealt', 'pre_attack_skill_roll']).default('standard')`, `saveHalfSpeedPenaltyFt: z.number().int().nonnegative().optional()`, `sharedSquareWithAttacker: z.boolean().optional()`.
     - Add `ability_damage` rider kind (or extend `crit_gated_save` with `saveType: 'none'` + `saveEffect: 'negates' | 'half'` + `saveHalfSpeedPenaltyStatusId`):
       - `bonesplitting_strike` (`2` Con, no save), `mountain_tombstone_strike` (`2d6` Con, no save), `hamstring_attack` (`1d8` Dex + `-10 ft` speed 1 min; Fort `17+Str` halves both Dex dmg and speed penalty to `-5 ft`).
     - Add `save_or_die_or_bonus_damage` rider kind (Fort `19+Str`; fail → instant death `-10 HP` unless `immuneIfCritImmune`; save → `+20d6` bonus damage): unlocks `feral_death_blow`.
   - Add `DND35E_STAT_TARGET.TargetGrantsAttackerCritConfirmBonus = 'target_grants_attacker_crit_confirm_bonus'` (resolved in `combat_exchange_roll_phase.ts` crit confirm roll, mirroring `target_grants_attacker_attack_bonus`). Coupled with `clearOnFullHp: true` pruned in `applyDnD35eHealingToActor` when `updatedHp >= maxHp`, this unlocks `bonecrusher`.
   - All-mode speed penalty (`speed_all` targetStat evaluated in `computeActorTacticalLandSpeedFt` + `dnd35e_dag_adapter.ts` fly/swim/climb/burrow speeds): when a flying target's effective fly speed hits `0` from `entangling_blade`, apply ground descent/falling check (`z -> 0` + fall damage if airborne).
5. **`onHitHeal` Scope & `Heal`-Spell Restoration (`maneuver_system.types.ts`, `maneuver_healing.ts`, `strike_on_hit_effects.ts`)**:
   - Extend `onHitHeal.targetScope` with `'all_allies'` (heals self + every living non-hostile ally within `rangeFt` — unlocks `rallying_strike`).
   - Add optional `targetCondition: DnD35ModifierTagConditionSchema.optional()` on `onHitHeal` (checked against target tags + relational tags).
   - Add optional `fullHealSpellRestoration: z.object({ hpPerCharacterLevel: z.number().int().default(10), maxHealCap: z.number().int().default(150), cureConditionIds: z.array(z.string()).default(['blinded', 'confused', 'dazed', 'dazzled', 'deafened', 'diseased', 'exhausted', 'fatigued', 'feebleminded', 'insane', 'nauseated', 'sickened', 'stunned', 'poisoned']), cureAbilityDamage: z.boolean().default(true) }).optional()`: heals `Math.min(maxHealCap, characterLevel * hpPerCharacterLevel)`, cures listed conditions/ability damage via existing restoration helpers. Unlocks `strike_of_righteous_vitality`.

---

### Cluster C2 — Action-Budget Suppression, Per-Weapon Extra Attacks, Rend Fix & Take-11 SPOC
1. **`suppress_move_action` & `suppress_standard_action` (`protocol_keys.constants.ts`, `action_economy.ts`, `action_budget_hydration.ts`)**:
   - Add `SuppressMoveAction: 'suppress_move_action'` and `SuppressStandardAction: 'suppress_standard_action'` to `DND35E_RULE_KEY`.
   - In `createRoundActionBudget` & `hydrateEntityRoundActionBudget`:
     - If `suppressMoveAction === true`: set `moveRemaining = 0` (also prevents full-round actions that require standard+move).
     - If `suppressStandardAction === true`: set `standardRemaining = 0`.
   - Unlocks `overwhelming_mountain_strike` and `irresistible_mountain_strike`.
2. **Per-Weapon Full-BAB Extra Attacks (`protocol_keys.constants.ts`, `full_attack_sequence.ts`, `attack_routine.ts`)**:
   - Add `DND35E_STAT_TARGET.ExtraPerWeaponFullBabAttacks = 'extra_per_weapon_full_bab_attacks'`.
   - In `resolveActorAttackRoutine`, resolve `extraPerWeapon = resolveTypedModifiers(...)`:
     - Adds `extraPerWeapon` to `extraPrimaryFullBabAttacks`.
     - If `hasOffHand === true`, ALSO adds `extraPerWeapon` full-BAB off-hand strikes (`extraOffHandFullBabAttacks` in `buildFullAttackSequence`, using `options.totalBab + nonBabMod + twfOffHandPenalty`).
     - Total extra attacks naturally equal `extraPerWeapon` (1 weapon) or `2 * extraPerWeapon` (2 weapons) — giving `+1` / max `2` for `dancing_mongoose` and `+2` / max `4` for `raging_mongoose`!
3. **`rendProfile` Bug Fix (`src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts:717`)**:
   - Fix negative-Str bug when `rend.strMultiplier === 0`:
     ```ts
     const strBonus =
       rend.strMultiplier === 0 ? 0 : strMod > 0 ? dndFloor(strMod * rend.strMultiplier) : strMod;
     ```
   - Unlocks `girallon_windmill_flesh_rip` cleanly (paired with `initiationCondition: { selfTagsAll: ['wielding:two_weapons'] }`).
4. **Take-11 Unified SPOC (`src/rulesets/dnd35e/combat/roll_intervention.ts`, `combat_exchange_roll_phase.ts`, `saving_throw_resolver.ts`, `skills.ts`)**:
   - Extract `tryConsumeTakeElevenUse(state, actorId, statModifiers, selfTags): { state: GameState; used: boolean }` into `roll_intervention.ts` (consuming `DND35E_MANEUVER_KEY.TakeElevenReactionKey` against `DND35E_STAT_TARGET.TakeElevenUsesPerRound`).
   - Route `combat_exchange_roll_phase.ts` (attacks), `saving_throw_resolver.ts` (saves), and actor skill-check wrapper (`skill_verb_helpers.ts` / `maneuver_strike_unit.ts` pre-attack checks) through this SPOC. Unlocks full RAW `aura_of_perfect_order`.

---

### Cluster C3 — Stance Move-Cap, Turn-End Ally Drain, Shared-Hit Heal, Immortal Fortitude Polish & Reactive Hooks
1. **Movement-Ended Stances (`maneuver_system.types.ts`, `dnd35e_lifecycle_adapter.ts`)**:
   - Add optional `maxMoveFtBeforeEnd: z.number().int().nonnegative().optional()` on `DnD35ManeuverStanceProfileSchema`.
   - In `onDnD35eActorMovementStep`, compute step distance `stepFt = Math.max(Math.abs(toPos.x - fromPos.x), Math.abs(toPos.y - fromPos.y)) * 5` and cumulative round movement `Math.max(stepFt, moverBudget?.distanceMovedThisRoundFt ?? 0)`. If an active martial stance declares `maxMoveFtBeforeEnd` and movement exceeds it (including forced displacement!), automatically deactivate that stance from `TacticalDoctrineComponent.activeStanceGroups.martial_stance` and log `[Stance Ended]`.
   - Unlocks `stonefoot_stance` (polish), `roots_of_the_mountain`, `giants_stance`, `strength_of_stone`.
2. **End-of-Turn Ally Drain (`maneuver_system.types.ts`, `dnd35e_lifecycle_adapter.ts`)**:
   - Add optional `endOfTurnAllyDrain: z.object({ radiusFt: z.number().int().positive(), damagePerAlly: z.number().int().positive(), healPerAlly: z.number().int().positive(), damageType: DnD35DamageTypeSchema.default('untyped') }).optional()` on `DnD35ManeuverStanceProfileSchema`.
   - In `onDnD35eActorTurnEnd(state, entityId)`, for any active stance with `endOfTurnAllyDrain`, find all living non-hostile allies (`otherId !== entityId && !isHostile(state, entityId, otherId) && fighter.hp > 0`) within `radiusFt`, enqueue a real `DamageComponent` (`amount: damagePerAlly`, `sourceEntityId: entityId`, `damageType`) and run `processDnD35eDamage`, then heal `entityId` for `drainedCount * healPerAlly` via `applyDnD35eHealingToActor`. Per **Q3**, this can kill allies and triggers existing friendly-fire attitude/hostility shifts automatically! Unlocks `aura_of_tyranny`.
3. **Ally-Shared Target-Conditioned On-Hit Heal (`maneuver_system.types.ts`, `maneuver_healing.ts`, `combat_exchange_pipeline.ts`)**:
   - Extend `stanceProfile.onMeleeHitHeal` with optional `targetCondition: DnD35ModifierTagConditionSchema.optional()` and `sharedWithAlliesWithinFt: z.number().int().positive().optional()` (when either the stance bearer OR an ally within `sharedWithAlliesWithinFt` lands a melee hit against a target matching `targetCondition`, BOTH the stance bearer and the ally heal `healAmount` HP — or bearer heals when striking alone). Unlocks `aura_of_triumph`.
4. **Immortal Fortitude Polish (`maneuver_system.types.ts`, `lethal_interception.ts`)**:
   - Add optional `lethalSaveSurviveConfig: z.object({ triggerAtHpOrBelow: z.number().int().default(0), dcMode: z.enum(['damage', 'negative_hp']).default('negative_hp'), maxAttemptsBeforeEndStance: z.number().int().positive().optional() }).optional()` on `DnD35ManeuverStanceProfileSchema`.
   - Track attempt count on `dndData.stanceLethalSaveAttempts?: Readonly<Record<string, number>>` (cleared when stance is exited/re-entered). In `lethal_interception.ts`, when `lethal_save_survive_at_1hp` is active with `lethalSaveSurviveConfig`: trigger at `params.newHp <= config.triggerAtHpOrBelow`, roll Fort vs `DC = Math.max(1, -params.newHp)` (when `dcMode === 'negative_hp'`), survive at `1 HP` on success, and automatically deactivate the stance after `maxAttemptsBeforeEndStance` (`3`) attempts. Unlocks exact RAW `immortal_fortitude`.
5. **Nearby-Foe-Drop AoO, Speed-Capped Free Step & Drop Counter (`effect_system.types.ts`, `dnd35e.types.ts`, `stance_reactive_units.ts`, `dnd35e_combat_adapter.ts`, `maneuver_type_units.ts`)**:
   - Add `foesDroppedThisTurnCount?: number | undefined` on `DnD35ActionBudget` (incremented alongside `droppedFoeThisTurn: true` in `dnd35e_combat_adapter.ts:798`, plus `lastDroppedFoeEntityId?: EntityId`). Used by `fountain_of_blood` boost (`+1d6` to dropped foe + 30-ft Will DC `14 + Str + (count - 1)` shaken 1 min).
   - Extend `on_drop_foe_free_aoo` with optional `triggerRadiusFt: z.number().int().positive().optional()` and `triggerOnAnyAttackerDrop: z.boolean().default(false)`: in `dnd35e_combat_adapter.ts` when any foe drops to `<= -1 HP`, notify all living combatants within `triggerRadiusFt` holding this stance so they consume 1 AoO and strike a threatened foe. Unlocks `prey_on_the_weak`.
   - Add `on_melee_hit_free_step` reactive trigger unit in `stance_reactive_units.ts`: on successful melee hit, permits a 5-ft step (no AoO from struck foe) tracked in `actionBudget.freeStepsTakenFt` capped by `computeActorTacticalLandSpeedFt`. Unlocks `wolf_pack_tactics`.

---

### Cluster C4 — Reach-Scoped Passive Auras & AoO-Provocation Hooks
1. **Reach-Scoped Aura & Source-Excluded Attack Penalty (`effect_system.types.ts`, `dnd35e_passive_aura_helper.ts`, `combat_exchange_roll_phase.ts`)**:
   - Add optional `radiusMode: z.enum(['fixed', 'melee_reach']).default('fixed')` on `DnD35PassiveAuraSchema`. When `'melee_reach'`, `collectPassiveAuraContributions` checks `isTargetWithinMeleeReach(state, sourceId, entityId).inReach`.
   - Extend `excludeSourceActorFromTargetGrants` in `dnd35e_passive_aura_helper.ts` to also tag `attack` / `melee_attack` modifiers with `excludeSourceEntityId: sourceId`, and honor `m.excludeSourceEntityId !== defenderId` in `combat_exchange_roll_phase.ts` when summing attacker modifiers!
   - Unlocks `iron_guards_glare` (`-4` attack vs anyone other than stance bearer) and `roots_of_the_mountain` (`-10` Tumble in threatened space).
2. **`provokes_aoo_on_attack_other_than_source` (`protocol_keys.constants.ts`, `dnd35e_combat_adapter.ts`)**:
   - Add `DND35E_RULE_KEY.ProvokesAooOnAttackOtherThanSource = 'provokes_aoo_on_attack_other_than_source'`.
   - In `resolveDnD35eMeleeAttack` (before executing strikes), if the attacker has an active status effect granting this rule override with `sourceEntityId !== defenderId`, and `sourceEntityId` is alive, threatens `attackerId`, and has `canMakeAttackOfOpportunity`, immediately resolve an AoO from `sourceEntityId` against `attackerId`!
   - Unlocks `defensive_rebuke` (1-rd boost attaching an on-hit rider applying this 1-rd status to every foe hit).
3. **`thicket_of_blades` Withdraw Coverage (`dnd35e_lifecycle_adapter.ts`)**:
   - Confirm `FiveFootStepProvokesAoo` already fires for 5-ft steps (lines 937–964) and also fires when `displacementContext?.mode === 'withdraw'` (suppressing the normal safe-first-square Withdraw exemption).

---

### Cluster C5 — Shield Counter & Grapple/Constrict/Wolverine
1. **Shield-Bash Attack-Negating Counter (`maneuver_system.types.ts`, `maneuver_counter_registry.ts`, `maneuver_counter_units.ts`)**:
   - Extend `counter_melee_strike` (or add `shield_bash_negate` fields on `counter_melee_strike`): `requireShieldEquipped: z.boolean().default(false)`, `attackPenalty: z.number().int().default(0)`, `negatesTriggeringAttackOnHit: z.boolean().default(false)`.
   - Validates shield equipped (Rule #22), makes a melee shield bash at `attackPenalty` (`-2`), and sets `attackNegated: true` on hit! Unlocks `shield_counter`.
2. **Stance/Bundle Constrict (`maneuver_system.types.ts`, `grapple_resolver.ts`)**:
   - Add optional `constrictProfile: z.object({ damageDice: z.string(), strMultiplier: z.number().nonnegative().default(1.5), damageType: DnD35DamageTypeSchema.default('bludgeoning') }).optional()` on `DnD35ManeuverStanceProfileSchema`.
   - In `executeDnD35eGrappleAction` (`grapple_resolver.ts`), upon `opposedSuccess`, evaluate active martial stances for `constrictProfile`, roll `damageDice + dndFloor(strMod * strMultiplier)` bludgeoning damage, and apply via `DamageComponent` + `processDnD35eDamage`. Unlocks `crushing_weight_of_the_mountain`.
3. **Grapple Weapon & Penalty Overrides (`protocol_keys.constants.ts`, `condition_registry.ts`, `attack_routine.ts`)**:
   - Add `DND35E_RULE_KEY.IgnoreGrappledAttackPenalty = 'ignore_grappled_attack_penalty'` and `DND35E_RULE_KEY.GrappleAllowOneHandedWeapon = 'grapple_allow_one_handed_weapon'`.
   - Honor `ignore_grappled_attack_penalty` when building/applying `grappled` condition attack penalty (`-4` suppressed) and `grapple_allow_one_handed_weapon` when validating melee attacks while grappled. Unlocks `wolverine_stance` (paired with conditional `+4` damage when `selfTagsAll: ['condition:grappled']` and `targetSizeLargerThanSelf: true`).

---

### Cluster C6 — Charge Bull-Rush, Overrun, Trample & Quake AoE
1. **Bull-Rush Charge (`effect_system.types.ts`, `charge_resolver.ts`)**:
   - Extend `chargeProfile` with `bullRushOnly: z.boolean().default(false)`, `bullRushNoAoo: z.boolean().default(false)`, `bullRushDamageDice: z.string().optional()`, `bullRushDamageStrMult: z.number().nonnegative().default(1)`, `noFollowAfterPush: z.boolean().default(true)`.
   - In `charge_resolver.ts`, when `bullRushOnly` is true, skip movement AoOs if `bullRushNoAoo`, skip weapon attack, and invoke `resolveBullRushImpact` (`bull_rush_resolver.ts`); on Str-check win, deal `bullRushDamageDice + dndFloor(strMod * bullRushDamageStrMult)` bludgeoning damage and push defender back without following. Unlocks `charging_minotaur`.
2. **Live Overrun Boost (`maneuver_system.types.ts`, `maneuver_type_units.ts`)**:
   - Add optional `overrunBoostProfile: z.object({ strCheckBonus: z.number().int().default(4), provokesNoAoo: z.boolean().default(true), cannotBeKnockedProneOnFailure: z.boolean().default(true) }).optional()` on `DnD35ManeuverBoostProfileSchema`.
   - When initiated with a target (`boulder_roll`, `actionCost: 'full_round'`), executes `executeDnD35eCombatManeuverAction({ maneuver: 'overrun', overrides: { opposedBonus: 4, provokesAoO: false } })`, moving through target's square and knocking defender prone on win, never knocking initiator prone on fail. Unlocks `boulder_roll`.
3. **Trample Path-Move Strike (`maneuver_system.types.ts`, `maneuver_strike_unit.ts`)**:
   - Add optional `trampleMoveStrike: z.object({ maxSpeedMultiplier: z.number().positive().default(2), damageDice: z.string(), strMultiplier: z.number().nonnegative().default(1.5), damageType: DnD35DamageTypeSchema.default('bludgeoning'), saveType: DnD35SaveTypeSchema.default('ref'), saveDcAbility: z.enum(['str', 'dex']).default('str'), maxTargetSizeRelative: z.enum(['same_or_smaller', 'smaller']).default('same_or_smaller') }).optional()` on `DnD35ManeuverStrikeProfileSchema`.
   - Walks actor toward `targetPos` (up to `2×` land speed), passing through and trampling each distinct hostile of `size <= self` once per round for `2d6 + 1.5× Str` bludgeoning (Ref DC `10 + level + Str` half). Unlocks `mountain_avalanche`.
4. **Knockback-Prone with Dice Squares & Size DC Mod (`effect_system.types.ts`, `strike_declarative_rider_apply.ts`)**:
   - Extend `knockback_on_hit` with `pushDistanceDice: z.string().optional()` (rolled squares × 5 ft), `applyProneOnFail: z.boolean().default(false)`, `relativeSizeSaveMod: z.number().int().default(0)` (`-2` smaller / `+2` larger), `provokesNoAoo: z.boolean().default(true)`. Unlocks `colossus_strike`.
5. **Ground-Quake AoE Extensions (`maneuver_system.types.ts`, `maneuver_strike_modes.ts`)**:
   - Add optional `aoeIgnoreWalls: z.boolean().default(false)`, `aoeIncludeAllies: z.boolean().default(false)`, `aoeTargetCondition: DnD35ModifierTagConditionSchema.optional()` on `DnD35ManeuverStrikeProfileSchema`. Unlocks `earthstrike_quake` (20-ft self-centered burst, ignores walls, hits grounded allies & foes, Ref `18+Str` or prone).

---

### Cluster C7 — Jump Boost Movement & Aerial Strike Extensions
1. **Swift Jump Movement Boost (`maneuver_system.types.ts`, `maneuver_type_units.ts`)**:
   - Add optional `jumpBoostMove: z.object({ provokesAoo: z.boolean().default(true) }).optional()` on `DnD35ManeuverBoostProfileSchema`.
   - Rolls a Jump skill check (honoring `always_running_jump` from `leaping_dragon_stance`!), computes horizontal jump distance (`Math.max(5, Math.floor(jumpTotal / 5) * 5)` ft — halved if not running and lacking `always_running_jump`), and displaces actor toward `targetPos` up to that distance (provoking AoOs if `provokesAoo`). Unlocks `sudden_leap`.
2. **`always_running_jump` Rule Override (`protocol_keys.constants.ts`, `skills/specialized_skill_checks.ts`)**:
   - Add `DND35E_RULE_KEY.AlwaysRunningJump = 'always_running_jump'` so Jump distance calculations treat every jump as having a 20-ft running start. Unlocks `leaping_dragon_stance` (+10 enhancement `skill:jump` + `always_running_jump`).
3. **`preAttackSkillCheck` Aerial Strike Extensions (`maneuver_system.types.ts`, `maneuver_strike_unit.ts`, `combat_exchange_roll_phase.ts`)**:
   - Extend `preAttackSkillCheck` with:
     - `onSuccessCritConfirmBonus: z.number().int().optional()` (`claw_at_the_moon`: `+4` crit confirm)
     - `onSuccessLandAdjacentToTargetMaxFt: z.number().int().positive().optional()` (`death_from_above`: leap over target, land adjacent within 20 ft of start, target flat-footed, `+4d6`)
     - `jumpOverTarget: z.boolean().optional()` (`swooping_dragon_strike`: Jump check clears target height; success → no AoO, target loses Dex to AC, `+10d6`, Fort `DC = Jump roll` or stunned 1 rd; fail → land adjacent provoking AoO + normal attack)

---

### Cluster C8 — Shared-Square Occupancy (`wolf_climbs_the_mountain`)
1. **Underfoot Occupancy Strike Mode (`maneuver_system.types.ts`, `maneuver_strike_unit.ts`, `dnd35e_combat_adapter.ts`, `dnd35e_lifecycle_adapter.ts`)**:
   - Add `occupyLargerTargetSquare: z.boolean().default(false)` on `DnD35ManeuverStrikeProfileSchema`.
   - Validate step: target must satisfy `targetSizeLargerThanSelf` (`targetCondition`).
   - Execute step: displaces initiator into target's footprint without provoking AoO, applies a timed status effect carrying `sharedSquareAnchorEntityId: targetId` + `grantedTags: ['status:shared_square_cover']` (providing `+4` cover AC against all attacks including `targetId` in `combat_exchange_roll_phase.ts`), and resolves the `+5d6` melee strike.
   - Lifecycle step (`onDnD35eActorMovementStep`): whenever an actor moves who is the `sharedSquareAnchorEntityId` of any living occupant, trigger an AoO from the occupant against the host and clear the shared-square status (leaving the occupant behind in the vacated square per RAW!). Unlocks `wolf_climbs_the_mountain`.

---

## 2. SPOC & Reuse Table (SPOC-First Ordering)

| Step | Operation / Concern | Canonical SPOC Unit | Call Sites Routed Through It | Duplication Prevented |
| :-: | --- | --- | --- | --- |
| **1** | Full-HP status pruning & shared-square occupancy | **Extend** `ActiveStatusEffect` (`actor_components.types.ts`) + `evaluateFootprintOccupancy` (`movement_footprint.ts`) + `applyDnD35eHealingToActor` (`maneuver_healing.ts`) | `bonecrusher`, `wolf_climbs_the_mountain`, future grievous wounds / underfoot feats | Zero ad-hoc occupancy bypasses or duplicate HP-clear hooks |
| **2** | Relational alignment diffing (`relation:alignment_differs`) | **Extend** `buildCasterTargetRelationalTags` (`spell_cast_helpers.ts`) | `crusaders_strike`, `revitalizing_strike`, `rallying_strike`, `castigating_strike`, `strike_of_righteous_vitality`, future alignment-gated spells | One canonical alignment-axis comparison (unaligned → Neutral) |
| **3** | Action-budget suppression & per-weapon extra attacks | **Extend** `action_budget_hydration.ts` + `attack_routine.ts` + `full_attack_sequence.ts` | `overwhelming_mountain_strike`, `irresistible_mountain_strike`, `dancing_mongoose`, `raging_mongoose` | Automatically propagates to hotbar, Turn-Based, and RTwP |
| **4** | Take-11 across attacks, saves, skills | **Extract** `tryConsumeTakeElevenUse` (`roll_intervention.ts`) | `combat_exchange_roll_phase.ts`, `saving_throw_resolver.ts`, `maneuver_strike_unit.ts` / `skill_verb_helpers.ts` | Single per-round counter shared across all 3 d20 roll types |
| **5** | Stance move-cap, turn-end drain, Immortal Fortitude & reactive hooks | **Extend** `dnd35e_lifecycle_adapter.ts`, `lethal_interception.ts`, `stance_reactive_units.ts`, `maneuver_healing.ts` | 4 Stone Dragon stances, `aura_of_tyranny`, `aura_of_triumph`, `immortal_fortitude`, `prey_on_the_weak`, `wolf_pack_tactics`, `fountain_of_blood` | Zero duplicate movement or turn-end tickers |
| **6** | Reach-scoped auras, AoO-provoke debuff, Shield Counter & Grapple Constrict | **Extend** `dnd35e_passive_aura_helper.ts`, `dnd35e_combat_adapter.ts`, `maneuver_counter_registry.ts`, `grapple_resolver.ts` | `iron_guards_glare`, `roots_of_the_mountain`, `defensive_rebuke`, `thicket_of_blades`, `shield_counter`, `crushing_weight_of_the_mountain`, `wolverine_stance` | Reuses existing passive aura WeakMap cache & grapple pipeline |
| **7** | Charge Bull-Rush, Overrun, Trample, Jump Move & Aerial Strikes | **Extend** `charge_resolver.ts`, `maneuver_type_units.ts`, `maneuver_strike_unit.ts`, `maneuver_strike_modes.ts`, `strike_declarative_rider_apply.ts` | `charging_minotaur`, `boulder_roll`, `mountain_avalanche`, `colossus_strike`, `earthstrike_quake`, `sudden_leap`, `claw_at_the_moon`, `death_from_above`, `swooping_dragon_strike`, `wolf_climbs_the_mountain` | Composes onto `resolveBullRushImpact` & `COMBAT_MANEUVER_UNITS.overrun` |
| **8** | 63 new Tier 3 JSONs + 5 existing polishes + registry & parity | `public/data/rulesets/dnd35e/maneuvers/*.json` + `system_content_maneuver_ids.ts` | `145` → `208` complete Tome of Battle registry | 100% data-driven content |

---

## 3. Declarative Purity, Generic Mechanism & Canonical Schema Audit

| Behavior | Rejected Specific Branch / Shortcut | Chosen Generic / Polymorphic / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | :-: |
| Devoted Spirit differing-alignment heal/castigate | `if (maneuverId === 'crusaders_strike')` | `relation:alignment_differs` emitted by `buildCasterTargetRelationalTags` + `targetCondition` | ✅ Yes |
| Stone Dragon `> 5 ft` ends stance | `if (discipline === 'stone_dragon')` | `stanceProfile.maxMoveFtBeforeEnd: 5` enforced in `onDnD35eActorMovementStep` | ✅ Yes |
| Greater Divine Surge Con sacrifice | Hardcoded Con-drain prompt for one ID | `strikeProfile.voluntaryConSacrifice` + `TacticalDoctrineComponent.settings[settingKey]` | ✅ Yes |
| Aura of Tyranny ally drain | Hardcoded `aura_of_tyranny` check in turn end | `stanceProfile.endOfTurnAllyDrain` dispatching through `DamageComponent` + `processDnD35eDamage` | ✅ Yes |
| Iron Guard's Glare `-4` vs allies | Custom aura loop | `passiveAura.radiusMode: 'melee_reach'` + `excludeSourceActorFromTargetGrants: true` | ✅ Yes |
| Dancing/Raging Mongoose per-weapon attacks | `if (boostId === 'raging_mongoose')` | `StatModifier` `targetStat: 'extra_per_weapon_full_bab_attacks'` (`+1` / `+2`) | ✅ Yes |
| Bonecrusher crit-confirm until full HP | Custom debuff ID check in healing | `target_grants_attacker_crit_confirm_bonus` + `ActiveStatusEffect.clearOnFullHp: true` | ✅ Yes |
| Wolf Climbs the Mountain underfoot cover | Custom position hack | `occupyLargerTargetSquare` + `ActiveStatusEffect.sharedSquareAnchorEntityId` | ✅ Yes |
| Overwhelming/Irresistible Mountain action denial | Ad-hoc skip-action flag | `DND35E_RULE_KEY.SuppressMoveAction` / `SuppressStandardAction` in `action_budget_hydration.ts` | ✅ Yes |

- **Hot-Loop Discipline:** Zero uncached Zod `.parse()` in combat, DAG, movement, or render loops; `passiveAura` continues using `WeakMap` caching in `dnd35e_passive_aura_helper.ts` (`computePassiveAuraSourcesCacheSignature` already includes actor positions, which covers `melee_reach` auras!).

---

## 4. Cascading Effects & Dependency Check (`lint:arch` Safe)

- **Downward Dependency Verification:**
  - `src/types/components/actor_components.types.ts` (Tier 1 Types) ← imported by `src/systems/movement_footprint.ts` & `src/rulesets/dnd35e/...` (strictly acyclic).
  - `src/rulesets/dnd35e/combat/roll_intervention.ts` (leaf combat helper) ← imported by `combat_exchange_roll_phase.ts`, `saving_throw_resolver.ts`, `skill_verb_helpers.ts` (strictly acyclic — `saving_throw_resolver.ts` already imports `roll_intervention.ts` at line 55!).
  - `src/rulesets/dnd35e/magic/spell_cast_helpers.ts` (`buildCasterTargetRelationalTags`): check if `maneuver_strike_unit.ts` can import it without cycle; if `spell_cast_helpers.ts` pulls in combat modules, extract `computeAlignmentRelationalTags(casterDnd, targetDnd)` into a tiny leaf helper or `semantic_tags_context.ts` so BOTH `spell_cast_helpers.ts` and `maneuver_strike_unit.ts` call it with zero cycles! *(Resolved in §6.2 below!)*
- **Existing Test Audits Identified Before Coding:**
  - `tests/dnd35e/combat/tome_of_battle_maneuvers.test.ts:673` (`revitalizing_strike`): Crusader is Lawful Good; default foe is Neutral → `LG != TN` → `relation:alignment_differs` is **true** (zero regression!).
  - `tests/dnd35e/m245_skills_subsystems_parity.test.ts:349` (`stonefoot_stance`): Stationary test (`0 ft` moved) → `maxMoveFtBeforeEnd: 5` causes zero regression!
  - `tests/dnd35e/m245_skills_subsystems_parity.test.ts:462` (`wolf_fang_strike`): Explicitly asserts `wolf_fang_strike` is blocked without two weapons → keep existing `wielding:two_weapons` requirement intact so this test remains green, while ensuring the 2nd strike stops if the 1st drops the foe to `<= -1 HP`!
- **Parity & Baseline Sync:**
  - Register all 63 new IDs alphabetically in `src/rulesets/dnd35e/system_content_maneuver_ids.ts` (`145` → `208`).
  - Update `tests/dnd35e/content_parity_baseline.json` / `audit_content_parity.test.ts` count (`1,966` → `2,029`) and `docs/MILESTONES.md` (`255.1b` marked 100% complete at 208/208).
  - Run `bun scripts/map-codebase.ts` if any new `.ts` file is added (otherwise verify 0 SSOT parity errors).

---

## 5. Authentic Live-Pipeline Test Strategy

Create **`tests/dnd35e/combat/tob_batch3_brute_devotion.test.ts`** using real `applyCharacterCreationToPlayer`, chronological `applyLevelUpToActor` (Crusader / Warblade / Swordsage), real equipped weapons/shields, and live hooks (`executeDnD35eManeuverInitiation`, `resolveDnD35eMeleeAttack`, `onDnD35eActorMovementStep`, `onDnD35eActorTurnEnd`, `executeDnD35eGrappleAction`, `applyDnD35eHealingToActor`, `resolveActorSavingThrow`), verifying every cluster end-to-end:

1. **Registry Integrity & 208/208 Coverage:** All 208 maneuvers load cleanly through `loadCampaign`, pass Zod validation & `dnd35e_validator`, and every Stone Dragon entry carries `terrain:solid_ground`.
2. **Cluster C1 (Alignment, Conditional Charges, Riders & Healing):**
   - `crusaders_strike` / `rallying_strike` / `castigating_strike` / `strike_of_righteous_vitality` enforce `relation:alignment_differs` (LG vs TN passes; TN vs TN blocks healing/aligned burst), `rallying_strike` heals all allies within 30 ft, `strike_of_righteous_vitality` restores `10 HP/level (max 150)` + clears conditions/ability dmg.
   - `doom_charge` / `law_bearer` / `radiant_charge` / `tide_of_chaos` apply bonus dice & post-hit defense only against opposing alignment.
   - `divine_surge_greater` reads tactical dial Con sacrifice (`0` base `+6d8`; `3` Con → `+3` atk, `+12d8` total extra dmg, `3` Con dmg, flat-footed even on miss).
   - `daunting_strike` (`DC = damage dealt`), `bonecrusher` (`+10` crit confirm cleared upon healing to full HP), `bonesplitting_strike` / `mountain_tombstone_strike` (no-save Con dmg), `hamstring_attack` (Fort half on BOTH Dex dmg & speed penalty), `entangling_blade` (`-20 ft` speed + airborne fall), `stone_vise` / `crushing_vise` (`immobilized`), `flesh_ripper` (crit-multiplier duration), `feral_death_blow` (Fort fail → `-10 HP`; Fort save → `+20d6`; crit-immune immune to death).
3. **Cluster C2 (Action Suppression, Mongoose Extra Attacks, Rend Fix & Take-11):**
   - `overwhelming_mountain_strike` zeroes `moveRemaining`; `irresistible_mountain_strike` zeroes `standardRemaining`.
   - `dancing_mongoose` (+1/weapon: +1 single, +2 TWF) & `raging_mongoose` (+2/weapon: +2 single, +4 TWF).
   - `girallon_windmill_flesh_rip` deals `8d6` on 2 hits and does NOT subtract negative Str mod when `strMod < 0`.
   - `aura_of_perfect_order` takes 11 once/round on attacks, saves, OR skill checks (and cannot be used twice in the same round).
4. **Cluster C3 (Move-Cap Stances, Aura of Tyranny, Aura of Triumph, Immortal Fortitude & Tiger Claw Hooks):**
   - Moving `> 5 ft` ends `stonefoot_stance` / `roots_of_the_mountain` / `giants_stance` / `strength_of_stone`; `5 ft` step preserves them.
   - `aura_of_tyranny` deals 2 real damage to adjacent allies on `onDnD35eActorTurnEnd`, heals initiator `1 HP/ally`, CAN kill a 2-HP ally, and stops targeting an ally that turns hostile.
   - `aura_of_triumph` heals both initiator and ally within 10 ft for `4 HP` on melee hit vs Evil foe.
   - `immortal_fortitude` triggers at `<= 0 HP` with `DC = |neg HP|`, restores to `1 HP` on Fort pass, and auto-ends stance after 3 attempts.
   - `prey_on_the_weak` triggers AoO when an ALLY drops a foe within 10 ft; `fountain_of_blood` scales DC by `foesDroppedThisTurnCount`; `wolf_pack_tactics` grants speed-capped 5-ft steps on hit.
5. **Cluster C4 & C5 (Threatened Auras, Defensive Rebuke, Shield Counter, Constrict & Wolverine):**
   - `iron_guards_glare` imposes `-4` attack vs allies (NOT vs stance bearer); `roots_of_the_mountain` imposes `-10` Tumble in reach + `DR 2/-`.
   - `defensive_rebuke` provokes AoO from initiator when struck foe melee-attacks another ally; `thicket_of_blades` provokes on 5-ft step & Withdraw.
   - `shield_counter` requires shield, attacks at `-2`, and negates incoming attack on hit; `shield_block` adds `shield + 4` AC to adjacent ally.
   - `crushing_weight_of_the_mountain` deals `2d6 + 1.5× Str` constrict on grapple success; `wolverine_stance` suppresses `-4` grappled attack penalty and grants `+4` dmg vs larger grappler.
6. **Cluster C6, C7 & C8 (Bull-Rush Charge, Overrun, Trample, Quake, Jump & Underfoot):**
   - `charging_minotaur` charges & bull-rushes for `2d6 + Str` without AoO; `boulder_roll` executes Overrun (`+4` Str, no AoO, never knocked prone); `mountain_avalanche` tramples smaller/same-size foes along 2× path; `colossus_strike` hurls `1d4` squares + prone; `earthstrike_quake` hits grounded allies & foes ignoring walls.
   - `sudden_leap` moves by Jump distance as swift action (`leaping_dragon_stance` adds +10 & running jump); `claw_at_the_moon` (`+4` crit confirm), `death_from_above` (leap + adjacent landing), `swooping_dragon_strike` (`DC = Jump roll` stun).
   - `wolf_climbs_the_mountain` enters larger foe's square (no AoO), deals `+5d6`, grants `+4` cover AC against all incl. host, and provokes AoO + clears anchor when host moves away.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **Preventing `lint:arch` Cycles on Alignment Relational Tags:**
   - *Trap:* Importing `buildCasterTargetRelationalTags` from `magic/spell_cast_helpers.ts` inside `combat/maneuver_strike_unit.ts` could create a `combat ↔ magic` cycle.
   - *Resolution:* Place a pure, zero-dependency helper `buildAlignmentRelationalTags(actorA, actorB)` in `src/rulesets/dnd35e/semantic_tags_context.ts` (already imported by both `combat/` and `magic/`), and call it from BOTH `spell_cast_helpers.ts` (`buildCasterTargetRelationalTags`) and `maneuver_strike_unit.ts` / `combat_exchange_roll_phase.ts`.
2. **Preventing `aura_of_tyranny` Double-Kill or Unattributed Damage:**
   - *Trap:* Directly subtracting `fighter.hp -= 2` would bypass DR, lethal interception (*Immortal Fortitude*), and friendly-fire provocation/hostility systems!
   - *Resolution:* Enqueue a genuine `DamageComponent` (`sourceEntityId: entityId`, `damageType: 'untyped'`, `amount: 2`) and invoke `processDnD35eDamage`, letting existing lethality, vitality, and NPC friendly-fire provocation systems handle the consequences naturally.
3. **Preventing `melee_reach` Passive Aura Stale DAG Cache:**
   - *Trap:* If a stance bearer equips a reach weapon (changing melee reach from 5 ft → 10 ft) without moving, `computePassiveAuraSourcesCacheSignature` must invalidate cached passive aura contributions.
   - *Resolution:* Include `equippedItemRefs` / reach-signature (or active weapon ID) in `computePassiveAuraSourcesCacheSignature` when any source aura has `radiusMode === 'melee_reach'`.
4. **`wolf_climbs_the_mountain` Host Death / Teleport Cleanup:**
   - *Trap:* If the larger host creature dies or teleports while an actor holds `sharedSquareAnchorEntityId: hostId`, leaving the status dangling would grant permanent `+4` cover AC in an empty square.
   - *Resolution:* In `onDnD35eActorMovementStep` (including teleport) AND in `combat_exchange_roll_phase.ts` cover check, verify the host is still alive (`hp > 0`, no `Death` component) and still overlapping the occupant's footprint (`computeFootprintDistanceTiles === 0`); if not, treat cover as inactive and prune the stale shared-square status.
5. **Keeping File Sizes Clean (<250–350 lines where splitting helps):**
   - *Trap:* `maneuver_strike_unit.ts`, `strike_declarative_rider_apply.ts`, and `maneuver_type_units.ts` are already sizable from Batches 1 & 2.
   - *Resolution:* Keep new multi-step movement strike helpers (`trampleMoveStrike`, `occupyLargerTargetSquare`, `jumpBoostMove`, `overrunBoostProfile`) cleanly modularized in a focused leaf helper `src/rulesets/dnd35e/combat/maneuver_movement_helpers.ts` (and register it in `docs/ssot/ssot_cartridge.json` + regenerate `docs/SSOT_*.md` in Phase 4) so existing files stay readable and maintainable.
