/**
 * @file Declarative schemas and pure DTO interfaces for Milestone 213:
 * Personal Ambitions (`ambitions.json`), Universal Item Legacy / Heirloom scaling,
 * Heir Succession candidates, and Declarative Campaign Endings (`end_conditions.json`)
 * with AwSW-style conditional Epilogue Fragments and `LegacySummaryDTO`.
 */

import { z } from 'zod';
import { zRef } from './editor_metadata.types.ts';
import type { EntityId } from './game-state.types.ts';
import { ConditionPredicateSchema } from './trigger.types.ts';

/** Canonical thematic category for a personal ambition in `ambitions.json`. */
export const AmbitionCategorySchema = z.enum([
  'martial',
  'homestead',
  'family',
  'wealth',
  'renown',
  'faith',
  'craft',
  'discovery',
  'heirloom',
  'mastery',
  'custom'
]);
/** Inferred type for an ambition category. */
export type AmbitionCategory = z.infer<typeof AmbitionCategorySchema>;

/**
 * Declarative definition for a player or NPC personal ambition (`ambitions.json`).
 * Supports both starter ambitions (`availableAtCreation: true`) and experiential discovery
 * via `unlockConditions` or the `unlock_ambition` trigger/dialogue consequence.
 */
export const AmbitionDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  category: AmbitionCategorySchema.default('custom'),
  availableAtCreation: z.boolean().default(true),
  repeatable: z.boolean().default(false),
  unlockConditions: z.array(ConditionPredicateSchema).default([]),
  completionConditions: z.array(ConditionPredicateSchema).min(1),
  failureConditions: z.array(ConditionPredicateSchema).default([]),
  rewardMoodDelta: z.number().int().optional(),
  onCompleteThoughtSlot: zRef('thought').min(1).optional(),
  onFailThoughtSlot: zRef('thought').min(1).optional(),
  onCompleteFacts: z.array(z.string().min(1)).default([]),
  epilogueText: z.string().min(1).optional(),
  linkedEndConditionId: zRef('endCondition', { inlineCreateTarget: 'endCondition' }).min(1).optional()
});
/** Inferred type for an authored ambition definition. */
export type AmbitionDefinition = z.infer<typeof AmbitionDefinitionSchema>;

/**
 * Conditional AwSW-style epilogue card evaluated via `evaluateCondition` when a campaign ending triggers (`§O.5`).
 */
export const EpilogueFragmentSchema = z.object({
  id: z.string().min(1),
  heading: z.string().min(1).optional(),
  body: z.string().min(1),
  priority: z.number().int().default(0),
  conditions: z.array(ConditionPredicateSchema).default([])
});
/** Inferred type for a conditional epilogue fragment definition. */
export type EpilogueFragment = z.infer<typeof EpilogueFragmentSchema>;

/** Classification of a declarative campaign end condition (`victory`, `defeat`, or `retire`). */
export const EndConditionKindSchema = z.enum(['victory', 'defeat', 'retire']);
/** Inferred type for an end condition kind. */
export type EndConditionKind = z.infer<typeof EndConditionKindSchema>;

/** Banner tone for `CampaignEndingModal.tsx`. */
export const EndConditionBannerToneSchema = z.enum(['gold', 'emerald', 'crimson', 'good', 'bad', 'info']);
/** Inferred type for an ending banner tone. */
export type EndConditionBannerTone = z.infer<typeof EndConditionBannerToneSchema>;

/**
 * Declarative campaign end-state definition (`end_conditions.json`, `§G`, `§M.4`).
 */
export const EndConditionDefinitionSchema = z.object({
  id: z.string().min(1),
  kind: EndConditionKindSchema,
  title: z.string().min(1),
  subtitle: z.string().optional(),
  summaryText: z.string().min(1),
  bannerTone: EndConditionBannerToneSchema.optional(),
  priority: z.number().int().default(0),
  allowContinueAfter: z.boolean().default(false),
  allowHeirSuccession: z.boolean().default(true),
  repeatable: z.boolean().default(false),
  manualOnly: z.boolean().default(false),
  conditions: z.array(ConditionPredicateSchema).default([]),
  epilogueFragments: z.array(EpilogueFragmentSchema).default([])
});
/** Inferred type for a declarative campaign end-condition definition. */
export type EndConditionDefinition = z.infer<typeof EndConditionDefinitionSchema>;

/**
 * Declarative tier rule for generational heirloom scaling (`rules.lifeSim.heirloomScaling.tiers`).
 */
export const HeirloomTierRuleSchema = z
  .object({
    tierId: z.string().min(1),
    label: z.string().min(1),
    minGeneration: z.number().int().min(1).default(1),
    minFame: z.number().int().nonnegative().default(0),
    bonusMagnitude: z.number().int().nonnegative().default(0),
    bonusType: z.string().min(1).default('sacred'),
    targetStats: z.array(z.string().min(1)).default(['attack_bonus', 'damage_bonus']),
    emitRumor: z.boolean().default(false)
  })
  .strict();
/** Inferred type for a generational heirloom scaling tier rule. */
export type HeirloomTierRule = z.infer<typeof HeirloomTierRuleSchema>;

/**
 * Campaign-level configuration for generational heirloom scaling, fame accumulation, and rumor propagation.
 */
export const HeirloomScalingConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
    maxDesignatedPerHousehold: z.number().int().positive().default(3),
    famePerGeneration: z.number().int().nonnegative().default(25),
    famePerNotableDeed: z.number().int().nonnegative().default(15),
    tiers: z.array(HeirloomTierRuleSchema).optional()
  })
  .strict();
/** Inferred type for campaign heirloom scaling configuration. */
export type HeirloomScalingConfig = z.infer<typeof HeirloomScalingConfigSchema>;

/**
 * Compact, JSON-serializable historical snapshot of a previous protagonist generation stored in `GameState.lineageHistory`.
 */
export interface LegacyLineageEntry {
  readonly generationIndex: number;
  readonly entityId: EntityId;
  readonly displayName: string;
  readonly level: number;
  readonly fate: 'fallen' | 'retired';
  readonly causeOfDeath?: string | undefined;
  readonly endTurn: number;
  readonly completedAmbitionIds: ReadonlyArray<string>;
}

/**
 * Candidate successor projected by `listEligibleSuccessors` across active and dormant areas.
 */
export interface SuccessorCandidateDTO {
  readonly entityId: EntityId;
  readonly displayName: string;
  readonly relationshipLabel: string;
  readonly areaId: string;
  readonly stageId: string;
  readonly ageYears?: number | undefined;
  readonly level: number;
  readonly isDesignatedHeir: boolean;
}

/**
 * Evaluated AwSW-style epilogue card whose conditions matched at ending evaluation time.
 */
export interface ResolvedEpilogueFragment {
  readonly id: string;
  readonly heading?: string | undefined;
  readonly body: string;
  readonly priority: number;
}

/**
 * Summary card for a completed or active personal ambition inside `LegacySummaryDTO`.
 */
export interface LegacyAmbitionSummaryEntry {
  readonly id: string;
  readonly name: string;
  readonly category: AmbitionCategory;
  readonly status: 'completed' | 'active';
  readonly epilogueText?: string | undefined;
}

/**
 * Summary card for a storied item legacy or family heirloom inside `LegacySummaryDTO`.
 */
export interface LegacyItemSummaryEntry {
  readonly itemEntityId: EntityId;
  readonly itemName: string;
  readonly founderName: string;
  readonly generationCount: number;
  readonly fameScore: number;
  readonly activeTierId: string;
  readonly activeTierLabel: string;
  readonly isDesignatedHeirloom: boolean;
  readonly lineageOwnerNames: ReadonlyArray<string>;
  readonly notableDeeds: ReadonlyArray<string>;
  readonly omenText?: string | undefined;
}

/**
 * Summary entry for a surviving social bond (spouse, child, companion, rival) surfaced in `LegacySummaryDTO`.
 */
export interface LegacyBondSummaryEntry {
  readonly targetEntityId: EntityId;
  readonly targetName: string;
  readonly bondKind: string;
  readonly strength: number;
  readonly isAlive: boolean;
}

/**
 * Compact, JSON-serializable trigger record persisted on `GameState.activeCampaignEnding`
 * while `uiMode === UIMode.CampaignEnding`.
 */
export interface ActiveCampaignEndingState {
  readonly endConditionId: string;
  readonly kind: EndConditionKind;
  readonly triggeredTurn: number;
  readonly protagonistEntityId: EntityId;
}

/**
 * Live-projected, ruleset-agnostic campaign legacy chronicle (`§M.4`) rendered by `CampaignEndingModal.tsx`
 * and inspectable from the Homestead Legacy tab.
 */
export interface LegacySummaryDTO {
  readonly endConditionId: string;
  readonly kind: EndConditionKind;
  readonly title: string;
  readonly subtitle: string;
  readonly summaryText: string;
  readonly bannerTone: EndConditionBannerTone;
  readonly playerEntityId: EntityId;
  readonly playerName: string;
  readonly playerLevel: number;
  readonly causeOfDeath?: string | undefined;
  readonly generationNumber: number;
  readonly totalTurns: number;
  readonly totalDaysElapsed: number;
  readonly totalYearsElapsed: number;
  readonly householdName?: string | undefined;
  readonly householdTreasuryCopper?: number | undefined;
  readonly homesteadName?: string | undefined;
  readonly homesteadRank?: number | undefined;
  readonly fame: number;
  readonly infamy: number;
  readonly wanted: number;
  readonly deityName?: string | undefined;
  readonly deityFavor?: number | undefined;
  readonly completedAmbitions: ReadonlyArray<LegacyAmbitionSummaryEntry>;
  readonly activeAmbitions: ReadonlyArray<LegacyAmbitionSummaryEntry>;
  readonly legacyItems: ReadonlyArray<LegacyItemSummaryEntry>;
  readonly notableBonds: ReadonlyArray<LegacyBondSummaryEntry>;
  readonly epilogueFragments: ReadonlyArray<ResolvedEpilogueFragment>;
  readonly lineageHistory: ReadonlyArray<LegacyLineageEntry>;
  readonly rulesetSummaryLines: ReadonlyArray<string>;
  readonly eligibleSuccessors: ReadonlyArray<SuccessorCandidateDTO>;
  readonly canContinueCurrentCharacter: boolean;
  readonly canSucceedToHeir: boolean;
}
