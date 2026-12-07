import { z } from 'zod';
import { DialogueTreeSchema, DialogueConditionSchema, DialogueEffectSchema } from './dialogue.types.ts';
export { DialogueConditionSchema, DialogueEffectSchema };
export type { DialogueCondition, DialogueEffect } from './dialogue.types.ts';

import { QuestSchema } from './quests.types.ts';
import { TriggerDefinitionSchema, TriggerTemplateSchema } from './trigger.types.ts';

// Import sub-domain types to assemble the main schemas
import {
  CampaignManifestSchema,
  AdvancementLevelSchema,
  RulesConfigSchema,
  ThemeConfigSchema,
  NeedDefinitionSchema,
  JobTypeDefinitionSchema,
  OccupationDefinitionSchema,
  ScheduleTemplateSchema
} from './campaign/meta.ts';

import {
  FactionMatrixSchema,
  AreaDefinitionSchema,
  FieldDefinitionSchema,
  TileDefinitionSchema,
  WorldEventsConfigSchema
} from './campaign/world.ts';

import { ItemDefinitionSchema, ItemEffectDefinitionSchema } from './campaign/item.ts';

import {
  KnowledgePropagationRuleSchema,
  RumorPropagationRuleSchema,
  AgreementDefinitionSchema,
  VillainArchetypeSchema,
  SchemeRecipeSchema,
  PhaseBlockSchema,
  TagDefinitionSchema,
  ReactionDefinitionSchema,
  ProceduralQuestTemplateSchema,
  RelationshipThresholdSchema,
  PreferencePoolDefinitionSchema,
  SocialActionDefinitionSchema,
  DialogueSnippetRuleSchema,
  BondTypeDefinitionSchema,
  LawProfileDefinitionSchema,
  DeityDefinitionSchema
} from './campaign/social.ts';

import {
  EntityTemplateSchema,
  StatusEffectDefinitionSchema,
  AIProfileSchema,
  SpawnPoolDefinitionSchema,
  EncounterProfileSchema,
  TraitDefinitionSchema,
  IdentityGenerationTableSchema,
  PersonalityGenerationTableSchema,
  NemesisHierarchySchema
} from './campaign/entity.ts';
import { GenericSystemContentSchema } from './campaign/system_content.ts';
import { SettlementPolicyDefinitionSchema, CropDefinitionSchema } from './campaign/settlement.ts';
import {
  SettlementCategoryDefinitionSchema,
  DemographicProfileDefinitionSchema
} from './campaign/settlement_demographics.ts';
import { GenderDefinitionSchema, LifeStageTableSchema, SpeciesCompatibilityRuleSchema } from './lifecycle.types.ts';
import { AmbitionDefinitionSchema, EndConditionDefinitionSchema } from './ending.types.ts';
import {
  AIBehaviorDefinitionSchema,
  AnatomyBodyPlanDefinitionSchema,
  CommandAuthorityDomainDefinitionSchema,
  CommandAuthorityMatrixRuleSchema,
  ConditionFlagDefinitionSchema,
  DeclarativeTriggerConsequenceDefinitionSchema,
  DeclarativeTriggerPredicateDefinitionSchema,
  FarmingVerbDefinitionSchema,
  GambitVocabularyConfigSchema,
  HusbandryVerbDefinitionSchema,
  InspirationDefinitionSchema,
  InvestigationRuleDefinitionSchema,
  LanguageDefinitionSchema,
  MentalBreakDefinitionSchema,
  NeedRecoveryDriverDefinitionSchema,
  ScheduleActivityDefinitionSchema,
  SettlementRoleDefinitionSchema,
  SlotAliasRuleSchema,
  SlotOverlayOwnerDefinitionSchema,
  StanceGroupDefinitionSchema,
  UtilityConsiderationDefinitionSchema
} from './campaign/vocabularies.ts';

// Re-export all sub-domain schemas and types for public consumption
export * from './campaign/meta.ts';
export * from './campaign/world.ts';
export * from './campaign/item.ts';
export * from './campaign/social.ts';
export * from './campaign/entity.ts';
export * from './campaign/system_content.ts';
export * from './campaign/settlement.ts';
export * from './campaign/settlement_demographics.ts';
export * from './campaign/vocabularies.ts';
export * from './lifecycle.types.ts';
export * from './ending.types.ts';
export * from './editor_metadata.types.ts';

/** The root Zod schema for a full campaign JSON document. */
export const CampaignDataSchema = z.object({
  manifest: CampaignManifestSchema,
  rules: RulesConfigSchema,
  theme: ThemeConfigSchema,
  advancement: z.array(AdvancementLevelSchema),
  areas: z.record(z.string(), AreaDefinitionSchema),
  items: z.record(z.string(), ItemDefinitionSchema),
  effects: z.record(z.string(), ItemEffectDefinitionSchema),
  entities: z.record(z.string(), EntityTemplateSchema),
  status: z.record(z.string(), StatusEffectDefinitionSchema),
  tiles: z.record(z.string(), TileDefinitionSchema),
  factions: FactionMatrixSchema,
  ai: z.record(z.string(), AIProfileSchema),
  dialogues: z.record(z.string(), DialogueTreeSchema),
  quests: z.record(z.string(), QuestSchema),
  questTemplates: z.record(z.string(), ProceduralQuestTemplateSchema),
  triggers: z.record(z.string(), TriggerDefinitionSchema),
  triggerTemplates: z.record(z.string(), TriggerTemplateSchema).default({}),
  triggerBuckets: z.record(z.string(), z.array(TriggerDefinitionSchema)).optional(),
  triggerPredicates: z.record(z.string(), DeclarativeTriggerPredicateDefinitionSchema).optional(),
  triggerConsequences: z.record(z.string(), DeclarativeTriggerConsequenceDefinitionSchema).optional(),
  villains: z.record(z.string(), VillainArchetypeSchema),
  schemeRecipes: z.record(z.string(), SchemeRecipeSchema).default({}),
  phaseBlocks: z.record(z.string(), PhaseBlockSchema).default({}),
  agreements: z.record(z.string(), AgreementDefinitionSchema),
  tagRegistry: z.record(z.string(), TagDefinitionSchema).default({}),
  reactions: z.array(ReactionDefinitionSchema).default([]),
  fields: z.record(z.string(), FieldDefinitionSchema).default({}),
  spawnPools: z.record(z.string(), SpawnPoolDefinitionSchema).default({}),
  encounterProfiles: z.record(z.string(), EncounterProfileSchema).default({}),
  traitRegistry: z.record(z.string(), TraitDefinitionSchema).default({}),
  identityGeneration: z.record(z.string(), IdentityGenerationTableSchema).default({}),
  personalityGeneration: z.record(z.string(), PersonalityGenerationTableSchema).default({}),
  needDefinitions: z.record(z.string(), NeedDefinitionSchema).default({}),
  jobTypes: z.record(z.string(), JobTypeDefinitionSchema).default({}),
  occupations: z.record(z.string(), OccupationDefinitionSchema).default({}),
  schedules: z.record(z.string(), ScheduleTemplateSchema).default({}),
  preferencePools: z.record(z.string(), PreferencePoolDefinitionSchema).default({}),
  socialActions: z.record(z.string(), SocialActionDefinitionSchema).default({}),
  dialoguePools: z.record(z.string(), DialogueSnippetRuleSchema).default({}),
  bondTypes: z.record(z.string(), BondTypeDefinitionSchema).default({}),
  lawProfiles: z.record(z.string(), LawProfileDefinitionSchema).default({}),
  deities: z.record(z.string(), DeityDefinitionSchema).default({}),
  policies: z.record(z.string(), SettlementPolicyDefinitionSchema).default({}),
  settlementCategories: z.record(z.string(), SettlementCategoryDefinitionSchema).default({}),
  demographicProfiles: z.record(z.string(), DemographicProfileDefinitionSchema).default({}),
  crops: z.record(z.string(), CropDefinitionSchema).default({}),
  commandDomains: z.record(z.string(), CommandAuthorityDomainDefinitionSchema).optional(),
  commandAuthorityRules: z.array(CommandAuthorityMatrixRuleSchema).optional(),
  gambitVocabulary: GambitVocabularyConfigSchema.optional(),
  farmingVerbs: z.record(z.string(), FarmingVerbDefinitionSchema).optional(),
  husbandryVerbs: z.record(z.string(), HusbandryVerbDefinitionSchema).optional(),
  settlementRoles: z.record(z.string(), SettlementRoleDefinitionSchema).optional(),
  stanceGroups: z.record(z.string(), StanceGroupDefinitionSchema).optional(),
  anatomyBodyPlans: z.record(z.string(), AnatomyBodyPlanDefinitionSchema).optional(),
  slotAliases: z.record(z.string(), SlotAliasRuleSchema).optional(),
  slotOverlayOwners: z.record(z.string(), SlotOverlayOwnerDefinitionSchema).optional(),
  needRecoveryDrivers: z.record(z.string(), NeedRecoveryDriverDefinitionSchema).optional(),
  languages: z.record(z.string(), LanguageDefinitionSchema).optional(),
  scheduleActivityKinds: z.record(z.string(), ScheduleActivityDefinitionSchema).optional(),
  utilityConsiderations: z.record(z.string(), UtilityConsiderationDefinitionSchema).optional(),
  conditionFlags: z.record(z.string(), ConditionFlagDefinitionSchema).optional(),
  aiBehaviors: z.record(z.string(), AIBehaviorDefinitionSchema).optional(),
  mentalBreakKinds: z.record(z.string(), MentalBreakDefinitionSchema).optional(),
  inspirationKinds: z.record(z.string(), InspirationDefinitionSchema).optional(),
  investigationRules: z.record(z.string(), InvestigationRuleDefinitionSchema).optional(),
  stageTables: z.record(z.string(), LifeStageTableSchema).default({}),
  speciesCompatibility: z.record(z.string(), SpeciesCompatibilityRuleSchema).default({}),
  genders: z.record(z.string(), GenderDefinitionSchema).default({}),
  ambitions: z.record(z.string(), AmbitionDefinitionSchema).default({}),
  endConditions: z.record(z.string(), EndConditionDefinitionSchema).default({}),
  nemesisHierarchies: z.record(z.string(), NemesisHierarchySchema).default({}),
  knowledgePropagation: z.array(KnowledgePropagationRuleSchema).default([]),
  rumorPropagation: z.array(RumorPropagationRuleSchema).default([]),
  relationshipThresholds: z.array(RelationshipThresholdSchema).default([]),
  worldEvents: WorldEventsConfigSchema.default({ areaEvents: [], factionEvents: [] }),
  systemContent: GenericSystemContentSchema.optional()
});
/** The inferred type for a complete campaign data structure. */
export type CampaignData = z.infer<typeof CampaignDataSchema>;

/**
 * Unwraps optional, nullable, default, and effects wrappers around a Zod schema.
 *
 * @param schema Arbitrary Zod schema node.
 * @returns The unwrapped inner Zod schema.
 */
export function unwrapZodSchema(schema: z.ZodTypeAny): z.ZodTypeAny {
  let curr = schema;
  while (
    curr instanceof z.ZodOptional ||
    curr instanceof z.ZodNullable ||
    curr instanceof z.ZodDefault ||
    curr instanceof z.ZodEffects
  ) {
    if (curr instanceof z.ZodDefault) {
      curr = curr.removeDefault();
    } else if (curr instanceof z.ZodEffects) {
      curr = curr.innerType();
    } else {
      curr = (curr as z.ZodOptional<z.ZodTypeAny>).unwrap();
    }
  }
  return curr;
}

/**
 * Auto-derives the item/form Zod schema for each top-level CampaignData category:
 * - For dictionary categories (`z.record(z.string(), ItemSchema)`), returns `ItemSchema`
 *   (except `factions`, which uses a 2D `FactionMatrixSchema` grid).
 * - For singleton categories (`z.object(...)` or `z.array(...)`), returns the unwrapped schema.
 */
function buildCampaignCategorySchemas(): Record<keyof CampaignData, z.ZodTypeAny> {
  const result = {} as Record<keyof CampaignData, z.ZodTypeAny>;
  const shape = CampaignDataSchema.shape;
  for (const key of Object.keys(shape) as Array<keyof CampaignData>) {
    const raw = unwrapZodSchema(shape[key]);
    if (key !== 'factions' && raw instanceof z.ZodRecord) {
      result[key] = raw.valueSchema;
    } else {
      result[key] = raw;
    }
  }
  return result;
}

/** Helper registry mapping each campaign JSON database category to its respective Zod schema for editor validation. */
export const CampaignCategorySchemas: Record<keyof CampaignData, z.ZodTypeAny> = buildCampaignCategorySchemas();
