import * as ROT from 'rot-js';
import type { AreaConnection, AreaDefinition, CampaignData } from '../types/campaign.types.ts';
import type { Tile } from '../types/game-state.types.ts';
import type { RoomBounds } from '../types/encounter.types.ts';
import { coordToIndex } from '../utils/grid.ts';
import { runDLA } from './dla.ts';
import { applyBiomesAndCull, computeHotPathDijkstra } from './stages/biome_dijkstra_stages.ts';
import {
  selectCellularPortalCoord,
  selectCenteredStartCoord,
  selectDiggerPortalCandidate
} from './stages/portal_placement.ts';

export { applyBiomesAndCull, computeHotPathDijkstra };

/** Procedural tile palette resolved for an area. */
export interface ResolvedPalette {
  readonly wall: string;
  readonly floor: string;
  readonly door: string;
  readonly water: string;
}

/** Entity placement definition populated during generation stages. */
export interface PlacedEntityDef {
  readonly templateId: string;
  readonly x: number;
  readonly y: number;
  readonly dynamicTraits?: ReadonlyArray<string> | undefined;
  readonly inventory?: ReadonlyArray<string> | undefined;
}

export type DiggerRoom = ReturnType<InstanceType<typeof ROT.Map.Digger>['getRooms']>[number];

/** Result of the initial base geometry carving stage. */
export interface BaseCarveResult {
  readonly tiles: Tile[];
  readonly diggerRooms?: DiggerRoom[] | undefined;
}

/** Result of the room and portal placement stage. */
export interface RoomsAndPortalsResult {
  readonly startPos: { readonly x: number; readonly y: number };
  readonly portals: ReadonlyArray<{ readonly x: number; readonly y: number; readonly connection: AreaConnection }>;
  readonly rooms: ReadonlyArray<RoomBounds>;
  readonly placedEntities: PlacedEntityDef[];
}

/** Resolves procedural tile palette overrides with default stone theme fallback. */
export function resolvePalette(areaDef: AreaDefinition): ResolvedPalette {
  return (
    areaDef.proceduralPalette || {
      wall: 'stone_wall',
      floor: 'stone_floor',
      door: 'wooden_door',
      water: 'shallow_water'
    }
  );
}

/** Carves initial cavern or dungeon boundary geometry into a tile array. */
export function carveBaseGeometry(
  areaDef: AreaDefinition,
  width: number,
  height: number,
  palette: ResolvedPalette,
  rules: CampaignData['rules']['map']
): BaseCarveResult {
  const tiles: Tile[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      tiles.push({ tileId: palette.wall, x, y, explored: false });
    }
  }

  if (areaDef.generatorType === 'cellular') {
    const cellular = new ROT.Map.Cellular(width, height);
    cellular.randomize(0.5);
    for (let i = 0; i < 4; i++) {
      cellular.create();
    }
    cellular.connect((x: number, y: number, value: number) => {
      if (value === 0) {
        const index = coordToIndex(x, y, width);
        const tile = tiles[index];
        if (tile !== undefined) {
          tiles[index] = { ...tile, tileId: palette.floor };
        }
      }
    }, 0);
    return { tiles };
  }

  if (areaDef.generatorType === 'dla') {
    const percentage = areaDef.dlaTargetFloorPercentage ?? 0.3;
    const targetFloorCount = Math.floor(width * height * percentage);
    const dlaFloors = runDLA(width, height, targetFloorCount);
    dlaFloors.forEach((coordStr) => {
      const [xStr, yStr] = coordStr.split(',');
      const x = Number(xStr);
      const y = Number(yStr);
      const index = coordToIndex(x, y, width);
      const tile = tiles[index];
      if (tile !== undefined) {
        tiles[index] = { ...tile, tileId: palette.floor };
      }
    });
    return { tiles };
  }

  const digger = new ROT.Map.Digger(width, height, {
    roomWidth: [rules.minRoomWidth, rules.maxRoomWidth],
    roomHeight: [rules.minRoomHeight, rules.maxRoomHeight],
    corridorLength: [rules.minCorridorLength, rules.maxCorridorLength],
    dugPercentage: rules.dugPercentage
  });

  digger.create((x: number, y: number, value: number) => {
    if (value === 0) {
      const index = coordToIndex(x, y, width);
      const tile = tiles[index];
      if (tile !== undefined) {
        tiles[index] = { ...tile, tileId: palette.floor };
      }
    }
  });

  const rooms = digger.getRooms();
  if (rooms.length === 0) throw new Error('Dungeon generation failed: No rooms were created.');
  return { tiles, diggerRooms: rooms };
}

/** Carves portals, resolves start position, and extracts room boundaries. */
export function carveRoomsAndPortals(
  areaDef: AreaDefinition,
  width: number,
  height: number,
  palette: ResolvedPalette,
  tiles: Tile[],
  diggerRooms?: DiggerRoom[]
): RoomsAndPortalsResult {
  let startX = -1;
  let startY = -1;
  const portals: Array<{ x: number; y: number; connection: AreaConnection }> = [];
  const finalPlacedEntities: PlacedEntityDef[] = areaDef.placedEntities ? [...areaDef.placedEntities] : [];
  let parsedRooms: Array<RoomBounds> = [];

  if (areaDef.generatorType === 'cellular' || areaDef.generatorType === 'dla') {
    const floorCoords: Array<{ x: number; y: number }> = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = coordToIndex(x, y, width);
        if (tiles[idx] && tiles[idx].tileId === palette.floor) {
          floorCoords.push({ x, y });
        }
      }
    }
    if (floorCoords.length === 0) {
      throw new Error(
        `${areaDef.generatorType === 'cellular' ? 'Cellular' : 'DLA'} generation failed: No floor tiles were created.`
      );
    }
    const startTile = selectCenteredStartCoord(floorCoords, width, height);
    startX = startTile.x;
    startY = startTile.y;

    if (areaDef.connections) {
      areaDef.connections.forEach((conn) => {
        const pt = selectCellularPortalCoord(floorCoords, conn, portals, startTile, width, height);
        portals.push({ x: pt.x, y: pt.y, connection: conn });
      });
    }
  } else if (diggerRooms && diggerRooms.length > 0) {
    const firstRoom = diggerRooms[0];
    if (firstRoom === undefined) throw new Error('Dungeon generation failed: First room is undefined.');
    const center = firstRoom.getCenter();
    startX = center[0]!;
    startY = center[1]!;

    if (areaDef.connections) {
      areaDef.connections.forEach((conn, index) => {
        let roomIndex = index % diggerRooms.length;
        if (conn.direction === 'portal' || conn.direction === 'edge') {
          const side = conn.placementSide || 'any';
          if (side !== 'any') {
            let bestIndex = roomIndex;
            let bestScore = -Infinity;
            diggerRooms.forEach((r, idx) => {
              const score =
                side === 'top'
                  ? -r.getTop()
                  : side === 'bottom'
                    ? r.getBottom()
                    : side === 'left'
                      ? -r.getLeft()
                      : side === 'right'
                        ? r.getRight()
                        : 0;
              const noisyScore = score + ROT.RNG.getUniform();
              if (noisyScore > bestScore) {
                bestScore = noisyScore;
                bestIndex = idx;
              }
            });
            roomIndex = bestIndex;
          }
        }

        const room = diggerRooms[roomIndex];
        if (room) {
          let px = room.getCenter()[0]!;
          let py = room.getCenter()[1]!;
          if (conn.direction === 'portal' || conn.direction === 'edge') {
            const side = conn.placementSide || 'any';
            const candidates: Array<{ x: number; y: number }> = [];
            const rLeft = room.getLeft();
            const rRight = room.getRight();
            const rTop = room.getTop();
            const rBottom = room.getBottom();

            for (let wx = rLeft - 1; wx <= rRight + 1; wx++) {
              for (let wy = rTop - 1; wy <= rBottom + 1; wy++) {
                if (wx > 0 && wx < width - 1 && wy > 0 && wy < height - 1) {
                  const isTop = wy === rTop - 1 && wx >= rLeft && wx <= rRight;
                  const isBottom = wy === rBottom + 1 && wx >= rLeft && wx <= rRight;
                  const isLeft = wx === rLeft - 1 && wy >= rTop && wy <= rBottom;
                  const isRight = wx === rRight + 1 && wy >= rTop && wy <= rBottom;
                  const matchesSide =
                    side === 'any'
                      ? isTop || isBottom || isLeft || isRight
                      : side === 'top'
                        ? isTop
                        : side === 'bottom'
                          ? isBottom
                          : side === 'left'
                            ? isLeft
                            : isRight;
                  if (matchesSide) candidates.push({ x: wx, y: wy });
                }
              }
            }
            const chosen = selectDiggerPortalCandidate(candidates, portals, { x: px, y: py });
            px = chosen.x;
            py = chosen.y;
          }
          const pIndex = coordToIndex(px, py, width);
          const tile = tiles[pIndex];
          if (tile) {
            tiles[pIndex] = { ...tile, tileId: palette.floor };
            portals.push({ x: px, y: py, connection: conn });
          }
        }
      });
    }

    const portalCoordKeys = new Set<string>(portals.map((p) => `${p.x},${p.y}`));
    const isWallAt = (x: number, y: number): boolean => {
      if (x < 0 || y < 0 || x >= width || y >= height) return true;
      return tiles[coordToIndex(x, y, width)]?.tileId === palette.wall;
    };
    const diggerDoorCandidates: Array<{ readonly x: number; readonly y: number }> = [];
    const seenCandidateKeys = new Set<string>();
    for (const r of diggerRooms) {
      r.getDoors((dx: number, dy: number) => {
        const key = `${dx},${dy}`;
        if (seenCandidateKeys.has(key)) return;
        seenCandidateKeys.add(key);
        diggerDoorCandidates.push({ x: dx, y: dy });
      });
    }

    const acceptedDiggerDoorKeys = new Set<string>();
    for (const candidate of diggerDoorCandidates) {
      const { x: dx, y: dy } = candidate;
      if (dx <= 0 || dx >= width - 1 || dy <= 0 || dy >= height - 1) continue;
      const key = `${dx},${dy}`;
      if (portalCoordKeys.has(key)) continue;

      const hasHorizontalWallFrame =
        isWallAt(dx - 1, dy) && isWallAt(dx + 1, dy) && !isWallAt(dx, dy - 1) && !isWallAt(dx, dy + 1);
      const hasVerticalWallFrame =
        isWallAt(dx, dy - 1) && isWallAt(dx, dy + 1) && !isWallAt(dx - 1, dy) && !isWallAt(dx + 1, dy);
      if (!hasHorizontalWallFrame && !hasVerticalWallFrame) continue;

      const hasAdjacentDoor =
        acceptedDiggerDoorKeys.has(`${dx - 1},${dy}`) ||
        acceptedDiggerDoorKeys.has(`${dx + 1},${dy}`) ||
        acceptedDiggerDoorKeys.has(`${dx},${dy - 1}`) ||
        acceptedDiggerDoorKeys.has(`${dx},${dy + 1}`);
      if (hasAdjacentDoor) continue;

      acceptedDiggerDoorKeys.add(key);
    }

    for (const doorKey of acceptedDiggerDoorKeys) {
      const [dxStr, dyStr] = doorKey.split(',');
      const dx = Number(dxStr);
      const dy = Number(dyStr);
      const idx = coordToIndex(dx, dy, width);
      const tile = tiles[idx];
      if (tile) {
        tiles[idx] = { ...tile, tileId: palette.floor };
        finalPlacedEntities.push({ templateId: palette.door, x: dx, y: dy });
      }
    }

    const subBiomeEntries = areaDef.subBiomes ? Object.entries(areaDef.subBiomes) : [];
    parsedRooms = diggerRooms.map((r, index) => {
      const isSafe = index === 0;

      const roomTags: string[] = [];
      if (!isSafe && subBiomeEntries.length > 0) {
        for (const [tag, probability] of subBiomeEntries) {
          if (ROT.RNG.getUniform() < probability) roomTags.push(tag);
        }
      }

      const roomCenter = r.getCenter();
      const baseRoom = {
        left: r.getLeft(),
        right: r.getRight(),
        top: r.getTop(),
        bottom: r.getBottom(),
        centerX: roomCenter[0]!,
        centerY: roomCenter[1]!,
        isSafe
      };
      return roomTags.length > 0 ? { ...baseRoom, tags: roomTags } : baseRoom;
    });
  }

  return { startPos: { x: startX, y: startY }, portals, rooms: parsedRooms, placedEntities: finalPlacedEntities };
}

/** Canonical ordered stage identifiers for procedural dungeon generation (`M219`). */
export type GenerationStageId = 'carve_base' | 'carve_rooms_portals' | 'apply_biomes_cull' | 'hot_path_dijkstra';

/** Canonical stage ordering contract enforced by `runDungeonGenerationPipeline` (`M219`). */
export const DEFAULT_DUNGEON_GENERATION_STAGES: ReadonlyArray<GenerationStageId> = [
  'carve_base',
  'carve_rooms_portals',
  'apply_biomes_cull',
  'hot_path_dijkstra'
];

/** Optional stage configuration overrides for `runDungeonGenerationPipeline` (`M219`). */
export interface GenerationStageConfig {
  readonly orderedStages?: ReadonlyArray<GenerationStageId> | undefined;
  readonly waterScatterChanceOverride?: number | undefined;
  readonly ensurePortalConnectivity?: boolean | undefined;
}

/** Explicit telemetry and invariant report emitted by `runDungeonGenerationPipeline` (`M219`). */
export interface StageExecutionReport {
  readonly executedStages: ReadonlyArray<GenerationStageId>;
  readonly playableFloorCount: number;
  readonly portalCount: number;
  readonly hotPathTileCount: number;
  readonly allPortalsOnPlayableFloor: boolean;
}

/** Result of executing the canonical 4-stage procedural map pipeline (`M219`). */
export interface DungeonGenerationPipelineResult {
  readonly tiles: Tile[];
  readonly startPos: { readonly x: number; readonly y: number };
  readonly portals: ReadonlyArray<{ readonly x: number; readonly y: number; readonly connection: AreaConnection }>;
  readonly rooms: ReadonlyArray<RoomBounds>;
  readonly placedEntities: PlacedEntityDef[];
  readonly hotPathCoords: ReadonlySet<string>;
  readonly report: StageExecutionReport;
}

/**
 * Validates and executes the canonical procedural dungeon generation pipeline in strict stage order
 * (`carve_base` -> `carve_rooms_portals` -> `apply_biomes_cull` -> `hot_path_dijkstra`), returning
 * both generated geometry and a verifiable `StageExecutionReport`.
 *
 * @param areaDef Area definition being generated.
 * @param width Map width in tiles.
 * @param height Map height in tiles.
 * @param palette Resolved tile palette.
 * @param rules Campaign map rules.
 * @param config Optional stage contract overrides.
 * @returns `DungeonGenerationPipelineResult`.
 */
export function runDungeonGenerationPipeline(
  areaDef: AreaDefinition,
  width: number,
  height: number,
  palette: ResolvedPalette,
  rules: CampaignData['rules']['map'],
  config?: GenerationStageConfig
): DungeonGenerationPipelineResult {
  const orderedStages = config?.orderedStages ?? DEFAULT_DUNGEON_GENERATION_STAGES;
  const idxBase = orderedStages.indexOf('carve_base');
  const idxRooms = orderedStages.indexOf('carve_rooms_portals');
  const idxBiomes = orderedStages.indexOf('apply_biomes_cull');
  const idxHotPath = orderedStages.indexOf('hot_path_dijkstra');

  if (idxBase < 0 || idxRooms < 0 || idxBiomes < 0 || idxHotPath < 0) {
    throw new Error('GenerationStagePipelineContract violation: all four canonical stages must be scheduled.');
  }
  if (!(idxBase < idxRooms && idxRooms < idxBiomes && idxBiomes < idxHotPath)) {
    throw new Error(
      'GenerationStagePipelineContract violation: stage order must satisfy carve_base < carve_rooms_portals < apply_biomes_cull < hot_path_dijkstra.'
    );
  }

  const executedStages: GenerationStageId[] = [];
  const baseCarve = carveBaseGeometry(areaDef, width, height, palette, rules);
  executedStages.push('carve_base');

  const portalsResult = carveRoomsAndPortals(areaDef, width, height, palette, baseCarve.tiles, baseCarve.diggerRooms);
  executedStages.push('carve_rooms_portals');

  const protectedCoords = new Set<string>([`${portalsResult.startPos.x},${portalsResult.startPos.y}`]);
  for (const p of portalsResult.portals) {
    protectedCoords.add(`${p.x},${p.y}`);
  }
  const rooms = applyBiomesAndCull(
    areaDef,
    width,
    height,
    palette,
    baseCarve.tiles,
    portalsResult.rooms,
    config?.waterScatterChanceOverride ?? rules.waterScatterChance,
    protectedCoords
  );
  executedStages.push('apply_biomes_cull');

  const hotPathCoords = computeHotPathDijkstra(
    portalsResult.startPos.x,
    portalsResult.startPos.y,
    portalsResult.portals,
    baseCarve.tiles,
    width,
    height,
    palette,
    areaDef
  );
  executedStages.push('hot_path_dijkstra');

  let playableFloorCount = 0;
  for (const t of baseCarve.tiles) {
    if (t.tileId !== palette.wall) {
      playableFloorCount += 1;
    }
  }
  const allPortalsOnPlayableFloor = portalsResult.portals.every((p) => {
    const idx = coordToIndex(p.x, p.y, width);
    return baseCarve.tiles[idx]?.tileId !== palette.wall;
  });

  if (config?.ensurePortalConnectivity === true && !allPortalsOnPlayableFloor) {
    throw new Error('GenerationStagePipelineContract violation: portal tile was overwritten with wall geometry.');
  }

  return {
    tiles: baseCarve.tiles,
    startPos: portalsResult.startPos,
    portals: portalsResult.portals,
    rooms,
    placedEntities: portalsResult.placedEntities,
    hotPathCoords,
    report: {
      executedStages,
      playableFloorCount,
      portalCount: portalsResult.portals.length,
      hotPathTileCount: hotPathCoords.size,
      allPortalsOnPlayableFloor
    }
  };
}
