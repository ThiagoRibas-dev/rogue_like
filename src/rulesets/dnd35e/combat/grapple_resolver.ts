/**
 * @file Live ECS Grapple Maneuver Orchestrator (`grapple_resolver.ts`).
 * Evaluates attacker/defender DAGs, executes `executeDnD35eCombatManeuverAction({ maneuver: 'grapple' })`,
 * applies resulting `grappled` conditions to live ECS state, and triggers Dragon #322 `contagious`
 * 1-touch contact transfer whenever physical contact is established.
 */

import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { applyGrappleContagiousContactTransfer } from '../afflictions/affliction_contagion.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { resolveTypedModifiersWithBreakdown } from '../modifiers.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { dndFloor } from '../math/multipliers.ts';
import { setDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35ConditionId } from '../types/system/base_system.types.ts';
import { resolveActiveMartialStanceDefinitions } from './maneuver_stance_helpers.ts';
import {
  type CombatManeuverResult,
  executeDnD35eCombatManeuverAction,
  resolveManeuverRuleOverrides
} from './maneuvers_conditions.ts';
import { queueAndProcessStrikeDamage } from './strike_shared_phases.ts';

/** Fallback Improved Grapple bonus (`+4`) when passed explicitly without DAG modifiers. */
const IMPROVED_GRAPPLE_FALLBACK_BONUS = 4;

/** Result returned by {@link executeDnD35eGrappleAction}. */
export interface DnD35eGrappleActionResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly touchAttackHit: boolean;
  readonly contagiousTransferredCount: number;
  readonly maneuverResult?: CombatManeuverResult | undefined;
}

/**
 * Executes a live ECS D&D 3.5e Grapple maneuver between `attackerId` and `defenderId`.
 * Whenever the melee touch attack connects (including Improved Grab bypass), triggers bidirectional
 * Dragon #322 `contagious` contact transfer before applying the resulting `grappled` conditions.
 */
export function executeDnD35eGrappleAction(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly hasImprovedGrapple?: boolean | undefined;
  readonly singleLimbImprovedGrab?: boolean | undefined;
  readonly bypassesTouchAttack?: boolean | undefined;
  readonly forcedTouchRoll?: number | undefined;
  readonly forcedOpposedRolls?: { readonly rollA: number; readonly rollB: number } | undefined;
}): DnD35eGrappleActionResult {
  const { state, attackerId, defenderId } = params;
  const attackerEval = evaluateDnD35eEntityDAG(state, attackerId);
  const defenderEval = evaluateDnD35eEntityDAG(state, defenderId);
  if (!attackerEval || !defenderEval) {
    return {
      state,
      success: false,
      touchAttackHit: false,
      contagiousTransferredCount: 0
    };
  }

  const grappleMods = (attackerEval.statModifiers ?? []).filter((m) => m.targetStat === 'grapple');
  const declarativeGrappleBonus =
    grappleMods.length > 0
      ? resolveTypedModifiersWithBreakdown(grappleMods, { selfTags: attackerEval.selfTags }).total
      : 0;
  const resolvedGrappleBonus =
    params.hasImprovedGrapple === true && declarativeGrappleBonus === 0
      ? IMPROVED_GRAPPLE_FALLBACK_BONUS
      : params.hasImprovedGrapple === false
        ? 0
        : declarativeGrappleBonus;
  const maneuverOverrides = resolveManeuverRuleOverrides('grapple', attackerEval.ruleOverrides);
  const suppressesAoO = params.hasImprovedGrapple ?? !maneuverOverrides.provokesAoO;

  const actionRes = executeDnD35eCombatManeuverAction({
    maneuver: 'grapple',
    attackerSize: attackerEval.dagResult.effectiveSize,
    defenderSize: defenderEval.dagResult.effectiveSize,
    attackerBab: attackerEval.dagResult.effectiveBab ?? 0,
    defenderBab: defenderEval.dagResult.effectiveBab ?? 0,
    attackerStrMod: attackerEval.dagResult.effectiveAbilityModifiers.str,
    defenderStrOrDexMod: defenderEval.dagResult.effectiveAbilityModifiers.str,
    attackerTouchAttackBonus: attackerEval.dagResult.attackBonus,
    defenderTouchAC: defenderEval.dagResult.acBreakdown.touchAC,
    hasImprovedManeuverFeat: suppressesAoO,
    overrides: {
      opposedBonus: resolvedGrappleBonus,
      provokesAoO: !suppressesAoO,
      ...(params.bypassesTouchAttack === true ? { bypassesTouchAttack: true } : {})
    },
    attackerStatModifiers: attackerEval.statModifiers,
    attackerSelfTags: attackerEval.selfTags,
    defenderStatModifiers: defenderEval.statModifiers,
    defenderSelfTags: defenderEval.selfTags,
    ...(params.singleLimbImprovedGrab === true ? { singleLimbImprovedGrab: true } : {}),
    ...(params.forcedTouchRoll !== undefined ? { forcedTouchRoll: params.forcedTouchRoll } : {}),
    ...(params.forcedOpposedRolls !== undefined ? { forcedOpposedRolls: params.forcedOpposedRolls } : {}),
    attackerConditions: attackerEval.dndData.conditions,
    defenderConditions: defenderEval.dndData.conditions
  });

  let runningState = state;
  let contagiousTransferredCount = 0;

  if (actionRes.maneuverResult.touchAttackHit) {
    const contactRes = applyGrappleContagiousContactTransfer(runningState, attackerId, defenderId);
    runningState = contactRes.state;
    contagiousTransferredCount = contactRes.transferredCount;
  }

  const atkName = resolveEntityDisplayName(runningState, attackerId, 'Attacker');
  const defName = resolveEntityDisplayName(runningState, defenderId, 'Defender');

  if (!actionRes.maneuverResult.opposedSuccess) {
    runningState = addMessage(
      runningState,
      `[Grapple] ${atkName} fails to grapple ${defName} (${actionRes.maneuverResult.attackerTotal} vs ${actionRes.maneuverResult.defenderTotal}).`,
      MessageLogCategory.CombatMiss
    );
    return {
      state: runningState,
      success: false,
      touchAttackHit: actionRes.maneuverResult.touchAttackHit,
      contagiousTransferredCount,
      maneuverResult: actionRes.maneuverResult
    };
  }

  const freshAtk = evaluateDnD35eEntityDAG(runningState, attackerId)?.dndData ?? attackerEval.dndData;
  const freshDef = evaluateDnD35eEntityDAG(runningState, defenderId)?.dndData ?? defenderEval.dndData;

  const mergedDefConds = Array.from(
    new Set<DnD35ConditionId>([
      ...freshDef.conditions,
      ...(actionRes.defenderConditions as ReadonlyArray<DnD35ConditionId>)
    ])
  );
  runningState = setDnD35EntityData(runningState, defenderId, {
    ...freshDef,
    conditions: mergedDefConds
  });

  if (!actionRes.maneuverResult.attackerRemainsUngrappled) {
    const mergedAtkConds = Array.from(
      new Set<DnD35ConditionId>([
        ...freshAtk.conditions,
        ...(actionRes.attackerConditions as ReadonlyArray<DnD35ConditionId>)
      ])
    );
    runningState = setDnD35EntityData(runningState, attackerId, {
      ...freshAtk,
      conditions: mergedAtkConds
    });
  }

  runningState = addMessage(
    runningState,
    `[Grapple] ${atkName} (${actionRes.maneuverResult.attackerTotal}) grapples ${defName} (${actionRes.maneuverResult.defenderTotal})!`,
    MessageLogCategory.CombatHit
  );

  const sysContent = getDnD35SystemContent(runningState.campaign);
  if (sysContent) {
    const strMod = attackerEval.dagResult.effectiveAbilityModifiers.str;
    for (const stanceDef of resolveActiveMartialStanceDefinitions(runningState, attackerId, sysContent)) {
      const constrict = stanceDef.stanceProfile?.constrictProfile;
      if (!constrict) continue;
      const strBonus = constrict.strMultiplier === 0 ? 0 : strMod > 0 ? dndFloor(strMod * constrict.strMultiplier) : 0;
      const totalConstrict = Math.max(1, evaluateDiceExpression(constrict.damageDice).total + strBonus);
      const dmgRes = queueAndProcessStrikeDamage({
        state: runningState,
        attackerId,
        defenderId,
        entries: [{ baseAmount: totalConstrict, tags: ['melee', 'physical', 'constrict', constrict.damageType] }],
        processImmediately: true
      });
      runningState = addMessage(
        dmgRes.state,
        `[${stanceDef.name}] ${atkName} constricts ${defName} for ${dmgRes.totalScaledAmount} ${constrict.damageType} damage!`,
        MessageLogCategory.CombatHit
      );
    }
  }

  return {
    state: runningState,
    success: true,
    touchAttackHit: actionRes.maneuverResult.touchAttackHit,
    contagiousTransferredCount,
    maneuverResult: actionRes.maneuverResult
  };
}
