/**
 * @file Tier 1 Deterministic Actor Feedback & Above-Head Floating Text SPOC (`feedback.system.ts`).
 * Provides zero-PRNG above-actor floating text (`addAboveActorFloatingText`) and unified
 * blocked-action / resource-exhaustion reporting (`reportActorActionBlocked`) with multi-tile
 * Footprint horizontal centering and held-key `dedupeKey` replacement.
 */

import { getComponent } from '../core/ecs.ts';
import { isTileKeyInFov } from '../map/map_accessor.ts';
import { ComponentType, type ControllerLinkComponent, type PositionComponent } from '../types/components.types.ts';
import type { EntityId, GameState, VisualEffect } from '../types/game-state.types.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { getEntitySpatialProfile } from './movement_footprint.ts';

/** Default amber-gold warning color for blocked action or exhausted resource floating labels. */
export const BLOCKED_ACTION_TEXT_COLOR = '#ffcc66';

/** Default duration in milliseconds (`950`) for above-actor floating text feedback. */
export const ABOVE_ACTOR_TEXT_DURATION_MS = 950;

let monotonicFeedbackCounter = 0;

/** Options for `reportActorActionBlocked`. */
export interface BlockedActionFeedbackOptions {
  readonly headText: string;
  readonly logMessage?: string | undefined;
  readonly logCategory?: MessageLogCategory | undefined;
  readonly color?: string | undefined;
  readonly dedupeKey?: string | undefined;
}

function shouldEmitAboveActorVfx(
  state: Readonly<GameState>,
  actorId: EntityId,
  pos: PositionComponent,
  allowOffTurnVisibleActor = false
): boolean {
  const isPlayer = getComponent(state, actorId, ComponentType.Player) !== undefined;
  if (isPlayer) return true;
  if (!allowOffTurnVisibleActor) {
    const link = getComponent(state, actorId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
    const isPlayerCompanion =
      link !== undefined && getComponent(state, link.controllerEntityId, ComponentType.Player) !== undefined;
    if (!isPlayerCompanion && state.activeTurnEntityId !== actorId) {
      return false;
    }
  }
  return state.cachedFov.size === 0 || isTileKeyInFov(state, pos.x, pos.y);
}

/**
 * Spawns or replaces an unstyled, single-line floating text label anchored directly above
 * the horizontal center of `entityId`'s top edge (`PositionComponent.footprintWidth` / spatial profile),
 * using a deterministic monotonic ID without touching `ROT.RNG`.
 *
 * @param state Current immutable GameState.
 * @param entityId The actor entity whose sprite receives the above-head floating label.
 * @param content Compact single-line text label (e.g. `"No Standard Action"`, `"0/1 Uses"`).
 * @param color Optional CSS color (defaults to `BLOCKED_ACTION_TEXT_COLOR`).
 * @param dedupeKey Optional deduplication key (defaults to `"blocked:${entityId}"`).
 * @param allowOffTurnVisibleActor When true, allows reactive off-turn barks on any actor visible in FOV.
 * @returns Updated GameState with the replaced or appended `VisualEffect`.
 */
export function addAboveActorFloatingText(
  state: GameState,
  entityId: EntityId,
  content: string,
  color: string = BLOCKED_ACTION_TEXT_COLOR,
  dedupeKey: string = `blocked:${entityId}`,
  allowOffTurnVisibleActor = false
): GameState {
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos || !shouldEmitAboveActorVfx(state, entityId, pos, allowOffTurnVisibleActor)) {
    return state;
  }

  const width = Math.max(1, pos.footprintWidth ?? getEntitySpatialProfile(state, entityId, pos.facing).baseWidth);
  const centerX = pos.x + (width - 1) / 2;
  const topY = pos.y;

  monotonicFeedbackCounter += 1;
  const newEffect: VisualEffect = {
    id: `vfx_above_${state.globalTurn}_${monotonicFeedbackCounter}`,
    type: 'floating_text',
    x: centerX,
    y: topY,
    content,
    color,
    expiresAt: performance.now() + ABOVE_ACTOR_TEXT_DURATION_MS,
    anchor: 'above_actor',
    dedupeKey
  };

  const filtered = state.visualEffects.filter((e) => e.dedupeKey !== dedupeKey);
  return {
    ...state,
    visualEffects: [...filtered, newEffect]
  };
}

/**
 * Canonical SPOC for reporting a blocked action or exhausted resource on `actorId`:
 * 1. Appends `options.logMessage` (when provided) to the Chronicle message log (deduplicated via `addMessage`).
 * 2. Emits above-actor floating text (`options.headText`) centered above `actorId`'s sprite
 *    (replacing any in-flight label with the same `dedupeKey`), consuming zero `ROT.RNG` calls.
 *
 * @param state Current immutable GameState.
 * @param actorId The actor whose action was blocked.
 * @param options Compact `headText`, optional detailed `logMessage`, and optional category/color/dedupeKey.
 * @returns Updated GameState.
 */
export function reportActorActionBlocked(
  state: GameState,
  actorId: EntityId,
  options: BlockedActionFeedbackOptions
): GameState {
  const withLog =
    options.logMessage !== undefined && options.logMessage.length > 0
      ? addMessage(state, options.logMessage, options.logCategory ?? MessageLogCategory.System)
      : state;
  return addAboveActorFloatingText(
    withLog,
    actorId,
    options.headText,
    options.color ?? BLOCKED_ACTION_TEXT_COLOR,
    options.dedupeKey ?? `blocked:${actorId}`
  );
}
