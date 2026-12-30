import { NOTICE_BOARD_MAX_POSTINGS, NOTICE_BOARD_REFRESH_DAYS } from '../constants/settlement.constants.ts';
import { addComponent, getComponent, getPlayerEntityId } from '../core/ecs/ecs_core.ts';
import { rng } from '../core/rng.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import type { ProceduralQuestTemplate } from '../types/campaign/social.ts';
import type { NoticeBoardState } from '../types/colony.types.ts';
import {
  ComponentType,
  type InventoryComponent,
  type ItemComponent,
  type QuestLogComponent
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type { Quest, QuestObjective, QuestReward } from '../types/quests.types.ts';
import type { QuestState } from '../types/components.types.ts';
import { resolveQuestObjectiveBehaviorProfile, type QuestObjectiveType } from '../utils/quest_objective_profiles.ts';
import { addEntityCurrency, formatCurrency, resolveCurrencyConfig } from './currency.system.ts';
import { destroyItemEntity } from './labor/farming.system.ts';
import { ensureColonyState } from './labor/job_blackboard.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { getQuestDef, processQuestEvent } from './quest.system.ts';
import { getTurnsPerDay } from './world_clock.system.ts';
import { advanceWorldTimeBulk } from './world_time_skip.ts';

interface ProceduralTargetCandidate {
  readonly id: string;
  readonly name: string;
  readonly wikiLink: string;
}

const DEFAULT_PERFORMANCE_DC = 12;
const DEFAULT_WORK_SHIFT_TURNS = 20;
const CRITICAL_PERFORMANCE_MARGIN = 5;
const CRITICAL_PERFORMANCE_TIP_RATIO = 0.25;
const D20_MIN = 1;
const D20_MAX = 20;

interface ProceduralObjectiveUnit {
  readonly resolveCandidates: (
    state: Readonly<GameState>,
    template: ProceduralQuestTemplate
  ) => ReadonlyArray<ProceduralTargetCandidate>;
  readonly executeCivicAction?:
    | ((
        state: GameState,
        actorId: EntityId,
        questDef: Quest,
        qState: QuestState,
        pendingObj: QuestObjective
      ) => { readonly state: GameState; readonly success: boolean; readonly message: string })
    | undefined;
}

const resolveItemCandidates = (
  state: Readonly<GameState>,
  template: ProceduralQuestTemplate
): ReadonlyArray<ProceduralTargetCandidate> =>
  Object.values(state.campaign.items)
    .filter((itemDef) => {
      if (template.targetTags && template.targetTags.length > 0) {
        const itemTags = itemDef.tags ?? [];
        return template.targetTags.some((tag) => itemTags.includes(tag));
      }
      return true;
    })
    .map((itemDef) => ({
      id: itemDef.id,
      name: itemDef.name,
      wikiLink: `[${itemDef.name}](item:${itemDef.id})`
    }));

const resolveAreaCandidates = (
  state: Readonly<GameState>,
  template: ProceduralQuestTemplate
): ReadonlyArray<ProceduralTargetCandidate> =>
  Object.values(state.campaign.areas)
    .filter((areaDef) => {
      if (areaDef.id === state.currentAreaId) return false;
      if (template.targetTags && template.targetTags.length > 0) {
        const areaTags = areaDef.tags ?? [];
        return template.targetTags.some((tag) => areaTags.includes(tag));
      }
      return true;
    })
    .map((areaDef) => ({
      id: areaDef.id,
      name: areaDef.name,
      wikiLink: areaDef.name
    }));

const resolveAbstractCandidates = (
  _state: Readonly<GameState>,
  template: ProceduralQuestTemplate
): ReadonlyArray<ProceduralTargetCandidate> => {
  const fallbackId = template.targetIdFallback ?? template.boardCategory ?? template.id;
  const label = fallbackId.replace(/_/g, ' ');
  return [{ id: fallbackId, name: label, wikiLink: label }];
};

const resolveEntityCandidates = (
  state: Readonly<GameState>,
  template: ProceduralQuestTemplate
): ReadonlyArray<ProceduralTargetCandidate> =>
  Object.values(state.campaign.entities)
    .filter((entityDef) => {
      if (!entityDef.isActor || entityDef.id === 'player') return false;
      if (template.targetTags && template.targetTags.length > 0) {
        const entityTags = entityDef.tags ?? [];
        const roleTags = entityDef.roleTags ?? [];
        const encounterTags = entityDef.encounterTags ?? [];
        const factionTag = entityDef.faction ? [entityDef.faction] : [];
        const allTags = [...entityTags, ...roleTags, ...encounterTags, ...factionTag];
        const hasMatchingTag = template.targetTags.some((tag) => allTags.includes(tag));
        if (!hasMatchingTag) return false;
      }
      if (template.targetFactions && template.targetFactions.length > 0) {
        if (!entityDef.faction || !template.targetFactions.includes(entityDef.faction)) {
          return false;
        }
      }
      return true;
    })
    .map((entityDef) => ({
      id: entityDef.id,
      name: entityDef.name,
      wikiLink: `[${entityDef.name}](entity:${entityDef.id})`
    }));

const PROCEDURAL_OBJECTIVE_UNITS: Readonly<Record<QuestObjectiveType, ProceduralObjectiveUnit>> = {
  kill: { resolveCandidates: resolveEntityCandidates },
  interact: { resolveCandidates: resolveEntityCandidates },
  talk: { resolveCandidates: resolveEntityCandidates },
  escort: { resolveCandidates: resolveEntityCandidates },
  gather: { resolveCandidates: resolveItemCandidates },
  explore: { resolveCandidates: resolveAreaCandidates },
  deliver: {
    resolveCandidates: resolveItemCandidates,
    executeCivicAction: (state, actorId, _questDef, qState, pendingObj) => {
      const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
      if (!inv) {
        return { state, success: false, message: 'You have no pack to deliver goods from.' };
      }
      const remainingNeeded = pendingObj.requiredAmount - (qState.objectiveProgress[pendingObj.id] ?? 0);
      const matchingIds: EntityId[] = [];
      for (const itemId of inv.items) {
        const itemComp = getComponent(state, itemId, ComponentType.Item) as ItemComponent | undefined;
        if (itemComp?.itemId === pendingObj.targetId) {
          matchingIds.push(itemId);
          if (matchingIds.length >= remainingNeeded) break;
        }
      }
      if (matchingIds.length < remainingNeeded) {
        const itemName = state.campaign.items[pendingObj.targetId]?.name ?? pendingObj.targetId;
        return {
          state,
          success: false,
          message: `You need ${remainingNeeded}x ${itemName} in your pack to complete this delivery.`
        };
      }

      let nextState = addComponent(state, actorId, {
        ...inv,
        items: inv.items.filter((id) => !matchingIds.includes(id))
      });
      for (const consumedId of matchingIds) {
        nextState = destroyItemEntity(nextState, consumedId);
      }
      nextState = processQuestEvent(nextState, 'deliver', pendingObj.targetId, remainingNeeded);
      const msg = `Delivered ${remainingNeeded}x ${state.campaign.items[pendingObj.targetId]?.name ?? pendingObj.targetId}.`;
      return { state: addMessage(nextState, msg, MessageLogCategory.System), success: true, message: msg };
    }
  },
  work_shift: {
    resolveCandidates: resolveAbstractCandidates,
    executeCivicAction: (state, actorId, questDef, _qState, pendingObj) => {
      const shiftTurns = questDef.workShiftTurns ?? DEFAULT_WORK_SHIFT_TURNS;
      const timeAdvance = advanceWorldTimeBulk(state, shiftTurns, actorId);
      let nextState: GameState = timeAdvance.state;
      if (timeAdvance.interruptedReason) {
        return {
          state: addMessage(nextState, timeAdvance.interruptedReason, MessageLogCategory.System),
          success: false,
          message: timeAdvance.interruptedReason
        };
      }
      nextState = processQuestEvent(nextState, pendingObj.type, pendingObj.targetId, 1);
      const doneMsg = `Completed civic shift for "${questDef.title}" (${shiftTurns} turns).`;
      return { state: addMessage(nextState, doneMsg, MessageLogCategory.System), success: true, message: doneMsg };
    }
  },
  skill_performance: {
    resolveCandidates: resolveAbstractCandidates,
    executeCivicAction: (state, actorId, questDef, _qState, pendingObj) => {
      const shiftTurns = questDef.workShiftTurns ?? DEFAULT_WORK_SHIFT_TURNS;
      const timeAdvance = advanceWorldTimeBulk(state, shiftTurns, actorId);
      let nextState: GameState = timeAdvance.state;
      if (timeAdvance.interruptedReason) {
        return {
          state: addMessage(nextState, timeAdvance.interruptedReason, MessageLogCategory.System),
          success: false,
          message: timeAdvance.interruptedReason
        };
      }
      const skillId = questDef.skillId ?? 'perform';
      const dc = questDef.skillDc ?? DEFAULT_PERFORMANCE_DC;
      const skillMod = getActiveRuleset(nextState).getActorSkillModifier?.(nextState, actorId, skillId) ?? 0;
      const roll = rng.getUniformInt(D20_MIN, D20_MAX);
      const total = roll + skillMod;

      if (total < dc) {
        const failMsg = `Street performance (${skillId} ${roll}+${skillMod}=${total} vs DC ${dc}) fell flat. Try again!`;
        return {
          state: addMessage(nextState, failMsg, MessageLogCategory.System),
          success: false,
          message: failMsg
        };
      }

      nextState = processQuestEvent(nextState, 'skill_performance', pendingObj.targetId, 1);
      let bonusTipText = '';
      if (total >= dc + CRITICAL_PERFORMANCE_MARGIN) {
        const baseCurrencyReward = questDef.rewards?.find((r) => r.type === 'currency')?.amount ?? 40;
        const tip = Math.max(10, Math.round(baseCurrencyReward * CRITICAL_PERFORMANCE_TIP_RATIO));
        nextState = addEntityCurrency(nextState, actorId, tip).state;
        bonusTipText = ` Crowd tipped an extra ${formatCurrency(tip, resolveCurrencyConfig(nextState), true)}!`;
      }
      const okMsg = `Stellar performance (${skillId} ${roll}+${skillMod}=${total} vs DC ${dc})!${bonusTipText}`;
      return { state: addMessage(nextState, okMsg, MessageLogCategory.System), success: true, message: okMsg };
    }
  }
};

function resolveTemplateCandidates(
  state: Readonly<GameState>,
  template: ProceduralQuestTemplate
): ReadonlyArray<ProceduralTargetCandidate> {
  const candidates = PROCEDURAL_OBJECTIVE_UNITS[template.objectiveType].resolveCandidates(state, template);
  if (candidates.length > 0) return candidates;

  if (template.targetIdFallback) {
    const label = template.targetIdFallback.replace(/_/g, ' ');
    return [{ id: template.targetIdFallback, name: label, wikiLink: label }];
  }
  return [];
}

/**
 * Procedurally generates a quest from a declarative template, supporting classic combat/gather/explore
 * objectives as well as M210 civic board jobs (`deliver`, `work_shift`, `escort`, `skill_performance`).
 */
export function generateProceduralQuest(
  state: GameState,
  templateId: string,
  options: { readonly boardAreaId?: string | undefined; readonly deterministicSlotId?: string | undefined } = {}
): { nextState: GameState; questId: string | null } {
  const template = state.campaign.questTemplates[templateId];
  if (!template) {
    console.error(`Procedural quest template ${templateId} not found.`);
    return { nextState: state, questId: null };
  }

  const validTargets = resolveTemplateCandidates(state, template);
  if (validTargets.length === 0) {
    console.warn(`No valid targets found for quest template ${templateId}.`);
    return { nextState: state, questId: null };
  }

  const targetDef = rng.getItem([...validTargets]);
  if (!targetDef) {
    return { nextState: state, questId: null };
  }

  const [min, max] = template.amountRange;
  const isSingleTarget = resolveQuestObjectiveBehaviorProfile(template.objectiveType).singleTargetProceduralAmount;
  const amount = isSingleTarget ? Math.max(1, Math.floor(min)) : Math.floor(rng.getUniform() * (max - min + 1)) + min;

  const title = template.titleTemplate
    .replace('{targetName}', targetDef.wikiLink)
    .replace('{amount}', amount.toString());

  const description = template.descriptionTemplate
    .replace('{targetName}', targetDef.wikiLink)
    .replace('{amount}', amount.toString());

  const rewards: QuestReward[] = [];
  const xpReward = Math.floor(amount * template.rewardXpMultiplier);
  if (xpReward > 0) {
    rewards.push({ type: 'xp', amount: xpReward });
  }
  if (template.currencyReward !== undefined && template.currencyReward > 0) {
    rewards.push({ type: 'currency', amount: template.currencyReward * Math.max(1, amount) });
  }
  if (template.fameReward !== undefined && template.fameReward !== 0) {
    rewards.push({ type: 'fame', amount: template.fameReward });
  }
  if (template.standingFactionId && template.standingReward !== undefined && template.standingReward !== 0) {
    rewards.push({ type: 'standing', factionId: template.standingFactionId, amount: template.standingReward });
  }

  const questId = options.deterministicSlotId ?? `dyn_${templateId}_${state.nextQuestId}`;
  const objectiveVerbLabel = template.objectiveType.replace(/_/g, ' ');

  const quest: Quest = {
    id: questId,
    title,
    description,
    objectives: [
      {
        id: 'obj_0',
        description: `${objectiveVerbLabel} ${amount} ${targetDef.wikiLink}`,
        type: template.objectiveType,
        targetId: targetDef.id,
        requiredAmount: amount
      }
    ],
    rewards,
    ...(template.repeatable !== undefined ? { repeatable: template.repeatable } : {}),
    ...(template.boardCategory !== undefined ? { boardCategory: template.boardCategory } : {}),
    ...(options.boardAreaId !== undefined ? { boardAreaId: options.boardAreaId } : {}),
    ...(template.skillId !== undefined ? { skillId: template.skillId } : {}),
    ...(template.skillDc !== undefined ? { skillDc: template.skillDc } : {}),
    ...(template.workShiftTurns !== undefined ? { workShiftTurns: template.workShiftTurns } : {})
  };

  const nextDynamicQuests = { ...state.dynamicQuests, [questId]: quest };

  return {
    nextState: {
      ...state,
      nextQuestId: options.deterministicSlotId ? state.nextQuestId : state.nextQuestId + 1,
      dynamicQuests: nextDynamicQuests
    },
    questId
  };
}

/**
 * Prunes expired unaccepted civic notice-board quests from `state.dynamicQuests` for `areaId`
 * so save payloads stay bounded across multi-year playthroughs.
 */
export function pruneExpiredNoticeBoardQuests(
  state: GameState,
  areaId: string,
  keepQuestIds: ReadonlySet<string>
): GameState {
  const playerId = getPlayerEntityId(state);
  const questLog =
    playerId !== undefined
      ? (getComponent(state, playerId, ComponentType.QuestLog) as QuestLogComponent | undefined)
      : undefined;

  let pruned = false;
  const nextDynamic: Record<string, Quest> = {};
  for (const [questId, quest] of Object.entries(state.dynamicQuests)) {
    const isThisAreaBoard = quest.boardAreaId === areaId;
    const isActiveInLog = questLog?.quests[questId]?.status === 'active';
    if (isThisAreaBoard && !keepQuestIds.has(questId) && !isActiveInLog) {
      pruned = true;
      continue;
    }
    nextDynamic[questId] = quest;
  }

  return pruned ? { ...state, dynamicQuests: nextDynamic } : state;
}

/**
 * Deterministically resolves and caches repeatable civic notice-board postings for `areaId`,
 * refreshing every `NOTICE_BOARD_REFRESH_DAYS` in-game days and pruning expired unaccepted dynamic quests.
 */
export function resolveNoticeBoardJobsForArea(
  state: GameState,
  areaId: string = state.currentAreaId
): { readonly state: GameState; readonly questIds: ReadonlyArray<string> } {
  const turnsPerDay = getTurnsPerDay(state);
  const currentDay = Math.floor((state.globalTurn ?? 0) / turnsPerDay);
  const cycle = Math.floor(currentDay / NOTICE_BOARD_REFRESH_DAYS);

  const colony = ensureColonyState(state);
  const existingBoard = colony.noticeBoards[areaId];
  if (
    existingBoard &&
    existingBoard.lastRefreshCycle === cycle &&
    existingBoard.activeQuestIds.length > 0 &&
    existingBoard.activeQuestIds.every((qid) => state.dynamicQuests[qid] !== undefined)
  ) {
    return { state, questIds: existingBoard.activeQuestIds };
  }

  const boardTemplates = Object.values(state.campaign.questTemplates)
    .filter((tpl) => tpl.boardCategory !== undefined)
    .sort((a, b) => a.id.localeCompare(b.id));

  let nextState = state;
  const activeQuestIds: string[] = [];

  for (const tpl of boardTemplates) {
    if (activeQuestIds.length >= NOTICE_BOARD_MAX_POSTINGS) break;
    const slotId = `board_${areaId}_c${cycle}_${tpl.id}`;
    const generated = generateProceduralQuest(nextState, tpl.id, {
      boardAreaId: areaId,
      deterministicSlotId: slotId
    });
    nextState = generated.nextState;
    if (generated.questId !== null) {
      activeQuestIds.push(generated.questId);
    }
  }

  nextState = pruneExpiredNoticeBoardQuests(nextState, areaId, new Set(activeQuestIds));
  const nextColony = ensureColonyState(nextState);
  const boardRecord: NoticeBoardState = {
    areaId,
    lastRefreshCycle: cycle,
    activeQuestIds
  };

  return {
    state: {
      ...nextState,
      colonyState: {
        ...nextColony,
        noticeBoards: {
          ...nextColony.noticeBoards,
          [areaId]: boardRecord
        }
      }
    },
    questIds: activeQuestIds
  };
}

/**
 * Executes a civic work shift, street performance skill check, or item delivery turn-in for an active
 * notice-board job via `RulesetContract.getActorSkillModifier` and shared `rng`.
 */
export function executeCivicShiftOrPerformance(
  state: GameState,
  actorId: EntityId,
  questId: string
): { readonly state: GameState; readonly success: boolean; readonly message: string } {
  const questLog = getComponent(state, actorId, ComponentType.QuestLog) as QuestLogComponent | undefined;
  const qState = questLog?.quests[questId];
  const questDef = getQuestDef(state, questId);
  if (!questLog || !qState || qState.status !== 'active' || !questDef) {
    return { state, success: false, message: 'No active civic job found.' };
  }

  const pendingObj = questDef.objectives.find((o) => (qState.objectiveProgress[o.id] ?? 0) < o.requiredAmount);
  if (!pendingObj) {
    return { state, success: false, message: 'All objectives for this job are already complete.' };
  }

  const civicExecutor = PROCEDURAL_OBJECTIVE_UNITS[pendingObj.type].executeCivicAction;
  if (!civicExecutor) {
    return {
      state,
      success: false,
      message: `Objective type "${pendingObj.type}" cannot be completed at the civic notice board.`
    };
  }
  return civicExecutor(state, actorId, questDef, qState, pendingObj);
}
