import { AIAlertnessLevel } from '../../constants/schedule.constants.ts';
import {
  CHUNK_DIRTY_FLUID,
  CHUNK_DIRTY_PERSIST,
  CHUNK_DIRTY_TEMP,
  DEFAULT_AMBIENT_TEMP_C,
  FLUID_DEPTH_MASK,
  FLUID_KIND_MASK,
  FLUID_KIND_SHIFT,
  SHALLOW_EVAPORATION_TURNS,
  TEMP_AMBIENT_RELAXATION_LAMBDA,
  TEMP_CONVERGENCE_EPSILON_C
} from '../../constants/world_chunk.constants.ts';
import { addComponent, getComponent, getPlayerEntityId, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { isTileKeyInFov } from '../../map/map_accessor.ts';
import { cloneWorldChunk } from '../../map/world_chunk.ts';
import {
  type AIComponent,
  ComponentType,
  type ControllerLinkComponent,
  type FighterComponent,
  type InventoryComponent,
  type LifeCycleComponent,
  type NeedsComponent,
  type PositionComponent,
  type ScheduleComponent
} from '../../types/components.types.ts';
import type { EntityId, FinitePhysicsSlice, GameState } from '../../types/game-state.types.ts';
import type { WorldChunk } from '../../types/world-chunk.types.ts';
import { isHostile } from '../../utils/faction.ts';
import { resolveFluidBehaviorProfileByCode } from '../../utils/fluid_profiles.ts';
import { processDeathSystem } from '../death.system.ts';
import { applyCropPlotCatchUp, emitDelegatedFarmingDesignations } from '../labor/farming.system.ts';
import { applyPastureHusbandryCatchUp, emitPastureCareDesignations } from '../labor/pasture.system.ts';
import { applySettlementEconomyCatchUp } from '../labor/settlement_economy.system.ts';
import { syncActorLifeCycleToTurn } from '../lifecycle/age_stage.system.ts';
import {
  advanceAreaIncubatingEggs,
  deliverDueGestation,
  hatchCarriedIncubatingEggs
} from '../lifecycle/gestation_egg.system.ts';
import { syncActorNeedsToTurn } from '../psychology/needs.system.ts';
import {
  bindActorSchedulePlaces,
  relocateActorToCoord,
  resolveActiveScheduleBlock,
  resolveScheduleTargetAnchor
} from '../schedule.system.ts';

function settleTemperatureValue(
  tempC: number,
  ambientTempC: number,
  factor: number
): {
  readonly nextTemp: number;
  readonly settled: boolean;
} {
  const relaxed = Math.round(ambientTempC + (tempC - ambientTempC) * factor);
  if (Math.abs(relaxed - ambientTempC) <= TEMP_CONVERGENCE_EPSILON_C) {
    return { nextTemp: ambientTempC, settled: true };
  }
  return { nextTemp: relaxed, settled: false };
}

function evaporateShallowFluidByte(byte: number, deltaTurns: number): number {
  if (byte === 0) return 0;
  const depth = byte & FLUID_DEPTH_MASK;
  const kindCode = (byte & FLUID_KIND_MASK) >> FLUID_KIND_SHIFT;
  const profile = resolveFluidBehaviorProfileByCode(kindCode);
  if (depth === 1 && deltaTurns >= SHALLOW_EVAPORATION_TURNS && profile?.evaporatesWhenShallow === true) {
    return 0;
  }
  return byte;
}

/**
 * Computes closed-form $O(N_{\text{cells}})$ analytical sleep catch-up on a dormant `WorldChunk`
 * when it wakes from storage (`deltaTurns = currentTurn - chunk.lastSimulatedTurn`).
 *
 * Avoids any per-turn tick loop across arbitrary sleep durations:
 * - Exponentially relaxes cell temperatures toward `ambientTempC`.
 * - Evaporates isolated shallow (`1/7`) water/oil puddles once `deltaTurns >= SHALLOW_EVAPORATION_TURNS`.
 * - Clears `CHUNK_DIRTY_TEMP` / `CHUNK_DIRTY_FLUID` when planes have fully settled.
 */
export function applyAnalyticalChunkCatchUp(
  chunk: WorldChunk,
  currentTurn: number,
  ambientTempC: number = DEFAULT_AMBIENT_TEMP_C
): WorldChunk {
  const deltaTurns = Math.max(0, Math.floor(currentTurn - chunk.lastSimulatedTurn));
  if (deltaTurns <= 0) {
    return chunk.lastSimulatedTurn === currentTurn ? chunk : { ...chunk, lastSimulatedTurn: currentTurn };
  }

  const tempFactor = Math.exp(-TEMP_AMBIENT_RELAXATION_LAMBDA * deltaTurns);
  const needsTempPass = (chunk.dirtyFlags & CHUNK_DIRTY_TEMP) !== 0;
  const needsFluidPass = (chunk.dirtyFlags & CHUNK_DIRTY_FLUID) !== 0 && deltaTurns >= SHALLOW_EVAPORATION_TURNS;

  if (!needsTempPass && !needsFluidPass) {
    return { ...chunk, lastSimulatedTurn: currentTurn };
  }

  const cloned = cloneWorldChunk(chunk);
  let allTempSettled = true;
  let hasFluidRemaining = false;
  let mutated = false;

  const cellCount = cloned.size * cloned.size;
  for (let i = 0; i < cellCount; i++) {
    if (needsTempPass) {
      const curT = cloned.temperature[i] ?? ambientTempC;
      const res = settleTemperatureValue(curT, ambientTempC, tempFactor);
      if (res.nextTemp !== curT) {
        cloned.temperature[i] = res.nextTemp;
        mutated = true;
      }
      if (!res.settled) {
        allTempSettled = false;
      }
    }

    const curF = cloned.fluid[i] ?? 0;
    if (needsFluidPass && curF !== 0) {
      const nextF = evaporateShallowFluidByte(curF, deltaTurns);
      if (nextF !== curF) {
        cloned.fluid[i] = nextF;
        mutated = true;
      }
      if (nextF !== 0) {
        hasFluidRemaining = true;
      }
    } else if (curF !== 0) {
      hasFluidRemaining = true;
    }
  }

  let nextDirtyFlags = cloned.dirtyFlags;
  if (needsTempPass && allTempSettled) {
    nextDirtyFlags &= ~CHUNK_DIRTY_TEMP;
  }
  if (needsFluidPass && !hasFluidRemaining) {
    nextDirtyFlags &= ~CHUNK_DIRTY_FLUID;
  }
  if (mutated) {
    nextDirtyFlags |= CHUNK_DIRTY_PERSIST;
  }

  return {
    ...cloned,
    dirtyFlags: nextDirtyFlags,
    lastSimulatedTurn: currentTurn
  };
}

function applyAnalyticalFiniteSliceCatchUp(
  slice: FinitePhysicsSlice,
  currentTurn: number,
  ambientTempC: number
): FinitePhysicsSlice {
  const deltaTurns = Math.max(0, Math.floor(currentTurn - slice.lastSimulatedTurn));
  if (deltaTurns <= 0) {
    return slice.lastSimulatedTurn === currentTurn ? slice : { ...slice, lastSimulatedTurn: currentTurn };
  }

  const tempFactor = Math.exp(-TEMP_AMBIENT_RELAXATION_LAMBDA * deltaTurns);
  const needsTempPass = (slice.dirtyFlags & CHUNK_DIRTY_TEMP) !== 0;
  const needsFluidPass = (slice.dirtyFlags & CHUNK_DIRTY_FLUID) !== 0 && deltaTurns >= SHALLOW_EVAPORATION_TURNS;

  if (!needsTempPass && !needsFluidPass) {
    return { ...slice, lastSimulatedTurn: currentTurn };
  }

  const nextTemp = needsTempPass ? [...slice.temperature] : slice.temperature;
  const nextFluid = needsFluidPass ? [...slice.fluid] : slice.fluid;
  let allTempSettled = true;
  let hasFluidRemaining = false;

  for (let i = 0; i < slice.fluid.length; i++) {
    if (needsTempPass) {
      const curT = slice.temperature[i] ?? ambientTempC;
      const res = settleTemperatureValue(curT, ambientTempC, tempFactor);
      (nextTemp as number[])[i] = res.nextTemp;
      if (!res.settled) allTempSettled = false;
    }
    const curF = slice.fluid[i] ?? 0;
    if (needsFluidPass && curF !== 0) {
      const nextF = evaporateShallowFluidByte(curF, deltaTurns);
      (nextFluid as number[])[i] = nextF;
      if (nextF !== 0) hasFluidRemaining = true;
    } else if (curF !== 0) {
      hasFluidRemaining = true;
    }
  }

  let nextDirtyFlags = slice.dirtyFlags;
  if (needsTempPass && allTempSettled) nextDirtyFlags &= ~CHUNK_DIRTY_TEMP;
  if (needsFluidPass && !hasFluidRemaining) nextDirtyFlags &= ~CHUNK_DIRTY_FLUID;

  return {
    ...slice,
    fluid: nextFluid,
    temperature: nextTemp,
    dirtyFlags: nextDirtyFlags,
    lastSimulatedTurn: currentTurn
  };
}

/**
 * Applies closed-form analytical catch-up across every loaded chunk or finite physics slice
 * in `state.map` (used during bulk time-skips and dormant area wakes).
 */
export function applyAnalyticalActiveGridCatchUp(
  state: GameState,
  deltaTurns: number,
  ambientTempC: number = DEFAULT_AMBIENT_TEMP_C
): GameState {
  if (deltaTurns <= 0) return state;
  const effectiveTurn = state.globalTurn;
  const grid = state.map.chunkGrid;

  if (grid !== undefined) {
    let anyChanged = false;
    const nextChunks = new Map(grid.chunks);
    for (const [key, chunk] of grid.chunks.entries()) {
      const targetChunk =
        chunk.lastSimulatedTurn > effectiveTurn - deltaTurns
          ? { ...chunk, lastSimulatedTurn: effectiveTurn - deltaTurns }
          : chunk;
      const updated = applyAnalyticalChunkCatchUp(targetChunk, effectiveTurn, ambientTempC);
      if (updated !== chunk) {
        nextChunks.set(key, updated);
        anyChanged = true;
      }
    }
    if (!anyChanged) return state;
    return {
      ...state,
      map: {
        ...state.map,
        chunkGrid: { ...grid, chunks: nextChunks }
      }
    };
  }

  const slices = state.map.physicsOverlay?.slices;
  if (!slices) return state;

  let anyChanged = false;
  const nextSlices: Record<number, FinitePhysicsSlice> = {};
  for (const [zStr, slice] of Object.entries(slices)) {
    const z = Number(zStr);
    const baselineSlice =
      slice.lastSimulatedTurn > effectiveTurn - deltaTurns
        ? { ...slice, lastSimulatedTurn: effectiveTurn - deltaTurns }
        : slice;
    const updated = applyAnalyticalFiniteSliceCatchUp(baselineSlice, effectiveTurn, ambientTempC);
    nextSlices[z] = updated;
    if (updated !== slice) anyChanged = true;
  }

  if (!anyChanged) return state;
  return {
    ...state,
    map: {
      ...state.map,
      physicsOverlay: { slices: nextSlices }
    }
  };
}

/**
 * Analytical LOD catch-up SPOC shared across chunk streaming wakes, area re-entries, and bulk time skips.
 *
 * Visibility invariant (`!isTileKeyInFov`):
 * - Offscreen (`!inFov`), living, non-player, non-combat actors with `ScheduleComponent` deterministically
 *   relocate onto their scheduled `place:*` anchor (updating `spatialIndex`) and receive closed-form
 *   schedule-weighted needs catch-up via `syncActorNeedsToTurn`.
 * - Actors visible in player FOV (or the player / active hostiles / followers) are never teleported and
 *   receive monotonic discrete `syncActorNeedsToTurn`.
 */
export function applyAnalyticalActorCatchUp(state: GameState, candidateEntityIds?: ReadonlyArray<EntityId>): GameState {
  const candidates = candidateEntityIds ? [...candidateEntityIds] : [...state.entities];
  if (candidates.length === 0) return state;

  let nextState = state;
  const targetTurn = nextState.globalTurn ?? 0;
  const playerId = getPlayerEntityId(nextState);
  let anyNaturalDeathTriggered = false;

  for (const entityId of candidates) {
    if (!nextState.entities.includes(entityId)) continue;
    const fighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
    if (fighter && fighter.hp <= 0) continue;

    const isPlayer = entityId === playerId || isPlayerEntity(nextState, entityId);
    const pos = getComponent(nextState, entityId, ComponentType.Position) as PositionComponent | undefined;
    const schedule = getComponent(nextState, entityId, ComponentType.Schedule) as ScheduleComponent | undefined;
    const needs = getComponent(nextState, entityId, ComponentType.Needs) as NeedsComponent | undefined;
    const lifeCycle = getComponent(nextState, entityId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
    const inventory = getComponent(nextState, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
    const hasCarriedEggs =
      inventory !== undefined &&
      inventory.items.some((itemId) => {
        const eggLc = getComponent(nextState, itemId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
        return eggLc?.eggIncubation !== undefined;
      });

    if (lifeCycle !== undefined && lifeCycle.eggIncubation === undefined) {
      const wasAlreadyDead = getComponent(nextState, entityId, ComponentType.Death) !== undefined;
      nextState = syncActorLifeCycleToTurn(nextState, entityId, targetTurn);
      if (getComponent(nextState, entityId, ComponentType.Death) === undefined) {
        nextState = deliverDueGestation(nextState, entityId, targetTurn).state;
      } else if (!wasAlreadyDead) {
        anyNaturalDeathTriggered = true;
      }
    }
    if (hasCarriedEggs && getComponent(nextState, entityId, ComponentType.Death) === undefined) {
      nextState = hatchCarriedIncubatingEggs(nextState, entityId, targetTurn);
    }

    if (getComponent(nextState, entityId, ComponentType.Death) !== undefined) continue;
    if (!schedule && !needs) continue;

    const isVisibleToPlayer = pos !== undefined && isTileKeyInFov(nextState, pos.x, pos.y, pos.z ?? 0);
    const ai = getComponent(nextState, entityId, ComponentType.AI) as AIComponent | undefined;
    const controllerLink = getComponent(nextState, entityId, ComponentType.ControllerLink) as
      ControllerLinkComponent | undefined;
    const isAlertCombatant = ai?.alertnessState === AIAlertnessLevel.Alerted;
    const isActiveHostile = playerId !== undefined && isHostile(nextState, entityId, playerId);
    const isLinkedCompanion = controllerLink !== undefined && controllerLink.controllerEntityId === playerId;

    if (!isPlayer && !isVisibleToPlayer && schedule && !isAlertCombatant && !isActiveHostile && !isLinkedCompanion) {
      nextState = bindActorSchedulePlaces(nextState, entityId);
      const boundSchedule = getComponent(nextState, entityId, ComponentType.Schedule) as ScheduleComponent | undefined;
      const activeBlock = boundSchedule ? resolveActiveScheduleBlock(nextState, boundSchedule) : undefined;
      if (boundSchedule && activeBlock) {
        const targetAnchor = resolveScheduleTargetAnchor(nextState, entityId, activeBlock);
        if (targetAnchor && targetAnchor.areaId === nextState.currentAreaId) {
          nextState = relocateActorToCoord(nextState, entityId, targetAnchor, { avoidPlayerFov: true });
        }
        const latestSchedule = getComponent(nextState, entityId, ComponentType.Schedule) as
          ScheduleComponent | undefined;
        if (latestSchedule) {
          nextState = addComponent(nextState, entityId, {
            ...latestSchedule,
            currentActivityId: activeBlock.activityId,
            currentBlockLabel: activeBlock.label ?? activeBlock.activityId,
            lastScheduleSyncTurn: targetTurn
          });
        }
      }
      if (needs) {
        nextState = syncActorNeedsToTurn(
          nextState,
          entityId,
          targetTurn,
          boundSchedule ? { offscreenSchedule: boundSchedule } : undefined
        );
      }
      continue;
    }

    if (needs) {
      nextState = syncActorNeedsToTurn(
        nextState,
        entityId,
        targetTurn,
        !isPlayer && !isVisibleToPlayer && schedule ? { offscreenSchedule: schedule } : undefined
      );
    }
  }

  if (anyNaturalDeathTriggered) {
    nextState = processDeathSystem(nextState);
  }

  return nextState;
}

/**
 * Lightweight periodic life-cycle synchronization SPOC invoked during normal turn-by-turn cadence
 * (`simulation_cadence.ts`) so active actors age, deliver due gestations, hatch carried eggs, and
 * trigger natural old-age mortality without requiring rest or area transitions.
 *
 * @param state Current immutable GameState.
 * @param targetTurn Current global turn watermark.
 * @returns Updated GameState.
 */
export function syncActiveActorsLifeCycleToTurn(state: GameState, targetTurn: number): GameState {
  let nextState = state;
  let anyNaturalDeathTriggered = false;
  const candidates = [...nextState.entities];

  for (const entityId of candidates) {
    if (!nextState.entities.includes(entityId)) continue;
    const fighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
    if (fighter && fighter.hp <= 0) continue;

    const lifeCycle = getComponent(nextState, entityId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
    if (lifeCycle !== undefined && lifeCycle.eggIncubation === undefined) {
      const wasAlreadyDead = getComponent(nextState, entityId, ComponentType.Death) !== undefined;
      nextState = syncActorLifeCycleToTurn(nextState, entityId, targetTurn);
      if (getComponent(nextState, entityId, ComponentType.Death) === undefined) {
        nextState = deliverDueGestation(nextState, entityId, targetTurn).state;
      } else if (!wasAlreadyDead) {
        anyNaturalDeathTriggered = true;
      }
    }

    if (getComponent(nextState, entityId, ComponentType.Death) !== undefined) continue;
    const inventory = getComponent(nextState, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
    if (
      inventory !== undefined &&
      inventory.items.some((itemId) => {
        const eggLc = getComponent(nextState, itemId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
        return eggLc?.eggIncubation !== undefined;
      })
    ) {
      nextState = hatchCarriedIncubatingEggs(nextState, entityId, targetTurn);
    }
  }

  if (anyNaturalDeathTriggered) {
    nextState = processDeathSystem(nextState);
  }

  return nextState;
}

/**
 * Unified monotonic $O(1)$ colony & area lifecycle catch-up SPOC advancing incubating floor eggs,
 * crop plots, pasture forage/livestock yields, and delegated shopkeeper/innkeeper/shipping/tax economy for `areaId`.
 * Strictly idempotent on repeated invocations at the same `globalTurn`.
 */
export function applyColonyAreaCatchUp(state: GameState, areaId: string = state.currentAreaId): GameState {
  let nextState = advanceAreaIncubatingEggs(state, state.globalTurn ?? 0);
  if (!nextState.colonyState) return nextState;
  nextState = applyCropPlotCatchUp(nextState, areaId).state;
  nextState = applyPastureHusbandryCatchUp(nextState, areaId).state;
  nextState = applySettlementEconomyCatchUp(nextState, areaId).state;
  nextState = emitDelegatedFarmingDesignations(nextState, areaId);
  nextState = emitPastureCareDesignations(nextState, areaId);
  return nextState;
}
