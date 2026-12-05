/** Node input descriptor for deterministic auto-layout SVG topology maps. */
export interface TopologyNodeInput {
  readonly id: string;
  readonly label: string;
  readonly subtitle?: string | undefined;
  readonly tone?: 'start' | 'default' | 'accent' | 'warn' | 'muted' | undefined;
  readonly targetPath?: string | undefined;
}

/** Directed edge descriptor connecting two topology nodes. */
export interface TopologyEdgeInput {
  readonly from: string;
  readonly to: string;
  readonly label?: string | undefined;
  readonly dashed?: boolean | undefined;
}

/** Positioned node output ready for SVG rendering. */
export interface PositionedTopologyNode extends TopologyNodeInput {
  readonly layer: number;
  readonly orderInLayer: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly reachable: boolean;
}

/** Positioned edge output with precomputed SVG cubic curve path and midpoint label coordinates. */
export interface PositionedTopologyEdge extends TopologyEdgeInput {
  readonly id: string;
  readonly pathD: string;
  readonly labelX: number;
  readonly labelY: number;
  readonly isBackEdge: boolean;
}

/** Output of deterministic layered topology layout. */
export interface LayeredTopologyResult {
  readonly width: number;
  readonly height: number;
  readonly nodes: ReadonlyArray<PositionedTopologyNode>;
  readonly edges: ReadonlyArray<PositionedTopologyEdge>;
  readonly unreachableNodeIds: ReadonlyArray<string>;
  readonly hasCycle: boolean;
}

const NODE_WIDTH_PX = 164;
const NODE_HEIGHT_PX = 52;
const LAYER_GAP_X_PX = 64;
const ROW_GAP_Y_PX = 28;
const CANVAS_PAD_X_PX = 24;
const CANVAS_PAD_Y_PX = 24;
const BACK_EDGE_ARC_Y_PX = 42;

function detectDirectedCycle(
  nodeIds: ReadonlyArray<string>,
  adjacency: ReadonlyMap<string, ReadonlyArray<string>>
): boolean {
  const state = new Map<string, 0 | 1 | 2>();
  const dfs = (id: string): boolean => {
    state.set(id, 1);
    for (const next of adjacency.get(id) ?? []) {
      const nextState = state.get(next) ?? 0;
      if (nextState === 1) return true;
      if (nextState === 0 && dfs(next)) return true;
    }
    state.set(id, 2);
    return false;
  };
  for (const id of nodeIds) {
    if ((state.get(id) ?? 0) === 0 && dfs(id)) return true;
  }
  return false;
}

/**
 * Computes a deterministic left-to-right BFS-layered topology layout for Dialogue trees,
 * Quest objective/reward/follow-up chains, and Villain Scheme phase blueprints.
 * Zero random numbers and zero persisted coordinates.
 *
 * @param input Nodes, directed edges, and optional root `startNodeId`.
 * @returns Positioned nodes, SVG edge paths, unreachable node IDs, and cycle indicator.
 */
export function computeLayeredTopologyLayout(input: {
  readonly nodes: ReadonlyArray<TopologyNodeInput>;
  readonly edges: ReadonlyArray<TopologyEdgeInput>;
  readonly startNodeId?: string | undefined;
}): LayeredTopologyResult {
  if (input.nodes.length === 0) {
    return { width: 320, height: 120, nodes: [], edges: [], unreachableNodeIds: [], hasCycle: false };
  }

  const nodeMap = new Map<string, TopologyNodeInput>();
  const adjacency = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const node of input.nodes) {
    nodeMap.set(node.id, node);
    adjacency.set(node.id, []);
    inDegree.set(node.id, 0);
  }

  const validEdges: TopologyEdgeInput[] = [];
  for (const edge of input.edges) {
    if (!nodeMap.has(edge.from) || !nodeMap.has(edge.to)) continue;
    validEdges.push(edge);
    adjacency.get(edge.from)!.push(edge.to);
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
  }

  const roots: string[] = [];
  if (input.startNodeId && nodeMap.has(input.startNodeId)) {
    roots.push(input.startNodeId);
  } else {
    for (const node of input.nodes) {
      if ((inDegree.get(node.id) ?? 0) === 0) {
        roots.push(node.id);
      }
    }
    if (roots.length === 0 && input.nodes[0]) {
      roots.push(input.nodes[0].id);
    }
  }

  const layerById = new Map<string, number>();
  const reachableSet = new Set<string>();
  const queue: string[] = [];

  for (const rootId of roots) {
    if (!layerById.has(rootId)) {
      layerById.set(rootId, 0);
      reachableSet.add(rootId);
      queue.push(rootId);
    }
  }

  while (queue.length > 0) {
    const curr = queue.shift()!;
    const currLayer = layerById.get(curr) ?? 0;
    for (const next of adjacency.get(curr) ?? []) {
      if (!layerById.has(next)) {
        layerById.set(next, currLayer + 1);
        reachableSet.add(next);
        queue.push(next);
      }
    }
  }

  const unreachableNodeIds: string[] = [];
  let maxReachableLayer = 0;
  for (const layer of layerById.values()) {
    if (layer > maxReachableLayer) maxReachableLayer = layer;
  }

  for (const node of input.nodes) {
    if (!layerById.has(node.id)) {
      unreachableNodeIds.push(node.id);
      layerById.set(node.id, maxReachableLayer + 1);
    }
  }

  const layerBuckets = new Map<number, TopologyNodeInput[]>();
  for (const node of input.nodes) {
    const layer = layerById.get(node.id) ?? 0;
    const bucket = layerBuckets.get(layer) ?? [];
    bucket.push(node);
    layerBuckets.set(layer, bucket);
  }

  const sortedLayerNums = Array.from(layerBuckets.keys()).sort((a, b) => a - b);
  let maxRows = 1;
  for (const layerNum of sortedLayerNums) {
    const bucket = layerBuckets.get(layerNum)!;
    if (bucket.length > maxRows) maxRows = bucket.length;
  }

  const totalContentHeight = maxRows * NODE_HEIGHT_PX + Math.max(0, maxRows - 1) * ROW_GAP_Y_PX;
  const positionedNodes: PositionedTopologyNode[] = [];
  const positionedById = new Map<string, PositionedTopologyNode>();

  for (const layerNum of sortedLayerNums) {
    const bucket = layerBuckets.get(layerNum)!;
    const bucketHeight = bucket.length * NODE_HEIGHT_PX + Math.max(0, bucket.length - 1) * ROW_GAP_Y_PX;
    const startY = CANVAS_PAD_Y_PX + Math.round((totalContentHeight - bucketHeight) / 2);
    const x = CANVAS_PAD_X_PX + layerNum * (NODE_WIDTH_PX + LAYER_GAP_X_PX);

    bucket.forEach((node, idx) => {
      const y = startY + idx * (NODE_HEIGHT_PX + ROW_GAP_Y_PX);
      const positioned: PositionedTopologyNode = {
        ...node,
        layer: layerNum,
        orderInLayer: idx,
        x,
        y,
        width: NODE_WIDTH_PX,
        height: NODE_HEIGHT_PX,
        reachable: reachableSet.has(node.id)
      };
      positionedNodes.push(positioned);
      positionedById.set(node.id, positioned);
    });
  }

  const positionedEdges: PositionedTopologyEdge[] = validEdges.map((edge, idx) => {
    const src = positionedById.get(edge.from)!;
    const dst = positionedById.get(edge.to)!;
    const isBackEdge = dst.layer <= src.layer;

    if (isBackEdge) {
      const x1 = src.x + src.width / 2;
      const y1 = src.y;
      const x2 = dst.x + dst.width / 2;
      const y2 = dst.y;
      const arcY = Math.max(8, Math.min(y1, y2) - BACK_EDGE_ARC_Y_PX);
      return {
        ...edge,
        id: `edge_${idx}_${edge.from}_${edge.to}`,
        pathD: `M ${x1} ${y1} C ${x1} ${arcY}, ${x2} ${arcY}, ${x2} ${y2}`,
        labelX: Math.round((x1 + x2) / 2),
        labelY: Math.round(arcY + 4),
        isBackEdge: true
      };
    }

    const x1 = src.x + src.width;
    const y1 = src.y + src.height / 2;
    const x2 = dst.x;
    const y2 = dst.y + dst.height / 2;
    const ctrlOffset = Math.max(24, Math.round((x2 - x1) * 0.45));

    return {
      ...edge,
      id: `edge_${idx}_${edge.from}_${edge.to}`,
      pathD: `M ${x1} ${y1} C ${x1 + ctrlOffset} ${y1}, ${x2 - ctrlOffset} ${y2}, ${x2} ${y2}`,
      labelX: Math.round((x1 + x2) / 2),
      labelY: Math.round((y1 + y2) / 2) - 6,
      isBackEdge: false
    };
  });

  const maxLayer = sortedLayerNums[sortedLayerNums.length - 1] ?? 0;
  const width = Math.max(360, CANVAS_PAD_X_PX * 2 + (maxLayer + 1) * NODE_WIDTH_PX + maxLayer * LAYER_GAP_X_PX);
  const height = Math.max(140, CANVAS_PAD_Y_PX * 2 + totalContentHeight);
  const hasCycle = detectDirectedCycle(
    input.nodes.map((n) => n.id),
    adjacency
  );

  return {
    width,
    height,
    nodes: positionedNodes,
    edges: positionedEdges,
    unreachableNodeIds,
    hasCycle
  };
}
