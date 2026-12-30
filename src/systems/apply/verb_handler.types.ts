/**
 * @file Shared types and helper primitives for declarative `VerbHandlerDescriptor` units (`M254f.1`).
 */

import type { Verb } from '../../constants/verbs.constants.ts';
import { getComponent, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../../core/ecs/ecs_spatial.ts';
import { ComponentType, type PositionComponent, type TemplateComponent } from '../../types/components.types.ts';
import { GameEventType, type ApplyResolvedEvent, type GameEvent } from '../../types/events.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { ApplyIntent, ApplyIntentTarget } from '../../types/intents/interaction.intents.ts';
import { processQuestEvent } from '../quest.system.ts';

/** Result returned by `VerbHandlerDescriptor.execute`. */
export interface VerbHandlerResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly events?: ReadonlyArray<GameEvent>;
}

/** Context passed to `VerbHandlerDescriptor.collectValidVerbs`. */
export interface VerbValidityContext {
  readonly state: GameState;
  readonly sourceEntityId: EntityId;
  readonly target: ApplyIntentTarget;
  readonly toolEntityId?: EntityId | undefined;
}

/** Self-contained descriptor pairing reach policy, matching, validity projection, and execution. */
export interface VerbHandlerDescriptor {
  readonly id: string;
  readonly verbs?: ReadonlyArray<Verb> | undefined;
  readonly requiresReach: boolean | ((state: GameState, verb: Verb, target: ApplyIntentTarget) => boolean);
  readonly matches: (state: GameState, intent: ApplyIntent) => boolean;
  readonly collectValidVerbs: (ctx: VerbValidityContext) => ReadonlyArray<Verb>;
  readonly execute: (state: GameState, intent: ApplyIntent) => VerbHandlerResult | null;
}

/**
 * Builds a canonical `ApplyResolvedEvent` for a succeeded `ApplyIntent`.
 */
export function buildApplyResolvedEvent(intent: ApplyIntent): ApplyResolvedEvent {
  return {
    type: GameEventType.ApplyResolved,
    entityId: intent.entityId,
    verb: intent.verb,
    target: intent.target,
    ...(intent.toolEntityId !== undefined ? { toolEntityId: intent.toolEntityId } : {})
  };
}

/**
 * Emits an `'interact'` quest event when the player successfully interacts with a templated entity target.
 */
export function emitInteractQuestEventIfApplicable(state: GameState, intent: ApplyIntent): GameState {
  if (!isPlayerEntity(state, intent.entityId)) return state;
  const targetEntityId = intent.target.type === 'entity' ? intent.target.entityId : undefined;
  if (targetEntityId === undefined) return state;

  const templateComp = getComponent(state, targetEntityId, ComponentType.Template) as TemplateComponent | undefined;
  if (!templateComp) return state;

  return processQuestEvent(state, 'interact', templateComp.templateId, 1);
}

/**
 * Resolves a matching entity ID from either an `'entity'` target or a `'tile'` target (defaulting `z` to `actorPos.z`).
 */
export function resolveTargetEntityAtTile(
  state: Readonly<GameState>,
  actorId: EntityId,
  target: ApplyIntentTarget,
  predicate: (candidateId: EntityId) => boolean
): EntityId | undefined {
  if (target.type === 'entity') {
    return target.entityId;
  }
  if (target.type !== 'tile') {
    return undefined;
  }
  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  const tileZ = target.z ?? actorPos?.z ?? 0;
  return getEntitiesAtPosition(state, target.x, target.y, tileZ).find((id) => id !== actorId && predicate(id));
}
