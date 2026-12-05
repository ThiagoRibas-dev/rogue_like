import { ComponentType, type MemoryComponent, type ChronicleComponent } from '../types/components.types.ts';
import type { GameState, EntityId } from '../types/game-state.types.ts';
import {
  GameEventType,
  type CoreValueViolatedEvent,
  type EntityDamagedEvent,
  type EntityDiedEvent,
  type ApplyResolvedEvent
} from '../types/events.types.ts';
import { addComponent, getComponent } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { promoteEntity } from './chronicle.system.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { addTimedThought, resolveConfiguredThought } from './psychology/thoughts.system.ts';
import { evaluateValueViolationsFromDeedTags } from '../utils/psychology_facets.ts';
import {
  STRESS_CORE_MEMORY_THRESHOLD,
  FACET_EXTREME_HIGH_THRESHOLD,
  FACET_EXTREME_LOW_THRESHOLD,
  CORE_MEMORY_MUTATION_AMOUNT,
  PERSONALITY_DAMAGE_MIN_THRESHOLD,
  PERSONALITY_DEFEAT_FOE_STRESS_DELTA,
  PERSONALITY_KICK_STRESS_DELTA,
  DeedTag,
  ThoughtSlot,
  PsychologyVerb
} from '../constants/personality.constants.ts';

/**
 * Processes personality shifts, stress accumulation, and core memory promotion.
 * Run at the end of the global pipeline in game-loop.ts.
 */
export function processPersonalitySystem(state: GameState): GameState {
  let nextState = state;

  // 1. Process events into timed, mood-bearing thoughts via thoughts.system.ts SPOC
  for (const event of nextState.events) {
    if (event.type === GameEventType.EntityDamaged) {
      const e = event as EntityDamagedEvent;
      if (e.sourceEntityId !== undefined && e.amount >= PERSONALITY_DAMAGE_MIN_THRESHOLD) {
        const sourceName = resolveEntityDisplayName(nextState, e.sourceEntityId, `Entity #${e.sourceEntityId}`);
        nextState = recordPersonalityDeedEvent(
          nextState,
          e.entityId,
          ThoughtSlot.Harmed,
          `Harmed by ${sourceName}`,
          [DeedTag.Harm, DeedTag.Violence],
          e.amount,
          e.sourceEntityId
        );
      }
    } else if (event.type === GameEventType.EntityDied) {
      const e = event as EntityDiedEvent;
      if (e.killerId !== undefined) {
        const victimName = resolveEntityDisplayName(nextState, e.victimId, `Entity #${e.victimId}`);
        nextState = recordPersonalityDeedEvent(
          nextState,
          e.killerId,
          ThoughtSlot.DefeatedFoe,
          `Defeated ${victimName}`,
          [DeedTag.Kill, DeedTag.Conflict],
          PERSONALITY_DEFEAT_FOE_STRESS_DELTA,
          e.victimId
        );
      }
    } else if (event.type === GameEventType.ApplyResolved) {
      const e = event as ApplyResolvedEvent;
      if (e.verb === PsychologyVerb.Kick && e.target && typeof e.target === 'object') {
        const targetObj = e.target as { type: string; entityId?: number };
        if (targetObj.type === 'entity' && typeof targetObj.entityId === 'number') {
          const kickerName = resolveEntityDisplayName(nextState, e.entityId, `Entity #${e.entityId}`);
          nextState = recordPersonalityDeedEvent(
            nextState,
            targetObj.entityId as EntityId,
            ThoughtSlot.Kicked,
            `Kicked by ${kickerName}`,
            [DeedTag.Assault, DeedTag.Humiliation],
            PERSONALITY_KICK_STRESS_DELTA,
            e.entityId
          );
        }
      }
    }
  }

  for (const entityId of nextState.entities) {
    const memory = getComponent(nextState, entityId, ComponentType.Memory);
    if (!memory) continue;

    // 2. Check for Auto-Promotions (Entities with extreme facets, but no identity)
    const identity = getComponent(nextState, entityId, ComponentType.Identity);
    if (!identity && memory.facets) {
      let hasExtreme = false;
      for (const val of Object.values(memory.facets)) {
        if (val >= FACET_EXTREME_HIGH_THRESHOLD || val <= FACET_EXTREME_LOW_THRESHOLD) {
          hasExtreme = true;
          break;
        }
      }

      if (hasExtreme) {
        nextState = promoteEntity(nextState, entityId);
        const newIdentity = getComponent(nextState, entityId, ComponentType.Identity);
        if (newIdentity) {
          nextState = addMessage(
            nextState,
            `${newIdentity.name} makes themselves known through extreme personality traits.`,
            MessageLogCategory.System
          );
        }
      }
    }

    // 3. Temporary Social State Decay
    const currentMemory = getComponent(nextState, entityId, ComponentType.Memory) as MemoryComponent | undefined;
    if (currentMemory) {
      let annoyedDuration = currentMemory.annoyedDuration ?? 0;
      let gratefulDuration = currentMemory.gratefulDuration ?? 0;
      let changed = false;

      if (annoyedDuration > 0) {
        annoyedDuration--;
        changed = true;
      }
      if (gratefulDuration > 0) {
        gratefulDuration--;
        changed = true;
      }

      let updatedMemory = currentMemory;
      if (changed) {
        updatedMemory = {
          ...currentMemory,
          annoyedDuration,
          gratefulDuration
        };
        nextState = addComponent(nextState, entityId, updatedMemory);
      }

      // 4. Core Memory Promotion
      if (updatedMemory.stress !== undefined && updatedMemory.stress >= STRESS_CORE_MEMORY_THRESHOLD) {
        nextState = promoteToCoreMemory(nextState, entityId);
      }
    }
  }

  return nextState;
}

function recordPersonalityDeedEvent(
  state: GameState,
  entityId: EntityId,
  slotKey: ThoughtSlot | string,
  fallbackSummary: string,
  deedTags: ReadonlyArray<DeedTag | string>,
  stressDelta: number,
  relatedEntityId?: EntityId
): GameState {
  const memory = getComponent(state, entityId, ComponentType.Memory) as MemoryComponent | undefined;
  if (!memory) return state;

  // Apply stress mutation BEFORE addTimedThought so recalculateActorMood reflects the updated stress immediately
  let nextState = state;
  const nextStress = Math.max(0, (memory.stress ?? 0) + stressDelta);
  if (nextStress !== memory.stress) {
    nextState = addComponent(nextState, entityId, {
      ...memory,
      stress: nextStress
    });
  }

  const thoughtInput = resolveConfiguredThought(nextState.campaign, slotKey, fallbackSummary, {
    stressDelta,
    relatedEntityId
  });
  nextState = addTimedThought(nextState, entityId, thoughtInput);

  const updatedMemory = getComponent(nextState, entityId, ComponentType.Memory) as MemoryComponent | undefined;
  if (updatedMemory) {
    const violatedValues = evaluateValueViolationsFromDeedTags(
      updatedMemory.values,
      nextState.campaign.rules.psychology,
      deedTags,
      stressDelta
    );
    if (violatedValues.length > 0) {
      nextState = {
        ...nextState,
        events: [
          ...nextState.events,
          {
            type: GameEventType.CoreValueViolated,
            entityId,
            eventSummary: thoughtInput.eventSummary
          } as CoreValueViolatedEvent
        ]
      };
    }
  }

  return nextState;
}

function promoteToCoreMemory(state: GameState, entityId: EntityId): GameState {
  let nextState = state;
  const memory = getComponent(nextState, entityId, ComponentType.Memory);
  if (!memory || !memory.thoughts || memory.thoughts.length === 0) return nextState;

  // Find the thought with highest stress impact
  const coreThought = [...memory.thoughts].sort((a, b) => Math.abs(b.stressDelta) - Math.abs(a.stressDelta))[0];
  if (!coreThought) return nextState;

  // If entity not promoted, promote them now since they formed a core memory
  const identity = getComponent(nextState, entityId, ComponentType.Identity);
  if (!identity) {
    nextState = promoteEntity(nextState, entityId);
  }

  const chronicle = getComponent(nextState, entityId, ComponentType.Chronicle);
  if (chronicle) {
    const nextChronicle: ChronicleComponent = {
      ...chronicle,
      coreMemories: [...chronicle.coreMemories, coreThought.eventSummary]
    };
    nextState = addComponent(nextState, entityId, nextChronicle);

    const identityStr = resolveEntityDisplayName(nextState, entityId, 'An entity');
    nextState = addMessage(nextState, `${identityStr} internalizes a core memory.`, MessageLogCategory.System);
  }

  // Mutate a facet permanently based on the core memory
  const nextFacets = memory.facets ? { ...memory.facets } : undefined;
  if (nextFacets) {
    const facetKeys = Object.keys(nextFacets);
    if (facetKeys.length > 0) {
      // Pick the first facet for now to mutate. We can expand this logic later.
      const facetToMutate = facetKeys[0]!;
      const mutationAmount = coreThought.stressDelta > 0 ? CORE_MEMORY_MUTATION_AMOUNT : -CORE_MEMORY_MUTATION_AMOUNT;
      nextFacets[facetToMutate] = Math.max(
        FACET_EXTREME_LOW_THRESHOLD,
        Math.min(FACET_EXTREME_HIGH_THRESHOLD, nextFacets[facetToMutate]! + mutationAmount)
      );
    }
  }

  // Reset stress and clear the promoted thought
  const remainingThoughts = memory.thoughts.filter((t) => t !== coreThought);
  const nextMemory: MemoryComponent = {
    ...memory,
    stress: 0, // Relieve stress after core memory
    thoughts: remainingThoughts,
    facets: nextFacets
  };

  return addComponent(nextState, entityId, nextMemory);
}
