import { z } from 'zod';
import { FriendlyFirePolicy } from '../../constants/friendly_fire.constants.ts';
import { CampaignFeatureFlag } from '../../constants/macro_world.constants.ts';
import { WorkRateRoundingMode } from '../../constants/personality.constants.ts';
import { WeekdayKind } from '../../constants/schedule.constants.ts';
import type { ScheduleBlockSpec } from '../components/actor_components.types.ts';
import { HeirloomScalingConfigSchema } from '../ending.types.ts';
import { RulesetIdSchema } from '../ruleset.types.ts';
import { withEditorMeta, zColor, zRef, zRefArray, zTagArray } from '../editor_metadata.types.ts';
import { AreaIlluminationEnum, FieldInteractionRuleSchema, RestPressureConfigSchema } from './world.ts';
import { WildEcologyRuleSchema } from './settlement_demographics.ts';

/**
 * Canonical provenance tag identifying whether content originates from the SRD 3.5e,
 * official non-SRD publications, 2nd-party supplements, 3rd-party OGL releases, or homebrew.
 */
export const ContentSourceOriginSchema = z.enum(['srd', 'non_srd', 'second_party', 'third_party', 'homebrew']);
/** Inferred type for content provenance classification. */
export type ContentSourceOrigin = z.infer<typeof ContentSourceOriginSchema>;

/** Human-readable display labels for each {@link ContentSourceOrigin}. */
export const CONTENT_SOURCE_ORIGIN_LABELS: Readonly<Record<ContentSourceOrigin, string>> = {
  srd: 'SRD 3.5e',
  non_srd: 'Non-SRD Official',
  second_party: '2nd Party',
  third_party: '3rd Party',
  homebrew: 'Homebrew'
};

/**
 * Formats a content provenance identifier into a human-readable badge label.
 *
 * @param origin Optional provenance identifier (defaults to `'srd'`).
 * @returns Human-readable badge label.
 */
export function formatContentSourceOrigin(origin?: ContentSourceOrigin): string {
  return CONTENT_SOURCE_ORIGIN_LABELS[origin ?? 'srd'];
}

/** Zod schema declaring optional campaign feature capability flags for menu badge projection. */
export const CampaignManifestFeaturesSchema = z
  .object({
    [CampaignFeatureFlag.LifeSim]: z.boolean().optional(),
    [CampaignFeatureFlag.Schedules]: z.boolean().optional(),
    [CampaignFeatureFlag.Ecology]: z.boolean().optional()
  })
  .strict();
/** Inferred type for campaign manifest capability flags. */
export type CampaignManifestFeatures = z.infer<typeof CampaignManifestFeaturesSchema>;

/** Zod schema for the campaign manifest. */
export const CampaignManifestSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1),
  description: z.string(),
  version: z.string(),
  author: z.string().default('Unknown'),
  tags: zTagArray().default([]),
  schemaVersion: z.number().int().nonnegative().default(0),
  rulesetId: RulesetIdSchema.default('classic'),
  baseCampaignId: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .optional()
    .describe('Optional Base Campaign ID inherited under a layered mod patch'),
  deletedRecords: z
    .record(z.string(), z.array(z.string().min(1)))
    .optional()
    .describe('Explicit per-category record ID tombstones deleted from the base campaign'),
  features: CampaignManifestFeaturesSchema.optional()
});
/** Inferred type for the campaign manifest. */
export type CampaignManifest = z.infer<typeof CampaignManifestSchema>;

/** Zod schema for campaign registry entry metadata. */
export const CampaignRegistryEntrySchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  version: z.string(),
  mapSize: z.string(),
  startingAreaId: z.string(),
  source: z.enum(['builtin', 'installed', 'editor']).default('builtin'),
  author: z.string().default('Unknown'),
  rulesetId: RulesetIdSchema.default('classic'),
  baseCampaignId: z.string().optional(),
  features: CampaignManifestFeaturesSchema.optional()
});
/** Inferred type for a campaign registry entry. */
export type CampaignRegistryEntry = z.infer<typeof CampaignRegistryEntrySchema>;

/** Zod schema for the campaign registry. */
export const CampaignRegistrySchema = z.object({
  campaigns: z.array(CampaignRegistryEntrySchema)
});
/** Inferred type for the campaign registry. */
export type CampaignRegistry = z.infer<typeof CampaignRegistrySchema>;

/** Zod schema for level advancement thresholds and stat upgrades. */
export const AdvancementLevelSchema = z.object({
  level: z.number().int().positive(),
  requiredXp: z.number().int().nonnegative(),
  hpGain: z.number().int().nonnegative(),
  attackGain: z.number().int().nonnegative(),
  defenseGain: z.number().int().nonnegative()
});
/** Inferred type for level advancement requirements. */
export type AdvancementLevel = z.infer<typeof AdvancementLevelSchema>;

/** Zod schema for a single diurnal phase in `rules.worldClock`. */
export const DayPhaseSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  startHour: z.number().int().min(0).max(23),
  skyIllumination: AreaIlluminationEnum,
  isNaturalSunlight: z.boolean()
});
/** Inferred type for a diurnal clock phase entry. */
export type DayPhaseConfig = z.infer<typeof DayPhaseSchema>;

/** Zod schema for campaign-wide diurnal clock and time-wait configuration. */
export const WorldClockConfigSchema = z.object({
  secondsPerGlobalTurn: z.number().int().positive().default(6),
  startHour: z.number().int().min(0).max(23).default(8),
  hoursPerDay: z.number().int().positive().default(24),
  turnUnitShort: z.string().min(1).optional(),
  turnUnitSingular: z.string().min(1).optional(),
  turnUnitPlural: z.string().min(1).optional(),
  waitTargets: z.array(z.string()).default(['dawn', 'night']),
  phases: z.array(DayPhaseSchema).min(1)
});
/** Inferred type for campaign World Clock configuration. */
export type WorldClockConfig = z.infer<typeof WorldClockConfigSchema>;

/** Zod schema for a single monetary denomination (e.g. copper, silver, gold, platinum). */
export const CurrencyDenominationSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  abbreviation: z.string().min(1),
  baseMultiplier: z.number().int().positive(),
  color: zColor().optional(),
  itemId: zRef('item', { inlineCreateTarget: 'item' }).optional()
});
/** Inferred type for a single currency denomination. */
export type CurrencyDenomination = z.infer<typeof CurrencyDenominationSchema>;

/** Zod schema for campaign-wide base-unit multi-denomination currency configuration. */
export const CurrencyConfigSchema = z.object({
  baseUnitId: zRef('currency').min(1),
  defaultValueDenominationId: zRef('currency').min(1).optional(),
  denominations: z.array(CurrencyDenominationSchema).min(1),
  displayOrder: zRefArray('currency').optional()
});
/** Inferred type for currency configuration. */
export type CurrencyConfig = z.infer<typeof CurrencyConfigSchema>;

/** Declarative equipment wear & repair tool tag category overrides (`M219`). */
export const DurabilityCategoryOverrideSchema = z.object({
  enableFumbleWearChance: z.number().min(0).max(1).optional(),
  enableHardArmorWearChance: z.number().min(0).max(1).optional(),
  enableCritArmorWearChance: z.number().min(0).max(1).optional(),
  ruinedIsRepairable: z.boolean().optional(),
  wearMultiplier: z.number().nonnegative().optional()
});
export type DurabilityCategoryOverride = z.infer<typeof DurabilityCategoryOverrideSchema>;

/** Zod schema for campaign-wide optional equipment wear rules (defaulting to 0% for pure SRD 3.5e). */
export const DurabilityConfigSchema = z.object({
  enableFumbleWearChance: z.number().min(0).max(1).default(0),
  enableHardArmorWearChance: z.number().min(0).max(1).default(0),
  enableCritArmorWearChance: z.number().min(0).max(1).default(0),
  ruinedIsRepairable: z.boolean().default(true),
  categoryOverrides: z.record(z.string(), DurabilityCategoryOverrideSchema).optional(),
  toolTags: z
    .object({
      repair: z.array(z.string().min(1)).optional(),
      hammer: z.array(z.string().min(1)).optional(),
      doorSpike: z.array(z.string().min(1)).optional(),
      reachProbe: z.array(z.string().min(1)).optional()
    })
    .optional()
});
/** Inferred type for campaign equipment durability configuration. */
export type DurabilityConfig = z.infer<typeof DurabilityConfigSchema>;

/** Optional ruleset-consumable equipment adjustments carried directly on a `MaterialDefinition`. */
export const MaterialEquipmentModifiersSchema = z.object({
  armorCategoryShift: z.number().int().min(-2).max(2).optional(),
  maxDexBonusDelta: z.number().int().optional(),
  acpReduction: z.number().int().nonnegative().optional(),
  asfReductionPercent: z.number().int().nonnegative().optional(),
  armorDrByCategory: z
    .object({
      light: z.number().int().nonnegative().optional(),
      medium: z.number().int().nonnegative().optional(),
      heavy: z.number().int().nonnegative().optional()
    })
    .optional(),
  weaponDamagePenalty: z.number().int().nonnegative().optional(),
  countsAsMasterwork: z.boolean().optional()
});
/** Inferred type for optional material equipment modifiers. */
export type MaterialEquipmentModifiers = z.infer<typeof MaterialEquipmentModifiersSchema>;

/** Zod schema defining physical voxel/item material thermal, durability, metallic, and structural properties. */
export const MaterialDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  hardness: z.number().int().nonnegative().default(5),
  thermalConductivity: z.number().min(0).max(1).default(0.35),
  meltTempC: z.number().int().optional(),
  flammable: z.boolean().optional(),
  isMetal: z.boolean().optional(),
  structuralLoadCapacity: z.number().positive().optional(),
  maxSpanTiles: z.number().int().positive().optional(),
  repairToolTags: z.array(z.string().min(1)).optional(),
  durability: z
    .object({
      wearMultiplier: z.number().nonnegative().optional(),
      baseHpMultiplier: z.number().positive().optional(),
      repairable: z.boolean().optional()
    })
    .optional(),
  weightMultiplier: z.number().positive().optional(),
  ignoresHardnessBelow: z.number().int().nonnegative().optional(),
  bypassTags: z.array(z.string().min(1)).optional(),
  aliases: z.array(z.string().min(1)).optional(),
  equipmentModifiers: MaterialEquipmentModifiersSchema.optional(),
  boulderItemId: zRef('item', { inlineCreateTarget: 'item' }).optional(),
  obsidianTileId: zRef('tile', { inlineCreateTarget: 'tile' }).optional()
});
/** Inferred type for a material definition. */
export type MaterialDefinition = z.infer<typeof MaterialDefinitionSchema>;

/** Zod schema defining one ingredient slot for construction blueprints or crafting recipes. */
export const LaborIngredientSchema = z.object({
  itemId: zRef('item', { inlineCreateTarget: 'item' }).optional(),
  tag: zRef('tag').optional(),
  count: z.number().int().positive().default(1)
});
/** Inferred type for a labor ingredient slot. */
export type LaborIngredient = z.infer<typeof LaborIngredientSchema>;

/** Zod schema defining a constructible terrain blueprint. */
export const ConstructionBlueprintSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  targetTileId: zRef('tile', { inlineCreateTarget: 'tile' }).min(1),
  materialId: zRef('material').optional(),
  requiredInputs: z.array(LaborIngredientSchema).default([]),
  workUnits: z.number().int().positive().default(1),
  requiredToolTag: zRef('tag').optional(),
  allowOverOpenAir: z.boolean().optional()
});
/** Inferred type for a construction blueprint. */
export type ConstructionBlueprint = z.infer<typeof ConstructionBlueprintSchema>;

/** Zod schema defining one item output from a workshop crafting recipe. */
export const CraftingRecipeOutputSchema = z.object({
  itemId: zRef('item', { inlineCreateTarget: 'item' }).min(1),
  count: z.number().int().positive().default(1)
});
/** Inferred type for a crafting recipe output. */
export type CraftingRecipeOutput = z.infer<typeof CraftingRecipeOutputSchema>;

/** Zod schema defining a multi-step workshop crafting recipe. */
export const CraftingRecipeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  workshopTag: zRef('tag').min(1),
  requiredInputs: z.array(LaborIngredientSchema).default([]),
  requiredToolTag: zRef('tag').optional(),
  workUnits: z.number().int().positive().default(2),
  outputs: z.array(CraftingRecipeOutputSchema).min(1),
  skillId: zRef('skill').optional()
});
/** Inferred type for a crafting recipe. */
export type CraftingRecipe = z.infer<typeof CraftingRecipeSchema>;

/** Zod schema for declarative threshold-based thought emission triggered by a need value. */
export const NeedThoughtTriggerSchema = z.object({
  comparison: z.enum(['lte', 'gte']),
  threshold: z.number(),
  thoughtSlot: zRef('thought').min(1),
  fallbackSummary: z.string().min(1)
});
/** Inferred type for a need threshold thought trigger. */
export type NeedThoughtTrigger = z.infer<typeof NeedThoughtTriggerSchema>;

/** Zod schema for driver-specific parameters evaluated by `processActorNeedsTick`. */
export const NeedDriverParamsSchema = z.object({
  requiredTag: zRef('tag').optional(),
  proximityRadius: z.number().int().nonnegative().optional(),
  recoveryRate: z.number().optional(),
  decayRate: z.number().optional(),
  idealTempMinC: z.number().optional(),
  idealTempMaxC: z.number().optional(),
  extremeTempLowC: z.number().optional(),
  extremeTempHighC: z.number().optional(),
  extremeTempDrain: z.number().optional(),
  idealRecoveryRate: z.number().optional(),
  injuredHpRatio: z.number().min(0).max(1).optional()
});
/** Inferred type for need driver parameters. */
export type NeedDriverParams = z.infer<typeof NeedDriverParamsSchema>;

/** Zod schema for an open, data-driven actor need definition. */
export const NeedDefinitionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  defaultInitialValue: z.number().min(0).max(100).default(80),
  defaultDecayPerInterval: z.number().nonnegative().default(1),
  enabledByDefault: z.boolean().default(true),
  exemptTagsAny: zTagArray().default([]),
  optInTagsAny: zTagArray().default([]),
  recoveryDriver: z.string().min(1).default('flat_decay'),
  driverParams: NeedDriverParamsSchema.optional(),
  thoughtTriggers: z.array(NeedThoughtTriggerSchema).default([])
});
/** Inferred type for an open need definition. */
export type NeedDefinition = z.infer<typeof NeedDefinitionSchema>;

/** Zod schema configuring per-campaign focus work-rate multipliers and crafting step rounding. */
export const WorkRateConfigSchema = z.object({
  moodTierMultipliers: z.record(z.string(), z.number().positive()).optional(),
  inspirationMultipliers: z.record(z.string(), z.number().positive()).optional(),
  jobAffinityWeight: z.number().nonnegative().optional(),
  criticalNeedPenalty: z.number().nonnegative().optional(),
  minMultiplier: z.number().positive().optional(),
  maxMultiplier: z.number().positive().optional(),
  baseWorkStep: z.number().positive().optional(),
  minStepGain: z.number().positive().optional(),
  stepRoundingMode: z.nativeEnum(WorkRateRoundingMode).optional(),
  jobTypeStepOverrides: z.record(z.string(), z.number().positive()).optional(),
  recipeStepOverrides: z.record(z.string(), z.number().positive()).optional()
});
/** Inferred type for per-campaign work-rate and crafting step configuration. */
export type WorkRateConfig = z.infer<typeof WorkRateConfigSchema>;

/** Zod schema describing tile/entity validation behavior for a spatial designation job type. */
export const DesignationValidationRuleSchema = z.object({
  mode: z.enum(['mineable_tile', 'blueprint_non_solid', 'tile_tags_any', 'entity_component', 'always_true']),
  requiredTileTags: zTagArray().optional(),
  requiredComponent: z.string().optional()
});
/** Inferred type for a designation validation rule. */
export type DesignationValidationRule = z.infer<typeof DesignationValidationRuleSchema>;

/** Zod schema for an open, data-driven colony/settlement labor job type. */
export const JobTypeDefinitionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  behaviorMode: z.enum(['designation', 'haul', 'craft', 'leisure']).default('designation'),
  designationKinds: z.array(z.string().min(1)).default([]),
  applyVerb: z.string().min(1).optional(),
  targetMode: z.enum(['tile', 'entity', 'workshop']).default('tile'),
  validationRule: DesignationValidationRuleSchema.optional(),
  skillId: zRef('skill').optional(),
  requiredToolTag: zRef('tag').optional(),
  defaultPriority: z.number().int().min(0).max(4).default(2),
  enabledByDefault: z.boolean().default(true),
  tags: zTagArray().default([])
});
/** Inferred type for a job type definition. */
export type JobTypeDefinition = z.infer<typeof JobTypeDefinitionSchema>;

/** Zod schema defining one daily/seasonal/weekday/festival schedule block. */
export const ScheduleBlockSchema: z.ZodType<ScheduleBlockSpec> = z.object({
  startHour: z.number().int().min(0),
  endHour: z.number().int().min(0),
  everyHours: z.number().int().positive().optional(),
  dayPhases: z.array(z.string().min(1)).optional(),
  seasons: z.array(z.enum(['spring', 'summer', 'autumn', 'winter'])).optional(),
  weekdays: z.array(z.nativeEnum(WeekdayKind)).optional(),
  festivalOnly: z.boolean().optional(),
  festivalIds: z.array(z.string().min(1)).optional(),
  activityId: z.string().min(1),
  placeTag: zRef('tag').min(1).optional(),
  jobTypeId: zRef('jobType', { inlineCreateTarget: 'jobType' }).min(1).optional(),
  applyVerb: z.string().min(1).optional(),
  priority: z.number().int().optional(),
  weight: z.number().optional(),
  label: z.string().min(1).optional()
});
/** Inferred type for a schedule block entry. */
export type ScheduleBlock = z.infer<typeof ScheduleBlockSchema>;

/** Zod schema for a reusable daily/seasonal actor schedule template in `schedules.json`. */
export const ScheduleTemplateSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  blocks: withEditorMeta(z.array(ScheduleBlockSchema).min(1), {
    widgetHint: 'schedule_24h_strip',
    workbenchGroup: 'npc_workbench'
  })
});
/** Inferred type for a campaign schedule template definition. */
export type ScheduleTemplate = z.infer<typeof ScheduleTemplateSchema>;

/** Zod schema for a declarative calendar festival evaluated by `world_clock.system.ts` & `schedule.system.ts`. */
export const FestivalDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  season: z.enum(['spring', 'summer', 'autumn', 'winter']).optional(),
  dayOfSeason: z.number().int().positive().optional(),
  intervalDays: z.number().int().positive().optional()
});
/** Inferred type for a declarative calendar festival definition. */
export type FestivalDefinition = z.infer<typeof FestivalDefinitionSchema>;

/** Zod schema for an open actor occupation archetype bundling job priorities, hobbies, and tastes. */
export const OccupationDefinitionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  primaryJobTypeId: zRef('jobType', { inlineCreateTarget: 'jobType', workbenchGroup: 'npc_workbench' }).min(1),
  secondaryJobPriorities: z.record(z.string(), z.number().int().min(0).max(4)).default({}),
  defaultHobbyIds: z.array(z.string().min(1)).default([]),
  defaultScheduleTemplateId: zRef('schedule', { inlineCreateTarget: 'schedule', workbenchGroup: 'npc_workbench' })
    .min(1)
    .optional(),
  placeTag: zRef('tag').min(1).optional(),
  preferenceTags: zTagArray({ workbenchGroup: 'npc_workbench' }).default([])
});
/** Inferred type for an occupation definition. */
export type OccupationDefinition = z.infer<typeof OccupationDefinitionSchema>;

/** Zod schema for a declarative situational thought definition in `rules.psychology.thoughtDefinitions`. */
export const ThoughtRuleDefinitionSchema = z.object({
  thoughtId: z.string().min(1),
  moodDelta: z.number().int(),
  stressDelta: z.number().int().optional(),
  durationTurns: z.number().int().positive(),
  maxStacks: z.number().int().positive().optional(),
  summaryTemplate: z.string().min(1).optional()
});
/** Inferred type for a declarative situational thought definition. */
export type ThoughtRuleDefinition = z.infer<typeof ThoughtRuleDefinitionSchema>;

/** Zod schema for optional campaign-level psychology tuning parameters. */
export const PsychologyRulesConfigSchema = z.object({
  needDecayMultipliers: z.record(z.string(), z.number().nonnegative()).optional(),
  moodBreakingThreshold: z.number().int().min(0).max(100).optional(),
  moodInspirationThreshold: z.number().int().min(0).max(100).optional(),
  thoughtDefinitions: z.record(z.string(), ThoughtRuleDefinitionSchema).optional(),
  needDefinitions: z.record(z.string(), NeedDefinitionSchema).optional(),
  facetBindings: z.record(z.string(), z.array(z.string().min(1))).optional(),
  valueTagBindings: z.record(z.string(), z.array(z.string().min(1))).optional(),
  socialTraitModifiers: z.record(z.string(), z.record(z.string(), z.number())).optional()
});
/** Inferred type for psychology configuration. */
export type PsychologyRulesConfig = z.infer<typeof PsychologyRulesConfigSchema>;

/** Zod schema configuring skill circumstance bonuses per qualitative Fame, Infamy, or Wanted tier. */
export const RenownTierSkillBonusSchema = z
  .object({
    diplomacy: z.number().int().default(0),
    gatherInformation: z.number().int().default(0),
    intimidate: z.number().int().default(0)
  })
  .strict();

/** Zod schema configuring campaign-overridable skill modifier tables for Fame, Infamy, and Wanted tiers. */
export const RenownSkillModifierTableSchema = z
  .object({
    fame: z.record(z.string().min(1), RenownTierSkillBonusSchema).optional(),
    infamy: z.record(z.string().min(1), RenownTierSkillBonusSchema).optional(),
    wanted: z.record(z.string().min(1), RenownTierSkillBonusSchema).optional()
  })
  .strict();

/** Zod schema configuring automatic combat/kill faction reputation feedback and hostility thresholds. */
export const ReputationConfigSchema = z.object({
  enabled: z.boolean().default(true),
  attackStandingPenalty: z.number().int().nonnegative().default(5),
  killStandingPenalty: z.number().int().nonnegative().default(25),
  hostileStandingThreshold: z.number().int().max(-1).default(-50),
  friendlyStandingThreshold: z.number().int().min(1).default(50),
  requireWitness: z.boolean().default(true),
  witnessRadiusTiles: z.number().int().positive().default(10),
  penalizeHostileFactions: z.boolean().default(false),
  applyWitnessGrudge: z.boolean().default(true),
  alliedFactionRippleRatio: z.number().min(0).max(1).default(0),
  disguiseAttackSuspicionGain: z.number().int().nonnegative().default(50),
  disguiseKillSuspicionGain: z.number().int().nonnegative().default(100),
  renownSkillModifiers: RenownSkillModifierTableSchema.optional()
});
/** Inferred type for campaign reputation configuration. */
export type ReputationConfig = z.infer<typeof ReputationConfigSchema>;

/** Zod schema describing a campaign-authored Ring 2 macro settlement/site placement. */
export const AuthoredSiteConfigSchema = z.object({
  siteId: z.string().min(1),
  name: z.string().min(1),
  archetype: z.enum(['capital', 'town', 'fortress', 'hamlet', 'shrine', 'ruin']),
  factionId: zRef('faction', { workbenchGroup: 'settlement_workbench' }).min(1),
  preferredBiomes: z
    .array(z.enum(['coast', 'plains', 'forest', 'hills', 'mountain', 'desert', 'tundra', 'swamp']))
    .optional(),
  isCapital: z.boolean().optional(),
  population: z.number().int().positive().optional(),
  prosperity: z.number().int().min(0).max(100).optional(),
  garrison: z.number().int().nonnegative().optional(),
  settlementCategoryId: zRef('settlementCategory', {
    inlineCreateTarget: 'settlementCategory',
    workbenchGroup: 'settlement_workbench'
  })
    .min(1)
    .optional(),
  demographicProfileId: zRef('demographicProfile', {
    inlineCreateTarget: 'demographicProfile',
    workbenchGroup: 'settlement_workbench'
  })
    .min(1)
    .optional(),
  nearOrigin: z.boolean().optional(),
  status: z.enum(['intact', 'besieged', 'raided', 'burned', 'ruined', 'abandoned']).optional(),
  requireCoast: z.boolean().optional()
});
/** Inferred type for a campaign-authored Ring 2 macro site. */
export type AuthoredSiteConfig = z.infer<typeof AuthoredSiteConfigSchema>;

/** Zod schema for Ring 2 macro-world simulation and offline Legends worldgen configuration. */
export const MacroWorldConfigSchema = z.object({
  enabled: z.boolean().default(false),
  worldSeed: z.number().int().optional(),
  worldWidth: z.number().int().min(12).max(64).default(32),
  worldHeight: z.number().int().min(12).max(64).default(32),
  historyYears: z.number().int().min(10).max(500).default(150),
  siteCount: z.number().int().min(4).max(32).default(12),
  macroTickIntervalTurns: z.number().int().min(10).max(1000).default(100),
  enableWeatherFronts: z.boolean().default(true),
  raiderFactionTags: zTagArray({ workbenchGroup: 'settlement_workbench' }).optional(),
  civilizedFactionIds: zRefArray('faction', { workbenchGroup: 'settlement_workbench' }).optional(),
  authoredSites: z.array(AuthoredSiteConfigSchema).optional(),
  areaSiteBindings: z.record(z.string(), z.string()).optional(),
  defaultSettlementCategoryId: zRef('settlementCategory', {
    inlineCreateTarget: 'settlementCategory',
    workbenchGroup: 'settlement_workbench'
  })
    .min(1)
    .optional(),
  defaultDemographicProfileId: zRef('demographicProfile', {
    inlineCreateTarget: 'demographicProfile',
    workbenchGroup: 'settlement_workbench'
  })
    .min(1)
    .optional(),
  wildEcologyRules: z.array(WildEcologyRuleSchema).optional()
});
/** Inferred type for Ring 2 macro-world configuration. */
export type MacroWorldConfig = z.infer<typeof MacroWorldConfigSchema>;

/** Zod schema configuring campaign-wide friendly-fire rules and companion ally-hit tolerance thresholds. */
export const CombatRulesConfigSchema = z
  .object({
    friendlyFirePolicy: z.nativeEnum(FriendlyFirePolicy).optional().describe('Friendly Fire Policy'),
    companionStanceDropStrikes: z.number().int().min(1).optional().describe('Companion Stance Drop Strikes'),
    companionBetrayalStrikes: z.number().int().min(1).optional().describe('Companion Betrayal Strikes'),
    companionSevereHpRatio: z.number().min(0.05).max(1).optional().describe('Companion Severe Hit HP Ratio')
  })
  .describe('Combat & Friendly Fire Rules');
/** Inferred type for campaign combat rules configuration. */
export type CombatRulesConfig = z.infer<typeof CombatRulesConfigSchema>;

const SocialAttitudeTierSchema = z.enum(['hostile', 'unfriendly', 'indifferent', 'neutral', 'friendly', 'helpful']);

/** Zod schema configuring campaign-wide directed opinion weights, bond weights, dominance axes, grudge policy, and deceased archival. */
export const SocialRulesConfigSchema = z
  .object({
    axisOpinionWeights: z.record(z.string(), z.number()).optional().describe('Axis-to-Opinion Weights'),
    bondOpinionWeights: z.record(z.string(), z.number()).optional().describe('Bond Kind Opinion Weights'),
    dominanceAxisKeys: z.array(z.string().min(1)).optional().describe('Coercive Dominance Axis Keys'),
    factionStandingWeight: z.number().optional().describe('Faction Standing Weight'),
    grudgeOpinionPenalty: z.number().max(0).optional().describe('Personal Grudge Opinion Penalty'),
    grudgeForgivenessThreshold: z
      .number()
      .min(0)
      .max(100)
      .optional()
      .describe('Permanent Forgiveness Opinion Threshold'),
    grudgeAttitudeStepMap: z
      .record(SocialAttitudeTierSchema, SocialAttitudeTierSchema)
      .optional()
      .describe('Grudge Attitude Step-Down Overrides'),
    authoredAttitudeOpinionAnchors: z
      .record(SocialAttitudeTierSchema, z.number().min(-100).max(100))
      .optional()
      .describe('Authored Attitude Opinion Anchors'),
    diplomacyOpinionStepBonus: z.number().min(0).max(100).optional().describe('Diplomacy Opinion Bonus Per Step'),
    witnessedCrimeOpinionPenalty: z.number().max(0).optional().describe('Witnessed Crime Opinion Penalty'),
    maxTrackedRelations: z.number().int().min(4).max(256).optional().describe('Max Tracked Relations Per Actor'),
    archiveAllDeceasedActors: z.boolean().optional().describe('Archive All Deceased Actors'),
    weakHookDurationDays: z.number().positive().optional().describe('Weak Hook Expiry Duration (Days)'),
    strongHookCooldownDays: z.number().nonnegative().optional().describe('Strong Hook Reuse Cooldown (Days)')
  })
  .describe('Social Graph & Opinion Rules');
/** Inferred type for campaign social graph & opinion rules configuration. */
export type SocialRulesConfig = z.infer<typeof SocialRulesConfigSchema>;

/** Zod schema for campaign-wide intimacy presentation & simulation mode (`§Q.2`). */
export const LifeSimIntimacyModeSchema = z.enum(['off', 'romantic_fade', 'systemic_intimacy']);
/** Inferred type for intimacy presentation & simulation mode. */
export type LifeSimIntimacyMode = z.infer<typeof LifeSimIntimacyModeSchema>;

/** Zod schema for campaign-wide fertility & reproduction mode. */
export const LifeSimFertilityModeSchema = z.enum(['off', 'narrative_only', 'biological_simulation']);
/** Inferred type for fertility & reproduction mode. */
export type LifeSimFertilityMode = z.infer<typeof LifeSimFertilityModeSchema>;

/** Zod schema for campaign-wide spatial privacy enforcement mode. */
export const LifeSimPrivacyModeSchema = z.enum(['strict_spatial_los', 'relaxed_room', 'unrestricted']);
/** Inferred type for spatial privacy enforcement mode. */
export type LifeSimPrivacyMode = z.infer<typeof LifeSimPrivacyModeSchema>;

/** Zod schema for campaign-wide autonomous NPC courtship & social action mode. */
export const LifeSimAutonomyModeSchema = z.enum(['off', 'background_autonomous']);
/** Inferred type for autonomous NPC social mode. */
export type LifeSimAutonomyMode = z.infer<typeof LifeSimAutonomyModeSchema>;

/** Zod schema declaring per-deity virtuous and taboo deed tags evaluated by `evaluateWitnessedDeed`. */
export const DeityTenetProfileSchema = z
  .object({
    tabooDeedTags: z.array(z.string().min(1)).default([]),
    virtueDeedTags: z.array(z.string().min(1)).default([]),
    penancePerTaboo: z.number().int().positive().default(10),
    favorPerVirtue: z.number().int().positive().default(10)
  })
  .describe('Deity Tenet Profile');
/** Inferred type for a per-deity tenet profile. */
export type DeityTenetProfile = z.infer<typeof DeityTenetProfileSchema>;

/** Declarative clergy eligibility rules for religious rites (`M219`). */
export const ClergyEligibilityConfigSchema = z
  .object({
    requiredRoleTags: z.array(z.string().min(1)).optional(),
    requiredOccupationIds: z.array(z.string().min(1)).optional(),
    requiredEntityTags: z.array(z.string().min(1)).optional(),
    minPatronFavor: z.number().int().optional()
  })
  .describe('Clergy Officiant Eligibility Configuration');
/** Inferred type for clergy eligibility configuration. */
export type ClergyEligibilityConfig = z.infer<typeof ClergyEligibilityConfigSchema>;

/** Zod schema configuring campaign-wide deity tenets, virtue tags, taboo deed tags, and clergy eligibility (`rules.religion`). */
export const ReligionRulesConfigSchema = z
  .object({
    defaultTabooDeedTags: z.array(z.string().min(1)).default(['act:desecration', 'act:oath_breach']),
    defaultVirtueDeedTags: z.array(z.string().min(1)).default(['act:charity', 'act:atonement', 'act:protect_innocent']),
    deityTenets: z.record(z.string(), DeityTenetProfileSchema).default({}),
    clergyEligibility: ClergyEligibilityConfigSchema.optional()
  })
  .describe('Religion & Deity Tenet Rules');
/** Inferred type for campaign religion rules configuration. */
export type ReligionRulesConfig = z.infer<typeof ReligionRulesConfigSchema>;

/** Zod schema configuring campaign-wide natural healing, bleed cadence, and downed/dying thresholds (`M219`). */
export const VitalityRulesConfigSchema = z
  .object({
    naturalHealingPerRound: z.number().nonnegative().default(0),
    restHealingBonus: z.number().nonnegative().default(1),
    bleedCheckIntervalTurns: z.number().int().positive().default(1),
    dyingEnabledForActors: z.union([z.boolean(), z.enum(['none', 'player_only', 'all'])]).default(false),
    defaultDeathThresholdHp: z.number().int().max(0).default(-10),
    defaultStabilizationChance: z.number().min(0).max(1).default(0.1),
    defaultDyingBleedPerTurn: z.number().int().nonnegative().default(1)
  })
  .describe('Vitality, Natural Healing, Bleed & Dying Rules');
/** Inferred type for campaign vitality rules configuration. */
export type VitalityRulesConfig = z.infer<typeof VitalityRulesConfigSchema>;

/** Zod schema configuring campaign-wide inventory slot and carry-weight capacity rules (`M219`). */
export const InventoryRulesConfigSchema = z
  .object({
    capacityMode: z.enum(['slots_only', 'weight_only', 'slots_and_weight']).default('slots_and_weight'),
    defaultBaseCapacity: z.number().int().positive().default(20),
    defaultMaxWeightLbs: z.number().positive().optional(),
    weightBonusPerCarrySlotLbs: z.number().nonnegative().default(0),
    enforceWeightLimitOnPickup: z.boolean().default(true)
  })
  .describe('Inventory & Carry Weight Rules');
/** Inferred type for campaign inventory rules configuration. */
export type InventoryRulesConfig = z.infer<typeof InventoryRulesConfigSchema>;

/** Zod schema configuring campaign-wide underwater breath-holding and drowning rules (`M219`). */
export const BreathRulesConfigSchema = z
  .object({
    defaultMaxBreathTurns: z.number().int().positive().default(10),
    defaultSuffocationDamage: z.number().int().positive().default(10),
    lowAirWarningTurns: z.number().int().nonnegative().default(3),
    submersionThresholdTurns: z.number().int().nonnegative().default(1)
  })
  .describe('Underwater Breath & Suffocation Rules');
/** Inferred type for campaign breath rules configuration. */
export type BreathRulesConfig = z.infer<typeof BreathRulesConfigSchema>;

/** Declarative observer suspicion modifier rule for disguise scrutiny (`M219`). */
export const DisguiseObserverModifierRuleSchema = z.object({
  id: z.string().min(1),
  matchObserverTagsAny: z.array(z.string().min(1)).optional(),
  matchObserverTemplateIds: z.array(z.string().min(1)).optional(),
  matchObserverOccupationIds: z.array(z.string().min(1)).optional(),
  spotBonus: z.number().int().default(0),
  suspicionGainBonus: z.number().int().default(0),
  suspicionGainMultiplier: z.number().positive().default(1),
  scrutinyRadiusBonus: z.number().int().default(0)
});
/** Inferred type for a disguise observer modifier rule. */
export type DisguiseObserverModifierRule = z.infer<typeof DisguiseObserverModifierRuleSchema>;

/** Zod schema configuring campaign-wide disguise suspicion, scrutiny radius, and observer modifier rules (`M219`). */
export const DisguiseRulesConfigSchema = z
  .object({
    maxSuspicion: z.number().int().positive().default(100),
    scrutinyRadiusTiles: z.number().int().positive().default(4),
    baseSuspicionGain: z.number().int().nonnegative().default(12),
    familiarityBonus: z.number().int().nonnegative().default(10),
    decayPerTurn: z.number().int().nonnegative().default(5),
    observerModifiers: z.array(DisguiseObserverModifierRuleSchema).optional()
  })
  .describe('Disguise Scrutiny & Observer Modifier Rules');
/** Inferred type for campaign disguise rules configuration. */
export type DisguiseRulesConfig = z.infer<typeof DisguiseRulesConfigSchema>;

/** Zod schema configuring campaign-wide Phase 54/58 life-simulation intimacy, fertility, privacy, autonomy, heir succession, and heirloom scaling rules. */
export const LifeSimRulesConfigSchema = z
  .object({
    intimacyMode: LifeSimIntimacyModeSchema.default('romantic_fade'),
    fertilityMode: LifeSimFertilityModeSchema.default('biological_simulation'),
    privacyMode: LifeSimPrivacyModeSchema.default('strict_spatial_los'),
    autonomyMode: LifeSimAutonomyModeSchema.default('background_autonomous'),
    daysPerYear: z.number().int().positive().optional(),
    allowHeirContinuation: z.boolean().default(false),
    retireMinAgeYears: z.number().int().nonnegative().optional(),
    successionEligibleStages: z.array(z.string().min(1)).optional(),
    heirloomScaling: HeirloomScalingConfigSchema.optional()
  })
  .strict()
  .describe('Life-Sim Intimacy, Privacy & Autonomy Rules');
/** Inferred type for campaign life-simulation tone and privacy rules. */
export type LifeSimRulesConfig = z.infer<typeof LifeSimRulesConfigSchema>;

/** Declarative resource pool authoring spec for actors and items (`M219`). */
export const ResourcePoolSpecSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).optional(),
  max: z.number().int().nonnegative(),
  current: z.number().int().nonnegative().optional(),
  refreshCycle: z
    .enum(['round', 'encounter', 'short_rest', 'rest_8h', 'daily', 'weekly', 'on_level_up'])
    .default('rest_8h'),
  resetOnRest: z.boolean().default(true),
  scope: z.enum(['actor', 'item']).optional(),
  poolTags: z.array(z.string().min(1)).optional()
});
export type ResourcePoolSpec = z.infer<typeof ResourcePoolSpecSchema>;

/** Declarative rest safety & awareness modifier rules (`rules.rest`, `M219`). */
export const RestRulesConfigSchema = z
  .object({
    blockOnPerTurnStatus: z.boolean().default(true),
    blockOnStarving: z.boolean().default(true),
    blockOnVisibleHostiles: z.boolean().default(true),
    blockingStatusTagsAny: z.array(z.string().min(1)).default([]),
    blockingActorTagsAny: z.array(z.string().min(1)).default([]),
    blockingTileTagsAny: z.array(z.string().min(1)).default([]),
    coverAwarenessBonuses: z.record(z.string(), z.number().int()).optional(),
    proneAwarenessPenalty: z.number().int().optional()
  })
  .describe('Camp & Rest Safety Rules');
export type RestRulesConfig = z.infer<typeof RestRulesConfigSchema>;

/** Declarative camp watch rotation & ambush detection rules (`rules.campWatch`, `M219`). */
export const CampWatchRulesConfigSchema = z
  .object({
    sleepingAwarenessPenalty: z.number().int().default(-10),
    defaultAmbushSpotDc: z.number().int().default(15),
    shiftDurationHours: z.number().int().positive().default(2),
    defaultWatchShifts: z.number().int().positive().default(4),
    watcherPerceptionSkillId: z.string().min(1).default('spot')
  })
  .describe('Camp Watch & Ambush Configuration');
export type CampWatchRulesConfig = z.infer<typeof CampWatchRulesConfigSchema>;

/** Declarative corpse harvesting & decay rule entry (`rules.corpse`, `M219`). */
export const CorpseHarvestYieldRuleSchema = z.object({
  id: z.string().min(1),
  matchTagsAny: z.array(z.string().min(1)).min(1),
  excludeTagsAny: z.array(z.string().min(1)).optional(),
  yieldTag: z.string().min(1),
  itemId: zRef('item', { inlineCreateTarget: 'item' }).optional(),
  count: z.number().int().positive().default(1),
  skillId: zRef('skill').optional(),
  dc: z.number().int().nonnegative().optional()
});
export type CorpseHarvestYieldRule = z.infer<typeof CorpseHarvestYieldRuleSchema>;

/** Declarative corpse decay turn duration or `'never'` immortality (`M221A`). */
export const CorpseDecayValueSchema = z.union([z.number().int().positive(), z.literal('never')]);
/** Inferred type for corpse decay duration value. */
export type CorpseDecayValue = z.infer<typeof CorpseDecayValueSchema>;

/** Priority-ordered rule overriding corpse decay duration (`rules.corpse.decayOverrideRules`, `M221A`). */
export const CorpseDecayOverrideRuleSchema = z.object({
  priority: z.number().int().default(0),
  matchArchivedNotable: z.boolean().optional(),
  matchCreatureTypesAny: z.array(z.string().min(1)).optional(),
  matchSubtypesAny: z.array(z.string().min(1)).optional(),
  matchAppliedTemplatesAny: z.array(z.string().min(1)).optional(),
  matchEntityTemplateIdsAny: z.array(z.string().min(1)).optional(),
  matchTagsAny: z.array(z.string().min(1)).optional(),
  decayTurns: CorpseDecayValueSchema
});
/** Inferred type for a layered corpse decay override rule. */
export type CorpseDecayOverrideRule = z.infer<typeof CorpseDecayOverrideRuleSchema>;

/** Declarative corpse decay & harvest configuration (`rules.corpse`, `M219`). */
export const CorpseRulesConfigSchema = z
  .object({
    defaultDecayTurns: z.number().int().positive().optional(),
    notableActorDecayTurns: CorpseDecayValueSchema.optional(),
    decayTurnsByCreatureType: z.record(z.string().min(1), CorpseDecayValueSchema).optional(),
    decayTurnsBySubtype: z.record(z.string().min(1), CorpseDecayValueSchema).optional(),
    decayTurnsByTag: z.record(z.string().min(1), CorpseDecayValueSchema).optional(),
    decayTurnsByAppliedTemplate: z.record(z.string().min(1), CorpseDecayValueSchema).optional(),
    decayTurnsByEntityTemplateId: z.record(z.string().min(1), CorpseDecayValueSchema).optional(),
    decayOverrideRules: z.array(CorpseDecayOverrideRuleSchema).optional(),
    suppressCorpseTagsAny: z.array(z.string().min(1)).optional(),
    suppressDecayTagsAny: z.array(z.string().min(1)).optional(),
    harvestYieldRules: z.array(CorpseHarvestYieldRuleSchema).optional()
  })
  .describe('Corpse Decay & Harvest Rules');
export type CorpseRulesConfig = z.infer<typeof CorpseRulesConfigSchema>;

/** Declarative simulation cadence intervals & drama budget config (`rules.cadence`, `M219`). */
export const SimulationCadenceConfigSchema = z
  .object({
    localNarrativeTickInterval: z.number().int().positive().optional(),
    nemesisEvaluationInterval: z.number().int().positive().optional(),
    rivalryEvaluationInterval: z.number().int().positive().optional(),
    schemeCadenceInterval: z.number().int().positive().optional(),
    worldEventTickInterval: z.number().int().positive().optional(),
    dramaBudgetRegenPerTurn: z.number().nonnegative().optional(),
    maxGlobalDramaBudget: z.number().positive().optional()
  })
  .describe('Simulation Cadence & Pacing Intervals');
export type SimulationCadenceConfig = z.infer<typeof SimulationCadenceConfigSchema>;

/** Declarative acoustic propagation & AI alertness threshold configuration (`rules.sound`, `M219`). */
export const SoundRulesConfigSchema = z
  .object({
    suspiciousThreshold: z.number().int().nonnegative().optional(),
    alertedThreshold: z.number().int().nonnegative().optional(),
    alertnessDecayTurns: z.number().int().positive().optional(),
    verticalOpenAirAttenuationDb: z.number().nonnegative().optional(),
    verticalFloorAttenuationDb: z.number().nonnegative().optional()
  })
  .describe('Acoustic Propagation & Alertness Rules');
export type SoundRulesConfig = z.infer<typeof SoundRulesConfigSchema>;

/** Zod schema for campaign engine configuration rules. */
export const RulesConfigSchema = z.object({
  map: z.object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    minRoomWidth: z.number().int().positive(),
    maxRoomWidth: z.number().int().positive(),
    minRoomHeight: z.number().int().positive(),
    maxRoomHeight: z.number().int().positive(),
    minCorridorLength: z.number().int().positive(),
    maxCorridorLength: z.number().int().positive(),
    dugPercentage: z.number().positive().max(1),
    waterScatterChance: z.number().nonnegative().max(1).default(0),
    startingAreaId: zRef('area', { inlineCreateTarget: 'area' }),
    fovRadius: z.number().int().positive(),
    feetPerZLevel: z.number().int().positive().optional()
  }),
  hunger: z.object({
    maxSatiation: z.number().int().positive(),
    satiationLossPerStandardTurn: z.number().nonnegative().optional(),
    starvingDamage: z.number().int().nonnegative().optional(),
    starvingDamageIntervalTurns: z.number().int().positive().optional(),
    sizeMetabolismMultipliers: z.record(z.string(), z.number().positive()).optional(),
    activityMultipliers: z.record(z.string(), z.number().positive()).optional(),
    enableSpoilage: z.boolean().optional(),
    spoiledSatiationMultiplier: z.number().min(0).max(1).optional(),
    spoiledStatusEffectId: zRef('status').optional(),
    thresholds: z.object({
      satiated: z.number().int().nonnegative(),
      normal: z.number().int().nonnegative(),
      hungry: z.number().int().nonnegative(),
      starving: z.number().int().nonnegative()
    })
  }),
  combat: CombatRulesConfigSchema.optional(),
  vitality: VitalityRulesConfigSchema.optional(),
  inventory: InventoryRulesConfigSchema.optional(),
  breath: BreathRulesConfigSchema.optional(),
  disguise: DisguiseRulesConfigSchema.optional(),
  worldClock: WorldClockConfigSchema.optional(),
  restPressure: RestPressureConfigSchema.optional(),
  rest: RestRulesConfigSchema.optional(),
  campWatch: CampWatchRulesConfigSchema.optional(),
  corpse: CorpseRulesConfigSchema.optional(),
  cadence: SimulationCadenceConfigSchema.optional(),
  sound: SoundRulesConfigSchema.optional(),
  durabilityConfig: DurabilityConfigSchema.optional(),
  fieldInteractions: z.array(FieldInteractionRuleSchema).optional(),
  currency: CurrencyConfigSchema.optional(),
  materials: z.record(z.string(), MaterialDefinitionSchema).optional(),
  blueprints: z.record(z.string(), ConstructionBlueprintSchema).optional(),
  craftingRecipes: z.record(z.string(), CraftingRecipeSchema).optional(),
  psychology: PsychologyRulesConfigSchema.optional(),
  social: SocialRulesConfigSchema.optional(),
  lifeSim: LifeSimRulesConfigSchema.optional(),
  workRate: WorkRateConfigSchema.optional(),
  reputation: ReputationConfigSchema.optional(),
  religion: ReligionRulesConfigSchema.optional(),
  macroWorld: MacroWorldConfigSchema.optional(),
  calendarFestivals: z.array(FestivalDefinitionSchema).optional(),
  rulesetOptions: z.record(z.string(), z.unknown()).optional(),
  spawning: z.object({
    maxMonstersPerRoom: z.number().int().nonnegative(),
    maxItemsPerRoom: z.number().int().nonnegative(),
    spawnWeights: z.record(zRef('entity'), z.number().int().nonnegative()),
    lootTable: z.record(zRef('item'), z.number().int().nonnegative()),
    lootDropChance: z.number().nonnegative().max(1).default(0),
    groupBudgets: z.record(z.string(), z.number().int().nonnegative()).optional(),
    densityCeilingPerChunk: z.number().int().positive().optional(),
    rebalanceOnAttrition: z.boolean().optional(),
    rebalanceMinPopulationRatio: z.number().min(0).max(1).optional()
  })
});
/** Inferred type for rules configuration parameters. */
export type RulesConfig = z.infer<typeof RulesConfigSchema>;

/** Zod schema for a single spritesheet source definition. */
export const SpriteSheetSourceSchema = z.object({
  src: z.string().describe('Relative path to the spritesheet image'),
  srcBasePath: z
    .string()
    .optional()
    .describe('Runtime-resolved base URL or disk subpath when hydrated from a shared sprite pack'),
  tileWidth: z.number().int().positive().describe('Width of each sprite cell in pixels'),
  tileHeight: z.number().int().positive().describe('Height of each sprite cell in pixels'),
  isCharacterSpriteSheet: z
    .boolean()
    .optional()
    .describe('Marks sheets whose sprites represent playable character avatars'),
  tileMap: z
    .record(
      z.string(),
      z.union([
        z.tuple([z.number(), z.number()]),
        z.object({
          default: z.tuple([z.number(), z.number()]),
          commonAlts: z.array(z.tuple([z.number(), z.number()])).optional(),
          rareAlts: z.array(z.tuple([z.number(), z.number()])).optional()
        })
      ])
    )
    .describe('Maps spriteId strings to pixel offsets or variant objects')
});
/** Inferred type for a spritesheet source configuration. */
export type SpriteSheetSource = z.infer<typeof SpriteSheetSourceSchema>;

/** Zod schema describing creator, license, and credit metadata for a shared sprite pack. */
export const SpritePackAttributionSchema = z.object({
  author: z.string().min(1).describe('Creator or collective project name'),
  license: z.string().min(1).describe('Short license label (e.g., CC0-1.0, Custom Free-Use)'),
  licenseUrl: z.string().optional().describe('Optional reference URL for full license text'),
  sourceUrl: z.string().optional().describe('Optional upstream project URL'),
  restrictions: z.array(z.string()).optional().describe('Explicit usage restrictions or terms'),
  notes: z.string().optional().describe('Additional attribution or distribution context'),
  contributors: z.array(z.string()).optional().describe('Optional individual contributor list')
});
/** Inferred type for sprite pack attribution metadata. */
export type SpritePackAttribution = z.infer<typeof SpritePackAttributionSchema>;

/** Zod schema for a shared sprite pack bundle definition (`public/data/sprite_packs/<id>/pack.json`). */
export const SpritePackSchema = z.object({
  id: z.string().min(1).describe('Unique Sprite Pack Identifier'),
  name: z.string().min(1).describe('Human-readable Sprite Pack Name'),
  description: z.string().optional().describe('Optional Sprite Pack Description'),
  attribution: SpritePackAttributionSchema.optional().describe('Creator, license, and attribution details'),
  spriteSheets: z.record(z.string(), SpriteSheetSourceSchema)
});
/** Inferred type for a shared sprite pack bundle. */
export type SpritePack = z.infer<typeof SpritePackSchema>;

/** Zod schema for one discoverable entry in `public/data/sprite_packs/catalog.json`. */
export const SpritePackCatalogEntrySchema = z.object({
  id: z.string().min(1).describe('Unique Sprite Pack Identifier matching pack directory'),
  name: z.string().min(1).describe('Human-readable label shown in Settings'),
  description: z.string().optional().describe('Short summary shown in Settings'),
  selectableInSettings: z.boolean().default(true).describe('Whether players can choose this pack in Settings'),
  defaultIncludeSheets: z
    .array(z.string().min(1))
    .min(1)
    .optional()
    .describe('Optional default sheet subset when this pack is selected in Settings without a campaign ref'),
  fallbackPackIds: z
    .array(z.string().min(1))
    .optional()
    .describe('Fallback pack IDs layered underneath when the player selects this pack'),
  attribution: SpritePackAttributionSchema.optional().describe('License and creator attribution metadata')
});
/** Inferred type for a sprite pack catalog entry. */
export type SpritePackCatalogEntry = z.infer<typeof SpritePackCatalogEntrySchema>;

/** Zod schema for the central shared sprite pack catalog (`public/data/sprite_packs/catalog.json`). */
export const SpritePackCatalogSchema = z.object({
  packs: z.array(SpritePackCatalogEntrySchema)
});
/** Inferred type for the sprite pack catalog. */
export type SpritePackCatalog = z.infer<typeof SpritePackCatalogSchema>;

/** Zod schema for referencing a shared sprite pack (whole bundle ID or selective sheet cherry-pick). */
export const SpritePackRefSchema = z.union([
  z.string().min(1),
  z.object({
    packId: z.string().min(1).describe('Target Sprite Pack Identifier'),
    includeSheets: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe('Optional subset of sheet keys to import from this pack')
  })
]);
/** Inferred type for a campaign sprite pack reference. */
export type SpritePackRef = z.infer<typeof SpritePackRefSchema>;

/** Zod schema for theme and display graphics configuration. */
export const ThemeConfigSchema = z.object({
  colors: z.object({
    background: zColor().describe('Canvas Background Color'),
    floorDimFg: zColor().describe('Floor Fog of War Color'),
    playerFg: zColor().describe('Default Canvas Text Color'),
    stairsFg: zColor().describe('Procedural Stairs Color'),
    transparent: zColor().describe('Transparency Key'),
    wallDimFg: zColor().describe('Wall Fog of War Color')
  }),
  glyphs: z.object({
    stairsDown: z.string().length(1).describe('Stairs Down Glyph'),
    stairsUp: z.string().length(1).describe('Stairs Up Glyph')
  }),
  ui: z.object({
    displayWidth: z.number().int().positive().describe('Display Width (Tiles)'),
    displayHeight: z.number().int().positive().describe('Display Height (Tiles)'),
    fontSize: z.number().int().positive().describe('Font Size (px)'),
    fontFamily: z.string().describe('Font Family')
  }),
  spritePacks: z
    .array(SpritePackRefSchema)
    .optional()
    .describe('Ordered list of shared sprite pack references merged left-to-right under campaign overrides'),
  spriteSheets: z.record(z.string(), SpriteSheetSourceSchema).optional(),
  loadedSpritePacks: z
    .record(z.string(), SpritePackSchema)
    .optional()
    .describe('Transient hydrated shared sprite packs keyed by pack ID (omitted on export)')
});
/** Inferred type for theme configuration properties. */
export type ThemeConfig = z.infer<typeof ThemeConfigSchema>;
