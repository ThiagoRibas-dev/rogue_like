import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { getEffectiveWorldClockConfig, readWorldClock } from '../../../systems/world_clock.system.ts';
import { ComponentType, type FighterComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35CompanionEntry } from '../types/dnd35e.types.ts';
import { syncActorCompanionsAndFamiliars } from './companion_sync.ts';

const DEFAULT_DAWN_START_HOUR = 5;

function getDawnStartHour(state: GameState): number {
  const dawnPhase = getEffectiveWorldClockConfig(state).phases.find((p) => p.id === 'dawn');
  return dawnPhase?.startHour ?? DEFAULT_DAWN_START_HOUR;
}

function hasDawnPassedSinceDeath(
  diedDay: number,
  diedHour: number,
  nowDay: number,
  nowHour: number,
  dawnHour: number
): boolean {
  if (diedHour < dawnHour) {
    return nowDay > diedDay || (nowDay === diedDay && nowHour >= dawnHour);
  }
  return (nowDay === diedDay + 1 && nowHour >= dawnHour) || nowDay > diedDay + 1;
}

/**
 * Checks whether any `respawnPolicy: 'next_dawn'` companion of `masterEntityId` has died
 * or been removed from the active entity roster, stamping `awaitingRespawnSinceDay` / `Hour`.
 */
export function syncDeadCompanionRespawnMarkers(state: GameState, masterEntityId: EntityId): GameState {
  const dndData = getDnD35EntityData(state, masterEntityId);
  const companions = dndData.companions;
  if (!companions || companions.length === 0) return state;

  const clock = readWorldClock(state);
  let changed = false;
  const nextCompanions = companions.map((entry): DnD35CompanionEntry => {
    if (entry.respawnPolicy !== 'next_dawn' || entry.awaitingRespawnSinceDay !== undefined) {
      return entry;
    }
    if (entry.entityId === undefined) return entry;
    const servantId = entry.entityId as EntityId;
    const fighter = getComponent(state, servantId, ComponentType.Fighter) as FighterComponent | undefined;
    const death = getComponent(state, servantId, ComponentType.Death);
    const isAlive = state.entities.includes(servantId) && fighter !== undefined && fighter.hp > 0 && !death;
    if (isAlive) return entry;

    changed = true;
    const { entityId: _deadId, ...rest } = entry;
    return {
      ...rest,
      awaitingRespawnSinceDay: clock.day,
      awaitingRespawnSinceHour: clock.hour
    };
  });

  if (!changed) return state;
  return setDnD35EntityData(state, masterEntityId, { ...dndData, companions: nextCompanions });
}

/**
 * Sweeps all entities carrying `next_dawn` companions: marks any newly fallen companions,
 * then respawns every awaiting companion once the WorldClock crosses the next dawn hour.
 */
export function processPendingDawnCompanionRespawns(state: GameState): GameState {
  let runningState = state;
  const clock = readWorldClock(runningState);
  const dawnHour = getDawnStartHour(runningState);

  for (const masterId of [...runningState.entities]) {
    runningState = syncDeadCompanionRespawnMarkers(runningState, masterId);
    const dndData = getDnD35EntityData(runningState, masterId);
    const companions = dndData.companions;
    if (!companions || companions.length === 0) continue;

    let anyReady = false;
    const respawnedNames: string[] = [];
    const cleared = companions.map((entry): DnD35CompanionEntry => {
      if (
        entry.respawnPolicy !== 'next_dawn' ||
        entry.awaitingRespawnSinceDay === undefined ||
        entry.awaitingRespawnSinceHour === undefined
      ) {
        return entry;
      }
      if (
        !hasDawnPassedSinceDeath(
          entry.awaitingRespawnSinceDay,
          entry.awaitingRespawnSinceHour,
          clock.day,
          clock.hour,
          dawnHour
        )
      ) {
        return entry;
      }
      anyReady = true;
      respawnedNames.push(entry.name ?? entry.raceId.replace(/_/g, ' '));
      const { awaitingRespawnSinceDay: _d, awaitingRespawnSinceHour: _h, entityId: _e, ...rest } = entry;
      return rest;
    });

    if (!anyReady) continue;
    runningState = setDnD35EntityData(runningState, masterId, { ...dndData, companions: cleared });
    runningState = syncActorCompanionsAndFamiliars(runningState, masterId);
    for (const displayName of respawnedNames) {
      runningState = addMessage(
        runningState,
        `${displayName} returns with the morning dawn!`,
        MessageLogCategory.System
      );
    }
  }

  return runningState;
}
