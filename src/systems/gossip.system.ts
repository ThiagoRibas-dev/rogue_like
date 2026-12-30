import { ITEM_LEGACY_RUMOR_RULE_ID } from '../constants/ending.constants.ts';
import { MAX_PENDING_KNOWLEDGE_QUEUE } from '../constants/knowledge.constants.ts';
import { MACRO_WORLD_RUMOR_RULE_ID } from '../constants/macro_world.constants.ts';
import { DEED_GOSSIP_RUMOR_RULE_ID } from '../constants/social.constants.ts';
import { addComponent, getComponent } from '../core/ecs/ecs_core.ts';
import { ComponentType, type MemoryComponent, type KnowledgeItem } from '../types/components.types.ts';
import { type GameState } from '../types/game-state.types.ts';
import type { PendingRumorPropagation } from '../types/knowledge.types.ts';
import {
  extractEventPropagationMetadata,
  formatPropagationTemplate,
  isPropagationItemFullyDelivered,
  isPropagationNpcEligible,
  resolvePropagationDelay,
  tickPendingPropagationDelays
} from './event_propagation.ts';
import { addSecretKnower } from './social/secrets_hooks.system.ts';

/**
 * Processes queued events to generate matching rumors for delayed propagation.
 */
export function processRumorPropagationEvents(state: GameState): GameState {
  const rules = state.campaign.rumorPropagation;
  if (!rules || rules.length === 0) return state;

  const nextPending = [...state.pendingRumors];

  for (const event of state.events) {
    const matchingRules = rules.filter((r) => r.eventType === event.type);
    for (const rule of matchingRules) {
      if (nextPending.length >= MAX_PENDING_KNOWLEDGE_QUEUE) {
        break;
      }

      const { eventId, sourceAreaId } = extractEventPropagationMetadata(event, state);
      const resolvedId = formatPropagationTemplate(rule.rumorTemplate.id, eventId);
      const resolvedText = formatPropagationTemplate(rule.rumorTemplate.text, eventId);

      // Avoid adding duplicate pending items with same resolved ID
      if (nextPending.some((p) => p.rumorItem.id === resolvedId)) {
        continue;
      }

      const delay = resolvePropagationDelay(rule.delay);

      const pendingItem: PendingRumorPropagation = {
        ruleId: rule.id,
        rumorItem: {
          id: resolvedId,
          text: resolvedText,
          persistent: rule.rumorTemplate.persistent,
          sourceEventId: eventId
        },
        sourceAreaId,
        remainingDelay: delay,
        deliveredAreas: []
      };

      nextPending.push(pendingItem);
    }
  }

  return {
    ...state,
    pendingRumors: nextPending
  };
}

/**
 * Moves pending rumors to the rumor pools of eligible NPCs in the target area.
 */
export function deliverPendingRumorsToArea(state: GameState, areaId: string): GameState {
  let nextState = state;
  const expiredItems = nextState.pendingRumors.filter((item) => item.remainingDelay <= 0);
  if (expiredItems.length === 0) return nextState;

  const rules = nextState.campaign.rumorPropagation;
  const nextPending = [...nextState.pendingRumors];

  let modified = false;

  for (let i = 0; i < nextPending.length; i++) {
    const item = nextPending[i]!;
    if (item.remainingDelay > 0) continue;
    if (item.deliveredAreas.includes(areaId)) continue;

    const rule = rules.find((r) => r.id === item.ruleId);
    const isSystemRumor =
      item.ruleId === MACRO_WORLD_RUMOR_RULE_ID ||
      item.ruleId === DEED_GOSSIP_RUMOR_RULE_ID ||
      item.ruleId === ITEM_LEGACY_RUMOR_RULE_ID;
    if (!rule && !isSystemRumor) continue;

    const secretRecord = item.rumorItem.secretId ? nextState.socialSecrets?.[item.rumorItem.secretId] : undefined;
    if (secretRecord?.exposed === true) {
      nextPending[i] = {
        ...item,
        deliveredAreas: [...item.deliveredAreas, areaId]
      };
      modified = true;
      continue;
    }

    if (areaId === nextState.currentAreaId) {
      for (const entityId of nextState.entities) {
        if (
          secretRecord !== undefined &&
          (entityId === secretRecord.subjectEntityId || entityId === secretRecord.accompliceEntityId)
        ) {
          continue;
        }
        const comps = nextState.components.get(entityId);
        if (!comps) continue;

        const eligible = rule
          ? isPropagationNpcEligible(nextState, comps, rule, item.sourceAreaId, areaId)
          : comps[ComponentType.Player] === undefined && comps[ComponentType.Memory] !== undefined;
        if (eligible) {
          const memory = comps[ComponentType.Memory] as MemoryComponent | undefined;
          if (memory) {
            const currentPool = memory.rumorPool || [];
            if (!currentPool.some((r) => r.id === item.rumorItem.id)) {
              const newRumor = {
                ...item.rumorItem,
                turnCreated: nextState.globalTurn
              };
              nextState = addComponent(nextState, entityId, {
                ...memory,
                rumorPool: [...currentPool, newRumor]
              });
              if (item.rumorItem.secretId) {
                nextState = addSecretKnower(nextState, item.rumorItem.secretId, entityId).state;
              }
              modified = true;
            }
          }
        }
      }
    }

    nextPending[i] = {
      ...item,
      deliveredAreas: [...item.deliveredAreas, areaId]
    };
    modified = true;
  }

  if (!modified) return nextState;

  const filteredPending = nextPending.filter(
    (item) => !isPropagationItemFullyDelivered(nextState, item.deliveredAreas)
  );

  return {
    ...nextState,
    pendingRumors: filteredPending
  };
}

/**
 * Ticks the turn timers of pending rumors and executes propagation deliveries.
 */
export function tickPendingRumors(state: GameState): GameState {
  if (state.pendingRumors.length === 0) return state;

  const tickedPending = tickPendingPropagationDelays(state.pendingRumors);

  const nextState = {
    ...state,
    pendingRumors: tickedPending
  };

  return deliverPendingRumorsToArea(nextState, nextState.currentAreaId);
}

/**
 * Sweeps active rumor lists on NPCs to discard stale or resolved rumor events.
 */
export function cullStaleAndConfirmedRumors(state: GameState): GameState {
  // Find the player's knowledge
  let playerKnowledge: Record<string, KnowledgeItem> = {};
  for (const entityId of state.entities) {
    if (getComponent(state, entityId, ComponentType.Player)) {
      const memory = getComponent(state, entityId, ComponentType.Memory) as MemoryComponent | undefined;
      if (memory) {
        playerKnowledge = memory.knowledge;
      }
      break;
    }
  }

  let nextState = state;

  for (const entityId of nextState.entities) {
    const memory = getComponent(nextState, entityId, ComponentType.Memory) as MemoryComponent | undefined;
    if (memory && memory.rumorPool && memory.rumorPool.length > 0) {
      let changed = false;
      const newPool = memory.rumorPool.filter((rumor) => {
        // 1. Check if confirmed true by player
        // Wait, if the rumor id matches a knowledge id, or if the rumor's sourceEventId matches a knowledge id
        const knownItem =
          playerKnowledge[rumor.id] || (rumor.sourceEventId ? playerKnowledge[rumor.sourceEventId] : undefined);
        const isConfirmed = knownItem && knownItem.type !== 'rumor';

        if (isConfirmed) {
          changed = true;
          return false;
        }

        if (rumor.secretId !== undefined && nextState.socialSecrets?.[rumor.secretId]?.exposed === true) {
          changed = true;
          return false;
        }

        // 2. Check if stale (skipping for now since no turn counter)
        // if (!rumor.persistent && (globalTurn - rumor.turnCreated) > RUMOR_STALE_THRESHOLD) {
        //   changed = true;
        //   return false;
        // }

        return true;
      });

      if (changed) {
        nextState = addComponent(nextState, entityId, {
          ...memory,
          rumorPool: newPool
        });
      }
    }
  }

  return nextState;
}
