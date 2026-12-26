/**
 * @file Acyclic orchestrator resolving `GameState.pendingReactionPrompt` decisions
 * (`'decline'` or any offered `PendingReactionOption.optionId`) across lethal interception,
 * counterspell interrupts, incoming attack evades, and dischargeable status wards.
 */

import { addComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { ComponentType } from '../../../types/components.types.ts';
import type { EntityId, GameState, PendingReactionDeferredContext } from '../../../types/game-state.types.ts';
import { IntentType } from '../../../types/intents/intent.enum.ts';
import { consumeStandardActionFromBudget } from '../action_economy.ts';
import { resolveDnD35eMeleeAttack } from '../cartridge/dnd35e_combat_adapter.ts';
import { isEntityCurrentlyOnTurn } from '../cartridge/action_budget_hydration.ts';
import { executeIncomingReactionOption, tryDischargeActiveStatusReaction } from '../combat/immediate_reactions.ts';
import { executeArmedImmediateSpellOption } from '../combat/lethal_interception.ts';
import { resolveActorSavingThrow } from '../combat/saving_throw_resolver.ts';
import { evaluateActorSkillCheck } from '../skills/skill_verb_helpers.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { StatModifier } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { commitCounterspellSlotReaction } from './counterspell_interrupt.ts';
import { resumeDeferredSpellCast } from './spell_cast_resolver.ts';

function replayDeferredMeleeAttack(
  state: GameState,
  ctx: Extract<PendingReactionDeferredContext, { readonly kind: 'incoming_attack' }>,
  overrideDefenderId?: EntityId,
  overrideIncomingDamageMultiplier?: number
): GameState {
  const effectiveDefenderId = overrideDefenderId ?? ctx.defenderId;
  const effectiveMult = overrideIncomingDamageMultiplier ?? ctx.incomingDamageMultiplier;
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
      ...(effectiveMult !== undefined ? { incomingDamageMultiplier: effectiveMult } : {})
    }
  ).state;
}

function replayDeferredSavingThrow(
  state: GameState,
  ctx: Extract<PendingReactionDeferredContext, { readonly kind: 'incoming_save' }>,
  extraSaveBonus: number
): GameState {
  const saveRes = resolveActorSavingThrow({
    state,
    entityId: ctx.targetId,
    saveType: ctx.saveType,
    saveModifier: ctx.saveModifier + extraSaveBonus,
    dc: ctx.dc,
    skipReactionPrompts: true,
    ...(ctx.saveEffect !== undefined ? { saveEffect: ctx.saveEffect } : {}),
    ...(ctx.effectId !== undefined ? { effectId: ctx.effectId } : {}),
    ...(ctx.effectTags !== undefined ? { effectTags: ctx.effectTags } : {}),
    ...(ctx.sourceEntityId !== undefined ? { sourceEntityId: ctx.sourceEntityId } : {}),
    ...(ctx.forcedNaturalRoll !== undefined ? { forcedNaturalRoll: ctx.forcedNaturalRoll } : {})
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
  ctx: Extract<PendingReactionDeferredContext, { readonly kind: 'skill_check' }>,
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

  const ctx = prompt.deferredContext;

  if (!chosenOption) {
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
      if (chosenOption.kind === 'spell' && chosenOption.spellId) {
        const res = executeArmedImmediateSpellOption({
          state: runningState,
          reactorId: activeReactorId,
          targetId: ctx.victimId,
          spellId: chosenOption.spellId,
          ...(chosenOption.classId !== undefined ? { preferredClassId: chosenOption.classId } : {}),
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
      if (chosenOption.kind === 'counterspell' && targetSpell) {
        const csRes = commitCounterspellSlotReaction({
          state: runningState,
          reactorId: activeReactorId,
          targetSpell,
          ...(chosenOption.spellId !== undefined ? { preferredCounterSpellId: chosenOption.spellId } : {}),
          sysContent
        });
        if (csRes.countered) return csRes.state;
      }
      return resumeDeferredSpellCast(runningState, ctx).state;
    }

    case 'incoming_attack': {
      if (chosenOption.kind === 'pool_ability' && chosenOption.poolId) {
        const execRes = executeIncomingReactionOption(
          runningState,
          activeReactorId,
          ctx.attackerId,
          chosenOption.poolId
        );
        runningState = execRes.state;
        if (execRes.defenderTeleportedOutOfReach) {
          const attackerData = getDnD35EntityData(runningState, ctx.attackerId);
          const budget = attackerData.actionBudget;
          if (ctx.skipActionBudgetCheck !== true && budget && budget.standardRemaining >= 1) {
            const stdRes = consumeStandardActionFromBudget(budget);
            runningState = setDnD35EntityData(runningState, ctx.attackerId, {
              ...attackerData,
              actionBudget: stdRes.budget
            });
          }
          return addMessage(
            runningState,
            'Melee attack swings through empty space as defender blinks away!',
            MessageLogCategory.CombatMiss
          );
        }
        return replayDeferredMeleeAttack(runningState, ctx, execRes.redirectedToId, execRes.incomingDamageMultiplier);
      }
      if (chosenOption.kind === 'discharge_status' && chosenOption.statusEffectId) {
        runningState = tryDischargeActiveStatusReaction(runningState, activeReactorId, prompt.trigger, {
          autoApplyModifiers: true,
          forceImmediatePromptChoice: chosenOption.statusEffectId
        }).state;
        return replayDeferredMeleeAttack(runningState, ctx);
      }
      return replayDeferredMeleeAttack(runningState, ctx);
    }

    case 'incoming_save': {
      let extraSaveBonus = 0;
      if (chosenOption.kind === 'discharge_status' && chosenOption.statusEffectId) {
        const dischargeRes = tryDischargeActiveStatusReaction(runningState, activeReactorId, prompt.trigger, {
          autoApplyModifiers: true,
          forceImmediatePromptChoice: chosenOption.statusEffectId
        });
        runningState = dischargeRes.state;
        extraSaveBonus = dischargeRes.totalSaveBonus;
      }
      return replayDeferredSavingThrow(runningState, ctx, extraSaveBonus);
    }

    case 'skill_check': {
      let extraModifiers: ReadonlyArray<StatModifier> | undefined;
      if (chosenOption.kind === 'discharge_status' && chosenOption.statusEffectId) {
        const dischargeRes = tryDischargeActiveStatusReaction(runningState, activeReactorId, prompt.trigger, {
          skillId: ctx.skillId,
          autoApplyModifiers: false,
          forceImmediatePromptChoice: chosenOption.statusEffectId
        });
        runningState = dischargeRes.state;
        extraModifiers = dischargeRes.grantedModifiers;
      }
      return replayDeferredSkillCheck(runningState, ctx, extraModifiers);
    }
  }
}
