import { type EntityId, type GameState } from '../types/game-state.types.ts';
import {
  ComponentType,
  type Component,
  type FactionComponent,
  type MemoryComponent,
  type SocialGraphComponent,
  type TagsComponent
} from '../types/components.types.ts';
import { getComponent, addComponent } from '../core/ecs/ecs_core.ts';
import type { KnowledgeRecipientFilter, PendingKnowledgePropagation } from '../types/knowledge.types.ts';
import { MAX_PENDING_KNOWLEDGE_QUEUE } from '../constants/knowledge.constants.ts';
import {
  extractEventPropagationMetadata,
  formatPropagationTemplate,
  isPropagationItemFullyDelivered,
  isPropagationNpcEligible,
  resolvePropagationDelay,
  tickPendingPropagationDelays
} from './event_propagation.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';

/**
 * Evaluates optional per-item `KnowledgeRecipientFilter` (faction, opinion, social bond, tag filters)
 * against a candidate recipient entity's components.
 */
export function matchesKnowledgeRecipientFilter(
  components: Readonly<Record<string, Component>>,
  filter: KnowledgeRecipientFilter | undefined
): boolean {
  if (!filter) return true;

  if (filter.factionIds && filter.factionIds.length > 0) {
    const faction = components[ComponentType.Faction] as FactionComponent | undefined;
    if (!faction || !filter.factionIds.includes(faction.factionId)) return false;
  }

  if (filter.requiredTags && filter.requiredTags.length > 0) {
    const tagsComp = components[ComponentType.Tags] as TagsComponent | undefined;
    if (!tagsComp || !filter.requiredTags.every((t: string) => tagsComp.tags.includes(t))) return false;
  }

  if (filter.excludedTags && filter.excludedTags.length > 0) {
    const tagsComp = components[ComponentType.Tags] as TagsComponent | undefined;
    if (tagsComp && filter.excludedTags.some((t: string) => tagsComp.tags.includes(t))) return false;
  }

  if (filter.minOpinion !== undefined || (filter.bondKindsAny && filter.bondKindsAny.length > 0)) {
    const graph = components[ComponentType.SocialGraph] as SocialGraphComponent | undefined;
    if (!graph) return false;
    const edges = Object.values(graph.edges);
    if (filter.minOpinion !== undefined) {
      const minOpinion = filter.minOpinion;
      const meetsOpinion = edges.some((e) => {
        const axisSum = Object.values(e.axes).reduce((acc, v) => acc + v, 0);
        const modSum = e.opinionModifiers.reduce((acc, m) => acc + m.value * m.stackCount, 0);
        return axisSum + modSum >= minOpinion;
      });
      if (!meetsOpinion) return false;
    }
    if (filter.bondKindsAny && filter.bondKindsAny.length > 0) {
      const bondKinds = filter.bondKindsAny;
      const meetsBond = edges.some((e) => e.bonds.some((b) => bondKinds.includes(b.bondKind)));
      if (!meetsBond) return false;
    }
  }

  return true;
}

/**
 * Scans events in GameState and registers pending knowledge propagation entries.
 * @param state The current GameState.
 * @returns Updated GameState with newly registered pending items.
 */
export function processKnowledgePropagationEvents(state: GameState): GameState {
  const rules = state.campaign.knowledgePropagation;
  if (!rules || rules.length === 0) return state;

  const nextPending = [...state.pendingKnowledge];

  for (const event of state.events) {
    const matchingRules = rules.filter((r) => r.eventType === event.type);
    for (const rule of matchingRules) {
      if (nextPending.length >= MAX_PENDING_KNOWLEDGE_QUEUE) {
        console.warn(`[KnowledgeSystem] Pending knowledge queue full, skipping propagation for rule ${rule.id}`);
        break;
      }

      const { eventId, sourceAreaId } = extractEventPropagationMetadata(event, state);
      const resolvedId = formatPropagationTemplate(rule.knowledgeTemplate.id, eventId);
      const resolvedDescription = formatPropagationTemplate(rule.knowledgeTemplate.description, eventId);

      // Avoid adding duplicate pending items with same resolved ID
      if (nextPending.some((p) => p.knowledgeItem.id === resolvedId)) {
        continue;
      }

      const delay = resolvePropagationDelay(rule.delay);

      const pendingItem: PendingKnowledgePropagation = {
        ruleId: rule.id,
        knowledgeItem: {
          id: resolvedId,
          type: rule.knowledgeTemplate.type,
          description: resolvedDescription,
          tags: rule.knowledgeTemplate.tags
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
    pendingKnowledge: nextPending
  };
}

/**
 * Distributes expired pending knowledge items to eligible NPCs in a specific area.
 * Called when ticking or loading an area.
 * @param state The current GameState.
 * @param areaId The area to deliver to.
 * @returns Updated GameState.
 */
export function deliverPendingKnowledgeToArea(state: GameState, areaId: string): GameState {
  let nextState = state;
  const expiredItems = nextState.pendingKnowledge.filter((item) => item.remainingDelay <= 0);
  if (expiredItems.length === 0) return nextState;

  const rules = nextState.campaign.knowledgePropagation;
  const nextPending = [...nextState.pendingKnowledge];

  let modified = false;

  for (let i = 0; i < nextPending.length; i++) {
    const item = nextPending[i]!;
    if (item.remainingDelay > 0) continue;
    if (item.deliveredAreas.includes(areaId)) continue;

    const rule = rules.find((r) => r.id === item.ruleId);

    // We only deliver to the active areaId if it matches areaId.
    if (areaId === nextState.currentAreaId) {
      for (const entityId of nextState.entities) {
        const comps = nextState.components.get(entityId);
        if (!comps) continue;
        if (!comps[ComponentType.Memory]) continue;
        if (rule && !isPropagationNpcEligible(nextState, comps, rule, item.sourceAreaId, areaId)) continue;
        if (!rule && !item.recipientFilter) continue;
        if (!matchesKnowledgeRecipientFilter(comps, item.recipientFilter)) continue;

        const memory = comps[ComponentType.Memory] as MemoryComponent | undefined;
        if (memory && !memory.knowledge[item.knowledgeItem.id]) {
          const nextKnowledge = {
            ...memory.knowledge,
            [item.knowledgeItem.id]: item.knowledgeItem
          };
          nextState = addComponent(nextState, entityId, {
            ...memory,
            knowledge: nextKnowledge
          });
          modified = true;
        }
      }
    }

    // Update item deliveredAreas
    nextPending[i] = {
      ...item,
      deliveredAreas: [...item.deliveredAreas, areaId]
    };
    modified = true;
  }

  if (!modified) return nextState;

  // Filter out items that are fully delivered
  const filteredPending = nextPending.filter(
    (item) => !isPropagationItemFullyDelivered(nextState, item.deliveredAreas)
  );

  return {
    ...nextState,
    pendingKnowledge: filteredPending
  };
}

/**
 * Ticks down delays on pending knowledge items and triggers distribution.
 * @param state The current GameState.
 * @returns Updated GameState.
 */
export function tickPendingKnowledge(state: GameState): GameState {
  if (state.pendingKnowledge.length === 0) return state;

  const tickedPending = tickPendingPropagationDelays(state.pendingKnowledge);

  const nextState = {
    ...state,
    pendingKnowledge: tickedPending
  };

  return deliverPendingKnowledgeToArea(nextState, nextState.currentAreaId);
}

/**
 * Transfers a knowledge item from one entity's memory to another.
 * @param state The current GameState.
 * @param fromEntityId The source NPC entity ID.
 * @param toEntityId The target recipient entity ID.
 * @param knowledgeId The ID of the knowledge item to transfer.
 * @returns Updated GameState.
 */
export function transferKnowledge(
  state: GameState,
  fromEntityId: EntityId,
  toEntityId: EntityId,
  knowledgeId: string
): GameState {
  const fromMemory = getComponent(state, fromEntityId, ComponentType.Memory) as MemoryComponent | undefined;
  const toMemory = getComponent(state, toEntityId, ComponentType.Memory) as MemoryComponent | undefined;
  if (!fromMemory || !toMemory) return state;

  const item = fromMemory.knowledge[knowledgeId];
  if (!item) return state;

  const nextKnowledge = {
    ...toMemory.knowledge,
    [knowledgeId]: item
  };

  let nextState = addComponent(state, toEntityId, {
    ...toMemory,
    knowledge: nextKnowledge
  });

  nextState = addMessage(nextState, `You learned: ${item.description}`, MessageLogCategory.System);

  return nextState;
}
