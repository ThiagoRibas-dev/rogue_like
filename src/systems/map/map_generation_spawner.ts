import {
  EDGE_ARROW_GLYPHS,
  EDGE_ARROW_SPRITE_IDS,
  type EdgeTransitionDirection
} from '../../constants/display.constants.ts';
import { withEcsBatchState } from '../../core/ecs/ecs_batch.ts';
import { addComponent, createEntity } from '../../core/ecs/ecs_core.ts';
import { spawnItem } from '../../core/ecs/ecs_item_promoter.ts';
import { spawnEntity } from '../../core/ecs/ecs_spawner.ts';
import { generateArea } from '../../map/generator.ts';
import { getTileIdAt, isInMapBounds } from '../../map/map_accessor.ts';
import type { AreaConnection } from '../../types/campaign.types.ts';
import type { RoomBounds } from '../../types/encounter.types.ts';
import {
  ComponentType,
  type Component,
  type PortalComponent,
  type PositionComponent,
  type RenderableComponent,
  type TagsComponent,
  type AgreementComponent
} from '../../types/components.types.ts';
import {
  type AreaData,
  type EntityId,
  type GameMap,
  type GameState,
  type PersistentEntityRecord
} from '../../types/game-state.types.ts';
import { assertNever } from '../../utils/assert.ts';
import { buildAreaDirectorContext } from './map_wake_respawn.ts';

/** Safety cap on local BFS frontier nodes when resolving a walkable spawn tile. */
const MAX_SAFE_PLACEMENT_BFS_NODES = 4096;

/** Options controlling runtime tile-placement validation and retry behavior. */
export interface SafePlacementOptions {
  /** Optional set of floor coordinate keys (`x,y,z`) reachable from the area's start position. */
  readonly reachableKeys?: ReadonlySet<string> | undefined;
  /** Descriptive context label used in runtime validation warnings/errors. */
  readonly contextLabel?: string | undefined;
  /** When `true`, allows stacking items on tiles already occupied by another entity. */
  readonly allowOccupiedTile?: boolean | undefined;
}

/** Result returned by `resolveSafePlacedCoords`. */
export interface ResolvedSafePlacement {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly relocated: boolean;
}

/** Default open-doorway sprite ID used for non-edge `'portal'` transitions without a template override. */
const DEFAULT_HORIZONTAL_PASSAGE_SPRITE_ID = 'tile_framed_door_1_open';

/** Fallback compass direction when neither `placementSide` nor finite map bounds are available. */
const DEFAULT_EDGE_TRANSITION_DIRECTION: EdgeTransitionDirection = 'east';

/**
 * Resolves the outward cardinal compass direction for a `direction: 'edge'` area transition.
 * Prefers explicit `connection.placementSide` (`top`/`bottom`/`left`/`right`); when omitted or `'any'`,
 * infers the nearest map boundary from `(x, y)` normalized against the map dimensions.
 *
 * @param connection Area connection metadata.
 * @param x Portal tile X coordinate.
 * @param y Portal tile Y coordinate.
 * @param mapWidth Width of the containing map in tiles.
 * @param mapHeight Height of the containing map in tiles.
 * @returns Resolved cardinal compass direction (`north` | `south` | `west` | `east`).
 */
export function resolveEdgeTransitionDirection(
  connection: AreaConnection,
  x: number,
  y: number,
  mapWidth: number,
  mapHeight: number
): EdgeTransitionDirection {
  const side = connection.placementSide;
  if (side !== undefined && side !== 'any') {
    switch (side) {
      case 'top':
        return 'north';
      case 'bottom':
        return 'south';
      case 'left':
        return 'west';
      case 'right':
        return 'east';
      default:
        return assertNever(side);
    }
  }

  if (mapWidth <= 0 || mapHeight <= 0) {
    return DEFAULT_EDGE_TRANSITION_DIRECTION;
  }

  const normalizedDistances: ReadonlyArray<{ readonly dir: EdgeTransitionDirection; readonly dist: number }> = [
    { dir: 'north', dist: Math.max(0, y) / mapHeight },
    { dir: 'south', dist: Math.max(0, mapHeight - 1 - y) / mapHeight },
    { dir: 'west', dist: Math.max(0, x) / mapWidth },
    { dir: 'east', dist: Math.max(0, mapWidth - 1 - x) / mapWidth }
  ];

  let best = normalizedDistances[0]!;
  for (let i = 1; i < normalizedDistances.length; i++) {
    const candidate = normalizedDistances[i]!;
    if (candidate.dist < best.dist) {
      best = candidate;
    }
  }
  return best.dir;
}

const PLACEMENT_NEIGHBOR_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
  [1, -1],
  [1, 1],
  [-1, 1],
  [-1, -1]
];

/**
 * Checks whether `(x, y, z)` lies within `map` bounds and references a walkable tile definition.
 */
export function isMapTileWalkable(
  state: Readonly<GameState>,
  map: Readonly<GameMap>,
  x: number,
  y: number,
  z = 0
): boolean {
  if (!isInMapBounds(map, x, y, z)) return false;
  const tileId = getTileIdAt(map, x, y, z);
  return tileId !== undefined && Boolean(state.campaign.tiles[tileId]?.walkable);
}

/**
 * Returns `true` when `templateId` is allowed to share a walkable tile with portals, spawn points,
 * or other entities (items, doorway fixtures, and non-actor terrain/`place:*` markers) without
 * triggering occupancy relocation.
 */
export function shouldAllowEntityOnOccupiedTile(state: Readonly<GameState>, templateId: string): boolean {
  if (state.campaign.items[templateId] !== undefined) return true;
  const tpl = state.campaign.entities[templateId];
  if (!tpl || tpl.isActor) return false;
  return tpl.tags?.some((t) => t === 'door' || t === 'terrain' || t.startsWith('place:')) === true;
}

/**
 * Flood-fills walkable tiles reachable from `(startX, startY, startZ)` on fixed-bounds maps.
 * Returns `undefined` on chunk-grid maps so callers fall back to bounded local BFS.
 *
 * @param state Readonly GameState containing tile definitions.
 * @param map Target GameMap.
 * @param startX Seed X coordinate.
 * @param startY Seed Y coordinate.
 * @param startZ Seed Z level (default `0`).
 * @returns Set of reachable `"x,y,z"` keys, or `undefined` on infinite chunked maps.
 */
export function computeReachableFloorKeys(
  state: Readonly<GameState>,
  map: Readonly<GameMap>,
  startX: number,
  startY: number,
  startZ = 0
): ReadonlySet<string> | undefined {
  if (map.chunkGrid !== undefined) return undefined;
  if (!isMapTileWalkable(state, map, startX, startY, startZ)) return undefined;

  const startKey = `${startX},${startY},${startZ}`;
  const visited = new Set<string>([startKey]);
  const queue: Array<{ readonly x: number; readonly y: number }> = [{ x: startX, y: startY }];
  const maxNodes = Math.max(1, map.width * map.height);
  let head = 0;

  while (head < queue.length && visited.size < maxNodes) {
    const cur = queue[head++]!;
    for (const [dx, dy] of PLACEMENT_NEIGHBOR_OFFSETS) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (!isMapTileWalkable(state, map, nx, ny, startZ)) continue;
      const key = `${nx},${ny},${startZ}`;
      if (visited.has(key)) continue;
      visited.add(key);
      queue.push({ x: nx, y: ny });
    }
  }

  return visited;
}

function canAcceptCandidateCoord(
  state: Readonly<GameState>,
  map: Readonly<GameMap>,
  occupiedCoords: ReadonlySet<string>,
  x: number,
  y: number,
  z: number,
  options?: SafePlacementOptions
): boolean {
  if (!isMapTileWalkable(state, map, x, y, z)) return false;
  const key = `${x},${y},${z}`;
  if (options?.allowOccupiedTile !== true && occupiedCoords.has(key)) return false;
  if (options?.reachableKeys !== undefined && options.reachableKeys.size > 0 && !options.reachableKeys.has(key)) {
    return false;
  }
  return true;
}

/**
 * Validates that `(desiredX, desiredY, desiredZ)` is in-bounds, walkable, unoccupied (unless
 * `allowOccupiedTile` is set), and reachable (when `reachableKeys` is provided).
 * If invalid, logs a structured runtime warning and retries via local BFS expansion followed by
 * a nearest-valid-tile scan across fixed-bounds maps. Returns `null` (and logs an error) only
 * when no valid walkable tile exists anywhere on the level.
 *
 * @param state Readonly GameState.
 * @param map Target GameMap.
 * @param occupiedCoords Mutable set of occupied `"x,y,z"` keys updated on placement.
 * @param desiredX Desired X coordinate.
 * @param desiredY Desired Y coordinate.
 * @param desiredZ Desired Z coordinate (default `0`).
 * @param options Optional reachability/logging/stacking controls.
 * @returns Resolved safe coordinate with `relocated` flag, or `null` if no valid tile exists.
 */
export function resolveSafePlacedCoords(
  state: Readonly<GameState>,
  map: Readonly<GameMap>,
  occupiedCoords: Set<string>,
  desiredX: number,
  desiredY: number,
  desiredZ = 0,
  options?: SafePlacementOptions
): ResolvedSafePlacement | null {
  const inRawBounds = isInMapBounds(map, desiredX, desiredY, desiredZ);
  if (inRawBounds && canAcceptCandidateCoord(state, map, occupiedCoords, desiredX, desiredY, desiredZ, options)) {
    if (options?.allowOccupiedTile !== true) {
      occupiedCoords.add(`${desiredX},${desiredY},${desiredZ}`);
    }
    return { x: desiredX, y: desiredY, z: desiredZ, relocated: false };
  }

  const label = options?.contextLabel ?? 'entity';
  console.warn(
    `[PlacementGuard] Invalid placement for ${label} at (${desiredX}, ${desiredY}, z=${desiredZ}); retrying nearest valid walkable tile.`
  );

  const clampedX = map.chunkGrid !== undefined ? desiredX : Math.max(0, Math.min(map.width - 1, desiredX));
  const clampedY = map.chunkGrid !== undefined ? desiredY : Math.max(0, Math.min(map.height - 1, desiredY));
  const initialKey = `${clampedX},${clampedY},${desiredZ}`;

  if (canAcceptCandidateCoord(state, map, occupiedCoords, clampedX, clampedY, desiredZ, options)) {
    if (options?.allowOccupiedTile !== true) {
      occupiedCoords.add(initialKey);
    }
    return { x: clampedX, y: clampedY, z: desiredZ, relocated: true };
  }

  const visited = new Set<string>([initialKey]);
  const queue: Array<{ readonly x: number; readonly y: number }> = [{ x: clampedX, y: clampedY }];
  let head = 0;

  while (head < queue.length && queue.length < MAX_SAFE_PLACEMENT_BFS_NODES) {
    const cur = queue[head++]!;
    for (const [dx, dy] of PLACEMENT_NEIGHBOR_OFFSETS) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (!isInMapBounds(map, nx, ny, desiredZ)) continue;
      const key = `${nx},${ny},${desiredZ}`;
      if (visited.has(key)) continue;
      visited.add(key);
      if (canAcceptCandidateCoord(state, map, occupiedCoords, nx, ny, desiredZ, options)) {
        if (options?.allowOccupiedTile !== true) {
          occupiedCoords.add(key);
        }
        return { x: nx, y: ny, z: desiredZ, relocated: true };
      }
      queue.push({ x: nx, y: ny });
    }
  }

  // Fallback retry scan across all reachable / walkable floor tiles on fixed-bounds maps.
  if (map.chunkGrid === undefined) {
    let best: { readonly x: number; readonly y: number; readonly distSq: number } | undefined;
    const evaluateCandidate = (cx: number, cy: number): void => {
      if (!canAcceptCandidateCoord(state, map, occupiedCoords, cx, cy, desiredZ, options)) return;
      const ddx = cx - desiredX;
      const ddy = cy - desiredY;
      const distSq = ddx * ddx + ddy * ddy;
      if (best === undefined || distSq < best.distSq) {
        best = { x: cx, y: cy, distSq };
      }
    };

    if (options?.reachableKeys !== undefined && options.reachableKeys.size > 0) {
      for (const key of options.reachableKeys) {
        const [xStr, yStr, zStr] = key.split(',');
        if (Number(zStr) !== desiredZ) continue;
        evaluateCandidate(Number(xStr), Number(yStr));
      }
    } else {
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          evaluateCandidate(x, y);
        }
      }
    }

    if (best !== undefined) {
      if (options?.allowOccupiedTile !== true) {
        occupiedCoords.add(`${best.x},${best.y},${desiredZ}`);
      }
      return { x: best.x, y: best.y, z: desiredZ, relocated: true };
    }
  }

  console.error(
    `[PlacementGuard] Failed to find any valid walkable tile for ${label} (desired ${desiredX}, ${desiredY}, z=${desiredZ}); skipping spawn to prevent wall-trap.`
  );
  return null;
}

/**
 * Instantiates a single area-connection portal or stair entity into `state` with direction-appropriate
 * sprite/glyph visuals (`stairs_up`/`stairs_down` for vertical Z links, open archway passage for horizontal
 * `edge` connections, and portal visuals or template overrides for `portal` links).
 *
 * @param state Current GameState.
 * @param portal Generated portal placement coordinate and connection metadata.
 * @returns Updated GameState and created portal EntityId.
 */
export function spawnAreaPortalEntity(
  state: GameState,
  portal: {
    readonly x: number;
    readonly y: number;
    readonly z?: number | undefined;
    readonly connection: AreaConnection;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  let nextState = state;
  let portalEntityId: EntityId;
  const pz = portal.z ?? portal.connection.placementZ ?? 0;

  const portalComp: PortalComponent = {
    type: ComponentType.Portal,
    targetAreaId: portal.connection.targetAreaId,
    targetX: portal.connection.targetX,
    targetY: portal.connection.targetY,
    ...(portal.connection.targetZ !== undefined ? { targetZ: portal.connection.targetZ } : {}),
    ...(portal.connection.preserveCoords !== undefined ? { preserveCoords: portal.connection.preserveCoords } : {})
  };

  if (
    (portal.connection.direction === 'portal' || portal.connection.direction === 'edge') &&
    portal.connection.portalTemplateId
  ) {
    if (state.campaign.entities[portal.connection.portalTemplateId]) {
      [nextState, portalEntityId] = spawnEntity(
        nextState,
        portal.connection.portalTemplateId,
        portal.x,
        portal.y,
        undefined,
        undefined,
        pz
      );
      nextState = addComponent(nextState, portalEntityId, portalComp);
      return { state: nextState, entityId: portalEntityId };
    }
    if (state.campaign.items[portal.connection.portalTemplateId]) {
      [nextState, portalEntityId] = spawnItem(nextState, portal.connection.portalTemplateId, portal.x, portal.y, pz);
      nextState = addComponent(nextState, portalEntityId, portalComp);
      return { state: nextState, entityId: portalEntityId };
    }
    console.warn(`Portal template ${portal.connection.portalTemplateId} not found.`);
    [nextState, portalEntityId] = createEntity(nextState);
    const pos: PositionComponent = {
      type: ComponentType.Position,
      x: portal.x,
      y: portal.y,
      ...(pz !== 0 ? { z: pz } : {})
    };
    nextState = addComponent(addComponent(nextState, portalEntityId, pos), portalEntityId, portalComp);
    return { state: nextState, entityId: portalEntityId };
  }

  const direction = portal.connection.direction;
  let spriteId: string;
  let glyph: string;

  switch (direction) {
    case 'edge': {
      const edgeDir = resolveEdgeTransitionDirection(
        portal.connection,
        portal.x,
        portal.y,
        state.map.width,
        state.map.height
      );
      spriteId = state.campaign.tiles['edge']?.spriteId ?? EDGE_ARROW_SPRITE_IDS[edgeDir];
      glyph = EDGE_ARROW_GLYPHS[edgeDir];
      break;
    }
    case 'portal': {
      spriteId =
        state.campaign.tiles['portal']?.spriteId ??
        state.campaign.tiles['passage']?.spriteId ??
        DEFAULT_HORIZONTAL_PASSAGE_SPRITE_ID;
      glyph = 'O';
      break;
    }
    case 'up': {
      spriteId = state.campaign.tiles['stairs_up']?.spriteId ?? 'stairs_up';
      glyph = state.campaign.theme.glyphs.stairsUp ?? '<';
      break;
    }
    case 'down': {
      spriteId = state.campaign.tiles['stairs_down']?.spriteId ?? 'stairs_down';
      glyph = state.campaign.theme.glyphs.stairsDown ?? '>';
      break;
    }
    default:
      return assertNever(direction);
  }

  const pos: PositionComponent = {
    type: ComponentType.Position,
    x: portal.x,
    y: portal.y,
    ...(pz !== 0 ? { z: pz } : {})
  };
  const render: RenderableComponent = {
    type: ComponentType.Renderable,
    glyph,
    fg: state.campaign.theme.colors.stairsFg ?? '#ffffff',
    bg: state.campaign.theme.colors.transparent ?? 'transparent',
    spriteId
  };
  const tags: TagsComponent = {
    type: ComponentType.Tags,
    tags: ['portal']
  };

  nextState = withEcsBatchState(nextState, (batch) => {
    portalEntityId = batch.createEntity();
    batch.addComponent(portalEntityId, pos);
    batch.addComponent(portalEntityId, render);
    batch.addComponent(portalEntityId, portalComp);
    batch.addComponent(portalEntityId, tags);
  });
  return { state: nextState, entityId: portalEntityId! };
}

/**
 * Generates a fresh area floor, instantiating portals and placed entities via ECS.
 */
export function generateAndPopulateAreaFloor(
  state: GameState,
  targetAreaId: string,
  initialSpawnX: number,
  initialSpawnY: number,
  nextPersistentEntities: Map<EntityId, PersistentEntityRecord>,
  nextAreas?: ReadonlyMap<string, AreaData>,
  initialSpawnZ = 0,
  hasExplicitSpawnZ = false
): {
  targetMap: GameMap;
  targetRooms: ReadonlyArray<RoomBounds>;
  targetLastSpawnTurn: number;
  spawnX: number;
  spawnY: number;
  spawnZ: number;
  nextEntities: ReadonlyArray<EntityId>;
  nextComponents: Map<EntityId, Readonly<Record<string, Component>>>;
  nextEntityId: number;
  nextItemInstanceId: number;
} {
  const directorContext = buildAreaDirectorContext(state, targetAreaId, true);
  const generated = generateArea(state.campaign, targetAreaId, directorContext);
  const targetMap = generated.map;
  const targetRooms = generated.rooms ?? [];
  const targetLastSpawnTurn = state.globalTurn;

  let spawnX = initialSpawnX;
  let spawnY = initialSpawnY;
  let spawnZ = initialSpawnZ;
  let foundStairs = false;

  if (spawnX === -1 || spawnY === -1) {
    for (const portal of generated.portals) {
      if (portal.connection.targetAreaId === state.currentAreaId) {
        spawnX = portal.x;
        spawnY = portal.y;
        if (!hasExplicitSpawnZ) {
          spawnZ = portal.z ?? portal.connection.placementZ ?? 0;
        }
        foundStairs = true;
        break;
      }
    }
  }

  if (!foundStairs && (spawnX === -1 || spawnY === -1)) {
    spawnX = generated.startPos.x;
    spawnY = generated.startPos.y;
    if (!hasExplicitSpawnZ) {
      spawnZ = generated.startPos.z ?? 0;
    }
  }

  let tempState: GameState = {
    ...state,
    entities: [],
    components: new Map(),
    map: targetMap,
    areas: nextAreas ?? state.areas,
    persistentEntities: nextPersistentEntities
  };

  for (const portal of generated.portals) {
    tempState = spawnAreaPortalEntity(tempState, portal).state;
  }

  if (generated.placedEntities) {
    const occupiedCoords = new Set<string>([`${spawnX},${spawnY},${spawnZ}`]);
    for (const portal of generated.portals) {
      occupiedCoords.add(`${portal.x},${portal.y},${portal.z ?? portal.connection.placementZ ?? 0}`);
    }
    const reachableKeys = computeReachableFloorKeys(tempState, targetMap, spawnX, spawnY, spawnZ);

    for (const ent of generated.placedEntities) {
      const ez = ent.z ?? 0;
      const isItem = state.campaign.items[ent.templateId] !== undefined;
      const placement = resolveSafePlacedCoords(tempState, targetMap, occupiedCoords, ent.x, ent.y, ez, {
        ...(ez === spawnZ && reachableKeys !== undefined ? { reachableKeys } : {}),
        contextLabel: `${targetAreaId}:${ent.templateId}`,
        allowOccupiedTile: shouldAllowEntityOnOccupiedTile(state, ent.templateId)
      });
      if (placement === null) continue;
      const px = placement.x;
      const py = placement.y;
      const pz = placement.z;

      if (isItem) {
        [tempState] = spawnItem(tempState, ent.templateId, px, py, pz);
      } else if (state.campaign.entities[ent.templateId]) {
        if (ent.preExistingEntityId !== undefined) {
          const minionId = ent.preExistingEntityId;
          const minionComps = state.components.get(minionId) || state.persistentEntities.get(minionId)?.components;
          if (minionComps) {
            const updatedAgreement: AgreementComponent = {
              ...(minionComps[ComponentType.Agreement] as AgreementComponent),
              isFulfilled: true
            };
            const finalComps = {
              ...minionComps,
              [ComponentType.Position]: {
                type: ComponentType.Position,
                x: px,
                y: py,
                ...(pz !== 0 ? { z: pz } : {})
              } as PositionComponent,
              [ComponentType.Agreement]: updatedAgreement
            };
            tempState = {
              ...tempState,
              entities: [...tempState.entities, minionId],
              components: new Map([...tempState.components.entries(), [minionId, finalComps]])
            };
            nextPersistentEntities.delete(minionId);
          }
        } else {
          [tempState] = spawnEntity(tempState, ent.templateId, px, py, ent.dynamicTraits, ent.inventory, pz);
        }
      } else {
        console.warn(`Placed entity template ${ent.templateId} not found in items or entities registries.`);
      }
    }
  }

  return {
    targetMap,
    targetRooms,
    targetLastSpawnTurn,
    spawnX,
    spawnY,
    spawnZ,
    nextEntities: tempState.entities,
    nextComponents: tempState.components as Map<EntityId, Readonly<Record<string, Component>>>,
    nextEntityId: tempState.nextEntityId,
    nextItemInstanceId: tempState.nextItemInstanceId
  };
}
