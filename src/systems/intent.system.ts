import { PROCEDURAL_HUB_DIALOGUE_ID } from '../constants/social.constants.ts';
import type { GameState } from '../types/game-state.types.ts';
import type { InteractIntent } from '../types/intents/interaction.intents.ts';
import { getComponent } from '../core/ecs/ecs_core.ts';
import { ComponentType, type DialogueComponent } from '../types/components.types.ts';
import { canActorEnterProceduralDialogue, startDialogue } from './dialogue.system.ts';
import { isHostile } from '../utils/faction.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { COMPANION_ORDERS_DIALOGUE_ID, isPlayerControlledCompanion } from './companion_commands.system.ts';

/**
 * Handles processing of an InteractIntent.
 * Validates if the target is hostile, resolves their DialogueComponent (or falls back to
 * companion command dialogue for controlled allies or the Stage 1 Universal Dynamic Dialogue Hub
 * for any living, non-hostile actor), and boots the Dialogue system.
 *
 * @param state The current GameState.
 * @param intent The InteractIntent.
 * @returns The next GameState and a success flag.
 */
export function processInteractIntent(
  state: GameState,
  intent: InteractIntent
): { state: GameState; success: boolean } {
  const { entityId, targetId } = intent;

  // Check hostility first: Hostile NPCs refuse to talk.
  if (isHostile(state, targetId, entityId)) {
    return {
      state: addMessage(state, 'They are hostile and refuse to speak to you.', MessageLogCategory.System),
      success: false
    };
  }

  const dialogueComp = getComponent(state, targetId, ComponentType.Dialogue) as DialogueComponent | undefined;

  if (!dialogueComp) {
    if (isPlayerControlledCompanion(state, entityId, targetId)) {
      return startDialogue(state, targetId, COMPANION_ORDERS_DIALOGUE_ID);
    }
    if (canActorEnterProceduralDialogue(state, entityId, targetId)) {
      return startDialogue(state, targetId, PROCEDURAL_HUB_DIALOGUE_ID);
    }
    return {
      state: addMessage(state, 'They have nothing to say.', MessageLogCategory.System),
      success: false
    };
  }

  // Start dialogue tree
  return startDialogue(state, targetId, dialogueComp.dialogueId);
}
