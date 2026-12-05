import type { JSX } from 'preact';
import type { LayeredTopologyResult, PositionedTopologyNode } from '../../../../editor/topology_layout.ts';

/** Props for `<TopologyGraphSvg />`. */
export interface TopologyGraphSvgProps {
  readonly layout: LayeredTopologyResult;
  readonly title: string;
  readonly selectedNodeId?: string | null | undefined;
  readonly onSelectNode?: ((node: PositionedTopologyNode) => void) | undefined;
  readonly emptyMessage?: string | undefined;
}

const MAX_LABEL_CHARS = 22;
const MAX_SUBTITLE_CHARS = 24;

function truncateLabel(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 1)}…`;
}

/**
 * Reusable stateless SVG renderer for deterministic layered topology graphs
 * (Dialogue branching trees, Quest objective/reward chains, and Villain Scheme phases).
 */
export function TopologyGraphSvg({
  layout,
  title,
  selectedNodeId,
  onSelectNode,
  emptyMessage = 'No graph nodes to display.'
}: TopologyGraphSvgProps): JSX.Element {
  const markerId = `topology-arrow-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

  return (
    <div className="ui-editor-topology" data-widget="topology-graph-svg">
      <div className="ui-editor-topology__header">
        <span className="ui-editor-topology__title">{title}</span>
        <span className="ui-editor-topology__stats ui-tabular">
          {layout.nodes.length} nodes · {layout.edges.length} edges
          {layout.unreachableNodeIds.length > 0 ? ` · ${layout.unreachableNodeIds.length} unreachable` : ''}
          {layout.hasCycle ? ' · cycle' : ''}
        </span>
      </div>

      {layout.nodes.length === 0 ? (
        <div className="ui-editor-topology__empty">{emptyMessage}</div>
      ) : (
        <div className="ui-editor-topology__viewport">
          <svg
            className="ui-editor-topology__svg"
            width={layout.width}
            height={layout.height}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            role="img"
            aria-label={title}
          >
            <defs>
              <marker
                id={markerId}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" className="ui-editor-topology__arrowhead" />
              </marker>
            </defs>

            <g className="ui-editor-topology__edges">
              {layout.edges.map((edge) => (
                <g key={edge.id}>
                  <path
                    d={edge.pathD}
                    className={`ui-editor-topology__edge${edge.dashed || edge.isBackEdge ? ' is-dashed' : ''}`}
                    markerEnd={`url(#${markerId})`}
                  />
                  {edge.label ? (
                    <text
                      x={edge.labelX}
                      y={edge.labelY}
                      textAnchor="middle"
                      className="ui-editor-topology__edge-label"
                    >
                      {truncateLabel(edge.label, 18)}
                    </text>
                  ) : null}
                </g>
              ))}
            </g>

            <g className="ui-editor-topology__nodes">
              {layout.nodes.map((node) => {
                const isSelected = selectedNodeId === node.id;
                const toneClass = node.tone ? ` is-tone-${node.tone}` : '';
                const unreachableClass = node.reachable ? '' : ' is-unreachable';
                const selectedClass = isSelected ? ' is-selected' : '';
                return (
                  <g
                    key={node.id}
                    className={`ui-editor-topology__node${toneClass}${unreachableClass}${selectedClass}`}
                    transform={`translate(${node.x}, ${node.y})`}
                    role={onSelectNode ? 'button' : undefined}
                    tabIndex={onSelectNode ? 0 : undefined}
                    data-topology-node-id={node.id}
                    data-topology-target-path={node.targetPath}
                    onClick={() => onSelectNode?.(node)}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === ' ') && onSelectNode) {
                        e.preventDefault();
                        onSelectNode(node);
                      }
                    }}
                  >
                    <rect
                      x={0}
                      y={0}
                      width={node.width}
                      height={node.height}
                      rx={6}
                      className="ui-editor-topology__node-rect"
                    />
                    <text x={10} y={21} className="ui-editor-topology__node-label">
                      {truncateLabel(node.label, MAX_LABEL_CHARS)}
                    </text>
                    {node.subtitle ? (
                      <text x={10} y={39} className="ui-editor-topology__node-sub">
                        {truncateLabel(node.subtitle, MAX_SUBTITLE_CHARS)}
                      </text>
                    ) : null}
                  </g>
                );
              })}
            </g>
          </svg>
        </div>
      )}
    </div>
  );
}
