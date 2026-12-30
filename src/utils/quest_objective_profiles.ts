/**
 * @file Single-point metadata profile table for `QuestObjective['type']` (`M254e.2`).
 * Placed in `src/utils/` so both `src/systems/` and `src/editor/` import downward cleanly with zero cycles.
 */

import type { QuestObjective } from '../types/quests.types.ts';

/** Canonical union of quest objective types. */
export type QuestObjectiveType = QuestObjective['type'];

/** Reference target domain for a quest objective's `targetId`. */
export type QuestObjectiveTargetKind = 'entity' | 'item' | 'area' | 'abstract';

/** Orthogonal metadata traits for a `QuestObjectiveType`. */
export interface QuestObjectiveProfile {
  readonly type: QuestObjectiveType;
  readonly targetKind: QuestObjectiveTargetKind;
  readonly warnIfItemMissingFromLootTable: boolean;
  readonly singleTargetProceduralAmount: boolean;
  readonly canExecuteAtNoticeBoard: boolean;
  readonly noticeBoardActionLabel?: string | undefined;
  readonly noticeBoardActionPriority: number;
  readonly protectsCohortActor: boolean;
}

/** Exhaustive metadata profile table keyed by `QuestObjectiveType`. */
export const QUEST_OBJECTIVE_PROFILES: Readonly<Record<QuestObjectiveType, QuestObjectiveProfile>> = {
  kill: {
    type: 'kill',
    targetKind: 'entity',
    warnIfItemMissingFromLootTable: false,
    singleTargetProceduralAmount: false,
    canExecuteAtNoticeBoard: false,
    noticeBoardActionPriority: 0,
    protectsCohortActor: true
  },
  gather: {
    type: 'gather',
    targetKind: 'item',
    warnIfItemMissingFromLootTable: true,
    singleTargetProceduralAmount: false,
    canExecuteAtNoticeBoard: false,
    noticeBoardActionPriority: 0,
    protectsCohortActor: false
  },
  explore: {
    type: 'explore',
    targetKind: 'area',
    warnIfItemMissingFromLootTable: false,
    singleTargetProceduralAmount: true,
    canExecuteAtNoticeBoard: false,
    noticeBoardActionPriority: 0,
    protectsCohortActor: false
  },
  interact: {
    type: 'interact',
    targetKind: 'entity',
    warnIfItemMissingFromLootTable: false,
    singleTargetProceduralAmount: false,
    canExecuteAtNoticeBoard: false,
    noticeBoardActionPriority: 0,
    protectsCohortActor: true
  },
  talk: {
    type: 'talk',
    targetKind: 'entity',
    warnIfItemMissingFromLootTable: false,
    singleTargetProceduralAmount: false,
    canExecuteAtNoticeBoard: false,
    noticeBoardActionPriority: 0,
    protectsCohortActor: true
  },
  deliver: {
    type: 'deliver',
    targetKind: 'item',
    warnIfItemMissingFromLootTable: false,
    singleTargetProceduralAmount: false,
    canExecuteAtNoticeBoard: true,
    noticeBoardActionLabel: 'Deliver',
    noticeBoardActionPriority: 3,
    protectsCohortActor: false
  },
  work_shift: {
    type: 'work_shift',
    targetKind: 'abstract',
    warnIfItemMissingFromLootTable: false,
    singleTargetProceduralAmount: true,
    canExecuteAtNoticeBoard: true,
    noticeBoardActionLabel: 'Work Shift',
    noticeBoardActionPriority: 1,
    protectsCohortActor: false
  },
  escort: {
    type: 'escort',
    targetKind: 'entity',
    warnIfItemMissingFromLootTable: false,
    singleTargetProceduralAmount: false,
    canExecuteAtNoticeBoard: false,
    noticeBoardActionPriority: 0,
    protectsCohortActor: true
  },
  skill_performance: {
    type: 'skill_performance',
    targetKind: 'abstract',
    warnIfItemMissingFromLootTable: false,
    singleTargetProceduralAmount: true,
    canExecuteAtNoticeBoard: true,
    noticeBoardActionLabel: 'Perform',
    noticeBoardActionPriority: 2,
    protectsCohortActor: false
  }
};

/**
 * Resolves the metadata profile for a `QuestObjectiveType`.
 *
 * @param type Quest objective type.
 * @returns Matching `QuestObjectiveProfile`.
 */
export function resolveQuestObjectiveBehaviorProfile(type: QuestObjectiveType): QuestObjectiveProfile {
  return QUEST_OBJECTIVE_PROFILES[type];
}

/**
 * Resolves the highest-priority notice-board action label for a list of pending quest objectives,
 * or `undefined` if none of the objectives are executable directly at a civic notice board.
 *
 * @param objectiveTypes Active pending objective types.
 * @returns Action button label (`'Deliver'`, `'Perform'`, `'Work Shift'`) or `undefined`.
 */
export function resolveNoticeBoardActionLabel(objectiveTypes: ReadonlyArray<QuestObjectiveType>): string | undefined {
  let bestProfile: QuestObjectiveProfile | undefined;
  for (const type of objectiveTypes) {
    const profile = QUEST_OBJECTIVE_PROFILES[type];
    if (!profile.canExecuteAtNoticeBoard) continue;
    if (!bestProfile || profile.noticeBoardActionPriority > bestProfile.noticeBoardActionPriority) {
      bestProfile = profile;
    }
  }
  return bestProfile?.noticeBoardActionLabel;
}
