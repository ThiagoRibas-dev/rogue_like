import { z } from 'zod';
import {
  DEFAULT_GARRISON_RATIO,
  DEFAULT_HIGHEST_LEVEL_ROLL_COUNT,
  DEFAULT_MILITIA_RATIO,
  DEFAULT_NON_ADULT_MULTIPLIER,
  DEFAULT_READY_CASH_FORMULA_DIVISOR,
  PERCENT_SCALE,
  WILD_DEFAULT_INITIAL_FILL_RATIO,
  WILD_DEFAULT_MIN_RECOVERY_FLOOR,
  WILD_DEFAULT_NATURAL_GROWTH_RATE,
  WILD_DEFAULT_PREDATION_RATE,
  WILD_DEFAULT_SETTLEMENT_PRESSURE_WEIGHT,
  WildTrophicRoleKind
} from '../../constants/macro_world.constants.ts';
import { zRef, zTagArray } from '../editor_metadata.types.ts';
import { ExclusivityClauseSchema } from './social.ts';

/**
 * Optional conditional bonus-roll rule applied when rolling a settlement's Table 5–3
 * highest-level local roster (e.g., DMG p. 139 5% +10 bonus for rangers/druids in thorps/hamlets).
 */
export const BonusClassRollRuleSchema = z.object({
  id: z.string().min(1),
  chancePercent: z.number().min(0).max(PERCENT_SCALE),
  bonusModifier: z.number().int(),
  eligibleClassIds: z.array(z.string().min(1)).min(1)
});
/** Inferred type for a declarative settlement bonus-roll rule. */
export type BonusClassRollRule = z.infer<typeof BonusClassRollRuleSchema>;

/**
 * Declarative settlement size tier (DMG Table 5–2 or modded equivalent) defining adult population bounds,
 * trade GP limits in active currency base units, ready-cash formula divisors, garrison ratios, and class roll counts.
 */
export const SettlementCategoryDefinitionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  minAdultPopulation: z.number().int().nonnegative(),
  maxAdultPopulation: z.number().int().positive(),
  sizeRank: z.number().int().nonnegative().optional(),
  nonAdultMultiplier: z.number().min(1).max(3).default(DEFAULT_NON_ADULT_MULTIPLIER),
  gpLimitInBaseUnits: z.number().int().nonnegative(),
  readyCashFormulaDivisor: z.number().positive().default(DEFAULT_READY_CASH_FORMULA_DIVISOR),
  garrisonRatio: z.number().min(0).max(1).default(DEFAULT_GARRISON_RATIO),
  militiaRatio: z.number().min(0).max(1).default(DEFAULT_MILITIA_RATIO),
  communityModifier: z.number().int(),
  highestLevelRollCount: z.number().int().positive().default(DEFAULT_HIGHEST_LEVEL_ROLL_COUNT),
  bonusRollRules: z.array(BonusClassRollRuleSchema).optional(),
  eligibleSiteArchetypes: z.array(z.string().min(1)).optional()
});
/** Inferred type for a declarative settlement category definition. */
export type SettlementCategoryDefinition = z.infer<typeof SettlementCategoryDefinitionSchema>;

/**
 * Declarative cultural/demographic profile governing a settlement's species mix, life-stage weights,
 * occupation proportions, DMG Table 5–3 class-level dice expressions, default exclusivity norms, and taboos.
 */
export const DemographicProfileDefinitionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  speciesWeights: z.record(z.string().min(1), z.number().nonnegative()),
  stageWeights: z.record(z.string().min(1), z.number().nonnegative()).optional(),
  occupationWeights: z.record(zRef('occupation').min(1), z.number().nonnegative()),
  highestLevelNpcTable: z.record(z.string().min(1), z.string().min(1)),
  defaultExclusivityClauses: z.array(ExclusivityClauseSchema).default([]),
  culturalTabooTags: zTagArray({ workbenchGroup: 'settlement_workbench' }).default([]),
  eligibleSiteArchetypes: z.array(z.string().min(1)).optional(),
  cohortTemplateByOccupation: z
    .record(
      zRef('occupation').min(1),
      zRef('entity', { inlineCreateTarget: 'entity', workbenchGroup: 'settlement_workbench' }).min(1)
    )
    .optional(),
  fallbackTemplateId: zRef('entity', { inlineCreateTarget: 'entity', workbenchGroup: 'settlement_workbench' })
    .min(1)
    .optional()
});
/** Inferred type for a declarative cultural demographic profile. */
export type DemographicProfileDefinition = z.infer<typeof DemographicProfileDefinitionSchema>;

/** Trophic role of a wild species within clamped regional Ring-2 ecology buckets. */
export const WildTrophicRoleSchema = z.enum([
  WildTrophicRoleKind.Prey,
  WildTrophicRoleKind.Predator,
  WildTrophicRoleKind.Scavenger
]);
/** Inferred type for a wild trophic role. */
export type WildTrophicRole = z.infer<typeof WildTrophicRoleSchema>;

/**
 * Declarative biome wildlife ecology rule seeding and advancing regional `WildPopulationBucket` records
 * inside Ring-2 simulation without hardcoded species IDs.
 */
export const WildEcologyRuleSchema = z.object({
  id: z.string().min(1),
  speciesId: z.string().min(1),
  trophicRole: WildTrophicRoleSchema,
  biomes: z.array(z.string().min(1)).min(1),
  baseCarryingCapacity: z.number().int().positive(),
  initialFillRatio: z.number().min(0).max(1).default(WILD_DEFAULT_INITIAL_FILL_RATIO),
  naturalGrowthRate: z.number().min(0).max(1).default(WILD_DEFAULT_NATURAL_GROWTH_RATE),
  predationRate: z.number().min(0).max(1).default(WILD_DEFAULT_PREDATION_RATE),
  preySpeciesIds: z.array(z.string().min(1)).default([]),
  minRecoveryFloor: z.number().int().nonnegative().default(WILD_DEFAULT_MIN_RECOVERY_FLOOR),
  settlementPressureWeight: z.number().min(0).max(1).default(WILD_DEFAULT_SETTLEMENT_PRESSURE_WEIGHT)
});
/** Inferred type for a declarative regional wild ecology rule. */
export type WildEcologyRule = z.infer<typeof WildEcologyRuleSchema>;
