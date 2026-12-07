/**
 * @file Acyclic Canonical ConsequenceAction Executor SPOC.
 * Shared by `trigger.system.ts`, `religion.system.ts`, dialogue options, and reactions
 * so every system executes the same full `ConsequenceAction` vocabulary without circular imports.
 */

import { addComponent, getComponent, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { ComponentType, type MemoryComponent } from '../../types/components.types.ts';
import type { GameEvent } from '../../types/events.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { ConsequenceAction } from '../../types/trigger.types.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { endingConsequences } from './ending_predicates.ts';
import { playerConsequences } from './player.ts';
import { questConsequences } from './quest.ts';
import { socialConsequences } from './social_consequences.ts';
import { systemicConsequences } from './systemic.ts';

/** Maximum nested depth allowed when executing declarative `custom_consequence` definitions. */
const MAX_CUSTOM_CONSEQUENCE_DEPTH = 8;

type BuiltinConsequenceAction = Exclude<ConsequenceAction, { type: 'custom_consequence' }>;

type ConsequenceApplierMap = {
  [K in BuiltinConsequenceAction['type']]: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<BuiltinConsequenceAction, { type: K }>,
    apply: (state: GameState, event: GameEvent, consequence: ConsequenceAction) => GameState
  ) => GameState;
};

/** Optional custom consequence handler registered dynamically by cartridges or extensions. */
export type CustomConsequenceHandler = (
  state: GameState,
  event: GameEvent,
  consequence: ConsequenceAction,
  apply: (state: GameState, event: GameEvent, consequence: ConsequenceAction) => GameState
) => GameState;

let cachedConsequenceAppliers: ConsequenceApplierMap | null = null;
let cachedSupportedConsequenceActionTypes: Set<string> | null = null;

function getConsequenceAppliers(): ConsequenceApplierMap {
  if (!cachedConsequenceAppliers) {
    cachedConsequenceAppliers = {
      ...playerConsequences,
      ...socialConsequences,
      ...questConsequences,
      ...systemicConsequences,
      ...endingConsequences
    };
  }
  return cachedConsequenceAppliers;
}

function getSupportedConsequenceActionTypes(): ReadonlySet<string> {
  if (!cachedSupportedConsequenceActionTypes) {
    cachedSupportedConsequenceActionTypes = new Set([...Object.keys(getConsequenceAppliers()), 'custom_consequence']);
  }
  return cachedSupportedConsequenceActionTypes;
}

const customConsequenceHandlers = new Map<string, CustomConsequenceHandler>();

/** Canonical set of all supported built-in `ConsequenceAction['type']` keys. */
export const SUPPORTED_CONSEQUENCE_ACTION_TYPES: ReadonlySet<string> = {
  get size(): number {
    return getSupportedConsequenceActionTypes().size;
  },
  has(value: string): boolean {
    return getSupportedConsequenceActionTypes().has(value);
  },
  forEach(callbackfn: (value: string, value2: string, set: ReadonlySet<string>) => void, thisArg?: unknown): void {
    getSupportedConsequenceActionTypes().forEach((v, v2) => {
      callbackfn.call(thisArg, v, v2, SUPPORTED_CONSEQUENCE_ACTION_TYPES);
    });
  },
  entries(): ReturnType<ReadonlySet<string>['entries']> {
    return getSupportedConsequenceActionTypes().entries();
  },
  keys(): ReturnType<ReadonlySet<string>['keys']> {
    return getSupportedConsequenceActionTypes().keys();
  },
  values(): ReturnType<ReadonlySet<string>['values']> {
    return getSupportedConsequenceActionTypes().values();
  },
  [Symbol.iterator](): ReturnType<ReadonlySet<string>[typeof Symbol.iterator]> {
    return getSupportedConsequenceActionTypes()[Symbol.iterator]();
  }
};

/**
 * Registers or overrides a custom consequence handler keyed by `actionType` or `consequenceId`.
 */
export function registerTriggerConsequenceHandler(actionType: string, handler: CustomConsequenceHandler): void {
  customConsequenceHandlers.set(actionType, handler);
}

/**
 * Removes a previously registered custom consequence handler.
 */
export function unregisterTriggerConsequenceHandler(actionType: string): void {
  customConsequenceHandlers.delete(actionType);
}

/**
 * Checks whether a consequence `type` (or custom handler key) is supported by the executor.
 */
export function isSupportedConsequenceActionType(actionType: string): boolean {
  return getSupportedConsequenceActionTypes().has(actionType) || customConsequenceHandlers.has(actionType);
}

function interpolateConsequenceTemplate(
  template: string,
  params: Readonly<Record<string, unknown>> | undefined
): string {
  if (!params) return template;
  return template.replace(/\{\{([^}]+)\}\}/g, (_match, rawKey: string) => {
    const key = rawKey.trim();
    const val = params[key];
    return val !== undefined ? String(val) : `{{${key}}}`;
  });
}

function executeConsequenceWithDepth(
  state: GameState,
  event: GameEvent,
  consequence: ConsequenceAction,
  depth: number
): GameState {
  if (depth > MAX_CUSTOM_CONSEQUENCE_DEPTH) {
    return state;
  }

  if (consequence.type === 'custom_consequence') {
    const customHandler = customConsequenceHandlers.get(consequence.consequenceId);
    if (customHandler) {
      return customHandler(state, event, consequence, (s, ev, c) => executeConsequenceWithDepth(s, ev, c, depth + 1));
    }

    const def = state.campaign?.triggerConsequences?.[consequence.consequenceId];
    if (!def) {
      return state;
    }

    let nextState = state;
    const params = consequence.params;
    if (def.setFacts && def.setFacts.length > 0) {
      const eventRecord = event as unknown as Record<string, unknown>;
      const eventEntityId =
        typeof eventRecord['entityId'] === 'number'
          ? (eventRecord['entityId'] as EntityId)
          : typeof eventRecord['actorId'] === 'number'
            ? (eventRecord['actorId'] as EntityId)
            : undefined;
      const ownerId =
        consequence._npcEntityId ??
        consequence.entityId ??
        eventEntityId ??
        nextState.entities.find((id) => isPlayerEntity(nextState, id));
      if (ownerId !== undefined) {
        const existingMem: MemoryComponent = (getComponent(nextState, ownerId, ComponentType.Memory) as
          MemoryComponent | undefined) ?? {
          type: ComponentType.Memory,
          facts: [],
          grudges: [],
          factionStandings: {},
          knowledge: {}
        };
        const nextFacts = [...existingMem.facts];
        for (const rawFact of def.setFacts) {
          const resolvedFact = interpolateConsequenceTemplate(rawFact, params);
          if (!nextFacts.includes(resolvedFact)) {
            nextFacts.push(resolvedFact);
          }
        }
        nextState = addComponent(nextState, ownerId, {
          ...existingMem,
          facts: nextFacts
        });
      }
    }

    for (const childAction of def.actions) {
      const injectedChild: ConsequenceAction = {
        ...childAction,
        ...(consequence._npcEntityId !== undefined ? { _npcEntityId: consequence._npcEntityId } : {}),
        ...(consequence._playerEntityId !== undefined ? { _playerEntityId: consequence._playerEntityId } : {}),
        ...(consequence.entityId !== undefined ? { entityId: consequence.entityId } : {})
      };
      nextState = executeConsequenceWithDepth(nextState, event, injectedChild, depth + 1);
    }

    if (def.logMessage) {
      nextState = addMessage(
        nextState,
        interpolateConsequenceTemplate(def.logMessage, params),
        MessageLogCategory.System
      );
    }
    return nextState;
  }

  const customHandler = customConsequenceHandlers.get(consequence.type);
  if (customHandler) {
    return customHandler(state, event, consequence, (s, ev, c) => executeConsequenceWithDepth(s, ev, c, depth + 1));
  }

  const applier = getConsequenceAppliers()[consequence.type];
  if (!applier) {
    throw new Error(`Unhandled consequence type: ${consequence.type}`);
  }

  const typedApplier = applier as (
    state: GameState,
    event: GameEvent,
    cons: BuiltinConsequenceAction,
    apply: typeof executeConsequenceAction
  ) => GameState;

  return typedApplier(state, event, consequence, (s, ev, c) => executeConsequenceWithDepth(s, ev, c, depth + 1));
}

/**
 * Applies a single `ConsequenceAction` to `GameState` through the canonical executor.
 *
 * @param state The current game state.
 * @param event The game event or contextual envelope that triggered this consequence.
 * @param consequence The consequence action to apply.
 * @returns The updated game state after applying the consequence.
 */
export function executeConsequenceAction(
  state: GameState,
  event: GameEvent,
  consequence: ConsequenceAction
): GameState {
  return executeConsequenceWithDepth(state, event, consequence, 0);
}
