import { addComponent, createEntity, getComponent } from '../../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { canUseTriggeredReactionThisRound, incrementTriggeredReactionUse } from '../../../systems/stance.system.ts';
import { applyStatusEffect } from '../../../systems/status/status_apply.ts';
import { rng } from '../../../core/rng.ts';
import {
  ComponentType,
  toItemInstanceId,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent,
  type RenderableComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { applyDnD35eAbilityLossToActor } from '../combat/ability_loss_helper.ts';
import { resolveAttackRoll, type AttackResolutionResult } from '../combat/attack_roll.ts';
import { resolvePrecisionDamageOnHit, resolveSneakAttackDiceCount } from '../combat/combat_acf_riders.ts';
import { evaluateDeclarativeWeaponStrikeRiders } from '../combat/declarative_strike_riders.ts';
import { consumeOneChargeOrDestroyActorItem } from '../combat/floor_hazard_resolver.ts';
import { evaluateAttackMartialCounters } from '../combat/maneuver_counter_units.ts';
import { summarizeConditionEffects } from '../combat/maneuvers_conditions.ts';
import { resolveSplitMoveAttackEligibility } from '../combat/split_move_attack.ts';
import { collectAttackerWeaponStrikeRidersAndBypassTags } from '../combat/strike_on_hit_damage.ts';
import {
  isTargetImmuneToCriticalHits,
  queueAndProcessStrikeDamage,
  resolveStrikeTargetAndDeclaredBonuses,
  runAllyAttackInterceptPhase,
  runAttackRollWithDeclarativeReroll,
  runDecoyInterceptionPhase,
  runHostileWardBreakAndIncomingWardGate,
  type StrikeDamageEntry
} from '../combat/strike_shared_phases.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { DND35E_COMBAT_EFFECT_TAG, DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { resolveFocusRiderBypassTags, resolvePsionicFocusRiders } from '../magic/metapsionic_resolver.ts';
import { expendPsionicFocus } from '../magic/psionic_focus.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { aggregateProgressionChassis, getIterativeBabSequence } from '../progression.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import {
  getDnD35EntityData,
  getDnD35ItemDefinition,
  getDnD35ItemsRegistry,
  setDnD35EntityData
} from '../srd_registry.ts';
import { evaluateUnseenAttackerStatus, resolveActorCombatConcealment } from '../spatial/sense_resolver.ts';
import type { AbilityId, DnD35DamageType } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { evaluateDnD35eEntityDAG, isDnD35ActorImmuneToFlatFooted } from './dnd35e_dag_adapter.ts';

/** Iterative BAB step interval (`5`, PHB p. 139). */
const ITERATIVE_BAB_STEP = 5;

/** Range increment penalty per full range increment (`-2`, PHB p. 114). */
const RANGE_INCREMENT_PENALTY_STEP = -2;
/** Maximum range increments for projectile weapons (`10`). */
const MAX_PROJECTILE_RANGE_INCREMENTS = 10;
/** Maximum range increments for thrown weapons (`5`). */
const MAX_THROWN_RANGE_INCREMENTS = 5;
/** Firing into melee penalty without Precise Shot (`-4`, PHB p. 140). */
const FIRING_INTO_MELEE_PENALTY = -4;
/** Point-blank range threshold in feet (`30 ft`, PHB p. 98). */
const POINT_BLANK_RANGE_MAX_FT = 30;

/** Mounted ranged double-move attack roll penalty (PHB p. 157). */
const MOUNTED_RANGED_DOUBLE_MOVE_PENALTY = -4;
/** Mounted ranged run attack roll penalty (PHB p. 157). */
const MOUNTED_RANGED_RUN_PENALTY = -8;
/** Minimum BAB required to initiate a Manyshot standard-action volley (PHB p. 97). */
const MANYSHOT_MIN_BAB = 6;
/** Per-arrow Manyshot volley attack penalty (`-2` per arrow fired simultaneously, minimum `-4` for 2 arrows). */
const MANYSHOT_PENALTY_PER_ARROW = -2;
/** Maximum arrows fired in a single Manyshot volley (`4` at BAB +16). */
const MANYSHOT_MAX_ARROWS = 4;

/** Resolution outcome returned by `resolveDnD35eRangedAttack`. */
export interface DnD35eRangedAttackResult {
  readonly state: GameState;
  readonly allowed: boolean;
  readonly hit: boolean;
  readonly isCriticalConfirmed: boolean;
  readonly rangePenalty: number;
  readonly firingIntoMeleePenalty: number;
  readonly mountedAttackPenalty?: number | undefined;
  readonly effectiveCoverAcBonus: number;
  readonly effectiveConcealmentPercent: number;
  readonly pointBlankBonusApplied: boolean;
  readonly effectiveStrDamageBonus: number;
  readonly totalAttackBonus: number;
  readonly totalDamage: number;
  readonly ammoRemainingAfter: number;
  readonly ammoOutcome?:
    'destroyed_on_hit' | 'broken_on_miss' | 'recovered_on_floor' | 'snatched_by_defender' | 'none' | undefined;
  readonly recoveredAmmoEntityId?: EntityId | undefined;
  readonly weaponReturned: boolean;
  readonly rerolledMiss: boolean;
  readonly shotsFired: number;
  readonly hitsCount: number;
  readonly manyshotArrowCount?: number | undefined;
  readonly rangedPrecisionDiceUsed?: number | undefined;
  readonly deflected?: boolean | undefined;
  readonly snatched?: boolean | undefined;
  readonly snatchedItemEntityId?: EntityId | undefined;
  readonly provokesAoOFromTarget?: boolean | undefined;
  readonly reason?: string | undefined;
}

/**
 * Returns `true` if making a ranged weapon attack provokes Attacks of Opportunity
 * (`false` when actor possesses `no_provoke_ranged_aoo`, e.g. Order of the Bow Initiate Close Combat Shot).
 */
export function doesRangedAttackProvokeAoo(state: GameState, actorId: EntityId): boolean {
  const evalRes = evaluateDnD35eEntityDAG(state, actorId);
  if (!evalRes) return true;
  return !(evalRes.ruleOverrides ?? []).some((r) => r.ruleKey === DND35E_RULE_KEY.NoRangedAoo && r.value === true);
}

/**
 * Resolves a D&D 3.5e Ranged or Thrown Weapon Attack (`cartridge:ranged-weapon-attack-pipeline`,
 * `cartridge:attacker-specific-cover-denial`):
 * - Validates maximum range (`10` increments for projectile weapons, `5` for thrown weapons) and applies
 *   `-2 * floor(distanceFt / rangeIncrementFt)` range increment penalty.
 * - Applies `-4` firing-into-melee penalty when `targetEngagedInMelee === true` unless negated by
 *   `'precise_shot'`, `'improved_precise_shot'`, or `'ignore_firing_into_melee_penalty'` rule override.
 * - Applies cover AC bonus (`coverAcBonus`) and concealment miss chance (`concealmentMissChancePercent`),
 *   ignoring non-total cover/concealment when the attacker has `'improved_precise_shot'` or
 *   `'deny_cover_ac_bonus'` (`attackerIgnoresCover`).
 * - Projects `'range:point_blank'` effect tag within `<= 30 ft` so conditional `StatModifier`s (e.g., *Point Blank Shot*)
 *   and precision damage (*Sneak Attack* within 30 ft) apply automatically.
 * - Enforces composite bow `maxStrengthBonus` (and applies negative STR modifier to bows/thrown weapons;
 *   non-composite crossbows/bows do not add positive STR to damage).
 * - Consumes 1 ammunition (or expends a non-returning thrown weapon).
 */
export function resolveDnD35eRangedAttack(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId,
  options: {
    readonly distanceFt: number;
    readonly rangeIncrementFt: number;
    readonly weaponCategory: 'projectile' | 'thrown' | 'crossbow';
    readonly weaponDice: string;
    readonly damageType?: DnD35DamageType | undefined;
    readonly critThreatMin?: number | undefined;
    readonly critMultiplier?: number | undefined;
    readonly maxStrengthBonus?: number | undefined;
    readonly isCompositeBow?: boolean | undefined;
    readonly returning?: boolean | undefined;
    readonly targetEngagedInMelee?: boolean | undefined;
    readonly coverAcBonus?: number | undefined;
    readonly isTotalCover?: boolean | undefined;
    readonly concealmentMissChancePercent?: number | undefined;
    readonly isTotalConcealment?: boolean | undefined;
    readonly attackerIgnoresCover?: boolean | undefined;
    readonly ammoItemEntityId?: EntityId | undefined;
    readonly ammoRemaining?: number | undefined;
    readonly forcedAttackRoll?: number | undefined;
    readonly forcedConfirmRoll?: number | undefined;
    readonly forcedDecoyRoll?: number | undefined;
    readonly rerollOnMiss?:
      { readonly bonusDelta?: number | undefined; readonly forcedReroll?: number | undefined } | undefined;
    readonly take10OnAttackRoll?: boolean | undefined;
    readonly forcedBreakageRollPercent?: number | undefined;
    readonly isFullAttack?: boolean | undefined;
    readonly forceSingleShot?: boolean | undefined;
    readonly isRangedPrecisionShot?: boolean | undefined;
    readonly skipOffTurnReactions?: boolean | undefined;
    readonly incomingDamageMultiplier?: number | undefined;
    readonly mountMoveState?: 'stationary' | 'single' | 'double' | 'run' | undefined;
    readonly useManyshot?: boolean | undefined;
    readonly shotOnTheRunMove?:
      { readonly movedBeforeFt: number; readonly moveAfterFt: number; readonly maxSpeedFt: number } | undefined;
    readonly extraAttackBonus?: number | undefined;
    readonly extraFlatDamage?: number | undefined;
    readonly extraDamageDice?: string | undefined;
    readonly useManifestedWeapon?: boolean | undefined;
    readonly isTouchAttack?: boolean | undefined;
    readonly damageAbilityOverride?: AbilityId | undefined;
    readonly noAbilityDamage?: boolean | undefined;
  }
): DnD35eRangedAttackResult {
  const makeAbortResult = (
    reason: string,
    ammoRemainingAfter = options.ammoRemaining ?? 0
  ): DnD35eRangedAttackResult => ({
    state,
    allowed: false,
    hit: false,
    isCriticalConfirmed: false,
    rangePenalty: 0,
    firingIntoMeleePenalty: 0,
    effectiveCoverAcBonus: 0,
    effectiveConcealmentPercent: 0,
    pointBlankBonusApplied: false,
    effectiveStrDamageBonus: 0,
    totalAttackBonus: 0,
    totalDamage: 0,
    ammoRemainingAfter,
    ammoOutcome: 'none',
    weaponReturned: false,
    rerolledMiss: false,
    shotsFired: 0,
    hitsCount: 0,
    reason
  });

  let shotOnTheRunProvokesAoO: boolean | undefined;
  if (options.shotOnTheRunMove !== undefined) {
    const splitRes = resolveSplitMoveAttackEligibility(state, attackerId, {
      modality: 'ranged',
      movedBeforeFt: options.shotOnTheRunMove.movedBeforeFt,
      moveAfterFt: options.shotOnTheRunMove.moveAfterFt,
      maxSpeedFt: options.shotOnTheRunMove.maxSpeedFt
    });
    if (!splitRes.allowed) {
      return makeAbortResult(splitRes.reason ?? 'Shot on the Run movement is not allowed.');
    }
    shotOnTheRunProvokesAoO = splitRes.provokesAoOFromTarget;
  }

  const preAttackerEval = evaluateDnD35eEntityDAG(state, attackerId, {
    effectTags: [
      DND35E_COMBAT_EFFECT_TAG.Ranged,
      DND35E_COMBAT_EFFECT_TAG.AttackRanged,
      DND35E_COMBAT_EFFECT_TAG.WeaponRanged
    ]
  });
  const farShotMultRule = (preAttackerEval?.ruleOverrides ?? []).reduce((best, r) => {
    if (r.ruleKey === DND35E_RULE_KEY.FarShotRangeMultiplier && typeof r.value === 'number' && r.value > best) {
      return r.value;
    }
    return best;
  }, 1);
  const effectiveFarShotMult =
    farShotMultRule > 1 ? (options.weaponCategory === 'thrown' ? Math.max(farShotMultRule, 2) : farShotMultRule) : 1;
  const effectiveRangeIncrementFt = Math.max(5, options.rangeIncrementFt) * effectiveFarShotMult;

  const maxIncrements =
    options.weaponCategory === 'thrown' ? MAX_THROWN_RANGE_INCREMENTS : MAX_PROJECTILE_RANGE_INCREMENTS;
  const maxRangeFt = effectiveRangeIncrementFt * maxIncrements;
  if (options.distanceFt > maxRangeFt) {
    return makeAbortResult(`Target at ${options.distanceFt} ft exceeds maximum weapon range (${maxRangeFt} ft).`);
  }

  if (options.isTotalCover === true) {
    return makeAbortResult('Target has Total Cover — no line of effect.');
  }

  let effectiveAmmoRemaining = options.ammoRemaining;
  if (options.ammoItemEntityId !== undefined) {
    const ammoItem = getComponent(state, options.ammoItemEntityId, ComponentType.Item) as ItemComponent | undefined;
    if (!ammoItem || (ammoItem.charges !== undefined && ammoItem.charges < 1)) {
      return makeAbortResult('Out of ammunition.', 0);
    }
    const itemsRegistry = getDnD35ItemsRegistry(state.campaign);
    const rawAmmoDef = itemsRegistry[ammoItem.itemId];
    const ammoDef = rawAmmoDef ? resolveEffectiveItemDefinition(rawAmmoDef, itemsRegistry, ammoItem) : undefined;
    const attackerEq = getComponent(state, attackerId, ComponentType.Equipment) as EquipmentComponent | undefined;
    const mhSlot = attackerEq?.slots.find(
      (s) => (s.id === 'main_hand' || s.slotType === 'main_hand') && s.equippedItem !== null && s.suppressed !== true
    );
    const mhItemComp =
      mhSlot?.equippedItem !== null && mhSlot?.equippedItem !== undefined
        ? (getComponent(state, mhSlot.equippedItem, ComponentType.Item) as ItemComponent | undefined)
        : undefined;
    const rawMhWeaponDef = mhItemComp ? itemsRegistry[mhItemComp.itemId] : undefined;
    const mhWeaponDef = rawMhWeaponDef
      ? resolveEffectiveItemDefinition(rawMhWeaponDef, itemsRegistry, mhItemComp)
      : undefined;
    const requiredAmmoType = mhWeaponDef?.weaponStats?.ammunitionType;
    if (requiredAmmoType !== undefined && ammoDef !== undefined) {
      const requiredAmmoTag = `ammo:${requiredAmmoType}`;
      const ammoTags = ammoDef.tags ?? [];
      if (!ammoTags.includes(requiredAmmoTag)) {
        return makeAbortResult(
          `Incompatible ammunition: ${mhWeaponDef?.name ?? 'weapon'} requires ${requiredAmmoType}.`,
          ammoItem.charges ?? 1
        );
      }
    }
    effectiveAmmoRemaining = ammoItem.charges ?? 1;
  }

  if (effectiveAmmoRemaining !== undefined && effectiveAmmoRemaining < 1) {
    return makeAbortResult('Out of ammunition.', 0);
  }

  const interceptPhase = runAllyAttackInterceptPhase({
    state,
    attackerId,
    defenderId,
    isRangedAttack: true,
    skipOffTurnReactions: options.skipOffTurnReactions,
    incomingDamageMultiplier: options.incomingDamageMultiplier,
    maxRangedRangeFt: maxRangeFt
  });
  let activeState = interceptPhase.state;
  const effectiveDefenderId = interceptPhase.effectiveDefenderId;
  const effectiveIncomingDamageMultiplier = interceptPhase.effectiveIncomingDamageMultiplier;

  const preDndData = getDnD35EntityData(activeState, attackerId);
  const activeMw = options.useManifestedWeapon === true ? preDndData.manifestedWeapon : undefined;
  const defenderData = getDnD35EntityData(activeState, effectiveDefenderId);
  const isPointBlank = options.distanceFt <= POINT_BLANK_RANGE_MAX_FT;
  const rangedEffectTags = [
    DND35E_COMBAT_EFFECT_TAG.Ranged,
    DND35E_COMBAT_EFFECT_TAG.AttackRanged,
    DND35E_COMBAT_EFFECT_TAG.WeaponRanged,
    ...(isPointBlank ? ['range:point_blank', 'point_blank'] : []),
    ...(activeMw ? activeMw.weaponTags : [])
  ];
  const isDesignatedOpponent = defenderData.designatedOpponentIds?.includes(attackerId) === true;

  const attackerEval = evaluateDnD35eEntityDAG(activeState, attackerId, {
    effectTags: rangedEffectTags
  });
  const defenderEval = evaluateDnD35eEntityDAG(activeState, effectiveDefenderId, {
    isDesignatedOpponent
  });

  if (!attackerEval || !defenderEval) {
    return makeAbortResult('Failed to evaluate attacker or defender DAG.', effectiveAmmoRemaining ?? 0);
  }

  // PHB p. 245: Evaluate unseen attacker advantage for shot #1 BEFORE breaking `breaksOnHostileAction`
  // statuses (e.g. Invisibility), so shot #1 benefits while iterative follow-ups #2+ do not.
  const initialUnseenStatus = evaluateUnseenAttackerStatus({
    state: activeState,
    attackerId,
    defenderId: effectiveDefenderId,
    attackerEval,
    defenderEval
  });

  const sysContent = getDnD35SystemContent(activeState.campaign);
  let equippedRangedWeaponEntityId: EntityId | undefined;
  let equippedRangedWeaponItemId: string | undefined;
  if (!activeMw) {
    const attackerEquip = getComponent(activeState, attackerId, ComponentType.Equipment) as
      EquipmentComponent | undefined;
    const mainHandSlot = attackerEquip?.slots.find(
      (s) => (s.id === 'main_hand' || s.slotType === 'main_hand') && s.equippedItem !== null && s.suppressed !== true
    );
    if (mainHandSlot?.equippedItem !== null && mainHandSlot?.equippedItem !== undefined) {
      const mhItem = getComponent(activeState, mainHandSlot.equippedItem, ComponentType.Item) as
        ItemComponent | undefined;
      const itemsReg = getDnD35ItemsRegistry(activeState.campaign);
      const rawMhDef = mhItem ? itemsReg[mhItem.itemId] : undefined;
      const mhDef = rawMhDef ? resolveEffectiveItemDefinition(rawMhDef, itemsReg, mhItem) : undefined;
      if (mhDef?.weaponStats && (mhDef.weaponStats.rangeIncrementFt ?? 0) > 0) {
        equippedRangedWeaponEntityId = mainHandSlot.equippedItem;
        equippedRangedWeaponItemId = mhItem?.itemId;
      }
    }
  }
  const {
    attackerWeaponRiders,
    strikeWeaponTags,
    bypassTags: rangedBypassTags
  } = collectAttackerWeaponStrikeRidersAndBypassTags({
    state: activeState,
    attackerId,
    attackerData: attackerEval.dndData,
    attackerSelfTags: attackerEval.selfTags,
    defenderSelfTags: defenderEval.selfTags,
    strike: {
      ...(activeMw
        ? { weaponId: activeMw.formId, baseWeaponId: activeMw.profileId }
        : {
            ...(equippedRangedWeaponEntityId !== undefined ? { weaponEntityId: equippedRangedWeaponEntityId } : {}),
            ...(equippedRangedWeaponItemId !== undefined ? { weaponId: equippedRangedWeaponItemId } : {})
          }),
      isProficient: true,
      isRanged: true,
      weaponDamageType: options.damageType ?? 'piercing',
      isNaturalOrUnarmed: false,
      bypassTags: []
    },
    extraBypassTags: undefined,
    sysContent
  });

  const wardPhase = runHostileWardBreakAndIncomingWardGate({
    state: activeState,
    attackerId,
    defenderId: effectiveDefenderId,
    breakWardsFirst: true,
    actionKinds: ['attack'],
    effectTags: rangedEffectTags
  });
  activeState = wardPhase.state;
  if (wardPhase.blocked) {
    return {
      ...makeAbortResult(wardPhase.reason ?? 'Ward blocks ranged attack.', effectiveAmmoRemaining ?? 0),
      state: activeState
    };
  }

  const rules = attackerEval.ruleOverrides ?? [];
  const hasImprovedPreciseShot = rules.some(
    (r) =>
      (r.ruleKey === 'ignore_partial_cover_and_concealment' ||
        r.ruleKey === 'ignore_less_than_total_cover_concealment') &&
      r.value === true
  );
  const hasPreciseShot =
    hasImprovedPreciseShot ||
    rules.some(
      (r) =>
        (r.ruleKey === 'ignore_shooting_into_melee_penalty' || r.ruleKey === 'ignore_firing_into_melee_penalty') &&
        r.value === true
    );
  const deniesCover =
    options.attackerIgnoresCover === true ||
    hasImprovedPreciseShot ||
    rules.some((r) => r.ruleKey === 'deny_cover_ac_bonus' && r.value === true);
  const pointBlankRuleBonus = rules.reduce((acc, r) => {
    if (r.ruleKey === 'point_blank_shot_bonus' && typeof r.value === 'number') {
      return Math.max(acc, r.value);
    }
    return acc;
  }, 0);

  const incrementsBeyondFirst = Math.floor(Math.max(0, options.distanceFt - 1) / effectiveRangeIncrementFt);
  const rangePenalty = incrementsBeyondFirst > 0 ? incrementsBeyondFirst * RANGE_INCREMENT_PENALTY_STEP : 0;
  const firingIntoMeleePenalty =
    options.targetEngagedInMelee === true && !hasPreciseShot ? FIRING_INTO_MELEE_PENALTY : 0;
  const halvesCover =
    !deniesCover && rules.some((r) => r.ruleKey === DND35E_RULE_KEY.HalveCoverAcBonus && r.value === true);
  const rawCoverBonus = Math.max(0, options.coverAcBonus ?? 0);
  const effectiveCoverAcBonus = deniesCover ? 0 : halvesCover ? Math.floor(rawCoverBonus / 2) : rawCoverBonus;
  const rangedAttackTags: string[] = ['ranged'];
  if (options.damageType !== undefined) rangedAttackTags.push(options.damageType);
  if (options.damageType === 'force') rangedAttackTags.push('force');
  const rangedPerception = resolveActorCombatConcealment({
    state: activeState,
    observerId: attackerId,
    targetId: effectiveDefenderId,
    observerEval: attackerEval,
    targetEval: defenderEval,
    attackEffectTags: rangedAttackTags,
    ...(options.concealmentMissChancePercent !== undefined
      ? { explicitNaturalConcealmentPercent: options.concealmentMissChancePercent }
      : {})
  });
  const isTotalVisualConcealment =
    options.isTotalConcealment === true || rangedPerception.visualConcealmentPercent >= 50;
  const effectiveConcealmentPercent =
    hasImprovedPreciseShot && !isTotalVisualConcealment ? 0 : rangedPerception.visualConcealmentPercent;
  const effectiveNonVisualMissPercent = rangedPerception.nonVisualMissChancePercent;

  const strMod = attackerEval.dagResult.effectiveAbilityModifiers.str;
  const dexMod = attackerEval.dagResult.effectiveAbilityModifiers.dex;
  const treatThrownAsMelee =
    options.weaponCategory === 'thrown' &&
    rules.some((r) => r.ruleKey === DND35E_RULE_KEY.TreatThrownAsMelee && r.value === true);
  let effectiveAtkAbilityMod = treatThrownAsMelee ? strMod : dexMod;
  let bestAtkOverridePriority = -Infinity;
  for (const ro of rules) {
    if (ro.ruleKey !== DND35E_RULE_KEY.AttackAbilityOverride || typeof ro.value !== 'string') continue;
    if (
      ro.condition &&
      !matchesEntityTagCondition(ro.condition, defenderEval.selfTags, rangedEffectTags, attackerEval.selfTags)
    ) {
      continue;
    }
    const abMod = attackerEval.dagResult.effectiveAbilityModifiers[ro.value as AbilityId];
    if (abMod !== undefined && ro.priority >= bestAtkOverridePriority) {
      bestAtkOverridePriority = ro.priority;
      effectiveAtkAbilityMod = abMod;
    }
  }
  const baseRangedAttackBonus =
    attackerEval.dagResult.attackBonus - strMod + effectiveAtkAbilityMod + (activeMw?.enhancementBonus ?? 0);
  const pbsBonus = isPointBlank ? pointBlankRuleBonus : 0;
  const rawMountedPenalty =
    options.mountMoveState === 'run'
      ? MOUNTED_RANGED_RUN_PENALTY
      : options.mountMoveState === 'double'
        ? MOUNTED_RANGED_DOUBLE_MOVE_PENALTY
        : 0;
  const hasMountedArchery = rules.some(
    (r) => r.ruleKey === DND35E_RULE_KEY.MountedArcheryHalvePenalty && r.value === true
  );
  const mountedAttackPenalty = hasMountedArchery ? Math.trunc(rawMountedPenalty / 2) : rawMountedPenalty;

  const effectiveDmgOverride = options.damageAbilityOverride ?? activeMw?.damageAbilityOverride;
  const noAbilityDmg = options.noAbilityDamage === true || activeMw?.attackMode === 'ranged_touch';
  let effectiveStrDamageBonus = 0;
  if (noAbilityDmg) {
    effectiveStrDamageBonus = 0;
  } else if (effectiveDmgOverride !== undefined) {
    effectiveStrDamageBonus = attackerEval.dagResult.effectiveAbilityModifiers[effectiveDmgOverride] ?? 0;
  } else if (options.weaponCategory === 'thrown') {
    const isTwoHandedThrown =
      treatThrownAsMelee && attackerEval.resolvedWeapons?.primaryWeapon.handedness === 'two_handed';
    effectiveStrDamageBonus = isTwoHandedThrown ? Math.floor(strMod * 1.5) : strMod;
  } else if (options.weaponCategory === 'projectile') {
    if (strMod < 0) {
      effectiveStrDamageBonus = strMod;
    } else if (options.isCompositeBow === true || options.maxStrengthBonus !== undefined) {
      effectiveStrDamageBonus = Math.min(strMod, options.maxStrengthBonus ?? 0);
    }
  }

  const maxPrecisionRangeFt = rules.reduce((acc, r) => {
    if (r.ruleKey === DND35E_RULE_KEY.RangedPrecisionRangeFt && typeof r.value === 'number') {
      return Math.max(acc, r.value);
    }
    return acc;
  }, POINT_BLANK_RANGE_MAX_FT);
  const rangedPrecisionActive =
    options.isRangedPrecisionShot === true &&
    options.isFullAttack !== true &&
    options.distanceFt <= maxPrecisionRangeFt;
  const rangedPrecisionPoolDice = attackerEval.dndData.scalingPools?.['ranged_precision_dice'] ?? 0;
  const defenderCritImmune = isTargetImmuneToCriticalHits(defenderEval.dndData, defenderEval.selfTags, {
    attackerSelfTags: attackerEval.selfTags
  });
  const canApplyRangedPrecision =
    rangedPrecisionActive && rangedPrecisionPoolDice > 0 && !defenderCritImmune && effectiveConcealmentPercent === 0;

  const totalBab =
    attackerEval.dagResult.effectiveBab ?? aggregateProgressionChassis(attackerEval.dndData.tracks, 0).totalBab;

  let manyshotArrowCount = 1;
  if (options.useManyshot === true) {
    const hasManyshot = rules.some((r) => r.ruleKey === DND35E_RULE_KEY.ManyshotStandardVolley && r.value === true);
    if (!hasManyshot) {
      return makeAbortResult('Requires the Manyshot feat (manyshot_standard_volley).', effectiveAmmoRemaining ?? 0);
    }
    if (options.weaponCategory === 'thrown') {
      return makeAbortResult('Manyshot cannot be used with thrown weapons.', effectiveAmmoRemaining ?? 0);
    }
    if (options.distanceFt > POINT_BLANK_RANGE_MAX_FT) {
      return makeAbortResult(
        `Manyshot requires target within ${POINT_BLANK_RANGE_MAX_FT} ft.`,
        effectiveAmmoRemaining ?? 0
      );
    }
    if (totalBab < MANYSHOT_MIN_BAB) {
      return makeAbortResult(`Manyshot requires BAB +${MANYSHOT_MIN_BAB} or higher.`, effectiveAmmoRemaining ?? 0);
    }
    manyshotArrowCount = Math.min(MANYSHOT_MAX_ARROWS, 2 + Math.floor((totalBab - MANYSHOT_MIN_BAB) / 5));
    if (effectiveAmmoRemaining !== undefined && effectiveAmmoRemaining < manyshotArrowCount) {
      return makeAbortResult(`Manyshot requires at least ${manyshotArrowCount} arrows.`, effectiveAmmoRemaining);
    }
  }

  const extraFullBabMods = (attackerEval.statModifiers ?? []).filter((m) => m.targetStat === 'extra_full_bab_attacks');
  const extraFullBabAttacks =
    options.forceSingleShot === true || rangedPrecisionActive || options.useManyshot === true
      ? 0
      : Math.max(
          0,
          resolveTypedModifiers(extraFullBabMods, {
            selfTags: attackerEval.selfTags,
            targetTags: defenderEval.selfTags,
            effectTags: rangedEffectTags
          })
        );
  const iterativeCount =
    options.isFullAttack === true &&
    options.forceSingleShot !== true &&
    !rangedPrecisionActive &&
    options.useManyshot !== true
      ? getIterativeBabSequence(totalBab).length
      : 1;
  const shotPenalties: number[] = [];
  if (options.useManyshot === true) {
    shotPenalties.push(manyshotArrowCount * MANYSHOT_PENALTY_PER_ARROW);
  } else {
    for (let i = 0; i < extraFullBabAttacks; i++) {
      shotPenalties.push(0);
    }
    for (let i = 0; i < iterativeCount; i++) {
      shotPenalties.push(-i * ITERATIVE_BAB_STEP);
    }
  }

  let nextState = activeState;
  let rangedFocusBonusDice: string | undefined;
  let rangedFocusDamageType: string | undefined;
  let rangedFocusResolveAsTouch = false;
  let rangedFocusConDamage = 0;
  let rangedFocusExtraBypassTags: ReadonlyArray<string> = [];
  if ((attackerEval.dndData.armedPsionicFocusRiderFeatIds?.length ?? 0) > 0) {
    const rRider = resolvePsionicFocusRiders(
      attackerEval.dndData,
      sysContent,
      'on_weapon_strike',
      attackerEval.dndData.armedPsionicFocusRiderFeatIds
    );
    const remainingArmed = attackerEval.dndData.armedPsionicFocusRiderFeatIds!.filter(
      (id) => !rRider.appliedFeatIds.includes(id)
    );
    nextState = setDnD35EntityData(nextState, attackerId, {
      ...getDnD35EntityData(nextState, attackerId),
      armedPsionicFocusRiderFeatIds: remainingArmed.length > 0 ? remainingArmed : undefined
    });
    if (rRider.totalFocusCost > 0) {
      const expFocus = expendPsionicFocus(nextState, attackerId, rRider.totalFocusCost);
      if (expFocus.success) {
        nextState = expFocus.state;
        rangedFocusBonusDice = rRider.bonusDamageDice;
        rangedFocusDamageType = rRider.damageType;
        rangedFocusResolveAsTouch = rRider.resolveAsTouchAttack;
        rangedFocusConDamage = rRider.conDamageOnHit;
        rangedFocusExtraBypassTags = resolveFocusRiderBypassTags(rRider, attackerEval.dndData.alignment);
      }
    }
  }
  const effectiveRangedBypassTags =
    rangedFocusExtraBypassTags.length > 0
      ? Array.from(new Set([...rangedBypassTags, ...rangedFocusExtraBypassTags]))
      : rangedBypassTags;
  const strikeBonuses = resolveStrikeTargetAndDeclaredBonuses({
    state: nextState,
    attackerId,
    attackerSelfTags: attackerEval.selfTags,
    defenderModifiers: defenderEval.statModifiers,
    defenderSelfTags: defenderEval.selfTags
  });
  nextState = strikeBonuses.state;
  const totalAttackBonus =
    baseRangedAttackBonus +
    pbsBonus +
    rangePenalty +
    firingIntoMeleePenalty +
    mountedAttackPenalty +
    strikeBonuses.targetGrantedAttackBonus +
    initialUnseenStatus.unseenAttackBonus +
    (options.extraAttackBonus ?? 0);
  const flatRangedDamageBonus =
    pbsBonus +
    (attackerEval.dagResult.damageBonus - strMod) +
    strikeBonuses.targetGrantedDamageBonus +
    (activeMw?.enhancementBonus ?? 0) +
    (options.extraFlatDamage ?? 0);
  const armedBonusValue = strikeBonuses.armedDeclaredAttackBonus;
  const effectiveAttackBonus = totalAttackBonus + armedBonusValue;
  const effectiveTouch =
    options.isTouchAttack === true || activeMw?.attackMode === 'ranged_touch' || rangedFocusResolveAsTouch;
  const baseTargetAC =
    (effectiveTouch ? defenderEval.dagResult.acBreakdown.touchAC : defenderEval.dagResult.acBreakdown.fullAC) +
    effectiveCoverAcBonus;
  const flatFootedTargetAC =
    (effectiveTouch
      ? Math.min(defenderEval.dagResult.acBreakdown.touchAC, defenderEval.dagResult.acBreakdown.flatFootedAC)
      : Math.min(defenderEval.dagResult.acBreakdown.fullAC, defenderEval.dagResult.acBreakdown.flatFootedAC)) +
    effectiveCoverAcBonus;
  const postBreakAttackerEval =
    shotPenalties.length > 1
      ? (evaluateDnD35eEntityDAG(activeState, attackerId, { effectTags: rangedEffectTags }) ?? attackerEval)
      : attackerEval;
  const postBreakUnseenStatus =
    shotPenalties.length > 1
      ? evaluateUnseenAttackerStatus({
          state: activeState,
          attackerId,
          defenderId: effectiveDefenderId,
          attackerEval: postBreakAttackerEval,
          defenderEval
        })
      : initialUnseenStatus;
  const hasImmediateReturn =
    options.weaponCategory === 'thrown' &&
    (rules.some((r) => r.ruleKey === DND35E_RULE_KEY.ImmediateThrownReturn && r.value === true) ||
      attackerEval.selfTags.includes('effect:grant_returning'));
  const weaponReturned =
    options.weaponCategory === 'thrown' &&
    (hasImmediateReturn || options.returning || attackerEval.resolvedWeapons?.primaryWeapon.isReturning === true);

  let remainingAmmoCounter = effectiveAmmoRemaining;
  let shotsFired = 0;
  let hitsCount = 0;
  let anyCritConfirmed = false;
  let anyRerolledMiss = false;
  let anyDeflected = false;
  let anySnatched = false;
  let snatchedItemEntityId: EntityId | undefined;
  let cumulativeDamage = 0;
  let rangedPrecisionDiceUsed = 0;
  let ammoOutcome: 'destroyed_on_hit' | 'broken_on_miss' | 'recovered_on_floor' | 'snatched_by_defender' | 'none' =
    'none';
  let recoveredAmmoEntityId: EntityId | undefined;

  const defenderHasDeflectArrows = (defenderEval.ruleOverrides ?? []).some(
    (r) => r.ruleKey === DND35E_RULE_KEY.DeflectRangedOncePerRound && r.value === true
  );
  const defenderHasSnatchArrows = (defenderEval.ruleOverrides ?? []).some(
    (r) => r.ruleKey === DND35E_RULE_KEY.SnatchDeflectedArrow && r.value === true
  );
  const defenderImmuneToFlatFooted = isDnD35ActorImmuneToFlatFooted(defenderEval);
  const defenderCond = summarizeConditionEffects(defenderEval.dndData.conditions ?? []);
  const defenderNonFlatFootedDeniedDex = (defenderEval.dndData.conditions ?? []).some(
    (c) => c === 'blinded' || c === 'stunned' || c === 'helpless' || c === 'paralyzed' || c === 'unconscious'
  );
  const defenderIsFlatFooted =
    !defenderImmuneToFlatFooted &&
    (defenderEval.selfTags.includes('condition:flat_footed') ||
      (defenderEval.dndData.conditions ?? []).includes('flat_footed'));
  const sneakDiceCount = isPointBlank
    ? resolveSneakAttackDiceCount(attackerEval.dndData, attackerEval.selfTags, attackerEval.statModifiers)
    : 0;
  const attackerHdTotal = Math.max(
    1,
    attackerEval.dndData.tracks.reduce((sum, t) => sum + t.levels, 0)
  );
  const defenderHasFreeHand = (() => {
    const eq = getComponent(activeState, effectiveDefenderId, ComponentType.Equipment) as
      EquipmentComponent | undefined;
    if (!eq) return true;
    const occupiedMain = eq.slots.some(
      (s) => (s.id === 'main_hand' || s.slotType === 'main_hand') && s.equippedItem !== null && s.suppressed !== true
    );
    const occupiedOff = eq.slots.some(
      (s) => (s.id === 'off_hand' || s.slotType === 'off_hand') && s.equippedItem !== null && s.suppressed !== true
    );
    return !(occupiedMain && occupiedOff);
  })();

  for (let shotIdx = 0; shotIdx < shotPenalties.length; shotIdx++) {
    if (remainingAmmoCounter !== undefined && remainingAmmoCounter < 1 && !weaponReturned) {
      break;
    }
    const shotAttackerEval = shotIdx === 0 ? attackerEval : postBreakAttackerEval;
    const shotUnseenStatus = shotIdx === 0 ? initialUnseenStatus : postBreakUnseenStatus;
    const shotTargetAC = shotUnseenStatus.denyDefenderDex ? flatFootedTargetAC : baseTargetAC;
    const shotUnseenDelta =
      shotIdx === 0 ? 0 : shotUnseenStatus.unseenAttackBonus - initialUnseenStatus.unseenAttackBonus;
    const shotAttackBonus =
      effectiveAttackBonus + (shotIdx === 0 ? 0 : -armedBonusValue) + shotUnseenDelta + shotPenalties[shotIdx]!;
    let rollResult: AttackResolutionResult = resolveAttackRoll({
      attackBonus: shotAttackBonus,
      targetAC: shotTargetAC,
      weaponDice: options.weaponDice,
      strModifier: effectiveStrDamageBonus,
      handedness: 'one_handed',
      flatDamageBonus: flatRangedDamageBonus,
      critThreatMin: options.critThreatMin ?? 20,
      critMultiplier: options.critMultiplier ?? 2,
      concealmentMissChancePercent: effectiveConcealmentPercent,
      ...(effectiveNonVisualMissPercent > 0 ? { nonVisualMissChancePercent: effectiveNonVisualMissPercent } : {}),
      ...(shotAttackerEval.dagResult.outgoingMissChancePercent !== undefined &&
      shotAttackerEval.dagResult.outgoingMissChancePercent > 0
        ? { outgoingMissChancePercent: shotAttackerEval.dagResult.outgoingMissChancePercent }
        : {}),
      ...(options.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {}),
      ...(options.forcedConfirmRoll !== undefined ? { forcedConfirmRoll: options.forcedConfirmRoll } : {}),
      ...(options.take10OnAttackRoll !== undefined ? { take10OnAttackRoll: options.take10OnAttackRoll } : {}),
      ...(options.rerollOnMiss !== undefined ? { rerollOnMiss: options.rerollOnMiss } : {})
    });

    const rerollPhase = runAttackRollWithDeclarativeReroll({
      state: nextState,
      attackerId,
      rollLabel: 'ranged attack',
      initialResult: rollResult,
      skipReroll: options.take10OnAttackRoll === true,
      retryRoll: (bonusDelta) =>
        resolveAttackRoll({
          attackBonus: shotAttackBonus + bonusDelta,
          targetAC: shotTargetAC,
          weaponDice: options.weaponDice,
          strModifier: effectiveStrDamageBonus,
          handedness: 'one_handed',
          flatDamageBonus: flatRangedDamageBonus,
          critThreatMin: options.critThreatMin ?? 20,
          critMultiplier: options.critMultiplier ?? 2,
          ...(options.forcedConfirmRoll !== undefined ? { forcedConfirmRoll: options.forcedConfirmRoll } : {})
        })
    });
    nextState = rerollPhase.state;
    rollResult = rerollPhase.rerolled ? { ...rerollPhase.rollResult, rerolledMiss: true } : rerollPhase.rollResult;

    const arrowsThisShot = options.useManyshot === true ? manyshotArrowCount : 1;
    shotsFired += arrowsThisShot;
    let shotHit = rollResult.hit;
    let interceptedByDecoy = false;
    const decoyPhase = runDecoyInterceptionPhase({
      state: nextState,
      attackerId,
      defenderId: effectiveDefenderId,
      rollResult,
      attackerEval: shotAttackerEval,
      defenderEval,
      attackerSelfTags: shotAttackerEval.selfTags,
      defenderSelfTags: defenderEval.selfTags,
      ...(options.forcedDecoyRoll !== undefined ? { forcedDecoyRoll: options.forcedDecoyRoll } : {})
    });
    nextState = decoyPhase.state;
    if (decoyPhase.intercepted) {
      interceptedByDecoy = true;
      shotHit = false;
    }

    let shotSnatched = false;
    const defenderDeniedDexThisShot =
      (shotUnseenStatus.denyDefenderDex && !defenderImmuneToFlatFooted) ||
      defenderNonFlatFootedDeniedDex ||
      (defenderCond.losesDexToAC && !defenderImmuneToFlatFooted);
    const defenderCanPerceiveArrow =
      !defenderIsFlatFooted && !(shotUnseenStatus.attackerUnseenByDefender && !defenderImmuneToFlatFooted);
    if (shotHit && !interceptedByDecoy && defenderHasDeflectArrows && defenderCanPerceiveArrow && defenderHasFreeHand) {
      const defDoctrine = getComponent(nextState, effectiveDefenderId, ComponentType.TacticalDoctrine) as
        TacticalDoctrineComponent | undefined;
      if (canUseTriggeredReactionThisRound(defDoctrine, DND35E_RULE_KEY.DeflectRangedOncePerRound, 1)) {
        nextState = addComponent(
          nextState,
          effectiveDefenderId,
          incrementTriggeredReactionUse(defDoctrine, DND35E_RULE_KEY.DeflectRangedOncePerRound)
        );
        shotHit = false;
        anyDeflected = true;
        if (defenderHasSnatchArrows) {
          shotSnatched = true;
          anySnatched = true;
          nextState = addMessage(
            nextState,
            'Defender snatches the incoming ranged projectile out of the air!',
            MessageLogCategory.CombatMiss
          );
        } else {
          nextState = addMessage(
            nextState,
            'Incoming ranged weapon attack is deflected away!',
            MessageLogCategory.CombatMiss
          );
        }
      }
    }
    let precisionBonus = 0;
    if (shotHit && canApplyRangedPrecision && shotIdx === 0) {
      precisionBonus = Math.max(0, evaluateDiceExpression(`${rangedPrecisionPoolDice}d8`).total);
      rangedPrecisionDiceUsed = rangedPrecisionPoolDice;
    }
    if (shotHit && options.extraDamageDice) {
      precisionBonus += Math.max(0, evaluateDiceExpression(options.extraDamageDice).total);
    }
    let sneakAttackBonus = 0;
    if (shotHit && sneakDiceCount > 0 && isPointBlank) {
      const sneakRes = resolvePrecisionDamageOnHit({
        sneakAttackDice: sneakDiceCount,
        isFlanking: false,
        isTargetDeniedDex: defenderDeniedDexThisShot,
        targetImmuneToCrits: defenderCritImmune,
        fortificationNegated: rollResult.precisionNegated === true,
        concealmentMissChance: effectiveConcealmentPercent,
        attackerSelfTags: shotAttackerEval.selfTags,
        targetSelfTags: defenderEval.selfTags
      });
      sneakAttackBonus = sneakRes.damage;
    }
    let extraManyshotDamage = 0;
    if (shotHit && arrowsThisShot > 1) {
      for (let extraIdx = 1; extraIdx < arrowsThisShot; extraIdx++) {
        const extraRoll = evaluateDiceExpression(options.weaponDice).total;
        extraManyshotDamage += Math.max(1, extraRoll + effectiveStrDamageBonus + flatRangedDamageBonus);
      }
    }
    let riderAlignedBonus = 0;
    let riderAlignedDamageType = 'positive';
    if (shotHit && attackerWeaponRiders.length > 0) {
      const riderEval = evaluateDeclarativeWeaponStrikeRiders({
        riders: attackerWeaponRiders,
        isCriticalConfirmed: rollResult.isCriticalConfirmed,
        critMultiplier: options.critMultiplier ?? 2,
        attackerHd: attackerHdTotal,
        attackerAbilityMods: shotAttackerEval.dagResult.effectiveAbilityModifiers,
        defenderSaveMods: defenderEval.dagResult.saves,
        attackerTags: shotAttackerEval.selfTags,
        defenderTags: defenderEval.selfTags,
        weaponTags: strikeWeaponTags,
        effectTags: rangedEffectTags,
        attackerSize: shotAttackerEval.dagResult.effectiveSize,
        defenderSize: defenderEval.dagResult.effectiveSize,
        priorHitsOnTarget: hitsCount,
        currentRound: nextState.globalTurn ?? 1
      });
      if (riderEval.bonusAlignedDamage > 0) {
        riderAlignedBonus = riderEval.bonusAlignedDamage;
        riderAlignedDamageType = riderEval.alignedDamageTypes[0] ?? 'positive';
      }
    }
    const rawShotDamage = shotHit
      ? rollResult.totalDamage + extraManyshotDamage + precisionBonus + sneakAttackBonus
      : 0;
    if (rollResult.isCriticalConfirmed) anyCritConfirmed = true;
    if (rollResult.rerolledMiss === true) anyRerolledMiss = true;

    if (shotHit) {
      hitsCount += arrowsThisShot;
      const damageEntries: StrikeDamageEntry[] = [];
      if (rawShotDamage > 0) {
        damageEntries.push({
          baseAmount: rawShotDamage,
          ...(effectiveIncomingDamageMultiplier !== undefined
            ? { incomingDamageMultiplier: effectiveIncomingDamageMultiplier }
            : {}),
          tags: [
            DND35E_COMBAT_EFFECT_TAG.Ranged,
            'physical',
            options.damageType ?? 'piercing',
            ...effectiveRangedBypassTags
          ]
        });
      }
      if (shotIdx === 0 && rangedFocusBonusDice) {
        const focusExtra = Math.max(0, evaluateDiceExpression(rangedFocusBonusDice).total);
        if (focusExtra > 0) {
          damageEntries.push({
            baseAmount: focusExtra,
            ...(effectiveIncomingDamageMultiplier !== undefined
              ? { incomingDamageMultiplier: effectiveIncomingDamageMultiplier }
              : {}),
            tags: [
              DND35E_COMBAT_EFFECT_TAG.Ranged,
              'psionic',
              rangedFocusDamageType ?? 'untyped',
              ...effectiveRangedBypassTags
            ]
          });
        }
      }
      if (riderAlignedBonus > 0) {
        damageEntries.push({
          baseAmount: riderAlignedBonus,
          ...(effectiveIncomingDamageMultiplier !== undefined
            ? { incomingDamageMultiplier: effectiveIncomingDamageMultiplier }
            : {}),
          tags: [DND35E_COMBAT_EFFECT_TAG.Ranged, riderAlignedDamageType, ...effectiveRangedBypassTags]
        });
      }
      if (damageEntries.length > 0) {
        const dmgBatch = queueAndProcessStrikeDamage({
          state: nextState,
          attackerId,
          defenderId: effectiveDefenderId,
          entries: damageEntries,
          processImmediately: true
        });
        nextState = dmgBatch.state;
        cumulativeDamage += dmgBatch.totalScaledAmount;
      }
      if (shotIdx === 0 && rangedFocusConDamage > 0) {
        nextState = applyDnD35eAbilityLossToActor(
          nextState,
          effectiveDefenderId,
          [{ ability: 'con', kind: 'damage', amount: rangedFocusConDamage }],
          { killerId: attackerId }
        ).state;
      }
    }

    if (shotSnatched && options.ammoItemEntityId !== undefined) {
      const snatchedSourceComp = getComponent(nextState, options.ammoItemEntityId, ComponentType.Item) as
        ItemComponent | undefined;
      const snatchedDef = snatchedSourceComp
        ? getDnD35ItemDefinition(nextState.campaign, snatchedSourceComp.itemId)
        : undefined;
      const snatchedRenderable = getComponent(nextState, options.ammoItemEntityId, ComponentType.Renderable) as
        RenderableComponent | undefined;
      nextState = consumeOneChargeOrDestroyActorItem(nextState, attackerId, options.ammoItemEntityId);
      if (snatchedSourceComp) {
        const [afterSpawn, caughtId] = createEntity(nextState);
        nextState = addComponent(afterSpawn, caughtId, {
          type: ComponentType.Item,
          itemId: snatchedSourceComp.itemId,
          instanceId: toItemInstanceId(`${snatchedSourceComp.itemId}_snatched_${caughtId}`),
          charges: 1,
          ...(snatchedSourceComp.casterLevel !== undefined ? { casterLevel: snatchedSourceComp.casterLevel } : {}),
          ...(snatchedSourceComp.enhancements !== undefined
            ? { enhancements: [...snatchedSourceComp.enhancements] }
            : {})
        });
        if (snatchedRenderable) {
          nextState = addComponent(nextState, caughtId, snatchedRenderable);
        } else if (snatchedDef) {
          nextState = addComponent(nextState, caughtId, {
            type: ComponentType.Renderable,
            glyph: snatchedDef.glyph,
            fg: snatchedDef.fg,
            bg: snatchedDef.bg
          });
        }
        const defInv = getComponent(nextState, effectiveDefenderId, ComponentType.Inventory) as
          InventoryComponent | undefined;
        nextState = addComponent(nextState, effectiveDefenderId, {
          type: ComponentType.Inventory,
          items: [...(defInv?.items ?? []), caughtId],
          baseCapacity: defInv?.baseCapacity ?? 30,
          ...(defInv?.currencyBalance !== undefined ? { currencyBalance: defInv.currencyBalance } : {})
        });
        ammoOutcome = 'snatched_by_defender';
        snatchedItemEntityId = caughtId;
      }
    } else if (options.ammoItemEntityId !== undefined && !weaponReturned) {
      const ammoComp = getComponent(nextState, options.ammoItemEntityId, ComponentType.Item) as
        ItemComponent | undefined;
      const ammoDef = ammoComp ? getDnD35ItemDefinition(nextState.campaign, ammoComp.itemId) : undefined;
      const ammoRenderable = getComponent(nextState, options.ammoItemEntityId, ComponentType.Renderable) as
        RenderableComponent | undefined;
      const breakage = ammoDef?.ammunitionBreakage;
      for (let m = 0; m < arrowsThisShot; m++) {
        nextState = consumeOneChargeOrDestroyActorItem(nextState, attackerId, options.ammoItemEntityId);
      }

      if (ammoComp && breakage) {
        if (shotHit && breakage.destroyOnHit) {
          ammoOutcome = 'destroyed_on_hit';
        } else if (!shotHit) {
          const rollPct = options.forcedBreakageRollPercent ?? Math.floor(rng.getUniform() * 100) + 1;
          const breaksOnMiss = rollPct <= breakage.missBreakChancePercent;
          if (breaksOnMiss || !breakage.recoverableOnMissSurvive) {
            ammoOutcome = 'broken_on_miss';
          } else {
            const defPos = getComponent(nextState, effectiveDefenderId, ComponentType.Position) as
              PositionComponent | undefined;
            const [afterSpawn, floorAmmoId] = createEntity(nextState);
            nextState = addComponent(afterSpawn, floorAmmoId, {
              type: ComponentType.Position,
              x: defPos?.x ?? 0,
              y: defPos?.y ?? 0,
              ...(defPos?.z !== undefined ? { z: defPos.z } : {})
            });
            nextState = addComponent(nextState, floorAmmoId, {
              type: ComponentType.Item,
              itemId: ammoComp.itemId,
              instanceId: toItemInstanceId(`${ammoComp.itemId}_recovered_${floorAmmoId}`),
              charges: 1,
              ...(ammoComp.casterLevel !== undefined ? { casterLevel: ammoComp.casterLevel } : {}),
              ...(ammoComp.enhancements !== undefined ? { enhancements: [...ammoComp.enhancements] } : {})
            });
            if (ammoRenderable) {
              nextState = addComponent(nextState, floorAmmoId, ammoRenderable);
            } else if (ammoDef) {
              nextState = addComponent(nextState, floorAmmoId, {
                type: ComponentType.Renderable,
                glyph: ammoDef.glyph,
                fg: ammoDef.fg,
                bg: ammoDef.bg
              });
            }
            ammoOutcome = 'recovered_on_floor';
            recoveredAmmoEntityId = floorAmmoId;
          }
        }
      } else if (ammoComp) {
        ammoOutcome = shotHit ? 'destroyed_on_hit' : 'broken_on_miss';
      }
    }

    if (remainingAmmoCounter !== undefined && (!weaponReturned || shotSnatched)) {
      remainingAmmoCounter = Math.max(0, remainingAmmoCounter - arrowsThisShot);
    }
  }

  if (
    options.weaponCategory === 'thrown' &&
    hitsCount > 0 &&
    attackerEval.selfTags.includes('effect:blood_rain_stance')
  ) {
    nextState = applyStatusEffect(nextState, effectiveDefenderId, 'bsb_blood_rain_bleed', 100, attackerId, undefined, {
      displayName: 'Blood Rain Bleed',
      isPermanent: true,
      polarity: 'debuff',
      grantedTags: ['effect:clears_on_heal']
    });
  }

  if (shotsFired > 0) {
    const afterAnyRes = evaluateAttackMartialCounters({
      state: nextState,
      defenderId: effectiveDefenderId,
      attackerId,
      triggerWindow: 'after_any_attack',
      allowAutoPausePrompt: false
    });
    nextState = afterAnyRes.state;
  }

  const ammoRemainingAfter = remainingAmmoCounter ?? 0;

  return {
    state: nextState,
    allowed: true,
    hit: hitsCount > 0,
    isCriticalConfirmed: anyCritConfirmed,
    rangePenalty,
    firingIntoMeleePenalty,
    ...(mountedAttackPenalty !== 0 ? { mountedAttackPenalty } : {}),
    effectiveCoverAcBonus,
    effectiveConcealmentPercent,
    pointBlankBonusApplied: isPointBlank && pbsBonus > 0,
    effectiveStrDamageBonus,
    totalAttackBonus: effectiveAttackBonus,
    totalDamage: cumulativeDamage,
    ammoRemainingAfter,
    ammoOutcome,
    ...(recoveredAmmoEntityId !== undefined ? { recoveredAmmoEntityId } : {}),
    weaponReturned,
    rerolledMiss: anyRerolledMiss,
    shotsFired,
    hitsCount,
    ...(options.useManyshot === true ? { manyshotArrowCount } : {}),
    ...(rangedPrecisionDiceUsed > 0 ? { rangedPrecisionDiceUsed } : {}),
    ...(anyDeflected ? { deflected: true } : {}),
    ...(anySnatched ? { snatched: true } : {}),
    ...(snatchedItemEntityId !== undefined ? { snatchedItemEntityId } : {}),
    ...(shotOnTheRunProvokesAoO !== undefined ? { provokesAoOFromTarget: shotOnTheRunProvokesAoO } : {})
  };
}
