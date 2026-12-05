import type { JSX } from 'preact';
import { useMemo } from 'preact/hooks';
import {
  computeLayeredTopologyLayout,
  type TopologyEdgeInput,
  type TopologyNodeInput
} from '../../../../editor/topology_layout.ts';
import type { CampaignData } from '../../../../types/campaign.types.ts';
import type { SchemeRecipe } from '../../../../types/campaign/social.ts';
import { editorStore, escapeJsonPointerSegment } from '../editor_store.ts';
import { TopologyGraphSvg } from './TopologyGraphSvg.tsx';

/** Props for `<SchemeTopologyView />`. */
export interface SchemeTopologyViewProps {
  readonly scheme: Partial<SchemeRecipe>;
  readonly basePath: string;
  readonly doc: CampaignData;
}

const MAX_PHASE_NODES = 8;
const MAX_MATCHED_BLOCKS = 6;

/**
 * Click-to-edit SVG topology map for a Villain Scheme Recipe connecting Villain Archetype →
 * sequential Scheme Phases → matching Phase Blocks → target Area mutations.
 */
export function SchemeTopologyView({ scheme, basePath, doc }: SchemeTopologyViewProps): JSX.Element {
  const layout = useMemo(() => {
    const nodes: TopologyNodeInput[] = [];
    const edges: TopologyEdgeInput[] = [];

    const villainId = typeof scheme.villainArchetypeId === 'string' ? scheme.villainArchetypeId.trim() : '';
    const villainExists = villainId.length > 0 && villainId in (doc.villains ?? {});
    const villainNodeId = 'scheme_villain';

    nodes.push({
      id: villainNodeId,
      label: villainExists ? doc.villains?.[villainId]?.name || villainId : villainId || 'Unassigned Villain',
      subtitle: 'villain archetype',
      tone: villainExists ? 'start' : 'warn',
      targetPath: villainExists ? `/villains/${escapeJsonPointerSegment(villainId)}` : `${basePath}/villainArchetypeId`
    });

    const phaseLength = Math.max(
      1,
      Math.min(
        MAX_PHASE_NODES,
        typeof scheme.phaseLength === 'number' && Number.isFinite(scheme.phaseLength)
          ? Math.floor(scheme.phaseLength)
          : 3
      )
    );
    let prevNodeId = villainNodeId;
    for (let i = 1; i <= phaseLength; i += 1) {
      const phaseNodeId = `phase_${i}`;
      nodes.push({
        id: phaseNodeId,
        label: `Phase ${i}`,
        subtitle: i === phaseLength ? 'climax' : 'escalation',
        tone: i === phaseLength ? 'accent' : 'default',
        targetPath: `${basePath}/phaseLength`
      });
      edges.push({ from: prevNodeId, to: phaseNodeId });
      prevNodeId = phaseNodeId;
    }

    const phaseTagSet = new Set(Array.isArray(scheme.phaseTags) ? scheme.phaseTags : []);
    const allBlocks = Object.entries(doc.phaseBlocks ?? {});
    const matchingBlocks =
      phaseTagSet.size > 0
        ? allBlocks.filter(([, block]) => (block.evidenceTags ?? []).some((t) => phaseTagSet.has(t)))
        : allBlocks;

    const areaNodesAdded = new Set<string>();
    matchingBlocks.slice(0, MAX_MATCHED_BLOCKS).forEach(([blockId, block]) => {
      const blockNodeId = `block_${blockId}`;
      nodes.push({
        id: blockNodeId,
        label: block.narrativeVerb ? `${blockId} (${block.narrativeVerb})` : blockId,
        subtitle: `${block.requiredAgreements} agreements`,
        tone: 'muted',
        targetPath: `/phaseBlocks/${escapeJsonPointerSegment(blockId)}`
      });
      edges.push({ from: prevNodeId, to: blockNodeId, dashed: true });

      for (const mut of block.mutations ?? []) {
        const areaId = mut.targetAreaId;
        if (!areaId) continue;
        const areaNodeId = `area_${areaId}`;
        if (!areaNodesAdded.has(areaNodeId)) {
          areaNodesAdded.add(areaNodeId);
          const areaExists = areaId in (doc.areas ?? {});
          nodes.push({
            id: areaNodeId,
            label: areaExists ? doc.areas[areaId]?.name || areaId : `${areaId} (Missing)`,
            subtitle: 'area mutation',
            tone: areaExists ? 'accent' : 'warn',
            targetPath: areaExists
              ? `/areas/${escapeJsonPointerSegment(areaId)}`
              : `/phaseBlocks/${escapeJsonPointerSegment(blockId)}`
          });
        }
        edges.push({ from: blockNodeId, to: areaNodeId });
      }
    });

    return computeLayeredTopologyLayout({ nodes, edges, startNodeId: villainNodeId });
  }, [scheme, basePath, doc.villains, doc.phaseBlocks, doc.areas]);

  return (
    <TopologyGraphSvg
      layout={layout}
      title="Scheme Progression Topology"
      emptyMessage="Configure a villain archetype and phase length to preview scheme progression."
      onSelectNode={(node) => {
        if (node.targetPath) {
          editorStore.navigateToPath(node.targetPath);
        }
      }}
    />
  );
}
