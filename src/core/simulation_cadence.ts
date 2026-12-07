import {
  DRAMA_BUDGET_REGEN_PER_TURN,
  MAX_GLOBAL_DRAMA_BUDGET,
  WORLD_EVENT_TICK_INTERVAL
} from '../constants/pacing.constants.ts';
import {
  LOCAL_NARRATIVE_TICK_INTERVAL,
  NEMESIS_EVALUATION_INTERVAL,
  RIVALRY_EVALUATION_INTERVAL,
  SCHEME_CADENCE_INTERVAL
} from '../constants/scheduler.constants.ts';
import { evaluateAllActorsAmbitions } from '../systems/ending/ambition.system.ts';
import {
  cullStaleAndConfirmedRumors,
  processRumorPropagationEvents,
  tickPendingRumors
} from '../systems/gossip.system.ts';
import { processKnowledgePropagationEvents, tickPendingKnowledge } from '../systems/knowledge.system.ts';
import { syncMacroWorldAtTurnBoundary } from '../systems/macro/macro_world_sync.ts';
import { processNemesisSystem } from '../systems/nemesis.system.ts';
import { processPersonalitySystem } from '../systems/personality.system.ts';
import { applyColonyAreaCatchUp, syncActiveActorsLifeCycleToTurn } from '../systems/physics/chunk_catchup.ts';
import { evaluateAllActorsPsychologyMood, syncAllActorsNeedsToTurn } from '../systems/psychology/needs.system.ts';
import { processRivalries } from '../systems/rivalry.system.ts';
import { processWorldEvents } from '../systems/world_events.system.ts';
import type { GameState } from '../types/game-state.types.ts';

/** Resolved effective Tier 2/3 cadence intervals and drama budget parameters for the active campaign. */
export interface ResolvedSimulationCadenceConfig {
  readonly localNarrativeTickInterval: number;
  readonly nemesisEvaluationInterval: number;
  readonly rivalryEvaluationInterval: number;
  readonly schemeCadenceInterval: number;
  readonly worldEventTickInterval: number;
  readonly dramaBudgetRegenPerTurn: number;
  readonly maxGlobalDramaBudget: number;
}

/**
 * Resolves effective simulation cadence intervals from `state.campaign.rules.cadence`,
 * falling back to canonical Console pacing/scheduler constants.
 *
 * @param state Readonly GameState.
 * @returns Effective `ResolvedSimulationCadenceConfig`.
 */
export function resolveSimulationCadenceConfig(state: Readonly<GameState>): ResolvedSimulationCadenceConfig {
  const cfg = state.campaign?.rules?.cadence;
  return {
    localNarrativeTickInterval: Math.max(
      1,
      Math.floor(cfg?.localNarrativeTickInterval ?? LOCAL_NARRATIVE_TICK_INTERVAL)
    ),
    nemesisEvaluationInterval: Math.max(1, Math.floor(cfg?.nemesisEvaluationInterval ?? NEMESIS_EVALUATION_INTERVAL)),
    rivalryEvaluationInterval: Math.max(1, Math.floor(cfg?.rivalryEvaluationInterval ?? RIVALRY_EVALUATION_INTERVAL)),
    schemeCadenceInterval: Math.max(1, Math.floor(cfg?.schemeCadenceInterval ?? SCHEME_CADENCE_INTERVAL)),
    worldEventTickInterval: Math.max(1, Math.floor(cfg?.worldEventTickInterval ?? WORLD_EVENT_TICK_INTERVAL)),
    dramaBudgetRegenPerTurn: Math.max(0, cfg?.dramaBudgetRegenPerTurn ?? DRAMA_BUDGET_REGEN_PER_TURN),
    maxGlobalDramaBudget: Math.max(0, cfg?.maxGlobalDramaBudget ?? MAX_GLOBAL_DRAMA_BUDGET)
  };
}

/**
 * Advances global turn counters and regenerates the global drama budget using campaign cadence rules.
 *
 * @param state Current GameState.
 * @returns Updated GameState with incremented global turn and regenerated drama budget.
 */
export function advanceGlobalTurnCounter(state: GameState): GameState {
  const cadence = resolveSimulationCadenceConfig(state);
  const prevBudget = state.dramaTracker.globalBudget;
  const nextBudget = Math.min(cadence.maxGlobalDramaBudget, prevBudget + cadence.dramaBudgetRegenPerTurn);
  return {
    ...state,
    globalTurn: (state.globalTurn || 0) + 1,
    dramaTracker: {
      ...state.dramaTracker,
      globalBudget: nextBudget
    }
  };
}

/**
 * Evaluates Tier 2 local narrative cadence (knowledge propagation, rumors, and personality thoughts).
 * Immediate event propagation runs on every action; timer ticks and reflections run on configured intervals.
 *
 * @param state Current GameState.
 * @param didGlobalTurnAdvance Whether a player action consumed energy, advancing time.
 * @returns Updated GameState.
 */
export function processTier2LocalCadence(state: GameState, didGlobalTurnAdvance: boolean): GameState {
  let nextState = state;
  const cadence = resolveSimulationCadenceConfig(nextState);

  // Event propagation must always digest fresh turn events
  nextState = processKnowledgePropagationEvents(nextState);
  nextState = processRumorPropagationEvents(nextState);

  // Periodic delay decay, rumor culling, monotonic needs sync, and personality reflection
  const globalTurn = nextState.globalTurn || 0;
  if (didGlobalTurnAdvance && globalTurn % cadence.localNarrativeTickInterval === 0) {
    nextState = tickPendingKnowledge(nextState);
    nextState = tickPendingRumors(nextState);
    nextState = cullStaleAndConfirmedRumors(nextState);
    nextState = processPersonalitySystem(nextState);
    nextState = syncAllActorsNeedsToTurn(nextState, globalTurn);
    nextState = evaluateAllActorsPsychologyMood(nextState);
    nextState = syncActiveActorsLifeCycleToTurn(nextState, globalTurn);
    nextState = evaluateAllActorsAmbitions(nextState);
    nextState = applyColonyAreaCatchUp(nextState, nextState.currentAreaId);
  }

  return nextState;
}

/**
 * Evaluates Tier 3 global macro-simulation cadence using campaign cadence intervals.
 * Decoupled from active combat/movement ticks to eliminate per-turn spikes.
 *
 * @param state Current GameState.
 * @param didGlobalTurnAdvance Whether a player action consumed energy, advancing time.
 * @returns Updated GameState.
 */
export function processTier3GlobalCadence(state: GameState, didGlobalTurnAdvance: boolean): GameState {
  if (!didGlobalTurnAdvance) return state;

  let nextState = advanceGlobalTurnCounter(state);
  const cadence = resolveSimulationCadenceConfig(nextState);
  const globalTurn = nextState.globalTurn;

  // Nemesis hierarchy advancement
  if (globalTurn % cadence.nemesisEvaluationInterval === 0) {
    nextState = processNemesisSystem(nextState);
  }

  // Persistent rivalry conflict resolution
  if (globalTurn % cadence.rivalryEvaluationInterval === 0) {
    nextState = processRivalries(nextState);
  }

  // Global world events
  if (globalTurn % cadence.worldEventTickInterval === 0) {
    nextState = processWorldEvents(nextState);
  }

  // Ring 2 parallel macro-world turn-boundary synchronization
  nextState = syncMacroWorldAtTurnBoundary(nextState);

  return nextState;
}
