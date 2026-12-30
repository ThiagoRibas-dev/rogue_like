/**
 * @file Tome of Battle Strike maneuver execution unit (`executeStrikeUnit` + `executeAoEStrike`).
 * Enforces Rule #22 `Validate → Execute → Commit` with zero early commit on deferred prompts.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { expendTacticalDeckCard } from '../../../systems/tactical_deck.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type StructuralComponent
} from '../../../types/components.types.ts';
import { IntentType } from '../../../types/intents/intent.enum.ts';
import { commitCapabilityActionCost, type CapabilityActionCost } from '../capabilities/capability_action_economy.ts';
import { executeUnifiedCapabilityEffects } from '../capabilities/capability_effect_bridge.ts';
import { processDnD35eDamage, resolveDnD35eMeleeAttack } from '../cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_MANEUVER_KEY, DR_BYPASS_KEY } from '../constants/protocol_keys.constants.ts';
import { isOriginSuppressedByAntimagic } from '../modifiers/capability_units.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { isTargetWithinMeleeReach } from '../spatial/footprint_resolver.ts';
import { resolveAoESaveTargetIds } from './aoe_save_payload_engine.ts';
import { executeDnD35eChargeAction } from './charge_resolver.ts';
import type { StrikeManeuverOverlay } from './strike_on_hit_effects.ts';
import {
  executeManeuverRangedTouchStrike,
  resolvePreAttackSkillCheckOutcome,
  resolveStrikeMultiTargets
} from './maneuver_strike_modes.ts';
import { isHostile } from '../../../utils/faction.ts';
import {
  blockManeuverInitiation,
  checkInitiationActionCost,
  resolveManeuverSaveAbilityMod,
  resolveManeuverStatBonus,
  resolveOwningDeckAndIl,
  type ManeuverInitiationResult,
  type ManeuverTypeExecutionContext
} from './maneuver_initiation_helpers.ts';

const AOE_MANEUVER_SHAPES: ReadonlySet<string> = new Set(['cone', 'line', 'burst', 'spread', 'emanation', 'cylinder']);

function executeAoEStrike(
  ctx: ManeuverTypeExecutionContext,
  deckId: string,
  initiatorLevel: number,
  costGate: { readonly allowed: true; readonly consumedDualBoostLatch: boolean }
): ManeuverInitiationResult {
  const { state, actorId, maneuverDef, rawDnd, sysContent, options } = ctx;
  const strikeProfile = maneuverDef.strikeProfile;
  const strikeTags = ['maneuver:strike', `discipline:${maneuverDef.discipline}`];
  const actorEval = evaluateDnD35eEntityDAG(state, actorId);
  const saveDcBonus = resolveManeuverStatBonus(actorEval, 'maneuver_save_dc', strikeTags);
  const abilityMod = resolveManeuverSaveAbilityMod(actorEval, maneuverDef.saveDcAbility);
  const saveDc = 10 + maneuverDef.level + abilityMod + saveDcBonus + (strikeProfile?.aoeSaveDcBonus ?? 0);
  const aoeShape = maneuverDef.aoeShape ?? 'cone';
  const aoeRangeFt = maneuverDef.aoeRadiusFt ?? 30;
  const actorPos = (getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined) ?? {
    x: 0,
    y: 0
  };
  let targetIds = resolveAoESaveTargetIds(state, {
    attackerId: actorId,
    shape: aoeShape,
    rangeFt: aoeRangeFt,
    targetPos: options?.targetPos,
    useGeometricShapeTiles: true,
    ...(strikeProfile?.aoeExcludeAllyTags === true ? { excludeAllies: true } : {})
  });
  if (strikeProfile?.aoeExcludeAllyTags === true) {
    targetIds = targetIds.filter((tid) => tid !== actorId && isHostile(state, actorId, tid));
  }
  const saveType = strikeProfile?.aoeSaveType ?? maneuverDef.saveType ?? 'ref';
  const rawSaveEffect = strikeProfile?.aoeSaveEffect ?? maneuverDef.saveEffect ?? 'half';
  const saveEffect: 'negates' | 'half' | 'partial' | 'none' = rawSaveEffect === 'none' ? 'none' : rawSaveEffect;
  const totalBab = aggregateProgressionChassis(
    rawDnd.tracks,
    actorEval?.dagResult.effectiveAbilityModifiers.con ?? 0,
    rawDnd.levelAdjustment ?? 0
  ).totalBab;
  const damageTags = Array.from(new Set([...(maneuverDef.descriptors ?? []), 'maneuver', ...strikeTags]));

  const unifiedRes = executeUnifiedCapabilityEffects({
    state,
    casterId: actorId,
    casterLevel: initiatorLevel,
    targetPos: options?.targetPos ?? actorPos,
    targetIds,
    descriptor: {
      id: maneuverDef.id,
      name: maneuverDef.name,
      sourceOrigin: maneuverDef.sourceOrigin,
      description: maneuverDef.description,
      level: maneuverDef.level,
      school: maneuverDef.discipline,
      ...(maneuverDef.descriptors !== undefined ? { descriptors: maneuverDef.descriptors } : {}),
      classification: maneuverDef.classification,
      actionCost: maneuverDef.actionCost,
      rangeType: 'personal',
      ...(maneuverDef.aoeShape !== undefined ? { aoeShape: maneuverDef.aoeShape } : {}),
      aoeRadiusFt: aoeRangeFt,
      saveType,
      saveEffect,
      effectUnits: maneuverDef.effectUnits ?? [],
      tags: damageTags
    },
    castId: `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${maneuverDef.id}:${state.globalTurn}`,
    effectiveSaveDc: saveDc,
    casterAbilityMod: abilityMod,
    totalBab,
    ...(actorEval?.statModifiers !== undefined ? { casterStatModifiers: actorEval.statModifiers } : {}),
    casterSelfTags: actorEval?.selfTags ?? ctx.selfTags,
    ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {}),
    ...(strikeProfile?.aoeDamageDice !== undefined
      ? {
          aoeSavePayload: {
            damageDice: strikeProfile.aoeDamageDice,
            damageTypes: [strikeProfile.aoeDamageType ?? 'fire'],
            damageTags,
            saveType,
            saveEffect,
            saveDc,
            checkAntimagicCone: isOriginSuppressedByAntimagic(maneuverDef.classification),
            ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {})
          }
        }
      : {}),
    sysContent
  });

  let nextState = expendTacticalDeckCard(unifiedRes.state, actorId, deckId, maneuverDef.id).state;
  nextState = commitCapabilityActionCost(nextState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
    skipActionBudgetCheck: options?.skipActionBudgetCheck,
    consumedDualBoostLatch: costGate.consumedDualBoostLatch
  });
  return { state: nextState, success: true };
}

/** Executes a Tome of Battle melee, charge, ranged-touch, or AoE Strike maneuver under Rule #22 `Validate → Execute → Commit`. */
export function executeStrikeUnit(ctx: ManeuverTypeExecutionContext): ManeuverInitiationResult {
  const { state, actorId, maneuverDef, rawDnd, sysContent, targetEntityId, options } = ctx;
  const strikeTags = ['maneuver:strike', `discipline:${maneuverDef.discipline}`];
  const costGate = checkInitiationActionCost(ctx, strikeTags);
  if ('result' in costGate) return costGate.result;

  const { deckId, initiatorLevel } = resolveOwningDeckAndIl(state, actorId, maneuverDef.id, rawDnd, sysContent);
  if (!deckId) {
    return blockManeuverInitiation(
      state,
      actorId,
      'Not Granted',
      `${maneuverDef.name} is not currently granted and ready to initiate.`
    );
  }

  const strikeProfile = maneuverDef.strikeProfile;
  if (strikeProfile?.rangedTouchAttack === true) {
    return executeManeuverRangedTouchStrike(ctx, deckId, initiatorLevel, costGate);
  }
  if (
    strikeProfile?.aoeDamageDice !== undefined ||
    (maneuverDef.aoeShape !== undefined && AOE_MANEUVER_SHAPES.has(maneuverDef.aoeShape))
  ) {
    return executeAoEStrike(ctx, deckId, initiatorLevel, costGate);
  }

  if (targetEntityId === undefined) {
    return blockManeuverInitiation(state, actorId, 'No Target', `${maneuverDef.name}: requires a target.`);
  }
  const targetFighter = getComponent(state, targetEntityId, ComponentType.Fighter) as FighterComponent | undefined;
  const targetStructural = getComponent(state, targetEntityId, ComponentType.Structural) as
    StructuralComponent | undefined;
  if (!targetFighter && targetStructural && !strikeProfile?.allowStructuralTarget) {
    return blockManeuverInitiation(state, actorId, 'Invalid Target', `${maneuverDef.name}: cannot target objects.`);
  }
  if (!targetFighter && !targetStructural) {
    return { state, success: false, reason: 'Invalid strike target.' };
  }

  const attackerEval = evaluateDnD35eEntityDAG(state, actorId);
  if (attackerEval && !attackerEval.canAttack) {
    return blockManeuverInitiation(
      state,
      actorId,
      'Total Defense',
      `Cannot initiate ${maneuverDef.name} while in Total Defense stance!`,
      MessageLogCategory.CombatMiss
    );
  }

  const hasChargeProfile = strikeProfile?.chargeProfile !== undefined;
  if (!hasChargeProfile) {
    const reachCheck = isTargetWithinMeleeReach(state, actorId, targetEntityId, attackerEval);
    if (!reachCheck.inReach) {
      return blockManeuverInitiation(
        state,
        actorId,
        'Out of Reach',
        `${maneuverDef.name}: target is out of melee reach (${reachCheck.distanceFt} ft; reach ${reachCheck.band.maxReachFt} ft).`
      );
    }
  }

  if (strikeProfile?.dualWeaponStrike?.requireTwoWeapons) {
    const hasPrimary = attackerEval?.attackRoutine.strikes.some((s) => s.attackSource === 'manufactured_primary');
    const hasOffhand = attackerEval?.attackRoutine.strikes.some((s) => s.attackSource === 'manufactured_offhand');
    if (!hasPrimary || !hasOffhand) {
      return blockManeuverInitiation(
        state,
        actorId,
        'Two Weapons',
        `${maneuverDef.name}: requires wielding a weapon in each hand.`
      );
    }
  }

  const preCheck = resolvePreAttackSkillCheckOutcome(state, actorId, targetEntityId, maneuverDef, options);
  if (preCheck.negated) {
    let failState = state;
    if (preCheck.log !== undefined) failState = addMessage(failState, preCheck.log.text, preCheck.log.category);
    failState = expendTacticalDeckCard(failState, actorId, deckId, maneuverDef.id).state;
    failState = commitCapabilityActionCost(failState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
      skipActionBudgetCheck: options?.skipActionBudgetCheck,
      consumedDualBoostLatch: costGate.consumedDualBoostLatch
    });
    return { state: failState, success: true };
  }

  const extraFlatAttack = resolveManeuverStatBonus(attackerEval, 'maneuver_strike_attack', strikeTags);
  const extraFlatDamage =
    (strikeProfile?.extraFlatDamage ?? 0) +
    resolveManeuverStatBonus(attackerEval, 'maneuver_strike_damage', strikeTags);
  const saveDcBonus = resolveManeuverStatBonus(attackerEval, 'maneuver_save_dc', strikeTags);
  const combinedAttackOffset =
    preCheck.attackBonusOffset +
    (strikeProfile?.dualWeaponStrike?.attackPenaltyAll ?? 0) +
    (strikeProfile?.attackPenaltyAll ?? 0) +
    (strikeProfile?.attackBonusAll ?? 0) +
    extraFlatAttack;
  const effectiveExtraDamageDice = preCheck.extraDamageDice ?? strikeProfile?.extraDamageDice;
  const combinedDamageMult = (strikeProfile?.damageMultiplier ?? 1) * (preCheck.damageMultiplier ?? 1);
  const routineMode =
    strikeProfile?.dualWeaponStrike !== undefined &&
    (strikeProfile.attackRoutineMode === undefined || strikeProfile.attackRoutineMode === 'single')
      ? 'dual_weapon'
      : (strikeProfile?.attackRoutineMode ?? 'single');

  const strikeOverlay: StrikeManeuverOverlay = {
    maneuverId: maneuverDef.id,
    maneuverName: maneuverDef.name,
    initiatorLevel,
    disciplineId: maneuverDef.discipline,
    level: maneuverDef.level,
    classification: maneuverDef.classification,
    ...((maneuverDef.saveType ?? strikeProfile?.saveType)
      ? { saveType: maneuverDef.saveType ?? strikeProfile?.saveType }
      : {}),
    ...((maneuverDef.saveEffect ?? strikeProfile?.saveEffect)
      ? { saveEffect: maneuverDef.saveEffect ?? strikeProfile?.saveEffect }
      : {}),
    ...(maneuverDef.saveDcAbility !== undefined ? { saveDcAbility: maneuverDef.saveDcAbility } : {}),
    ...(effectiveExtraDamageDice !== undefined ? { extraDamageDice: effectiveExtraDamageDice } : {}),
    ...(extraFlatDamage !== 0 ? { extraFlatDamage } : {}),
    ...(combinedDamageMult !== 1 ? { damageMultiplier: combinedDamageMult } : {}),
    ...(saveDcBonus !== 0 ? { saveDcBonus } : {}),
    extraBypassTags: strikeProfile?.bypassesAllDrAndHardness ? [DR_BYPASS_KEY.All] : [],
    ...(strikeProfile?.bypassDamageReductionTypes?.length
      ? { bypassDamageReductionTypes: strikeProfile.bypassDamageReductionTypes }
      : {}),
    ...(strikeProfile?.convertsAllWeaponDamageType !== undefined
      ? { convertsAllWeaponDamageType: strikeProfile.convertsAllWeaponDamageType }
      : {}),
    ...(strikeProfile?.noStrengthBonus === true ? { noStrengthBonus: true } : {}),
    ...(strikeProfile?.skillReplacesDamage !== undefined
      ? { skillReplacesDamage: strikeProfile.skillReplacesDamage }
      : {}),
    ...(strikeProfile?.woundedTargetBonusDice !== undefined
      ? { woundedTargetBonusDice: strikeProfile.woundedTargetBonusDice }
      : {}),
    ...(strikeProfile?.postHitAoe !== undefined ? { postHitAoe: strikeProfile.postHitAoe } : {}),
    ...(maneuverDef.effectUnits?.length ? { effectUnits: maneuverDef.effectUnits } : {}),
    ...(strikeProfile?.reactiveTriggers?.length ? { reactiveTriggers: strikeProfile.reactiveTriggers } : {}),
    ...(strikeProfile?.onHitTargetStatus !== undefined ? { onHitTargetStatus: strikeProfile.onHitTargetStatus } : {}),
    ...(strikeProfile?.onHitHeal !== undefined ? { onHitHeal: strikeProfile.onHitHeal } : {}),
    ...(strikeProfile?.touchAttackOnly === true ? { touchAttackOnly: true } : {}),
    ...(strikeProfile?.dealsNoHpDamage === true ? { dealsNoHpDamage: true } : {}),
    ...(strikeProfile?.weaponStrikeRiders?.length ? { weaponStrikeRiders: strikeProfile.weaponStrikeRiders } : {}),
    ...(preCheck.flatFooted ? { targetFlatFootedForStrike: true } : {}),
    ...(combinedAttackOffset !== 0 ? { attackBonusOffset: combinedAttackOffset } : {}),
    ...(options?.preferredHealRecipientId !== undefined
      ? { preferredHealRecipientId: options.preferredHealRecipientId }
      : {}),
    ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {}),
    ...(options?.forcedDamageRolls !== undefined ? { forcedDamageRolls: options.forcedDamageRolls } : {})
  };

  const deferredStrikeManeuver = {
    deckId,
    maneuverId: maneuverDef.id,
    actionCost: maneuverDef.actionCost,
    ...(costGate.consumedDualBoostLatch ? { consumedDualBoostLatch: true } : {}),
    ...(options?.skipActionBudgetCheck === true ? { skipActionBudgetCheck: true } : {}),
    ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {}),
    ...(options?.forcedPreAttackSkillRoll !== undefined
      ? { forcedPreAttackSkillRoll: options.forcedPreAttackSkillRoll }
      : {}),
    ...(options?.preferredHealRecipientId !== undefined
      ? { preferredHealRecipientId: options.preferredHealRecipientId }
      : {})
  };

  if (strikeProfile?.chargeProfile) {
    const chargeRes = executeDnD35eChargeAction(state, actorId, targetEntityId, {
      ...(options?.chargeWaypointPos
        ? { waypointPos: { x: options.chargeWaypointPos.x, y: options.chargeWaypointPos.y } }
        : {}),
      chargeProfileOverride: strikeProfile.chargeProfile,
      ...(options?.skipChargeMovementOnReplay === true ? { skipChargeMovementOnReplay: true } : {}),
      skipActionBudgetCheck: true,
      strikeOverlay,
      attackRoutineMode: routineMode,
      ...(options?.skipOffTurnReactions === true ? { skipOffTurnReactions: true } : {}),
      ...(options?.defenseAcFloor !== undefined ? { defenseAcFloor: options.defenseAcFloor } : {}),
      ...(options?.extraDefenderAcBonus !== undefined ? { extraDefenderAcBonus: options.extraDefenderAcBonus } : {}),
      ...(options?.incomingDamageMultiplier !== undefined
        ? { incomingDamageMultiplier: options.incomingDamageMultiplier }
        : {}),
      ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {}),
      ...(options?.forcedDamageRolls !== undefined ? { forcedDamageRolls: options.forcedDamageRolls } : {}),
      deferredStrikeManeuver
    });
    if (!chargeRes.success) return { state: chargeRes.state, success: false };
    if (chargeRes.deferred === true) return { state: chargeRes.state, success: true, deferred: true };
    let runningState = chargeRes.state;
    if (preCheck.log !== undefined) runningState = addMessage(runningState, preCheck.log.text, preCheck.log.category);
    runningState = expendTacticalDeckCard(runningState, actorId, deckId, maneuverDef.id).state;
    runningState = commitCapabilityActionCost(runningState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
      skipActionBudgetCheck: options?.skipActionBudgetCheck,
      consumedDualBoostLatch: costGate.consumedDualBoostLatch
    });
    return { state: processDnD35eDamage(runningState), success: true };
  }

  const targetList = resolveStrikeMultiTargets(
    state,
    actorId,
    targetEntityId,
    strikeProfile?.multiTargetMode ?? 'single',
    attackerEval
  );
  let runningState = state;
  let anySucceeded = false;
  for (let i = 0; i < targetList.length; i++) {
    const tid = targetList[i]!;
    const meleeRes = resolveDnD35eMeleeAttack(
      runningState,
      { type: IntentType.MeleeAttack, entityId: actorId, defenderId: tid },
      {
        skipActionBudgetCheck: true,
        forceSingleStrike: routineMode === 'single',
        ...(routineMode === 'dual_weapon' ? { dualWeaponStrike: true } : {}),
        attackRoutineMode: routineMode,
        allowStructuralTarget: strikeProfile?.allowStructuralTarget ?? false,
        enforceReach: true,
        strikeOverlay,
        ...(i > 0 || options?.skipOffTurnReactions === true ? { skipOffTurnReactions: true } : {}),
        ...(i === 0 && options?.defenseAcFloor !== undefined ? { defenseAcFloor: options.defenseAcFloor } : {}),
        ...(i === 0 && options?.extraDefenderAcBonus !== undefined
          ? { extraDefenderAcBonus: options.extraDefenderAcBonus }
          : {}),
        ...(options?.incomingDamageMultiplier !== undefined
          ? { incomingDamageMultiplier: options.incomingDamageMultiplier }
          : {}),
        ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {}),
        ...(options?.forcedDamageRolls !== undefined ? { forcedDamageRolls: options.forcedDamageRolls } : {}),
        ...(i === 0 ? { deferredStrikeManeuver } : {})
      }
    );
    runningState = meleeRes.state;
    if (meleeRes.deferred === true) return { state: runningState, success: true, deferred: true };
    if (meleeRes.success) anySucceeded = true;
  }
  if (!anySucceeded) return { state: runningState, success: false };

  if (preCheck.log !== undefined) runningState = addMessage(runningState, preCheck.log.text, preCheck.log.category);
  runningState = expendTacticalDeckCard(runningState, actorId, deckId, maneuverDef.id).state;
  runningState = commitCapabilityActionCost(runningState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
    skipActionBudgetCheck: options?.skipActionBudgetCheck,
    consumedDualBoostLatch: costGate.consumedDualBoostLatch
  });
  return { state: processDnD35eDamage(runningState), success: true };
}
