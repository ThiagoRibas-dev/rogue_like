import { AMBITION_FAILED_THOUGHT_SLOT, AMBITION_FULFILLED_THOUGHT_SLOT } from '../../constants/ending.constants.ts';
import { addComponent, getComponent, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { ComponentType, type AmbitionComponent, type MemoryComponent } from '../../types/components.types.ts';
import { GameEventType, type GameEvent } from '../../types/events.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { ConditionPredicate } from '../../types/trigger.types.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { addTimedThought, resolveConfiguredThought } from '../psychology/thoughts.system.ts';
import { getActorHousehold } from '../social/household.system.ts';
import { evaluateCondition } from '../trigger.system.ts';
import { getActorAmbitions, unlockActorAmbition } from './ambition_state.ts';

const DEFAULT_AMBITION_FULFILLED_MOOD_DELTA = 18;
const DEFAULT_AMBITION_FAILED_MOOD_DELTA = -12;

function bindPredicateToActor(
  condition: ConditionPredicate,
  entityId: EntityId,
  isPlayer: boolean
): ConditionPredicate {
  return {
    ...condition,
    entityId,
    ...(isPlayer ? { _playerEntityId: entityId } : { _npcEntityId: entityId })
  };
}

function appendFactsToActorMemory(state: GameState, entityId: EntityId, facts: ReadonlyArray<string>): GameState {
  if (facts.length === 0) return state;
  const existing = getComponent(state, entityId, ComponentType.Memory) as MemoryComponent | undefined;
  const baseFacts = existing?.facts ?? [];
  const nextFacts = [...baseFacts];
  let changed = false;
  for (const fact of facts) {
    if (!nextFacts.includes(fact)) {
      nextFacts.push(fact);
      changed = true;
    }
  }
  if (!changed && existing !== undefined) return state;
  const nextMemory: MemoryComponent = existing
    ? { ...existing, facts: nextFacts }
    : {
        type: ComponentType.Memory,
        factionStandings: {},
        facts: nextFacts,
        grudges: [],
        knowledge: {}
      };
  return addComponent(state, entityId, nextMemory);
}

/**
 * Evaluates experiential ambition discovery (`unlockConditions`), active failure conditions
 * (`failureConditions`), and completion conditions (`completionConditions`) for a single actor
 * (`M213`, Universal Actor Symmetry).
 *
 * @param state Current immutable GameState.
 * @param entityId Target actor EntityId.
 * @returns Updated GameState with any newly discovered, completed, or failed ambitions.
 */
export function evaluateActorAmbitions(state: GameState, entityId: EntityId): GameState {
  const definitions = state.campaign.ambitions;
  const defEntries = Object.values(definitions);
  if (defEntries.length === 0) return state;

  let nextState = state;
  const isPlayer = isPlayerEntity(nextState, entityId);
  const probeEvent: GameEvent = { type: GameEventType.InvestigationStalled, turnsStalled: 0 };

  // 1. Experiential discovery: check non-creation ambitions with unlockConditions
  const currentComp = getActorAmbitions(nextState, entityId);
  for (const def of defEntries) {
    if (def.availableAtCreation) continue;
    if (!def.unlockConditions || def.unlockConditions.length === 0) continue;
    const alreadyKnown =
      currentComp?.discoveredAmbitionIds.includes(def.id) ||
      currentComp?.activeAmbitionIds.includes(def.id) ||
      currentComp?.completedAmbitionIds.includes(def.id);
    if (alreadyKnown) continue;

    const allUnlockMet = def.unlockConditions.every((cond) =>
      evaluateCondition(nextState, probeEvent, bindPredicateToActor(cond, entityId, isPlayer))
    );
    if (allUnlockMet) {
      nextState = unlockActorAmbition(nextState, entityId, def.id, { autoActivate: false }).state;
    }
  }

  // 2. Evaluate active ambitions for failure or completion
  const comp = getActorAmbitions(nextState, entityId);
  if (!comp || comp.activeAmbitionIds.length === 0) return nextState;

  let nextActive = [...comp.activeAmbitionIds];
  let nextCompleted = [...comp.completedAmbitionIds];
  let nextFailed = [...comp.failedAmbitionIds];
  let nextPrimary = comp.primaryAmbitionId;
  let mutated = false;

  for (const ambitionId of comp.activeAmbitionIds) {
    const def = definitions[ambitionId];
    if (!def) continue;

    // Failure check takes precedence if failureConditions are authored
    if (def.failureConditions && def.failureConditions.length > 0) {
      const failed = def.failureConditions.every((cond) =>
        evaluateCondition(nextState, probeEvent, bindPredicateToActor(cond, entityId, isPlayer))
      );
      if (failed) {
        nextActive = nextActive.filter((id) => id !== ambitionId);
        if (!nextFailed.includes(ambitionId)) {
          nextFailed = [...nextFailed, ambitionId];
        }
        if (nextPrimary === ambitionId) {
          nextPrimary = nextActive[0];
        }
        mutated = true;

        const thought = resolveConfiguredThought(
          nextState.campaign,
          AMBITION_FAILED_THOUGHT_SLOT,
          `Failed ambition: ${def.name}`,
          { moodDelta: DEFAULT_AMBITION_FAILED_MOOD_DELTA }
        );
        nextState = addTimedThought(nextState, entityId, thought);
        if (isPlayer) {
          nextState = addMessage(nextState, `Ambition failed: ${def.name}.`, MessageLogCategory.System);
        }
        continue;
      }
    }

    // Completion check
    if (def.completionConditions.length > 0) {
      const completed = def.completionConditions.every((cond) =>
        evaluateCondition(nextState, probeEvent, bindPredicateToActor(cond, entityId, isPlayer))
      );
      if (completed) {
        if (!def.repeatable) {
          nextActive = nextActive.filter((id) => id !== ambitionId);
          if (nextPrimary === ambitionId) {
            nextPrimary = nextActive[0];
          }
        }
        if (!nextCompleted.includes(ambitionId)) {
          nextCompleted = [...nextCompleted, ambitionId];
        }
        mutated = true;

        if (def.onCompleteFacts && def.onCompleteFacts.length > 0) {
          nextState = appendFactsToActorMemory(nextState, entityId, def.onCompleteFacts);
        }
        const slotKey = def.onCompleteThoughtSlot ?? AMBITION_FULFILLED_THOUGHT_SLOT;
        const moodDelta = def.rewardMoodDelta ?? DEFAULT_AMBITION_FULFILLED_MOOD_DELTA;
        const thought = resolveConfiguredThought(nextState.campaign, slotKey, `Fulfilled ambition: ${def.name}`, {
          moodDelta
        });
        nextState = addTimedThought(nextState, entityId, thought);
        if (isPlayer) {
          nextState = addMessage(nextState, `Ambition fulfilled: ${def.name}!`, MessageLogCategory.System);
        }
      }
    }
  }

  if (!mutated) return nextState;

  const updatedComp: AmbitionComponent = {
    type: ComponentType.Ambition,
    ...(nextPrimary !== undefined ? { primaryAmbitionId: nextPrimary } : {}),
    discoveredAmbitionIds: comp.discoveredAmbitionIds,
    activeAmbitionIds: nextActive,
    completedAmbitionIds: nextCompleted,
    failedAmbitionIds: nextFailed
  };
  return addComponent(nextState, entityId, updatedComp);
}

/**
 * Evaluates personal ambitions across all active actors in the current area
 * (Player + NPCs carrying `AmbitionComponent` or eligible for experiential discovery).
 *
 * @param state Current immutable GameState.
 * @returns Updated GameState.
 */
export function evaluateAllActorsAmbitions(state: GameState): GameState {
  if (Object.keys(state.campaign.ambitions).length === 0) return state;
  let nextState = state;
  for (const entityId of state.entities) {
    if (getComponent(nextState, entityId, ComponentType.Death) !== undefined) continue;
    const hasAmbition = getComponent(nextState, entityId, ComponentType.Ambition) !== undefined;
    const hasSocialGraph = getComponent(nextState, entityId, ComponentType.SocialGraph) !== undefined;
    const inHousehold = getActorHousehold(nextState, entityId) !== undefined;
    const isPlayer = isPlayerEntity(nextState, entityId);
    if (!hasAmbition && !hasSocialGraph && !inHousehold && !isPlayer) continue;
    nextState = evaluateActorAmbitions(nextState, entityId);
  }
  return nextState;
}
