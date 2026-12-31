/**
 * @file Acyclic orchestrator resolving `GameState.pendingReactionPrompt` decisions
 * (`'decline'` or any offered `PendingReactionOption.optionId`) across lethal interception,
 * counterspell interrupts, incoming attack evades, and dischargeable status wards.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { expendTacticalDeckCard } from '../../../systems/tactical_deck.system.ts';
import { ComponentType, type FighterComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import {
  type DnD35PendingReactionDeferredPayload,
  readDnD35DeferredContext,
  readDnD35ReactionOptionPayload
} from '../types/dnd35e_reaction.types.ts';
import { IntentType } from '../../../types/intents/intent.enum.ts';
import { consumeStandardActionFromBudget } from '../action_economy.ts';
import { commitCapabilityActionCost } from '../capabilities/capability_action_economy.ts';
import { applyImmediateManeuverBuffEffect } from '../capabilities/capability_effect_bridge.ts';
import {
  executeDnD35eTouchCounterAttack,
  processDnD35eDamage,
  resolveActorShieldAcBonus,
  resolveDnD35eMeleeAttack
} from '../cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { isEntityCurrentlyOnTurn } from '../cartridge/action_budget_hydration.ts';
import {
  executeIncomingReactionOption,
  findBestApproachTile,
  findBestEvadeTile,
  tryDischargeActiveStatusReaction
} from '../combat/immediate_reactions.ts';
import type { MartialCounterExecutionHooks } from '../combat/maneuver_counter_registry.ts';
import { executeDeferredMartialCounterOption } from '../combat/maneuver_counter_units.ts';
import { commitWarbladeDeckRecovery, executeDeckRecoveryAction } from '../combat/maneuver_recovery.ts';
import { executeDnD35eManeuverInitiation } from '../combat/maneuver_resolver.ts';
import { executeArmedImmediateSpellOption } from '../combat/lethal_interception.ts';
import { resolveActorSavingThrow } from '../combat/saving_throw_resolver.ts';
import { evaluateActorSkillCheck } from '../skills/skill_verb_helpers.ts';
import { getDnD35eActorSkillModifier } from '../skills/trade_social_checks.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { StatModifier } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { commitCounterspellSlotReaction } from './counterspell_interrupt.ts';
import { resumeDeferredSpellCast } from './spell_cast_resolver.ts';

function buildDeferredMartialCounterHooks(): MartialCounterExecutionHooks {
  return {
    findBestEvadeTile,
    findBestApproachTile,
    resolveMeleeAttackBonus: (s, rId) => {
      const ev = evaluateDnD35eEntityDAG(s, rId);
      return ev?.attackRoutine.strikes[0]?.attackBonus ?? ev?.dagResult.effectiveBab ?? 0;
    },
    resolveSkillBonus: getDnD35eActorSkillModifier,
    resolveShieldAcBonus: resolveActorShieldAcBonus,
    executeCounterAttack: (s, rId, tId, counterOpts) => {
      const res = resolveDnD35eMeleeAttack(
        s,
        { type: IntentType.MeleeAttack, entityId: rId, defenderId: tId },
        {
          forceSingleStrike: true,
          skipActionBudgetCheck: true,
          skipOffTurnReactions: true,
          enforceReach: true,
          ...(counterOpts?.attackBonusOffset !== undefined ? { attackBonusOffset: counterOpts.attackBonusOffset } : {})
        }
      );
      return {
        state: processDnD35eDamage(res.state),
        success: res.success,
        ...(res.hit !== undefined ? { hit: res.hit } : {})
      };
    },
    executeTouchCounterAttack: executeDnD35eTouchCounterAttack,
    applyImmediateBuffEffect: applyImmediateManeuverBuffEffect
  };
}

function commitNegatedIncomingAttackCost(
  state: GameState,
  ctx: Extract<DnD35PendingReactionDeferredPayload, { readonly kind: 'incoming_attack' }>
): GameState {
  if (ctx.deferredStrikeManeuver) {
    const dsm = ctx.deferredStrikeManeuver;
    let next = expendTacticalDeckCard(state, ctx.attackerId, dsm.deckId, dsm.maneuverId).state;
    const mDef = getDnD35SystemContent(next.campaign)?.maneuvers?.[dsm.maneuverId];
    if (dsm.skipActionBudgetCheck !== true && mDef) {
      next = commitCapabilityActionCost(next, ctx.attackerId, mDef.actionCost, {
        ...(dsm.consumedDualBoostLatch !== undefined ? { consumedDualBoostLatch: dsm.consumedDualBoostLatch } : {})
      });
    }
    return next;
  }
  if (ctx.deferredDeckRecovery) {
    const ddr = ctx.deferredDeckRecovery;
    return commitWarbladeDeckRecovery(state, ctx.attackerId, ddr.deckId, {
      ...(ddr.skipActionBudgetCheck !== undefined ? { skipActionBudgetCheck: ddr.skipActionBudgetCheck } : {}),
      logSuffix: ' with a swift strike flourish'
    }).state;
  }
  const attackerData = getDnD35EntityData(state, ctx.attackerId);
  const budget = attackerData.actionBudget;
  if (ctx.skipActionBudgetCheck !== true && budget && budget.standardRemaining >= 1) {
    const stdRes = consumeStandardActionFromBudget(budget);
    return setDnD35EntityData(state, ctx.attackerId, {
      ...attackerData,
      actionBudget: stdRes.budget
    });
  }
  return state;
}

function replayDeferredMeleeAttack(
  state: GameState,
  ctx: Extract<DnD35PendingReactionDeferredPayload, { readonly kind: 'incoming_attack' }>,
  overrideDefenderId?: EntityId,
  overrideIncomingDamageMultiplier?: number,
  defenseAcFloor?: number,
  extraDefenderAcBonus?: number
): GameState {
  const attackerFighter = getComponent(state, ctx.attackerId, ComponentType.Fighter) as FighterComponent | undefined;
  if (
    getComponent(state, ctx.attackerId, ComponentType.Death) !== undefined ||
    !attackerFighter ||
    attackerFighter.hp <= 0
  ) {
    return state;
  }
  const effectiveDefenderId = overrideDefenderId ?? ctx.defenderId;
  const effectiveMult = overrideIncomingDamageMultiplier ?? ctx.incomingDamageMultiplier;
  const effectiveDefenseAcFloor =
    defenseAcFloor !== undefined && ctx.defenseAcFloor !== undefined
      ? Math.max(defenseAcFloor, ctx.defenseAcFloor)
      : (defenseAcFloor ?? ctx.defenseAcFloor);
  if (ctx.deferredStrikeManeuver) {
    const dsm = ctx.deferredStrikeManeuver;
    return executeDnD35eManeuverInitiation(state, ctx.attackerId, dsm.maneuverId, effectiveDefenderId, {
      skipOffTurnReactions: true,
      ...(effectiveDefenseAcFloor !== undefined ? { defenseAcFloor: effectiveDefenseAcFloor } : {}),
      ...(extraDefenderAcBonus !== undefined ? { extraDefenderAcBonus } : {}),
      ...(effectiveMult !== undefined ? { incomingDamageMultiplier: effectiveMult } : {}),
      ...(dsm.skipActionBudgetCheck !== undefined ? { skipActionBudgetCheck: dsm.skipActionBudgetCheck } : {}),
      ...(dsm.forcedAttackRoll !== undefined ? { forcedAttackRoll: dsm.forcedAttackRoll } : {}),
      ...(dsm.forcedPreAttackSkillRoll !== undefined ? { forcedPreAttackSkillRoll: dsm.forcedPreAttackSkillRoll } : {}),
      ...(dsm.preferredHealRecipientId !== undefined ? { preferredHealRecipientId: dsm.preferredHealRecipientId } : {}),
      ...(dsm.skipChargeMovementOnReplay !== undefined
        ? { skipChargeMovementOnReplay: dsm.skipChargeMovementOnReplay }
        : {})
    }).state;
  }
  if (ctx.deferredDeckRecovery) {
    const ddr = ctx.deferredDeckRecovery;
    return executeDeckRecoveryAction(state, ctx.attackerId, ddr.deckId, undefined, {
      targetEntityId: effectiveDefenderId,
      skipOffTurnReactions: true,
      ...(effectiveDefenseAcFloor !== undefined ? { defenseAcFloor: effectiveDefenseAcFloor } : {}),
      ...(effectiveMult !== undefined ? { incomingDamageMultiplier: effectiveMult } : {}),
      ...(ddr.skipActionBudgetCheck !== undefined ? { skipActionBudgetCheck: ddr.skipActionBudgetCheck } : {}),
      ...(ddr.forcedAttackRoll !== undefined ? { forcedAttackRoll: ddr.forcedAttackRoll } : {})
    }).state;
  }
  return resolveDnD35eMeleeAttack(
    state,
    {
      type: IntentType.MeleeAttack,
      entityId: ctx.attackerId,
      defenderId: effectiveDefenderId,
      ...(ctx.interaction !== undefined ? { interaction: ctx.interaction } : {})
    },
    {
      skipOffTurnReactions: true,
      ...(ctx.isChargeAttack !== undefined ? { isChargeAttack: ctx.isChargeAttack } : {}),
      ...(ctx.skipActionBudgetCheck !== undefined ? { skipActionBudgetCheck: ctx.skipActionBudgetCheck } : {}),
      ...(ctx.interaction !== undefined ? { interaction: ctx.interaction } : {}),
      ...(effectiveMult !== undefined ? { incomingDamageMultiplier: effectiveMult } : {}),
      ...(effectiveDefenseAcFloor !== undefined ? { defenseAcFloor: effectiveDefenseAcFloor } : {}),
      ...(extraDefenderAcBonus !== undefined ? { extraDefenderAcBonus } : {})
    }
  ).state;
}

function replayDeferredSavingThrow(
  state: GameState,
  ctx: Extract<DnD35PendingReactionDeferredPayload, { readonly kind: 'incoming_save' }>,
  extraSaveBonus: number,
  replacement?: {
    readonly total?: number | undefined;
    readonly naturalRoll?: number | undefined;
    readonly allowAutoFailOnOne?: boolean | undefined;
  }
): GameState {
  const saveRes = resolveActorSavingThrow({
    state,
    entityId: ctx.targetId,
    saveType: ctx.saveType,
    saveModifier: ctx.saveModifier + extraSaveBonus,
    dc: ctx.dc,
    skipReactionPrompts: true,
    conditionalEffectModsAlreadyApplied: true,
    ...(ctx.saveEffect !== undefined ? { saveEffect: ctx.saveEffect } : {}),
    ...(ctx.effectId !== undefined ? { effectId: ctx.effectId } : {}),
    ...(ctx.effectTags !== undefined ? { effectTags: ctx.effectTags } : {}),
    ...(ctx.sourceEntityId !== undefined ? { sourceEntityId: ctx.sourceEntityId } : {}),
    ...(ctx.forcedNaturalRoll !== undefined ? { forcedNaturalRoll: ctx.forcedNaturalRoll } : {}),
    ...(replacement?.total !== undefined ? { forcedReplacementSaveTotal: replacement.total } : {}),
    ...(replacement?.naturalRoll !== undefined ? { forcedReplacementSaveNaturalRoll: replacement.naturalRoll } : {}),
    ...(replacement?.allowAutoFailOnOne !== undefined
      ? { forcedReplacementAllowAutoFailOnOne: replacement.allowAutoFailOnOne }
      : {})
  });
  const targetName = resolveEntityDisplayName(saveRes.state, ctx.targetId, 'Actor');
  const saveLabel = ctx.saveType.toUpperCase();
  const outcomeLabel = saveRes.success ? 'succeeds' : 'fails';
  return addMessage(
    saveRes.state,
    `${targetName} ${outcomeLabel} ${saveLabel} save (${saveRes.total} vs DC ${ctx.dc}).`,
    saveRes.success ? MessageLogCategory.System : MessageLogCategory.CombatHit
  );
}

function replayDeferredSkillCheck(
  state: GameState,
  ctx: Extract<DnD35PendingReactionDeferredPayload, { readonly kind: 'skill_check' }>,
  extraModifiers?: ReadonlyArray<StatModifier>
): GameState {
  const res = evaluateActorSkillCheck(
    state,
    ctx.actorId,
    ctx.skillId,
    ctx.dc,
    ctx.takeMode ?? 'roll',
    ctx.effectTags,
    ctx.forcedD20,
    extraModifiers
  );
  const actorName = resolveEntityDisplayName(state, ctx.actorId, 'Actor');
  const outcomeLabel = res.check.success ? 'succeeds' : 'fails';
  return addMessage(
    state,
    `${actorName} ${outcomeLabel} ${ctx.skillId} check (${res.check.totalRoll} vs DC ${ctx.dc}).`,
    res.check.success ? MessageLogCategory.System : MessageLogCategory.CombatMiss
  );
}

/**
 * Resolves the active `GameState.pendingReactionPrompt` according to `chosenOptionId`:
 * - `'decline'`: dismisses the prompt and commits any deferred outcome (lethal death, enemy spell, melee strike, save, or skill check).
 * - matching `optionId`: executes the immediate reaction/counterspell/discharge on the chosen option's reactor and continues or resolves the deferred action cleanly.
 */
export function resolveDnD35ePendingReactionPrompt(state: GameState, chosenOptionId: string): GameState {
  const prompt = state.pendingReactionPrompt;
  if (!prompt) return state;

  const { pendingReactionPrompt: _cleared, ...rest } = state;
  let runningState: GameState = rest as GameState;
  const sysContent = getDnD35SystemContent(runningState.campaign);
  const chosenOption =
    chosenOptionId === 'decline' ? undefined : prompt.options.find((opt) => opt.optionId === chosenOptionId);

  const ctx = readDnD35DeferredContext(prompt.deferredContext);
  if (!ctx) return runningState;
  const optionPayload = readDnD35ReactionOptionPayload(chosenOption);

  if (!chosenOption || !optionPayload) {
    runningState = addMessage(runningState, `Reaction declined (${prompt.title}).`, MessageLogCategory.System);
    switch (ctx.kind) {
      case 'lethal_damage':
        return addComponent(runningState, ctx.victimId, {
          type: ComponentType.Death,
          ...(ctx.killerId !== undefined ? { killerId: ctx.killerId } : {}),
          ...(ctx.interaction !== undefined ? { interaction: ctx.interaction } : {})
        });
      case 'enemy_spell':
        return resumeDeferredSpellCast(runningState, ctx).state;
      case 'incoming_attack':
        return replayDeferredMeleeAttack(runningState, ctx);
      case 'incoming_save':
        return replayDeferredSavingThrow(runningState, ctx, 0);
      case 'skill_check':
        return replayDeferredSkillCheck(runningState, ctx);
    }
  }

  const activeReactorId = chosenOption.reactorId ?? prompt.reactorId;

  switch (ctx.kind) {
    case 'lethal_damage': {
      if (optionPayload.kind === 'spell' && optionPayload.spellId) {
        const res = executeArmedImmediateSpellOption({
          state: runningState,
          reactorId: activeReactorId,
          targetId: ctx.victimId,
          spellId: optionPayload.spellId,
          ...(optionPayload.classId !== undefined ? { preferredClassId: optionPayload.classId } : {}),
          policyKey: chosenOption.reactionKey,
          isOnTurn: isEntityCurrentlyOnTurn(runningState, activeReactorId)
        });
        if (res.success) return res.state;
      }
      return addComponent(runningState, ctx.victimId, {
        type: ComponentType.Death,
        ...(ctx.killerId !== undefined ? { killerId: ctx.killerId } : {}),
        ...(ctx.interaction !== undefined ? { interaction: ctx.interaction } : {})
      });
    }

    case 'enemy_spell': {
      const targetSpell = sysContent?.spells?.[ctx.spellId];
      if (optionPayload.kind === 'counterspell' && targetSpell) {
        const csRes = commitCounterspellSlotReaction({
          state: runningState,
          reactorId: activeReactorId,
          targetSpell,
          ...(optionPayload.spellId !== undefined ? { preferredCounterSpellId: optionPayload.spellId } : {}),
          sysContent
        });
        if (csRes.countered) return csRes.state;
      }
      return resumeDeferredSpellCast(runningState, ctx).state;
    }

    case 'incoming_attack': {
      if (optionPayload.kind === 'pool_ability' && optionPayload.poolId) {
        const execRes = executeIncomingReactionOption(
          runningState,
          activeReactorId,
          ctx.attackerId,
          optionPayload.poolId
        );
        runningState = execRes.state;
        if (execRes.defenderTeleportedOutOfReach) {
          runningState = commitNegatedIncomingAttackCost(runningState, ctx);
          return addMessage(
            runningState,
            'Melee attack swings through empty space as defender blinks away!',
            MessageLogCategory.CombatMiss
          );
        }
        return replayDeferredMeleeAttack(runningState, ctx, execRes.redirectedToId, execRes.incomingDamageMultiplier);
      }
      if (optionPayload.kind === 'maneuver_counter' && optionPayload.maneuverId) {
        const counterRes = executeDeferredMartialCounterOption({
          state: runningState,
          reactorId: activeReactorId,
          maneuverId: optionPayload.maneuverId,
          policyKey: chosenOption.reactionKey,
          attackerId: ctx.attackerId,
          ...(optionPayload.switchToStanceId !== undefined ? { switchToStanceId: optionPayload.switchToStanceId } : {}),
          hooks: buildDeferredMartialCounterHooks()
        });
        runningState = counterRes.state;
        if (counterRes.attackNegated || counterRes.defenderTeleportedOutOfReach) {
          return commitNegatedIncomingAttackCost(runningState, ctx);
        }
        return replayDeferredMeleeAttack(
          runningState,
          ctx,
          undefined,
          undefined,
          counterRes.defenseAcFloor,
          counterRes.allyAcBonus
        );
      }
      if (optionPayload.kind === 'discharge_status' && optionPayload.statusEffectId) {
        runningState = tryDischargeActiveStatusReaction(runningState, activeReactorId, prompt.trigger, {
          autoApplyModifiers: true,
          forceImmediatePromptChoice: optionPayload.statusEffectId
        }).state;
        return replayDeferredMeleeAttack(runningState, ctx);
      }
      return replayDeferredMeleeAttack(runningState, ctx);
    }

    case 'incoming_save': {
      let extraSaveBonus = 0;
      let replacement:
        | {
            readonly total?: number | undefined;
            readonly naturalRoll?: number | undefined;
            readonly allowAutoFailOnOne?: boolean | undefined;
          }
        | undefined;
      if (optionPayload.kind === 'maneuver_counter' && optionPayload.maneuverId) {
        const counterRes = executeDeferredMartialCounterOption({
          state: runningState,
          reactorId: activeReactorId,
          maneuverId: optionPayload.maneuverId,
          policyKey: chosenOption.reactionKey,
          saveType: ctx.saveType,
          ...(optionPayload.switchToStanceId !== undefined ? { switchToStanceId: optionPayload.switchToStanceId } : {}),
          hooks: buildDeferredMartialCounterHooks()
        });
        runningState = counterRes.state;
        extraSaveBonus = counterRes.saveBonus;
        if (counterRes.replacementSaveTotal !== undefined) {
          replacement = {
            total: counterRes.replacementSaveTotal,
            naturalRoll: counterRes.replacementSaveNaturalRoll,
            allowAutoFailOnOne: counterRes.replacementAllowAutoFailOnOne
          };
        }
      } else if (optionPayload.kind === 'discharge_status' && optionPayload.statusEffectId) {
        const dischargeRes = tryDischargeActiveStatusReaction(runningState, activeReactorId, prompt.trigger, {
          autoApplyModifiers: true,
          forceImmediatePromptChoice: optionPayload.statusEffectId
        });
        runningState = dischargeRes.state;
        extraSaveBonus = dischargeRes.totalSaveBonus;
      }
      return replayDeferredSavingThrow(runningState, ctx, extraSaveBonus, replacement);
    }

    case 'skill_check': {
      let extraModifiers: ReadonlyArray<StatModifier> | undefined;
      if (optionPayload.kind === 'discharge_status' && optionPayload.statusEffectId) {
        const dischargeRes = tryDischargeActiveStatusReaction(runningState, activeReactorId, prompt.trigger, {
          skillId: ctx.skillId,
          autoApplyModifiers: false,
          forceImmediatePromptChoice: optionPayload.statusEffectId
        });
        runningState = dischargeRes.state;
        extraModifiers = dischargeRes.grantedModifiers;
      }
      return replayDeferredSkillCheck(runningState, ctx, extraModifiers);
    }
  }
}
