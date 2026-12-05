import type { JSX } from 'preact';
import { useMemo } from 'preact/hooks';
import {
  computeLayeredTopologyLayout,
  type TopologyEdgeInput,
  type TopologyNodeInput
} from '../../../../editor/topology_layout.ts';
import type { CampaignData } from '../../../../types/campaign.types.ts';
import type { Quest } from '../../../../types/quests.types.ts';
import { editorStore, escapeJsonPointerSegment } from '../editor_store.ts';
import { TopologyGraphSvg } from './TopologyGraphSvg.tsx';

/** Props for `<QuestTopologyView />`. */
export interface QuestTopologyViewProps {
  readonly quest: Partial<Quest>;
  readonly basePath: string;
  readonly doc: CampaignData;
}

/**
 * Click-to-edit SVG topology map for a Quest showing Objectives → AND/OR Gate → Rewards → Follow-up Quest.
 */
export function QuestTopologyView({ quest, basePath, doc }: QuestTopologyViewProps): JSX.Element {
  const layout = useMemo(() => {
    const nodes: TopologyNodeInput[] = [];
    const edges: TopologyEdgeInput[] = [];

    const objectives = Array.isArray(quest.objectives) ? quest.objectives : [];
    const rewards = Array.isArray(quest.rewards) ? quest.rewards : [];
    const gateId = 'quest_gate';
    const gateOp = quest.logicalOperator ?? 'AND';

    objectives.forEach((obj, idx) => {
      const objNodeId = `obj_${idx}`;
      nodes.push({
        id: objNodeId,
        label: obj.description || obj.id || `Objective #${idx + 1}`,
        subtitle: `${obj.type} · ${obj.targetId || 'unset'} (×${obj.requiredAmount ?? 1})`,
        tone: 'start',
        targetPath: `${basePath}/objectives/${idx}`
      });
      edges.push({ from: objNodeId, to: gateId });
    });

    nodes.push({
      id: gateId,
      label: `Gate: ${gateOp}`,
      subtitle: quest.autoComplete ? 'auto-complete' : 'turn-in',
      tone: 'accent',
      targetPath: `${basePath}/logicalOperator`
    });

    const rewardNodeIds: string[] = [];
    rewards.forEach((rew, idx) => {
      const rewNodeId = `rew_${idx}`;
      rewardNodeIds.push(rewNodeId);
      const detail =
        rew.type === 'item'
          ? `${rew.itemId} ×${rew.amount ?? 1}`
          : rew.type === 'standing'
            ? `${rew.factionId} (${rew.amount ?? 0})`
            : rew.type === 'event'
              ? rew.eventType
              : `${rew.amount ?? 0}`;
      nodes.push({
        id: rewNodeId,
        label: `Reward: ${rew.type}`,
        subtitle: detail,
        tone: 'default',
        targetPath: `${basePath}/rewards/${idx}`
      });
      edges.push({ from: gateId, to: rewNodeId });
    });

    if (typeof quest.nextQuestId === 'string' && quest.nextQuestId.trim().length > 0) {
      const nextId = quest.nextQuestId.trim();
      const exists = nextId in (doc.quests ?? {});
      const nextNodeId = `next_${nextId}`;
      nodes.push({
        id: nextNodeId,
        label: exists ? doc.quests[nextId]?.title || nextId : `${nextId} (Missing)`,
        subtitle: 'next quest',
        tone: exists ? 'accent' : 'warn',
        targetPath: exists ? `/quests/${escapeJsonPointerSegment(nextId)}` : `${basePath}/nextQuestId`
      });
      if (rewardNodeIds.length > 0) {
        for (const rewId of rewardNodeIds) {
          edges.push({ from: rewId, to: nextNodeId, dashed: true });
        }
      } else {
        edges.push({ from: gateId, to: nextNodeId, label: 'next' });
      }
    }

    return computeLayeredTopologyLayout({ nodes, edges });
  }, [quest, basePath, doc.quests]);

  return (
    <TopologyGraphSvg
      layout={layout}
      title="Quest Flow Topology"
      emptyMessage="Add objectives or rewards to visualize quest flow."
      onSelectNode={(node) => {
        if (node.targetPath) {
          editorStore.navigateToPath(node.targetPath);
        }
      }}
    />
  );
}
