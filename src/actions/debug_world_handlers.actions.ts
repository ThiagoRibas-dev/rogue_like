import { DAYS_PER_SEASON, MACRO_WEATHER_KINDS, SEASONS_PER_YEAR } from '../constants/macro_world.constants.ts';
import { MINUTES_PER_HOUR, SECONDS_PER_MINUTE } from '../constants/world_clock.constants.ts';
import { getComponent } from '../core/ecs/ecs_core.ts';
import { forEachWorldEntity } from '../core/ecs/ecs_world_traversal.ts';
import { promoteEntity } from '../systems/chronicle.system.ts';
import { advanceMacroWorldTicks, applyMacroTickBatchToGameState } from '../systems/macro/macro_world.system.ts';
import { buildMacroSimContextWithRuleset } from '../systems/macro/settlement_registry.ts';
import { addMessage, MessageLogCategory } from '../systems/message.system.ts';
import { processRivalries } from '../systems/rivalry.system.ts';
import { processSchemeTurn } from '../systems/scheme.system.ts';
import {
  computeTurnsUntilPhase,
  getEffectiveWorldClockConfig,
  getTurnsPerDay,
  readCalendarContext
} from '../systems/world_clock.system.ts';
import { advanceWorldTimeBulk } from '../systems/world_time_skip.ts';
import { ComponentType, type SchemeComponent } from '../types/components.types.ts';
import { GameEventType, type ClueDiscoveredEvent, type SchemeMutatedAreaEvent } from '../types/events.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type {
  DebugAdvanceClockIntent,
  DebugFastForwardSchemesIntent,
  DebugMacroWorldActionIntent
} from '../types/intents/debug.intents.ts';
import type { MacroWeatherFront, MacroWeatherKind } from '../types/macro_world.types.ts';

const DEFAULT_CLOCK_HOURS = 1;
const MAX_CLOCK_JUMP_HOURS = 720;
const MAX_MACRO_TICKS = 30;
const WEATHER_KIND_SET: ReadonlySet<string> = new Set(MACRO_WEATHER_KINDS);

function sysMsg(state: GameState, msg: string): { state: GameState; success: boolean } {
  return { state: addMessage(state, msg, MessageLogCategory.System), success: false };
}

function computeTurnsUntilNextDayStart(state: GameState): number {
  const config = getEffectiveWorldClockConfig(state);
  const secondsPerHour = MINUTES_PER_HOUR * SECONDS_PER_MINUTE;
  const secondsPerDay = config.hoursPerDay * secondsPerHour;
  const startOffsetSeconds = config.startHour * secondsPerHour;
  const currentTotalSeconds = startOffsetSeconds + Math.max(0, state.globalTurn || 0) * config.secondsPerGlobalTurn;
  const secWithinDay = currentTotalSeconds % secondsPerDay;
  const remainingSec = secondsPerDay - secWithinDay;
  return Math.max(1, Math.ceil(remainingSec / Math.max(1, config.secondsPerGlobalTurn)));
}

/** Advances world clock time via `advanceWorldTimeBulk` honoring exact day, season, and festival boundaries. */
export function processDebugAdvanceClock(
  state: GameState,
  intent: DebugAdvanceClockIntent
): { state: GameState; success: boolean } {
  const config = getEffectiveWorldClockConfig(state);
  const turnsPerDay = Math.max(1, Math.round(getTurnsPerDay(state)));
  const turnsPerHour = Math.max(1, Math.round(turnsPerDay / Math.max(1, config.hoursPerDay)));
  let turnsToSkip = 0;

  if (intent.mode === 'hours') {
    const clampedHours = Math.max(1, Math.min(MAX_CLOCK_JUMP_HOURS, Math.trunc(intent.hours ?? DEFAULT_CLOCK_HOURS)));
    turnsToSkip = clampedHours * turnsPerHour;
  } else if (intent.mode === 'phase') {
    turnsToSkip = computeTurnsUntilPhase(state, intent.phaseId ?? 'dawn') ?? turnsPerHour;
  } else if (intent.mode === 'next_day') {
    turnsToSkip = computeTurnsUntilNextDayStart(state);
  } else if (intent.mode === 'next_season') {
    const currentCal = readCalendarContext(state);
    const daysToNextSeason = Math.max(1, DAYS_PER_SEASON - currentCal.seasonal.dayOfSeason + 1);
    turnsToSkip = computeTurnsUntilNextDayStart(state) + (daysToNextSeason - 1) * turnsPerDay;
  } else {
    const festivals = state.campaign.rules.calendarFestivals ?? [];
    if (festivals.length === 0) {
      return sysMsg(state, '[DEBUG] No calendar festivals are configured in this campaign.');
    }
    const maxScanDays = DAYS_PER_SEASON * SEASONS_PER_YEAR;
    const baseNextDayTurns = computeTurnsUntilNextDayStart(state);
    for (let dayOffset = 1; dayOffset <= maxScanDays; dayOffset++) {
      const candidateOffset = baseNextDayTurns + (dayOffset - 1) * turnsPerDay;
      if (readCalendarContext(state, candidateOffset).activeFestivalIds.length > 0) {
        turnsToSkip = candidateOffset;
        break;
      }
    }
    if (turnsToSkip <= 0) {
      return sysMsg(state, `[DEBUG] No scheduled calendar festival matched within the next ${maxScanDays} days.`);
    }
  }

  const res = advanceWorldTimeBulk(state, turnsToSkip, intent.entityId);
  const after = readCalendarContext(res.state);
  return sysMsg(
    res.state,
    `[DEBUG] Advanced clock ${res.turnsAdvanced} turns (Day ${after.clock.day} ${after.clock.phaseId}, ${after.seasonal.season}).`
  );
}

/** Advances Ring-2 macro world ticks or creates/clears regional weather fronts. */
export function processDebugMacroWorldAction(
  state: GameState,
  intent: DebugMacroWorldActionIntent
): { state: GameState; success: boolean } {
  if (!state.macroWorld) return sysMsg(state, '[DEBUG] No active macro world state initialized.');
  if (intent.mode === 'clear_weather') {
    return sysMsg(
      { ...state, macroWorld: { ...state.macroWorld, weatherFronts: [] } },
      '[DEBUG] Cleared all weather fronts.'
    );
  }
  if (intent.mode === 'spawn_weather') {
    const req = intent.weatherKind?.trim();
    const kind: MacroWeatherKind = req && WEATHER_KIND_SET.has(req) ? (req as MacroWeatherKind) : 'storm';
    const front: MacroWeatherFront = {
      id: `debug_front_${state.globalTurn}_${state.macroWorld.weatherFronts.length + 1}`,
      kind,
      x: 0,
      y: 0,
      radiusCells: 4,
      dx: 1,
      dy: 0,
      remainingTicks: 8
    };
    const nextMacro = { ...state.macroWorld, weatherFronts: [...state.macroWorld.weatherFronts, front] };
    return sysMsg({ ...state, macroWorld: nextMacro }, `[DEBUG] Spawned weather front '${kind}'.`);
  }
  const ticks = Math.max(1, Math.min(MAX_MACRO_TICKS, Math.trunc(intent.ticks ?? 1)));
  const batch = advanceMacroWorldTicks(
    state.macroWorld,
    state.macroWorld.currentTick + ticks,
    buildMacroSimContextWithRuleset(state.campaign)
  );
  return sysMsg(
    applyMacroTickBatchToGameState(state, batch),
    `[DEBUG] Advanced macro world ${ticks} tick(s) to tick ${batch.toTick}.`
  );
}

/** Fast-forwards all active mastermind schemes and rivalries by N iterations. */
export function processDebugFastForwardSchemes(
  state: GameState,
  intentFF: DebugFastForwardSchemesIntent
): { state: GameState; success: boolean } {
  let nextState = state;
  const masterminds: EntityId[] = [];
  forEachWorldEntity(state, (id, comps, _areaId, bucket) => {
    if ((bucket === 'active' || bucket === 'persistent') && comps[ComponentType.Scheme] !== undefined)
      masterminds.push(id);
  });
  if (masterminds.length === 0) return sysMsg(state, '[DEBUG] No masterminds found to fast-forward.');

  const startEventCount = nextState.events.length;
  for (let i = 0; i < intentFF.iterations; i++) {
    nextState = { ...nextState, globalTurn: nextState.globalTurn + 1 };
    for (const mastermindId of masterminds) nextState = processSchemeTurn(nextState, mastermindId);
    nextState = processRivalries(nextState);
  }
  for (const mut of nextState.events
    .slice(startEventCount)
    .filter((e) => e.type === GameEventType.SchemeMutatedArea) as SchemeMutatedAreaEvent[]) {
    nextState = addMessage(
      nextState,
      `[SIM-RECEIPT] Area mutated: ${mut.areaId} -> tags added: [${mut.tagsAdded.join(', ')}], budget mod: +${mut.budgetModifier}`,
      MessageLogCategory.System
    );
  }
  let cluesInjected = 0;
  for (const mastermindId of masterminds) {
    const schemeComp = getComponent(nextState, mastermindId, ComponentType.Scheme) as SchemeComponent | undefined;
    for (const minionId of schemeComp?.activeMinions ?? []) {
      const clueEvent: ClueDiscoveredEvent = {
        type: GameEventType.ClueDiscovered,
        clueId: `simulated_clue_${minionId}`,
        sourceEntityId: minionId,
        implicatesEntityId: mastermindId
      };
      nextState = { ...nextState, events: [...nextState.events, clueEvent] };
      cluesInjected++;
    }
  }
  return sysMsg(
    nextState,
    `[DEBUG] Fast-forwarded schemes ${intentFF.iterations} turns. Injected ${cluesInjected} simulated clues.`
  );
}

/** Promotes the specified target actor (or first available non-player actor) into the faction hierarchy. */
export function processDebugPromote(
  state: GameState,
  entityId: EntityId,
  explicitTargetId?: EntityId
): { state: GameState; success: boolean } {
  let targetEntityId: EntityId | undefined = explicitTargetId;
  if (targetEntityId !== undefined) {
    if (!getComponent(state, targetEntityId, ComponentType.Actor)) {
      return sysMsg(state, `[DEBUG] Entity #${targetEntityId} is not an actor.`);
    }
  } else {
    targetEntityId = state.entities.find(
      (id) =>
        id !== entityId &&
        getComponent(state, id, ComponentType.Actor) &&
        getComponent(state, id, ComponentType.Position)
    );
  }
  if (targetEntityId === undefined) return sysMsg(state, '[DEBUG] No actors available to promote.');
  return sysMsg(
    promoteEntity(state, targetEntityId),
    `[DEBUG] Promoted entity ${targetEntityId} to a notable character.`
  );
}
