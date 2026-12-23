import {
  BULK_CADENCE_STEP_SIZE,
  BULK_REST_CHUNK_TURNS,
  MINUTES_PER_HOUR,
  SECONDS_PER_MINUTE,
  STANDARD_ENERGY_PER_TURN
} from '../constants/world_clock.constants.ts';
import { invalidateDerivedWorldCaches } from '../core/cache_invalidation.ts';
import { addComponent, getComponent, isPlayerEntity, queryEntities, removeComponent } from '../core/ecs/ecs_core.ts';
import {
  computeCalendarDayFromState,
  refreshActorAndEquipmentResourcePools,
  tickControllerLinksAndOverlays
} from '../core/ecs/ecs_lifecycle.ts';
import { resolveSimulationCadenceConfig, type ResolvedSimulationCadenceConfig } from '../core/simulation_cadence.ts';
import {
  ComponentType,
  type CoatingComponent,
  type FighterComponent,
  type ResourceRefreshCycle
} from '../types/components.types.ts';
import { type GameEvent, GameEventType } from '../types/events.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { advanceActorBreathByTurns } from './breath.system.ts';
import { tickCorpseDecay } from './corpse.system.ts';
import { advanceCrossingsByTurns } from './crossing.system.ts';
import { processDamageSystem } from './damage.system.ts';
import { processDeathSystem } from './death.system.ts';
import { advanceFieldsByTurns } from './field.system.ts';
import { cullStaleAndConfirmedRumors, processRumorPropagationEvents, tickPendingRumors } from './gossip.system.ts';
import { processNaturalHealingAndBleedTick } from './healing.system.ts';
import { processHungerTick } from './hunger.system.ts';
import { processKnowledgePropagationEvents, tickPendingKnowledge } from './knowledge.system.ts';
import { pruneExpiredRuntimeSpeciesCompatibilityRules } from './lifecycle/reproduction.system.ts';
import { advanceActorLightEmittersByTurns } from './light_emitter.system.ts';
import { processNemesisSystem } from './nemesis.system.ts';
import { processPersonalitySystem } from './personality.system.ts';
import { evaluateAllActorsPsychologyMood } from './psychology/needs.system.ts';
import {
  applyAnalyticalActiveGridCatchUp,
  applyAnalyticalActorCatchUp,
  applyColonyAreaCatchUp
} from './physics/chunk_catchup.ts';
import { tickTimedTerrainReverts } from './construction.system.ts';
import { processRivalries } from './rivalry.system.ts';
import { processSchemeTurn } from './scheme.system.ts';
import { advanceAIAlertnessDecayByTurns } from './sound.system.ts';
import {
  advanceActorStatusEffectsByTurns,
  getNextStatusProgressionJumpCap,
  hasPerTurnStatusActivity
} from './status-effect.system.ts';
import { resolveActorConditionSemantics } from './status/status_condition_semantics.ts';
import { applyElapsedWorldHours, getEffectiveWorldClockConfig, resolveAreaRestPressure } from './world_clock.system.ts';
import { processWorldEvents } from './world_events.system.ts';
import { flushMacroWorldSyncForBulkTurns } from './macro/macro_world_sync.ts';

/** Result returned after advancing world time in bulk (for rest or waiting). */
export interface BulkTimeAdvanceResult {
  readonly state: GameState;
  readonly turnsAdvanced: number;
  readonly summaryEvents: ReadonlyArray<string>;
  readonly interruptedReason?: string | undefined;
}

/**
 * Canonical Tier 1 predicate evaluating whether `actorId` has truly collapsed, is dying,
 * or is dead (respecting conscious negative-HP states such as 0 HP Disabled, Diehard, or
 * extended conscious negative-HP overrides).
 */
export function isActorCollapsedOrDead(state: Readonly<GameState>, actorId: EntityId): boolean {
  if (state.isGameOver) return true;
  if (getComponent(state, actorId, ComponentType.Death) !== undefined) return true;
  const fighter = getComponent(state, actorId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return false;
  if (fighter.vitalityState === 'dead' || fighter.vitalityState === 'dying') return true;
  if (fighter.hp <= 0) {
    // Conscious stable actors (0 HP disabled, Diehard, woken conscious-disabled) do not skip turns.
    return resolveActorConditionSemantics(state, actorId).skipsTurn;
  }
  return false;
}

/** Result returned by domain-shared local actor/world elapsed-time advancement. */
export interface ActorElapsedTimeResult {
  readonly state: GameState;
  readonly turnsAdvanced: number;
  readonly interruptedReason?: string | undefined;
}

function getLocalHazardStepCap(state: Readonly<GameState>, defaultCap: number): number {
  let cap = defaultCap;
  for (const entityId of state.entities) {
    if (hasPerTurnStatusActivity(state, entityId)) return 1;
    if (getComponent(state, entityId, ComponentType.Wound) !== undefined) return 1;
    if (getComponent(state, entityId, ComponentType.Breath) !== undefined) return 1;
    if (getComponent(state, entityId, ComponentType.Field) !== undefined) return 1;
    const nextStageCap = getNextStatusProgressionJumpCap(state, entityId);
    if (nextStageCap !== undefined && nextStageCap < cap) {
      cap = Math.max(1, nextStageCap);
    }
  }
  return cap;
}

interface PlayerAfflictionSnapshot {
  readonly activeCheckTurns: ReadonlyMap<string, number>;
  readonly expiredHistoryCount: number;
  readonly lastExpiredTurn: number;
}

function snapshotPlayerAfflictionChecks(
  state: Readonly<GameState>,
  playerId: EntityId | undefined
): PlayerAfflictionSnapshot {
  const activeCheckTurns = new Map<string, number>();
  if (playerId === undefined) {
    return { activeCheckTurns, expiredHistoryCount: 0, lastExpiredTurn: -1 };
  }
  const statuses = getComponent(state, playerId, ComponentType.StatusEffects);
  for (const eff of statuses?.activeEffects ?? []) {
    if (eff.progressionState?.lastCheckTurn !== undefined) {
      activeCheckTurns.set(eff.effectId, eff.progressionState.lastCheckTurn);
    }
  }
  const history = statuses?.expiredHistory ?? [];
  const lastExpiredTurn = history.length > 0 ? history[history.length - 1]!.expiredTurn : -1;
  return {
    activeCheckTurns,
    expiredHistoryCount: history.length,
    lastExpiredTurn
  };
}

function findPlayerAfflictionInterruptReason(
  state: Readonly<GameState>,
  playerId: EntityId | undefined,
  previousSnapshot: PlayerAfflictionSnapshot
): string | undefined {
  if (playerId === undefined) return undefined;
  const statuses = getComponent(state, playerId, ComponentType.StatusEffects);
  for (const eff of statuses?.activeEffects ?? []) {
    const prog = eff.progressionState;
    if (!prog || prog.interruptsTimeSkip !== true) continue;
    if (prog.lastCheckTurn === undefined) continue;
    const prevTurn = previousSnapshot.activeCheckTurns.get(eff.effectId);
    if (prevTurn !== undefined && prog.lastCheckTurn <= prevTurn) continue;
    if (prog.lastInterruptReason !== undefined) {
      return prog.lastInterruptReason;
    }
    if (prog.lastOutcome === 'onset' || prog.lastOutcome === 'failed') {
      const label = eff.displayName ?? prog.payloadId;
      return prog.lastOutcome === 'onset'
        ? `${label} onset struck during the wait!`
        : `${label} worsened during the wait!`;
    }
  }
  const history = statuses?.expiredHistory ?? [];
  const startIndex = history.length > previousSnapshot.expiredHistoryCount ? previousSnapshot.expiredHistoryCount : 0;
  for (let i = startIndex; i < history.length; i++) {
    const rec = history[i]!;
    if (rec.interruptReason === undefined) continue;
    if (history.length <= previousSnapshot.expiredHistoryCount && rec.expiredTurn <= previousSnapshot.lastExpiredTurn) {
      continue;
    }
    return rec.interruptReason;
  }
  return undefined;
}

/**
 * Advances all local domain-owned elapsed-time resolvers across `turnsElapsed` turns:
 * - Actor status primary/secondary elapsed stages (`advanceActorStatusEffectsByTurns`)
 * - Actor natural healing & ongoing bleed wounds (`processNaturalHealingAndBleedTick`)
 * - Actor breath/submersion countdown & drowning (`advanceActorBreathByTurns`)
 * - Light emitter fuel countdown & burnout (`advanceActorLightEmittersByTurns`)
 * - AI acoustic alertness decay (`advanceAIAlertnessDecayByTurns`)
 * - World temporary crossings (`advanceCrossingsByTurns`)
 * - Spatial fields (`advanceFieldsByTurns`)
 * - Corpse decay (`tickCorpseDecay`)
 * - Weapon coating durations (`CoatingComponent`)
 * - Passive overlays & temporary controller links (`tickControllerLinksAndOverlays`)
 * - Queued damage & death resolution (`processDamageSystem`, `processDeathSystem`)
 *
 * @param state Current immutable GameState.
 * @param turnsElapsed Number of turns elapsed in this step.
 * @returns Updated GameState.
 */
export function advanceLocalElapsedTimeByTurns(
  state: GameState,
  turnsElapsed: number,
  options?: { readonly skipAnalyticalGridCatchUp?: boolean | undefined }
): GameState {
  if (turnsElapsed <= 0) return state;
  let nextState = state;
  const entitySnapshot = [...nextState.entities];
  const hasRuleNaturalHealing = (nextState.campaign.rules.vitality?.naturalHealingPerRound ?? 0) > 0;

  for (const entityId of entitySnapshot) {
    if (getComponent(nextState, entityId, ComponentType.StatusEffects) !== undefined) {
      nextState = advanceActorStatusEffectsByTurns(nextState, entityId, turnsElapsed);
    }
    if (
      getComponent(nextState, entityId, ComponentType.Wound) !== undefined ||
      (hasRuleNaturalHealing && getComponent(nextState, entityId, ComponentType.Fighter) !== undefined)
    ) {
      nextState = processNaturalHealingAndBleedTick(nextState, entityId, turnsElapsed);
    }
    if (getComponent(nextState, entityId, ComponentType.Breath) !== undefined) {
      nextState = advanceActorBreathByTurns(nextState, entityId, turnsElapsed);
    }
    if (
      isPlayerEntity(nextState, entityId) ||
      getComponent(nextState, entityId, ComponentType.Equipment) !== undefined ||
      getComponent(nextState, entityId, ComponentType.Inventory) !== undefined
    ) {
      nextState = advanceActorLightEmittersByTurns(nextState, entityId, turnsElapsed);
    }
    if (getComponent(nextState, entityId, ComponentType.AI) !== undefined) {
      nextState = advanceAIAlertnessDecayByTurns(nextState, entityId, turnsElapsed);
    }
    const coating = getComponent(nextState, entityId, ComponentType.Coating) as CoatingComponent | undefined;
    if (coating) {
      const nextDuration = coating.duration - turnsElapsed;
      if (nextDuration <= 0) {
        nextState = removeComponent(nextState, entityId, ComponentType.Coating);
      } else {
        nextState = addComponent(nextState, entityId, {
          ...coating,
          duration: nextDuration
        });
      }
    }
  }

  nextState = advanceCrossingsByTurns(nextState, turnsElapsed);
  nextState = advanceFieldsByTurns(nextState, turnsElapsed);
  if (!options?.skipAnalyticalGridCatchUp) {
    nextState = applyAnalyticalActiveGridCatchUp(nextState, turnsElapsed);
  }
  nextState = tickTimedTerrainReverts(nextState);
  nextState = tickCorpseDecay(nextState);
  nextState = tickControllerLinksAndOverlays(nextState, turnsElapsed);
  nextState = pruneExpiredRuntimeSpeciesCompatibilityRules(nextState);

  if (queryEntities(nextState, [ComponentType.Damage]).length > 0) {
    nextState = processDamageSystem(nextState);
    nextState = processDeathSystem(nextState);
  }

  if (turnsElapsed > 1) {
    nextState = invalidateDerivedWorldCaches(nextState);
  }

  return nextState;
}

function formatBulkEventSummary(evt: GameEvent): string | undefined {
  if (evt.summary) return evt.summary;
  if (evt.type === GameEventType.SchemeAdvanced) {
    const areaNote = evt.targetAreaId ? ` targeting ${evt.targetAreaId}` : '';
    return `Villain scheme "${evt.schemeId}" advanced to phase ${evt.newPhase}${areaNote}.`;
  }
  if (evt.type === GameEventType.SchemeMutatedArea) {
    return `Villain agents shifted conditions in ${evt.areaId}.`;
  }
  return undefined;
}

/** Threshold of elapsed hours that refreshes long-rest resource pools during bulk time skips. */
const LONG_REST_REFRESH_HOURS = 8;

/** Hours in a full day boundary that refreshes daily resource pools during bulk time skips. */
const DAILY_REFRESH_HOURS = 24;

interface BulkCadenceContext {
  readonly cadence: ResolvedSimulationCadenceConfig;
  readonly effectiveSchemeInterval: number;
  readonly secondsPerGlobalTurn: number;
  readonly secondsPerHour: number;
}

function buildBulkCadenceContext(state: GameState): BulkCadenceContext {
  const cadence = resolveSimulationCadenceConfig(state);
  const schemeMult = resolveAreaRestPressure(state).schemeTickMultiplier;
  const effectiveSchemeInterval =
    schemeMult > 0 ? Math.max(1, Math.round(cadence.schemeCadenceInterval / schemeMult)) : 0;
  const clock = getEffectiveWorldClockConfig(state);
  return {
    cadence,
    effectiveSchemeInterval,
    secondsPerGlobalTurn: clock.secondsPerGlobalTurn,
    secondsPerHour: MINUTES_PER_HOUR * SECONDS_PER_MINUTE
  };
}

/**
 * Executes a single GCD-aligned macro-cadence step of up to `BULK_CADENCE_STEP_SIZE` turns,
 * evaluating Narrative, Nemesis, Rivalry, Scheme, and World Events on their interval multiples
 * and capturing newly emitted world event summaries.
 */
function stepBulkMacroCadence(
  state: GameState,
  stepTurns: number,
  collectedSummaries: string[],
  seenEventIds: Set<string>,
  ctx: BulkCadenceContext
): GameState {
  const prevTurn = state.globalTurn || 0;
  const targetTurn = prevTurn + stepTurns;
  const prevBudget = state.dramaTracker.globalBudget;
  const { cadence, effectiveSchemeInterval, secondsPerGlobalTurn, secondsPerHour } = ctx;
  const nextBudget = Math.min(cadence.maxGlobalDramaBudget, prevBudget + stepTurns * cadence.dramaBudgetRegenPerTurn);

  let nextState: GameState = {
    ...state,
    globalTurn: targetTurn,
    dramaTracker:
      nextBudget === prevBudget
        ? state.dramaTracker
        : {
            ...state.dramaTracker,
            globalBudget: nextBudget
          }
  };

  for (let t = prevTurn + 1; t <= targetTurn; t++) {
    const firesNarrative = t % cadence.localNarrativeTickInterval === 0;
    const firesNemesis = t % cadence.nemesisEvaluationInterval === 0;
    const firesRivalry = t % cadence.rivalryEvaluationInterval === 0;
    const firesScheme = effectiveSchemeInterval > 0 && t % effectiveSchemeInterval === 0;
    const firesWorldEvent = t % cadence.worldEventTickInterval === 0;

    if (
      !firesNarrative &&
      !firesNemesis &&
      !firesRivalry &&
      !firesScheme &&
      !firesWorldEvent &&
      nextState.events.length === 0
    ) {
      continue;
    }

    let stepped = nextState.globalTurn === t ? nextState : { ...nextState, globalTurn: t };

    if (firesNarrative) {
      stepped = tickPendingKnowledge(stepped);
      stepped = tickPendingRumors(stepped);
      stepped = cullStaleAndConfirmedRumors(stepped);
      stepped = processPersonalitySystem(stepped);
      stepped = evaluateAllActorsPsychologyMood(stepped);
    }
    if (firesNemesis) {
      stepped = processNemesisSystem(stepped);
    }
    if (firesRivalry) {
      stepped = processRivalries(stepped);
    }
    if (firesScheme) {
      for (const mastermindId of queryEntities(stepped, [ComponentType.Scheme])) {
        stepped = processSchemeTurn(stepped, mastermindId);
      }
    }
    if (firesWorldEvent) {
      stepped = processWorldEvents(stepped);
    }

    if (stepped.events.length > 0) {
      stepped = processKnowledgePropagationEvents(stepped);
      stepped = processRumorPropagationEvents(stepped);
      for (const evt of stepped.events) {
        const summary = formatBulkEventSummary(evt);
        if (!summary) continue;
        const evtKey = evt.id ?? summary;
        if (!seenEventIds.has(evtKey)) {
          seenEventIds.add(evtKey);
          collectedSummaries.push(summary);
        }
      }
      stepped = { ...stepped, events: [] };
    }
    nextState = stepped;
  }

  const finalizedTurnState = nextState.globalTurn === targetTurn ? nextState : { ...nextState, globalTurn: targetTurn };
  const prevHours = Math.floor((Math.max(0, prevTurn) * secondsPerGlobalTurn) / secondsPerHour);
  const nextHours = Math.floor((Math.max(0, targetTurn) * secondsPerGlobalTurn) / secondsPerHour);
  if (nextHours <= prevHours) {
    return finalizedTurnState;
  }
  return applyElapsedWorldHours(finalizedTurnState, prevTurn, targetTurn);
}

function refreshResourcePoolsForBulkElapsedTurns(
  state: GameState,
  prevTurn: number,
  nextTurn: number,
  secondsPerGlobalTurn: number,
  secondsPerHour: number
): GameState {
  const prevHours = (Math.max(0, prevTurn) * secondsPerGlobalTurn) / secondsPerHour;
  const nextHours = (Math.max(0, nextTurn) * secondsPerGlobalTurn) / secondsPerHour;
  const crossedRest = Math.floor(nextHours / LONG_REST_REFRESH_HOURS) > Math.floor(prevHours / LONG_REST_REFRESH_HOURS);
  const crossedDay =
    Math.floor(nextHours / DAILY_REFRESH_HOURS) > Math.floor(prevHours / DAILY_REFRESH_HOURS) ||
    computeCalendarDayFromState(state) > computeCalendarDayFromState({ ...state, globalTurn: prevTurn });
  if (!crossedRest && !crossedDay) return state;

  const cycles: ResourceRefreshCycle[] = [];
  if (crossedRest || crossedDay) {
    cycles.push('short_rest', 'rest_8h');
  }
  if (crossedDay) {
    cycles.push('daily');
  }

  let nextState = state;
  for (const entityId of state.entities) {
    for (const cycle of cycles) {
      nextState = refreshActorAndEquipmentResourcePools(nextState, entityId, cycle);
    }
  }
  return nextState;
}

/**
 * Advances world time synchronously by `turns`:
 * 1. Advances `globalTurn`, Drama Budget, and Tier 2/3 macro simulations (`Nemesis`, `Rivalry`, `World Events`, `Rumors`).
 * 2. Advances domain-owned local elapsed-time resolvers (statuses, breath, light emitters, crossings, fields, alertness, corpses) on each step.
 * 3. Applies normal hunger progression (`rules.hunger.satiationLossPerStandardTurn`) for the player.
 * 4. Aborts cleanly if `shouldInterrupt` returns a non-empty interruption reason after any step.
 */
export function advanceWorldTimeBulk(
  state: GameState,
  turns: number,
  playerId?: EntityId,
  shouldInterrupt?: (currentState: GameState) => string | undefined
): BulkTimeAdvanceResult {
  if (turns <= 0) {
    return { state, turnsAdvanced: 0, summaryEvents: [] };
  }

  const summaryEvents: string[] = [];
  const seenEventIds = new Set<string>();
  const cadenceCtx = buildBulkCadenceContext(state);
  let nextState = state;
  let remaining = turns;
  let advanced = 0;
  let interruptedReason: string | undefined;

  while (remaining > 0) {
    const prevChecks = snapshotPlayerAfflictionChecks(nextState, playerId);
    const stepCap = getLocalHazardStepCap(nextState, BULK_CADENCE_STEP_SIZE);
    const step = Math.min(stepCap, remaining);
    nextState = stepBulkMacroCadence(nextState, step, summaryEvents, seenEventIds, cadenceCtx);
    nextState = advanceLocalElapsedTimeByTurns(nextState, step, { skipAnalyticalGridCatchUp: true });
    remaining -= step;
    advanced += step;

    const playerDeadReason =
      playerId !== undefined && isActorCollapsedOrDead(nextState, playerId)
        ? 'You collapsed or died during the time skip!'
        : undefined;
    const afflictionInterruptReason = findPlayerAfflictionInterruptReason(nextState, playerId, prevChecks);
    const reason = shouldInterrupt?.(nextState) ?? playerDeadReason ?? afflictionInterruptReason;
    if (reason) {
      interruptedReason = reason;
      break;
    }
  }

  const initialTurn = state.globalTurn || 0;
  if (playerId !== undefined && advanced > 0) {
    nextState = processHungerTick(nextState, playerId, advanced * STANDARD_ENERGY_PER_TURN);
  }
  if (advanced > 0) {
    nextState = refreshResourcePoolsForBulkElapsedTurns(
      nextState,
      initialTurn,
      nextState.globalTurn || 0,
      cadenceCtx.secondsPerGlobalTurn,
      cadenceCtx.secondsPerHour
    );
    nextState = applyAnalyticalActiveGridCatchUp(nextState, advanced);
    nextState = applyAnalyticalActorCatchUp(nextState);
    nextState = applyColonyAreaCatchUp(nextState, nextState.currentAreaId);
    nextState = flushMacroWorldSyncForBulkTurns(nextState);
    nextState = invalidateDerivedWorldCaches(nextState);
  }

  return {
    state: nextState,
    turnsAdvanced: advanced,
    summaryEvents,
    ...(interruptedReason !== undefined ? { interruptedReason } : {})
  };
}

/**
 * Asynchronous chunked variant of `advanceWorldTimeBulk` for browser UI overlays,
 * yielding once per `BULK_REST_CHUNK_TURNS` chunk so progress bars and cycling ellipses animate smoothly.
 */
export async function advanceWorldTimeBulkAsync(
  state: GameState,
  turns: number,
  playerId: EntityId | undefined,
  onProgress?: (fraction: number) => void,
  shouldInterrupt?: (currentState: GameState) => string | undefined
): Promise<BulkTimeAdvanceResult> {
  if (turns <= 0) {
    onProgress?.(1);
    return { state, turnsAdvanced: 0, summaryEvents: [] };
  }

  const summaryEvents: string[] = [];
  const seenEventIds = new Set<string>();
  const cadenceCtx = buildBulkCadenceContext(state);
  let nextState = state;
  let completed = 0;
  let interruptedReason: string | undefined;

  while (completed < turns && interruptedReason === undefined) {
    const preChunkInterrupt = shouldInterrupt?.(nextState);
    if (preChunkInterrupt) {
      interruptedReason = preChunkInterrupt;
      break;
    }
    const chunk = Math.min(BULK_REST_CHUNK_TURNS, turns - completed);
    let chunkRemaining = chunk;
    while (chunkRemaining > 0) {
      const prevChecks = snapshotPlayerAfflictionChecks(nextState, playerId);
      const stepCap = getLocalHazardStepCap(nextState, BULK_CADENCE_STEP_SIZE);
      const step = Math.min(stepCap, chunkRemaining);
      nextState = stepBulkMacroCadence(nextState, step, summaryEvents, seenEventIds, cadenceCtx);
      nextState = advanceLocalElapsedTimeByTurns(nextState, step, { skipAnalyticalGridCatchUp: true });
      chunkRemaining -= step;
      completed += step;

      const playerDeadReason =
        playerId !== undefined && isActorCollapsedOrDead(nextState, playerId)
          ? 'You collapsed or died during the time skip!'
          : undefined;
      const afflictionInterruptReason = findPlayerAfflictionInterruptReason(nextState, playerId, prevChecks);
      const reason = shouldInterrupt?.(nextState) ?? playerDeadReason ?? afflictionInterruptReason;
      if (reason) {
        interruptedReason = reason;
        break;
      }
    }
    onProgress?.(Math.min(1, completed / turns));
    if (completed < turns && interruptedReason === undefined) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  const initialTurn = state.globalTurn || 0;
  if (playerId !== undefined && completed > 0) {
    nextState = processHungerTick(nextState, playerId, completed * STANDARD_ENERGY_PER_TURN);
  }
  if (completed > 0) {
    nextState = refreshResourcePoolsForBulkElapsedTurns(
      nextState,
      initialTurn,
      nextState.globalTurn || 0,
      cadenceCtx.secondsPerGlobalTurn,
      cadenceCtx.secondsPerHour
    );
    nextState = applyAnalyticalActiveGridCatchUp(nextState, completed);
    nextState = applyAnalyticalActorCatchUp(nextState);
    nextState = applyColonyAreaCatchUp(nextState, nextState.currentAreaId);
    nextState = flushMacroWorldSyncForBulkTurns(nextState);
    nextState = invalidateDerivedWorldCaches(nextState);
  }

  return {
    state: nextState,
    turnsAdvanced: completed,
    summaryEvents,
    ...(interruptedReason !== undefined ? { interruptedReason } : {})
  };
}
