# Phase 2 Implementation Plan — Milestone 220: Cartridge Combat, Action-Economy, Maneuver Picker & Companion/Mount Spine

**Status:** Consolidated Multi-Pass Implementation Plan (Awaiting User Approval Gate)  
**Scope:** `docs/MILESTONES.md` Milestone 220 (`Tasks 220.1–220.6`) · `docs/dnd35e/GAP_BACKLOG.md` **Batches 1, 2 & 10** (`65 / 65` Cartridge Gaps + Console Family Promotion `command-authority-and-gambit-control`) + **Task 220.4** Unified Maneuver-Granting Feat Picker (`Martial Study` / `Martial Stance`) & Multiclass Initiator Awareness.

---

## 1. Re-Evaluating Generalizations Against Concrete Design

With concrete TypeScript interfaces, Zod schemas, and call flows designed below, we re-evaluate each Console vs. Cartridge boundary from Phase 1:

1. **Mounted Coupling & Spatial Footprint (`ControllerLinkComponent` + `ride_mount_resolver.ts`):**
   - *Concrete Decision:* Keep Tier 1 `ControllerLinkComponent` (`src/types/components/companion.component.ts`) purely data-serializable (`mountedOnId?: EntityId`, `riderId?: EntityId`, `mountCoverActive?: boolean`, `mountMovedDistanceFtThisRound?: number`, `mountedCombatNegationUsedThisRound?: boolean`, `temporaryTricks?: ReadonlyArray<TemporaryTrickGrant>`). Keep all d20 Ride checks, ACP application, lance multipliers, and *Mounted Combat* reactive attack negation inside Tier 2 `src/rulesets/dnd35e/ride_mount_resolver.ts` and `combat_exchange_pipeline.ts`.
   - *Reuse Contract:* Any ruleset can inspect `ControllerLinkComponent.mountedOnId` / `riderId` for parent-child position syncing and chunk sleep/wake traversal.
   - *Explicit Non-Goal:* Do not embed D&D 3.5e saddle bonuses or Ride DCs into `src/systems/spatial/`.

2. **Ranged Attack Pipeline (`combat_exchange_pipeline.ts` + `dnd35e_combat_adapter.ts`):**
   - *Concrete Decision:* Extend `executeCombatStrikeExchange` and `resolveAttackRoll` with an explicit `attackMode: 'melee' | 'ranged'` branch and a canonical entry point `resolveDnD35eRangedAttack` in `dnd35e_combat_adapter.ts` consuming Tier 1 grid distance, intervening-actor soft cover raycast, and `InventoryComponent` stack decrement.
   - *Reuse Contract:* Shares 100% of critical confirmation, concealment, DR, fortification, reroll, and on-hit weapon rider resolution with melee strikes.
   - *Explicit Non-Goal:* Never create a duplicate `ranged_exchange_pipeline.ts` file.

3. **AoE Emanations (`aoe_rest.ts` + `ActiveZonesComponent`):**
   - *Concrete Decision:* Extend `DnD35AoEShape` with `'emanation'`, compute origin-centered radius squares with line-of-effect verification in `computeAoEAffectedSquares`, and persist mobile/stationary emanations via Tier 1 `ActiveZonesComponent` (`anchorEntityId` set when mobile).
   - *Reuse Contract:* Initial cast preview, initial resolution, and subsequent turn/movement zone ticks evaluate the exact same square mask and line-of-effect helper.

4. **Command Authority & Leadership Tier 3 Migration (`loader.ts` + `command_authority.json` + `leadership.json`):**
   - *Concrete Decision:* Evict `DND35E_COMMAND_AUTHORITY_MATRIX` and `DMG_LEADERSHIP_TABLE` from `leadership.constants.ts` into Tier 3 `/public/data/rulesets/dnd35e/command_authority.json` and `/public/data/rulesets/dnd35e/leadership.json`, validated at load time by `src/core/loader.ts`.

---

## 2. SPOC & Reuse Table (Including Step-1 Foundation & Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented (Old-Brain Eviction) |
| --- | --- | --- | --- |
| **Canonical Action Taxonomy & Action-Point Turn Gating** | **Extend** `src/rulesets/dnd35e/action_economy.ts` (`executeDnD35eCanonicalAction`, `spendActorActionPointForD20Roll`) & `dnd35e_turn_budget.ts` (`actionPointSpentThisRound`) | `dnd35e_combat_adapter.ts`, AI action dispatch, skill/maneuver/item/mount actions, `action_points.ts` | Prevents ad-hoc budget mutations and enforces 1/round action point spend across attacks, saves, skills, and maneuvers. |
| **Ranged Attacks, Miss Rerolls, Take-10 & Weapon Strike Riders** | **Extend** `src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts`, `attack_roll.ts`, `attack_resolver.ts`, `full_attack_sequence.ts`, `dnd35e_combat_adapter.ts` (`resolveDnD35eRangedAttack`) | All melee & ranged attacks, full-attack sequences, AoO strikes, charge strikes, spring attacks | Prevents a separate ranged combat pipeline or per-feat strike resolvers. |
| **Live Combat Maneuver Orchestration** | **Extend** `src/rulesets/dnd35e/combat/maneuvers_conditions.ts` (`executeDnD35eCombatManeuverAction`) & `bull_rush_resolver.ts` | `trip`, `grapple`, `bull_rush`, `shove`, `disarm`, `sunder`, `overrun`, `feint` callers | Consolidates action cost, reach, AoO provocation, touch attack, opposed check, displacement/condition mutation, follow-up attack, and failure rollback into one orchestrator. |
| **AoE Emanation Geometry & Persistent Aura Zones** | **Extend** `src/rulesets/dnd35e/aoe_rest.ts` (`computeAoEAffectedSquares`) & `spell_cast_resolver.ts` (`executeDnD35eSpellCast`) | Spell targeting preview, initial cast resolution, `ActiveZonesComponent` mobile/stationary zone creation | Ensures preview and live execution share one geometry + line-of-effect SPOC. |
| **Charge Profiles, Single-Turn Charge Paths & Spring Attack** | **Extend** `src/rulesets/dnd35e/combat/charge_resolver.ts` (`validateChargeLine`, `executeDnD35eChargeAction`, `executeDnD35eSpringAttackFlow`) | Standard charge, *Reckless Charge*, *Power Lunge*, *Twisting Charge* / *Fleet of Foot* (1-turn charge), *Spring Attack*, *Bounding Assault*, *Rapid Blitz* | Evicts fixed `+2/-2` and 0-turn assumptions in `charge_resolver.ts`. |
| **Reaction Redirection & AoO Pushback / Movement Halt** | **Extend** `src/rulesets/dnd35e/action_economy_reactions.ts` (`resolveImmediateDefenseReaction`, `resolveAoOPushbackOrHalt`) | `reaction.system.ts`, `combat_exchange_pipeline.ts`, movement AoO triggers | Routes target-redirection reactions (*Shield Block* / *Dutiful Guardian*) and AoO pushback (*Knockback* / *Stand Still*) through the reaction SPOC. |
| **Generic Creature Special Attacks, Breath Cooldown/Shape & Stunning Fist Pool** | **Extend** `src/rulesets/dnd35e/combat/breath_weapon_resolver.ts` & `pool_ability_resolver.ts` (`executeDnD35eSpecialAttackUnit`, `activateStunningFistStrike`) | Breath weapons, metabreath *Shape Breath* / *Recover Breath*, gaze, aura, ranged creature special attacks, *Stunning Fist* & monk pool spenders | Consolidates creature special attacks and daily pool spenders under `breath_weapon_resolver.ts` & `pool_ability_resolver.ts`. |
| **Movement-Mode Speeds, Reach, Gravity & Conditional Dodge AC** | **Extend** `src/rulesets/dnd35e/dag_resolver.ts`, `footprint_resolver.ts`, `invariant_scaling.ts`, `dnd35e_dag_adapter.ts`, `skills.ts` | `speed:fly/swim/climb/burrow/land` DAG resolution, `min_movement_speed` prerequisite evaluator, `natural_weapon_reach`, `carrying_capacity_multiplier`, `gravity:*` & `mounted:true` tags, `designatedOpponent` Dodge AC | Routes all speed, reach, encumbrance, gravity, and designated-opponent AC shifts through the 18-type stacking engine. |
| **Multiclass Initiator Level & Unified Maneuver Feat Picker (`Task 220.4`)** | **Extend** `src/rulesets/dnd35e/combat/initiator.ts` (`computeClassInitiatorLevel`, `syncActorTacticalDecksAndDelayedBuffer`), `DnD35eSharedManeuversStep.tsx`, `DnD35eSharedFeatsStep.tsx`, `DnD35eCharBuilderModal.tsx`, `DnD35eLevelUpModal.tsx` | Character creation, chronological level-up, *Martial Study* & *Martial Stance* selection, tactical deck hydration | **Old-Brain Eviction:** Removes the flat inline `<Select>` dropdown for `targetCategory === 'maneuver' | 'stance'` in `DnD35eSharedFeatsStep.tsx` and replaces summed initiator levels with ToB p. 39 per-class IL + per-class deck bindings. |
| **Tier 3 Command Authority, Leadership, Companions, Handle Animal, Wild Empathy & Ride (`Tasks 220.5–220.6`)** | **Extend** `src/core/loader.ts`, `companions.ts`, `handle_animal_resolver.ts`, `ride_mount_resolver.ts`, `leadership_resolver.ts`, `command_authority.ts`, `lifecycle_resolver.ts` | Companion/familiar/psicrystal/mount/cohort acquisition, Handle Animal training & tricks, Wild Empathy, Ride tasks & mounted combat, teamwork benefits, rally & crew command | **Old-Brain Eviction:** Evicts hardcoded `DND35E_COMMAND_AUTHORITY_MATRIX` and `DMG_LEADERSHIP_TABLE` from `leadership.constants.ts`, evicts `if (taskId === ...)` branches from `ride_mount_resolver.ts`, and evicts hardcoded `'druid' | 'ranger'` checks from `handle_animal_resolver.ts` & `STARTER_CLASS_COMPANION_TRICKS` from `companions.ts`. |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| **Ranged Weapon Increment, Projectile/Thrown & Composite STR Rating** | Hardcoding bow/crossbow item IDs in `attack_roll.ts` | Weapon item JSON fields (`rangeIncrementFt`, `rangedCategory: 'thrown' \| 'projectile'`, `ammunitionType`, `maxStrengthBonus`, `returning`) + feat modifiers (`ignoreFiringIntoMeleePenalty`, `ignoreSoftCover`, `pointBlankBonus`) | **Yes** |
| **Charge Bonus Profiles & 90-Degree Turn Allowance** | `if (hasFeat('reckless_charge'))` or `if (hasFeat('fleet_of_foot'))` | Declarative `chargeProfile` (`attackBonusDelta`, `acPenaltyDelta`, `strDamageMultiplier`, `maxTurns`) in `DnD35EffectBundleSchema` / rule overrides | **Yes** |
| **Creature Special Attacks (Breath, Gaze, Aura, Ranged)** | Dedicated `.ts` functions per monster ability | `specialAttacks: z.array(DnD35SpecialAttackDescriptorSchema)` on `DnD35EffectBundleSchema` | **Yes** |
| **Movement-Mode Speeds & Prerequisites** | Separate custom fields for fly/swim/climb speed | Canonical modifier target keys `'speed:land' \| 'speed:fly' \| 'speed:swim' \| 'speed:climb' \| 'speed:burrow'` + AST node `{ type: 'min_movement_speed', mode, minSpeedFt }` | **Yes** |
| **Designated-Opponent Conditional Dodge AC** | `if (featId === 'dodge')` in AC resolver | `designatedOpponent?: boolean` on `DnD35ModifierTagConditionSchema` checked against `designatedOpponentIds` on actor tactical state | **Yes** |
| **Weapon Strike Riders (Crit Save, Delayed Save, Encounter State, Aligned, Extra Attack, Sustained, DR Bypass)** | Content-ID switches inside `combat_exchange_pipeline.ts` | Declarative `weaponStrikeRiders: z.array(DnD35WeaponStrikeRiderSchema)` on `DnD35EffectBundleSchema` | **Yes** |
| **Maneuver-Granting Feats (`Martial Study` / `Martial Stance`)** | Checking `feat.id === 'martial_study'` in UI or builder | Inspecting declarative `feat.grantsManeuverSelection` metadata in `DnD35eSharedFeatsStep.tsx`, builder modals, and `initiator.ts` | **Yes** |
| **Command Authority, Leadership Table & Ride Task Rules** | Hardcoded TypeScript tables (`DND35E_COMMAND_AUTHORITY_MATRIX`, `DMG_LEADERSHIP_TABLE`) and `if (taskId === ...)` branches | Tier 3 `/public/data/rulesets/dnd35e/command_authority.json` (with declarative `MountRideTaskDefinition` flags) and `/public/data/rulesets/dnd35e/leadership.json` validated at load boundary | **Yes** |
| **Familiars, Psicrystals, Exalted Companions & Summon Ladders** | Hardcoded animal/familiar maps in `companions.ts` | Tier 3 `/public/data/rulesets/dnd35e/familiars.json` + declarative `companionAcquisition` / `summonEffectUnit` descriptors on `DnD35EffectBundleSchema` | **Yes** |
| **Handle Animal Link Bonus, Trick Slots & Wild Empathy Taxonomy** | `if (classId === 'druid')` and hardcoded `'animal'` type checks | Declarative `companionHandleAnimalBonus` on class feature schema, `'companion_trick_slots'` `StatModifier` target, and Tier 3 Wild Empathy target taxonomy & attitude shift table | **Yes** |

*Hot-Loop Discipline:* All Zod schemas validate strictly at campaign load (`src/core/loader.ts`) or editor boundaries; runtime resolvers consume typed parsed definitions with zero uncached `.parse()` calls in turn, DAG, or render loops.

---

## 4. Concrete Task-by-Task Architecture & Code Snippets

### Task 220.1 — Canonical Action Taxonomy Orchestrator, Ranged Pipeline & Maneuver/AoE Routing (`Batch 1.1–1.2`, 4 gaps)

#### 1. `cartridge:action-taxonomy-orchestrator` (`src/rulesets/dnd35e/action_economy.ts`, `dnd35e_turn_budget.ts`)
Define the canonical declarative action taxonomy and single dispatch entry point `executeDnD35eCanonicalAction`:
```typescript
export type DnD35CanonicalActionKind =
    | 'standard_attack'
    | 'full_attack'
    | 'charge'
    | 'spring_attack'
    | 'combat_maneuver'
    | 'special_attack'
    | 'break_object'
    | 'ready'
    | 'delay'
    | 'aid'
    | 'draw'
    | 'drop'
    | 'mount'
    | 'dismount'
    | 'point'
    | 'mark'
    | 'guard'
    | 'use_skill'
    | 'spend_action_point';

export interface DnD35CanonicalActionRequest {
    readonly actorId: EntityId;
    readonly kind: DnD35CanonicalActionKind;
    readonly costOverride?: DnD35ActionType;
    readonly targetId?: EntityId;
    readonly targetPosition?: GridPosition;
    readonly itemId?: EntityId;
    readonly skillId?: string;
    readonly maneuverKind?: DnD35CombatManeuverKind;
    readonly readyTrigger?: DnD35ReadyTriggerKind;
    readonly readyActionKind?: DnD35CanonicalActionKind;
    readonly delayInitiativeTarget?: number;
    readonly specialAttackId?: string;
}
```
`executeDnD35eCanonicalAction(state, request, sysContent)` validates eligibility, consumes the required `DnD35ActionType` via `consumeDnD35Action` (with `standard -> move` conversion for `draw`/`mount` and swift/free overrides from feats like *Quick Draw* or *Fast Mount* DC 20), and delegates to the canonical domain resolver (`armActorReadiedAction`, `enterActorDelayedState`, `resolveAidAnotherAction`, `executeDnD35eCombatManeuverAction`, `executeRideMountTask`, etc.).

#### 2. `cartridge:ranged-weapon-attack-pipeline` (`src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts`, `attack_roll.ts`, `dnd35e_combat_adapter.ts`)
Extend `AttackRollContext` and `executeCombatStrikeExchange` to support ranged weapon attacks:
```typescript
export interface DnD35RangedAttackParameters {
    readonly distanceFt: number;
    readonly rangeIncrementFt: number;
    readonly maxRangeIncrements: number; // 5 for thrown, 10 for projectile
    readonly isThrown: boolean;
    readonly targetInMeleeWithOtherAlly: boolean;
    readonly hasPreciseShot: boolean;
    readonly hasPointBlankShot: boolean;
    readonly hasImprovedPreciseShot: boolean;
    readonly compositeMaxStrBonus?: number;
    readonly mountMovementPenalty?: number; // 0, -4 (double move), -8 (run), halved by Mounted Archery
}
```
- **Range Increment Math:** `incrementsBeyondFirst = Math.max(0, Math.floor((distanceFt - 5) / rangeIncrementFt))`; if `incrementsBeyondFirst + 1 > maxRangeIncrements`, reject as `out_of_max_range`. Range penalty = `-2 * incrementsBeyondFirst` (reduced by declarative `range_increment_penalty_offset` / *Far Shot* `range_increment_multiplier`).
- **Point-Blank (`<= 30 ft`):** Activates situational tag `'range:point_blank'` so *Point Blank Shot* (`+1` attack/damage) and ranged sneak attack (`<= 30 ft`) apply automatically through `resolveTypedModifiersWithBreakdown`.
- **Firing into Melee & Soft Cover:** Applies `-4` firing-into-melee penalty when target is adjacent to an enemy of the target unless `hasPreciseShot` / `ignoreFiringIntoMeleePenalty`; applies `+4` soft cover AC when an intervening creature lies on the Bresenham line-of-fire unless `hasImprovedPreciseShot` / `ignoreSoftCover`.
- **Ammunition & Composite STR:** Decrements 1 unit of matching ammo from `InventoryComponent` for projectiles (or thrown weapon stack if not `returning`), and adds `Math.min(strMod, compositeMaxStrBonus)` (or full negative `strMod` penalty if under-strength on a composite bow) to damage.

#### 3. `cartridge:maneuver-state-orchestration` (`src/rulesets/dnd35e/combat/maneuvers_conditions.ts`)
Add `executeDnD35eCombatManeuverAction` orchestrating `trip`, `grapple`, `bull_rush`, `shove` (normalized to `bull_rush`), `disarm`, `sunder`, `overrun`, and `feint`:
1. Validates action budget & reach (`resolveActorReachBandFt`).
2. Triggers defender AoO via `reaction.system.ts` unless attacker has the corresponding `no_aoo_on_<maneuver>` rule override (*Improved Trip*, *Improved Grapple*, *Improved Bull Rush*, *Improved Disarm*, *Improved Sunder*, *Improved Overrun*). If the AoO deals damage (for Grapple/Disarm) or drops the attacker, the maneuver fails cleanly with zero target state change.
3. Resolves required melee touch attack (`trip`, `grapple`) or opposed attack roll (`disarm`, `sunder`).
4. Resolves the opposed check (`resolveTripManeuver`, `resolveBullRushExchange`, `resolveGrappleInvocation`, `resolveDisarmManeuver`, `resolveSunderManeuver`, `resolveOverrunManeuver`, `resolveFeintManeuver`).
5. Applies state mutations only on success (Prone condition + immediate follow-up melee attack if `grant_followup_attack_on_trip`; Grappled condition + shared square move; Bull Rush / Shove square displacement via `relocateActorFootprint`; Disarm weapon drop/capture; Sunder object durability damage via `applyDamageToObjectDurability`; Feint `denied_dex_vs_attacker` marker). On failure (including counter-trip failure), leaves target state untouched.

#### 4. `cartridge:aoe-emanation-support` (`src/rulesets/dnd35e/aoe_rest.ts`, `target_category_filter.ts`, `spell_cast_resolver.ts`)
- Add `'emanation'` to `DnD35AoEShape` (`'burst' | 'emanation' | 'spread' | 'cone' | 'line' | 'cylinder'`).
- In `computeAoEAffectedSquares`, handle `'emanation'` identically to `'burst'` for origin-centered radius mask plus optional `isBlocked` line-of-effect verification from origin.
- In `executeDnD35eSpellCast`, when `spell.aoeShape === 'emanation'` and `durationRounds > 0`, create an `ActiveZoneEntry` on `ActiveZonesComponent` (with `anchorEntityId: casterId` when centered on a creature/caster) so the emanation persists across rounds and re-evaluates on movement and turn ticks.

---

### Task 220.2 — Charge/Spring-Attack Geometry, Reactions, Rerolls & Special Attacks (`Batch 1.3–1.4`, 11 gaps)

1. **`cartridge:action-point-spend-live-pipeline` (`action_economy.ts`, `dnd35e_turn_budget.ts`, `progression/action_points.ts`):**
   - Add `readonly actionPointSpentThisRound?: boolean;` to `DnD35ActionBudget` (initialized to `false` in `createRoundActionBudget`).
   - Add `spendActorActionPointForD20Roll(state, actorId)`: checks `!budget.actionPointSpentThisRound` and `pool.current >= 1` for `action_points`, decrements pool by 1, marks `actionPointSpentThisRound: true`, calls `rollActionPointBonus(characterLevel, rng, extraDiceCount)`, and returns `{ nextState, bonus, rolls }`.
2. **`cartridge:charge-bonus-profile-selection` & `cartridge:charge-path-single-turn-allowance` (`charge_resolver.ts`):**
   - Extend `ChargeValidationInput` with `readonly maxTurns?: number;` (default `0`, or `1` when actor has `allow_charge_turn` override / *Fleet of Foot* / *Twisting Charge*).
   - When `maxTurns >= 1` and direct straight-line `validateChargeLine` is blocked or misaligned, search valid intermediate pivot squares `P` such that `origin -> P` and `P -> stopSquare` are both unobstructed straight segments with total distance `>= 10 ft` and `<= maxChargeDistanceFt` and turn angle `<= 90°`.
   - Support declarative `DnD35ChargeBonusProfile` (`attackBonus`, `acPenalty`, `damageMultiplier`, `strMultiplier`, `grantFullAttackOnCharge` / *Pounce*) resolved from active effect bundles.
3. **`cartridge:spring-attack-move-attack-flow` (`charge_resolver.ts`):**
   - Add `executeDnD35eSpringAttackFlow(state, request)` taking `preAttackPath: ReadonlyArray<GridPosition>`, `targets: ReadonlyArray<EntityId>` (`1` target baseline, up to `2` with *Bounding Assault*, `3` with *Rapid Blitz*), and `postAttackPath: ReadonlyArray<GridPosition>`.
   - Validates `totalDistanceFt <= actorSpeedFt` (`>= 5 ft` moved before first attack), suppresses AoOs from targeted defender(s) during movement, executes the melee strike(s) at the intermediate square(s), and relocates the actor along `postAttackPath`.
4. **`cartridge:attacker-specific-cover-denial` (`dnd35e_combat_adapter.ts`, `effect_system.types.ts`):**
   - Evaluate attacker's `ignoreTargetCover` (`'partial' | 'standard' | 'all_except_total'`) per attack after maneuver/stance projection so cover AC bonus (`+4`) is zeroed out for that attacker only and logged in the cover breakdown (`coverDeniedByAttacker: true`).
5. **`cartridge:aoo-pushback-opposed-strength-displacement` & `cartridge:attack-redirection-reaction-action` (`action_economy_reactions.ts`):**
   - Add `resolveAoOPushbackOrHalt`: when an AoO hits and the attacker declares an AoO displacement/halt rider (*Knockback* opposed bull rush pushback or *Stand Still* Reflex DC `10 + damageDealt` movement halt), resolve the opposed check/save immediately and either push the mover back or set `remainingMoveBudgetFt = 0` in the current square.
   - Extend `resolveImmediateDefenseReaction` with declarative `redirectAttackToCandidate` (`'self' | 'adjacent_enemy' | 'designated_ally'`), consuming the actor's immediate/AoO quota and returning `redirectedTargetId` + audit log (`originalTargetId`, `finalTargetId`).
6. **`cartridge:attack-roll-reroll-on-miss` & `cartridge:attack-take10-and-iterative-gating` (`attack_roll.ts`, `full_attack_sequence.ts`, `combat_exchange_pipeline.ts`):**
   - In `resolveAttackRoll` / `executeCombatStrikeExchange`: support `take10OnAttackRoll?: boolean` (substituting `10` for the d20 roll once per round) and `rerollOnMiss?: { readonly bonusDelta?: number; readonly oncePerRoundKey?: string }` (rerolling a missed d20 once and recording both rolls in `AttackRollBreakdown`).
   - In `buildFullAttackSequence`: support conditional iterative-attack gating (`disableIteratives?: boolean` / `conditionalIterativeGate`) when a stance or feat trades iterative attacks for single-strike riders or requires a hit on the previous iterative to unlock the next.
7. **`cartridge:generic-special-attack-effect-units` & `cartridge:special-attack-live-verification` (`breath_weapon_resolver.ts`, `pool_ability_resolver.ts`, `effect_system.types.ts`):**
   - Add `DnD35SpecialAttackDescriptorSchema` (`id`, `kind: 'breath' | 'gaze' | 'aura' | 'ranged_special'`, `actionCost`, `shape`, `rangeFt`, `damageDice`, `damageType`, `saveType`, `saveDcAbility`, `saveDcFlatBonus`, `onFailCondition`, `onFailDurationRounds`, `cooldownDice`, `poolId`) to `DnD35EffectBundleSchema.specialAttacks`.
   - Implement `executeDnD35eSpecialAttackUnit(state, actorId, specialAttackId, targetSpec, sysContent)` computing DC `10 + Math.floor(totalHd / 2) + abilityMod + bonus`, routing AoE/line/cone/emanation or single-target resolution, applying saves, energy resistance, damage, conditions, and consuming pool charges or rolling cooldown recovery rounds.

---

### Task 220.3 — Movement-Mode Speeds, Weapon Strike Riders, DR Penetration & Breath/Stunning Economy (`Batch 2`, 16 gaps)

1. **`cartridge:movement-mode-speed-modifier-and-prerequisite` (`effect_system.types.ts`, `prerequisite_schema.types.ts`, `dag_resolver.ts`, `prerequisite_evaluator.ts`):**
   - Support modifier targets `'speed:land'`, `'speed:fly'`, `'speed:swim'`, `'speed:climb'`, `'speed:burrow'` in `dag_resolver.ts` (populating `derivedMovementSpeedsFt: Record<MovementMode, number>`).
   - Add `{ type: 'min_movement_speed', mode: z.enum(['land', 'fly', 'swim', 'climb', 'burrow']), minSpeedFt: z.number().int().nonnegative() }` to `DnD35PrerequisiteNodeSchema` and `prerequisite_evaluator.ts`.
2. **`cartridge:elevation-and-fall-movement-riders` & `cartridge:natural-weapon-reach-modifier` (`dnd35e_spatial_3d.ts`, `footprint_resolver.ts`):**
   - Support declarative `high_ground_attack_bonus`, `falling_damage_reduction_dice`, `plunging_charge_bonus_dice`, and `ignore_narrow_surface_penalties` modifiers in `dnd35e_spatial_3d.ts`.
   - In `resolveActorReachBandFt` (`footprint_resolver.ts`), resolve `natural_weapon_reach` `StatModifier`s (global or scoped via `effectTags: ['weapon:<id>']`) to add `+5 ft` (or declared reach delta) to natural weapon threat/attack reach.
3. **`cartridge:carrying-capacity-and-plane-gravity-modifiers` (`skills.ts`, `dnd35e_dag_adapter.ts`, `equipment_physics.ts`):**
   - Resolve `carrying_capacity_multiplier` modifier in encumbrance threshold calculation (`equipment_physics.ts`).
   - Project area gravity (`'gravity:normal' | 'gravity:light' | 'gravity:heavy' | 'gravity:none'`) into `resolveEntitySituationalTagContext` (`dnd35e_dag_adapter.ts`) so Climb/Jump modifiers with `selfTagsAll: ['gravity:heavy']` activate automatically.
4. **`cartridge:designated-opponent-conditional-dodge-ac` (`effect_system.types.ts`, `invariant_scaling.ts`, `dnd35e_combat_adapter.ts`):**
   - Add `designatedOpponent?: z.boolean().optional()` to `DnD35ModifierTagConditionSchema` and `designatedOpponentIds?: ReadonlyArray<EntityId>` to `DnD35EntityData`.
   - In `dnd35e_combat_adapter.ts`, pass `isDesignatedOpponent: defenderData.designatedOpponentIds?.includes(attackerId) === true` when evaluating defender AC modifiers against an attacker.
5. **7 Declarative Weapon Strike Riders (`effect_system.types.ts`, `combat_exchange_pipeline.ts`, `full_attack_sequence.ts`, `attack_routine.ts`):**
   Add `weaponStrikeRiders: z.array(DnD35WeaponStrikeRiderSchema).default([])` on `DnD35EffectBundleSchema` covering all 7 Batch 2.2 gaps:
   - `crit_gated_save_rider` (`cartridge:crit-gated-on-hit-save-rider`): triggers on confirmed critical hit (or normal hit when `critOnly: false`), computing DC `10 + Math.floor(attackerHd / 2) + abilityMod + flatBonus` and applying `onFailCondition` / `onFailAbilityDamage`.
   - `delayed_secondary_save_rider` (`cartridge:delayed-secondary-save-rider`): applies primary effect on failed save and queues a pending secondary save (`triggerAfterRounds`, e.g., `10` rounds for poison or `1` round for delayed affliction) on `StatusEffectsComponent` evaluated at turn start.
   - `encounter_state_on_hit_rider` (`cartridge:encounter-state-on-hit-riders`): tracks per-target / per-encounter hit counters (`hitsOnTargetThisRound`, `hitsOnTargetThisEncounter`) and triggers cumulative bonus damage, AC/save penalty, or condition at threshold $N$.
   - `aligned_weapon_damage_rider` (`cartridge:feat-granted-aligned-weapon-damage-riders`): grants typed/aligned bonus damage dice (`1d6` or `2d6` on crit) filtered by `targetTagsAny` (e.g., `['alignment:evil']`, `['type:undead']`) and weapon category tags (`unarmed`, `natural`, `melee`).
   - `per_weapon_extra_attack_rider` (`cartridge:per-weapon-extra-attack-rider`): grants an extra attack in `buildFullAttackSequence` scoped to matching weapon tags (`weaponId`, `light_mace`, `unarmed`) or triggered on threat roll (*Lightning Mace*) with declared attack penalty (`-2`).
   - `sustained_weapon_damage_rider` (`cartridge:sustained-weapon-damage-riders`): attaches a multi-round ongoing damage status effect (`damageDice` per round for `durationRounds` or until healed/save) on hit.
   - `weapon_scoped_dr_penetration` (`cartridge:weapon-scoped-damage-reduction-penetration`): grants `bypassTags` (`'magic'`, `'silver'`, `'cold_iron'`, `'adamantine'`, `'lawful'`, `'good'`) scoped to specific weapon tags (`'unarmed'`, `'natural'`, `'graft'`, or weapon ID) during `resolveDamageReduction` in `combat_exchange_pipeline.ts`.
6. **`cartridge:breath-cooldown-sign-adjustment` & `cartridge:metabreath-shape-swap` (`breath_weapon_resolver.ts`):**
   - Support negative and positive `cooldownDeltaRounds` (e.g. *Recover Breath* `-1`, metabreath `+1`/`+2`) summed with `1d4` base roll and clamped to `Math.max(1, totalCooldownRounds)`.
   - Add `shapeOverride?: 'cone' | 'line' | 'cloud'` on `DnD35MetaBreathProfile` (*Shape Breath*), overriding the dragon's baseline breath shape during `executeBreathWeaponAction`.
7. **`cartridge:stunning-fist-use-economy` (`pool_ability_resolver.ts`, `combat_exchange_pipeline.ts`):**
   - Compute `stunning_fist` daily pool capacity (`monkLevels + Math.floor(nonMonkLevels / 4) + extraStunningMod`).
   - Add `activateStunningFistStrike` / pre-attack pool spend: deducts 1 `stunning_fist` charge before the attack roll (or spends charges for alternative feat riders like *Pain Touch* / *Frozen Wild Shape*), and on hit forces a Fortitude save (`DC 10 + Math.floor(totalHd / 2) + wisMod + bonus`) or inflicts `Stunned` for 1 round.
8. **`cartridge:break-object-ability-check-action` (`object_durability_resolver.ts`, `action_economy.ts`):**
   - Route `resolveSrdBreakObjectCheck` through `executeDnD35eCanonicalAction` (`kind: 'break_object'`) and resolve declarative `'break_object_check'` `StatModifier`s via `resolveTypedModifiersWithBreakdown`.

---

### Task 220.4 — Unified Maneuver-Granting Feat Picker (`Martial Study` / `Martial Stance`) & Multiclass Initiator Awareness

#### 1. Per-Class Initiator Level & Multiclass Deck Ownership (`src/rulesets/dnd35e/combat/initiator.ts` & `src/types/dnd35e.types.ts`)
Per *Tome of Battle* p. 39 ("Multiclass Martial Adepts"):
```typescript
/**
 * Computes the Initiator Level for a specific class track on an actor:
 * - If `classId` is an adept class with `fullInitiatorProgression`, IL = classLevel + floor((totalHd - classLevel) / 2).
 * - If `classId` is omitted or non-adept, returns max IL across adept classes, or max(1, floor(totalHd / 2)) if none.
 */
export function computeClassInitiatorLevel(
    dndData: DnD35EntityData,
    classId: string | undefined,
    sysContent?: Dnd35SystemContent
): number;
```
Extend `DnD35EntityData` (and `DnD35CharacterLevelRecord` / builder drafts) with backward-compatible per-class maps:
```typescript
export interface DnD35InitiatorMulticlassState {
    readonly knownManeuversByClass?: Readonly<Record<string, ReadonlyArray<string>>>;
    readonly readiedManeuversByClass?: Readonly<Record<string, ReadonlyArray<string>>>;
    readonly featManeuverClassBindings?: Readonly<Record<string, string>>; // maneuverId -> owning adept classId (or 'standalone')
}
```
In `syncActorTacticalDecksAndDelayedBuffer`, build per-class recovery behavior using `knownManeuversByClass` / `readiedManeuversByClass` and `featManeuverClassBindings` while keeping flat `knownManeuvers` and `readiedManeuvers` synchronized.

#### 2. Unified `DnD35eSharedManeuversStep` Integration for Maneuver-Granting Feats (`DnD35eSharedFeatsStep.tsx`, `DnD35eSharedManeuversStep.tsx`, `DnD35eCharBuilderModal.tsx`, `DnD35eLevelUpModal.tsx`)
- **Evict Inline `<Select>` in `DnD35eSharedFeatsStep.tsx`:** Replace the flat `<Select>` dropdown (lines 427–448) when `feat.grantsManeuverSelection !== undefined` (`targetCategory === 'maneuver' | 'stance'`) with:
  1. An embedded/drawer `DnD35eSharedManeuversStep` picker button & status badge showing the chosen maneuver/stance (and, for multiclass adepts with 2+ initiator classes, a class-deck selector showing each adept class's computed IL and max maneuver level), AND
  2. Automatic activation of the `Maneuvers` step tab in `DnD35eCharBuilderModal.tsx` and `DnD35eLevelUpModal.tsx` whenever **either** the class has `initiatorProfile` slots **or** any selected feat at that level has `grantsManeuverSelection !== undefined`.
- **Extend `DnD35eSharedManeuversStep.tsx`:** Accept optional `featManeuverGrants?: ReadonlyArray<DnD35FeatManeuverGrantSlot>` alongside class maneuver/stance budgets so the 2-pane discipline/level/prerequisite picker natively handles both class progression slots and feat-granted maneuver/stance picks (*Martial Study*, *Martial Stance*, or any future modded feat with `grantsManeuverSelection`).

---

### Task 220.5 — Companion, Familiar, Mount & Leadership Cohort Acquisition Lifecycle (`Batch 10.1–10.2`, 12 gaps)

1. **Duplicate Content-Source Eviction (`cartridge:command-authority-duplicate-content-source`, `cartridge:leadership-table-tier3-declarativization`, `cartridge:ride-mount-task-content-branching`):**
   - Author `/public/data/rulesets/dnd35e/command_authority.json` containing all Handle Animal tricks, general purposes, and declarative `MountRideTaskDefinition` rows (including new declarative flags: `appliesArmorCheckPenalty`, `militarySaddleBonus`, `capsByMountSkillId`, `setsMountCoverMode`, `togglesMountedState`, `onFailFallbackActionCost`, `onFailFallDamageDice`, `spurSpeedBonusFt`, `spurExponentialDamage`, `maxMountSizeStepsAboveRider`).
   - Author `/public/data/rulesets/dnd35e/leadership.json` containing the full DMG Leadership score table (`1..25` plus epic scaling rule for `26+`).
   - Register both in `src/core/loader.ts` with load-time Zod and cross-reference validation; remove `DND35E_COMMAND_AUTHORITY_MATRIX` and `DMG_LEADERSHIP_TABLE` from `leadership.constants.ts`; refactor `computeRideCheckModifier` and `executeRideMountTask` in `ride_mount_resolver.ts` to read purely from `MountRideTaskDefinition` flags with zero `if (taskId === ...)` branches.
2. **Companion, Familiar, Psicrystal, Mount & Cohort Lifecycle (`9 gaps` in `companions.ts`, `leadership_resolver.ts`, `psionics_resolver.ts`, `lifecycle_resolver.ts`):**
   - `cartridge:familiar-and-psicrystal-acquisition-content`: Author `/public/data/rulesets/dnd35e/familiars.json` (standard familiars, *Improved Familiar* forms, and psicrystal personalities with master `StatModifier` grants and natural armor/INT progression) and add `acquireOrAdvanceFamiliarOrPsicrystal` in `companions.ts`.
   - `cartridge:exalted-companion-effective-level-selection`: Support declarative alternative/exalted companion tables (`effectiveLevelOffset`, alignment/feat prerequisite gates) feeding `computeAnimalCompanionAdvancement(Math.max(1, effectiveLevel - levelOffset))`.
   - `cartridge:companion-bond-effect-mirroring`: Mirror master soulmeld/condition effects (*Share Soulmeld*, *Companion Spellbond*) onto linked companions with `sourcePath` provenance.
   - `cartridge:companion-pp-reserve-and-manifestation`: Allow companion/psicrystal entities with `psionicPowerPoints` scaling pools to satisfy `min_manifester_level` and manifest powers from their own PP reserve.
   - `cartridge:feat-level-summon-activation-and-use-pools`: Add `executeFeatSummonActivation` resolving character-level size ladders (e.g. *Water/Animal Devotion* scaling elemental/ape size by HD) and daily pool recharge via `turn_undead` spend.
   - `cartridge:monster-empathy-and-monstrous-companion-lifecycle` & `cartridge:mount-companion-acquisition-lifecycle`: Support monstrous companion taxonomies (`magical_beast`, `aberration`, `elemental`, `vermin`, `ooze`, `plant`), death/restore/release chains, and mount slot replacement (releasing previous mount service when replaced or when granting feat is revoked).
   - `cartridge:leadership-cohort-binding-enforcement` & `cartridge:leadership-cohort-recruitment-lifecycle`: Enforce cohort/follower grant eligibility (`hasLeadershipFeat` or declarative `cohortGrantProfile: { grantsCohort, grantsFollowers, effectiveCohortEclReduction, eligibleCohortTags }` from feat/class feature bundles so *Leadership*, *Dragon Cohort*, and class-granted *Thralls* share the same gate) and `cohortLevel <= Math.min(row.cohortLevel, masterLevel - 2)` in `bindCohortEntityToMaster`, and add `recruitDnD35eLeadershipCohortOrFollower` spawning and linking cohort/follower actors.

---

### Task 220.6 — `Handle Animal`, `Wild Empathy`, `Ride` Mounted Combat & Group Command Projection (`Batch 10.3–10.5`, 22 gaps)

1. **`Handle Animal` & `Wild Empathy` (`7 gaps` in `handle_animal_resolver.ts`, `companions.ts`):**
   - Declarative bonus trick selection on class companions (`bonusTrickPool`, `bonusTrickCount`) replacing `STARTER_CLASS_COMPANION_TRICKS`.
   - Declarative `handleAnimalTargetOverride` (allowing feats like *Dragon Trainer* / *Vermin Trainer* to train non-animal creature types with declared DC offset).
   - Declarative `companionHandleAnimalBonus` (`+4` Link) on `DnD35ClassFeatureDetailSchema` emitted with `sourcePath` provenance instead of checking `'druid' | 'ranger'`.
   - Trick capacity modifiers via `resolveTypedModifiers(statModifiers, 'companion_trick_slots')` (*Extra Tricks*).
   - Temporary spell-granted tricks (`temporaryTricks` with max trick ceiling cap and duration expiration).
   - Canonical Wild Empathy resolver (`resolveWildEmpathyCheck` in `handle_animal_resolver.ts`) consuming Tier 3 attitude-shift DC table (`Hostile -> Unfriendly -> Indifferent -> Friendly -> Helpful`), timing (`1_minute` baseline vs feat standard/swift overrides), and target taxonomy (`animal`, `magical_beast` at `-4`, plus feat-widened creature types).
2. **`Ride` & Mounted Combat (`7 gaps` in `ride_mount_resolver.ts`, `combat_exchange_pipeline.ts`, `dnd35e_dag_adapter.ts`):**
   - Declarative mount movement state (`mountedOnId`, `mountMovedDistanceFtThisRound`, `mountCoverActive`) on `ControllerLinkComponent`.
   - Full mounted combat lifecycle: shared movement footprint syncing, ranged attack penalty while mount moves (`-4` double move / `-8` run, halved by *Mounted Archery*), single melee attack limit if mount moves `> 5 ft` (unless *Pounce* / *Mounted Fury*), and lance charge multiplier (`2x`, or `3x` with *Spirited Charge*).
   - *Mounted Combat* reactive hit negation (`resolveMountedCombatHitNegation`: `1/round` Ride check vs attack roll total to negate a hit on the mount).
   - Mounted cover Reflex bonus (`+2` / `+1` Reflex save bonus when `mountCoverActive` is active).
   - Situational `'mounted:true'` tag projected in `resolveEntitySituationalTagContext`.
   - Canonical Ride ACP parity and mount eligibility predicates (`size >= riderSize + 1` unless feat override, suitability tags).
3. **Cross-Actor Projection & Group Command (`8 gaps` in `command_authority.ts`, `companions.ts`, `leadership_resolver.ts`, `dnd35e_dag_adapter.ts`):**
   - `cartridge:feat-to-linked-mount-modifier-projection`: Project rider's `mountModifiers` onto linked mount's DAG evaluation with `sourcePath` provenance.
   - `cartridge:companion-attack-event-coupling`: Joint master+companion attack triggers (*Coordinated Strike*, *Pack Tactics*).
   - `cartridge:crew-and-vessel-command-orchestration`: Crew/vessel command authority and coordinated crew action routing in `command_authority.ts`.
   - `cartridge:leadership-follower-capacity-modifiers` & `cartridge:leadership-score-range-extension`: Apply `follower_capacity_multiplier` / `extra_followers` modifiers and epic `26+` Leadership score scaling in `leadership_resolver.ts`.
   - `cartridge:rally-check-and-command-range-resolver`: Command aura range resolver (`command_range_ft` modifiers) and `executeRallyFollowersCheck` removing fear/morale penalties from allies in command range.
   - `cartridge:teamwork-benefit-membership-resolver` & `cartridge:tribe-and-follower-membership-predicate`: `evaluateTeamworkBenefitMembership` verifying task-leader + member prerequisites across squad entities and projecting tribe/follower membership tags.

---

## 5. Cascading Effects & Dependency Check

- **Downward Dependency Rules (`lint:arch`):**
  - `src/types/` and `src/constants/` hold only pure types, schemas, and protocol keys.
  - `src/rulesets/dnd35e/` never imports from `src/rendering/ui/`.
  - `src/rendering/ui/cartridges/dnd35e/` calls into `src/rulesets/dnd35e/` (`initiator.ts`, `character_builder.ts`) and never leaks D&D 3.5e rules into Tier 1 Console UI (`src/rendering/ui/`).
- **Save Schema & Backward Compatibility:**
  - All new fields on `DnD35EntityData` (`knownManeuversByClass`, `readiedManeuversByClass`, `featManeuverClassBindings`, `designatedOpponentIds`), `DnD35ActionBudget` (`actionPointSpentThisRound`), and `ControllerLinkComponent` (`mountedOnId`, `riderId`, `mountCoverActive`, `temporaryTricks`) are optional under `exactOptionalPropertyTypes: true`.
- **SSOT & Validator Sync:**
  - Any added/split `.ts` files will be registered in `docs/ssot/ssot_dnd35e.json` and regenerated via `bun scripts/map-codebase.ts`.
  - `scripts/run-validator.ts` will validate `/public/data/rulesets/dnd35e/command_authority.json`, `leadership.json`, and `familiars.json`.
- **Audit Catalogue Sync:**
  - Update all 65 closed gap entries in `docs/dnd35e/corpus/catalogue/audit/gaps-cartridge.jsonl` (`status: "closed"`), promote `command-authority-and-gambit-control` to `status: "existing"` in `docs/dnd35e/corpus/catalogue/audit/families-console.jsonl`, and sync `docs/dnd35e/GAP_BACKLOG.md` & `docs/MILESTONES.md`.

---

## 6. Authentic Live-Pipeline Test Strategy

Every test exercises authentic character creation (`applyCharacterCreationToPlayer`), chronological level-up (`applyLevelUpToActor`), live equipment hydration, and live Cartridge/Console execution hooks—plus satisfies the exact `requiredTests` contracts from `gaps-cartridge.jsonl`:

1. **`src/rulesets/dnd35e/m220_combat_action_economy.test.ts` (Tasks 220.1 & 220.2 — 15 Batch 1 Gaps):**
   - Verifies canonical action taxonomy dispatch (`ready`, `delay`, `aid`, `draw`, `drop`, `mount`, `dismount`, `point`, `mark`, `guard`, `use_skill`), `1/round` action point spend across d20 rolls, ranged weapon attack pipeline (increments, max increments, point-blank `<= 30 ft`, firing into melee `-4` vs *Precise Shot*, soft cover `+4` vs *Improved Precise Shot*, ammo stack consumption, composite STR rating), live combat maneuver orchestrator (`trip`, `grapple`, `bull_rush`/`shove`, `disarm`, `sunder`, `overrun`, `feint` with AoO interruption and zero-mutation rollback on failure), AoE `'emanation'` geometry + persistent mobile zone, charge bonus profiles, 1-turn charge path validation, Spring Attack move-attack-move with target AoO suppression, attacker-specific cover denial, AoO pushback/halt, reaction attack redirection, miss reroll, `take10OnAttackRoll`, and generic creature special attacks.
2. **`src/rulesets/dnd35e/m220_movement_strike_riders.test.ts` (Task 220.3 — 16 Batch 2 Gaps):**
   - Verifies movement-mode speeds (`speed:fly`, `speed:swim`, `speed:climb`, `speed:burrow`) & `min_movement_speed` prerequisites, elevation/fall movement riders, `natural_weapon_reach` modifier, `carrying_capacity_multiplier` & plane `gravity:*` situational tags, designated-opponent conditional Dodge AC, all 7 declarative weapon strike riders (crit-gated save rider, delayed secondary save rider at `+N` rounds, encounter-state hit counter rider, feat-granted aligned weapon damage, per-weapon extra attack, sustained multi-round bleed/burn damage, weapon-scoped DR penetration), signed breath cooldown deltas (clamped to `min 1`) & metabreath *Shape Breath* swap, *Stunning Fist* daily pool economy, and break-object ability check action with `break_object_check` modifiers.
3. **`src/rulesets/dnd35e/m220_maneuver_feat_picker_multiclass.test.ts` (Task 220.4 — Multiclass Initiator & Unified Maneuver Picker):**
   - Verifies *Tome of Battle* p. 39 per-class Initiator Level calculation (`Crusader 4 / Warblade 2` -> Crusader IL `5`, Warblade IL `4`), non-initiator IL (`Fighter 6` -> IL `3`), *Martial Study* & *Martial Stance* selection validation through `DnD35eSharedManeuversStep` logic (discipline prerequisite gates, max maneuver level, duplicate prevention, multiclass recovery-deck binding), and level-up hydration into `knownManeuversByClass` and `readiedManeuversByClass`.
4. **`src/rulesets/dnd35e/m220_companions_mounts_command.test.ts` (Tasks 220.5 & 220.6 — 34 Batch 10 Gaps):**
   - Verifies Tier 3 `command_authority.json`, `leadership.json`, and `familiars.json` loading & cross-reference validation, zero-branch Ride task resolution, familiar/psicrystal acquisition, exalted companion effective-level offset advancement, companion bond soulmeld/condition mirroring, companion PP reserve manifestation, feat summon size ladders + Turn Undead recharge, monstrous companion & mount replacement lifecycle, Leadership cohort eligibility (`hasLeadershipFeat`, `masterLevel - 2` cap) & recruitment, declarative Handle Animal bonus tricks, target overrides, class-agnostic `+4` Link bonus with `sourcePath`, `'companion_trick_slots'` stacking, temporary spell tricks, Wild Empathy taxonomy & attitude shift curve, full mounted combat lifecycle (shared space, mount movement penalties, lance `2x`/`3x` charge, *Mounted Combat* reactive hit negation, mounted cover Reflex bonus, `'mounted:true'` tag, ACP parity, mount eligibility),rider-to-mount modifier projection, companion attack coupling, crew/vessel command, follower capacity modifiers & `26+` Leadership scores, rally command range, and teamwork benefit / tribe membership evaluation.

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

1. **File-Size & Modularity Discipline (~250-Line Guideline):**
   - Because `combat_exchange_pipeline.ts`, `companions.ts`, `handle_animal_resolver.ts`, and `ride_mount_resolver.ts` are already substantive modules, extract cohesive helper sub-modules where appropriate (e.g., `src/rulesets/dnd35e/combat/ranged_attack_resolver.ts` invoked by `combat_exchange_pipeline.ts`, `src/rulesets/dnd35e/combat/weapon_strike_riders.ts`, and `src/rulesets/dnd35e/teamwork_command_resolver.ts`) and register them cleanly in `docs/ssot/ssot_dnd35e.json`.
2. **`exactOptionalPropertyTypes: true` Compliance:**
   - Every optional field on `DnD35EntityData`, `DnD35ActionBudget`, `ControllerLinkComponent`, and attack/maneuver result objects must be omitted via conditional spread (`...(value !== undefined ? { key: value } : {})`) rather than assigned `undefined`.
3. **Zero Uncached `.parse()` in Turn/DAG Loops:**
   - Cache parsed Tier 3 `command_authority.json`, `leadership.json`, and `familiars.json` registries on `CampaignData.systemContent` at load time (and memoize any standalone test fallback via module-level cached constants).
4. **Backward Compatibility of `Martial Study` / `Martial Stance` Target Strings:**
   - Support both standard `martial_study:<maneuverId>` (auto-bound to the actor's primary initiator class or `'standalone'`) and explicit `martial_study:<maneuverId>@<classId>` for multiclass adepts with 2+ initiator classes so existing character fixtures and tests continue to work without modification.

---

## 8. Phase 2 Implementation Plan Checklist Verification

- [x] **Re-Evaluate Generalizations Against Concrete Design:** Completed with reuse contracts and explicit non-goals in Section 1.
- [x] **SPOC & Reuse Table:** Completed with Step-1 SPOC scheduling and Old-Brain Eviction mapping in Section 2.
- [x] **Declarative Purity & Canonical Schema Audit:** Completed across all 10 behavioral categories in Section 3.
- [x] **Cascading Effects & Dependency Check:** Verified `lint:arch`, save compatibility, SSOT sync, validator, and audit catalogue parity in Section 5.
- [x] **Authentic Live-Pipeline Test Strategy:** Mapped 4 comprehensive live-pipeline test suites covering all 65 Cartridge gaps + Task 220.4 in Section 6.
- [x] **Task-Specific Planning Considerations *(Self-Extending)*:** Added and resolved 4 concrete implementation safeguards in Section 7.
