import { CONSOLE_DAMAGE_TAG } from '../constants/protocol_keys.constants.ts';
import { CAVE_IN_CRUSH_DAMAGE, MAX_SUPPORT_SPAN_TILES } from '../constants/world_chunk.constants.ts';
import { addComponent, getComponent } from '../core/ecs/ecs_core.ts';
import { spawnItem } from '../core/ecs/ecs_item_promoter.ts';
import { getEntitiesAtPosition } from '../core/ecs/ecs_spatial.ts';
import {
  getMapZBounds,
  getMaterialIndexAt,
  getTileDefAt,
  getTileIdAt,
  isInMapBounds,
  isMultiZMap
} from './map_accessor.ts';
import { mutateMapTile } from './map_invalidation.ts';
import { buildMaterialPaletteRegistry, getMaterialIdFromPaletteIndex } from './material_palette.ts';
import { resolveGravityForEntity } from '../systems/gravity.system.ts';
import { addMessage, MessageLogCategory } from '../systems/message.system.ts';
import { ComponentType, type DamageComponent } from '../types/components.types.ts';
import type { GameState } from '../types/game-state.types.ts';
import { resolveMaterialDefinition } from '../utils/material_registry.ts';

/** Graded structural stress state computed by {@link evaluateStructuralLoad} (`M219`). */
export type StructuralStressTier = 'stable' | 'strained' | 'critical' | 'collapsed';

/** Material- and overburden-aware structural integrity snapshot for a voxel (`M219`). */
export interface StructuralLoadEvaluation {
  readonly supported: boolean;
  readonly loadRatio: number;
  readonly spanDistance: number;
  readonly maxSpanTiles: number;
  readonly loadCapacity: number;
  readonly accumulatedLoad: number;
  readonly stressTier: StructuralStressTier;
  readonly partialDamage: number;
  readonly materialId?: string | undefined;
}

const DEFAULT_STRUCTURAL_LOAD_CAPACITY = 10;
const STRAINED_LOAD_RATIO_THRESHOLD = 0.7;
const CRITICAL_LOAD_RATIO_THRESHOLD = 0.9;
const PARTIAL_SPALLING_DAMAGE_RATIO = 0.25;
const CRITICAL_SPALLING_DAMAGE_RATIO = 0.5;

const ORTHOGONAL_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1]
];

function resolveVoxelMaterialId(state: Readonly<GameState>, x: number, y: number, z: number): string | undefined {
  const matIdx = getMaterialIndexAt(state.map, x, y, z);
  if (matIdx > 0) {
    const palette = buildMaterialPaletteRegistry(state.campaign.rules?.materials);
    const paletteMat = getMaterialIdFromPaletteIndex(palette, matIdx);
    if (paletteMat) return paletteMat;
  }
  const tileDef = getTileDefAt(state, x, y, z);
  if (tileDef?.materialId) return tileDef.materialId;
  if (tileDef?.surfaceLayer?.material) return tileDef.surfaceLayer.material;
  const matTag = tileDef?.tags?.find((tag) => tag.startsWith('material:'));
  if (matTag) {
    const stripped = matTag.slice('material:'.length).trim();
    if (stripped.length > 0) return stripped;
  }
  return undefined;
}

function isCellLoadBearingOrGrounded(state: Readonly<GameState>, x: number, y: number, z: number): boolean {
  if (!isInMapBounds(state.map, x, y, z)) return false;
  const { minZ } = getMapZBounds(state.map);
  if (z <= minZ) return true;

  const def = getTileDefAt(state, x, y, z);
  if (!def || def.isOpenAir === true) return false;
  if (def.isLoadBearing === true) return true;
  if (!def.walkable && def.hazardKind === undefined && def.verticalLink === undefined) {
    return true;
  }

  // A constructed floor or ceiling directly above a solid load-bearing block below is vertically supported.
  const belowDef = getTileDefAt(state, x, y, z - 1);
  if (belowDef && belowDef.isOpenAir !== true && !belowDef.walkable && belowDef.hazardKind === undefined) {
    return true;
  }
  return false;
}

function countOverburdenAbove(state: Readonly<GameState>, x: number, y: number, z: number): number {
  const { maxZ } = getMapZBounds(state.map);
  let load = 1;
  for (let probeZ = z + 1; probeZ <= maxZ; probeZ++) {
    if (!isInMapBounds(state.map, x, y, probeZ)) break;
    const def = getTileDefAt(state, x, y, probeZ);
    if (!def || def.isOpenAir === true) break;
    load += def.walkable ? 1 : 2;
  }
  return load;
}

/**
 * Evaluates material-aware structural span, overburden load, and graded stress state
 * (`stable` / `strained` / `critical` / `collapsed`) for voxel `(x, y, z)`.
 */
export function evaluateStructuralLoad(
  state: Readonly<GameState>,
  x: number,
  y: number,
  z: number
): StructuralLoadEvaluation {
  const materialId = resolveVoxelMaterialId(state, x, y, z);
  const materialDef = resolveMaterialDefinition(state, materialId);
  const maxSpanTiles = Math.max(1, materialDef?.maxSpanTiles ?? MAX_SUPPORT_SPAN_TILES);
  const loadCapacity = Math.max(1, materialDef?.structuralLoadCapacity ?? DEFAULT_STRUCTURAL_LOAD_CAPACITY);

  if (!isMultiZMap(state.map) || !isInMapBounds(state.map, x, y, z)) {
    return {
      supported: true,
      loadRatio: 0,
      spanDistance: 0,
      maxSpanTiles,
      loadCapacity,
      accumulatedLoad: 0,
      stressTier: 'stable',
      partialDamage: 0,
      ...(materialId !== undefined ? { materialId } : {})
    };
  }

  const def = getTileDefAt(state, x, y, z);
  if (!def || def.isOpenAir === true) {
    return {
      supported: true,
      loadRatio: 0,
      spanDistance: 0,
      maxSpanTiles,
      loadCapacity,
      accumulatedLoad: 0,
      stressTier: 'stable',
      partialDamage: 0,
      ...(materialId !== undefined ? { materialId } : {})
    };
  }

  const overburden = countOverburdenAbove(state, x, y, z);
  if (isCellLoadBearingOrGrounded(state, x, y, z)) {
    const loadRatio = Number((overburden / (loadCapacity * 2)).toFixed(3));
    return {
      supported: true,
      loadRatio,
      spanDistance: 0,
      maxSpanTiles,
      loadCapacity,
      accumulatedLoad: overburden,
      stressTier: 'stable',
      partialDamage: 0,
      ...(materialId !== undefined ? { materialId } : {})
    };
  }

  const visited = new Set<string>([`${x},${y}`]);
  const queue: Array<{ readonly x: number; readonly y: number; readonly dist: number }> = [{ x, y, dist: 0 }];
  let head = 0;
  let nearestSupportDist: number | undefined;

  while (head < queue.length) {
    const cur = queue[head++]!;
    if (cur.dist >= maxSpanTiles) continue;

    for (const [dx, dy] of ORTHOGONAL_DIRS) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      const key = `${nx},${ny}`;
      if (visited.has(key) || !isInMapBounds(state.map, nx, ny, z)) continue;
      const nDef = getTileDefAt(state, nx, ny, z);
      if (!nDef || nDef.isOpenAir === true) continue;
      if (isCellLoadBearingOrGrounded(state, nx, ny, z)) {
        nearestSupportDist = cur.dist + 1;
        break;
      }
      visited.add(key);
      queue.push({ x: nx, y: ny, dist: cur.dist + 1 });
    }
    if (nearestSupportDist !== undefined) break;
  }

  if (nearestSupportDist === undefined) {
    return {
      supported: false,
      loadRatio: 1.5,
      spanDistance: maxSpanTiles + 1,
      maxSpanTiles,
      loadCapacity,
      accumulatedLoad: overburden * (maxSpanTiles + 1),
      stressTier: 'collapsed',
      partialDamage: CAVE_IN_CRUSH_DAMAGE,
      ...(materialId !== undefined ? { materialId } : {})
    };
  }

  const accumulatedLoad = overburden * nearestSupportDist;
  const spanRatio = nearestSupportDist / maxSpanTiles;
  const capacityRatio = accumulatedLoad / loadCapacity;
  const loadRatio = Number(Math.max(spanRatio, capacityRatio).toFixed(3));

  if (capacityRatio > 1) {
    return {
      supported: false,
      loadRatio,
      spanDistance: nearestSupportDist,
      maxSpanTiles,
      loadCapacity,
      accumulatedLoad,
      stressTier: 'collapsed',
      partialDamage: CAVE_IN_CRUSH_DAMAGE,
      ...(materialId !== undefined ? { materialId } : {})
    };
  }

  const stressTier: StructuralStressTier =
    loadRatio >= CRITICAL_LOAD_RATIO_THRESHOLD
      ? 'critical'
      : loadRatio >= STRAINED_LOAD_RATIO_THRESHOLD
        ? 'strained'
        : 'stable';
  const partialDamage =
    stressTier === 'critical'
      ? Math.max(1, Math.round(CAVE_IN_CRUSH_DAMAGE * CRITICAL_SPALLING_DAMAGE_RATIO))
      : stressTier === 'strained'
        ? Math.max(1, Math.round(CAVE_IN_CRUSH_DAMAGE * PARTIAL_SPALLING_DAMAGE_RATIO))
        : 0;

  return {
    supported: true,
    loadRatio,
    spanDistance: nearestSupportDist,
    maxSpanTiles,
    loadCapacity,
    accumulatedLoad,
    stressTier,
    partialDamage,
    ...(materialId !== undefined ? { materialId } : {})
  };
}

/**
 * Evaluates whether the voxel at `(x, y, z)` has connected structural support to bedrock,
 * a load-bearing wall/pillar, or solid support directly below within its material's span & load capacity.
 */
export function evaluateStructuralSupport(state: Readonly<GameState>, x: number, y: number, z: number): boolean {
  return evaluateStructuralLoad(state, x, y, z).supported;
}

function resolveLandingZBelow(state: Readonly<GameState>, x: number, y: number, startZ: number): number {
  const { minZ } = getMapZBounds(state.map);
  for (let probeZ = startZ - 1; probeZ >= minZ; probeZ--) {
    if (!isInMapBounds(state.map, x, y, probeZ)) break;
    const def = getTileDefAt(state, x, y, probeZ);
    if (def && def.isOpenAir !== true) {
      return probeZ;
    }
  }
  return minZ;
}

/**
 * Checks whether sculpting or removing support at `(x, y, z)` strains or collapses upper floors/walls:
 * - `collapsed` voxels turn into `open_air`, drop rubble, deal full crushing damage, and trigger gravity.
 * - `strained` / `critical` voxels emit creaking/spalling warnings and partial falling-debris damage below.
 */
export function resolveCaveInAroundVoxel(state: GameState, x: number, y: number, z: number): GameState {
  if (!isMultiZMap(state.map)) return state;
  const { maxZ } = getMapZBounds(state.map);
  if (z + 1 > maxZ) return state;

  let nextState = state;
  const candidates: Array<readonly [number, number, number]> = [[x, y, z + 1]];
  for (const [dx, dy] of ORTHOGONAL_DIRS) {
    candidates.push([x + dx, y + dy, z + 1]);
  }

  let collapseCount = 0;
  let strainedCount = 0;
  for (const [cx, cy, cz] of candidates) {
    if (!isInMapBounds(nextState.map, cx, cy, cz)) continue;
    const tileId = getTileIdAt(nextState.map, cx, cy, cz);
    const tileDef = tileId ? nextState.campaign.tiles[tileId] : undefined;
    if (!tileDef || tileDef.isOpenAir === true) continue;

    const loadEval = evaluateStructuralLoad(nextState, cx, cy, cz);
    if (loadEval.supported) {
      if (loadEval.stressTier === 'strained' || loadEval.stressTier === 'critical') {
        strainedCount += 1;
        const landZ = resolveLandingZBelow(nextState, cx, cy, cz);
        if (loadEval.partialDamage > 0) {
          for (const victimId of getEntitiesAtPosition(nextState, cx, cy, landZ)) {
            if (!getComponent(nextState, victimId, ComponentType.Fighter)) continue;
            const existingDmg = getComponent(nextState, victimId, ComponentType.Damage) as DamageComponent | undefined;
            const instance = {
              amount: loadEval.partialDamage,
              tags: ['bludgeoning', CONSOLE_DAMAGE_TAG.CaveIn] as const
            };
            nextState = addComponent(nextState, victimId, {
              type: ComponentType.Damage,
              instances: existingDmg ? [...existingDmg.instances, instance] : [instance]
            });
          }
        }
      }
      continue;
    }

    collapseCount += 1;
    const dropItemId = tileDef.collapseDropItemId ?? tileDef.mineYieldItemId;
    nextState = mutateMapTile(nextState, cx, cy, 'open_air', cz);

    const landZ = resolveLandingZBelow(nextState, cx, cy, cz);
    if (dropItemId && nextState.campaign.items[dropItemId]) {
      [nextState] = spawnItem(nextState, dropItemId, cx, cy, landZ);
    }

    for (const victimId of getEntitiesAtPosition(nextState, cx, cy, landZ)) {
      if (!getComponent(nextState, victimId, ComponentType.Fighter)) continue;
      const existingDmg = getComponent(nextState, victimId, ComponentType.Damage) as DamageComponent | undefined;
      const instance = { amount: CAVE_IN_CRUSH_DAMAGE, tags: ['bludgeoning', CONSOLE_DAMAGE_TAG.CaveIn] as const };
      nextState = addComponent(nextState, victimId, {
        type: ComponentType.Damage,
        instances: existingDmg ? [...existingDmg.instances, instance] : [instance]
      });
    }

    for (const fallenId of [...getEntitiesAtPosition(nextState, cx, cy, cz)]) {
      nextState = resolveGravityForEntity(nextState, fallenId).state;
    }
  }

  if (collapseCount > 0) {
    nextState = addMessage(
      nextState,
      `Unsupported ceiling ${collapseCount > 1 ? 'sections collapse' : 'collapses'} in a cave-in!`,
      MessageLogCategory.CombatHit
    );
  } else if (strainedCount > 0) {
    nextState = addMessage(
      nextState,
      `The ceiling groans under heavy structural strain and sheds falling debris!`,
      MessageLogCategory.System
    );
  }

  return nextState;
}
