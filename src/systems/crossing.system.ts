import { addComponent, createEntity, getComponent, removeEntity } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { getEntitiesAtPosition } from '../core/ecs/ecs_spatial.ts';
import { getTileDefAt, isInMapBounds } from '../map/map_accessor.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import type { VoxelCoord } from '../types/colony.types.ts';
import {
  ComponentType,
  type CrossingComponent,
  type CrossingKind,
  type FighterComponent,
  type InteractionChain,
  type PositionComponent,
  type RenderableComponent
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import {
  getCrossingCoveredCells,
  getCrossingRelativeSpanOffsets,
  type VoxelOffset
} from '../utils/footprint_geometry.ts';
import { toSpatialKey } from '../utils/grid.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { getEntityMovementModes } from './movement_displacement.ts';
import { resolveGravityForEntity } from './gravity.system.ts';

/** Visual descriptors for each world-owned `CrossingKind`. */
const CROSSING_RENDER_PALETTE: Readonly<
  Record<CrossingKind, { readonly glyph: string; readonly fg: string; readonly bg: string }>
> = {
  bridge: { glyph: '=', fg: '#d35400', bg: '#3e2723' },
  rope_line: { glyph: '-', fg: '#f39c12', bg: 'transparent' },
  ladder_span: { glyph: 'H', fg: '#e67e22', bg: 'transparent' },
  frozen_surface: { glyph: '~', fg: '#a8e6cf', bg: '#1b4f72' }
};

/** Parameters for spawning a world-owned `CrossingComponent` entity at `(x, y)`. */
export interface SpawnCrossingParams {
  readonly state: GameState;
  readonly x: number;
  readonly y: number;
  readonly z?: number | undefined;
  readonly crossingKind: CrossingKind;
  readonly requiredSkill?: string | undefined;
  readonly skillDc?: number | undefined;
  readonly maxWeightLbs?: number | undefined;
  readonly anchorTileCoords?: ReadonlyArray<{ readonly x: number; readonly y: number }> | undefined;
  readonly spanCells?: ReadonlyArray<VoxelOffset> | undefined;
  readonly spanWidth?: number | undefined;
  readonly spanLength?: number | undefined;
  readonly traversalCost?: number | undefined;
  readonly durationTurns?: number | undefined;
  readonly interaction?: InteractionChain | undefined;
}

/** Options configuring multi-tile crossing chain connectivity validation. */
export interface ValidateCrossingChainOptions {
  readonly maxSteps?: number | undefined;
  readonly allowDiagonals?: boolean | undefined;
}

/** Result returned by {@link validateCrossingChain}. */
export interface CrossingChainValidationResult {
  readonly connected: boolean;
  readonly chainEntityIds: ReadonlyArray<EntityId>;
  readonly brokenAt?: VoxelCoord | undefined;
  readonly totalCost: number;
  readonly path: ReadonlyArray<VoxelCoord>;
}

/**
 * Queries `state.spatialIndex` at `(x, y)` for any live world-owned `CrossingComponent` entity.
 *
 * @param state Current immutable GameState.
 * @param x Grid X coordinate.
 * @param y Grid Y coordinate.
 * @returns The first matching `{ entityId, crossing }`, or `undefined` if no crossing spans `(x, y)`.
 */
export function queryCrossingAtPosition(
  state: Readonly<GameState>,
  x: number,
  y: number,
  z = 0
): { readonly entityId: EntityId; readonly crossing: CrossingComponent } | undefined {
  const candidates = getEntitiesAtPosition(state as GameState, x, y, z);
  if (candidates.length === 0) return undefined;

  for (const entityId of candidates) {
    const crossing = getComponent(state, entityId, ComponentType.Crossing) as CrossingComponent | undefined;
    if (crossing) {
      return { entityId, crossing };
    }
  }
  return undefined;
}

/**
 * Spawns a world-owned `CrossingComponent` entity at `(x, y)` (replacing an existing crossing of the same kind if present),
 * making underlying `deep_water`, `pit`, or `chasm` tiles traversable symmetrically for players, companions, and AI.
 *
 * @param params Structured `SpawnCrossingParams`.
 * @returns Tuple `[updatedState, crossingEntityId]`.
 */
export function spawnCrossingEntity(params: SpawnCrossingParams): [GameState, EntityId] {
  const z = params.z ?? 0;
  const existing = queryCrossingAtPosition(params.state, params.x, params.y, z);
  if (existing && existing.crossing.crossingKind === params.crossingKind) {
    const updatedCrossing: CrossingComponent = {
      ...existing.crossing,
      ...(params.durationTurns !== undefined ? { durationTurns: params.durationTurns } : {}),
      ...(params.interaction !== undefined ? { interaction: params.interaction } : {})
    };
    return [addComponent(params.state, existing.entityId, updatedCrossing), existing.entityId];
  }

  const [initialState, entityId] = createEntity(params.state);
  let nextState = initialState;
  const crossing: CrossingComponent = {
    type: ComponentType.Crossing,
    crossingKind: params.crossingKind,
    ...(params.requiredSkill !== undefined ? { requiredSkill: params.requiredSkill } : {}),
    ...(params.skillDc !== undefined ? { skillDc: params.skillDc } : {}),
    ...(params.maxWeightLbs !== undefined ? { maxWeightLbs: params.maxWeightLbs } : {}),
    ...(params.anchorTileCoords !== undefined ? { anchorTileCoords: params.anchorTileCoords } : {}),
    ...(params.spanCells !== undefined ? { spanCells: params.spanCells } : {}),
    ...(params.spanWidth !== undefined ? { spanWidth: params.spanWidth } : {}),
    ...(params.spanLength !== undefined ? { spanLength: params.spanLength } : {}),
    ...(params.traversalCost !== undefined ? { traversalCost: params.traversalCost } : {}),
    ...(params.durationTurns !== undefined ? { durationTurns: params.durationTurns } : {}),
    ...(params.interaction !== undefined ? { interaction: params.interaction } : {})
  };
  const spanOffsets = getCrossingRelativeSpanOffsets(crossing);
  const pos: PositionComponent = {
    type: ComponentType.Position,
    x: params.x,
    y: params.y,
    ...(z !== 0 ? { z } : {}),
    ...(spanOffsets.length > 1 ? { footprintCells: spanOffsets } : {})
  };
  const palette = CROSSING_RENDER_PALETTE[params.crossingKind];
  const render: RenderableComponent = {
    type: ComponentType.Renderable,
    glyph: palette.glyph,
    fg: palette.fg,
    bg: palette.bg
  };

  nextState = addComponent(nextState, entityId, pos);
  nextState = addComponent(nextState, entityId, render);
  nextState = addComponent(nextState, entityId, crossing);
  nextState = addComponent(nextState, entityId, {
    type: ComponentType.Tags,
    tags: ['crossing', `crossing:${params.crossingKind}`]
  });

  return [nextState, entityId];
}

/**
 * Destroys, cuts, or melts a world-owned `CrossingComponent` entity and immediately drops any non-flying
 * actors currently standing on its square into the underlying hazard tile via `RulesetContract.onCrossingCollapsedForOccupant`.
 *
 * @param state Current immutable GameState.
 * @param crossingEntityId EntityId of the crossing being destroyed.
 * @param reasonMessage Optional message logged to the combat/system log.
 * @returns Updated GameState after removing the crossing and resolving occupant hazard drops.
 */
export function destroyCrossingEntity(state: GameState, crossingEntityId: EntityId, reasonMessage?: string): GameState {
  const crossing = getComponent(state, crossingEntityId, ComponentType.Crossing) as CrossingComponent | undefined;
  const pos = getComponent(state, crossingEntityId, ComponentType.Position) as PositionComponent | undefined;
  if (!crossing || !pos) {
    return removeEntity(state, crossingEntityId);
  }

  let nextState = removeEntity(state, crossingEntityId);
  if (reasonMessage) {
    nextState = addMessage(nextState, reasonMessage, MessageLogCategory.System);
  }

  const coveredCells = getCrossingCoveredCells(pos, crossing);
  const occupantIds = new Set<EntityId>();
  const occupantDropCoords = new Map<EntityId, { readonly x: number; readonly y: number }>();
  for (const cell of coveredCells) {
    for (const occId of getEntitiesAtPosition(nextState, cell.x, cell.y, cell.z)) {
      if (occId === crossingEntityId) continue;
      occupantIds.add(occId);
      if (!occupantDropCoords.has(occId)) {
        occupantDropCoords.set(occId, { x: cell.x, y: cell.y });
      }
    }
  }

  const activeRuleset = getActiveRuleset(nextState);

  for (const occupantId of occupantIds) {
    const fighter = getComponent(nextState, occupantId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!fighter || fighter.hp <= 0) continue;

    const modes = getEntityMovementModes(nextState, occupantId);
    if (modes?.fly !== undefined && modes.fly > 0) {
      continue;
    }

    const occName = resolveEntityDisplayName(nextState, occupantId, 'An actor');
    nextState = addMessage(
      nextState,
      `The ${crossing.crossingKind.replace(/_/g, ' ')} gives way beneath ${occName}!`,
      MessageLogCategory.CombatHit
    );
    const dropCoord = occupantDropCoords.get(occupantId) ?? { x: pos.x, y: pos.y };
    if (activeRuleset.onCrossingCollapsedForOccupant) {
      nextState = activeRuleset.onCrossingCollapsedForOccupant(nextState, occupantId, dropCoord.x, dropCoord.y);
    }
    nextState = resolveGravityForEntity(nextState, occupantId).state;
  }

  return nextState;
}

/**
 * Advances temporary crossings (such as `frozen_surface` ice sheets with `durationTurns`)
 * across `turnsElapsed` turns, melting expired crossings and dropping any non-flying occupants
 * into the underlying hazard.
 *
 * @param state Current immutable GameState.
 * @param turnsElapsed Number of elapsed turns.
 * @returns Updated GameState.
 */
export function advanceCrossingsByTurns(state: GameState, turnsElapsed: number): GameState {
  if (turnsElapsed <= 0) return state;
  let nextState = state;
  for (const entityId of [...nextState.entities]) {
    const crossing = getComponent(nextState, entityId, ComponentType.Crossing) as CrossingComponent | undefined;
    if (!crossing || crossing.durationTurns === undefined) continue;
    const remaining = crossing.durationTurns - turnsElapsed;
    if (remaining <= 0) {
      nextState = destroyCrossingEntity(nextState, entityId, 'The frozen ice sheet thaws and gives way!');
    } else {
      nextState = addComponent(nextState, entityId, { ...crossing, durationTurns: remaining });
    }
  }
  return nextState;
}

/**
 * Ticks temporary crossings by 1 turn (such as `frozen_surface` ice sheets with `durationTurns`),
 * melting expired crossings and dropping any non-flying occupants into the underlying hazard.
 *
 * @param state Current immutable GameState.
 * @returns Updated GameState.
 */
export function processCrossingsTick(state: GameState): GameState {
  return advanceCrossingsByTurns(state, 1);
}

const DEFAULT_CROSSING_CHAIN_MAX_STEPS = 256;
const CARDINAL_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0]
];
const DIAGONAL_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [1, -1],
  [1, 1],
  [-1, 1],
  [-1, -1]
];

function evaluateCrossingChainCell(
  state: Readonly<GameState>,
  x: number,
  y: number,
  z: number
): { readonly traversable: boolean; readonly cost: number; readonly crossingEntityId?: EntityId | undefined } {
  if (!isInMapBounds(state.map, x, y, z)) {
    return { traversable: false, cost: Infinity };
  }
  const crossingHit = queryCrossingAtPosition(state, x, y, z);
  const tileDef = getTileDefAt(state, x, y, z);
  if (crossingHit && tileDef?.isSolidObstacle !== true) {
    const rawCost = crossingHit.crossing.traversalCost;
    const cost =
      rawCost !== undefined && Number.isFinite(rawCost) && rawCost > 0
        ? rawCost > 10
          ? rawCost / 100
          : rawCost
        : crossingHit.crossing.crossingKind === 'bridge'
          ? 1
          : 2;
    return { traversable: true, cost, crossingEntityId: crossingHit.entityId };
  }
  if (tileDef?.walkable === true) {
    const cost = tileDef.movementCost !== undefined && tileDef.movementCost > 100 ? tileDef.movementCost / 100 : 1;
    return { traversable: true, cost };
  }
  return { traversable: false, cost: Infinity };
}

/**
 * Validates continuous crossing / walkable-ground connectivity from `startCoord` to `endCoord`,
 * tracking every traversed `CrossingComponent` entity ID, cumulative traversal cost, and the first
 * missing gap coordinate (`brokenAt`) when the crossing chain is broken.
 *
 * @param state Current readonly GameState.
 * @param startCoord Starting 3D coordinate.
 * @param endCoord Target 3D coordinate.
 * @param options Optional search cap and diagonal traversal toggle.
 * @returns Structured {@link CrossingChainValidationResult}.
 */
export function validateCrossingChain(
  state: Readonly<GameState>,
  startCoord: VoxelCoord,
  endCoord: VoxelCoord,
  options?: ValidateCrossingChainOptions
): CrossingChainValidationResult {
  const maxSteps = Math.max(1, options?.maxSteps ?? DEFAULT_CROSSING_CHAIN_MAX_STEPS);
  const offsets = options?.allowDiagonals === true ? [...CARDINAL_OFFSETS, ...DIAGONAL_OFFSETS] : CARDINAL_OFFSETS;

  const startEval = evaluateCrossingChainCell(state, startCoord.x, startCoord.y, startCoord.z);
  if (!startEval.traversable) {
    return {
      connected: false,
      chainEntityIds: [],
      brokenAt: startCoord,
      totalCost: 0,
      path: []
    };
  }

  const startKey = toSpatialKey(startCoord.x, startCoord.y, startCoord.z);
  const endKey = toSpatialKey(endCoord.x, endCoord.y, endCoord.z);
  const distByKey = new Map<string, number>([[startKey, 0]]);
  const parentByKey = new Map<string, string>();
  const coordByKey = new Map<string, VoxelCoord>([[startKey, startCoord]]);
  const crossingByKey = new Map<string, EntityId>();
  if (startEval.crossingEntityId !== undefined) {
    crossingByKey.set(startKey, startEval.crossingEntityId);
  }

  const open: Array<{ readonly key: string; readonly coord: VoxelCoord; readonly cost: number }> = [
    { key: startKey, coord: startCoord, cost: 0 }
  ];
  const visited = new Set<string>();
  let expanded = 0;

  let closestCoord = startCoord;
  let closestDistToEnd =
    Math.abs(endCoord.x - startCoord.x) + Math.abs(endCoord.y - startCoord.y) + Math.abs(endCoord.z - startCoord.z);

  while (open.length > 0 && expanded < maxSteps) {
    open.sort((a, b) => a.cost - b.cost);
    const cur = open.shift()!;
    if (visited.has(cur.key)) continue;
    visited.add(cur.key);
    expanded += 1;

    const remDist =
      Math.abs(endCoord.x - cur.coord.x) + Math.abs(endCoord.y - cur.coord.y) + Math.abs(endCoord.z - cur.coord.z);
    if (remDist < closestDistToEnd) {
      closestDistToEnd = remDist;
      closestCoord = cur.coord;
    }

    if (cur.key === endKey) {
      const path: VoxelCoord[] = [];
      const chainSet = new Set<EntityId>();
      let trace: string | undefined = endKey;
      while (trace !== undefined) {
        const c = coordByKey.get(trace);
        if (c) path.push(c);
        const cid = crossingByKey.get(trace);
        if (cid !== undefined) chainSet.add(cid);
        trace = parentByKey.get(trace);
      }
      path.reverse();
      return {
        connected: true,
        chainEntityIds: Array.from(chainSet),
        totalCost: Math.round(cur.cost * 100) / 100,
        path
      };
    }

    for (const [dx, dy] of offsets) {
      const nx = cur.coord.x + dx;
      const ny = cur.coord.y + dy;
      const nz = cur.coord.z;
      const nKey = toSpatialKey(nx, ny, nz);
      if (visited.has(nKey)) continue;
      const cellEval = evaluateCrossingChainCell(state, nx, ny, nz);
      if (!cellEval.traversable) continue;
      const nextCost = cur.cost + cellEval.cost;
      if (nextCost < (distByKey.get(nKey) ?? Infinity)) {
        distByKey.set(nKey, nextCost);
        parentByKey.set(nKey, cur.key);
        const nCoord: VoxelCoord = { x: nx, y: ny, z: nz };
        coordByKey.set(nKey, nCoord);
        if (cellEval.crossingEntityId !== undefined) {
          crossingByKey.set(nKey, cellEval.crossingEntityId);
        }
        open.push({ key: nKey, coord: nCoord, cost: nextCost });
      }
    }
  }

  // Identify the first untraversable cell stepping from `closestCoord` toward `endCoord`.
  const stepX = Math.sign(endCoord.x - closestCoord.x);
  const stepY = Math.sign(endCoord.y - closestCoord.y);
  const brokenAt: VoxelCoord = {
    x: closestCoord.x + stepX,
    y: closestCoord.y + stepY,
    z: closestCoord.z
  };
  const partialCrossings = Array.from(new Set(crossingByKey.values()));
  return {
    connected: false,
    chainEntityIds: partialCrossings,
    brokenAt,
    totalCost: 0,
    path: []
  };
}
