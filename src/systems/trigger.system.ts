import type { EntityId, GameState } from '../types/game-state.types.ts';
import type { GameEvent } from '../types/events.types.ts';
import { GameEventType } from '../types/events.types.ts';
import type { ConditionPredicate, ConsequenceAction } from '../types/trigger.types.ts';
import type { TrapTriggeredEvent, DebugTriggerTraceEvent } from '../types/events.types.ts';
import { ComponentType, type MemoryComponent, type TagsComponent } from '../types/components.types.ts';
import { getComponent, getPlayerEntityId } from '../core/ecs/ecs_core.ts';
import { evaluatePacing, applyPacingCosts } from './pacing.system.ts';
import { MAX_TRIGGER_LOOPS } from '../constants/trigger.constants.ts';
import { sortTriggersByDependencyOrder } from '../utils/trigger_ordering.ts';

// Import sub-domain modules
import { playerConditions } from './trigger/player.ts';
import { socialConditions } from './trigger/social.ts';
import { questConditions } from './trigger/quest.ts';
import { processTraps } from './trigger/systemic.ts';
import { endingConditions } from './trigger/ending_predicates.ts';
import {
  executeConsequenceAction,
  isSupportedConsequenceActionType,
  registerTriggerConsequenceHandler,
  SUPPORTED_CONSEQUENCE_ACTION_TYPES,
  unregisterTriggerConsequenceHandler,
  type CustomConsequenceHandler
} from './trigger/consequence_executor.ts';

// Re-export processTraps & consequence handler helpers to preserve public API contract
export {
  processTraps,
  registerTriggerConsequenceHandler,
  unregisterTriggerConsequenceHandler,
  isSupportedConsequenceActionType,
  SUPPORTED_CONSEQUENCE_ACTION_TYPES
};
export type { CustomConsequenceHandler };

type BuiltinConditionPredicate = Exclude<ConditionPredicate, { type: 'custom_predicate' }>;

type ConditionEvaluatorMap = {
  [K in BuiltinConditionPredicate['type']]: (
    state: Readonly<GameState>,
    event: GameEvent,
    condition: Extract<BuiltinConditionPredicate, { type: K }>
  ) => boolean;
};

/** Optional custom predicate handler registered dynamically by cartridges or extensions (`M219`). */
export type CustomPredicateHandler = (
  state: Readonly<GameState>,
  event: GameEvent,
  condition: ConditionPredicate
) => boolean;

let cachedConditionEvaluators: ConditionEvaluatorMap | null = null;
let cachedSupportedConditionPredicateTypes: Set<string> | null = null;

function getConditionEvaluators(): ConditionEvaluatorMap {
  if (!cachedConditionEvaluators) {
    cachedConditionEvaluators = {
      ...playerConditions,
      ...socialConditions,
      ...questConditions,
      ...endingConditions
    };
  }
  return cachedConditionEvaluators;
}

function getSupportedConditionPredicateTypes(): ReadonlySet<string> {
  if (!cachedSupportedConditionPredicateTypes) {
    cachedSupportedConditionPredicateTypes = new Set([...Object.keys(getConditionEvaluators()), 'custom_predicate']);
  }
  return cachedSupportedConditionPredicateTypes;
}

const customPredicateHandlers = new Map<string, CustomPredicateHandler>();

/** Canonical set of all supported built-in `ConditionPredicate['type']` keys. */
export const SUPPORTED_CONDITION_PREDICATE_TYPES: ReadonlySet<string> = {
  get size(): number {
    return getSupportedConditionPredicateTypes().size;
  },
  has(value: string): boolean {
    return getSupportedConditionPredicateTypes().has(value);
  },
  forEach(callbackfn: (value: string, value2: string, set: ReadonlySet<string>) => void, thisArg?: unknown): void {
    getSupportedConditionPredicateTypes().forEach((v, v2) => {
      callbackfn.call(thisArg, v, v2, SUPPORTED_CONDITION_PREDICATE_TYPES);
    });
  },
  entries(): ReturnType<ReadonlySet<string>['entries']> {
    return getSupportedConditionPredicateTypes().entries();
  },
  keys(): ReturnType<ReadonlySet<string>['keys']> {
    return getSupportedConditionPredicateTypes().keys();
  },
  values(): ReturnType<ReadonlySet<string>['values']> {
    return getSupportedConditionPredicateTypes().values();
  },
  [Symbol.iterator](): ReturnType<ReadonlySet<string>[typeof Symbol.iterator]> {
    return getSupportedConditionPredicateTypes()[Symbol.iterator]();
  }
};

/**
 * Registers or overrides a custom predicate handler keyed by `predicateType` or `predicateId`.
 */
export function registerTriggerPredicateHandler(predicateKey: string, handler: CustomPredicateHandler): void {
  customPredicateHandlers.set(predicateKey, handler);
}

/**
 * Removes a previously registered custom predicate handler.
 */
export function unregisterTriggerPredicateHandler(predicateKey: string): void {
  customPredicateHandlers.delete(predicateKey);
}

/**
 * Checks whether a condition `type` (or custom handler key) is supported by the evaluator.
 */
export function isSupportedConditionPredicateType(predicateKey: string): boolean {
  return getSupportedConditionPredicateTypes().has(predicateKey) || customPredicateHandlers.has(predicateKey);
}

function interpolatePredicateTemplate(template: string, params: Readonly<Record<string, unknown>> | undefined): string {
  if (!params) return template;
  return template.replace(/\{\{([^}]+)\}\}/g, (_match, rawKey: string) => {
    const key = rawKey.trim();
    const val = params[key];
    return val !== undefined ? String(val) : `{{${key}}}`;
  });
}

function resolvePredicateSubjectId(state: Readonly<GameState>, event: GameEvent): EntityId | undefined {
  const eventRecord = event as unknown as Record<string, unknown>;
  if (typeof eventRecord['entityId'] === 'number') {
    return eventRecord['entityId'] as EntityId;
  }
  if (typeof eventRecord['actorId'] === 'number') {
    return eventRecord['actorId'] as EntityId;
  }
  return getPlayerEntityId(state as GameState);
}

function evaluateConditionWithDepth(
  state: Readonly<GameState>,
  event: GameEvent,
  condition: ConditionPredicate,
  depth: number
): boolean {
  if (depth > 8) return false;

  if (condition.type === 'custom_predicate') {
    const customHandler = customPredicateHandlers.get(condition.predicateId);
    if (customHandler) {
      return customHandler(state, event, condition);
    }

    const def = state.campaign?.triggerPredicates?.[condition.predicateId];
    if (!def) {
      return false;
    }

    const subjectId = resolvePredicateSubjectId(state, event);
    const playerId = getPlayerEntityId(state as GameState);
    const subjectMemory =
      (subjectId !== undefined
        ? (getComponent(state, subjectId, ComponentType.Memory) as MemoryComponent | undefined)
        : undefined) ??
      (playerId !== undefined
        ? (getComponent(state, playerId, ComponentType.Memory) as MemoryComponent | undefined)
        : undefined);
    const facts = subjectMemory?.facts ?? [];

    if (def.requiredFacts && def.requiredFacts.length > 0) {
      for (const rawFact of def.requiredFacts) {
        const expected = interpolatePredicateTemplate(rawFact, condition.params);
        if (!facts.includes(expected)) return false;
      }
    }

    if (def.forbiddenFacts && def.forbiddenFacts.length > 0) {
      for (const rawFact of def.forbiddenFacts) {
        const forbidden = interpolatePredicateTemplate(rawFact, condition.params);
        if (facts.includes(forbidden)) return false;
      }
    }

    const subjectTags =
      subjectId !== undefined
        ? ((getComponent(state, subjectId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [])
        : [];

    if (def.subjectRequiredTags && def.subjectRequiredTags.length > 0) {
      for (const rawTag of def.subjectRequiredTags) {
        const reqTag = interpolatePredicateTemplate(rawTag, condition.params);
        if (!subjectTags.includes(reqTag)) return false;
      }
    }

    if (def.subjectForbiddenTags && def.subjectForbiddenTags.length > 0) {
      for (const rawTag of def.subjectForbiddenTags) {
        const badTag = interpolatePredicateTemplate(rawTag, condition.params);
        if (subjectTags.includes(badTag)) return false;
      }
    }

    if (def.conditions && def.conditions.length > 0) {
      for (const childCond of def.conditions) {
        if (!evaluateConditionWithDepth(state, event, childCond, depth + 1)) {
          return false;
        }
      }
    }

    return true;
  }

  const customHandler = customPredicateHandlers.get(condition.type);
  if (customHandler) {
    return customHandler(state, event, condition);
  }

  const evaluator = getConditionEvaluators()[condition.type];
  if (!evaluator) {
    throw new Error(`Unhandled condition type: ${condition.type}`);
  }

  const typedEvaluator = evaluator as (
    state: Readonly<GameState>,
    event: GameEvent,
    cond: BuiltinConditionPredicate
  ) => boolean;

  return typedEvaluator(state, event, condition);
}

/**
 * Evaluates a single condition predicate against the game state and event.
 * @param state The current readonly game state.
 * @param event The game event being evaluated.
 * @param condition The condition predicate from the campaign data.
 * @returns True if the condition is met, false otherwise.
 */
export function evaluateCondition(
  state: Readonly<GameState>,
  event: GameEvent,
  condition: ConditionPredicate
): boolean {
  return evaluateConditionWithDepth(state, event, condition, 0);
}

/**
 * Applies a single consequence to the game state.
 * @param state The current game state.
 * @param event The game event that triggered this consequence.
 * @param consequence The consequence action to apply.
 * @returns The updated game state after applying the consequence.
 */
export function applyConsequence(state: GameState, event: GameEvent, consequence: ConsequenceAction): GameState {
  return executeConsequenceAction(state, event, consequence);
}

/**
 * Result of processing global triggers, including the resulting state and advanced event cursor.
 */
export interface ProcessGlobalTriggersResult {
  readonly state: GameState;
  readonly nextEventIndex: number;
}

/**
 * Processes global events against the declarative trigger system starting from startIndex.
 * @param state The current game state containing events.
 * @param startIndex The event index to start processing from (defaults to 0).
 * @returns The updated game state with triggered consequences applied and advanced event index.
 */
export function processGlobalTriggers(state: GameState, startIndex = 0): ProcessGlobalTriggersResult {
  if (state.events.length === 0 || startIndex >= state.events.length) {
    return { state, nextEventIndex: state.events.length };
  }

  let nextState = state;
  let eventIndex = startIndex;
  let loopCount = 0;

  // Using while loop to process newly pushed events from consequences recursively.
  while (eventIndex < nextState.events.length) {
    loopCount++;
    if (loopCount > MAX_TRIGGER_LOOPS) {
      throw new Error('TriggerRunawayError: Infinite loop detected in global triggers.');
    }
    const event = nextState.events[eventIndex]!;
    eventIndex++;

    // O(1) bucket routing + topological dependency ordering (`dependsOnTriggerIds` & `priority`)
    const rawTriggers = nextState.campaign.triggerBuckets?.[event.type] ?? [];
    const triggers = rawTriggers.length > 1 ? sortTriggersByDependencyOrder(rawTriggers).ordered : rawTriggers;

    for (const trigger of triggers) {
      if (event.type === GameEventType.TrapTriggered) {
        const trapEvent = event as TrapTriggeredEvent;
        // The trigger ID in the JSON must match the triggerId in the trap.
        if (trapEvent.triggerId !== trigger.id) {
          continue; // Skip if this trap trigger doesn't match the physical triggerId
        }
      }

      const subjectId = resolvePredicateSubjectId(nextState, event);
      const playerId = getPlayerEntityId(nextState);
      const injectContext = <T extends ConditionPredicate | ConsequenceAction>(entry: T): T => ({
        ...entry,
        ...(subjectId !== undefined && entry.entityId === undefined ? { entityId: subjectId } : {}),
        ...(playerId !== undefined && entry._playerEntityId === undefined ? { _playerEntityId: playerId } : {})
      });

      const conditionsMet = trigger.conditions.every((c) => evaluateCondition(nextState, event, injectContext(c)));
      if (conditionsMet) {
        const pacingResult = evaluatePacing(nextState, trigger);
        if (pacingResult.allowed) {
          if (trigger.pacing) {
            nextState = applyPacingCosts(nextState, trigger);
          }
          for (const consequence of trigger.consequences) {
            nextState = applyConsequence(nextState, event, injectContext(consequence));
          }
          const traceEvent: DebugTriggerTraceEvent = {
            type: GameEventType.DebugTriggerTrace,
            triggerId: trigger.id,
            triggeringEvent: event,
            executedConsequences: trigger.consequences.map((c) => c.type)
          };
          nextState = {
            ...nextState,
            events: [...nextState.events, traceEvent as unknown as GameEvent]
          };
        } else {
          const fallbacks = trigger.fallbackConsequences || [];
          for (const consequence of fallbacks) {
            nextState = applyConsequence(nextState, event, injectContext(consequence));
          }
          const traceEvent: DebugTriggerTraceEvent = {
            type: GameEventType.DebugTriggerTrace,
            triggerId: trigger.id,
            triggeringEvent: event,
            executedConsequences: fallbacks.map((c) => c.type),
            rejectionReason: pacingResult.reason
          };
          nextState = {
            ...nextState,
            events: [...nextState.events, traceEvent as unknown as GameEvent]
          };
        }
      }
    }
  }

  return { state: nextState, nextEventIndex: eventIndex };
}
