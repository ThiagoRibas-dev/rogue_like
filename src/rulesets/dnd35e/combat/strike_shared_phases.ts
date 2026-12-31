/**
 * @file Modality-agnostic strike resolution phases shared between Melee
 * (`dnd35e_combat_adapter.ts`, `combat_exchange_pipeline.ts`, `combat_exchange_roll_phase.ts`)
 * and Ranged (`dnd35e_ranged_adapter.ts`) adapters.
 *
 * Melee-only (reach, flanking, Cleave, Rend, Opportunist, Snatch) and ranged-only
 * (range increments, Manyshot, Deflect/Snatch Arrows, ammo recovery) mechanics stay
 * isolated in their respective adapters.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { ComponentType, type DamageComponent, type InteractionChain } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { processDnD35eDamage } from '../cartridge/dnd35e_damage_processor.ts';
import type { DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_IMMUNITY_KEY, DND35E_TAG_PREFIX } from '../constants/protocol_keys.constants.ts';
import { resolveTargetCritImmunity } from './crit_immunity.ts';
import { resolveTargetGrantedAttackAndDamageBonuses } from '../modifiers/stacking_engine.ts';
import { hasActorImmunity } from '../semantic_tags.ts';
import type { DnD35EntityData, StatModifier } from '../types/dnd35e.types.ts';
import type { AttackResolutionResult } from './attack_roll.ts';
import { resolveIncomingDecoyInterception } from './decoy_interception.ts';
import { evaluateAllyAttackInterceptReactions } from './immediate_reactions.ts';
import { breakWardsOnHostileAction, evaluateIncomingInteractionWards } from './interaction_ward_resolver.ts';
import { consumeArmedDeclaredRollBonus, tryExecuteDeclarativeRollReroll } from './roll_intervention.ts';

import type { DnD35DeferredDeckRecovery, DnD35DeferredStrikeManeuver } from '../types/dnd35e_reaction.types.ts';
import type { MartialCounterExecutionHooks } from './maneuver_counter_registry.ts';

/** Result of evaluating off-turn ally attack-intercept reactions before a strike. */
export interface AllyAttackInterceptPhaseResult {
  readonly state: GameState;
  readonly promptedForReaction: boolean;
  readonly effectiveDefenderId: EntityId;
  readonly effectiveIncomingDamageMultiplier: number | undefined;
  readonly allyAcBonus?: number | undefined;
  readonly defenseAcFloor?: number | undefined;
  readonly attackNegated?: boolean | undefined;
}

/** Shared Phase 1: Evaluates off-turn ally attack interception reactions. */
export function runAllyAttackInterceptPhase(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly isRangedAttack: boolean;
  readonly skipOffTurnReactions?: boolean | undefined;
  readonly incomingDamageMultiplier?: number | undefined;
  readonly isChargeAttack?: boolean | undefined;
  readonly skipActionBudgetCheck?: boolean | undefined;
  readonly maxRangedRangeFt?: number | undefined;
  readonly defenseAcFloor?: number | undefined;
  readonly interaction?: InteractionChain | undefined;
  readonly deferredStrikeManeuver?: DnD35DeferredStrikeManeuver | undefined;
  readonly deferredDeckRecovery?: DnD35DeferredDeckRecovery | undefined;
  readonly resolveDefenderAttackBonus?: ((state: GameState, actorId: EntityId) => number) | undefined;
  readonly resolveSkillBonus?: ((state: GameState, actorId: EntityId, skillId: string) => number) | undefined;
  readonly resolveShieldAcBonus?: ((state: GameState, actorId: EntityId) => number) | undefined;
  readonly executeCounterAttack?: MartialCounterExecutionHooks['executeCounterAttack'] | undefined;
  readonly executeTouchCounterAttack?: MartialCounterExecutionHooks['executeTouchCounterAttack'] | undefined;
  readonly applyImmediateBuffEffect?: MartialCounterExecutionHooks['applyImmediateBuffEffect'] | undefined;
}): AllyAttackInterceptPhaseResult {
  if (params.skipOffTurnReactions === true) {
    return {
      state: params.state,
      promptedForReaction: false,
      effectiveDefenderId: params.defenderId,
      effectiveIncomingDamageMultiplier: params.incomingDamageMultiplier
    };
  }
  const res = evaluateAllyAttackInterceptReactions(params.state, params.attackerId, params.defenderId, {
    isRangedAttack: params.isRangedAttack,
    ...(params.isChargeAttack !== undefined ? { isChargeAttack: params.isChargeAttack } : {}),
    ...(params.skipActionBudgetCheck !== undefined ? { skipActionBudgetCheck: params.skipActionBudgetCheck } : {}),
    ...(params.maxRangedRangeFt !== undefined ? { maxRangedRangeFt: params.maxRangedRangeFt } : {}),
    ...(params.defenseAcFloor !== undefined ? { defenseAcFloor: params.defenseAcFloor } : {}),
    ...(params.interaction !== undefined ? { interaction: params.interaction } : {}),
    ...(params.deferredStrikeManeuver !== undefined ? { deferredStrikeManeuver: params.deferredStrikeManeuver } : {}),
    ...(params.deferredDeckRecovery !== undefined ? { deferredDeckRecovery: params.deferredDeckRecovery } : {}),
    ...(params.resolveDefenderAttackBonus !== undefined
      ? { resolveDefenderAttackBonus: params.resolveDefenderAttackBonus }
      : {}),
    ...(params.resolveSkillBonus !== undefined ? { resolveSkillBonus: params.resolveSkillBonus } : {}),
    ...(params.resolveShieldAcBonus !== undefined ? { resolveShieldAcBonus: params.resolveShieldAcBonus } : {}),
    ...(params.executeCounterAttack !== undefined ? { executeCounterAttack: params.executeCounterAttack } : {}),
    ...(params.executeTouchCounterAttack !== undefined
      ? { executeTouchCounterAttack: params.executeTouchCounterAttack }
      : {}),
    ...(params.applyImmediateBuffEffect !== undefined
      ? { applyImmediateBuffEffect: params.applyImmediateBuffEffect }
      : {})
  });
  return {
    state: res.state,
    promptedForReaction: res.promptedForReaction,
    effectiveDefenderId: res.intercepted && res.redirectedToId !== undefined ? res.redirectedToId : params.defenderId,
    effectiveIncomingDamageMultiplier:
      res.intercepted && res.redirectedToId !== undefined
        ? res.incomingDamageMultiplier
        : params.incomingDamageMultiplier,
    ...(res.allyAcBonus !== undefined ? { allyAcBonus: res.allyAcBonus } : {}),
    ...(res.defenseAcFloor !== undefined ? { defenseAcFloor: res.defenseAcFloor } : {}),
    ...(res.attackNegated ? { attackNegated: true } : {})
  };
}

/** Shared Phase 2: Optionally breaks hostile-action wards and evaluates incoming interaction wards. */
export function runHostileWardBreakAndIncomingWardGate(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly breakWardsFirst: boolean;
  readonly actionKinds: ReadonlyArray<'melee_contact' | 'attack'>;
  readonly effectTags: ReadonlyArray<string>;
}): { readonly state: GameState; readonly blocked: boolean; readonly reason?: string | undefined } {
  let runningState = params.breakWardsFirst
    ? breakWardsOnHostileAction(params.state, params.attackerId, params.defenderId)
    : params.state;
  for (const actionKind of params.actionKinds) {
    const wardRes = evaluateIncomingInteractionWards({
      state: runningState,
      actingEntityId: params.attackerId,
      wardedEntityId: params.defenderId,
      actionKind,
      effectTags: params.effectTags
    });
    runningState = wardRes.state;
    if (wardRes.blocked) {
      return {
        state: runningState,
        blocked: true,
        ...(wardRes.reason !== undefined ? { reason: wardRes.reason } : {})
      };
    }
  }
  return { state: runningState, blocked: false };
}

/** Shared Phase 3: Combines target-granted attack/damage bonuses and armed declared roll bonus. */
export function resolveStrikeTargetAndDeclaredBonuses(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderModifiers: ReadonlyArray<StatModifier> | undefined;
  readonly defenderSelfTags: ReadonlyArray<string>;
}): {
  readonly state: GameState;
  readonly targetGrantedAttackBonus: number;
  readonly targetGrantedDamageBonus: number;
  readonly targetGrantedCritConfirmBonus: number;
  readonly armedDeclaredAttackBonus: number;
} {
  const {
    attackBonus: targetGrantedAttackBonus,
    damageBonus: targetGrantedDamageBonus,
    critConfirmBonus: targetGrantedCritConfirmBonus
  } = resolveTargetGrantedAttackAndDamageBonuses({
    defenderModifiers: params.defenderModifiers,
    defenderSelfTags: params.defenderSelfTags,
    attackerSelfTags: params.attackerSelfTags,
    attackerId: params.attackerId
  });
  const armed = consumeArmedDeclaredRollBonus(params.state, params.attackerId, 'attack');
  return {
    state: armed.state,
    targetGrantedAttackBonus,
    targetGrantedDamageBonus,
    targetGrantedCritConfirmBonus,
    armedDeclaredAttackBonus: armed.bonusValue
  };
}

/** Shared Phase 4: Evaluates declarative attack-roll rerolls and returns the chosen `AttackResolutionResult`. */
export function runAttackRollWithDeclarativeReroll(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly rollLabel: string;
  readonly initialResult: AttackResolutionResult;
  readonly skipReroll?: boolean | undefined;
  readonly retryRoll: (bonusDelta: number) => AttackResolutionResult;
}): {
  readonly state: GameState;
  readonly rollResult: AttackResolutionResult;
  readonly rerolled: boolean;
} {
  if (params.skipReroll === true || params.initialResult.missedDueToConcealment) {
    return { state: params.state, rollResult: params.initialResult, rerolled: false };
  }
  let rerolledOutcome: AttackResolutionResult | undefined;
  const rerollRes = tryExecuteDeclarativeRollReroll({
    state: params.state,
    entityId: params.attackerId,
    rollKind: 'attack',
    initialNaturalRoll: params.initialResult.naturalAttackRoll,
    initialTotal: params.initialResult.totalAttackRoll,
    succeeded: params.initialResult.hit,
    rollLabel: params.rollLabel,
    rerollFn: (bonusDelta) => {
      const retry = params.retryRoll(bonusDelta);
      rerolledOutcome = retry;
      return {
        naturalRoll: retry.naturalAttackRoll,
        total: retry.totalAttackRoll,
        succeeded: retry.hit
      };
    }
  });
  if (
    rerollRes.rerolled &&
    rerolledOutcome &&
    (rerollRes.total !== params.initialResult.totalAttackRoll ||
      rerollRes.naturalRoll !== params.initialResult.naturalAttackRoll)
  ) {
    return { state: rerollRes.state, rollResult: rerolledOutcome, rerolled: true };
  }
  return { state: rerollRes.state, rollResult: params.initialResult, rerolled: false };
}

/** Shared Phase 5: Evaluates Mirror Image / decoy interception when an attack did not miss to concealment. */
export function runDecoyInterceptionPhase(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly rollResult: AttackResolutionResult;
  readonly autoHit?: boolean | undefined;
  readonly attackerEval: DnD35EntityDAGResult;
  readonly defenderEval: DnD35EntityDAGResult;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly forcedDecoyRoll?: number | undefined;
}): { readonly state: GameState; readonly intercepted: boolean } {
  if (params.rollResult.missedDueToConcealment || params.rollResult.missedDueToNonVisual) {
    return { state: params.state, intercepted: false };
  }
  const decoyRes = resolveIncomingDecoyInterception({
    state: params.state,
    attackerId: params.attackerId,
    defenderId: params.defenderId,
    attackTotal: params.rollResult.totalAttackRoll,
    naturalAttackRoll: params.rollResult.naturalAttackRoll,
    ...(params.autoHit !== undefined ? { autoHit: params.autoHit } : {}),
    attackerEval: params.attackerEval,
    defenderEval: params.defenderEval,
    attackerSelfTags: params.attackerSelfTags,
    defenderSelfTags: params.defenderSelfTags,
    ...(params.forcedDecoyRoll !== undefined ? { forcedDecoyRoll: params.forcedDecoyRoll } : {})
  });
  return { state: decoyRes.state, intercepted: decoyRes.intercepted };
}

/** Shared Phase 6a: Canonical critical-hit / precision immunity check shared by melee and ranged strikes. */
export function isTargetImmuneToCriticalHits(
  defenderData: DnD35EntityData,
  defenderSelfTags: ReadonlyArray<string>,
  options?: {
    readonly isIncorporealWithoutGhostTouch?: boolean | undefined;
    readonly attackerSelfTags?: ReadonlyArray<string> | undefined;
  }
): boolean {
  const baseImmune =
    defenderData.abilityScores?.con?.base === null ||
    hasActorImmunity(defenderData.immunities ?? [], defenderSelfTags, DND35E_IMMUNITY_KEY.CriticalHits) ||
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Type}elemental`) ||
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Type}ooze`) ||
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Type}plant`) ||
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Subtype}swarm`) ||
    options?.isIncorporealWithoutGhostTouch === true;
  if (!baseImmune) return false;
  if (!options?.attackerSelfTags || options.attackerSelfTags.length === 0) return true;
  return resolveTargetCritImmunity({
    baseImmuneOverride: true,
    attackerSelfTags: options.attackerSelfTags,
    targetSelfTags: defenderSelfTags,
    mode: 'crit'
  }).effectiveImmune;
}

/** Individual damage entry accepted by `queueAndProcessStrikeDamage`. */
export interface StrikeDamageEntry {
  readonly baseAmount: number;
  readonly incomingDamageMultiplier?: number | undefined;
  readonly tags: ReadonlyArray<string>;
  readonly interaction?: InteractionChain | undefined;
}

/**
 * Shared Phase 6b: Scales one or more strike damage entries by any incoming multiplier,
 * appends them atomically to `defenderId`'s `DamageComponent.instances`, and optionally
 * processes the batch through `processDnD35eDamage` in a single pass.
 */
export function queueAndProcessStrikeDamage(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly entries: ReadonlyArray<StrikeDamageEntry>;
  readonly processImmediately?: boolean | undefined;
}): { readonly state: GameState; readonly totalScaledAmount: number } {
  let totalScaledAmount = 0;
  const queuedInstances: DamageComponent['instances'][number][] = [];
  for (const entry of params.entries) {
    const scaledAmount =
      entry.incomingDamageMultiplier !== undefined && entry.incomingDamageMultiplier !== 1
        ? Math.max(0, Math.floor(entry.baseAmount * entry.incomingDamageMultiplier))
        : entry.baseAmount;
    if (scaledAmount <= 0) continue;
    totalScaledAmount += scaledAmount;
    queuedInstances.push({
      amount: scaledAmount,
      sourceEntityId: params.attackerId,
      tags: [...entry.tags],
      ...(entry.interaction !== undefined ? { interaction: entry.interaction } : {})
    });
  }
  if (queuedInstances.length === 0) {
    return { state: params.state, totalScaledAmount: 0 };
  }
  const existingDmg = getComponent(params.state, params.defenderId, ComponentType.Damage) as
    DamageComponent | undefined;
  const queued = addComponent(params.state, params.defenderId, {
    type: ComponentType.Damage,
    instances: existingDmg ? [...existingDmg.instances, ...queuedInstances] : queuedInstances
  });
  return {
    state: params.processImmediately === false ? queued : processDnD35eDamage(queued),
    totalScaledAmount
  };
}
