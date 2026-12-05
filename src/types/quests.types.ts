import { z } from 'zod';
import { withEditorMeta, zRef } from './editor_metadata.types.ts';

/** Canonical civic notice-board job category identifiers. */
export const CivicJobCategoryEnum = z.enum([
  'delivery',
  'farmhand',
  'harvest',
  'tavern_shift',
  'escort',
  'street_performance'
]);

/** Inferred civic notice-board job category type. */
export type CivicJobCategory = z.infer<typeof CivicJobCategoryEnum>;

/** Zod schema for quest objective parameters. */
export const QuestObjectiveSchema = z.object({
  id: z.string(),
  description: z.string(),
  type: z.enum([
    'kill',
    'gather',
    'explore',
    'interact',
    'talk',
    'deliver',
    'work_shift',
    'escort',
    'skill_performance'
  ]),
  targetId: z.string(), // ID of the monster, item, area, shift kind, or interactable
  requiredAmount: z.number().int().default(1)
});

/** Inferred type representing a single objective of a quest. */
export type QuestObjective = z.infer<typeof QuestObjectiveSchema>;

/** Zod schema representing rewards granted upon quest completion. */
export const QuestRewardSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('item'),
    itemId: zRef('item', { inlineCreateTarget: 'item' }),
    amount: z.number().int().optional()
  }),
  z.object({ type: z.literal('xp'), amount: z.number().int().optional() }),
  z.object({ type: z.literal('standing'), factionId: zRef('faction'), amount: z.number().int().optional() }),
  z.object({ type: z.literal('currency'), amount: z.number().int().nonnegative() }),
  z.object({ type: z.literal('fame'), amount: z.number().int() }),
  z.object({ type: z.literal('event'), eventType: zRef('eventType') })
]);

/** Inferred type for a quest reward. */
export type QuestReward = z.infer<typeof QuestRewardSchema>;

/** Zod schema outlining the complete structure of a quest definition. */
export const QuestSchema = withEditorMeta(
  z.object({
    id: z.string(),
    title: z.string(),
    description: z.string(),
    objectives: z.array(QuestObjectiveSchema),
    logicalOperator: z.enum(['AND', 'OR']).default('AND').optional(),
    rewards: z.array(QuestRewardSchema).optional(),
    isHidden: z.boolean().optional(), // If true, doesn't show in the main journal initially
    autoComplete: z.boolean().optional(), // If true, finishes instantly when objectives are met
    nextQuestId: zRef('quest', { inlineCreateTarget: 'quest' }).optional(), // Optional follow-up quest to grant upon completion
    repeatable: z.boolean().optional(),
    boardCategory: CivicJobCategoryEnum.optional(),
    boardAreaId: zRef('area', { inlineCreateTarget: 'area' }).optional(),
    skillId: zRef('skill').optional(),
    skillDc: z.number().int().optional(),
    workShiftTurns: z.number().int().positive().optional()
  }),
  { widgetHint: 'quest_graph', workbenchGroup: 'narrative_workbench' }
);

/** Inferred type for a quest definition. */
export type Quest = z.infer<typeof QuestSchema>;
