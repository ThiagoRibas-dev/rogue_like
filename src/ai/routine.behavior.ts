import { CanonicalNeedKey, MAX_NEED_VALUE, PsychologyVerb } from '../constants/personality.constants.ts';
import {
  PLACE_TAG_HOME,
  PLACE_TAG_PATROL_ROUTE,
  PLACE_TAG_SHRINE,
  PLACE_TAG_TAVERN,
  ROUTINE_ANCHOR_PROXIMITY_TILES,
  ROUTINE_LEISURE_WANDER_RADIUS,
  ROUTINE_MEAL_SATIATED_MARGIN,
  ROUTINE_PATROL_STEP_RADIUS,
  ROUTINE_WORK_SEARCH_RADIUS,
  ScheduleActivityKind
} from '../constants/schedule.constants.ts';
import { addComponent, getComponent } from '../core/ecs/ecs_core.ts';
import { canActorPerformIntent, hasActorActedThisTurn } from '../systems/lifecycle.system.ts';
import { getAreaPlaceAnchors } from '../systems/labor/job_blackboard.ts';
import { applyRoutineMealRecovery, applyRoutineSleepRecovery } from '../systems/psychology/needs.system.ts';
import { isAltarOrShrineEntity, resolveAltarDeityId } from '../systems/religion.system.ts';
import {
  bindActorSchedulePlaces,
  resolveActiveScheduleBlock,
  resolveScheduleTargetAnchor
} from '../systems/schedule.system.ts';
import type { VoxelCoord } from '../types/colony.types.ts';
import {
  type BoundPlaceAnchor,
  ComponentType,
  type LaborProfileComponent,
  type NeedsComponent,
  type PositionComponent,
  type ScheduleComponent
} from '../types/components.types.ts';
import type { AIBehaviorFn } from '../types/ai.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { IntentType } from '../types/intents/intent.enum.ts';
import type { Intent } from '../types/intents/intent.union.ts';
import { findEdibleInventoryItemId, selectAndReserveLaborAction } from './labor.behavior.ts';
import { computeHpaStepForActor } from './pathfinding_hpa.ts';
import {
  isCoordInPasture,
  resolveAssignedPastureForActor,
  selectPastureBoundedWanderIntent
} from './pasture_navigation.ts';
import { wanderBehavior } from './wander.behavior.ts';

function chebDist2D(a: Readonly<{ x: number; y: number }>, b: Readonly<{ x: number; y: number }>): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function buildMoveTowardAnchorIntent(
  state: GameState,
  entityId: EntityId,
  from: PositionComponent,
  target: VoxelCoord,
  stopAdjacent: boolean
): Intent | null {
  const step = computeHpaStepForActor(
    state,
    entityId,
    { x: from.x, y: from.y, z: from.z ?? 0 },
    { x: target.x, y: target.y, z: target.z ?? 0 },
    {
      stopAdjacent,
      avoidSteppingOnGoal: stopAdjacent,
      checkActorOccupancy: true
    }
  );
  if (!step) return null;
  const moveIntent: Intent = {
    type: IntentType.Move,
    entityId,
    dx: step.dx,
    dy: step.dy,
    ...(step.dz !== undefined ? { dz: step.dz } : {})
  };
  return canActorPerformIntent(state, moveIntent) ? moveIntent : null;
}

function updateScheduleActivityMetadata(
  state: GameState,
  entityId: EntityId,
  activityId: string,
  blockLabel: string,
  patrolWaypointIndex?: number
): GameState {
  const current = getComponent(state, entityId, ComponentType.Schedule) as ScheduleComponent | undefined;
  if (!current) return state;
  const nextTurn = state.globalTurn ?? 0;
  if (
    current.currentActivityId === activityId &&
    current.currentBlockLabel === blockLabel &&
    current.lastScheduleSyncTurn === nextTurn &&
    (patrolWaypointIndex === undefined || current.patrolWaypointIndex === patrolWaypointIndex)
  ) {
    return state;
  }
  return addComponent(state, entityId, {
    ...current,
    currentActivityId: activityId,
    currentBlockLabel: blockLabel,
    lastScheduleSyncTurn: nextTurn,
    ...(patrolWaypointIndex !== undefined ? { patrolWaypointIndex } : {})
  });
}

function navigateTowardAnchor(
  state: GameState,
  entityId: EntityId,
  pos: PositionComponent,
  anchor: BoundPlaceAnchor | undefined,
  stopAdjacent: boolean
): { readonly state: GameState; readonly intent: Intent | null } {
  if (!anchor) return { state, intent: null };
  const fromZ = pos.z ?? 0;
  const targetZ = anchor.z ?? 0;
  const arrivedDist = stopAdjacent ? 1 : ROUTINE_ANCHOR_PROXIMITY_TILES;
  if (fromZ === targetZ && chebDist2D(pos, anchor) <= arrivedDist) {
    return { state, intent: null };
  }
  const intent = buildMoveTowardAnchorIntent(state, entityId, pos, anchor, stopAdjacent);
  return { state, intent };
}

/**
 * State-returning routine scheduler AI behavior: resolves the actor's active
 * {@link ScheduleBlockSpec} (`Work`, `Eat`, `Worship`, `Sleep`, `Patrol`, `Socialize`, `Leisure`,
 * or open custom activities with optional `jobTypeId` / `applyVerb`), navigates via 3D HPA*,
 * and dispatches genuine domain verbs or colony labor reservations.
 */
export function selectRoutineActionWithState(
  state: GameState,
  entityId: EntityId,
  _params: Readonly<Record<string, unknown>>
): { readonly state: GameState; readonly intent: Intent | null } {
  if (hasActorActedThisTurn(state, entityId)) {
    return { state, intent: null };
  }

  let nextState = bindActorSchedulePlaces(state, entityId);
  const schedule = getComponent(nextState, entityId, ComponentType.Schedule) as ScheduleComponent | undefined;
  const pos = getComponent(nextState, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) {
    return { state: nextState, intent: null };
  }

  const assignedPasture = resolveAssignedPastureForActor(nextState, entityId);
  if (assignedPasture && !isCoordInPasture(pos, assignedPasture)) {
    return { state: nextState, intent: selectPastureBoundedWanderIntent(nextState, entityId) };
  }

  if (!schedule) {
    return { state: nextState, intent: null };
  }

  const block = resolveActiveScheduleBlock(nextState, schedule);
  if (!block) {
    return { state: nextState, intent: null };
  }

  nextState = updateScheduleActivityMetadata(nextState, entityId, block.activityId, block.label ?? block.activityId);

  // Declarative JSON override (`block.applyVerb`) allows campaign schedules to trigger any domain verb directly
  if (block.applyVerb !== undefined) {
    const anchor = resolveScheduleTargetAnchor(nextState, entityId, block);
    if (anchor) {
      const fromZ = pos.z ?? 0;
      const dist = chebDist2D(pos, anchor);
      if (fromZ !== anchor.z || dist > 1) {
        const moveIntent = buildMoveTowardAnchorIntent(nextState, entityId, pos, anchor, true);
        if (moveIntent !== null) {
          return { state: nextState, intent: moveIntent };
        }
      } else if (anchor.entityId !== undefined) {
        const verbIntent: Intent = {
          type: IntentType.Apply,
          entityId,
          verb: block.applyVerb,
          target: { type: 'entity', entityId: anchor.entityId }
        };
        if (canActorPerformIntent(nextState, verbIntent)) {
          return { state: nextState, intent: verbIntent };
        }
      }
    }
  }

  switch (block.activityId) {
    case ScheduleActivityKind.Work: {
      const workplaceAnchor = resolveScheduleTargetAnchor(nextState, entityId, block);
      const laborProfile = getComponent(nextState, entityId, ComponentType.LaborProfile) as
        LaborProfileComponent | undefined;
      const preferredJobTypeId = block.jobTypeId ?? laborProfile?.primaryJobTypeId;
      const laborRes = selectAndReserveLaborAction(nextState, entityId, ROUTINE_WORK_SEARCH_RADIUS, {
        ...(workplaceAnchor ? { preferredTargetCoord: workplaceAnchor } : {}),
        ...(preferredJobTypeId !== undefined ? { preferredJobTypeId } : {})
      });
      nextState = laborRes.state;
      if (laborRes.intent !== null && canActorPerformIntent(nextState, laborRes.intent)) {
        return { state: nextState, intent: laborRes.intent };
      }
      if (workplaceAnchor) {
        const nav = navigateTowardAnchor(nextState, entityId, pos, workplaceAnchor, true);
        if (nav.intent !== null) return nav;
      }
      return { state: nextState, intent: { type: IntentType.Wait, entityId } };
    }

    case ScheduleActivityKind.Eat: {
      const edibleId = findEdibleInventoryItemId(nextState, entityId);
      if (edibleId !== undefined) {
        const eatIntent: Intent = {
          type: IntentType.Apply,
          entityId,
          verb: PsychologyVerb.Eat,
          target: { type: 'item', itemEntityId: edibleId }
        };
        if (canActorPerformIntent(nextState, eatIntent)) {
          return { state: nextState, intent: eatIntent };
        }
      }

      const mealAnchor = resolveScheduleTargetAnchor(nextState, entityId, block, [PLACE_TAG_TAVERN, PLACE_TAG_HOME]);
      if (mealAnchor) {
        const nav = navigateTowardAnchor(nextState, entityId, pos, mealAnchor, false);
        if (nav.intent !== null) return nav;

        const needsComp = getComponent(nextState, entityId, ComponentType.Needs) as NeedsComponent | undefined;
        const currentNourishment = needsComp?.needs[CanonicalNeedKey.Nourishment]?.current ?? MAX_NEED_VALUE;
        if (currentNourishment < MAX_NEED_VALUE - ROUTINE_MEAL_SATIATED_MARGIN) {
          nextState = applyRoutineMealRecovery(nextState, entityId);
        }
        return { state: nextState, intent: { type: IntentType.Wait, entityId } };
      }
      return { state: nextState, intent: null };
    }

    case ScheduleActivityKind.Worship: {
      const shrineAnchor = resolveScheduleTargetAnchor(nextState, entityId, block, [PLACE_TAG_SHRINE]);
      if (!shrineAnchor) return { state: nextState, intent: null };
      const nav = navigateTowardAnchor(nextState, entityId, pos, shrineAnchor, true);
      if (nav.intent !== null) return nav;

      if (
        shrineAnchor.entityId !== undefined &&
        isAltarOrShrineEntity(nextState, shrineAnchor.entityId) &&
        (getComponent(nextState, entityId, ComponentType.Religion) !== undefined ||
          resolveAltarDeityId(nextState, shrineAnchor.entityId) !== undefined)
      ) {
        const prayIntent: Intent = {
          type: IntentType.Apply,
          entityId,
          verb: PsychologyVerb.Pray,
          target: { type: 'entity', entityId: shrineAnchor.entityId }
        };
        if (canActorPerformIntent(nextState, prayIntent)) {
          return { state: nextState, intent: prayIntent };
        }
      }
      return { state: nextState, intent: { type: IntentType.Wait, entityId } };
    }

    case ScheduleActivityKind.Sleep: {
      const homeAnchor = resolveScheduleTargetAnchor(nextState, entityId, block, [PLACE_TAG_HOME]);
      if (!homeAnchor) return { state: nextState, intent: null };
      const nav = navigateTowardAnchor(nextState, entityId, pos, homeAnchor, true);
      if (nav.intent !== null) return nav;
      nextState = applyRoutineSleepRecovery(nextState, entityId);
      return { state: nextState, intent: { type: IntentType.Wait, entityId } };
    }

    case ScheduleActivityKind.Patrol: {
      if (assignedPasture) {
        return { state: nextState, intent: selectPastureBoundedWanderIntent(nextState, entityId) };
      }
      const routeTag = block.placeTag ?? PLACE_TAG_PATROL_ROUTE;
      const waypoints = getAreaPlaceAnchors(nextState, nextState.currentAreaId, routeTag);
      if (waypoints.length > 0) {
        let wpIndex = Math.abs(schedule.patrolWaypointIndex ?? 0) % waypoints.length;
        let target = waypoints[wpIndex]!;
        if ((pos.z ?? 0) === target.z && chebDist2D(pos, target) <= ROUTINE_ANCHOR_PROXIMITY_TILES) {
          wpIndex = (wpIndex + 1) % waypoints.length;
          target = waypoints[wpIndex]!;
          nextState = updateScheduleActivityMetadata(
            nextState,
            entityId,
            block.activityId,
            block.label ?? block.activityId,
            wpIndex
          );
        }
        const moveIntent = buildMoveTowardAnchorIntent(nextState, entityId, pos, target, false);
        if (moveIntent !== null) {
          return { state: nextState, intent: moveIntent };
        }
        return { state: nextState, intent: { type: IntentType.Wait, entityId } };
      }

      const fallbackAnchor = resolveScheduleTargetAnchor(nextState, entityId, block, [PLACE_TAG_PATROL_ROUTE]);
      if (
        fallbackAnchor &&
        ((pos.z ?? 0) !== fallbackAnchor.z || chebDist2D(pos, fallbackAnchor) > ROUTINE_PATROL_STEP_RADIUS)
      ) {
        const moveIntent = buildMoveTowardAnchorIntent(nextState, entityId, pos, fallbackAnchor, false);
        if (moveIntent !== null) {
          return { state: nextState, intent: moveIntent };
        }
      }
      return { state: nextState, intent: wanderBehavior(nextState, entityId, {}) };
    }

    case ScheduleActivityKind.Socialize:
    case ScheduleActivityKind.Leisure: {
      if (assignedPasture) {
        return { state: nextState, intent: selectPastureBoundedWanderIntent(nextState, entityId) };
      }
      const socialAnchor = resolveScheduleTargetAnchor(nextState, entityId, block, [PLACE_TAG_TAVERN]);
      if (socialAnchor) {
        const fromZ = pos.z ?? 0;
        if (fromZ !== socialAnchor.z || chebDist2D(pos, socialAnchor) > ROUTINE_LEISURE_WANDER_RADIUS) {
          const moveIntent = buildMoveTowardAnchorIntent(nextState, entityId, pos, socialAnchor, false);
          if (moveIntent !== null) {
            return { state: nextState, intent: moveIntent };
          }
        }
        const stepIntent = wanderBehavior(nextState, entityId, {});
        if (stepIntent && stepIntent.type === IntentType.Move) {
          const nextX = pos.x + stepIntent.dx;
          const nextY = pos.y + stepIntent.dy;
          if (
            Math.max(Math.abs(nextX - socialAnchor.x), Math.abs(nextY - socialAnchor.y)) <=
            ROUTINE_LEISURE_WANDER_RADIUS
          ) {
            return { state: nextState, intent: stepIntent };
          }
        }
        return { state: nextState, intent: { type: IntentType.Wait, entityId } };
      }
      return { state: nextState, intent: wanderBehavior(nextState, entityId, {}) };
    }

    default: {
      if (assignedPasture) {
        return { state: nextState, intent: selectPastureBoundedWanderIntent(nextState, entityId) };
      }
      const customAnchor = resolveScheduleTargetAnchor(nextState, entityId, block);
      if (customAnchor) {
        const nav = navigateTowardAnchor(nextState, entityId, pos, customAnchor, true);
        if (nav.intent !== null) return nav;
      }
      return { state: nextState, intent: null };
    }
  }
}

/**
 * Stateless {@link AIBehaviorFn} adapter around {@link selectRoutineActionWithState} for preview/pure callers.
 * Stateful turn orchestrators (such as `ai.system.ts`) MUST invoke {@link selectRoutineActionWithState}
 * directly so place bindings, patrol waypoint indices, and routine sleep/meal recovery mutations persist.
 */
export const routineBehavior: AIBehaviorFn = (
  state: GameState,
  entityId: EntityId,
  params: Readonly<Record<string, unknown>>
): Intent | null => selectRoutineActionWithState(state, entityId, params).intent;
