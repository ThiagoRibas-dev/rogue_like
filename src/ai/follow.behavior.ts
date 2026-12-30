import { getComponent } from '../core/ecs/ecs_core.ts';
import { computeHpaStepForActor } from './pathfinding_hpa.ts';
import { processMoveIntent } from '../systems/movement.system.ts';
import { computeRectDistanceTiles } from '../systems/movement_footprint.ts';
import { shouldSkipTurn } from '../systems/status-effect.system.ts';
import { ComponentType } from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { IntentType } from '../types/intents/intent.enum.ts';
import type { Intent } from '../types/intents/intent.union.ts';
import { resolveCompanionStanceProfile } from '../utils/companion_profiles.ts';
import { isHostile } from '../utils/faction.ts';
import { DEFAULT_COMPANION_FOLLOW_DISTANCE } from './companion_targeting.ts';

/**
 * Computes the next passable 1-tile step from `(fromX, fromY, fromZ)` toward `(goalX, goalY, goalZ)` using
 * the unified 3D HPA* actor navigation SPOC (`computeHpaStepForActor`). Never returns a step directly onto `(goalX, goalY, goalZ)`.
 *
 * @param state The current GameState.
 * @param entityId The moving entity taking its turn.
 * @param fromX Current X coordinate.
 * @param fromY Current Y coordinate.
 * @param goalX Target X coordinate.
 * @param goalY Target Y coordinate.
 * @param fromZ Current Z coordinate (default `0`).
 * @param goalZ Target Z coordinate (default `0`).
 * @returns Relative `{ dx, dy, dz? }` step, or `null` if no passable advancing step exists.
 */
export function computeNextStepToward(
  state: GameState,
  entityId: EntityId,
  fromX: number,
  fromY: number,
  goalX: number,
  goalY: number,
  fromZ = 0,
  goalZ = 0
): { readonly dx: number; readonly dy: number; readonly dz?: number | undefined } | null {
  return computeHpaStepForActor(
    state,
    entityId,
    { x: fromX, y: fromY, z: fromZ },
    { x: goalX, y: goalY, z: goalZ },
    { stopAdjacent: true, avoidSteppingOnGoal: true, checkActorOccupancy: true }
  );
}

/**
 * Follow behavior: guides a controlled entity back toward its `controllerEntityId` whenever its
 * Chebyshev distance exceeds `followDistance`, respecting `'hold'` stances and routing around obstacles.
 * @param state The current GameState.
 * @param entityId The companion entity taking its turn.
 * @param params Behavior parameters from the AI profile.
 * @returns A `MoveIntent` toward the controller, or `null` if already within follow distance or holding position.
 */
export function followBehavior(
  state: GameState,
  entityId: EntityId,
  params: Readonly<Record<string, unknown>>
): Intent | null {
  const link = getComponent(state, entityId, ComponentType.ControllerLink);
  if (!link || !resolveCompanionStanceProfile(link.stance).followsController || link.assignedZoneId !== undefined) {
    return null;
  }

  const pos = getComponent(state, entityId, ComponentType.Position);
  const controllerPos = getComponent(state, link.controllerEntityId, ComponentType.Position);
  if (!pos || !controllerPos) return null;

  const paramFollowDistance = typeof params.followDistance === 'number' ? params.followDistance : undefined;
  const followDistance = link.followDistance ?? paramFollowDistance ?? DEFAULT_COMPANION_FOLLOW_DISTANCE;
  const selfZ = pos.z ?? 0;
  const controllerZ = controllerPos.z ?? 0;
  const currentDistance = Math.max(Math.abs(controllerPos.x - pos.x), Math.abs(controllerPos.y - pos.y));

  if (selfZ === controllerZ && currentDistance <= followDistance) {
    return null;
  }

  const step = computeNextStepToward(
    state,
    entityId,
    pos.x,
    pos.y,
    controllerPos.x,
    controllerPos.y,
    pos.z ?? 0,
    controllerPos.z ?? 0
  );
  if (!step) return null;

  return {
    type: IntentType.Move,
    entityId,
    dx: step.dx,
    dy: step.dy,
    ...(step.dz !== undefined ? { dz: step.dz } : {})
  };
}

/**
 * Checks whether `companionId` is currently adjacent (`distance <= 1`) to a living hostile target.
 */
function hasAdjacentHostile(state: GameState, companionId: EntityId): boolean {
  const pos = getComponent(state, companionId, ComponentType.Position);
  if (!pos) return false;

  for (const otherId of state.entities) {
    if (otherId === companionId) continue;
    const otherFighter = getComponent(state, otherId, ComponentType.Fighter);
    const otherPos = getComponent(state, otherId, ComponentType.Position);
    if (!otherFighter || otherFighter.hp <= 0 || !otherPos) continue;
    if (!isHostile(state, companionId, otherId)) continue;
    const dist = computeRectDistanceTiles(
      pos.x,
      pos.y,
      pos.footprintWidth ?? 1,
      pos.footprintHeight ?? 1,
      otherPos.x,
      otherPos.y,
      otherPos.footprintWidth ?? 1,
      otherPos.footprintHeight ?? 1
    );
    if (dist <= 1) return true;
  }
  return false;
}

/**
 * Advances `shareInitiative` companions by one follow step after `controllerId` completes a
 * zero-energy mid-round movement step in Turn-Based mode, keeping companions in formation during
 * exploration without interrupting active melee engagements.
 *
 * @param state Current GameState after the controller's move.
 * @param controllerId Controller EntityId (the moving player).
 * @returns Updated GameState with linked companions stepped via `followBehavior`.
 */
export function syncShareInitiativeCompanionsOnMove(state: GameState, controllerId: EntityId): GameState {
  let runningState = state;
  const candidates = [...runningState.entities];

  for (const companionId of candidates) {
    if (companionId === controllerId) continue;
    const link = getComponent(runningState, companionId, ComponentType.ControllerLink);
    if (!link || link.controllerEntityId !== controllerId) continue;
    if (
      link.shareInitiative === false ||
      !resolveCompanionStanceProfile(link.stance).followsController ||
      link.assignedZoneId !== undefined
    ) {
      continue;
    }

    const fighter = getComponent(runningState, companionId, ComponentType.Fighter);
    if (fighter && fighter.hp <= 0) continue;
    if (isHostile(runningState, companionId, controllerId)) continue;
    if (shouldSkipTurn(runningState, companionId)) continue;
    if (hasAdjacentHostile(runningState, companionId)) continue;

    const intent = followBehavior(runningState, companionId, {
      followDistance: link.followDistance ?? DEFAULT_COMPANION_FOLLOW_DISTANCE
    });
    if (intent && intent.type === IntentType.Move) {
      const moveResult = processMoveIntent(runningState, intent);
      if (moveResult.success) {
        runningState = moveResult.state;
        if (moveResult.events && moveResult.events.length > 0) {
          runningState = { ...runningState, events: [...runningState.events, ...moveResult.events] };
        }
      }
    }
  }

  return runningState;
}
