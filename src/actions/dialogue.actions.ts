import { addComponent, getComponent } from '../core/ecs/ecs_core.ts';
import { ComponentType, type MemoryComponent } from '../types/components.types.ts';
import { GameEventType, type DialogueSelectedEvent } from '../types/events.types.ts';
import type { GameState } from '../types/game-state.types.ts';
import { UIMode } from '../types/game-state.types.ts';
import type {
  CloseDialogueIntent,
  SelectDialogueOptionIntent,
  StartDialogueIntent,
  AskAboutIntent,
  GossipIntent
} from '../types/intents/ui.intents.ts';
import { rng } from '../core/rng.ts';
import { DEFAULT_DEFLECTION_LINES } from '../constants/knowledge.constants.ts';
import { SECRET_GOSSIP_MIN_WILLINGNESS_TO_SHARE } from '../constants/social.constants.ts';
import { addMessage, MessageLogCategory } from '../systems/message.system.ts';
import { applyConsequence } from '../systems/trigger.system.ts';
import { resolveDialogueTree, startDialogue } from '../systems/dialogue.system.ts';
import { transferKnowledge } from '../systems/knowledge.system.ts';
import { getWillingnessToShare } from '../systems/social.system.ts';
import { composeProceduralDialogueLine } from '../systems/social/procedural_dialogue.ts';
import { addSecretKnower, getStrongestUsableHook } from '../systems/social/secrets_hooks.system.ts';
export { transferKnowledge };

/**
 * Processes the intent to begin a dialogue interaction with an NPC.
 */
export function processStartDialogueIntent(
  state: GameState,
  intent: StartDialogueIntent
): { state: GameState; success: boolean } {
  return startDialogue(state, intent.targetId, intent.dialogueId);
}

/**
 * Processes the intent when a player selects an option in the active dialogue.
 */
export function processSelectDialogueOptionIntent(
  state: GameState,
  intent: SelectDialogueOptionIntent
): { state: GameState; success: boolean } {
  if (!state.activeDialogue) {
    return { state, success: false };
  }

  const { treeId, currentNodeId, npcEntityId } = state.activeDialogue;
  const tree = resolveDialogueTree(state, treeId, npcEntityId);
  if (!tree) return { state, success: false };

  const node = tree.nodes[currentNodeId];
  if (!node) return { state, success: false };

  const option = node.options.find((o) => o.id === intent.optionId);
  if (!option) return { state, success: false };

  // Evaluate actions (clear any prior turn's textOverride first so only consequences of THIS option trigger routing)
  let nextState: GameState = {
    ...state,
    ...(state.activeDialogue
      ? {
          activeDialogue: {
            treeId: state.activeDialogue.treeId,
            currentNodeId: state.activeDialogue.currentNodeId,
            npcEntityId: state.activeDialogue.npcEntityId,
            ...(state.activeDialogue.deceasedSoulContext !== undefined
              ? { deceasedSoulContext: state.activeDialogue.deceasedSoulContext }
              : {})
          }
        }
      : {}),
    events: [
      ...state.events,
      {
        type: GameEventType.DialogueSelected as const,
        dialogueId: treeId,
        optionId: intent.optionId
      }
    ]
  };

  const preConseqNodeId = nextState.activeDialogue?.currentNodeId;
  if (option.consequences) {
    const dummyEvent: DialogueSelectedEvent = {
      type: GameEventType.DialogueSelected,
      dialogueId: treeId,
      optionId: intent.optionId
    };

    for (const consequence of option.consequences) {
      const evalCons = { ...consequence, _npcEntityId: npcEntityId, _playerEntityId: intent.entityId };
      nextState = applyConsequence(nextState, dummyEvent, evalCons);
    }
  }

  // If a consequence closed dialogue or opened another modal (e.g., Trade/Services), honor it.
  if (nextState.uiMode !== UIMode.Dialogue || !nextState.activeDialogue) {
    return { state: nextState, success: false };
  }

  // If a consequence (such as `open_dialogue`) switched to a different dialogue tree or target entity,
  // honor the newly opened session immediately without clobbering treeId/currentNodeId.
  if (nextState.activeDialogue.treeId !== treeId || nextState.activeDialogue.npcEntityId !== npcEntityId) {
    return { state: nextState, success: false };
  }

  // If a consequence (such as skill_check) routed dialogue to another node or set a textOverride,
  // preserve that transition and evaluate dynamic node behaviors on the destination node.
  const activeDialogue = nextState.activeDialogue;
  const hasConsequenceRouting =
    activeDialogue !== undefined &&
    (activeDialogue.currentNodeId !== preConseqNodeId || activeDialogue.textOverride !== undefined);
  const consequenceRoutedNodeId = hasConsequenceRouting ? activeDialogue.currentNodeId : undefined;

  const targetNodeId = consequenceRoutedNodeId ?? option.nextNodeId;
  if (!targetNodeId) {
    // End conversation
    return {
      state: {
        ...nextState,
        uiMode: UIMode.Game,
        activeDialogue: undefined
      },
      success: false
    };
  }

  const nextNode = tree.nodes[targetNodeId];
  if (nextNode) {
    if (nextNode.dynamicType === 'trade') {
      return {
        state: {
          ...nextState,
          uiMode: UIMode.Trade,
          activeTrade: { npcEntityId },
          activeDialogue: undefined
        },
        success: false
      };
    }
    if (nextNode.dynamicType === 'inject_rumor' && nextNode.injectRumorId) {
      const rule = state.campaign.rumorPropagation?.find((r) => r.id === nextNode.injectRumorId);
      if (rule) {
        const npcMemory = getComponent(nextState, npcEntityId, ComponentType.Memory) as MemoryComponent | undefined;
        if (npcMemory) {
          const rumorPool = npcMemory.rumorPool || [];
          const alreadyHas = rumorPool.some((r) => r.id === rule.rumorTemplate.id);
          if (!alreadyHas) {
            const nextRumorPool = [
              ...rumorPool,
              {
                id: rule.rumorTemplate.id,
                text: rule.rumorTemplate.text,
                turnCreated: 0,
                persistent: rule.rumorTemplate.persistent
              }
            ];
            nextState = addComponent(nextState, npcEntityId, {
              ...npcMemory,
              rumorPool: nextRumorPool
            });
            nextState = addMessage(nextState, `They learned a new rumor.`, MessageLogCategory.System);
          }
        }
      }
    }
  }

  return {
    state: {
      ...nextState,
      activeDialogue: {
        treeId,
        currentNodeId: targetNodeId,
        npcEntityId,
        ...(hasConsequenceRouting && activeDialogue?.textOverride !== undefined
          ? { textOverride: activeDialogue.textOverride }
          : {}),
        ...(activeDialogue?.deceasedSoulContext !== undefined
          ? { deceasedSoulContext: activeDialogue.deceasedSoulContext }
          : {})
      }
    },
    success: false
  };
}

/**
 * Processes the intent to close/end the active dialogue.
 */
export function processCloseDialogueIntent(
  state: GameState,
  _intent: CloseDialogueIntent
): { state: GameState; success: boolean } {
  return {
    state: {
      ...state,
      uiMode: UIMode.Game,
      activeDialogue: undefined
    },
    success: false
  };
}

/**
 * Validates and routes dialog after checking if the NPC possesses the queried topic.
 * @param state The current GameState.
 * @param intent The AskAboutIntent.
 * @returns State with updated activeDialogue.
 */
export function processAskAboutIntent(
  state: GameState,
  intent: AskAboutIntent
): { state: GameState; success: boolean } {
  if (!state.activeDialogue) return { state, success: false };

  const { npcEntityId, treeId, currentNodeId } = state.activeDialogue;
  const tree = resolveDialogueTree(state, treeId, npcEntityId);
  if (!tree) return { state, success: false };

  const currentNode = tree.nodes[currentNodeId];
  if (!currentNode || currentNode.dynamicType !== 'ask_about') return { state, success: false };

  const npcMemory = getComponent(state, npcEntityId, ComponentType.Memory) as MemoryComponent | undefined;
  const npcKnowledge = npcMemory?.knowledge ?? {};

  let nextState = state;
  let textOverride: string | undefined = undefined;

  if (npcKnowledge[intent.topicId]) {
    nextState = transferKnowledge(nextState, npcEntityId, intent.entityId, intent.topicId);

    const targetNodeId = currentNode.onKnownNodeId ?? currentNodeId;
    const targetNode = tree.nodes[targetNodeId];
    if (targetNode) {
      const item = npcKnowledge[intent.topicId]!;
      textOverride = targetNode.text.replace(/{topic}/g, item.id).replace(/{description}/g, item.description);
    }

    return {
      state: {
        ...nextState,
        activeDialogue: {
          treeId,
          npcEntityId,
          currentNodeId: targetNodeId,
          ...(textOverride !== undefined ? { textOverride } : {})
        }
      },
      success: false
    };
  } else {
    const targetNodeId = currentNode.onUnknownNodeId ?? currentNodeId;
    const targetNode = tree.nodes[targetNodeId];

    let deflectionLine: string;
    if (npcMemory?.deflectionLines && npcMemory.deflectionLines.length > 0) {
      const index = rng.getUniformInt(0, npcMemory.deflectionLines.length - 1);
      deflectionLine = npcMemory.deflectionLines[index] ?? DEFAULT_DEFLECTION_LINES[0]!;
    } else {
      const composed = composeProceduralDialogueLine(state, npcEntityId, intent.entityId, 'deflection');
      deflectionLine = composed.ruleId !== 'fallback_empty' ? composed.text : DEFAULT_DEFLECTION_LINES[0]!;
    }

    if (targetNode) {
      textOverride = targetNode.text.includes('{deflection}')
        ? targetNode.text.replace(/{deflection}/g, deflectionLine)
        : deflectionLine;
    } else {
      textOverride = deflectionLine;
    }

    return {
      state: {
        ...nextState,
        activeDialogue: {
          treeId,
          npcEntityId,
          currentNodeId: targetNodeId,
          textOverride
        }
      },
      success: false
    };
  }
}

/**
 * Handles the Gossip intent, dispensing a rumor to the player.
 */
export function processGossipIntent(state: GameState, intent: GossipIntent): { state: GameState; success: boolean } {
  if (!state.activeDialogue) return { state, success: false };

  const { npcEntityId, treeId, currentNodeId } = state.activeDialogue;
  const tree = resolveDialogueTree(state, treeId, npcEntityId);
  if (!tree) return { state, success: false };

  const currentNode = tree.nodes[currentNodeId];
  if (!currentNode || currentNode.dynamicType !== 'gossip') return { state, success: false };

  const npcMemory = getComponent(state, npcEntityId, ComponentType.Memory) as MemoryComponent | undefined;
  if (!npcMemory || !npcMemory.rumorPool || npcMemory.rumorPool.length === 0) {
    return { state, success: false };
  }

  const willingness = getWillingnessToShare(state, npcEntityId, intent.entityId);
  const hasLeverageHook = getStrongestUsableHook(state, intent.entityId, npcEntityId) !== undefined;
  const canShareSecrets = willingness >= SECRET_GOSSIP_MIN_WILLINGNESS_TO_SHARE || hasLeverageHook;

  const eligibleRumors = npcMemory.rumorPool.filter((r) => {
    if (r.secretId === undefined) return true;
    const sec = state.socialSecrets?.[r.secretId];
    if (sec?.exposed === true) return false;
    const isOwnSecret =
      sec !== undefined && (sec.subjectEntityId === npcEntityId || sec.accompliceEntityId === npcEntityId);
    if (isOwnSecret && !hasLeverageHook) return false;
    return canShareSecrets;
  });
  if (eligibleRumors.length === 0) {
    return {
      state: {
        ...state,
        activeDialogue: {
          treeId,
          npcEntityId,
          currentNodeId: currentNode.onUnknownNodeId ?? currentNodeId,
          textOverride: 'They glance around nervously and keep their tongue still.'
        }
      },
      success: false
    };
  }

  const index = rng.getUniformInt(0, eligibleRumors.length - 1);
  const rumor = eligibleRumors[index]!;

  const playerMemory = getComponent(state, intent.entityId, ComponentType.Memory) as MemoryComponent | undefined;
  let nextState = state;

  if (playerMemory) {
    const nextKnowledge = {
      ...playerMemory.knowledge,
      [rumor.id]: {
        id: rumor.id,
        type: 'rumor' as const,
        description: rumor.text,
        tags: [...(rumor.deedTags ?? [])]
      }
    };
    nextState = addComponent(nextState, intent.entityId, {
      ...playerMemory,
      knowledge: nextKnowledge
    });
  }

  if (rumor.secretId !== undefined) {
    nextState = addSecretKnower(nextState, rumor.secretId, intent.entityId).state;
  }

  nextState = addMessage(nextState, `You heard a rumor.`, MessageLogCategory.System);

  return {
    state: {
      ...nextState,
      activeDialogue: {
        treeId,
        npcEntityId,
        currentNodeId: currentNode.onKnownNodeId ?? currentNodeId,
        textOverride: `They lean in closely. "${rumor.text}"`
      }
    },
    success: false
  };
}
