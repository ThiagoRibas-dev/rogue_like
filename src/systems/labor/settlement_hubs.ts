import { HEARTHSTONE_HUB_DIALOGUE_ID, NOTICE_BOARD_HUB_DIALOGUE_ID } from '../../constants/settlement.constants.ts';
import { getComponent, getPlayerEntityId, resolveEntityDisplayName } from '../../core/ecs.ts';
import { ComponentType, type ControllerLinkComponent, type QuestLogComponent } from '../../types/components.types.ts';
import type { DialogueNode, DialogueOption, DialogueTree } from '../../types/dialogue.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { formatCurrency, resolveCurrencyConfig } from '../currency.system.ts';
import { getQuestDef } from '../quest.system.ts';
import { computeAreaFertilitySummary } from './farming.system.ts';
import { resolveAreaSettlement } from './settlement.system.ts';
import { resolveSettlementPolicies } from './settlement_policy.system.ts';

const HEARTHSTONE_ROOT_NODE_ID = 'hearthstone_root';
const HEARTHSTONE_POLICIES_NODE_ID = 'hearthstone_policies';
const HEARTHSTONE_ROLES_NODE_ID = 'hearthstone_roles';
const NOTICE_BOARD_ROOT_NODE_ID = 'notice_board_root';

function collectAssignableResidentIds(
  state: Readonly<GameState>,
  playerId: EntityId | undefined
): ReadonlyArray<EntityId> {
  const residents: EntityId[] = [];
  for (const eid of state.entities) {
    if (eid === playerId) continue;
    if (getComponent(state, eid, ComponentType.Death) !== undefined) continue;
    if (getComponent(state, eid, ComponentType.Actor) === undefined) continue;
    const link = getComponent(state, eid, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
    if (link?.role === 'livestock') continue;
    const isResident = link !== undefined || getComponent(state, eid, ComponentType.LaborProfile) !== undefined;
    if (isResident) {
      residents.push(eid);
    }
  }
  return residents;
}

/**
 * Synthesizes the source-agnostic Hearthstone governance hub (`__hearthstone__`) displaying territory
 * rank, fertility capacity, treasury, tax status, declarative policies, and delegated Shopkeeper/Innkeeper roles.
 *
 * @param state Current readonly GameState.
 * @param _targetEntityId Interacted entity ID (source-agnostic; works from prop, steward NPC, or trigger).
 * @returns Synthesized `DialogueTree`.
 */
export function buildHearthstoneHubDialogueTree(state: Readonly<GameState>, _targetEntityId: EntityId): DialogueTree {
  const areaId = state.currentAreaId;
  const settlement = resolveAreaSettlement(state, areaId);
  const fertility = computeAreaFertilitySummary(state, areaId);
  const policies = resolveSettlementPolicies(state.campaign);
  const currencyCfg = resolveCurrencyConfig(state);
  const playerId = getPlayerEntityId(state);

  const settlementName = settlement?.name ?? state.campaign.areas[areaId]?.name ?? areaId;
  const rank = settlement?.rank ?? 1;
  const activePolicies = settlement?.activePolicies ?? [];
  const treasuryUnits = settlement?.treasuryBaseUnits ?? 0;
  const unpaidTaxUnits = settlement?.unpaidTaxBaseUnits ?? 0;
  const shopkeepers = settlement?.assignedShopkeeperIds ?? [];
  const innkeepers = settlement?.assignedInnkeeperIds ?? [];

  const rootSummary = [
    `${settlementName} — Settlement Rank ${rank}`,
    `Territory Fertility: ${fertility.totalUsed.toFixed(1)} / ${fertility.totalCap.toFixed(1)} (${fertility.farmerCount} farmer(s))`,
    `Treasury: ${formatCurrency(treasuryUnits, currencyCfg, true)} | Unpaid Taxes: ${formatCurrency(unpaidTaxUnits, currencyCfg, true)}`,
    `Active Policies: ${activePolicies.length > 0 ? activePolicies.join(', ') : 'None'}`,
    `Delegated Staff: ${shopkeepers.length} Shopkeeper(s), ${innkeepers.length} Innkeeper(s)`
  ].join('\n');

  const rootOptions: DialogueOption[] = [
    {
      id: 'hearthstone_open_policies',
      text: '[Manage Settlement Policies...]',
      nextNodeId: HEARTHSTONE_POLICIES_NODE_ID,
      nonVerbal: true
    },
    {
      id: 'hearthstone_open_roles',
      text: '[Assign Shopkeepers & Innkeepers...]',
      nextNodeId: HEARTHSTONE_ROLES_NODE_ID,
      nonVerbal: true
    }
  ];

  if (treasuryUnits > 0) {
    rootOptions.push({
      id: 'hearthstone_claim_treasury',
      text: `[Claim Treasury (${formatCurrency(treasuryUnits, currencyCfg, true)})]`,
      nextNodeId: HEARTHSTONE_ROOT_NODE_ID,
      nonVerbal: true,
      consequences: [{ type: 'claim_settlement_treasury', areaId }]
    });
  }

  rootOptions.push({
    id: 'hearthstone_leave',
    text: '[Leave]',
    nonVerbal: true
  });

  const policyOptions: DialogueOption[] = Object.values(policies)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((policy) => {
      const enabled = activePolicies.includes(policy.id);
      const locked = !enabled && rank < policy.minSettlementRank;
      const statusTag = enabled ? '[ON]' : locked ? `[Rank ${policy.minSettlementRank}]` : '[OFF]';
      return {
        id: `hearthstone_policy_${policy.id}`,
        text: `${statusTag} ${policy.name} — ${policy.description}`,
        nextNodeId: HEARTHSTONE_POLICIES_NODE_ID,
        nonVerbal: true,
        consequences: [{ type: 'toggle_settlement_policy' as const, policyId: policy.id, areaId }]
      };
    });

  policyOptions.push({
    id: 'hearthstone_policies_back',
    text: '[Back]',
    nextNodeId: HEARTHSTONE_ROOT_NODE_ID,
    nonVerbal: true
  });

  const residentIds = collectAssignableResidentIds(state, playerId);
  const roleOptions: DialogueOption[] = [];
  for (const resId of residentIds) {
    const name = resolveEntityDisplayName(state, resId);
    const isShopkeeper = shopkeepers.includes(resId);
    const isInnkeeper = innkeepers.includes(resId);
    roleOptions.push({
      id: `hearthstone_role_shopkeeper_${resId}`,
      text: `[${isShopkeeper ? 'Unassign' : 'Assign'} Shopkeeper] ${name}`,
      nextNodeId: HEARTHSTONE_ROLES_NODE_ID,
      nonVerbal: true,
      consequences: [
        {
          type: 'assign_settlement_role',
          role: 'shopkeeper',
          actorEntityId: Number(resId),
          assign: !isShopkeeper,
          areaId
        }
      ]
    });
    roleOptions.push({
      id: `hearthstone_role_innkeeper_${resId}`,
      text: `[${isInnkeeper ? 'Unassign' : 'Assign'} Innkeeper] ${name}`,
      nextNodeId: HEARTHSTONE_ROLES_NODE_ID,
      nonVerbal: true,
      consequences: [
        {
          type: 'assign_settlement_role',
          role: 'innkeeper',
          actorEntityId: Number(resId),
          assign: !isInnkeeper,
          areaId
        }
      ]
    });
  }
  roleOptions.push({
    id: 'hearthstone_roles_back',
    text: '[Back]',
    nextNodeId: HEARTHSTONE_ROOT_NODE_ID,
    nonVerbal: true
  });

  const nodes: Record<string, DialogueNode> = {
    [HEARTHSTONE_ROOT_NODE_ID]: {
      id: HEARTHSTONE_ROOT_NODE_ID,
      text: rootSummary,
      options: rootOptions,
      suppressProceduralHub: true
    },
    [HEARTHSTONE_POLICIES_NODE_ID]: {
      id: HEARTHSTONE_POLICIES_NODE_ID,
      text: `Toggle Hearthstone policies for ${settlementName}:`,
      options: policyOptions,
      suppressProceduralHub: true
    },
    [HEARTHSTONE_ROLES_NODE_ID]: {
      id: HEARTHSTONE_ROLES_NODE_ID,
      text:
        residentIds.length > 0
          ? `Assign residents of ${settlementName} to run local commerce:`
          : 'No eligible residents are currently present in this settlement.',
      options: roleOptions,
      suppressProceduralHub: true
    }
  };

  return {
    id: HEARTHSTONE_HUB_DIALOGUE_ID,
    startNodeId: HEARTHSTONE_ROOT_NODE_ID,
    nodes
  };
}

/**
 * Synthesizes the source-agnostic civic Notice-Board hub (`__notice_board__`) listing active repeatable
 * civic jobs (`delivery`, `farmhand`, `harvest`, `tavern_shift`, `escort`, `street_performance`).
 *
 * @param state Current readonly GameState.
 * @param _targetEntityId Interacted entity ID (source-agnostic).
 * @returns Synthesized `DialogueTree`.
 */
export function buildNoticeBoardHubDialogueTree(state: Readonly<GameState>, _targetEntityId: EntityId): DialogueTree {
  const areaId = state.currentAreaId;
  const playerId = getPlayerEntityId(state);
  const questLog =
    playerId !== undefined
      ? (getComponent(state, playerId, ComponentType.QuestLog) as QuestLogComponent | undefined)
      : undefined;

  const board = state.colonyState?.noticeBoards[areaId];
  const boardQuestIds = board?.activeQuestIds ?? [];
  const options: DialogueOption[] = [];

  for (const questId of boardQuestIds) {
    const def = getQuestDef(state, questId);
    if (!def) continue;
    const qState = questLog?.quests[questId];
    const categoryLabel = (def.boardCategory ?? 'civic').replace(/_/g, ' ');

    if (!qState || (qState.status !== 'active' && def.repeatable === true)) {
      options.push({
        id: `board_accept_${questId}`,
        text: `[Accept (${categoryLabel})] ${def.title}`,
        nextNodeId: NOTICE_BOARD_ROOT_NODE_ID,
        nonVerbal: true,
        consequences: [{ type: 'grant_quest', questId }]
      });
      continue;
    }

    if (qState.status === 'active') {
      const allMet = def.objectives.every((o) => (qState.objectiveProgress[o.id] ?? 0) >= o.requiredAmount);
      if (allMet) {
        options.push({
          id: `board_complete_${questId}`,
          text: `[Turn In] ${def.title}`,
          nextNodeId: NOTICE_BOARD_ROOT_NODE_ID,
          nonVerbal: true,
          consequences: [{ type: 'complete_quest', questId }]
        });
        continue;
      }

      const canRunAtBoard = def.objectives.some(
        (o) => o.type === 'work_shift' || o.type === 'skill_performance' || o.type === 'deliver'
      );
      if (canRunAtBoard) {
        const actionLabel = def.objectives.some((o) => o.type === 'deliver')
          ? 'Deliver'
          : def.objectives.some((o) => o.type === 'skill_performance')
            ? 'Perform'
            : 'Work Shift';
        options.push({
          id: `board_work_${questId}`,
          text: `[${actionLabel}] ${def.title}`,
          nextNodeId: NOTICE_BOARD_ROOT_NODE_ID,
          nonVerbal: true,
          consequences: [{ type: 'complete_civic_shift', questId }]
        });
      }
    }
  }

  options.push({
    id: 'notice_board_leave',
    text: '[Leave]',
    nonVerbal: true
  });

  const areaName = state.campaign.areas[areaId]?.name ?? areaId;
  const header =
    boardQuestIds.length > 0
      ? `${areaName} Civic Notice Board — ${boardQuestIds.length} local posting(s) available.`
      : `${areaName} Civic Notice Board — No postings are currently pinned.`;

  return {
    id: NOTICE_BOARD_HUB_DIALOGUE_ID,
    startNodeId: NOTICE_BOARD_ROOT_NODE_ID,
    nodes: {
      [NOTICE_BOARD_ROOT_NODE_ID]: {
        id: NOTICE_BOARD_ROOT_NODE_ID,
        text: header,
        options,
        suppressProceduralHub: true
      }
    }
  };
}
