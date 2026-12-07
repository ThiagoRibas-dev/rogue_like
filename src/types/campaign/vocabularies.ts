import { z } from 'zod';
import { zRef, zTagArray } from '../editor_metadata.types.ts';
import { ConditionPredicateSchema, ConsequenceActionSchema } from '../trigger.types.ts';

/** Canonical 5-tier command authority granularity ladder schema. */
export const CommandGranularityTierSchema = z.enum([
  'none',
  'broad_delegation',
  'schedule_and_policy',
  'tactical_directive',
  'direct_control'
]);

/** Declarative rule row overriding a command authority domain tier under normalized actor/relationship facts. */
export const CommandAuthorityMatrixRuleSchema = z.object({
  id: z.string().min(1),
  domain: z.string().min(1),
  tier: CommandGranularityTierSchema,
  provenanceTagsAny: z.array(z.string().min(1)).optional(),
  provenanceTagsNone: z.array(z.string().min(1)).optional(),
  minInt: z.number().int().optional(),
  maxInt: z.number().int().optional(),
  minLoyalty: z.number().int().optional(),
  maxLoyalty: z.number().int().optional(),
  allowedMoodTiers: z.array(z.string().min(1)).optional(),
  deniedMoodTiers: z.array(z.string().min(1)).optional(),
  requiresTrainedTricks: z.boolean().optional(),
  requiresTrainedTrickIdsAny: z.array(z.string().min(1)).optional(),
  requiresWarTrainedMount: z.boolean().optional(),
  unconditionalCompliance: z.boolean().optional(),
  reasonTemplate: z.string().optional()
});

/** Declarative command authority domain definition authored in `campaign.commandDomains` or a cartridge. */
export const CommandAuthorityDomainDefinitionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional(),
  defaultTier: CommandGranularityTierSchema.default('none'),
  grantedVerbsByMinTier: z.record(z.string(), z.array(z.string().min(1))).optional(),
  rules: z.array(CommandAuthorityMatrixRuleSchema).optional()
});

/** Inferred declarative command authority domain definition. */
export type CommandAuthorityDomainDefinitionConfig = z.infer<typeof CommandAuthorityDomainDefinitionSchema>;
export type CommandAuthorityDomainDefinition = CommandAuthorityDomainDefinitionConfig;

/** Declarative companion Gambit condition definition authored in `campaign.gambitVocabulary.conditions` or a cartridge. */
export const GambitConditionDefinitionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  kind: z.string().min(1).optional(),
  tag: z.string().min(1).optional(),
  supportsThreshold: z.boolean().optional(),
  defaultThreshold: z.number().optional(),
  evaluatorKind: z
    .enum(['built_in', 'target_tag_match', 'self_hp_below', 'leader_hp_below', 'enemy_hp_below', 'ruleset'])
    .default('target_tag_match'),
  targetTagsAny: zTagArray().optional(),
  selfTagsAny: zTagArray().optional()
});

/** Inferred declarative companion Gambit condition definition. */
export type GambitConditionDefinitionConfig = z.infer<typeof GambitConditionDefinitionSchema>;

/** Declarative companion Gambit action definition authored in `campaign.gambitVocabulary.actions` or a cartridge. */
export const GambitActionDefinitionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  kind: z.string().min(1).optional(),
  tag: z.string().min(1).optional(),
  actionMode: z
    .enum(['built_in', 'target_tag_priority', 'retreat_to_leader', 'hold_and_defend', 'ruleset'])
    .default('target_tag_priority'),
  targetTagsAny: zTagArray().optional(),
  preferNearest: z.boolean().optional(),
  fallbackNearest: z.boolean().optional()
});

/** Inferred declarative companion Gambit action definition. */
export type GambitActionDefinitionConfig = z.infer<typeof GambitActionDefinitionSchema>;

/** Declarative campaign-level companion Gambit condition & action registry (`campaign.gambitVocabulary`). */
export const GambitVocabularyConfigSchema = z.object({
  conditions: z.record(z.string(), GambitConditionDefinitionSchema).default({}),
  actions: z.record(z.string(), GambitActionDefinitionSchema).default({})
});

/** Inferred companion Gambit vocabulary registry. */
export type GambitVocabularyConfig = z.infer<typeof GambitVocabularyConfigSchema>;
export type GambitVocabularyRegistry = GambitVocabularyConfig;

/** Canonical registered Console effect handlers for declarative farming verbs. */
export const FarmingVerbEffectHandlerSchema = z.enum([
  'till',
  'sow',
  'water',
  'tend',
  'harvest_crop',
  'clear_weed',
  'apply_plot_delta'
]);

/** Inferred farming verb effect handler literal. */
export type FarmingVerbEffectHandler = z.infer<typeof FarmingVerbEffectHandlerSchema>;

/** Declarative farming verb definition authored in `campaign.farmingVerbs`. */
export const FarmingVerbDefinitionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  actionCost: z.enum(['standard', 'move', 'swift', 'free']).default('standard'),
  reachTiles: z.number().int().positive().default(1),
  effectHandler: FarmingVerbEffectHandlerSchema,
  requiresTilled: z.boolean().optional(),
  requiresUntilled: z.boolean().optional(),
  requiresPlanted: z.boolean().optional(),
  requiresUnplanted: z.boolean().optional(),
  requiresMature: z.boolean().optional(),
  requiresImmature: z.boolean().optional(),
  requiresWeeds: z.boolean().optional(),
  requiresToolTag: zRef('tag').optional(),
  allowedCropTags: zTagArray().optional(),
  moistureDelta: z.number().optional(),
  weedDelta: z.number().optional(),
  growthDelta: z.number().optional(),
  strainDelta: z.number().optional(),
  cooldownTurns: z.number().int().nonnegative().optional(),
  questEventTag: z.string().optional(),
  logMessage: z.string().optional()
});

/** Inferred declarative farming verb definition. */
export type FarmingVerbDefinition = z.infer<typeof FarmingVerbDefinitionSchema>;

/** Canonical registered Console effect handlers for declarative livestock husbandry verbs. */
export const HusbandryVerbEffectHandlerSchema = z.enum(['feed', 'harvest_yield', 'care_action']);

/** Inferred husbandry verb effect handler literal. */
export type HusbandryVerbEffectHandler = z.infer<typeof HusbandryVerbEffectHandlerSchema>;

/** Declarative livestock husbandry verb definition authored in `campaign.husbandryVerbs`. */
export const HusbandryVerbDefinitionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  actionCost: z.enum(['standard', 'move', 'swift', 'free']).default('standard'),
  reachTiles: z.number().int().positive().default(1),
  effectHandler: HusbandryVerbEffectHandlerSchema,
  requiresFed: z.boolean().optional(),
  cooldownTurns: z.number().int().nonnegative().optional(),
  intervalTurns: z.number().int().positive().optional(),
  qualityDelta: z.number().optional(),
  yieldItemId: zRef('item', { inlineCreateTarget: 'item' }).optional(),
  yieldCount: z.number().int().positive().optional(),
  speciesTags: zTagArray().optional(),
  requiredToolTag: zRef('tag').optional(),
  logMessage: z.string().optional()
});

/** Inferred declarative husbandry verb definition. */
export type HusbandryVerbDefinition = z.infer<typeof HusbandryVerbDefinitionSchema>;

/** Declarative settlement civic role definition authored in `campaign.settlementRoles` (`M219`). */
export const SettlementRoleDefinitionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().default(''),
  authorityRequirement: CommandGranularityTierSchema.default('schedule_and_policy'),
  dialogueOptionLabel: z.string().min(1).optional(),
  dialogueSummaryLabel: z.string().min(1).optional(),
  dailyBaseRevenueUnits: z.number().int().nonnegative().default(0),
  commerceWeight: z.number().nonnegative().default(1),
  shopkeeperBehavior: z.boolean().default(false),
  innkeeperBehavior: z.boolean().default(false),
  requiredTags: zTagArray().optional(),
  requiredOccupationIds: z.array(z.string().min(1)).optional()
});
/** Inferred declarative settlement role definition. */
export type SettlementRoleDefinition = z.infer<typeof SettlementRoleDefinitionSchema>;

/** Declarative stance option inside a mutually exclusive `StanceGroupDefinition` (`M219`). */
export const StanceOptionDefinitionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  grantsSelfTag: z.string().min(1).optional(),
  grantsSelfTags: z.array(z.string().min(1)).optional(),
  isDefaultInGroup: z.boolean().optional(),
  tooltipText: z.string().optional()
});
/** Inferred declarative stance option definition. */
export type StanceOptionDefinition = z.infer<typeof StanceOptionDefinitionSchema>;

/** Declarative stance group definition authored in `campaign.stanceGroups` (`M219`). */
export const StanceGroupDefinitionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  exclusive: z.boolean().default(true),
  allowDeselect: z.boolean().default(false),
  options: z.array(StanceOptionDefinitionSchema).min(1)
});
/** Inferred declarative stance group definition. */
export type StanceGroupDefinition = z.infer<typeof StanceGroupDefinitionSchema>;

/** Zod schema validating persisted `TacticalDoctrineComponent` instances on load (`M219`). */
export const TacticalDoctrineComponentSchema = z.object({
  type: z.literal('TacticalDoctrine'),
  powerAttackAmount: z.number().int().nonnegative().optional(),
  combatExpertiseAmount: z.number().int().nonnegative().optional(),
  fightingDefensively: z.boolean().optional(),
  totalDefense: z.boolean().optional(),
  decisiveStrike: z.boolean().optional(),
  whirlingFrenzy: z.boolean().optional(),
  gripMode: z.enum(['one_handed', 'two_handed', 'double_weapon_twf']).optional(),
  settings: z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])).optional(),
  activeStanceGroups: z.record(z.string().min(1), z.string().min(1)).optional(),
  triggeredUsesThisRound: z.record(z.string(), z.number().int().nonnegative()).optional(),
  reactionPolicies: z
    .record(
      z.string(),
      z.object({
        enabled: z.boolean(),
        trigger: z.string().min(1),
        mode: z.enum(['auto_trigger', 'auto_pause_prompt', 'pre_arm_next_roll']).optional(),
        preArmed: z.boolean().optional()
      })
    )
    .optional(),
  stealth: z
    .object({
      isStealthed: z.boolean(),
      fastStealth: z.boolean(),
      lastHideRoll: z.number().int().optional(),
      lastMoveSilentlyRoll: z.number().int().optional(),
      nextStealthCheckRound: z.number().int(),
      reStealthCooldownRound: z.number().int()
    })
    .optional()
});

/** Declarative trigger predicate definition authored in `campaign.triggerPredicates` (`M219`). */
export const DeclarativeTriggerPredicateDefinitionSchema = z.object({
  id: z.string().min(1),
  description: z.string().optional(),
  requiredFacts: z.array(z.string().min(1)).optional(),
  forbiddenFacts: z.array(z.string().min(1)).optional(),
  subjectRequiredTags: z.array(z.string().min(1)).optional(),
  subjectForbiddenTags: z.array(z.string().min(1)).optional(),
  conditions: z.array(ConditionPredicateSchema).optional()
});
/** Inferred declarative trigger predicate definition. */
export type DeclarativeTriggerPredicateDefinition = z.infer<typeof DeclarativeTriggerPredicateDefinitionSchema>;

/** Declarative trigger consequence definition authored in `campaign.triggerConsequences` (`M219`). */
export const DeclarativeTriggerConsequenceDefinitionSchema = z.object({
  id: z.string().min(1),
  description: z.string().optional(),
  actions: z.array(ConsequenceActionSchema).default([]),
  setFacts: z.array(z.string().min(1)).optional(),
  logMessage: z.string().optional()
});
/** Inferred declarative trigger consequence definition. */
export type DeclarativeTriggerConsequenceDefinition = z.infer<typeof DeclarativeTriggerConsequenceDefinitionSchema>;
