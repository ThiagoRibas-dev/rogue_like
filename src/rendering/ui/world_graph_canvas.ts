import type { CampaignData } from '../../types/campaign.types.ts';

/** Node in the Overworld Topology force-directed graph. */
export interface GraphNode {
  id: string;
  name: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  isStart: boolean;
  isReachable: boolean;
  radius: number;
}

/** Directed edge between two Overworld Topology nodes. */
export interface GraphEdge {
  source: GraphNode;
  target: GraphNode;
}

/** Camera pan/zoom transform applied to the World Graph canvas. */
export interface WorldGraphCamera {
  panX: number;
  panY: number;
  zoom: number;
}

/** Minimum allowed World Graph zoom factor. */
export const WORLD_GRAPH_MIN_ZOOM = 0.25;
/** Maximum allowed World Graph zoom factor. */
export const WORLD_GRAPH_MAX_ZOOM = 2.5;
/** Minimum zoom level at which unselected background node labels remain visible. */
export const WORLD_GRAPH_LABEL_LOD_ZOOM = 0.55;

const SPRING_CONSTANT = 0.08;
const IDEAL_EDGE_LENGTH = 150;
const REPULSION_STRENGTH = 5000;
const VELOCITY_DAMPING = 0.78;
const MAX_NODE_SPEED = 24;

/**
 * Clamps a zoom factor within `[WORLD_GRAPH_MIN_ZOOM, WORLD_GRAPH_MAX_ZOOM]`.
 */
export function clampWorldGraphZoom(zoom: number): number {
  return Math.max(WORLD_GRAPH_MIN_ZOOM, Math.min(WORLD_GRAPH_MAX_ZOOM, zoom));
}

/**
 * Converts a canvas CSS screen coordinate into World Graph simulation space.
 */
export function screenToWorld(sx: number, sy: number, camera: WorldGraphCamera): { x: number; y: number } {
  return {
    x: (sx - camera.panX) / camera.zoom,
    y: (sy - camera.panY) / camera.zoom
  };
}

/**
 * Converts a World Graph simulation coordinate into canvas CSS screen space.
 */
export function worldToScreen(wx: number, wy: number, camera: WorldGraphCamera): { x: number; y: number } {
  return {
    x: wx * camera.zoom + camera.panX,
    y: wy * camera.zoom + camera.panY
  };
}

/**
 * Computes a camera pan/zoom that frames all graph nodes cleanly inside the viewport.
 */
export function computeFitCamera(
  nodes: ReadonlyArray<Pick<GraphNode, 'x' | 'y' | 'radius'>>,
  viewportWidth: number,
  viewportHeight: number,
  padding = 60
): WorldGraphCamera {
  if (nodes.length === 0) {
    return { panX: 0, panY: 0, zoom: 1 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x - n.radius);
    minY = Math.min(minY, n.y - n.radius);
    maxX = Math.max(maxX, n.x + n.radius);
    maxY = Math.max(maxY, n.y + n.radius);
  }
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const availW = Math.max(100, viewportWidth - padding * 2);
  const availH = Math.max(100, viewportHeight - padding * 2);
  const zoom = clampWorldGraphZoom(Math.min(availW / spanX, availH / spanY));
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  return {
    zoom,
    panX: viewportWidth / 2 - centerX * zoom,
    panY: viewportHeight / 2 - centerY * zoom
  };
}

/**
 * Advances one tick of the force-directed layout simulation and returns total kinetic energy
 * so callers can sleep physics once the graph settles.
 */
export function stepWorldGraphSimulation(
  nodes: Record<string, GraphNode>,
  edges: ReadonlyArray<GraphEdge>,
  canvasWidth: number,
  canvasHeight: number
): number {
  const nodeArray = Object.values(nodes);
  for (let i = 0; i < nodeArray.length; i++) {
    for (let j = i + 1; j < nodeArray.length; j++) {
      const n1 = nodeArray[i];
      const n2 = nodeArray[j];
      if (!n1 || !n2) continue;
      const dx = n1.x - n2.x;
      const dy = n1.y - n2.y;
      const distSq = dx * dx + dy * dy || 1;
      const dist = Math.sqrt(distSq);
      const force = REPULSION_STRENGTH / distSq;

      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;

      n1.vx += fx;
      n1.vy += fy;
      n2.vx -= fx;
      n2.vy -= fy;
    }
  }

  for (const edge of edges) {
    const dx = edge.target.x - edge.source.x;
    const dy = edge.target.y - edge.source.y;
    const dist = Math.sqrt(dx * dx + dy * dy || 1);

    const displacement = dist - IDEAL_EDGE_LENGTH;
    const force = SPRING_CONSTANT * displacement;

    const fx = (dx / dist) * force;
    const fy = (dy / dist) * force;

    edge.source.vx += fx;
    edge.source.vy += fy;
    edge.target.vx -= fx;
    edge.target.vy -= fy;
  }

  const centerX = canvasWidth / 2;
  const centerY = canvasHeight / 2;
  let totalEnergy = 0;
  for (const n of nodeArray) {
    n.vx += (centerX - n.x) * 0.008;
    n.vy += (centerY - n.y) * 0.008;

    n.vx *= VELOCITY_DAMPING;
    n.vy *= VELOCITY_DAMPING;

    const speed = Math.hypot(n.vx, n.vy);
    if (speed > MAX_NODE_SPEED) {
      const scale = MAX_NODE_SPEED / speed;
      n.vx *= scale;
      n.vy *= scale;
    }

    n.x += n.vx;
    n.y += n.vy;
    totalEnergy += Math.abs(n.vx) + Math.abs(n.vy);
  }
  return totalEnergy;
}

/** Optional rendering state for zoom/pan camera and search highlighting. */
export interface WorldGraphRenderOptions {
  readonly camera: WorldGraphCamera;
  readonly matchedNodeIds?: ReadonlySet<string> | undefined;
  readonly focusedNodeId?: string | null | undefined;
  readonly hasActiveSearch?: boolean | undefined;
}

/**
 * Renders the Overworld Topology edges, directional arrows, optional social overlay,
 * pill-backed legible node labels, and search highlights onto the canvas.
 */
export function drawWorldGraph(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  doc: CampaignData,
  nodes: Record<string, GraphNode>,
  edges: ReadonlyArray<GraphEdge>,
  showSocialGraph: boolean,
  hoveredNode: GraphNode | null,
  draggedNode: GraphNode | null,
  options?: WorldGraphRenderOptions
): void {
  const camera: WorldGraphCamera = options?.camera ?? { panX: 0, panY: 0, zoom: 1 };
  const matchedIds = options?.matchedNodeIds;
  const focusedNodeId = options?.focusedNodeId ?? null;
  const hasSearch = Boolean(options?.hasActiveSearch);

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(camera.panX, camera.panY);
  ctx.scale(camera.zoom, camera.zoom);

  const edgeKeySet = new Set<string>();
  for (const edge of edges) {
    edgeKeySet.add(`${edge.source.id}->${edge.target.id}`);
  }

  ctx.lineWidth = Math.max(1.2, 2 / Math.max(0.6, camera.zoom));
  for (const edge of edges) {
    const isBidirectional = edgeKeySet.has(`${edge.target.id}->${edge.source.id}`);
    const dx = edge.target.x - edge.source.x;
    const dy = edge.target.y - edge.source.y;
    const dist = Math.hypot(dx, dy) || 1;
    const angle = Math.atan2(dy, dx);
    const nx = -dy / dist;
    const ny = dx / dist;
    const curveOffset = isBidirectional ? 18 : 0;

    const targetX = edge.target.x - Math.cos(angle) * edge.target.radius;
    const targetY = edge.target.y - Math.sin(angle) * edge.target.radius;
    const ctrlX = (edge.source.x + edge.target.x) / 2 + nx * curveOffset;
    const ctrlY = (edge.source.y + edge.target.y) / 2 + ny * curveOffset;

    const isHighlightedEdge = hoveredNode !== null && (edge.source === hoveredNode || edge.target === hoveredNode);

    ctx.beginPath();
    ctx.moveTo(edge.source.x, edge.source.y);
    if (isBidirectional) {
      ctx.quadraticCurveTo(ctrlX, ctrlY, targetX, targetY);
    } else {
      ctx.lineTo(targetX, targetY);
    }

    ctx.strokeStyle = isHighlightedEdge ? 'rgba(250, 204, 21, 0.9)' : 'rgba(180, 190, 210, 0.55)';
    ctx.stroke();

    const arrowAngle = isBidirectional ? Math.atan2(targetY - ctrlY, targetX - ctrlX) : angle;
    const arrowLen = Math.max(6, Math.min(10, 8 / Math.sqrt(Math.max(0.4, camera.zoom))));
    ctx.beginPath();
    ctx.moveTo(targetX, targetY);
    ctx.lineTo(
      targetX - arrowLen * Math.cos(arrowAngle - Math.PI / 6),
      targetY - arrowLen * Math.sin(arrowAngle - Math.PI / 6)
    );
    ctx.lineTo(
      targetX - arrowLen * Math.cos(arrowAngle + Math.PI / 6),
      targetY - arrowLen * Math.sin(arrowAngle + Math.PI / 6)
    );
    ctx.closePath();
    ctx.fillStyle = isHighlightedEdge ? 'rgba(250, 204, 21, 0.95)' : 'rgba(210, 220, 235, 0.85)';
    ctx.fill();
  }

  if (showSocialGraph) {
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = 'rgba(155, 89, 182, 0.75)';
    ctx.lineWidth = 2;

    const nodeArray = Object.values(nodes);
    for (let i = 0; i < nodeArray.length; i++) {
      for (let j = i + 1; j < nodeArray.length; j++) {
        const n1 = nodeArray[i]!;
        const n2 = nodeArray[j]!;
        const area1 = doc.areas[n1.id];
        const area2 = doc.areas[n2.id];
        if (!area1 || !area2) continue;

        const hasMerchant1 = area1.placedEntities?.some((pe) => doc.entities[pe.templateId]?.shop) ?? false;
        const hasMerchant2 = area2.placedEntities?.some((pe) => doc.entities[pe.templateId]?.shop) ?? false;
        const hasNpc1 = area1.placedEntities?.some((pe) => doc.entities[pe.templateId]?.memory) ?? false;
        const hasNpc2 = area2.placedEntities?.some((pe) => doc.entities[pe.templateId]?.memory) ?? false;

        let shouldDraw = false;
        if ((hasMerchant1 && hasNpc2) || (hasMerchant2 && hasNpc1)) {
          const connected =
            area1.connections?.some((c) => c.targetAreaId === n2.id) ||
            area2.connections?.some((c) => c.targetAreaId === n1.id);
          if (connected) shouldDraw = true;
        }

        const rules = doc.rumorPropagation || [];
        for (const rule of rules) {
          const p1Matches =
            area1.placedEntities?.some((pe) => {
              const ent = doc.entities[pe.templateId];
              if (!ent || !ent.memory) return false;
              if (rule.eligibleFactions?.length > 0 && !rule.eligibleFactions.includes(ent.faction || '')) return false;
              if (rule.eligibleTags?.length > 0 && !rule.eligibleTags.some((t) => ent.tags?.includes(t))) return false;
              return true;
            }) ?? false;

          const p2Matches =
            area2.placedEntities?.some((pe) => {
              const ent = doc.entities[pe.templateId];
              if (!ent || !ent.memory) return false;
              if (rule.eligibleFactions?.length > 0 && !rule.eligibleFactions.includes(ent.faction || '')) return false;
              if (rule.eligibleTags?.length > 0 && !rule.eligibleTags.some((t) => ent.tags?.includes(t))) return false;
              return true;
            }) ?? false;

          if (p1Matches && p2Matches) {
            if (!rule.requireAreaProximity) {
              shouldDraw = true;
              break;
            } else {
              const connected =
                area1.connections?.some((c) => c.targetAreaId === n2.id) ||
                area2.connections?.some((c) => c.targetAreaId === n1.id);
              if (connected) {
                shouldDraw = true;
                break;
              }
            }
          }
        }

        if (shouldDraw) {
          ctx.beginPath();
          const midX = (n1.x + n2.x) / 2;
          const midY = (n1.y + n2.y) / 2;
          const dx = n2.x - n1.x;
          const dy = n2.y - n1.y;
          const len = Math.sqrt(dx * dx + dy * dy || 1);
          const offsetX = (-dy / len) * 25;
          const offsetY = (dx / len) * 25;
          ctx.moveTo(n1.x, n1.y);
          ctx.quadraticCurveTo(midX + offsetX, midY + offsetY, n2.x, n2.y);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  const nodeArray = Object.values(nodes);
  for (const n of nodeArray) {
    const isMatched = hasSearch && Boolean(matchedIds?.has(n.id));
    const isFocused = n.id === focusedNodeId;
    const isDimmed = hasSearch && !isMatched && !isFocused;

    ctx.save();
    if (isDimmed) ctx.globalAlpha = 0.25;

    if (isMatched || isFocused) {
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.radius + 7, 0, Math.PI * 2);
      ctx.fillStyle = isFocused ? 'rgba(250, 204, 21, 0.35)' : 'rgba(56, 189, 248, 0.25)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = isFocused ? '#facc15' : '#38bdf8';
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(n.x, n.y, n.radius, 0, Math.PI * 2);

    if (n.isStart) {
      ctx.fillStyle = '#10b981';
      ctx.strokeStyle = '#059669';
    } else if (!n.isReachable) {
      ctx.fillStyle = '#ef4444';
      ctx.strokeStyle = '#b91c1c';
    } else {
      ctx.fillStyle = '#3b82f6';
      ctx.strokeStyle = '#2563eb';
    }

    if (n === hoveredNode || n === draggedNode || isFocused) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
    } else {
      ctx.lineWidth = 2;
    }

    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Label pass rendered on top of edges/nodes with pill backgrounds & zoom LOD
  const showAllLabels = camera.zoom >= WORLD_GRAPH_LABEL_LOD_ZOOM;
  const fontPx = Math.max(10, Math.min(13, 12 / Math.sqrt(Math.max(0.5, camera.zoom))));
  ctx.font = `600 ${fontPx.toFixed(1)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (const n of nodeArray) {
    const isMatched = hasSearch && Boolean(matchedIds?.has(n.id));
    const isFocused = n.id === focusedNodeId;
    const isImportant = n === hoveredNode || n === draggedNode || n.isStart || isMatched || isFocused;
    if (!showAllLabels && !isImportant) continue;

    ctx.save();
    if (hasSearch && !isMatched && !isFocused && n !== hoveredNode) {
      ctx.globalAlpha = 0.25;
    }

    const labelText = n.name.length > 26 ? `${n.name.slice(0, 24)}…` : n.name;
    const metrics = ctx.measureText(labelText);
    const padX = 6;
    const pillW = metrics.width + padX * 2;
    const pillH = fontPx + 6;
    const pillX = n.x - pillW / 2;
    const pillY = n.y + n.radius + 6;

    ctx.fillStyle = isFocused
      ? 'rgba(113, 63, 18, 0.92)'
      : isImportant
        ? 'rgba(15, 23, 42, 0.94)'
        : 'rgba(15, 23, 42, 0.78)';
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, 4);
    ctx.fill();
    if (isFocused || isMatched) {
      ctx.strokeStyle = isFocused ? '#facc15' : '#38bdf8';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.fillStyle = '#f8fafc';
    ctx.fillText(labelText, n.x, pillY + pillH / 2);
    ctx.restore();
  }

  ctx.restore();
}
