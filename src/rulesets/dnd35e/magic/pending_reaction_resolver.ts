/**
 * @file Acyclic orchestrator resolving `GameState.pendingReactionPrompt` decisions
 * (`'decline'` or any offered `PendingReactionOption.optionId`) across lethal interception,
 * counterspell interrupts, incoming attack evades, and dischargeable status wards.
 */

import { addComponent } from '../../../core/ecs.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { ComponentType } from '../../../types/components.types.ts';
import type { GameState } from '../../../types/game-state.types.ts';
import { executeIncomingReactionOption, tryDischargeActiveStatusReaction } from '../combat/immediate_reactions.ts';
import { executeArmedImmediateSpellOption } from '../combat/lethal_interception.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { commitCounterspellSlotReaction } from './counterspell_interrupt.ts';
import { resumeDeferredSpellCast } from './spell_cast_resolver.ts';

/**
 * Resolves the active `GameState.pendingReactionPrompt` according to `chosenOptionId`:
 * - `'decline'`: dismisses the prompt and commits any deferred outcome (such as lethal death or enemy spell delivery).
 * - matching `optionId`: executes the immediate reaction/counterspell/discharge and clears the prompt cleanly.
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
      case 'incoming_save':
      case 'skill_check':
        return runningState;
    }
  }

  switch (ctx.kind) {
    case 'lethal_damage': {
      if (chosenOption.kind === 'spell' && chosenOption.spellId) {
        const res = executeArmedImmediateSpellOption({
          state: runningState,
          reactorId: prompt.reactorId,
          targetId: ctx.victimId,
          spellId: chosenOption.spellId,
          ...(chosenOption.classId !== undefined ? { preferredClassId: chosenOption.classId } : {}),
          policyKey: chosenOption.reactionKey,
          isOnTurn: false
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
          reactorId: prompt.reactorId,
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
        return executeIncomingReactionOption(runningState, prompt.reactorId, ctx.attackerId, chosenOption.poolId).state;
      }
      if (chosenOption.kind === 'discharge_status' && chosenOption.statusEffectId) {
        return tryDischargeActiveStatusReaction(runningState, prompt.reactorId, prompt.trigger, {
          autoApplyModifiers: true,
          forceImmediatePromptChoice: chosenOption.statusEffectId
        }).state;
      }
      return runningState;
    }

    case 'incoming_save':
    case 'skill_check': {
      if (chosenOption.kind === 'discharge_status' && chosenOption.statusEffectId) {
        return tryDischargeActiveStatusReaction(runningState, prompt.reactorId, prompt.trigger, {
          ...(ctx.kind === 'skill_check' ? { skillId: ctx.skillId } : {}),
          autoApplyModifiers: true,
          forceImmediatePromptChoice: chosenOption.statusEffectId
        }).state;
      }
      return runningState;
    }
  }
}
