import { type ActorComponent, ComponentType } from '../types/components.types.ts';
import { EngineMode, type EntityId, type GameState, UIMode } from '../types/game-state.types.ts';
import { IntentType } from '../types/intents/intent.enum.ts';
import type { Intent } from '../types/intents/intent.union.ts';
import { addComponent, getComponent, isPlayerEntity } from './ecs/ecs_core.ts';
import { getIsPlayingReplay, recordIntent } from './replay.ts';
import { recordAISample } from './performance.ts';
import {
  addActor,
  isTurnProcessingActive,
  lockEngine,
  removeActor,
  setTurnDuration,
  unlockEngine
} from './scheduler.ts';
import {
  enqueueIntent,
  dequeueIntent,
  hasPendingIntents,
  clearInputQueue,
  isReplayQueueActive
} from './input_queue.ts';
import { markDirtyFromStateDiff } from './presentation_queue.ts';
import { scheduleDebouncedSave, saveCheckpoint, checkpointGameOver } from './persistence_service.ts';
import { DEFAULT_ACTOR_TURN_DURATION, RTWP_IDLE_WAIT_DURATION } from '../constants/scheduler.constants.ts';
import { getEffectiveStats } from '../utils/stats.ts';
import { processHungerTick } from '../systems/hunger.system.ts';
import { shouldSkipTurn } from '../systems/status-effect.system.ts';
import { addMessage, MessageLogCategory } from '../systems/message.system.ts';
import { processAITurn } from '../systems/ai.system.ts';
import { processFieldsTick } from '../systems/field.system.ts';
import { resolveActorActionEnergyCost, runActorTurnEnd, runActorTurnStart } from '../systems/lifecycle.system.ts';
import { updateExploredTiles } from '../systems/map.system.ts';
import { processSchemeTurn } from '../systems/scheme.system.ts';
import { applyIntentWithCost } from './loop/intent_cost_resolver.ts';
import { resolveStateStabilization } from './state_stabilizer.ts';

export { applyIntentWithCost };

/** Safety cap preventing infinite synchronous AI intra-turn loops (`24`). */
const MAX_INTRA_TURN_ACTIONS = 24;

let currentState: GameState | null = null;
let stateChangeCallback: ((state: GameState) => void) | null = null;
let turnStartProcessedForActor: EntityId | null = null;
let intraTurnActionCount = 0;
let gameStateEpoch = 0;

/**
 * Returns the monotonically increasing session epoch for the global GameState.
 * Increments on every `setGameState` replacement or explicit invalidation (such as engine resets),
 * allowing long-running async UI operations to detect stale sessions and abort without overwriting newer state.
 *
 * @returns Current monotonic GameState epoch counter.
 */
export function getGameStateEpoch(): number {
  return gameStateEpoch;
}

/**
 * Advances the global GameState epoch so any in-flight async operations targeting an older state abort cleanly.
 */
export function advanceGameStateEpoch(): void {
  gameStateEpoch += 1;
}

/**
 * Sets/updates the global GameState and triggers state change listeners.
 */
export function setGameState(state: GameState): void {
  gameStateEpoch += 1;
  turnStartProcessedForActor = null;
  intraTurnActionCount = 0;
  updateState(state);
}

/**
 * Retrieves the current global GameState. Throws if not initialized.
 */
export function getGameState(): GameState {
  if (!currentState) throw new Error('Game state not initialized');
  return currentState;
}

/**
 * Registers a listener callback to run whenever the global GameState updates.
 */
export function onStateChange(callback: (state: GameState) => void): void {
  stateChangeCallback = callback;
}

function updateState(newState: GameState): void {
  const prevState = currentState;
  currentState = newState;

  if (prevState === null || prevState.entities !== newState.entities) {
    if (prevState !== null) {
      const nextActiveSet = new Set<EntityId>(newState.entities);
      for (const prevId of prevState.entities) {
        if (!nextActiveSet.has(prevId) && !newState.persistentEntities.has(prevId)) {
          removeActor(prevId);
        }
      }
    }
    for (const id of newState.entities) {
      if (getComponent(newState, id, ComponentType.Actor) !== undefined) {
        addActor(id);
      }
    }
  }

  markDirtyFromStateDiff(prevState, newState);

  if (newState.isGameOver && prevState && !prevState.isGameOver) {
    checkpointGameOver(newState);
  } else if (prevState && prevState.currentAreaId !== newState.currentAreaId) {
    saveCheckpoint(newState);
  } else if (newState.uiMode === UIMode.Game) {
    const onlyVfxChanged =
      prevState !== null &&
      prevState.components === newState.components &&
      prevState.entities === newState.entities &&
      prevState.map === newState.map &&
      prevState.globalTurn === newState.globalTurn &&
      prevState.currentAreaId === newState.currentAreaId &&
      prevState.visualEffects !== newState.visualEffects;
    if (!onlyVfxChanged) {
      scheduleDebouncedSave(newState);
    }
  }

  if (stateChangeCallback) {
    stateChangeCallback(newState);
  }
}

/**
 * Queues or immediately executes a player intent.
 */
export function queuePlayerIntent(intent: Intent): void {
  const state = getGameState();
  if (state.isGameOver) return;

  const isImmediate = 'isImmediate' in intent && intent.isImmediate;

  if (isImmediate) {
    recordIntent(intent);
    const result = applyIntentWithCost(state, intent);
    updateState(result.state);
    return;
  }

  const isReplay = getIsPlayingReplay() || isReplayQueueActive();
  if (state.engineMode === EngineMode.TurnBased && !isReplay && isTurnProcessingActive()) {
    return;
  }

  recordIntent(intent);

  if (state.engineMode === EngineMode.RTwP && !state.rtwpState.paused) {
    clearInputQueue();
    enqueueIntent(intent);
  } else {
    enqueueIntent(intent);
  }

  if (state.engineMode === EngineMode.TurnBased) {
    unlockEngine();
  }
}

function shouldTriggerRoundStartForActor(state: GameState, entityId: EntityId): boolean {
  const actor = getComponent(state, entityId, ComponentType.Actor) as ActorComponent | undefined;
  if (!actor) return false;
  if (actor.rtwpRoundEnergyElapsed === undefined) return true;
  return actor.rtwpRoundEnergyElapsed >= DEFAULT_ACTOR_TURN_DURATION;
}

function resetActorRoundEnergyCounter(state: GameState, entityId: EntityId): GameState {
  const actor = getComponent(state, entityId, ComponentType.Actor) as ActorComponent | undefined;
  if (!actor) return state;
  const prev = actor.rtwpRoundEnergyElapsed ?? 0;
  const remainder = prev >= DEFAULT_ACTOR_TURN_DURATION ? prev - DEFAULT_ACTOR_TURN_DURATION : prev;
  return addComponent(state, entityId, { ...actor, rtwpRoundEnergyElapsed: remainder });
}

function addActorRoundEnergyElapsed(state: GameState, entityId: EntityId, delta: number): GameState {
  if (delta <= 0) return state;
  const actor = getComponent(state, entityId, ComponentType.Actor) as ActorComponent | undefined;
  if (!actor) return state;
  const nextElapsed = (actor.rtwpRoundEnergyElapsed ?? 0) + delta;
  const updated = addComponent(state, entityId, {
    ...actor,
    rtwpRoundEnergyElapsed: nextElapsed
  });
  if (state.engineMode === EngineMode.TurnBased || nextElapsed >= DEFAULT_ACTOR_TURN_DURATION) {
    return runActorTurnEnd(updated, entityId);
  }
  return updated;
}

function concludeSkippedTurn(state: GameState, entityId: EntityId): GameState {
  const waitCost = resolveActorActionEnergyCost(
    state,
    { type: IntentType.Wait, entityId },
    DEFAULT_ACTOR_TURN_DURATION
  );
  const used = waitCost.energyCost > 0 ? waitCost.energyCost : DEFAULT_ACTOR_TURN_DURATION;
  return addActorRoundEnergyElapsed(waitCost.state, entityId, used);
}

function settleRemainingActorTurn(
  state: GameState,
  entityId: EntityId
): { readonly state: GameState; readonly energyCost: number } {
  const waitCost = resolveActorActionEnergyCost(
    state,
    { type: IntentType.Wait, entityId },
    DEFAULT_ACTOR_TURN_DURATION
  );
  let nextState = waitCost.state;
  let energyCost = waitCost.energyCost > 0 ? waitCost.energyCost : DEFAULT_ACTOR_TURN_DURATION;
  const actor = getComponent(nextState, entityId, ComponentType.Actor);
  if (actor && waitCost.alreadySpeedScaled !== true) {
    const stats = getEffectiveStats(nextState, entityId);
    const speed = Math.max(1, stats.speed);
    energyCost = Math.max(1, Math.round((energyCost * DEFAULT_ACTOR_TURN_DURATION) / speed));
  }
  const stateAfterFields = processFieldsTick(nextState);
  if (stateAfterFields !== nextState) {
    nextState = resolveStateStabilization(stateAfterFields);
    if (nextState.fovNeedsUpdate) {
      nextState = updateExploredTiles(nextState);
    }
  }
  return { state: nextState, energyCost };
}

/**
 * Called by ROT.Engine when it is an actor's turn.
 */
export function processTurn(entityId: EntityId): void {
  let state = getGameState();
  if (state.isGameOver) {
    lockEngine();
    return;
  }

  if (turnStartProcessedForActor !== entityId) {
    turnStartProcessedForActor = entityId;
    intraTurnActionCount = 0;
    if (shouldTriggerRoundStartForActor(state, entityId)) {
      const counterResetState = resetActorRoundEnergyCounter(state, entityId);
      const stateAfterTurnStart = runActorTurnStart(counterResetState, entityId);
      if (stateAfterTurnStart !== state) {
        updateState(stateAfterTurnStart);
        state = stateAfterTurnStart;
      }
    }
  }

  const fighter = getComponent(state, entityId, ComponentType.Fighter);
  if (!fighter && getComponent(state, entityId, ComponentType.Actor)) {
    turnStartProcessedForActor = null;
    intraTurnActionCount = 0;
    const settledState = concludeSkippedTurn(state, entityId);
    if (settledState !== state) {
      updateState(settledState);
    }
    setTurnDuration(DEFAULT_ACTOR_TURN_DURATION);
    if (isPlayerEntity(settledState, entityId) && settledState.engineMode === EngineMode.TurnBased) {
      unlockEngine();
    }
    return;
  }

  const isPlayer = isPlayerEntity(state, entityId);

  if (shouldSkipTurn(state, entityId)) {
    turnStartProcessedForActor = null;
    intraTurnActionCount = 0;
    const settledState = concludeSkippedTurn(state, entityId);
    if (isPlayer) {
      if (settledState.engineMode === EngineMode.TurnBased && !getIsPlayingReplay() && !isReplayQueueActive()) {
        clearInputQueue();
      }
      updateState(addMessage(settledState, `You are unable to act and skip your turn!`, MessageLogCategory.System));
      setTurnDuration(DEFAULT_ACTOR_TURN_DURATION);
      if (settledState.engineMode === EngineMode.TurnBased) unlockEngine();
    } else {
      if (settledState !== state) {
        updateState(settledState);
      }
      setTurnDuration(DEFAULT_ACTOR_TURN_DURATION);
    }
    return;
  }

  if (isPlayer) {
    if (hasPendingIntents()) {
      const intent = dequeueIntent();
      if (intent) {
        try {
          const result = applyIntentWithCost(state, intent);
          let nextState = result.state;

          if (result.energyCost > 0) {
            turnStartProcessedForActor = null;
            intraTurnActionCount = 0;
            if (nextState.engineMode === EngineMode.TurnBased && !getIsPlayingReplay() && !isReplayQueueActive()) {
              clearInputQueue();
            }
            nextState = processHungerTick(nextState, entityId, result.energyCost);
            nextState = addActorRoundEnergyElapsed(nextState, entityId, result.energyCost);
            setTurnDuration(result.energyCost);
          } else {
            setTurnDuration(0);
          }

          if (nextState !== state) {
            updateState(nextState);
          }
        } catch (e) {
          console.error(`Error processing player intent:`, e);
          setTurnDuration(0);
        }
      }
      return;
    }

    if (state.engineMode === EngineMode.TurnBased) {
      setTurnDuration(0);
      lockEngine();
      return;
    }

    turnStartProcessedForActor = null;
    intraTurnActionCount = 0;
    setTurnDuration(RTWP_IDLE_WAIT_DURATION);
    let nextState = processHungerTick(state, entityId, RTWP_IDLE_WAIT_DURATION);
    nextState = addActorRoundEnergyElapsed(nextState, entityId, RTWP_IDLE_WAIT_DURATION);
    updateState(nextState);
    return;
  }

  if (getComponent(state, entityId, ComponentType.Scheme)) {
    turnStartProcessedForActor = null;
    intraTurnActionCount = 0;
    try {
      const nextState = processSchemeTurn(state, entityId);
      if (nextState !== state) {
        updateState(nextState);
      }

      const stats = getEffectiveStats(state, entityId);
      const speed = Math.max(1, stats.speed);
      setTurnDuration(Math.max(1, Math.round((DEFAULT_ACTOR_TURN_DURATION * DEFAULT_ACTOR_TURN_DURATION) / speed)));
    } catch (e) {
      console.error(`Scheme Turn Error for ${entityId}:`, e);
      setTurnDuration(DEFAULT_ACTOR_TURN_DURATION);
    }
    return;
  }

  let aiTurnState = state;

  try {
    const aiTime0 = performance.now();
    const hitCap = intraTurnActionCount >= MAX_INTRA_TURN_ACTIONS;
    const aiResult = hitCap ? { intent: null, state: aiTurnState } : processAITurn(aiTurnState, entityId);
    if (aiResult.intent !== null || intraTurnActionCount === 0) {
      recordAISample({
        entityId,
        durationMs: performance.now() - aiTime0,
        intentType: aiResult.intent?.type ?? 'none'
      });
    }

    aiTurnState = aiResult.state;
    const intent = aiResult.intent;

    if (intent !== null) {
      const result = applyIntentWithCost(aiTurnState, intent);
      if (result.success && result.energyCost === 0) {
        intraTurnActionCount += 1;
        if (result.state !== state) {
          updateState(result.state);
        }
        setTurnDuration(0);
        return;
      }

      const finalActionResult = result.success
        ? result
        : applyIntentWithCost(result.state, { type: IntentType.Wait, entityId });
      const finalDuration =
        finalActionResult.energyCost > 0 ? finalActionResult.energyCost : DEFAULT_ACTOR_TURN_DURATION;
      turnStartProcessedForActor = null;
      intraTurnActionCount = 0;
      let nextState = processHungerTick(finalActionResult.state, entityId, finalDuration);
      nextState = addActorRoundEnergyElapsed(nextState, entityId, finalDuration);
      if (nextState !== state) {
        updateState(nextState);
      }
      setTurnDuration(finalDuration);
      return;
    }

    let endState: GameState;
    let endDuration: number;
    if (intraTurnActionCount > 0) {
      const settled = settleRemainingActorTurn(aiTurnState, entityId);
      endState = settled.state;
      endDuration = settled.energyCost;
    } else {
      const waitResult = applyIntentWithCost(aiTurnState, { type: IntentType.Wait, entityId });
      endState = waitResult.state;
      endDuration = waitResult.energyCost > 0 ? waitResult.energyCost : DEFAULT_ACTOR_TURN_DURATION;
    }

    turnStartProcessedForActor = null;
    intraTurnActionCount = 0;
    let nextState = processHungerTick(endState, entityId, endDuration);
    nextState = addActorRoundEnergyElapsed(nextState, entityId, endDuration);
    if (nextState !== state) {
      updateState(nextState);
    }
    setTurnDuration(endDuration);
  } catch (e) {
    console.error(`AI Turn Error for ${entityId}:`, e);
    turnStartProcessedForActor = null;
    intraTurnActionCount = 0;
    setTurnDuration(DEFAULT_ACTOR_TURN_DURATION);
  }
}
