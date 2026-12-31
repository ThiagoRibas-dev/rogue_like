import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { ComponentType, type PropertyOverlayComponent, type TagsComponent } from '../../../types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../types/game-state.types.ts';
import { consumeStandardActionFromBudget } from '../action_economy.ts';
import type { DnD35ResolvedStrikeProfile } from '../combat/attack_routine.ts';
import type { StrikeManeuverOverlay } from '../combat/combat_exchange_pipeline.ts';
import { applySrdObjectAttackDamage } from '../combat/object_durability_resolver.ts';
import {
  DND35E_RULE_KEY,
  DND35E_TRAIT_TAG,
  DR_BYPASS_KEY,
  hasBypassTag
} from '../constants/protocol_keys.constants.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { projectDnD35ActorSemanticTags, resolveEntitySituationalTagContext } from '../semantic_tags.ts';
import { getDnD35EntityData, resolveDamageTypeFromTags, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ActionBudget, DnD35EntityData } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { resolveEffectiveEntityDataWithOverlays } from '../wild_shape.ts';
import { evaluateDnD35eEntityDAG, type DnD35EntityDAGResult } from './dnd35e_dag_adapter.ts';
import { hydrateEntityRoundActionBudget } from './action_budget_hydration.ts';

/** Maximum distance in feet (`5`) moved in a round that still allows a Full-Attack action (PHB p. 144). */
const FIVE_FOOT_STEP_MAX_DISTANCE_FT = 5;

/**
 * Resolves a melee strike directed against an inanimate `StructuralComponent` target (door, chest, obstacle).
 */
export function resolveMeleeAttackAgainstStructuralObject(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly preAttackerEval: DnD35EntityDAGResult | null | undefined;
  readonly preActionBudget: DnD35ActionBudget | undefined;
  readonly allowStructuralTarget: boolean | undefined;
  readonly skipActionBudgetCheck: boolean | undefined;
  readonly strikeOverlay: StrikeManeuverOverlay | undefined;
}): { readonly state: GameState; readonly success: boolean } {
  const {
    state,
    attackerId,
    defenderId,
    preAttackerEval,
    preActionBudget,
    allowStructuralTarget,
    skipActionBudgetCheck,
    strikeOverlay
  } = params;

  if (allowStructuralTarget === false) {
    return {
      state: reportActorActionBlocked(state, attackerId, {
        headText: 'Invalid Target',
        logMessage: 'Cannot target inanimate objects with this strike.'
      }),
      success: false
    };
  }

  const primaryStrike = preAttackerEval?.attackRoutine.strikes[0];
  const diceTotal = primaryStrike ? Math.max(1, evaluateDiceExpression(primaryStrike.weaponDice).total) : 1;
  const extraManeuverDice = strikeOverlay?.extraDamageDice
    ? Math.max(0, evaluateDiceExpression(strikeOverlay.extraDamageDice).total)
    : 0;
  const rawDamage = Math.max(
    1,
    diceTotal +
      extraManeuverDice +
      (primaryStrike
        ? primaryStrike.strDamageBonus + primaryStrike.doctrineDamageBonus + primaryStrike.flatDamageBonus
        : 0)
  );
  const dmgType = resolveDamageTypeFromTags(
    primaryStrike?.weaponDamageType ? [primaryStrike.weaponDamageType] : ['slashing']
  );
  const strikeTags = primaryStrike?.bypassTags ?? [];
  const weaponMaterialTag =
    hasBypassTag(strikeTags, DR_BYPASS_KEY.Adamantine) || hasBypassTag(strikeTags, DR_BYPASS_KEY.Hardness20)
      ? DR_BYPASS_KEY.Adamantine
      : undefined;
  const bypassAllHardness = hasBypassTag(strikeOverlay?.extraBypassTags ?? [], DR_BYPASS_KEY.All);
  const objRes = applySrdObjectAttackDamage(state, defenderId, {
    rawDamage,
    damageType: dmgType,
    bypassAllHardness,
    ...(weaponMaterialTag !== undefined ? { weaponMaterialTag } : {})
  });
  let structuralNextState = objRes.state;
  if (skipActionBudgetCheck !== true && preActionBudget) {
    const stdRes = consumeStandardActionFromBudget(preActionBudget);
    structuralNextState = setDnD35EntityData(structuralNextState, attackerId, {
      ...getDnD35EntityData(structuralNextState, attackerId),
      actionBudget: stdRes.budget
    });
  }
  const atkName = resolveEntityDisplayName(structuralNextState, attackerId, 'Attacker');
  const objName = resolveEntityDisplayName(structuralNextState, defenderId, 'the object');
  const maneuverSuffix = strikeOverlay?.maneuverName ? ` with ${strikeOverlay.maneuverName}` : '';
  const msg = `${atkName} strikes ${objName}${maneuverSuffix} for ${objRes.evaluation.netDamage} structural damage (${objRes.remainingHp}/${objRes.evaluation.effectiveMaxHp} HP remaining, hardness ${objRes.evaluation.effectiveHardness}).`;
  return {
    state: addMessage(structuralNextState, msg, MessageLogCategory.CombatHit),
    success: true
  };
}

export interface PreparedMeleeCombatantsAndBudget {
  readonly ok: true;
  readonly runningState: GameState;
  readonly attackerData: DnD35EntityData;
  readonly defenderData: DnD35EntityData;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly attackerEval: DnD35EntityDAGResult;
  readonly defenderEval: DnD35EntityDAGResult;
  readonly strikes: ReadonlyArray<DnD35ResolvedStrikeProfile>;
  readonly isFullAttack: boolean;
  readonly isChargeAttack: boolean;
  readonly pendingActionBudget?: DnD35ActionBudget | undefined;
}

/**
 * Resolves effective overlays, situational semantic tags, DAG evaluations, strike routine slicing
 * (Full Attack / Charge / Single Strike), and attacker action budget consumption before executing strikes.
 */
export function prepareMeleeAttackCombatantsAndBudget(params: {
  readonly activeState: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly isChargeAttack: boolean | undefined;
  readonly allowFullAttackOnCharge?: boolean | undefined;
  readonly forceSingleStrike: boolean | undefined;
  readonly dualWeaponStrike?: boolean | undefined;
  readonly attackRoutineMode?:
    | 'single'
    | 'dual_weapon'
    | 'full_attack'
    | 'double_full_attack'
    | 'two_highest_bab'
    | 'iterative_avalanche'
    | undefined;
  readonly skipActionBudgetCheck: boolean | undefined;
  readonly extraFullBabAttacks?: number | undefined;
  readonly attackerEffectTags?: ReadonlyArray<string> | undefined;
  readonly defenderEffectTags?: ReadonlyArray<string> | undefined;
}): { readonly ok: false; readonly state: GameState } | PreparedMeleeCombatantsAndBudget {
  const {
    activeState,
    attackerId,
    defenderId,
    forceSingleStrike,
    dualWeaponStrike,
    attackRoutineMode,
    skipActionBudgetCheck,
    extraFullBabAttacks,
    attackerEffectTags,
    defenderEffectTags
  } = params;
  const attackerData = resolveEffectiveEntityDataWithOverlays(
    getDnD35EntityData(activeState, attackerId),
    getComponent(activeState, attackerId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined
  );
  const defenderData = resolveEffectiveEntityDataWithOverlays(
    getDnD35EntityData(activeState, defenderId),
    getComponent(activeState, defenderId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined
  );

  const sysContent = getDnD35SystemContent(activeState.campaign);
  const attackerSituational = resolveEntitySituationalTagContext(activeState, attackerId, attackerData);
  const defenderSituational = resolveEntitySituationalTagContext(activeState, defenderId, defenderData);
  const atkRawTags =
    (getComponent(activeState, attackerId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const defRawTags =
    (getComponent(activeState, defenderId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];

  const attackerSelfTags = projectDnD35ActorSemanticTags(
    attackerData,
    atkRawTags,
    attackerSituational,
    sysContent?.classes,
    sysContent?.skills,
    sysContent?.domains,
    sysContent?.feats
  );
  const defenderSelfTags = projectDnD35ActorSemanticTags(
    defenderData,
    defRawTags,
    defenderSituational,
    sysContent?.classes,
    sysContent?.skills,
    sysContent?.domains,
    sysContent?.feats
  );

  const isAttackerDesignatedOpponent = defenderData.designatedOpponentIds?.includes(attackerId) === true;
  const defenderTargetTagsForAc = isAttackerDesignatedOpponent
    ? Array.from(new Set([...attackerSelfTags, 'target:designated_opponent']))
    : attackerSelfTags;

  const attackerEval = evaluateDnD35eEntityDAG(
    activeState,
    attackerId,
    {
      targetTags: defenderSelfTags,
      ...(attackerEffectTags !== undefined && attackerEffectTags.length > 0 ? { effectTags: attackerEffectTags } : {})
    },
    { dndData: attackerData, selfTags: attackerSelfTags }
  );
  const defenderEval = evaluateDnD35eEntityDAG(
    activeState,
    defenderId,
    {
      targetTags: defenderTargetTagsForAc,
      isDesignatedOpponent: isAttackerDesignatedOpponent,
      ...(defenderEffectTags !== undefined && defenderEffectTags.length > 0 ? { effectTags: defenderEffectTags } : {})
    },
    { dndData: defenderData, selfTags: defenderSelfTags }
  );

  if (!attackerEval || !defenderEval) {
    return { ok: false, state: activeState };
  }

  if (!attackerEval.canAttack) {
    return {
      ok: false,
      state: reportActorActionBlocked(activeState, attackerId, {
        headText: 'Total Defense',
        logMessage: 'Cannot attack while in Total Defense stance!',
        logCategory: MessageLogCategory.CombatMiss
      })
    };
  }

  const actionBudget =
    attackerData.actionBudget ??
    (activeState.engineMode === EngineMode.RTwP ? hydrateEntityRoundActionBudget(activeState, attackerId) : undefined);
  if (skipActionBudgetCheck !== true && actionBudget && actionBudget.standardRemaining < 1) {
    return {
      ok: false,
      state: reportActorActionBlocked(activeState, attackerId, {
        headText: 'No Standard Action',
        logMessage: 'No Standard action remaining to attack this round.'
      })
    };
  }

  const distanceMovedFt = actionBudget?.distanceMovedThisRoundFt ?? 0;
  const hasPounce =
    attackerSelfTags.includes('special_attack:pounce') ||
    attackerSelfTags.includes(DND35E_TRAIT_TAG.Pounce) ||
    attackerData.hasPounce === true;
  const isChargeAttack = params.isChargeAttack === true;
  const effectiveMode = attackRoutineMode;
  const isFullAttack =
    effectiveMode === 'full_attack' || effectiveMode === 'double_full_attack' || effectiveMode === 'iterative_avalanche'
      ? true
      : forceSingleStrike === true
        ? false
        : isChargeAttack
          ? hasPounce || params.allowFullAttackOnCharge === true
          : distanceMovedFt <= FIVE_FOOT_STEP_MAX_DISTANCE_FT &&
            (actionBudget ? actionBudget.moveRemaining >= 1 : true);
  let strikes: ReadonlyArray<DnD35ResolvedStrikeProfile>;
  if (effectiveMode === 'double_full_attack') {
    strikes = [...attackerEval.attackRoutine.strikes, ...attackerEval.attackRoutine.strikes];
  } else if (effectiveMode === 'two_highest_bab') {
    const primaryStrike = attackerEval.attackRoutine.strikes[0];
    strikes = primaryStrike ? [primaryStrike, primaryStrike] : [];
  } else if (effectiveMode === 'full_attack') {
    strikes = attackerEval.attackRoutine.strikes;
  } else if (effectiveMode === 'iterative_avalanche') {
    const MAX_AVALANCHE_STRIKES = 12;
    const AVALANCHE_CUMULATIVE_ATTACK_PENALTY = 4;
    const baseStrike = attackerEval.attackRoutine.strikes[0];
    if (baseStrike) {
      const generated: DnD35ResolvedStrikeProfile[] = [];
      for (let i = 0; i < MAX_AVALANCHE_STRIKES; i++) {
        generated.push({
          ...baseStrike,
          attackBonus: baseStrike.attackBonus - i * AVALANCHE_CUMULATIVE_ATTACK_PENALTY
        });
      }
      strikes = generated;
    } else {
      strikes = [];
    }
  } else if (dualWeaponStrike === true || effectiveMode === 'dual_weapon') {
    const firstPrimary = attackerEval.attackRoutine.strikes.find((s) => s.attackSource === 'manufactured_primary');
    const firstOffhand = attackerEval.attackRoutine.strikes.find((s) => s.attackSource === 'manufactured_offhand');
    strikes = [...(firstPrimary ? [firstPrimary] : []), ...(firstOffhand ? [firstOffhand] : [])];
  } else {
    strikes = isFullAttack ? attackerEval.attackRoutine.strikes : attackerEval.attackRoutine.strikes.slice(0, 1);
  }

  const suppressFullAttack =
    attackerEval.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.SuppressFullAttack && r.value === true) ===
      true || attackerEval.selfTags.includes('condition:no_full_attack');
  if (isFullAttack && suppressFullAttack && strikes.length > 1) {
    strikes = [strikes[0]!];
  } else if (
    isFullAttack &&
    !suppressFullAttack &&
    extraFullBabAttacks !== undefined &&
    extraFullBabAttacks > 0 &&
    strikes.length > 0
  ) {
    const primaryStrike = strikes[0]!;
    const extras: DnD35ResolvedStrikeProfile[] = [];
    for (let i = 0; i < extraFullBabAttacks; i++) {
      extras.push(primaryStrike);
    }
    strikes = [...strikes, ...extras];
  }

  if (strikes.length === 0) {
    return { ok: false, state: activeState };
  }

  let pendingActionBudget: DnD35ActionBudget | undefined;
  if (actionBudget && skipActionBudgetCheck !== true) {
    const consumesFullRound = isFullAttack || isChargeAttack;
    const nextStd = consumesFullRound ? 0 : Math.max(0, actionBudget.standardRemaining - 1);
    const nextMove = consumesFullRound ? 0 : actionBudget.moveRemaining;
    const movedBeforeAttack = distanceMovedFt > 0;
    const nextRemainingFt = consumesFullRound || movedBeforeAttack ? 0 : actionBudget.movementRemainingFt;
    pendingActionBudget = {
      ...actionBudget,
      standardRemaining: nextStd,
      moveRemaining: nextMove,
      movementRemainingFt: nextRemainingFt,
      fiveFootStepAvailable: false,
      canMoveFurtherThisRound:
        !consumesFullRound && (nextMove > 0 || !movedBeforeAttack) && (nextMove > 0 || nextStd > 0),
      hasActedThisRound: true
    };
  }

  return {
    ok: true,
    runningState: activeState,
    attackerData,
    defenderData,
    attackerSelfTags: attackerEval.selfTags,
    defenderSelfTags: defenderEval.selfTags,
    attackerEval,
    defenderEval,
    strikes,
    isFullAttack,
    isChargeAttack,
    ...(pendingActionBudget !== undefined ? { pendingActionBudget } : {})
  };
}
