import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { ComponentType } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG, type DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import {
  DND35E_IMMUNITY_KEY,
  DND35E_RULE_KEY,
  DND35E_TAG_PREFIX,
  DR_BYPASS_KEY,
  hasBypassTag
} from '../constants/protocol_keys.constants.ts';
import { resolveTargetGrantedAttackAndDamageBonuses } from '../modifiers/stacking_engine.ts';
import { hasActorImmunity } from '../semantic_tags.ts';
import { SIZE_METRICS } from '../spatial/grid_geometry.ts';
import type { DnD35DamageType, DnD35EntityData } from '../types/dnd35e.types.ts';
import { resolveAttackRoll, type AttackResolutionResult } from './attack_roll.ts';
import type { DnD35ResolvedStrikeProfile } from './attack_routine.ts';
import { finalizeStrikeAcfStateUpdates, type resolveSmiteAndChargeContext } from './combat_acf_riders.ts';
import { resolveNaturalWeaponOnHitRiders, resolveOnDropCleaveFollowup } from './combat_exchange_phases.ts';
import { resolveIncomingDecoyInterception } from './decoy_interception.ts';
import { executeDnD35eGrappleAction } from './grapple_resolver.ts';
import { resolveMeleeHitExaltedAndAuraTriggers } from './invariant_enforcement.ts';
import { applyPostStrikeRetaliationPhase } from './retaliation_resolver.ts';
import { consumeArmedDeclaredRollBonus, tryExecuteDeclarativeRollReroll } from './roll_intervention.ts';

type SmiteAndChargeContext = ReturnType<typeof resolveSmiteAndChargeContext>;

/** Result of evaluating Phase 2 strike roll (or early miss/incorporeal/brilliant-energy termination). */
export type StrikeRollPhaseOutcome =
  | {
      readonly hit: false;
      readonly state: GameState;
    }
  | {
      readonly hit: true;
      readonly state: GameState;
      readonly targetAC: number;
      readonly targetImmuneToCrits: boolean;
      readonly rollResult: AttackResolutionResult;
    };

/**
 * Resolves Phase 2 of the combat exchange: Brilliant Energy nonliving check, critical immunity,
 * attack roll, miss logging, and ACF state finalization on misses.
 */
export function resolveStrikeExchangeRollPhase(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly strike: DnD35ResolvedStrikeProfile;
  readonly bypassTags: ReadonlyArray<string>;
  readonly strikeLabel: string;
  readonly effectiveAttackBonus: number;
  readonly concealmentMissChance: number;
  readonly nonVisualMissChance?: number | undefined;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly defenderData: DnD35EntityData;
  readonly attackerEval: DnD35EntityDAGResult;
  readonly defenderEval: DnD35EntityDAGResult;
  readonly smiteCtx: SmiteAndChargeContext;
  readonly isDecisiveStrike: boolean;
  readonly forcedAttackRoll: number | undefined;
  readonly forcedDecoyRoll?: number | undefined;
  readonly touchAttackOnly?: boolean | undefined;
  readonly dealsNoHpDamage?: boolean | undefined;
  readonly targetFlatFootedForStrike?: boolean | undefined;
  readonly attackerUnseenByDefender?: boolean | undefined;
  readonly attackBonusOffset?: number | undefined;
}): StrikeRollPhaseOutcome {
  const {
    attackerId,
    defenderId,
    strike,
    bypassTags,
    strikeLabel,
    effectiveAttackBonus,
    concealmentMissChance,
    nonVisualMissChance,
    attackerSelfTags,
    defenderSelfTags,
    defenderData,
    attackerEval,
    defenderEval,
    smiteCtx,
    isDecisiveStrike,
    forcedAttackRoll,
    forcedDecoyRoll,
    touchAttackOnly,
    dealsNoHpDamage,
    targetFlatFootedForStrike,
    attackerUnseenByDefender,
    attackBonusOffset
  } = params;
  let runningState = params.state;

  const isBrilliantEnergy = bypassTags.includes(DR_BYPASS_KEY.BrilliantEnergy);
  const isDefenderNonliving =
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Type}undead`) ||
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Type}construct`) ||
    getComponent(runningState, defenderId, ComponentType.Structural) !== undefined;

  if (isBrilliantEnergy && isDefenderNonliving) {
    runningState = addMessage(
      runningState,
      `${strikeLabel} (Brilliant Energy) passes harmlessly through nonliving matter!`,
      MessageLogCategory.CombatMiss
    );
    runningState = finalizeStrikeAcfStateUpdates({
      state: runningState,
      attackerId,
      defenderId,
      attackerSelfTags,
      hit: false,
      smiteCtx,
      isDecisiveStrike
    });
    return { hit: false, state: runningState };
  }

  const effectiveIsTouch = strike.isTouchAttack || touchAttackOnly === true;
  const brilliantAdjustedDefenderEval =
    isBrilliantEnergy && !effectiveIsTouch
      ? (evaluateDnD35eEntityDAG(
          runningState,
          defenderId,
          { targetTags: attackerSelfTags, effectTags: [DR_BYPASS_KEY.BrilliantEnergy] },
          { dndData: defenderData, selfTags: defenderSelfTags }
        ) ?? defenderEval)
      : defenderEval;

  const baseTargetAC = effectiveIsTouch
    ? defenderEval.dagResult.acBreakdown.touchAC
    : brilliantAdjustedDefenderEval.dagResult.acBreakdown.fullAC;
  const flatFootedTargetAC = effectiveIsTouch
    ? Math.min(defenderEval.dagResult.acBreakdown.touchAC, defenderEval.dagResult.acBreakdown.flatFootedAC)
    : brilliantAdjustedDefenderEval.dagResult.acBreakdown.flatFootedAC;
  const denyDefenderDexForStrike = targetFlatFootedForStrike === true || attackerUnseenByDefender === true;
  const targetAC = denyDefenderDexForStrike ? Math.min(baseTargetAC, flatFootedTargetAC) : baseTargetAC;

  const isIncorporealWithoutGhostTouch =
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Subtype}incorporeal`) &&
    !bypassTags.includes('ghost_touch') &&
    !hasBypassTag(bypassTags, DR_BYPASS_KEY.Incorporeal);
  const targetImmuneToCrits =
    defenderData.abilityScores?.con?.base === null ||
    hasActorImmunity(defenderData.immunities ?? [], defenderSelfTags, DND35E_IMMUNITY_KEY.CriticalHits) ||
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Type}elemental`) ||
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Type}ooze`) ||
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Type}plant`) ||
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Subtype}swarm`) ||
    isIncorporealWithoutGhostTouch;

  const { attackBonus: targetGrantedAtkBonus, damageBonus: targetGrantedDmgBonus } =
    resolveTargetGrantedAttackAndDamageBonuses({
      defenderModifiers: defenderEval.statModifiers,
      defenderSelfTags,
      attackerSelfTags,
      attackerId
    });

  const armedBonus = consumeArmedDeclaredRollBonus(runningState, attackerId, 'attack');
  runningState = armedBonus.state;
  const effectiveRollAttackBonus =
    effectiveAttackBonus +
    smiteCtx.smiteAttackBonus +
    armedBonus.bonusValue +
    targetGrantedAtkBonus +
    (attackBonusOffset ?? 0);
  const effectiveFlatDamageBonus =
    strike.strDamageBonus +
    strike.doctrineDamageBonus +
    strike.flatDamageBonus +
    smiteCtx.smiteDamageBonus +
    targetGrantedDmgBonus;
  const hasBlindFight = attackerEval.hasBlindFight;
  const effectiveNonVisualMiss = nonVisualMissChance ?? 0;
  const canRerollNonVisualMissChance = smiteCtx.rerollIncorporealMissChance && isIncorporealWithoutGhostTouch;

  let rollResult = resolveAttackRoll({
    attackBonus: effectiveRollAttackBonus,
    targetAC,
    weaponDice: strike.weaponDice,
    strModifier: 0,
    handedness: 'one_handed',
    flatDamageBonus: effectiveFlatDamageBonus,
    critThreatMin: strike.critThreatMin,
    critMultiplier: strike.critMultiplier,
    targetImmuneToCrits,
    hasBlindFight,
    ...(canRerollNonVisualMissChance ? { canRerollNonVisualMissChance: true } : {}),
    ...(defenderEval.dagResult.fortificationPercent !== undefined
      ? { fortificationPercent: defenderEval.dagResult.fortificationPercent }
      : {}),
    ...(concealmentMissChance > 0 ? { concealmentMissChancePercent: concealmentMissChance } : {}),
    ...(effectiveNonVisualMiss > 0 ? { nonVisualMissChancePercent: effectiveNonVisualMiss } : {}),
    ...(attackerEval.dagResult.outgoingMissChancePercent !== undefined &&
    attackerEval.dagResult.outgoingMissChancePercent > 0
      ? { outgoingMissChancePercent: attackerEval.dagResult.outgoingMissChancePercent }
      : {}),
    ...(strike.autoHit === true ? { autoHit: true } : {}),
    ...(strike.dealsNoHpDamage === true || dealsNoHpDamage === true ? { dealsNoHpDamage: true } : {}),
    ...(forcedAttackRoll !== undefined ? { forcedAttackRoll } : {})
  });

  if (!rollResult.missedDueToConcealment) {
    let rerolledOutcome: AttackResolutionResult | undefined;
    const rerollRes = tryExecuteDeclarativeRollReroll({
      state: runningState,
      entityId: attackerId,
      rollKind: 'attack',
      initialNaturalRoll: rollResult.naturalAttackRoll,
      initialTotal: rollResult.totalAttackRoll,
      succeeded: rollResult.hit,
      rollLabel: strikeLabel,
      rerollFn: (bonusDelta) => {
        const retry = resolveAttackRoll({
          attackBonus: effectiveRollAttackBonus + bonusDelta,
          targetAC,
          weaponDice: strike.weaponDice,
          strModifier: 0,
          handedness: 'one_handed',
          flatDamageBonus: effectiveFlatDamageBonus,
          critThreatMin: strike.critThreatMin,
          critMultiplier: strike.critMultiplier,
          targetImmuneToCrits,
          hasBlindFight,
          ...(strike.dealsNoHpDamage === true || dealsNoHpDamage === true ? { dealsNoHpDamage: true } : {}),
          ...(defenderEval.dagResult.fortificationPercent !== undefined
            ? { fortificationPercent: defenderEval.dagResult.fortificationPercent }
            : {})
        });
        rerolledOutcome = retry;
        return {
          naturalRoll: retry.naturalAttackRoll,
          total: retry.totalAttackRoll,
          succeeded: retry.hit
        };
      }
    });
    runningState = rerollRes.state;
    if (
      rerollRes.rerolled &&
      rerolledOutcome &&
      (rerollRes.total !== rollResult.totalAttackRoll || rerollRes.naturalRoll !== rollResult.naturalAttackRoll)
    ) {
      rollResult = rerolledOutcome;
    }
  }

  if (!rollResult.missedDueToConcealment && !rollResult.missedDueToNonVisual) {
    const decoyRes = resolveIncomingDecoyInterception({
      state: runningState,
      attackerId,
      defenderId,
      attackTotal: rollResult.totalAttackRoll,
      naturalAttackRoll: rollResult.naturalAttackRoll,
      autoHit: strike.autoHit === true,
      attackerEval,
      defenderEval,
      attackerSelfTags,
      defenderSelfTags,
      ...(forcedDecoyRoll !== undefined ? { forcedDecoyRoll } : {})
    });
    runningState = decoyRes.state;
    if (decoyRes.intercepted) {
      runningState = finalizeStrikeAcfStateUpdates({
        state: runningState,
        attackerId,
        defenderId,
        attackerSelfTags,
        hit: false,
        smiteCtx,
        isDecisiveStrike
      });
      return { hit: false, state: runningState };
    }
  }

  if (!rollResult.hit) {
    const missReason = rollResult.missedDueToNonVisual
      ? ' (Missed due to Incorporeality!)'
      : rollResult.missedDueToConcealment
        ? ' (Missed due to Concealment!)'
        : '';
    runningState = addMessage(
      runningState,
      `[d20: ${rollResult.naturalAttackRoll} + ${effectiveRollAttackBonus} = ${rollResult.totalAttackRoll} vs AC ${targetAC}] ${strikeLabel} misses${missReason}!`,
      MessageLogCategory.CombatMiss
    );
    runningState = finalizeStrikeAcfStateUpdates({
      state: runningState,
      attackerId,
      defenderId,
      attackerSelfTags,
      hit: false,
      smiteCtx,
      isDecisiveStrike
    });
    return { hit: false, state: runningState };
  }

  return { hit: true, state: runningState, targetAC, targetImmuneToCrits, rollResult };
}

/**
 * Executes Phase 4 & 5 post-hit followups: natural-weapon riders, active retaliation,
 * exalted/aura hit triggers, and Cleave followup strikes when the defender drops.
 */
export function finalizePostHitStrikeFollowup(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly strike: DnD35ResolvedStrikeProfile;
  readonly weaponDamageType: DnD35DamageType;
  readonly bypassTags: ReadonlyArray<string>;
  readonly rawPhysicalDamage: number;
  readonly totalDamageDealt: number;
  readonly targetAC: number;
  readonly currentDefenderHp: number;
  readonly cleavesCount: number;
  readonly attackerData: DnD35EntityData;
  readonly defenderData: DnD35EntityData;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly attackerEval: DnD35EntityDAGResult;
  readonly defenderEval: DnD35EntityDAGResult;
  readonly forcedAttackRoll: number | undefined;
  readonly forcedRiderSaveRoll: number | undefined;
}): { readonly state: GameState; readonly cleavesCount: number; readonly foeDropped: boolean } {
  const {
    attackerId,
    defenderId,
    strike,
    weaponDamageType,
    bypassTags,
    rawPhysicalDamage,
    totalDamageDealt,
    targetAC,
    currentDefenderHp,
    attackerData,
    defenderData,
    attackerSelfTags,
    defenderSelfTags,
    attackerEval,
    defenderEval,
    forcedAttackRoll,
    forcedRiderSaveRoll
  } = params;
  let runningState = params.state;
  let cleavesCount = params.cleavesCount;

  if (strike.onHitRiders && strike.onHitRiders.length > 0) {
    runningState = resolveNaturalWeaponOnHitRiders({
      state: runningState,
      attackerId,
      defenderId,
      onHitRiders: strike.onHitRiders,
      rawPhysicalDamage,
      weaponDamageType,
      bypassTags,
      attackerData,
      defenderData,
      attackerSelfTags,
      defenderSelfTags,
      attackerEval,
      defenderEval,
      ...(forcedRiderSaveRoll !== undefined ? { forcedRiderSaveRoll } : {})
    });
  }

  runningState = applyPostStrikeRetaliationPhase(
    runningState,
    attackerId,
    defenderId,
    attackerData,
    defenderSelfTags,
    attackerEval.statModifiers,
    attackerSelfTags
  );
  runningState = resolveMeleeHitExaltedAndAuraTriggers({
    state: runningState,
    attackerId,
    defenderId,
    isUnarmed: strike.weaponId === 'unarmed_strike' || strike.baseWeaponId === 'unarmed_strike',
    isNaturalWeapon: strike.naturalWeaponId !== undefined,
    ...(strike.weaponEntityId !== undefined ? { weaponEntityId: strike.weaponEntityId } : {}),
    totalDamageDealt,
    isLethalDamage: strike.weaponId !== 'sap',
    ...(forcedRiderSaveRoll !== undefined ? { forcedSaveRoll: forcedRiderSaveRoll } : {})
  });

  const hasSnatch =
    attackerEval.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.SnatchImprovedGrab && r.value === true) ===
    true;
  const isClawOrBiteStrike =
    strike.naturalWeaponId === 'claw' ||
    strike.naturalWeaponId === 'bite' ||
    strike.baseWeaponId === 'claw' ||
    strike.baseWeaponId === 'bite';
  if (hasSnatch && isClawOrBiteStrike && currentDefenderHp > 0 && !defenderData.conditions.includes('grappled')) {
    const attackerSize = attackerEval.dagResult.effectiveSize ?? attackerData.sizeCategory ?? 'medium';
    const defenderSize = defenderEval.dagResult.effectiveSize ?? defenderData.sizeCategory ?? 'medium';
    const attackerSizeRank = SIZE_METRICS[attackerSize].rankIndex;
    const defenderSizeRank = SIZE_METRICS[defenderSize].rankIndex;
    if (attackerSizeRank - defenderSizeRank >= 3) {
      runningState = executeDnD35eGrappleAction({
        state: runningState,
        attackerId,
        defenderId,
        bypassesTouchAttack: true,
        singleLimbImprovedGrab: true
      }).state;
    }
  }

  const foeDropped = currentDefenderHp <= 0;
  if (foeDropped) {
    const cleaveResult = resolveOnDropCleaveFollowup(
      runningState,
      attackerId,
      defenderId,
      strike,
      targetAC,
      attackerEval,
      cleavesCount,
      forcedAttackRoll
    );
    runningState = cleaveResult.state;
    cleavesCount = cleaveResult.cleavesUsed;
  }

  return { state: runningState, cleavesCount, foeDropped };
}
