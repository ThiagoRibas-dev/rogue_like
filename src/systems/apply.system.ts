/**
 * @file Declarative Tier 1 interaction verb registry and ApplyIntent dispatcher (`M254f.1`).
 * Delegates verb matching, validity projection, reach policy, and execution to `VERB_HANDLER_REGISTRY`
 * while deriving `TOUCH_INTERACTION_VERBS` directly from descriptor metadata.
 */

import { sortVerbsForDisplay, VERBS, type Verb } from '../constants/verbs.constants.ts';
import { GameEventType, type ApplyFailedEvent, type GameEvent } from '../types/events.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type { ApplyIntent, ApplyIntentTarget, VerbOption } from '../types/intents/interaction.intents.ts';
import {
  checkTargetWithinInteractionReach,
  computeInteractionTargetDistanceTiles,
  deriveTouchInteractionVerbs,
  resolveActorInteractionReachTiles
} from './apply/interaction_reach.ts';
import type { VerbHandlerDescriptor } from './apply/verb_handler.types.ts';
import { INTERACTION_VERB_HANDLERS } from './apply/verb_handlers_interaction.ts';
import { evaluateActorItemEdibility, ITEM_AND_REACTION_VERB_HANDLERS } from './apply/verb_handlers_items.ts';
import { WORLD_VERB_HANDLERS } from './apply/verb_handlers_world.ts';
import { reportActorActionBlocked } from './feedback.system.ts';

export { computeInteractionTargetDistanceTiles, evaluateActorItemEdibility, resolveActorInteractionReachTiles };

/** Ordered polymorphic `VerbHandlerDescriptor` registry uniting execution, validity projection, and reach. */
export const VERB_HANDLER_REGISTRY: ReadonlyArray<VerbHandlerDescriptor> = [
  ...INTERACTION_VERB_HANDLERS,
  ...WORLD_VERB_HANDLERS,
  ...ITEM_AND_REACTION_VERB_HANDLERS
];

/** Physical and touch-based interaction verbs derived from `VERB_HANDLER_REGISTRY` + external ruleset touch verbs. */
export const TOUCH_INTERACTION_VERBS: ReadonlySet<Verb> = deriveTouchInteractionVerbs(VERB_HANDLER_REGISTRY);

/**
 * Returns `true` if `verb` is either non-touch or `target` falls within `actorId`'s resolved
 * interaction reach.
 */
export function isTargetWithinInteractionReach(
  state: GameState,
  actorId: EntityId,
  verb: Verb,
  target: ApplyIntentTarget,
  toolEntityId?: EntityId
): boolean {
  return checkTargetWithinInteractionReach(
    state,
    actorId,
    verb,
    target,
    TOUCH_INTERACTION_VERBS,
    VERB_HANDLER_REGISTRY,
    toolEntityId
  );
}

/**
 * Processes an ApplyIntent through the ordered `VERB_HANDLER_REGISTRY` after enforcing interaction reach.
 *
 * @param state The current GameState.
 * @param intent The ApplyIntent to process.
 * @returns Updated GameState, success flag, and emitted events.
 */
export function processApplyIntent(
  state: GameState,
  intent: ApplyIntent
): { state: GameState; success: boolean; events?: readonly GameEvent[] } {
  if (!isTargetWithinInteractionReach(state, intent.entityId, intent.verb, intent.target, intent.toolEntityId)) {
    const failedEvent: ApplyFailedEvent = {
      type: GameEventType.ApplyFailed,
      entityId: intent.entityId,
      verb: intent.verb,
      target: intent.target,
      toolEntityId: intent.toolEntityId,
      reason: 'Target is out of interaction reach.'
    };
    return {
      state: reportActorActionBlocked(state, intent.entityId, {
        headText: 'Out of Reach',
        logMessage: 'That is out of reach.'
      }),
      success: false,
      events: [failedEvent]
    };
  }

  for (const descriptor of VERB_HANDLER_REGISTRY) {
    if (!descriptor.matches(state, intent)) continue;
    const outcome = descriptor.execute(state, intent);
    if (outcome !== null) {
      return outcome;
    }
  }

  const failedEvent: ApplyFailedEvent = {
    type: GameEventType.ApplyFailed,
    entityId: intent.entityId,
    verb: intent.verb,
    target: intent.target,
    toolEntityId: intent.toolEntityId,
    reason: 'No reaction matched this combination.'
  };

  return {
    state: reportActorActionBlocked(state, intent.entityId, {
      headText: 'Cannot Use',
      logMessage: 'Nothing interesting happens.'
    }),
    success: false,
    events: [failedEvent]
  };
}

function collectRawValidVerbsForTarget(
  state: GameState,
  sourceEntityId: EntityId,
  target: ApplyIntentTarget,
  toolEntityId?: EntityId
): ReadonlyArray<Verb> {
  const validVerbs = new Set<Verb>();
  const ctx = {
    state,
    sourceEntityId,
    target,
    ...(toolEntityId !== undefined ? { toolEntityId } : {})
  };
  for (const descriptor of VERB_HANDLER_REGISTRY) {
    for (const verb of descriptor.collectValidVerbs(ctx)) {
      validVerbs.add(verb);
    }
  }
  return Array.from(validVerbs);
}

/**
 * Returns `true` if `target` has at least one contextually valid verb that was blocked solely
 * because `target` is outside `sourceEntityId`'s resolved physical/touch interaction reach.
 */
export function hasOutOfReachVerbsForTarget(
  state: GameState,
  sourceEntityId: EntityId,
  target: ApplyIntentTarget,
  toolEntityId?: EntityId
): boolean {
  const rawVerbs = collectRawValidVerbsForTarget(state, sourceEntityId, target, toolEntityId);
  return (
    rawVerbs.length > 0 &&
    rawVerbs.every((verb) => !isTargetWithinInteractionReach(state, sourceEntityId, verb, target, toolEntityId))
  );
}

/**
 * Returns all contextually valid verbs for `(sourceEntityId, target, toolEntityId)` within interaction reach.
 */
export function getValidVerbsForTarget(
  state: GameState,
  sourceEntityId: EntityId,
  target: ApplyIntentTarget,
  toolEntityId?: EntityId
): Verb[] {
  return collectRawValidVerbsForTarget(state, sourceEntityId, target, toolEntityId).filter((verb) =>
    isTargetWithinInteractionReach(state, sourceEntityId, verb, target, toolEntityId)
  );
}

/**
 * Returns every engine verb annotated with its current applicability for a target,
 * so a view can illuminate the ones that will actually work.
 */
export function getVerbOptionsForTarget(
  state: GameState,
  sourceEntityId: EntityId,
  target: ApplyIntentTarget,
  toolEntityId?: EntityId
): ReadonlyArray<VerbOption> {
  const validList = getValidVerbsForTarget(state, sourceEntityId, target, toolEntityId);
  const validVerbs = new Set<Verb>(validList);
  const builtInSet = new Set<string>(VERBS);
  const allVerbs: Verb[] = [...VERBS];
  for (const dynamicVerb of validList) {
    if (!builtInSet.has(String(dynamicVerb))) {
      allVerbs.push(dynamicVerb);
    }
  }
  const ordered = sortVerbsForDisplay(allVerbs, state.campaign);
  return ordered.map((verb) => ({ verb, valid: validVerbs.has(verb) }));
}
