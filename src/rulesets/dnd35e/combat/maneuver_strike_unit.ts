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
import { rollD20 } from '../math/dice.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { getDnD35eActorSkillModifier } from '../skills/trade_social_checks.ts';
import { isTargetWithinMeleeReach } from '../spatial/footprint_resolver.ts';
import { resolveAoESaveTargetIds } from './aoe_save_payload_engine.ts';
import type { StrikeManeuverOverlay } from './combat_exchange_pipeline.ts';
import {
  blockManeuverInitiation,
  checkInitiationActionCost,
  resolveManeuverStatBonus,
  resolveMentalSaveAbilityMod,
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
  const abilityMod = resolveMentalSaveAbilityMod(actorEval);
  const saveDc = 10 + maneuverDef.level + abilityMod + saveDcBonus + (strikeProfile?.aoeSaveDcBonus ?? 0);
  const aoeShape = maneuverDef.aoeShape ?? 'cone';
  const aoeRangeFt = maneuverDef.aoeRadiusFt ?? 30;
  const actorPos = (getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined) ?? {
    x: 0,
    y: 0
  };
  const targetIds = resolveAoESaveTargetIds(state, {
    attackerId: actorId,
    shape: aoeShape,
    rangeFt: aoeRangeFt,
    targetPos: options?.targetPos,
    useGeometricShapeTiles: true
  });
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
    aoeSavePayload: {
      damageDice: strikeProfile?.aoeDamageDice ?? '1d6',
      damageTypes: [strikeProfile?.aoeDamageType ?? 'fire'],
      damageTags,
      saveType,
      saveEffect,
      saveDc,
      checkAntimagicCone: maneuverDef.classification !== 'ex',
      ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {})
    },
    sysContent
  });

  let nextState = expendTacticalDeckCard(unifiedRes.state, actorId, deckId, maneuverDef.id).state;
  nextState = commitCapabilityActionCost(nextState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
    skipActionBudgetCheck: options?.skipActionBudgetCheck,
    consumedDualBoostLatch: costGate.consumedDualBoostLatch
  });
  return { state: nextState, success: true };
}

/** Executes a Tome of Battle melee or AoE Strike maneuver under Rule #22 `Validate → Execute → Commit`. */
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

  const reachCheck = isTargetWithinMeleeReach(state, actorId, targetEntityId, attackerEval);
  if (!reachCheck.inReach) {
    return blockManeuverInitiation(
      state,
      actorId,
      'Out of Reach',
      `${maneuverDef.name}: target is out of melee reach (${reachCheck.distanceFt} ft; reach ${reachCheck.band.maxReachFt} ft).`
    );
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

  let preCheckFlatFooted = false;
  let preCheckExtraDice: string | undefined;
  let preCheckAttackPenalty = 0;
  let preCheckLog: { readonly text: string; readonly category: MessageLogCategory } | undefined;
  const preSkillCheck = strikeProfile?.preAttackSkillCheck;
  if (preSkillCheck) {
    const defenderEval = evaluateDnD35eEntityDAG(state, targetEntityId);
    const targetCheckDc = defenderEval?.dagResult.acBreakdown.fullAC ?? 10;
    const skillMod = getDnD35eActorSkillModifier(state, actorId, preSkillCheck.skillId);
    const skillRoll = rollD20('skill_check', skillMod, options?.forcedPreAttackSkillRoll);
    if (skillRoll.total >= targetCheckDc) {
      preCheckFlatFooted = preSkillCheck.onSuccessFlatFooted;
      preCheckExtraDice = preSkillCheck.onSuccessExtraDamageDice;
      preCheckLog = {
        text: `${maneuverDef.name} (${preSkillCheck.skillId} ${skillRoll.total} vs AC ${targetCheckDc}): Success!`,
        category: MessageLogCategory.CombatHit
      };
    } else {
      preCheckAttackPenalty = preSkillCheck.onFailureAttackPenalty;
      preCheckLog = {
        text: `${maneuverDef.name} (${preSkillCheck.skillId} ${skillRoll.total} vs AC ${targetCheckDc}): Failed (${preCheckAttackPenalty} attack penalty).`,
        category: MessageLogCategory.CombatMiss
      };
    }
  }

  const extraFlatAttack = resolveManeuverStatBonus(attackerEval, 'maneuver_strike_attack', strikeTags);
  const extraFlatDamage = resolveManeuverStatBonus(attackerEval, 'maneuver_strike_damage', strikeTags);
  const saveDcBonus = resolveManeuverStatBonus(attackerEval, 'maneuver_save_dc', strikeTags);
  const combinedAttackOffset =
    preCheckAttackPenalty + (strikeProfile?.dualWeaponStrike?.attackPenaltyAll ?? 0) + extraFlatAttack;
  const effectiveExtraDamageDice = preCheckExtraDice ?? strikeProfile?.extraDamageDice;

  const strikeOverlay: StrikeManeuverOverlay = {
    maneuverId: maneuverDef.id,
    maneuverName: maneuverDef.name,
    initiatorLevel,
    disciplineId: maneuverDef.discipline,
    ...(effectiveExtraDamageDice !== undefined ? { extraDamageDice: effectiveExtraDamageDice } : {}),
    ...(extraFlatDamage !== 0 ? { extraFlatDamage } : {}),
    ...(saveDcBonus !== 0 ? { saveDcBonus } : {}),
    extraBypassTags: strikeProfile?.bypassesAllDrAndHardness ? [DR_BYPASS_KEY.All] : [],
    ...(strikeProfile?.onHitTargetStatus !== undefined ? { onHitTargetStatus: strikeProfile.onHitTargetStatus } : {}),
    ...(strikeProfile?.onHitHeal !== undefined ? { onHitHeal: strikeProfile.onHitHeal } : {}),
    ...(strikeProfile?.touchAttackOnly === true ? { touchAttackOnly: true } : {}),
    ...(strikeProfile?.dealsNoHpDamage === true ? { dealsNoHpDamage: true } : {}),
    ...(strikeProfile?.weaponStrikeRiders?.length ? { weaponStrikeRiders: strikeProfile.weaponStrikeRiders } : {}),
    ...(preCheckFlatFooted ? { targetFlatFootedForStrike: true } : {}),
    ...(combinedAttackOffset !== 0 ? { attackBonusOffset: combinedAttackOffset } : {}),
    ...(options?.preferredHealRecipientId !== undefined
      ? { preferredHealRecipientId: options.preferredHealRecipientId }
      : {})
  };

  const meleeRes = resolveDnD35eMeleeAttack(
    state,
    { type: IntentType.MeleeAttack, entityId: actorId, defenderId: targetEntityId },
    {
      skipActionBudgetCheck: true,
      forceSingleStrike: strikeProfile?.dualWeaponStrike === undefined,
      ...(strikeProfile?.dualWeaponStrike !== undefined ? { dualWeaponStrike: true } : {}),
      allowStructuralTarget: strikeProfile?.allowStructuralTarget ?? false,
      enforceReach: true,
      strikeOverlay,
      ...(options?.skipOffTurnReactions === true ? { skipOffTurnReactions: true } : {}),
      ...(options?.defenseAcFloor !== undefined ? { defenseAcFloor: options.defenseAcFloor } : {}),
      ...(options?.incomingDamageMultiplier !== undefined
        ? { incomingDamageMultiplier: options.incomingDamageMultiplier }
        : {}),
      ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {}),
      deferredStrikeManeuver: {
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
      }
    }
  );
  if (!meleeRes.success) return { state: meleeRes.state, success: false };
  if (meleeRes.deferred === true) return { state: meleeRes.state, success: true, deferred: true };

  let runningState = meleeRes.state;
  if (preCheckLog !== undefined) runningState = addMessage(runningState, preCheckLog.text, preCheckLog.category);
  runningState = expendTacticalDeckCard(runningState, actorId, deckId, maneuverDef.id).state;
  runningState = commitCapabilityActionCost(runningState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
    skipActionBudgetCheck: options?.skipActionBudgetCheck,
    consumedDualBoostLatch: costGate.consumedDualBoostLatch
  });
  return { state: processDnD35eDamage(runningState), success: true };
}
