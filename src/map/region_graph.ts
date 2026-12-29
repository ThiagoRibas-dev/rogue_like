import {
  canTraverseVerticalTiles,
  getMapZBounds,
  getTileDefAt,
  isInMapBounds,
  isMultiZMap
} from '../map/map_accessor.ts';
import { registerMapInvalidationListener } from './map_invalidation.ts';
import { ComponentType, type CrossingComponent, type PositionComponent } from '../types/components.types.ts';
import type { GameState } from '../types/game-state.types.ts';
import type { WorldChunk } from '../types/world-chunk.types.ts';
import { resolveCrossingBehaviorProfile } from '../utils/crossing_profiles.ts';
import { packWorldCoord3D, toSpatialKey } from '../utils/grid.ts';

/** Cluster edge length used to partition finite non-chunked maps for HPA* region graphs. */
export const HPA_FINITE_CLUSTER_SIZE = 16;

/** Maximum cells scanned during a single cluster connected-component flood fill. */
const MAX_CLUSTER_DIMENSION = 64;

/** Base abstract graph transition cost between connected cluster portal nodes. */
const REGION_INTER_PORTAL_COST = 1;

/** Baseline tile movement cost integer representing `1.0x` movement cost. */
const NORMAL_TILE_REGISTRY_COST = 100;

/** Portal node in the hierarchical region connectivity graph. */
export interface RegionPortalNode {
  readonly id: string;
  readonly regionKey: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly kind: 'boundary' | 'vertical';
}

/** Weighted undirected edge between two portal nodes in the region graph. */
export interface RegionGraphEdge {
  readonly toNodeId: string;
  readonly cost: number;
}

/** Cached connected-component plane for a single `(cx, cy, cz)` sector/chunk. */
export interface ClusterRegionData {
  readonly clusterKey: number;
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly size: number;
  readonly regionIds: Uint16Array;
  readonly regionCount: number;
}

/** Complete HPA* abstract region connectivity graph for an area map snapshot. */
export interface RegionGraph {
  readonly areaId: string;
  readonly clusterSize: number;
  readonly fingerprint: string;
  readonly nodes: ReadonlyMap<string, RegionPortalNode>;
  readonly edges: ReadonlyMap<string, ReadonlyArray<RegionGraphEdge>>;
  readonly regionToNodes: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly clusters: ReadonlyMap<number, ClusterRegionData>;
}

/** Optional configuration accepted by {@link buildOrUpdateRegionGraph}. */
export interface RegionGraphBuildOptions {
  /** Custom finite-map cluster dimension (clamped to `[2, 64]`; defaults to `HPA_FINITE_CLUSTER_SIZE = 16`). */
  readonly clusterSize?: number | undefined;
}

const REGION_NEIGHBOR_OFFSETS_8: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
  [1, -1],
  [1, 1],
  [-1, 1],
  [-1, -1]
];

function getCrossingAtCell(state: Readonly<GameState>, x: number, y: number, z: number): CrossingComponent | undefined {
  const ids = state.spatialIndex.get(toSpatialKey(x, y, z));
  if (!ids || ids.length === 0) return undefined;
  for (const id of ids) {
    const crossing = state.components.get(id)?.[ComponentType.Crossing] as CrossingComponent | undefined;
    if (crossing) return crossing;
  }
  return undefined;
}

function isClusterCellNavigable(state: Readonly<GameState>, x: number, y: number, z: number): boolean {
  if (!isInMapBounds(state.map, x, y, z)) return false;
  const def = getTileDefAt(state, x, y, z);
  if (!def || def.isSolidObstacle === true) return false;
  if (def.walkable === true || def.verticalLink !== undefined || def.isClimbable === true) {
    return true;
  }
  return getCrossingAtCell(state, x, y, z) !== undefined;
}

function getRegionCellTraversalCost(state: Readonly<GameState>, x: number, y: number, z: number): number {
  const def = getTileDefAt(state, x, y, z);
  if (!def) return REGION_INTER_PORTAL_COST;
  if (!def.walkable) {
    const crossing = getCrossingAtCell(state, x, y, z);
    if (crossing) {
      if (
        crossing.traversalCost !== undefined &&
        Number.isFinite(crossing.traversalCost) &&
        crossing.traversalCost > 0
      ) {
        return crossing.traversalCost > 10
          ? crossing.traversalCost / NORMAL_TILE_REGISTRY_COST
          : crossing.traversalCost;
      }
      return resolveCrossingBehaviorProfile(crossing.crossingKind).defaultTraversalCost;
    }
    return REGION_INTER_PORTAL_COST;
  }
  let cost =
    def.movementCost !== undefined && def.movementCost > NORMAL_TILE_REGISTRY_COST
      ? def.movementCost / NORMAL_TILE_REGISTRY_COST
      : 1;
  const tags = def.tags ?? [];
  if (
    def.hazardKind === 'shallow_water' ||
    def.hazardKind === 'bog' ||
    tags.includes('difficult') ||
    tags.includes('shallow_water') ||
    tags.includes('bog')
  ) {
    cost = Math.max(cost, 2);
  }
  return Math.max(0.5, cost);
}

function formatRegionKey(cx: number, cy: number, cz: number, regionId: number): string {
  return `${cx},${cy},${cz}:${regionId}`;
}

function formatNodeId(x: number, y: number, z: number, kind: 'boundary' | 'vertical'): string {
  return `${kind === 'vertical' ? 'V' : 'B'}:${x},${y},${z}`;
}

function buildSingleClusterRegions(
  state: Readonly<GameState>,
  cx: number,
  cy: number,
  cz: number,
  size: number
): ClusterRegionData {
  const safeSize = Math.max(1, Math.min(MAX_CLUSTER_DIMENSION, size));
  const regionIds = new Uint16Array(safeSize * safeSize);
  let nextRegionId = 0;

  for (let ly = 0; ly < safeSize; ly++) {
    for (let lx = 0; lx < safeSize; lx++) {
      const localIdx = ly * safeSize + lx;
      if (regionIds[localIdx] !== 0) continue;

      const wx = cx * safeSize + lx;
      const wy = cy * safeSize + ly;
      if (!isClusterCellNavigable(state, wx, wy, cz)) continue;

      nextRegionId += 1;
      regionIds[localIdx] = nextRegionId;
      const queue: number[] = [localIdx];
      let head = 0;

      while (head < queue.length) {
        const curIdx = queue[head++]!;
        const clx = curIdx % safeSize;
        const cly = Math.floor(curIdx / safeSize);

        for (const [dx, dy] of REGION_NEIGHBOR_OFFSETS_8) {
          const nlx = clx + dx;
          const nly = cly + dy;
          if (nlx < 0 || nlx >= safeSize || nly < 0 || nly >= safeSize) continue;
          const nIdx = nly * safeSize + nlx;
          if (regionIds[nIdx] !== 0) continue;
          const nwx = cx * safeSize + nlx;
          const nwy = cy * safeSize + nly;
          if (!isClusterCellNavigable(state, nwx, nwy, cz)) continue;
          regionIds[nIdx] = nextRegionId;
          queue.push(nIdx);
        }
      }
    }
  }

  return {
    clusterKey: packWorldCoord3D(cx, cy, cz),
    cx,
    cy,
    cz,
    size: safeSize,
    regionIds,
    regionCount: nextRegionId
  };
}

function addUndirectedEdge(edges: Map<string, RegionGraphEdge[]>, a: string, b: string, cost: number): void {
  if (a === b) return;
  const roundedCost = Math.round(Math.max(0.5, cost) * 100) / 100;
  let listA = edges.get(a);
  if (!listA) {
    listA = [];
    edges.set(a, listA);
  }
  const existingA = listA.findIndex((e) => e.toNodeId === b);
  if (existingA === -1) {
    listA.push({ toNodeId: b, cost: roundedCost });
  } else if (roundedCost < listA[existingA]!.cost) {
    listA[existingA] = { toNodeId: b, cost: roundedCost };
  }

  let listB = edges.get(b);
  if (!listB) {
    listB = [];
    edges.set(b, listB);
  }
  const existingB = listB.findIndex((e) => e.toNodeId === a);
  if (existingB === -1) {
    listB.push({ toNodeId: a, cost: roundedCost });
  } else if (roundedCost < listB[existingB]!.cost) {
    listB[existingB] = { toNodeId: a, cost: roundedCost };
  }
}

function computeIntraClusterPortalDistances(
  state: Readonly<GameState>,
  cluster: ClusterRegionData,
  regionId: number,
  sourceNode: RegionPortalNode,
  targetNodes: ReadonlyArray<RegionPortalNode>
): ReadonlyMap<string, number> {
  const { cx, cy, cz, size, regionIds } = cluster;
  const baseX = cx * size;
  const baseY = cy * size;
  const startLx = sourceNode.x - baseX;
  const startLy = sourceNode.y - baseY;
  const result = new Map<string, number>();
  if (startLx < 0 || startLx >= size || startLy < 0 || startLy >= size) {
    return result;
  }

  const targetByLocalIdx = new Map<number, string[]>();
  for (const t of targetNodes) {
    const tlx = t.x - baseX;
    const tly = t.y - baseY;
    if (tlx < 0 || tlx >= size || tly < 0 || tly >= size) continue;
    const idx = tly * size + tlx;
    const arr = targetByLocalIdx.get(idx);
    if (arr) {
      arr.push(t.id);
    } else {
      targetByLocalIdx.set(idx, [t.id]);
    }
  }
  if (targetByLocalIdx.size === 0) return result;

  const dist = new Float64Array(size * size);
  dist.fill(Infinity);
  const startIdx = startLy * size + startLx;
  dist[startIdx] = 0;

  const open: Array<{ readonly idx: number; readonly cost: number }> = [{ idx: startIdx, cost: 0 }];
  let remainingTargets = targetByLocalIdx.size;

  while (open.length > 0 && remainingTargets > 0) {
    let bestPos = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i]!.cost < open[bestPos]!.cost) bestPos = i;
    }
    const cur = open[bestPos]!;
    open[bestPos] = open[open.length - 1]!;
    open.pop();

    if (cur.cost > dist[cur.idx]!) continue;

    const matchedIds = targetByLocalIdx.get(cur.idx);
    if (matchedIds) {
      for (const id of matchedIds) {
        result.set(id, cur.cost);
      }
      targetByLocalIdx.delete(cur.idx);
      remainingTargets -= 1;
      if (remainingTargets === 0) break;
    }

    const clx = cur.idx % size;
    const cly = Math.floor(cur.idx / size);
    for (const [dx, dy] of REGION_NEIGHBOR_OFFSETS_8) {
      const nlx = clx + dx;
      const nly = cly + dy;
      if (nlx < 0 || nlx >= size || nly < 0 || nly >= size) continue;
      const nIdx = nly * size + nlx;
      if (regionIds[nIdx] !== regionId) continue;
      const stepBase = dx !== 0 && dy !== 0 ? 1.4 : 1;
      const tileMult = getRegionCellTraversalCost(state, baseX + nlx, baseY + nly, cz);
      const nextCost = cur.cost + stepBase * tileMult;
      if (nextCost < dist[nIdx]!) {
        dist[nIdx] = nextCost;
        open.push({ idx: nIdx, cost: nextCost });
      }
    }
  }

  return result;
}

interface CachedRegionGraphEntry {
  readonly graph: RegionGraph;
  readonly mapRef: GameState['map'];
  readonly fingerprint: string;
  readonly chunkRefs?: ReadonlyMap<number, WorldChunk> | undefined;
}

const regionGraphCache = new Map<string, CachedRegionGraphEntry>();

registerMapInvalidationListener((event) => {
  regionGraphCache.delete(event.areaId);
});

/**
 * Computes a deterministic content fingerprint for an area's navigable map geometry,
 * incorporating `areaId`, `mapMutationEpoch`, cluster dimension, active chunk count/dirty masks,
 * and live `CrossingComponent` entities so out-of-band tile or bridge changes invalidate cached graphs.
 */
export function computeRegionGraphFingerprint(state: Readonly<GameState>, clusterSize?: number): string {
  const grid = state.map.chunkGrid;
  const resolvedSize = grid
    ? grid.chunkSize
    : Math.max(2, Math.min(MAX_CLUSTER_DIMENSION, Math.trunc(clusterSize ?? HPA_FINITE_CLUSTER_SIZE)));
  const mapEpoch = state.map.mapMutationEpoch ?? 0;
  let crossingSig = '';
  for (const eid of state.entities) {
    const comps = state.components.get(eid);
    const crossing = comps?.[ComponentType.Crossing] as CrossingComponent | undefined;
    if (!crossing) continue;
    const pos = comps?.[ComponentType.Position] as PositionComponent | undefined;
    if (pos) {
      crossingSig += `${eid}@${pos.x},${pos.y},${pos.z ?? 0}:${crossing.crossingKind}:${crossing.traversalCost ?? ''};`;
    }
  }
  const chunkSig = grid
    ? `c${grid.chunks.size}:d${grid.dirtyChunkKeys.size}`
    : `f${state.map.width}x${state.map.height}`;
  return `${state.currentAreaId}|s${resolvedSize}|e${mapEpoch}|${chunkSig}|x:${crossingSig}`;
}

/**
 * Resolves a tile coordinate `(x, y, z)` to its local connected-component `regionKey` within `graph`.
 * Returns `undefined` when the tile is solid/unloaded.
 */
export function getRegionKeyAt(graph: RegionGraph, x: number, y: number, z = 0): string | undefined {
  const cx = Math.floor(x / graph.clusterSize);
  const cy = Math.floor(y / graph.clusterSize);
  const cluster = graph.clusters.get(packWorldCoord3D(cx, cy, z));
  if (!cluster) return undefined;
  const lx = x - cx * cluster.size;
  const ly = y - cy * cluster.size;
  if (lx < 0 || lx >= cluster.size || ly < 0 || ly >= cluster.size) return undefined;
  const rid = cluster.regionIds[ly * cluster.size + lx] ?? 0;
  if (rid === 0) return undefined;
  return formatRegionKey(cx, cy, z, rid);
}

/**
 * Returns true if the cached `RegionGraph` for `state.currentAreaId` is absent or stale
 * relative to `state.map`, its content fingerprint, or any copy-on-write replaced `WorldChunk` reference.
 */
export function isRegionGraphDirty(state: Readonly<GameState>, options?: RegionGraphBuildOptions): boolean {
  const cached = regionGraphCache.get(state.currentAreaId);
  if (!cached || cached.mapRef !== state.map) return true;
  const expectedFingerprint = computeRegionGraphFingerprint(state, options?.clusterSize);
  if (cached.fingerprint !== expectedFingerprint) return true;
  const grid = state.map.chunkGrid;
  if (grid) {
    if (!cached.chunkRefs || cached.chunkRefs.size !== grid.chunks.size) return true;
    for (const [packed, chunk] of grid.chunks.entries()) {
      if (cached.chunkRefs.get(packed) !== chunk) return true;
    }
  }
  return false;
}

/**
 * Clears cached hierarchical region graphs (used in tests or full world reset).
 */
export function clearRegionGraphCache(): void {
  regionGraphCache.clear();
}

/**
 * Builds or incrementally updates the hierarchical HPA* `RegionGraph` for the active map
 * without mutating `Readonly<GameState>` or chunk buffers in place.
 * Partitioned by `WorldChunk` slabs on streaming maps or configurable clusters on finite multi-Z/2D maps,
 * linking terrain-cost-weighted horizontal boundary entrances, intra-cluster portal routes, and
 * directional Z-axis vertical portals (`stairs`, `ladder`, `ramp`).
 */
export function buildOrUpdateRegionGraph(state: Readonly<GameState>, options?: RegionGraphBuildOptions): RegionGraph {
  const fingerprint = computeRegionGraphFingerprint(state, options?.clusterSize);
  const cached = regionGraphCache.get(state.currentAreaId);
  if (
    cached &&
    cached.mapRef === state.map &&
    cached.fingerprint === fingerprint &&
    !isRegionGraphDirty(state, options)
  ) {
    return cached.graph;
  }

  const grid = state.map.chunkGrid;
  const clusterSize = grid
    ? grid.chunkSize
    : Math.max(2, Math.min(MAX_CLUSTER_DIMENSION, Math.trunc(options?.clusterSize ?? HPA_FINITE_CLUSTER_SIZE)));
  const clusters = new Map<number, ClusterRegionData>();
  const chunkRefs = grid ? new Map<number, WorldChunk>() : undefined;
  const sameCrossings =
    cached !== undefined &&
    cached.fingerprint.split('|x:')[1] === fingerprint.split('|x:')[1] &&
    cached.graph.clusterSize === clusterSize;

  if (grid) {
    for (const chunk of grid.chunks.values()) {
      const cKey = packWorldCoord3D(chunk.cx, chunk.cy, chunk.cz);
      chunkRefs!.set(cKey, chunk);
      const prevCluster = cached?.graph.clusters.get(cKey);
      const chunkUnchanged =
        sameCrossings &&
        cached?.graph.areaId === state.currentAreaId &&
        cached?.chunkRefs?.get(cKey) === chunk &&
        prevCluster !== undefined;
      if (chunkUnchanged) {
        clusters.set(cKey, prevCluster);
      } else {
        const built = buildSingleClusterRegions(state, chunk.cx, chunk.cy, chunk.cz, clusterSize);
        clusters.set(cKey, built);
      }
    }
  } else {
    const { minZ, maxZ } = getMapZBounds(state.map);
    const maxCx = Math.max(0, Math.ceil(state.map.width / clusterSize) - 1);
    const maxCy = Math.max(0, Math.ceil(state.map.height / clusterSize) - 1);
    for (let z = minZ; z <= maxZ; z++) {
      for (let cy = 0; cy <= maxCy; cy++) {
        for (let cx = 0; cx <= maxCx; cx++) {
          const built = buildSingleClusterRegions(state, cx, cy, z, clusterSize);
          clusters.set(built.clusterKey, built);
        }
      }
    }
  }

  const nodes = new Map<string, RegionPortalNode>();
  const edges = new Map<string, RegionGraphEdge[]>();
  const regionToNodes = new Map<string, string[]>();

  const registerNode = (node: RegionPortalNode): void => {
    if (!nodes.has(node.id)) {
      nodes.set(node.id, node);
      let list = regionToNodes.get(node.regionKey);
      if (!list) {
        list = [];
        regionToNodes.set(node.regionKey, list);
      }
      if (!list.includes(node.id)) {
        list.push(node.id);
      }
    }
  };

  const multiZ = isMultiZMap(state.map);

  for (const cluster of clusters.values()) {
    const { cx, cy, cz, size, regionIds } = cluster;
    const baseX = cx * size;
    const baseY = cy * size;

    // Scan cluster boundaries (east & south edges link adjacent clusters without duplicating)
    const eastCluster = clusters.get(packWorldCoord3D(cx + 1, cy, cz));
    if (eastCluster) {
      let runStart = -1;
      for (let ly = 0; ly <= size; ly++) {
        const ridA = ly < size ? (regionIds[ly * size + (size - 1)] ?? 0) : 0;
        const ridB = ly < size ? (eastCluster.regionIds[ly * size] ?? 0) : 0;
        const connected = ridA > 0 && ridB > 0;
        if (connected && runStart === -1) {
          runStart = ly;
        } else if (!connected && runStart !== -1) {
          const midLy = Math.floor((runStart + ly - 1) / 2);
          const midRidA = regionIds[midLy * size + (size - 1)]!;
          const midRidB = eastCluster.regionIds[midLy * size]!;
          const ax = baseX + size - 1;
          const bx = baseX + size;
          const py = baseY + midLy;
          const nodeA: RegionPortalNode = {
            id: formatNodeId(ax, py, cz, 'boundary'),
            regionKey: formatRegionKey(cx, cy, cz, midRidA),
            x: ax,
            y: py,
            z: cz,
            kind: 'boundary'
          };
          const nodeB: RegionPortalNode = {
            id: formatNodeId(bx, py, cz, 'boundary'),
            regionKey: formatRegionKey(cx + 1, cy, cz, midRidB),
            x: bx,
            y: py,
            z: cz,
            kind: 'boundary'
          };
          registerNode(nodeA);
          registerNode(nodeB);
          const borderCost =
            (getRegionCellTraversalCost(state, ax, py, cz) + getRegionCellTraversalCost(state, bx, py, cz)) / 2;
          addUndirectedEdge(edges, nodeA.id, nodeB.id, borderCost);
          runStart = -1;
        }
      }
    }

    const southCluster = clusters.get(packWorldCoord3D(cx, cy + 1, cz));
    if (southCluster) {
      let runStart = -1;
      for (let lx = 0; lx <= size; lx++) {
        const ridA = lx < size ? (regionIds[(size - 1) * size + lx] ?? 0) : 0;
        const ridB = lx < size ? (southCluster.regionIds[lx] ?? 0) : 0;
        const connected = ridA > 0 && ridB > 0;
        if (connected && runStart === -1) {
          runStart = lx;
        } else if (!connected && runStart !== -1) {
          const midLx = Math.floor((runStart + lx - 1) / 2);
          const midRidA = regionIds[(size - 1) * size + midLx]!;
          const midRidB = southCluster.regionIds[midLx]!;
          const px = baseX + midLx;
          const ay = baseY + size - 1;
          const by = baseY + size;
          const nodeA: RegionPortalNode = {
            id: formatNodeId(px, ay, cz, 'boundary'),
            regionKey: formatRegionKey(cx, cy, cz, midRidA),
            x: px,
            y: ay,
            z: cz,
            kind: 'boundary'
          };
          const nodeB: RegionPortalNode = {
            id: formatNodeId(px, by, cz, 'boundary'),
            regionKey: formatRegionKey(cx, cy + 1, cz, midRidB),
            x: px,
            y: by,
            z: cz,
            kind: 'boundary'
          };
          registerNode(nodeA);
          registerNode(nodeB);
          const borderCost =
            (getRegionCellTraversalCost(state, px, ay, cz) + getRegionCellTraversalCost(state, px, by, cz)) / 2;
          addUndirectedEdge(edges, nodeA.id, nodeB.id, borderCost);
          runStart = -1;
        }
      }
    }

    // Vertical portal detection linking Z and Z+1 along stairs/ladders/ramps
    if (multiZ) {
      const upperCluster = clusters.get(packWorldCoord3D(cx, cy, cz + 1));
      if (upperCluster) {
        for (let ly = 0; ly < size; ly++) {
          for (let lx = 0; lx < size; lx++) {
            const ridLower = regionIds[ly * size + lx] ?? 0;
            if (ridLower === 0) continue;
            const wx = baseX + lx;
            const wy = baseY + ly;
            const def = getTileDefAt(state, wx, wy, cz);
            if (!def?.verticalLink) continue;

            if (def.verticalLink === 'ramp') {
              for (const [dx, dy] of REGION_NEIGHBOR_OFFSETS_8) {
                const ux = wx + dx;
                const uy = wy + dy;
                if (!isClusterCellNavigable(state, ux, uy, cz + 1)) continue;
                const upperKey = getRegionKeyFromClusterMap(clusters, clusterSize, ux, uy, cz + 1);
                if (!upperKey) continue;
                const lowNode: RegionPortalNode = {
                  id: formatNodeId(wx, wy, cz, 'vertical'),
                  regionKey: formatRegionKey(cx, cy, cz, ridLower),
                  x: wx,
                  y: wy,
                  z: cz,
                  kind: 'vertical'
                };
                const upNode: RegionPortalNode = {
                  id: formatNodeId(ux, uy, cz + 1, 'vertical'),
                  regionKey: upperKey,
                  x: ux,
                  y: uy,
                  z: cz + 1,
                  kind: 'vertical'
                };
                registerNode(lowNode);
                registerNode(upNode);
                const rampCost =
                  (getRegionCellTraversalCost(state, wx, wy, cz) + getRegionCellTraversalCost(state, ux, uy, cz + 1)) /
                  2;
                addUndirectedEdge(edges, lowNode.id, upNode.id, Math.max(REGION_INTER_PORTAL_COST, rampCost * 1.4));
              }
            } else {
              const ridUpper = upperCluster.regionIds[ly * size + lx] ?? 0;
              if (ridUpper === 0) continue;
              const upperDef = getTileDefAt(state, wx, wy, cz + 1);
              if (!canTraverseVerticalTiles(def, upperDef, 1) && !canTraverseVerticalTiles(upperDef, def, -1)) {
                continue;
              }
              const lowNode: RegionPortalNode = {
                id: formatNodeId(wx, wy, cz, 'vertical'),
                regionKey: formatRegionKey(cx, cy, cz, ridLower),
                x: wx,
                y: wy,
                z: cz,
                kind: 'vertical'
              };
              const upNode: RegionPortalNode = {
                id: formatNodeId(wx, wy, cz + 1, 'vertical'),
                regionKey: formatRegionKey(cx, cy, cz + 1, ridUpper),
                x: wx,
                y: wy,
                z: cz + 1,
                kind: 'vertical'
              };
              registerNode(lowNode);
              registerNode(upNode);
              const vertCost =
                (getRegionCellTraversalCost(state, wx, wy, cz) + getRegionCellTraversalCost(state, wx, wy, cz + 1)) / 2;
              addUndirectedEdge(edges, lowNode.id, upNode.id, Math.max(REGION_INTER_PORTAL_COST, vertCost));
            }
          }
        }
      }
    }
  }

  // Connect all portal nodes sharing the same connected regionKey using terrain-cost-weighted intra-cluster Dijkstra
  for (const [regionKey, nodeIds] of regionToNodes.entries()) {
    if (nodeIds.length < 2) continue;
    const colonIdx = regionKey.indexOf(':');
    const coordsPart = regionKey.slice(0, colonIdx);
    const regionId = Number(regionKey.slice(colonIdx + 1));
    const [cxStr, cyStr, czStr] = coordsPart.split(',');
    const cluster = clusters.get(packWorldCoord3D(Number(cxStr), Number(cyStr), Number(czStr)));

    for (let i = 0; i < nodeIds.length; i++) {
      const a = nodes.get(nodeIds[i]!)!;
      const peers: RegionPortalNode[] = [];
      for (let j = i + 1; j < nodeIds.length; j++) {
        peers.push(nodes.get(nodeIds[j]!)!);
      }
      if (cluster && Number.isFinite(regionId)) {
        const distances = computeIntraClusterPortalDistances(state, cluster, regionId, a, peers);
        for (const b of peers) {
          const weighted = distances.get(b.id);
          const fallbackCost = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y, (a.z - b.z) * 2));
          addUndirectedEdge(
            edges,
            a.id,
            b.id,
            weighted !== undefined && Number.isFinite(weighted) ? weighted : fallbackCost
          );
        }
      } else {
        for (const b of peers) {
          const cost = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y, (a.z - b.z) * 2));
          addUndirectedEdge(edges, a.id, b.id, cost);
        }
      }
    }
  }

  const graph: RegionGraph = {
    areaId: state.currentAreaId,
    clusterSize,
    fingerprint,
    nodes,
    edges,
    regionToNodes,
    clusters
  };
  regionGraphCache.set(state.currentAreaId, {
    graph,
    mapRef: state.map,
    fingerprint,
    ...(chunkRefs !== undefined ? { chunkRefs } : {})
  });
  return graph;
}

function getRegionKeyFromClusterMap(
  clusters: ReadonlyMap<number, ClusterRegionData>,
  clusterSize: number,
  x: number,
  y: number,
  z: number
): string | undefined {
  const cx = Math.floor(x / clusterSize);
  const cy = Math.floor(y / clusterSize);
  const cluster = clusters.get(packWorldCoord3D(cx, cy, z));
  if (!cluster) return undefined;
  const lx = x - cx * cluster.size;
  const ly = y - cy * cluster.size;
  if (lx < 0 || lx >= cluster.size || ly < 0 || ly >= cluster.size) return undefined;
  const rid = cluster.regionIds[ly * cluster.size + lx] ?? 0;
  return rid > 0 ? formatRegionKey(cx, cy, z, rid) : undefined;
}
