import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { DEFAULT_ATLAS_PREVIEW_SEED } from '../../../../constants/automap3d.constants.ts';
import { rng } from '../../../../core/rng.ts';
import type { CampaignData } from '../../../../types/campaign.types.ts';
import { scoreFuzzyTextMatch } from '../../../../utils/fuzzy_match.ts';
import { buildCampaignHolisticScene3D } from '../../../automap3d/automap3d_holistic.ts';
import { Automap3DViewport } from '../../primitives/Automap3DViewport.tsx';
import { Button } from '../../primitives/Button.tsx';
import { Badge } from '../../primitives/DataDisplay.tsx';
import { Checkbox, NumberInput, TextInput } from '../../primitives/FormControls.tsx';
import {
  clampWorldGraphZoom,
  computeFitCamera,
  drawWorldGraph,
  type GraphEdge,
  type GraphNode,
  screenToWorld,
  stepWorldGraphSimulation,
  type WorldGraphCamera
} from '../../world_graph_canvas.ts';

const DRAG_CLICK_THRESHOLD_PX = 4;
const SIMULATION_SLEEP_ENERGY = 0.25;
const MAX_WARMUP_STEPS = 120;
const ZOOM_STEP_FACTOR = 1.25;

/** Props for `<WorldGraph />`. */
export interface WorldGraphProps {
  readonly doc: CampaignData;
  readonly onSelectNode: (id: string) => void;
}

interface GraphControllerRef {
  fitAll: () => void;
  zoomBy: (factor: number) => void;
  focusNode: (id: string) => void;
  resetLayout: () => void;
  markDirty: () => void;
}

/**
 * Interactive force-directed World Graph & Holistic Fixed-Seed 3D Campaign Atlas
 * with cursor-anchored wheel zoom, background drag pan, fuzzy area search,
 * directional portal arrows, zoom-aware pill labels, and simulation cooling for 80+ areas.
 */
export function WorldGraph({ doc, onSelectNode }: WorldGraphProps): JSX.Element {
  const [viewMode, setViewMode] = useState<'2d_graph' | '3d_atlas'>('2d_graph');
  const [atlasSeed, setAtlasSeed] = useState<number>(DEFAULT_ATLAS_PREVIEW_SEED);
  const [showSocialGraph, setShowSocialGraph] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);

  const showSocialRef = useRef<boolean>(false);
  showSocialRef.current = showSocialGraph;

  const onSelectRef = useRef(onSelectNode);
  onSelectRef.current = onSelectNode;

  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const graphApiRef = useRef<GraphControllerRef | null>(null);

  const rankedMatchIds = useMemo((): ReadonlyArray<string> => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return [];
    const scored: Array<{ readonly id: string; readonly nameLen: number; readonly score: number }> = [];
    for (const [id, area] of Object.entries(doc.areas)) {
      const label = area.name || id;
      const nameScore = scoreFuzzyTextMatch(trimmed, label);
      const idScore = id !== label ? scoreFuzzyTextMatch(trimmed, id) : null;
      const best = nameScore !== null && idScore !== null ? Math.max(nameScore, idScore) : (nameScore ?? idScore);
      if (best !== null) scored.push({ id, nameLen: label.length, score: best });
    }
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.nameLen !== b.nameLen) return a.nameLen - b.nameLen;
      return a.id.localeCompare(b.id);
    });
    return scored.map((entry) => entry.id);
  }, [doc.areas, searchQuery]);

  const matchedAreaIds = useMemo(() => new Set<string>(rankedMatchIds), [rankedMatchIds]);
  const firstMatchId = rankedMatchIds[0] ?? null;

  const matchedIdsRef = useRef<ReadonlySet<string>>(matchedAreaIds);
  matchedIdsRef.current = matchedAreaIds;
  const hasSearchRef = useRef<boolean>(false);
  hasSearchRef.current = searchQuery.trim().length > 0;
  const focusedIdRef = useRef<string | null>(null);
  focusedIdRef.current = focusedNodeId;

  useEffect(() => {
    graphApiRef.current?.markDirty();
  }, [showSocialGraph, matchedAreaIds, focusedNodeId, searchQuery]);

  const holisticScene = useMemo(() => {
    if (viewMode !== '3d_atlas') return null;
    return buildCampaignHolisticScene3D(doc, { seed: atlasSeed });
  }, [doc, viewMode, atlasSeed]);

  useEffect(() => {
    if (viewMode !== '2d_graph') return;
    const wrapper = wrapperRef.current;
    const canvas = canvasRef.current;
    if (!wrapper || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const updateCanvasSize = (): void => {
      const rect = wrapper.getBoundingClientRect();
      canvas.width = Math.max(300, rect.width);
      canvas.height = Math.max(240, rect.height);
    };
    updateCanvasSize();

    const areas = doc.areas;
    const areaIds = Object.keys(areas);
    const startId = doc.rules.map.startingAreaId;

    const reachable = new Set<string>();
    if (areas[startId]) {
      const queue = [startId];
      reachable.add(startId);
      while (queue.length > 0) {
        const currId = queue.shift()!;
        const currArea = areas[currId];
        for (const conn of currArea?.connections ?? []) {
          if (!reachable.has(conn.targetAreaId) && areas[conn.targetAreaId]) {
            reachable.add(conn.targetAreaId);
            queue.push(conn.targetAreaId);
          }
        }
      }
    }

    const nodes: Record<string, GraphNode> = {};
    const spread = Math.max(200, Math.sqrt(areaIds.length) * 90);
    const initNodePositions = (): void => {
      for (const id of areaIds) {
        const x = canvas.width / 2 + (rng.getUniform() - 0.5) * spread;
        const y = canvas.height / 2 + (rng.getUniform() - 0.5) * spread;
        if (nodes[id]) {
          nodes[id]!.x = x;
          nodes[id]!.y = y;
          nodes[id]!.vx = 0;
          nodes[id]!.vy = 0;
        } else {
          nodes[id] = {
            id,
            name: areas[id]?.name || id,
            x,
            y,
            vx: 0,
            vy: 0,
            isStart: id === startId,
            isReachable: reachable.has(id),
            radius: areaIds.length > 40 ? 16 : 20
          };
        }
      }
    };
    initNodePositions();

    const edges: GraphEdge[] = [];
    for (const id of areaIds) {
      for (const conn of areas[id]?.connections ?? []) {
        const source = nodes[id];
        const target = nodes[conn.targetAreaId];
        if (source && target) {
          edges.push({ source, target });
        }
      }
    }

    let camera: WorldGraphCamera = { panX: 0, panY: 0, zoom: 1 };
    let simAwake = true;
    let needsRedraw = true;
    let userModifiedCamera = false;
    const syncZoomBadge = (): void => {
      setZoomPercent(Math.round(camera.zoom * 100));
    };

    const runWarmup = (): void => {
      const steps = areaIds.length > 40 ? MAX_WARMUP_STEPS : Math.min(80, MAX_WARMUP_STEPS);
      for (let s = 0; s < steps; s++) {
        const e = stepWorldGraphSimulation(nodes, edges, canvas.width, canvas.height);
        if (e < SIMULATION_SLEEP_ENERGY) break;
      }
      camera = computeFitCamera(Object.values(nodes), canvas.width, canvas.height, 64);
      userModifiedCamera = false;
      syncZoomBadge();
      simAwake = false;
      needsRedraw = true;
    };
    runWarmup();

    let animationFrameId = 0;
    let isDraggingNode = false;
    let isPanning = false;
    let didDrag = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let panOriginX = 0;
    let panOriginY = 0;
    let draggedNode: GraphNode | null = null;
    let hoveredNode: GraphNode | null = null;
    let mouseScreenX = 0;
    let mouseScreenY = 0;

    const getNodeAtScreen = (sx: number, sy: number): GraphNode | null => {
      const worldPt = screenToWorld(sx, sy, camera);
      const arr = Object.values(nodes);
      for (let i = arr.length - 1; i >= 0; i--) {
        const n = arr[i];
        if (!n) continue;
        const dx = worldPt.x - n.x;
        const dy = worldPt.y - n.y;
        const hitRadius = n.radius + 4 / Math.max(0.5, camera.zoom);
        if (dx * dx + dy * dy <= hitRadius * hitRadius) return n;
      }
      return null;
    };

    const animate = (): void => {
      if (isDraggingNode && draggedNode) {
        const worldPt = screenToWorld(mouseScreenX, mouseScreenY, camera);
        draggedNode.x = worldPt.x;
        draggedNode.y = worldPt.y;
        draggedNode.vx = 0;
        draggedNode.vy = 0;
        stepWorldGraphSimulation(nodes, edges, canvas.width, canvas.height);
        simAwake = true;
        needsRedraw = true;
      } else if (simAwake) {
        const energy = stepWorldGraphSimulation(nodes, edges, canvas.width, canvas.height);
        needsRedraw = true;
        if (energy < SIMULATION_SLEEP_ENERGY) {
          simAwake = false;
        }
      }

      if (needsRedraw) {
        drawWorldGraph(ctx, canvas, doc, nodes, edges, showSocialRef.current, hoveredNode, draggedNode, {
          camera,
          matchedNodeIds: matchedIdsRef.current,
          focusedNodeId: focusedIdRef.current,
          hasActiveSearch: hasSearchRef.current
        });
        needsRedraw = false;
      }
      animationFrameId = requestAnimationFrame(animate);
    };

    const onMouseMove = (e: MouseEvent): void => {
      const rect = canvas.getBoundingClientRect();
      mouseScreenX = e.clientX - rect.left;
      mouseScreenY = e.clientY - rect.top;
      if (isDraggingNode && draggedNode) {
        if (Math.hypot(mouseScreenX - dragStartX, mouseScreenY - dragStartY) > DRAG_CLICK_THRESHOLD_PX) {
          didDrag = true;
        }
        const worldPt = screenToWorld(mouseScreenX, mouseScreenY, camera);
        draggedNode.x = worldPt.x;
        draggedNode.y = worldPt.y;
        needsRedraw = true;
      } else if (isPanning) {
        const dx = mouseScreenX - dragStartX;
        const dy = mouseScreenY - dragStartY;
        if (Math.hypot(dx, dy) > DRAG_CLICK_THRESHOLD_PX) {
          didDrag = true;
          userModifiedCamera = true;
        }
        camera.panX = panOriginX + dx;
        camera.panY = panOriginY + dy;
        needsRedraw = true;
      } else {
        const nextHover = getNodeAtScreen(mouseScreenX, mouseScreenY);
        if (nextHover !== hoveredNode) {
          hoveredNode = nextHover;
          needsRedraw = true;
        }
        canvas.style.cursor = hoveredNode ? 'pointer' : 'grab';
      }
    };

    const onMouseDown = (e: MouseEvent): void => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      dragStartX = sx;
      dragStartY = sy;
      mouseScreenX = sx;
      mouseScreenY = sy;
      didDrag = false;

      const hit = getNodeAtScreen(sx, sy);
      if (hit) {
        draggedNode = hit;
        isDraggingNode = true;
        canvas.style.cursor = 'grabbing';
        needsRedraw = true;
      } else {
        isPanning = true;
        panOriginX = camera.panX;
        panOriginY = camera.panY;
        canvas.style.cursor = 'grabbing';
      }
    };

    const onMouseUp = (e: MouseEvent): void => {
      const targetNode = draggedNode;
      const wasDrag = didDrag;
      const wasPanning = isPanning;
      isDraggingNode = false;
      isPanning = false;
      didDrag = false;
      draggedNode = null;
      canvas.style.cursor = hoveredNode ? 'pointer' : 'grab';
      needsRedraw = true;

      if (!wasDrag && !wasPanning) {
        const rect = canvas.getBoundingClientRect();
        const clicked = targetNode ?? getNodeAtScreen(e.clientX - rect.left, e.clientY - rect.top);
        if (clicked) onSelectRef.current(clicked.id);
      }
    };

    const onMouseLeave = (): void => {
      if (hoveredNode !== null || isDraggingNode || isPanning) {
        needsRedraw = true;
      }
      isDraggingNode = false;
      isPanning = false;
      didDrag = false;
      draggedNode = null;
      hoveredNode = null;
    };

    const zoomAroundScreenPoint = (sx: number, sy: number, factor: number): void => {
      const worldBefore = screenToWorld(sx, sy, camera);
      const nextZoom = clampWorldGraphZoom(camera.zoom * factor);
      camera.zoom = nextZoom;
      camera.panX = sx - worldBefore.x * nextZoom;
      camera.panY = sy - worldBefore.y * nextZoom;
      userModifiedCamera = true;
      needsRedraw = true;
      syncZoomBadge();
    };

    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      zoomAroundScreenPoint(sx, sy, factor);
    };

    graphApiRef.current = {
      fitAll: () => {
        camera = computeFitCamera(Object.values(nodes), canvas.width, canvas.height, 64);
        userModifiedCamera = false;
        needsRedraw = true;
        syncZoomBadge();
      },
      zoomBy: (factor: number) => {
        zoomAroundScreenPoint(canvas.width / 2, canvas.height / 2, factor);
      },
      focusNode: (id: string) => {
        const node = nodes[id];
        if (!node) return;
        const targetZoom = clampWorldGraphZoom(Math.max(camera.zoom, 1.0));
        camera.zoom = targetZoom;
        camera.panX = canvas.width / 2 - node.x * targetZoom;
        camera.panY = canvas.height / 2 - node.y * targetZoom;
        userModifiedCamera = true;
        needsRedraw = true;
        setFocusedNodeId(id);
        syncZoomBadge();
      },
      resetLayout: () => {
        initNodePositions();
        runWarmup();
      },
      markDirty: () => {
        needsRedraw = true;
      }
    };

    canvas.addEventListener('mousemove', onMouseMove);
    canvas.addEventListener('mousedown', onMouseDown);
    canvas.addEventListener('mouseup', onMouseUp);
    canvas.addEventListener('mouseleave', onMouseLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    const resizeObserver = new ResizeObserver(() => {
      const prevW = canvas.width;
      const prevH = canvas.height;
      updateCanvasSize();
      if (!userModifiedCamera) {
        camera = computeFitCamera(Object.values(nodes), canvas.width, canvas.height, 64);
        syncZoomBadge();
      } else if (canvas.width !== prevW || canvas.height !== prevH) {
        camera.panX += (canvas.width - prevW) / 2;
        camera.panY += (canvas.height - prevH) / 2;
      }
      needsRedraw = true;
    });
    resizeObserver.observe(wrapper);

    animationFrameId = requestAnimationFrame(animate);

    return (): void => {
      graphApiRef.current = null;
      cancelAnimationFrame(animationFrameId);
      resizeObserver.disconnect();
      canvas.removeEventListener('mousemove', onMouseMove);
      canvas.removeEventListener('mousedown', onMouseDown);
      canvas.removeEventListener('mouseup', onMouseUp);
      canvas.removeEventListener('mouseleave', onMouseLeave);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [doc, viewMode]);

  return (
    <div className="ui-editor-world-graph">
      <div className="ui-editor-world-graph__header">
        <div>
          <h3>{viewMode === '3d_atlas' ? 'Holistic 3D Campaign Atlas' : 'Overworld Topology'}</h3>
          <p className="ui-editor-muted">
            {viewMode === '3d_atlas'
              ? 'All campaign areas stacked deterministically in 3D space. Double-click any area cluster to open it in AreaEditor.'
              : 'Scroll to zoom, drag background to pan, click any node to edit. Red nodes are unreachable from spawn.'}
          </p>
        </div>

        <div className="ui-editor-row">
          <button
            type="button"
            className="ui-chip"
            aria-pressed={viewMode === '2d_graph'}
            onClick={() => setViewMode('2d_graph')}
          >
            2D Topology Graph
          </button>
          <button
            type="button"
            className="ui-chip"
            aria-pressed={viewMode === '3d_atlas'}
            onClick={() => setViewMode('3d_atlas')}
          >
            3D Campaign Atlas
          </button>

          {viewMode === '2d_graph' ? (
            <Checkbox label="Show Social Overlay" checked={showSocialGraph} onChange={setShowSocialGraph} />
          ) : (
            <div className="ui-editor-row">
              <span className="ui-editor-muted">Seed:</span>
              <NumberInput
                ariaLabel="Holistic atlas preview seed"
                value={atlasSeed}
                step={1}
                onChange={(val) => setAtlasSeed(Math.floor(val))}
              />
            </div>
          )}
        </div>
      </div>

      {viewMode === '2d_graph' ? (
        <div className="ui-editor-world-graph__toolbar">
          <div
            className="ui-editor-row"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && firstMatchId && (e.target as HTMLElement | null)?.tagName === 'INPUT') {
                e.preventDefault();
                graphApiRef.current?.focusNode(firstMatchId);
              }
            }}
          >
            <TextInput
              type="search"
              value={searchQuery}
              ariaLabel="Search areas in World Graph"
              placeholder="Search areas by name or ID..."
              onInput={(val) => {
                setSearchQuery(val);
                if (!val.trim()) setFocusedNodeId(null);
              }}
            />
            {searchQuery.trim() ? (
              <>
                <Badge tone={matchedAreaIds.size > 0 ? 'accent' : 'warning'}>
                  {matchedAreaIds.size} match{matchedAreaIds.size === 1 ? '' : 'es'}
                </Badge>
                {firstMatchId ? (
                  <Button size="sm" variant="secondary" onClick={() => graphApiRef.current?.focusNode(firstMatchId)}>
                    Focus Match
                  </Button>
                ) : null}
              </>
            ) : null}
          </div>
          <div className="ui-editor-row">
            <Button
              size="sm"
              variant="ghost"
              ariaLabel="Zoom out"
              onClick={() => graphApiRef.current?.zoomBy(1 / ZOOM_STEP_FACTOR)}
            >
              −
            </Button>
            <Badge tone="neutral">{`${zoomPercent}%`}</Badge>
            <Button
              size="sm"
              variant="ghost"
              ariaLabel="Zoom in"
              onClick={() => graphApiRef.current?.zoomBy(ZOOM_STEP_FACTOR)}
            >
              +
            </Button>
            <Button size="sm" variant="secondary" onClick={() => graphApiRef.current?.fitAll()}>
              Fit All
            </Button>
            <Button size="sm" variant="ghost" onClick={() => graphApiRef.current?.resetLayout()}>
              Reset Layout
            </Button>
          </div>
        </div>
      ) : null}

      {viewMode === '3d_atlas' && holisticScene ? (
        <Automap3DViewport
          scene={holisticScene}
          initialCutaway="full_stack"
          heightPx={540}
          onActivateCluster={onSelectNode}
          dataTestId="editor-world-atlas-3d"
        />
      ) : (
        <div ref={wrapperRef} className="ui-editor-canvas-stage ui-editor-stage--tall">
          <canvas ref={canvasRef} className="ui-editor-stage__canvas" />
        </div>
      )}
    </div>
  );
}
