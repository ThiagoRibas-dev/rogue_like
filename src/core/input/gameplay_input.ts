import {
  createAdjustCameraZAction,
  createMoveAction,
  createTogglePauseAction,
  createWaitAction
} from '../../actions/core.actions.ts';
import { createMoveInspectAction, createToggleInspectAction } from '../../actions/inspect.actions.ts';
import { createApplyAction } from '../../actions/interaction.actions.ts';
import {
  createFireAimedAction,
  createMoveTargetAction,
  createToggleTargetingAction
} from '../../actions/targeting.actions.ts';
import { reportActorActionBlocked } from '../../systems/feedback.system.ts';
import { MessageLogCategory } from '../../systems/message.system.ts';
import {
  getValidVerbsForTarget,
  getVerbOptionsForTarget,
  hasOutOfReachVerbsForTarget
} from '../../systems/apply.system.ts';
import { ComponentType, type FighterComponent, type PositionComponent } from '../../types/components.types.ts';
import { EngineMode, type EntityId, type GameState, UIMode } from '../../types/game-state.types.ts';
import type { ApplyIntentTarget } from '../../types/intents/interaction.intents.ts';
import { Direction, getDirectionDelta } from '../../utils/direction.ts';
import { isHostile } from '../../utils/faction.ts';
import { isTileKeyInFov } from '../../map/map_accessor.ts';
import { getComponent } from '../ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../ecs/ecs_spatial.ts';
import { queuePlayerIntent, setGameState } from '../game-loop.ts';
import { getCommandBindings } from '../settings.ts';
import { commandRegistry, matchesChord } from './command_registry.ts';
import { handleGameShortcutKey } from './shortcut_input.ts';

/** Minimum milliseconds between accepted movement/wait inputs in turn-based mode. */
const MOVE_THROTTLE_MS = 200;

let lastMoveTime = -MOVE_THROTTLE_MS;

/** Resets the turn-based movement throttle timer (used by unit tests). */
export function resetMoveThrottle(): void {
  lastMoveTime = -MOVE_THROTTLE_MS;
}

/**
 * Opens the contextual verb menu for a target, or executes the sole valid verb directly.
 */
function handleSmartInteraction(
  state: GameState,
  playerEntityId: EntityId,
  target: ApplyIntentTarget,
  toolEntityId?: EntityId
): void {
  const validVerbs = getValidVerbsForTarget(state, playerEntityId, target, toolEntityId);

  if (validVerbs.length === 0) {
    const outOfReach = hasOutOfReachVerbsForTarget(state, playerEntityId, target, toolEntityId);
    const message = outOfReach ? 'That is out of reach.' : 'Nothing interesting to interact with there.';
    setGameState(
      reportActorActionBlocked(state, playerEntityId, {
        headText: outOfReach ? 'Out of Reach' : 'Nothing Here',
        logMessage: message,
        logCategory: MessageLogCategory.System
      })
    );
    return;
  }

  const nextBaseState: GameState = state.inspectMode?.active ? { ...state, inspectMode: undefined } : state;
  const soleVerb = validVerbs[0];
  if (validVerbs.length === 1 && soleVerb !== undefined) {
    if (state.inspectMode?.active) {
      setGameState(nextBaseState);
    }
    queuePlayerIntent(createApplyAction(playerEntityId, soleVerb, target, toolEntityId));
    return;
  }

  const verbOptions = getVerbOptionsForTarget(nextBaseState, playerEntityId, target, toolEntityId);
  const orderedAvailableVerbs = verbOptions.filter((opt) => opt.valid).map((opt) => opt.verb);
  setGameState({
    ...nextBaseState,
    uiMode: UIMode.VerbMenu,
    verbMenu:
      toolEntityId !== undefined
        ? { target, toolEntityId, availableVerbs: orderedAvailableVerbs, verbOptions }
        : { target, availableVerbs: orderedAvailableVerbs, verbOptions }
  });
}

function interactWithTile(state: GameState, playerEntityId: EntityId, tileX: number, tileY: number): void {
  const playerPos = getComponent(state, playerEntityId, ComponentType.Position) as PositionComponent | undefined;
  const tileZ = playerPos?.z ?? 0;
  const entitiesOnTile = getEntitiesAtPosition(state, tileX, tileY, tileZ);
  const interactableEntity = entitiesOnTile.find((id) => id !== playerEntityId);

  if (interactableEntity !== undefined) {
    const isItem = getComponent(state, interactableEntity, ComponentType.Item) !== undefined;
    handleSmartInteraction(
      state,
      playerEntityId,
      isItem ? { type: 'item', itemEntityId: interactableEntity } : { type: 'entity', entityId: interactableEntity }
    );
    return;
  }

  handleSmartInteraction(state, playerEntityId, { type: 'tile', x: tileX, y: tileY });
}

function isCommandMatched(event: KeyboardEvent, commandId: string): boolean {
  const overrides = getCommandBindings();
  return commandRegistry.getEffectiveBindings(commandId, overrides).some((chord) => matchesChord(event, chord));
}

function cycleVisibleTarget(state: GameState, playerEntityId: EntityId, delta: number): boolean {
  const targeting = state.targetingMode;
  if (!targeting?.active) return false;

  const hostileCandidates: Array<{ readonly id: EntityId; readonly x: number; readonly y: number }> = [];
  const allLivingCandidates: Array<{ readonly id: EntityId; readonly x: number; readonly y: number }> = [];
  for (const id of state.entities) {
    if (id === playerEntityId) continue;
    const fighter = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
    const pos = getComponent(state, id, ComponentType.Position) as PositionComponent | undefined;
    if (!fighter || fighter.hp <= 0 || !pos) continue;
    if (!isTileKeyInFov(state, pos.x, pos.y)) continue;
    const entry = { id, x: pos.x, y: pos.y };
    allLivingCandidates.push(entry);
    if (isHostile(state, playerEntityId, id)) {
      hostileCandidates.push(entry);
    }
  }

  const candidates = hostileCandidates.length > 0 ? hostileCandidates : allLivingCandidates;
  if (candidates.length === 0) return false;
  candidates.sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));

  const currentIdx = candidates.findIndex((c) => c.x === targeting.x && c.y === targeting.y);
  const nextIdx =
    currentIdx >= 0
      ? (((currentIdx + delta) % candidates.length) + candidates.length) % candidates.length
      : delta >= 0
        ? 0
        : candidates.length - 1;
  const chosen = candidates[nextIdx];
  if (!chosen) return false;

  queuePlayerIntent(createMoveTargetAction(playerEntityId, chosen.x - targeting.x, chosen.y - targeting.y));
  return true;
}

function resolveMoveDirection(event: KeyboardEvent): Direction | undefined {
  if (isCommandMatched(event, 'move.north')) return Direction.North;
  if (isCommandMatched(event, 'move.south')) return Direction.South;
  if (isCommandMatched(event, 'move.east')) return Direction.East;
  if (isCommandMatched(event, 'move.west')) return Direction.West;
  if (isCommandMatched(event, 'move.nw')) return Direction.NorthWest;
  if (isCommandMatched(event, 'move.ne')) return Direction.NorthEast;
  if (isCommandMatched(event, 'move.sw')) return Direction.SouthWest;
  if (isCommandMatched(event, 'move.se')) return Direction.SouthEast;
  return undefined;
}

/**
 * Handles world exploration, targeting reticle, and look/inspect keyboard commands.
 *
 * @returns True if the event was matched and handled.
 */
export function handleGameplayOrTargetingKey(
  event: KeyboardEvent,
  currentState: GameState,
  playerEntityId: EntityId
): boolean {
  if (handleGameShortcutKey(event, playerEntityId)) return true;

  const isTargeting = currentState.targetingMode?.active === true;
  const targeting = currentState.targetingMode;
  const isInspecting = currentState.inspectMode?.active === true;
  const inspectMode = currentState.inspectMode;

  if (isTargeting && isCommandMatched(event, 'combat.target_prev')) {
    event.preventDefault();
    cycleVisibleTarget(currentState, playerEntityId, -1);
    return true;
  }

  if (isTargeting && isCommandMatched(event, 'combat.target_next')) {
    event.preventDefault();
    cycleVisibleTarget(currentState, playerEntityId, 1);
    return true;
  }

  if (isCommandMatched(event, 'combat.target_toggle')) {
    event.preventDefault();
    queuePlayerIntent(createToggleTargetingAction(playerEntityId));
    return true;
  }

  if (isTargeting && targeting !== undefined && isCommandMatched(event, 'combat.target_confirm')) {
    event.preventDefault();
    const context = targeting.context;

    if (context?.verb === 'throw' && context.toolEntityId !== undefined) {
      queuePlayerIntent(
        createApplyAction(
          playerEntityId,
          'throw',
          { type: 'tile', x: targeting.x, y: targeting.y },
          context.toolEntityId
        )
      );
      queuePlayerIntent(createToggleTargetingAction(playerEntityId));
    } else {
      queuePlayerIntent(createFireAimedAction(playerEntityId));
    }
    return true;
  }

  if (isInspecting && inspectMode !== undefined && isCommandMatched(event, 'combat.target_confirm')) {
    event.preventDefault();
    interactWithTile(currentState, playerEntityId, inspectMode.x, inspectMode.y);
    return true;
  }

  if (isTargeting && targeting !== undefined && isCommandMatched(event, 'action.verb_menu')) {
    event.preventDefault();
    interactWithTile(currentState, playerEntityId, targeting.x, targeting.y);
    return true;
  }

  if (isInspecting && inspectMode !== undefined && isCommandMatched(event, 'action.verb_menu')) {
    event.preventDefault();
    interactWithTile(currentState, playerEntityId, inspectMode.x, inspectMode.y);
    return true;
  }

  if (isCommandMatched(event, 'action.inspect')) {
    event.preventDefault();
    queuePlayerIntent(createToggleInspectAction(playerEntityId));
    return true;
  }

  if (isCommandMatched(event, 'camera.peek_z_up')) {
    event.preventDefault();
    queuePlayerIntent(createAdjustCameraZAction(playerEntityId, 1));
    return true;
  }

  if (isCommandMatched(event, 'camera.peek_z_down')) {
    event.preventDefault();
    queuePlayerIntent(createAdjustCameraZAction(playerEntityId, -1));
    return true;
  }

  if (isCommandMatched(event, 'camera.peek_z_reset')) {
    event.preventDefault();
    queuePlayerIntent(createAdjustCameraZAction(playerEntityId, 0, true));
    return true;
  }

  if (isCommandMatched(event, 'move.up_z') || isCommandMatched(event, 'move.down_z')) {
    event.preventDefault();
    const dz = isCommandMatched(event, 'move.up_z') ? 1 : -1;
    if (isTargeting) {
      queuePlayerIntent(createMoveTargetAction(playerEntityId, 0, 0, dz));
    } else if (currentState.inspectMode?.active === true) {
      queuePlayerIntent(createMoveInspectAction(playerEntityId, 0, 0, dz));
    } else {
      queuePlayerIntent(createMoveAction(playerEntityId, 0, 0, dz));
    }
    return true;
  }

  const direction = resolveMoveDirection(event);
  if (direction !== undefined) {
    event.preventDefault();

    if (currentState.engineMode === EngineMode.TurnBased) {
      const now = performance.now();
      if (now - lastMoveTime < MOVE_THROTTLE_MS) return true;
      lastMoveTime = now;
    }

    const { dx, dy } = getDirectionDelta(direction);
    if (isTargeting) {
      queuePlayerIntent(createMoveTargetAction(playerEntityId, dx, dy));
    } else if (currentState.inspectMode?.active === true) {
      queuePlayerIntent(createMoveInspectAction(playerEntityId, dx, dy));
    } else {
      queuePlayerIntent(createMoveAction(playerEntityId, dx, dy));
    }
    return true;
  }

  if (isCommandMatched(event, 'action.wait')) {
    event.preventDefault();
    if (currentState.engineMode === EngineMode.RTwP) {
      queuePlayerIntent(createTogglePauseAction(playerEntityId));
      return true;
    }

    const now = performance.now();
    if (now - lastMoveTime < MOVE_THROTTLE_MS) return true;
    lastMoveTime = now;

    queuePlayerIntent(createWaitAction(playerEntityId));
    return true;
  }

  if (isCommandMatched(event, 'action.interact')) {
    event.preventDefault();
    if (isTargeting && targeting !== undefined) {
      interactWithTile(currentState, playerEntityId, targeting.x, targeting.y);
      return true;
    }
    const inspectMode = currentState.inspectMode;
    if (inspectMode?.active === true) {
      interactWithTile(currentState, playerEntityId, inspectMode.x, inspectMode.y);
      return true;
    }
    const position = getComponent(currentState, playerEntityId, ComponentType.Position);
    if (position === undefined) return false;
    interactWithTile(currentState, playerEntityId, position.x, position.y);
    return true;
  }

  if (isCommandMatched(event, 'action.verb_menu')) {
    event.preventDefault();
    if (inspectMode?.active === true) {
      interactWithTile(currentState, playerEntityId, inspectMode.x, inspectMode.y);
      return true;
    }
    const position = getComponent(currentState, playerEntityId, ComponentType.Position);
    if (position === undefined) return false;
    interactWithTile(currentState, playerEntityId, position.x, position.y);
    return true;
  }

  return false;
}
