import { appendInteractionFrame, createInteractionChain } from '../../../systems/interaction_provenance.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import type { InteractionChain } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_STATUS_TAG } from '../constants/protocol_keys.constants.ts';
import { breakActorStealth } from '../spatial/stealth_resolver.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35ResolvedStrikeProfile } from './attack_routine.ts';
import { finalizeStrikeAcfStateUpdates, resolveSmiteAndChargeContext } from './combat_acf_riders.ts';
import { resolveStrikePreAttackContext } from './combat_exchange_phases.ts';
import { finalizePostHitStrikeFollowup, resolveStrikeExchangeRollPhase } from './combat_exchange_roll_phase.ts';
import {
  evaluateDeclarativeWeaponStrikeRiders,
  tickDelayedSecondarySaveRiders,
  type DeclarativeWeaponStrikeRiderEvaluationResult,
  type EvaluateDeclarativeWeaponStrikeRidersParams,
  type QueuedDelayedSecondarySaveRider,
  type QueuedSustainedWeaponDamageRider
} from './declarative_strike_riders.ts';
import {
  applyOnHitDamageAndDeclarativeRiders,
  collectAttackerWeaponStrikeRidersAndBypassTags
} from './strike_on_hit_damage.ts';
import { applyStrikeWeaponAndManeuverOnHitEffects, type StrikeManeuverOverlay } from './strike_on_hit_effects.ts';

export {
  evaluateDeclarativeWeaponStrikeRiders,
  tickDelayedSecondarySaveRiders,
  type DeclarativeWeaponStrikeRiderEvaluationResult,
  type EvaluateDeclarativeWeaponStrikeRidersParams,
  type QueuedDelayedSecondarySaveRider,
  type QueuedSustainedWeaponDamageRider,
  type StrikeManeuverOverlay
};

/** Parameters for executing a single strike exchange through the 5-phase combat pipeline. */
export interface StrikeExchangeParams {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly strike: DnD35ResolvedStrikeProfile;
  readonly strikeIndex: number;
  readonly totalStrikes: number;
  readonly attackerData: DnD35EntityData;
  readonly defenderData: DnD35EntityData;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly attackerEval: DnD35EntityDAGResult;
  readonly defenderEval: DnD35EntityDAGResult;
  readonly defenderHpRemaining: number;
  readonly cleavesUsedThisTurn: number;
  readonly forcedAttackRoll?: number | undefined;
  readonly forcedRiderSaveRoll?: number | undefined;
  readonly isChargeAttack?: boolean | undefined;
  readonly interaction?: InteractionChain | undefined;
  readonly strikeOverlay?: StrikeManeuverOverlay | undefined;
}

/** Result of executing a single strike exchange. */
export interface StrikeExchangeResult {
  readonly state: GameState;
  readonly hit: boolean;
  readonly defenderHpRemaining: number;
  readonly cleavesUsedThisTurn: number;
  readonly foeDropped: boolean;
}

/**
 * Executes a single melee strike through the 5-phase Composable Combat Exchange Pipeline:
 * - Phase 1 (`PreAttackPhase`): Spatial flanking, tile illumination, and observer sensory concealment.
 * - Phase 2 (`StrikeRollPhase`): Attack roll, critical confirmation, and fortification.
 * - Phase 3 (`OnHitRidersPhase`): Weapon damage riders and defender damage queueing.
 * - Phase 4 (`PostStrikeReactionPhase`): Active retaliation riders and attacker damage queueing.
 * - Phase 5 (`OnDropFollowupPhase`): Cleave follow-up bonus melee strike execution on dropped foe.
 */
export function executeCombatStrikeExchange(params: StrikeExchangeParams): StrikeExchangeResult {
  const {
    state,
    attackerId,
    defenderId,
    strike,
    strikeIndex,
    totalStrikes,
    attackerData,
    defenderData,
    attackerSelfTags,
    defenderSelfTags,
    attackerEval,
    defenderEval,
    cleavesUsedThisTurn
  } = params;

  let runningState = breakActorStealth(state, attackerId, 'attacked');
  let currentDefenderHp = params.defenderHpRemaining;
  const cleavesCount = cleavesUsedThisTurn;

  const baseChain =
    params.interaction ??
    createInteractionChain(attackerId, [
      {
        kind: 'action',
        actionId: params.isChargeAttack ? 'charge' : 'melee_attack',
        actorId: attackerId
      }
    ]);
  const strikeChain = appendInteractionFrame(baseChain, {
    kind: 'strike',
    attackerId,
    defenderId,
    strikeIndex,
    attackSource: strike.attackSource
  });
  const hitChain =
    !strike.isNaturalOrUnarmed && strike.weaponEntityId !== undefined
      ? appendInteractionFrame(strikeChain, {
          kind: 'item',
          itemEntityId: strike.weaponEntityId,
          itemId: strike.weaponId ?? strike.baseWeaponId ?? 'weapon',
          role: 'weapon',
          ...(strike.weaponSlotId !== undefined ? { slotId: strike.weaponSlotId } : {})
        })
      : strikeChain;

  const preContext = resolveStrikePreAttackContext(
    runningState,
    attackerId,
    defenderId,
    strike,
    strikeIndex,
    totalStrikes,
    attackerData,
    defenderData,
    attackerSelfTags,
    defenderSelfTags,
    attackerEval,
    defenderEval,
    params.isChargeAttack
  );

  const sysContent = getDnD35SystemContent(runningState.campaign);
  const { attackerWeaponRiders, strikeWeaponTags, bypassTags } = collectAttackerWeaponStrikeRidersAndBypassTags({
    attackerData,
    attackerSelfTags,
    defenderSelfTags,
    strike,
    extraBypassTags: params.strikeOverlay?.extraBypassTags,
    sysContent
  });

  const weaponDamageType = strike.weaponDamageType;
  const strikeDmgMult =
    strike.damageMultiplier ?? (attackerSelfTags.includes(DND35E_STATUS_TAG.DecisiveStrikeAooActive) ? 2 : 1);
  const isDecisiveStrike = strikeDmgMult > 1;
  const smiteCtx = resolveSmiteAndChargeContext({
    attackerData,
    attackerSelfTags,
    defenderSelfTags,
    attackerChaMod:
      attackerEval.dagResult.effectiveAbilityModifiers?.cha ??
      Math.floor(((attackerData.abilityScores?.cha?.base ?? 10) - 10) / 2),
    isChargeAttack: params.isChargeAttack === true || attackerSelfTags.includes('stance:charge'),
    abilityModifiers: attackerEval.dagResult.effectiveAbilityModifiers,
    sysContent
  });

  const rollPhase = resolveStrikeExchangeRollPhase({
    state: runningState,
    attackerId,
    defenderId,
    strike,
    bypassTags,
    strikeLabel: preContext.strikeLabel,
    effectiveAttackBonus: preContext.effectiveAttackBonus,
    concealmentMissChance: preContext.concealmentMissChance,
    attackerSelfTags,
    defenderSelfTags,
    defenderData,
    attackerEval,
    defenderEval,
    smiteCtx,
    isDecisiveStrike,
    forcedAttackRoll: params.forcedAttackRoll
  });

  if (!rollPhase.hit) {
    return {
      state: rollPhase.state,
      hit: false,
      defenderHpRemaining: currentDefenderHp,
      cleavesUsedThisTurn: cleavesCount,
      foeDropped: false
    };
  }

  runningState = rollPhase.state;
  const { rollResult, targetAC, targetImmuneToCrits } = rollPhase;

  const dmgRes = applyOnHitDamageAndDeclarativeRiders({
    state: runningState,
    attackerId,
    defenderId,
    strike,
    strikeDmgMult,
    weaponDamageType,
    bypassTags,
    hitChain,
    attackerData,
    defenderData,
    attackerSelfTags,
    defenderSelfTags,
    attackerEval,
    defenderEval,
    rollResult,
    smiteCtx,
    isFlanking: preContext.isFlanking,
    concealmentMissChance: preContext.concealmentMissChance,
    targetImmuneToCrits,
    strikeOverlay: params.strikeOverlay,
    attackerWeaponRiders,
    strikeWeaponTags,
    forcedRiderSaveRoll: params.forcedRiderSaveRoll
  });
  runningState = dmgRes.state;

  const fxRes = applyStrikeWeaponAndManeuverOnHitEffects({
    state: runningState,
    attackerId,
    defenderId,
    strike,
    attackerSelfTags,
    defenderSelfTags,
    hitChain,
    sysContent,
    strikeOverlay: params.strikeOverlay
  });
  runningState = fxRes.state;

  const totalDealt = dmgRes.multipliedBaseDamage + dmgRes.totalRiderDamage + fxRes.bonusDamage;
  currentDefenderHp -= dmgRes.multipliedBaseDamage + dmgRes.totalRiderDamage;
  const critText = rollResult.isCriticalConfirmed ? ' CRITICAL HIT!' : '';
  runningState = addMessage(
    runningState,
    `[d20: ${rollResult.naturalAttackRoll} + ${preContext.effectiveAttackBonus + smiteCtx.smiteAttackBonus} = ${rollResult.totalAttackRoll} vs AC ${targetAC}]${critText} ${preContext.strikeLabel} deals ${dmgRes.multipliedBaseDamage} ${weaponDamageType}${dmgRes.riderText}${fxRes.riderText} damage!`,
    MessageLogCategory.CombatHit
  );
  runningState = finalizeStrikeAcfStateUpdates({
    state: runningState,
    attackerId,
    defenderId,
    attackerSelfTags,
    hit: true,
    smiteCtx,
    isDecisiveStrike
  });

  const followup = finalizePostHitStrikeFollowup({
    state: runningState,
    attackerId,
    defenderId,
    strike,
    weaponDamageType,
    bypassTags,
    rawPhysicalDamage: rollResult.totalDamage,
    totalDamageDealt: totalDealt,
    targetAC,
    currentDefenderHp,
    cleavesCount,
    attackerData,
    defenderData,
    attackerSelfTags,
    defenderSelfTags,
    attackerEval,
    defenderEval,
    forcedAttackRoll: params.forcedAttackRoll,
    forcedRiderSaveRoll: params.forcedRiderSaveRoll
  });

  return {
    state: followup.state,
    hit: true,
    defenderHpRemaining: currentDefenderHp,
    cleavesUsedThisTurn: followup.cleavesCount,
    foeDropped: followup.foeDropped
  };
}
