/**
 * @file Ruleset-agnostic party rest safety evaluation, watch-chunked camp ambush resolution,
 * sleeping actor awareness, bulk time-skip world-event digesting, and wait-until-diurnal-phase
 * simulation primitives for any RPG ruleset cartridge.
 */

import { getTurnsPerHour } from '../utils/duration.ts';
import { resolveFieldBehaviorProfile } from '../utils/field_profiles.ts';
import { getComponent } from '../core/ecs/ecs_core.ts';
import { refreshActorAndEquipmentResourcePools } from '../core/ecs/ecs_lifecycle.ts';
import { getEntitiesAtPosition } from '../core/ecs/ecs_spatial.ts';
import { spawnEntity } from '../core/ecs/ecs_spawner.ts';
import { rng } from '../core/rng.ts';
import { getRuleset } from '../rulesets/registry.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type HungerComponent,
  type InventoryComponent,
  type ItemComponent,
  type LightEmitterComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  type TagsComponent
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { has3DLineOfSight } from '../map/fov_3d.ts';
import { getTileDefAt, isInMapBounds } from '../map/map_accessor.ts';
import { getPlayerCompanions } from './companion_commands.system.ts';
import { queryActiveFieldsAtPosition } from './field.system.ts';
import { getHungerState, HungerState } from './hunger.system.ts';
import { isPositionIlluminatedByActiveLightEmitter } from './light_emitter.system.ts';
import { triggerActiveAreaRespawnIfDue } from './map/map_wake_respawn.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import {
  collectSuspendedStatusSets,
  isStatusEffectSuspended,
  removeStatusEffect,
  resolveStatusDefForEffect
} from './status-effect.system.ts';
import {
  computeTurnsUntilPhase,
  getEffectiveWorldClockConfig,
  formatWorldClockShort,
  getClockPhaseLabel,
  isActorThreatenedByVisibleHostiles,
  readWorldClock,
  resolveAreaRestPressure
} from './world_clock.system.ts';
import {
  advanceWorldTimeBulk,
  advanceWorldTimeBulkAsync,
  isActorCollapsedOrDead,
  type BulkTimeAdvanceResult
} from './world_time_skip.ts';

/** Maximum world event summary lines appended to the message log after resting or waiting. */
const MAX_REST_DIGEST_LINES = 5;

/** Declarative tag identifying camp bedding/shelter items (`bedroll`, `winter_blanket`, `tent`). */
const CAMP_GEAR_TAG = 'camp_gear';

/** Declarative tag identifying carried light source items (`torch`, `hooded_lantern`, `bullseye_lantern`). */
const LIGHT_SOURCE_TAG = 'light_source';

/** Ambush chance reduction granted per distinct camp gear item carried by the party (`3%`). */
const CAMP_GEAR_RISK_REDUCTION_PER_ITEM = 0.03;

/** Maximum cumulative ambush chance reduction from camp gear (`9%`). */
const MAX_CAMP_GEAR_RISK_REDUCTION = 0.09;

/** Additional ambush chance reduction granted by an active camp light or campfire (`3%`). */
const CAMP_LIGHT_RISK_REDUCTION = 0.03;

/** Default watch perception Spot/Listen DC to detect an approaching camp ambush before surprise (`15`). */
export const DEFAULT_WATCH_AMBUSH_SPOT_DC = 15;

/** D&D 3.5e Listen check penalty applied while an actor is sleeping (`-10`). */
export const SLEEPING_AWARENESS_PENALTY = -10;

/** Canonical status effect ID representing a sleeping actor (`'sleeping'`). */
export const SLEEPING_STATUS_ID = 'sleeping';

/** Minimum Chebyshev tile distance from the player when spawning a camp ambush patrol (`2`). */
const AMBUSH_SPAWN_MIN_DIST = 2;

/** Maximum Chebyshev tile distance from the player when spawning a camp ambush patrol (`6`). */
const AMBUSH_SPAWN_MAX_DIST = 6;

/** Fallback d20 die sides (`20`). */
const D20_SIDES = 20;

/** Result of evaluating whether an actor and active party can safely rest, camp, or prepare actions. */
interface RestSafetyEvaluation {
  readonly safe: boolean;
  readonly reason?: string | undefined;
}

/** Summary of a party's camp preparedness from carried bedding/shelter gear and lighting. */
export interface CampPreparednessEvaluation {
  readonly campGearCount: number;
  readonly hasCampLight: boolean;
  readonly ambushRiskReduction: number;
}

/** Result of evaluating the highest watch awareness check across the party during a camp watch shift. */
export interface WatchAwarenessResult {
  readonly bestWatcherId: EntityId;
  readonly bestModifier: number;
  readonly naturalRoll: number;
  readonly totalRoll: number;
  readonly dc: number;
  readonly detectedAmbush: boolean;
}

/** Result of evaluating a single camp watch shift for wandering patrol ambushes. */
export interface WatchAmbushCycleResult {
  readonly state: GameState;
  readonly ambushed: boolean;
  readonly surprised: boolean;
  readonly effectiveAmbushChance: number;
  readonly spawnedEntityIds: ReadonlyArray<EntityId>;
  readonly watchAwareness?: WatchAwarenessResult | undefined;
}

/** Assignment of a party member to a single watch shift during a camp rest (`M219`). */
export interface CampWatchShiftAssignment {
  readonly shiftIndex: number;
  readonly watcherId: EntityId;
  readonly durationHours: number;
  readonly perceptionModifier: number;
  readonly ambushSpotDc: number;
}

/** Multi-shift rotating watch schedule resolved for a party (`M219`). */
export interface CampWatchRoster {
  readonly totalHours: number;
  readonly shiftDurationHours: number;
  readonly shifts: ReadonlyArray<CampWatchShiftAssignment>;
}

const DEFAULT_FULL_REST_HOURS = 8;

function resolveActorPerceptionModifier(state: Readonly<GameState>, actorId: EntityId): number {
  const ruleset = getRuleset(state.campaign?.manifest?.rulesetId);
  const watchCfg = state.campaign.rules.campWatch;
  const primarySkill = watchCfg?.watcherPerceptionSkillId ?? 'spot';
  const primaryMod = ruleset.getActorSkillModifier ? ruleset.getActorSkillModifier(state, actorId, primarySkill) : 0;
  const listenMod = ruleset.getActorSkillModifier ? ruleset.getActorSkillModifier(state, actorId, 'listen') : 0;
  return Math.max(primaryMod, listenMod);
}

function resolveRestAwarenessEnvironmentalDelta(state: Readonly<GameState>, actorId: EntityId): number {
  const restCfg = state.campaign.rules.rest;
  if (!restCfg) return 0;
  let delta = 0;
  const actorTags = (getComponent(state, actorId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const isProne =
    actorTags.includes('prone') || (statusComp?.activeEffects.some((e) => e.effectId === 'prone') ?? false);
  if (isProne && restCfg.proneAwarenessPenalty !== undefined) {
    delta += restCfg.proneAwarenessPenalty;
  }
  const pos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (pos && restCfg.coverAwarenessBonuses) {
    const tileTags = getTileDefAt(state, pos.x, pos.y, pos.z ?? 0)?.tags ?? [];
    for (const [coverTag, bonus] of Object.entries(restCfg.coverAwarenessBonuses)) {
      if (tileTags.includes(coverTag) || actorTags.includes(coverTag)) {
        delta += bonus;
      }
    }
  }
  return delta;
}

/**
 * Resolves a multi-shift rotating camp watch roster for `playerId` and active companions,
 * honoring `rules.campWatch` (`shiftDurationHours`, `defaultWatchShifts`, `defaultAmbushSpotDc`, `watcherPerceptionSkillId`).
 *
 * @param state Readonly GameState.
 * @param playerId Party anchor entity ID.
 * @param totalHours Total planned rest duration in hours (defaults to `8`).
 * @param explicitOrder Optional explicit watcher rotation order.
 * @returns Structured `CampWatchRoster`.
 */
export function resolveCampWatchSchedule(
  state: Readonly<GameState>,
  playerId: EntityId,
  totalHours = DEFAULT_FULL_REST_HOURS,
  explicitOrder?: ReadonlyArray<EntityId>
): CampWatchRoster {
  const watchCfg = state.campaign.rules.campWatch;
  const shiftDurationHours = Math.max(1, watchCfg?.shiftDurationHours ?? 2);
  const ambushSpotDc = watchCfg?.defaultAmbushSpotDc ?? DEFAULT_WATCH_AMBUSH_SPOT_DC;
  const shiftCount = Math.max(1, Math.ceil(totalHours / shiftDurationHours));
  const partyIds =
    explicitOrder && explicitOrder.length > 0
      ? [...explicitOrder]
      : Array.from(new Set<EntityId>([playerId, ...getPlayerCompanions(state, playerId)]));

  const shifts: CampWatchShiftAssignment[] = [];
  for (let i = 0; i < shiftCount; i++) {
    const watcherId = partyIds[i % partyIds.length]!;
    const perceptionModifier =
      resolveActorPerceptionModifier(state, watcherId) + resolveRestAwarenessEnvironmentalDelta(state, watcherId);
    shifts.push({
      shiftIndex: i,
      watcherId,
      durationHours: Math.min(shiftDurationHours, Math.max(1, totalHours - i * shiftDurationHours)),
      perceptionModifier,
      ambushSpotDc
    });
  }

  return {
    totalHours,
    shiftDurationHours,
    shifts
  };
}

/**
 * Checks declaratively whether `playerId` and all controlled companions are in safe conditions
 * to rest or wait, honoring `rules.rest` blocking flags and semantic tag gates.
 *
 * @param state Current immutable GameState.
 * @param playerId Player EntityId.
 * @returns `{ safe: true }` or `{ safe: false, reason }`.
 */
export function evaluateActorRestSafety(state: GameState, playerId: EntityId): RestSafetyEvaluation {
  const restCfg = state.campaign.rules.rest;
  const blockHostiles = restCfg?.blockOnVisibleHostiles ?? true;
  const blockPerTurn = restCfg?.blockOnPerTurnStatus ?? true;
  const blockStarving = restCfg?.blockOnStarving ?? true;
  const blockingStatusTags = restCfg?.blockingStatusTagsAny ?? [];
  const blockingActorTags = restCfg?.blockingActorTagsAny ?? [];
  const blockingTileTags = restCfg?.blockingTileTagsAny ?? [];

  if (isActorCollapsedOrDead(state, playerId)) {
    return {
      safe: false,
      reason: 'Cannot rest while dying, unconscious, or dead!'
    };
  }

  if (blockHostiles && isActorThreatenedByVisibleHostiles(state, playerId)) {
    return {
      safe: false,
      reason: 'Cannot rest while hostile creatures are visible!'
    };
  }

  const partyIds = Array.from(new Set<EntityId>([playerId, ...getPlayerCompanions(state, playerId)]));
  for (const actorId of partyIds) {
    if (blockingActorTags.length > 0) {
      const actorTags = (getComponent(state, actorId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
      const blockedActorTag = blockingActorTags.find((tag) => actorTags.includes(tag));
      if (blockedActorTag !== undefined) {
        return {
          safe: false,
          reason: `Cannot rest while affected by condition tag "${blockedActorTag}".`
        };
      }
    }

    const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
    const activeStatuses = statusComp?.activeEffects ?? [];
    const suspendedStatuses = collectSuspendedStatusSets(activeStatuses);
    for (const eff of activeStatuses) {
      const def = resolveStatusDefForEffect(state, eff);
      if (isStatusEffectSuspended(eff, def, suspendedStatuses)) continue;
      if (blockPerTurn && def && def.perTurnDamage !== undefined && def.perTurnDamage > 0) {
        return {
          safe: false,
          reason: 'Cannot rest while you or a companion suffers from ongoing damaging afflictions!'
        };
      }
      if (blockingStatusTags.length > 0 && def?.tags) {
        const matchedStatusTag = blockingStatusTags.find((tag) => def.tags?.includes(tag));
        if (matchedStatusTag !== undefined) {
          return {
            safe: false,
            reason: `Cannot rest while afflicted with "${def.name}" (${matchedStatusTag})!`
          };
        }
      }
    }

    const pos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
    if (pos) {
      if (blockingTileTags.length > 0) {
        const tileTags = getTileDefAt(state, pos.x, pos.y, pos.z ?? 0)?.tags ?? [];
        const matchedTileTag = blockingTileTags.find((tag) => tileTags.includes(tag));
        if (matchedTileTag !== undefined) {
          return {
            safe: false,
            reason: `Cannot rest on unsafe terrain (${matchedTileTag})!`
          };
        }
      }
      for (const activeField of queryActiveFieldsAtPosition(state, pos.x, pos.y, pos.z ?? 0)) {
        const fDef = state.campaign.fields[activeField.field.fieldType];
        const fieldHasDotStatus =
          fDef?.statusEffectId !== undefined && (state.campaign.status[fDef.statusEffectId]?.perTurnDamage ?? 0) > 0;
        if ((fDef && (fDef.damagePerTurn ?? 0) > 0) || fieldHasDotStatus) {
          return {
            safe: false,
            reason: 'Cannot rest while standing in a hazardous area!'
          };
        }
      }
    }
  }

  if (blockStarving) {
    const hunger = getComponent(state, playerId, ComponentType.Hunger) as HungerComponent | undefined;
    if (hunger && (getHungerState(state, hunger.satiation) === HungerState.Starving || hunger.satiation <= 0)) {
      return {
        safe: false,
        reason: 'Cannot rest while starving! Eat food before resting.'
      };
    }
  }

  return { safe: true };
}

/**
 * Evaluates a party's camp preparedness by scanning inventory and equipped items across the player
 * and controlled companions for declarative `camp_gear` (`bedroll`, `winter_blanket`, `tent`) and
 * `light_source` tags or nearby `campfire` fields.
 *
 * @param state Current immutable GameState.
 * @param playerId Player EntityId.
 * @returns Structured `CampPreparednessEvaluation`.
 */
export function evaluatePartyCampPreparedness(state: GameState, playerId: EntityId): CampPreparednessEvaluation {
  const partyIds = Array.from(new Set<EntityId>([playerId, ...getPlayerCompanions(state, playerId)]));
  const distinctCampGearIds = new Set<string>();
  let hasCampLight = false;

  for (const actorId of partyIds) {
    const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
    const eq = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
    const itemEntityIds: EntityId[] = [...(inv?.items ?? [])];
    for (const slot of eq?.slots ?? []) {
      if (slot.equippedItem !== null) {
        itemEntityIds.push(slot.equippedItem);
      }
    }

    for (const itemEntId of itemEntityIds) {
      const itemComp = getComponent(state, itemEntId, ComponentType.Item) as ItemComponent | undefined;
      if (!itemComp) continue;
      const itemDef = state.campaign.items[itemComp.itemId];
      const tags = itemDef?.tags ?? [];
      if (tags.includes(CAMP_GEAR_TAG)) {
        distinctCampGearIds.add(itemComp.itemId);
      }
      if (tags.includes(LIGHT_SOURCE_TAG)) {
        const emitter = getComponent(state, itemEntId, ComponentType.LightEmitter) as LightEmitterComponent | undefined;
        if (emitter !== undefined && emitter.isLit && (emitter.fuelTurns === undefined || emitter.fuelTurns > 0)) {
          hasCampLight = true;
        }
      }
    }

    const pos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
    if (pos && !hasCampLight) {
      if (isPositionIlluminatedByActiveLightEmitter(state, pos.x, pos.y)) {
        hasCampLight = true;
      } else {
        for (const activeField of queryActiveFieldsAtPosition(state, pos.x, pos.y)) {
          if (resolveFieldBehaviorProfile(state.campaign.fields[activeField.field.fieldType]).providesCampLight) {
            hasCampLight = true;
          }
        }
      }
    }
  }

  const campGearCount = distinctCampGearIds.size;
  const gearReduction = Math.min(MAX_CAMP_GEAR_RISK_REDUCTION, campGearCount * CAMP_GEAR_RISK_REDUCTION_PER_ITEM);
  const lightReduction = hasCampLight ? CAMP_LIGHT_RISK_REDUCTION : 0;

  return {
    campGearCount,
    hasCampLight,
    ambushRiskReduction: gearReduction + lightReduction
  };
}

/**
 * Evaluates the party's highest watch awareness (`spot` / `listen` skill modifier via the active ruleset)
 * against a watch ambush DC.
 *
 * @param state Current immutable GameState.
 * @param playerId Player EntityId.
 * @param dc Target watch perception DC (defaults to `15`).
 * @param forcedD20 Optional deterministic d20 roll override (`1..20`).
 * @returns `WatchAwarenessResult`.
 */
export function evaluateHighestPartyWatchAwareness(
  state: GameState,
  playerId: EntityId,
  dc?: number,
  forcedD20?: number
): WatchAwarenessResult {
  const effectiveDc = dc ?? state.campaign.rules.campWatch?.defaultAmbushSpotDc ?? DEFAULT_WATCH_AMBUSH_SPOT_DC;
  const partyIds = Array.from(new Set<EntityId>([playerId, ...getPlayerCompanions(state, playerId)]));

  let bestWatcherId = playerId;
  let bestModifier = -Infinity;

  for (const actorId of partyIds) {
    const candidateMod =
      resolveActorPerceptionModifier(state, actorId) + resolveRestAwarenessEnvironmentalDelta(state, actorId);
    if (candidateMod > bestModifier) {
      bestModifier = candidateMod;
      bestWatcherId = actorId;
    }
  }

  if (!Number.isFinite(bestModifier)) {
    bestModifier = 0;
  }

  const naturalRoll =
    forcedD20 !== undefined
      ? Math.max(1, Math.min(D20_SIDES, Math.floor(forcedD20)))
      : Math.floor(rng.getUniform() * D20_SIDES) + 1;
  const totalRoll = naturalRoll + bestModifier;

  return {
    bestWatcherId,
    bestModifier,
    naturalRoll,
    totalRoll,
    dc: effectiveDc,
    detectedAmbush: totalRoll >= effectiveDc
  };
}

/**
 * Selects a hostile creature template from the active area's encounter profile / campaign spawn weights
 * and spawns a wandering ambush patrol on a walkable tile near `targetEntityId`.
 *
 * @param state Current immutable GameState.
 * @param targetEntityId Camp anchor entity ID (usually the player).
 * @returns Updated GameState and spawned patrol EntityIds.
 */

function collectReachableCoordsWithinRadius(
  state: Readonly<GameState>,
  originX: number,
  originY: number,
  z: number,
  maxRadius: number
): Set<string> {
  const visited = new Set<string>([`${originX},${originY}`]);
  const queue: Array<{ readonly x: number; readonly y: number; readonly steps: number }> = [
    { x: originX, y: originY, steps: 0 }
  ];
  const maxSteps = maxRadius * 2;
  let head = 0;

  while (head < queue.length) {
    const cur = queue[head++]!;
    if (cur.steps >= maxSteps) continue;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        if (Math.max(Math.abs(nx - originX), Math.abs(ny - originY)) > maxRadius) continue;
        const key = `${nx},${ny}`;
        if (visited.has(key)) continue;
        if (!isInMapBounds(state.map, nx, ny, z)) continue;
        if (getTileDefAt(state, nx, ny, z)?.walkable !== true) continue;
        visited.add(key);
        queue.push({ x: nx, y: ny, steps: cur.steps + 1 });
      }
    }
  }

  return visited;
}

export function spawnCampAmbushPatrol(
  state: GameState,
  targetEntityId: EntityId
): { readonly state: GameState; readonly spawnedEntityIds: ReadonlyArray<EntityId> } {
  const targetPos = getComponent(state, targetEntityId, ComponentType.Position) as PositionComponent | undefined;
  if (!targetPos) {
    return { state, spawnedEntityIds: [] };
  }

  const weightedCandidates: Array<{ readonly templateId: string; readonly weight: number }> = [];
  for (const [tid, weight] of Object.entries(state.campaign.rules.spawning.spawnWeights ?? {})) {
    const tpl = state.campaign.entities[tid];
    if (weight > 0 && tpl?.isActor && tpl.fighter && tpl.faction !== 'player') {
      weightedCandidates.push({ templateId: tid, weight });
    }
  }
  if (weightedCandidates.length === 0) {
    for (const [tid, tpl] of Object.entries(state.campaign.entities)) {
      if (tid !== 'player' && tpl.isActor && tpl.fighter && tpl.faction === 'monster') {
        weightedCandidates.push({ templateId: tid, weight: 1 });
      }
    }
  }

  if (weightedCandidates.length === 0) {
    return { state, spawnedEntityIds: [] };
  }

  const weightMap: Record<string, number> = {};
  for (const entry of weightedCandidates) {
    weightMap[entry.templateId] = entry.weight;
  }
  const chosenTemplateId =
    rng.getWeightedValue(weightMap) ?? weightedCandidates[weightedCandidates.length - 1]!.templateId;

  const tz = targetPos.z ?? 0;
  const reachableKeys = collectReachableCoordsWithinRadius(state, targetPos.x, targetPos.y, tz, AMBUSH_SPAWN_MAX_DIST);

  const ringLosCoords: Array<{ readonly x: number; readonly y: number }> = [];
  const ringReachableCoords: Array<{ readonly x: number; readonly y: number }> = [];
  const adjacentCoords: Array<{ readonly x: number; readonly y: number }> = [];

  for (let dy = -AMBUSH_SPAWN_MAX_DIST; dy <= AMBUSH_SPAWN_MAX_DIST; dy++) {
    for (let dx = -AMBUSH_SPAWN_MAX_DIST; dx <= AMBUSH_SPAWN_MAX_DIST; dx++) {
      if (dx === 0 && dy === 0) continue;
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      if (dist > AMBUSH_SPAWN_MAX_DIST) continue;
      const tx = targetPos.x + dx;
      const ty = targetPos.y + dy;
      if (!reachableKeys.has(`${tx},${ty}`)) continue;
      if (!isInMapBounds(state.map, tx, ty, tz)) continue;
      if (getTileDefAt(state, tx, ty, tz)?.walkable !== true) continue;
      const occupants = getEntitiesAtPosition(state, tx, ty, tz);
      if (occupants.some((id) => getComponent(state, id, ComponentType.Fighter) !== undefined)) continue;

      if (dist >= AMBUSH_SPAWN_MIN_DIST) {
        ringReachableCoords.push({ x: tx, y: ty });
        if (has3DLineOfSight(state, targetPos.x, targetPos.y, tz, tx, ty, tz)) {
          ringLosCoords.push({ x: tx, y: ty });
        }
      } else {
        adjacentCoords.push({ x: tx, y: ty });
      }
    }
  }

  const pool =
    ringLosCoords.length > 0 ? ringLosCoords : ringReachableCoords.length > 0 ? ringReachableCoords : adjacentCoords;

  if (pool.length === 0) {
    return { state, spawnedEntityIds: [] };
  }

  const spawnCoord = pool[Math.floor(rng.getUniform() * pool.length)] ?? pool[0]!;

  const [nextState, spawnedId] = spawnEntity(
    state,
    chosenTemplateId,
    spawnCoord.x,
    spawnCoord.y,
    undefined,
    undefined,
    tz
  );
  return {
    state: nextState,
    spawnedEntityIds: [spawnedId]
  };
}

/**
 * Evaluates a single camp watch shift for a wandering patrol ambush using the active area's
 * `RestPressureConfig` ("Doom Clock") and the party's `CampPreparednessEvaluation`.
 * When an ambush occurs, spawns a hostile patrol, rolls the party's highest watch perception check,
 * and invokes `ruleset.onAmbushSurprise` (`flat_footed`) on the party if the watch check fails.
 *
 * @param state Current immutable GameState.
 * @param playerId Player EntityId.
 * @param forcedAmbushRoll Optional deterministic `[0, 1)` roll override for ambush occurrence.
 * @param forcedWatchD20 Optional deterministic `1..20` d20 roll override for the watch Spot/Listen check.
 * @returns Structured `WatchAmbushCycleResult`.
 */
export function resolveWatchAmbushCycle(
  state: GameState,
  playerId: EntityId,
  forcedAmbushRoll?: number,
  forcedWatchD20?: number
): WatchAmbushCycleResult {
  const pressure = resolveAreaRestPressure(state);
  if (pressure.safeRest || pressure.ambushChancePerWatch <= 0) {
    return {
      state,
      ambushed: false,
      surprised: false,
      effectiveAmbushChance: 0,
      spawnedEntityIds: []
    };
  }

  const preparedness = evaluatePartyCampPreparedness(state, playerId);
  const effectiveAmbushChance = Math.max(
    0,
    Math.min(1, pressure.ambushChancePerWatch - preparedness.ambushRiskReduction)
  );
  const roll = forcedAmbushRoll !== undefined ? forcedAmbushRoll : rng.getUniform();

  if (roll >= effectiveAmbushChance || effectiveAmbushChance <= 0) {
    return {
      state,
      ambushed: false,
      surprised: false,
      effectiveAmbushChance,
      spawnedEntityIds: []
    };
  }

  const spawned = spawnCampAmbushPatrol(state, playerId);
  if (spawned.spawnedEntityIds.length === 0) {
    return {
      state,
      ambushed: false,
      surprised: false,
      effectiveAmbushChance,
      spawnedEntityIds: []
    };
  }

  let nextState = spawned.state;
  const effectiveDc = nextState.campaign.rules.campWatch?.defaultAmbushSpotDc ?? DEFAULT_WATCH_AMBUSH_SPOT_DC;
  const watchAwareness = evaluateHighestPartyWatchAwareness(nextState, playerId, effectiveDc, forcedWatchD20);
  const surprised = !watchAwareness.detectedAmbush;

  if (surprised) {
    const partyIds = Array.from(new Set<EntityId>([playerId, ...getPlayerCompanions(nextState, playerId)]));
    const ruleset = getRuleset(nextState.campaign?.manifest?.rulesetId);
    if (ruleset.onAmbushSurprise) {
      nextState = ruleset.onAmbushSurprise(nextState, partyIds);
    }
    nextState = addMessage(
      nextState,
      `Camp Ambush! Sentry watch failed (Perception ${watchAwareness.totalRoll} vs DC ${watchAwareness.dc}) — your party is caught flat-footed!`,
      MessageLogCategory.CombatHit
    );
  } else {
    nextState = addMessage(
      nextState,
      `Camp Ambush! Your sentry spots the approaching patrol in time (Perception ${watchAwareness.totalRoll} vs DC ${watchAwareness.dc})!`,
      MessageLogCategory.System
    );
  }

  return {
    state: nextState,
    ambushed: true,
    surprised,
    effectiveAmbushChance,
    spawnedEntityIds: spawned.spawnedEntityIds,
    watchAwareness
  };
}

/**
 * Evaluates whether a sleeping actor (NPC, monster, or player with the `'sleeping'` status effect)
 * hears a nearby disturbance (`Listen` check with a `-10` sleeping penalty) and wakes up.
 * If the check fails, the sleeper remains asleep and is marked surprised (`ruleset.onAmbushSurprise`).
 *
 * @param state Current immutable GameState.
 * @param sleeperId Sleeping actor EntityId.
 * @param dc Noise or stealth DC to wake up (defaults to `15`).
 * @param forcedD20 Optional deterministic `1..20` d20 roll override.
 * @returns Updated GameState and whether the sleeper woke up.
 */
export function evaluateSleepingActorAwareness(
  state: GameState,
  sleeperId: EntityId,
  dc?: number,
  forcedD20?: number
): { readonly state: GameState; readonly wokeUp: boolean; readonly totalRoll: number } {
  const ruleset = getRuleset(state.campaign?.manifest?.rulesetId);
  const watchCfg = state.campaign.rules.campWatch;
  const effectiveDc = dc ?? watchCfg?.defaultAmbushSpotDc ?? DEFAULT_WATCH_AMBUSH_SPOT_DC;
  const sleepPenalty = watchCfg?.sleepingAwarenessPenalty ?? SLEEPING_AWARENESS_PENALTY;
  const baseListen = ruleset.getActorSkillModifier ? ruleset.getActorSkillModifier(state, sleeperId, 'listen') : 0;
  const statusComp = getComponent(state, sleeperId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const isSleeping = statusComp?.activeEffects.some((e) => e.effectId === SLEEPING_STATUS_ID) ?? false;
  const envDelta = resolveRestAwarenessEnvironmentalDelta(state, sleeperId);
  const effectiveMod = baseListen + (isSleeping ? sleepPenalty : 0) + envDelta;

  const naturalRoll =
    forcedD20 !== undefined
      ? Math.max(1, Math.min(D20_SIDES, Math.floor(forcedD20)))
      : Math.floor(rng.getUniform() * D20_SIDES) + 1;
  const totalRoll = naturalRoll + effectiveMod;

  if (totalRoll >= effectiveDc) {
    return {
      state: wakeSleepingActor(state, sleeperId),
      wokeUp: true,
      totalRoll
    };
  }

  const nextState = ruleset.onAmbushSurprise ? ruleset.onAmbushSurprise(state, [sleeperId]) : state;
  return {
    state: nextState,
    wokeUp: false,
    totalRoll
  };
}

/**
 * Wakes a sleeping actor by removing the `'sleeping'` status effect.
 *
 * @param state Current immutable GameState.
 * @param sleeperId Actor EntityId to wake.
 * @returns Updated GameState.
 */
export function wakeSleepingActor(state: GameState, sleeperId: EntityId): GameState {
  const statusComp = getComponent(state, sleeperId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statusComp || statusComp.activeEffects.length === 0) return state;
  const matchingIds = statusComp.activeEffects
    .filter((e) => e.effectId === SLEEPING_STATUS_ID || e.baseStatusId === SLEEPING_STATUS_ID)
    .map((e) => e.effectId);
  if (matchingIds.length === 0) return state;
  let nextState = state;
  for (const id of matchingIds) {
    nextState = removeStatusEffect(nextState, sleeperId, id, 'removed');
  }
  return nextState;
}

/**
 * Executes a long rest synchronously in watch-duration chunks (`RestPressureConfig.watchDurationHours`),
 * rolling camp watch ambush checks between chunks in non-safe areas and aborting cleanly with partial
 * elapsed time if an ambush or environmental hazard interrupts the rest.
 *
 * @param state Current immutable GameState.
 * @param playerId Player EntityId.
 * @param totalTurns Total rest duration in turns (e.g. `4800` for 8 hours).
 * @param shouldInterrupt Optional per-cadence safety callback.
 * @param forcedAmbushRollPerWatch Optional deterministic `[0, 1)` roll override for watch ambush tests.
 * @param forcedWatchD20 Optional deterministic `1..20` d20 roll override for sentry watch perception tests.
 * @returns Combined `BulkTimeAdvanceResult`.
 */
function refreshPartyResourcePoolsAfterRest(state: GameState, playerId: EntityId, turnsRested: number): GameState {
  const turnsPerHour = getTurnsPerHour(getEffectiveWorldClockConfig(state));
  const fullRestTurns = DEFAULT_FULL_REST_HOURS * turnsPerHour;
  const cycle = turnsRested >= fullRestTurns ? 'rest_8h' : turnsRested >= turnsPerHour ? 'short_rest' : undefined;
  if (!cycle) return state;
  const partyIds = Array.from(new Set<EntityId>([playerId, ...getPlayerCompanions(state, playerId)]));
  let nextState = state;
  for (const actorId of partyIds) {
    nextState = refreshActorAndEquipmentResourcePools(nextState, actorId, cycle);
  }
  return nextState;
}

export function executeWatchChunkedBulkRest(
  state: GameState,
  playerId: EntityId,
  totalTurns: number,
  shouldInterrupt?: (currentState: GameState) => string | undefined,
  forcedAmbushRollPerWatch?: number,
  forcedWatchD20?: number
): BulkTimeAdvanceResult {
  const pressure = resolveAreaRestPressure(state);
  if (pressure.safeRest || pressure.ambushChancePerWatch <= 0) {
    const bulkRes = advanceWorldTimeBulk(state, totalTurns, playerId, shouldInterrupt);
    if (bulkRes.interruptedReason === undefined) {
      return {
        ...bulkRes,
        state: refreshPartyResourcePoolsAfterRest(bulkRes.state, playerId, bulkRes.turnsAdvanced)
      };
    }
    return bulkRes;
  }

  const watchHours = state.campaign.rules.campWatch?.shiftDurationHours ?? pressure.watchDurationHours;
  const watchTurns = Math.max(1, Math.round(watchHours * getTurnsPerHour(getEffectiveWorldClockConfig(state))));
  let nextState = state;
  let remaining = totalTurns;
  let totalAdvanced = 0;
  const allSummaries: string[] = [];

  while (remaining > 0) {
    const chunkTurns = Math.min(watchTurns, remaining);
    const chunkRes = advanceWorldTimeBulk(nextState, chunkTurns, playerId, shouldInterrupt);
    nextState = chunkRes.state;
    totalAdvanced += chunkRes.turnsAdvanced;
    for (const s of chunkRes.summaryEvents) {
      if (!allSummaries.includes(s)) allSummaries.push(s);
    }
    remaining -= chunkRes.turnsAdvanced;

    if (chunkRes.interruptedReason !== undefined) {
      return {
        state: nextState,
        turnsAdvanced: totalAdvanced,
        summaryEvents: allSummaries,
        interruptedReason: chunkRes.interruptedReason
      };
    }

    const ambushRes = resolveWatchAmbushCycle(nextState, playerId, forcedAmbushRollPerWatch, forcedWatchD20);
    nextState = ambushRes.state;
    if (ambushRes.ambushed) {
      return {
        state: nextState,
        turnsAdvanced: totalAdvanced,
        summaryEvents: allSummaries,
        interruptedReason: 'Your camp was ambushed during watch!'
      };
    }
  }

  nextState = refreshPartyResourcePoolsAfterRest(nextState, playerId, totalAdvanced);
  return {
    state: nextState,
    turnsAdvanced: totalAdvanced,
    summaryEvents: allSummaries
  };
}

/**
 * Asynchronous variant of `executeWatchChunkedBulkRest` for browser UI loading overlays.
 */
export async function executeWatchChunkedBulkRestAsync(
  state: GameState,
  playerId: EntityId,
  totalTurns: number,
  onProgress?: (fraction: number) => void,
  shouldInterrupt?: (currentState: GameState) => string | undefined
): Promise<BulkTimeAdvanceResult> {
  const pressure = resolveAreaRestPressure(state);
  if (pressure.safeRest || pressure.ambushChancePerWatch <= 0) {
    const bulkRes = await advanceWorldTimeBulkAsync(state, totalTurns, playerId, onProgress, shouldInterrupt);
    if (bulkRes.interruptedReason === undefined) {
      return {
        ...bulkRes,
        state: refreshPartyResourcePoolsAfterRest(bulkRes.state, playerId, bulkRes.turnsAdvanced)
      };
    }
    return bulkRes;
  }

  const watchHours = state.campaign.rules.campWatch?.shiftDurationHours ?? pressure.watchDurationHours;
  const watchTurns = Math.max(1, Math.round(watchHours * getTurnsPerHour(getEffectiveWorldClockConfig(state))));
  let nextState = state;
  let remaining = totalTurns;
  let totalAdvanced = 0;
  const allSummaries: string[] = [];

  while (remaining > 0) {
    const chunkTurns = Math.min(watchTurns, remaining);
    const startCompleted = totalAdvanced;
    const chunkRes = await advanceWorldTimeBulkAsync(
      nextState,
      chunkTurns,
      playerId,
      (chunkFraction) => {
        const overall = (startCompleted + chunkFraction * chunkTurns) / Math.max(1, totalTurns);
        onProgress?.(Math.min(1, overall));
      },
      shouldInterrupt
    );
    nextState = chunkRes.state;
    totalAdvanced += chunkRes.turnsAdvanced;
    for (const s of chunkRes.summaryEvents) {
      if (!allSummaries.includes(s)) allSummaries.push(s);
    }
    remaining -= chunkRes.turnsAdvanced;

    if (chunkRes.interruptedReason !== undefined) {
      return {
        state: nextState,
        turnsAdvanced: totalAdvanced,
        summaryEvents: allSummaries,
        interruptedReason: chunkRes.interruptedReason
      };
    }

    const ambushRes = resolveWatchAmbushCycle(nextState, playerId);
    nextState = ambushRes.state;
    if (ambushRes.ambushed) {
      return {
        state: nextState,
        turnsAdvanced: totalAdvanced,
        summaryEvents: allSummaries,
        interruptedReason: 'Your camp was ambushed during watch!'
      };
    }
  }

  nextState = refreshPartyResourcePoolsAfterRest(nextState, playerId, totalAdvanced);
  return {
    state: nextState,
    turnsAdvanced: totalAdvanced,
    summaryEvents: allSummaries
  };
}

/**
 * Triggers active area lazy respawn if due and logs `"While you <verb>:"` digest entries
 * summarizing world events, promotions, schemes, and rivalries that fired during elapsed time.
 *
 * @param state Current immutable GameState.
 * @param summaryEvents Digest lines emitted during bulk time progression.
 * @param verb Action label (`'rested'` or `'waited'`).
 * @returns Updated GameState.
 */
export function finalizeBulkTimeEventsAndRespawn(
  state: GameState,
  summaryEvents: ReadonlyArray<string>,
  verb: 'rested' | 'waited'
): GameState {
  const respawned = triggerActiveAreaRespawnIfDue(state);
  let nextState = respawned.state;
  const allNotes = [...summaryEvents];
  if (respawned.spawnedCount > 0) {
    allNotes.push(`${respawned.spawnedCount} new threat(s) moved into the area.`);
  }

  if (allNotes.length > 0) {
    const displayed = allNotes.slice(0, MAX_REST_DIGEST_LINES).join(' • ');
    const overflow =
      allNotes.length > MAX_REST_DIGEST_LINES ? ` (+${allNotes.length - MAX_REST_DIGEST_LINES} more)` : '';
    nextState = addMessage(nextState, `While you ${verb}: ${displayed}${overflow}`, MessageLogCategory.System);
  }
  return nextState;
}

/**
 * Finalizes a completed or interrupted bulk wait-until-phase operation by triggering active-area
 * lazy respawn, logging `"While you waited:"` digests, and emitting the completion/interruption notice.
 *
 * @param bulkRes Completed or interrupted bulk time progression result.
 * @param targetPhaseId Target diurnal clock phase identifier.
 * @returns Updated GameState.
 */
export function finalizeWaitUntilPhase(bulkRes: BulkTimeAdvanceResult, targetPhaseId: string): GameState {
  const nextState = finalizeBulkTimeEventsAndRespawn(bulkRes.state, bulkRes.summaryEvents, 'waited');
  if (bulkRes.interruptedReason !== undefined) {
    return addMessage(
      nextState,
      `Waiting interrupted at ${formatWorldClockShort(readWorldClock(nextState))}: ${bulkRes.interruptedReason}`,
      MessageLogCategory.System
    );
  }
  const phaseLabel = getClockPhaseLabel(nextState, targetPhaseId);
  return addMessage(
    nextState,
    `Waited until ${phaseLabel}. It is now ${formatWorldClockShort(readWorldClock(nextState))}.`,
    MessageLogCategory.System
  );
}

/**
 * Waits synchronously until the next occurrence of `targetPhaseId` (from `rules.worldClock.waitTargets`),
 * advancing world time and macro simulations in bulk unless unsafe or interrupted.
 *
 * @param state Current immutable GameState.
 * @param playerId Player EntityId.
 * @param targetPhaseId Target diurnal clock phase identifier.
 * @returns Updated GameState.
 */
export function executeWaitUntilPhase(state: GameState, playerId: EntityId, targetPhaseId: string): GameState {
  const safety = evaluateActorRestSafety(state, playerId);
  if (!safety.safe) {
    return addMessage(state, safety.reason ?? 'You cannot wait right now!', MessageLogCategory.System);
  }
  const turns = computeTurnsUntilPhase(state, targetPhaseId);
  if (turns === undefined) {
    return addMessage(state, `Unknown time phase "${targetPhaseId}".`, MessageLogCategory.System);
  }

  const bulkRes = advanceWorldTimeBulk(state, turns, playerId, (current) => {
    const check = evaluateActorRestSafety(current, playerId);
    return check.safe ? undefined : check.reason;
  });
  return finalizeWaitUntilPhase(bulkRes, targetPhaseId);
}
