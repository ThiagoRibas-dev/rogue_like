import { z } from 'zod';
import { zColor, zRef, zTagArray } from '../editor_metadata.types.ts';

/** Canonical macro season enum used by declarative crop windows. */
export const CropSeasonEnum = z.enum(['spring', 'summer', 'autumn', 'winter']);

/** Inferred crop season literal type. */
export type CropSeason = z.infer<typeof CropSeasonEnum>;

/** Declarative commerce skill requirement inside a settlement policy economy override (`M219`). */
export const SettlementCommerceSkillRequirementSchema = z.object({
  skillId: z.string().min(1),
  weight: z.number().nonnegative().default(1),
  bonusPerPoint: z.number().nonnegative().optional()
});
/** Inferred commerce skill requirement entry. */
export type SettlementCommerceSkillRequirement = z.infer<typeof SettlementCommerceSkillRequirementSchema>;

/** Declarative economic tuning overrides on a `SettlementPolicyDefinition` (`M219`). */
export const SettlementPolicyEconomyOverrideSchema = z.object({
  taxRateBaseUnitsPerRank: z.number().int().nonnegative().optional(),
  taxCycleDays: z.number().int().positive().optional(),
  taxDelinquencyCycleThreshold: z.number().int().positive().optional(),
  taxDelinquencyStandingPenalty: z.number().int().optional(),
  shopStockRetailMarkup: z.number().positive().optional(),
  shopStockDailySalesPerKeeper: z.number().int().positive().optional(),
  shopkeeperBaseDailyRevenueUnits: z.number().int().nonnegative().optional(),
  innkeeperBaseBedRevenueUnits: z.number().int().nonnegative().optional(),
  commerceSkillRequirements: z.array(SettlementCommerceSkillRequirementSchema).optional()
});
/** Inferred settlement policy economy override configuration. */
export type SettlementPolicyEconomyOverride = z.infer<typeof SettlementPolicyEconomyOverrideSchema>;

/** Declarative settlement policy schema (`policies.json`). */
export const SettlementPolicyDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(''),
  minSettlementRank: z.number().int().min(1).default(1),
  fertilityCapBonus: z.number().default(0),
  cropGrowthMultiplier: z.number().positive().default(1),
  weedGrowthMultiplier: z.number().nonnegative().default(1),
  livestockYieldMultiplier: z.number().positive().default(1),
  workRateBonus: z.number().default(0),
  tourismAppealBonus: z.number().default(0),
  taxRateMultiplier: z.number().nonnegative().default(1),
  upkeepBaseUnitsPerDay: z.number().int().nonnegative().default(0),
  delegateFarming: z.boolean().default(false),
  openForBusiness: z.boolean().default(false),
  autoShipping: z.boolean().default(false),
  autoTaxPayment: z.boolean().default(false),
  ignoreSeasonPenalty: z.boolean().default(false),
  economy: SettlementPolicyEconomyOverrideSchema.optional()
});

/** Inferred declarative settlement policy definition. */
export type SettlementPolicyDefinition = z.infer<typeof SettlementPolicyDefinitionSchema>;

/** Declarative crop species schema (`crops.json`). */
export const CropDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  seedItemId: zRef('item', { inlineCreateTarget: 'item', workbenchGroup: 'settlement_workbench' }).min(1),
  harvestItemId: zRef('item', { inlineCreateTarget: 'item', workbenchGroup: 'settlement_workbench' }).min(1),
  fertilityCost: z.number().nonnegative().default(1),
  growthTurns: z.number().int().positive().default(240),
  preferredSeasons: z.array(CropSeasonEnum).default(['spring', 'summer']),
  waterNeed: z.number().min(0).max(1).default(0.5),
  regrows: z.boolean().default(false),
  regrowTurns: z.number().int().positive().optional(),
  baseYield: z.number().int().positive().default(1),
  weedChance: z.number().min(0).max(1).default(0.1),
  strainMutationChance: z.number().min(0).max(1).default(0.15),
  requiresSunlight: z.boolean().default(true),
  glyph: z.string().length(1).default('*'),
  fg: zColor().default('#4ade80'),
  tags: zTagArray({ workbenchGroup: 'settlement_workbench' }).default([])
});

/** Inferred declarative crop definition. */
export type CropDefinition = z.infer<typeof CropDefinitionSchema>;

/** Canonical husbandry harvest/care verbs supported by livestock yield profiles. */
export const HusbandryYieldVerbEnum = z.enum(['milk', 'shear', 'collect_egg']);

/** Open husbandry yield verb identifier (canonical defaults + Tier 3 `husbandryVerbs`). */
export type HusbandryYieldVerb = string;

/** Single periodic product definition on an actor's declarative `husbandryProfile`. */
export const HusbandryYieldSchema = z.object({
  verb: z.string().min(1),
  itemId: zRef('item', { inlineCreateTarget: 'item', workbenchGroup: 'settlement_workbench' }).min(1),
  intervalTurns: z.number().int().positive().default(400),
  baseCount: z.number().int().positive().default(1),
  requiresFed: z.boolean().default(true),
  requiredSelfTagsAll: zTagArray().optional(),
  requiredSelfTagsNone: zTagArray().optional()
});

/** Inferred single livestock product entry. */
export type HusbandryYieldDefinition = z.infer<typeof HusbandryYieldSchema>;

/** Declarative livestock husbandry profile attached to standard Actor templates (`Rule #18`). */
export const HusbandryProfileSchema = z.object({
  speciesTag: zRef('tag').min(1),
  feedTags: zTagArray().default(['food:feed']),
  feedIntervalTurns: z.number().int().positive().default(300),
  forageConsumptionPerDay: z.number().nonnegative().default(1),
  yields: z.array(HusbandryYieldSchema).default([])
});

/** Inferred declarative livestock husbandry profile. */
export type HusbandryProfile = z.infer<typeof HusbandryProfileSchema>;
