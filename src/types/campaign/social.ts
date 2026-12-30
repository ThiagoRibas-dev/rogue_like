import { z } from 'zod';
import {
  DEFAULT_BRIBE_BASE_DC,
  DEFAULT_BRIBE_MULTIPLIER,
  DEFAULT_JAIL_TURNS_PER_FINE_UNIT,
  DEFAULT_MIN_JAIL_TURNS,
  DEFAULT_OFFENSE_FINE_UNITS,
  DEFAULT_OFFENSE_INFAMY_GAIN
} from '../../constants/reputation.constants.ts';
import { withEditorMeta, zColor, zRef, zRefArray, zTagArray } from '../editor_metadata.types.ts';
import { ConsequenceActionSchema } from '../trigger.types.ts';

/** Zod schema for static knowledge templates. */
export const KnowledgeItemSchema = z.object({
  id: z.string(),
  type: z.enum(['rumor', 'location', 'weakness', 'secret']),
  description: z.string(),
  tags: zTagArray().default([])
});
/** Inferred type for a knowledge item template. */
export type KnowledgeItemType = z.infer<typeof KnowledgeItemSchema>;

/** Zod schema for knowledge propagation parameters. */
export const KnowledgePropagationRuleSchema = z.object({
  id: z.string(),
  eventType: zRef('eventType'),
  eligibleTags: zTagArray().default([]),
  eligibleFactions: zRefArray('faction').default([]),
  requireAreaProximity: z.boolean().default(true),
  delay: z.number().int().nonnegative().default(50),
  knowledgeTemplate: KnowledgeItemSchema
});
/** Inferred type for knowledge propagation rules. */
export type KnowledgePropagationRule = z.infer<typeof KnowledgePropagationRuleSchema>;

/** Zod schema for rumor items. */
export const RumorItemSchema = z.object({
  id: z.string(),
  text: z.string(),
  sourceEventId: z.string().optional(),
  turnCreated: z.number().int().nonnegative(),
  persistent: z.boolean().optional(),
  secretId: z.string().optional(),
  deedTags: zTagArray().optional()
});
/** Inferred type for a rumor item template. */
export type RumorItemData = z.infer<typeof RumorItemSchema>;

/** Zod schema for rumor propagation rules. */
export const RumorPropagationRuleSchema = z.object({
  id: z.string(),
  eventType: zRef('eventType'),
  eligibleTags: zTagArray().default([]),
  eligibleFactions: zRefArray('faction').default([]),
  requireAreaProximity: z.boolean().default(true),
  delay: z.number().int().nonnegative().default(100),
  rumorTemplate: z.object({
    id: z.string(),
    text: z.string(),
    persistent: z.boolean().optional()
  })
});
/** Inferred type for rumor propagation rules. */
export type RumorPropagationRule = z.infer<typeof RumorPropagationRuleSchema>;

/** Zod enum for villain leverages in MICE. */
export const LeverageTypeEnum = z.enum(['money', 'ideology', 'coercion', 'ego']);
/** Inferred type for leverage category identifiers. */
export type LeverageType = z.infer<typeof LeverageTypeEnum>;

/** Zod schema defining villain-minion agreements. */
export const AgreementDefinitionSchema = z.object({
  id: z.string(),
  task: z.string(),
  incriminatingWeight: z.number().int().positive(),
  clueTemplates: z.array(z.string())
});
/** Inferred type for agreement definitions. */
export type AgreementDefinition = z.infer<typeof AgreementDefinitionSchema>;

/** Zod schema defining mastermind villain archetypes. */
export const VillainArchetypeSchema = z.object({
  id: z.string(),
  name: z.string(),
  goals: z.array(z.string()),
  recruitmentPreferences: z.object({
    targetTags: zTagArray(),
    leverageWeight: z.record(LeverageTypeEnum, z.number())
  })
});
/** Inferred type for villain archetypes. */
export type VillainArchetype = z.infer<typeof VillainArchetypeSchema>;

/** Zod schema defining scheme mutation changes applied to areas. */
export const SchemePhaseMutationSchema = z.object({
  targetAreaId: zRef('area', { inlineCreateTarget: 'area' }),
  addedTags: zTagArray().optional(),
  budgetModifier: z.number().int().optional(),
  encounterProfileId: zRef('encounterProfile', { inlineCreateTarget: 'encounterProfile' }).optional(),
  subBiomes: z.record(z.string(), z.number().positive().max(1)).optional()
});
/** Inferred type for scheme phase mutations. */
export type SchemePhaseMutation = z.infer<typeof SchemePhaseMutationSchema>;

/** Zod schema for reusable phase blocks (ingredients). */
export const PhaseBlockSchema = z.object({
  id: z.string(),
  requiredAgreements: z.number().int().nonnegative(),
  missionIntents: z.array(z.string()),
  mutations: z.array(SchemePhaseMutationSchema).optional(),
  narrativeVerb: z.string().default('operate'),
  evidenceTags: zTagArray().default([])
});
/** Inferred type for phase blocks. */
export type PhaseBlock = z.infer<typeof PhaseBlockSchema>;

/** Zod schema for scheme recipes (constraints/blueprints). */
export const SchemeRecipeSchema = withEditorMeta(
  z.object({
    id: z.string(),
    villainArchetypeId: zRef('villain', { inlineCreateTarget: 'villain' }),
    phaseLength: z.number().int().positive().default(3),
    phaseTags: zTagArray().optional()
  }),
  { widgetHint: 'scheme_graph', workbenchGroup: 'narrative_workbench' }
);
/** Inferred type for scheme recipes. */
export type SchemeRecipe = z.infer<typeof SchemeRecipeSchema>;

/** Zod schema defining tag configuration metadata. */
export const TagDefinitionSchema = z.object({
  category: z.string(),
  color: zColor(),
  description: z.string(),
  barks: z.record(z.string(), z.array(z.string())).optional()
});
/** Inferred type for a tag definition. */
export type TagDefinition = z.infer<typeof TagDefinitionSchema>;

/** Zod schema for matching entity targets in reactions. */
export const ReactionEntityMatcherSchema = z.object({
  targetType: z.literal('entity'),
  tags: zTagArray().optional(),
  traits: zRefArray('trait').optional(),
  categories: z.array(z.string()).optional(),
  entityId: zRef('entity', { inlineCreateTarget: 'entity' }).optional()
});
/** Inferred type for dynamic reaction entity matcher. */
export type ReactionEntityMatcher = z.infer<typeof ReactionEntityMatcherSchema>;

/** Zod schema for matching tile targets in reactions. */
export const ReactionTileMatcherSchema = z.object({
  targetType: z.literal('tile'),
  tags: zTagArray().optional(),
  tileId: zRef('tile', { inlineCreateTarget: 'tile' }).optional(),
  fieldTypes: zRefArray('field').optional()
});
/** Inferred type for dynamic reaction tile matcher. */
export type ReactionTileMatcher = z.infer<typeof ReactionTileMatcherSchema>;

/** Zod schema for matching generic target types (entities or tiles) in reactions. */
export const ReactionTargetMatcherSchema = z.discriminatedUnion('targetType', [
  ReactionEntityMatcherSchema,
  ReactionTileMatcherSchema
]);
/** Inferred type for dynamic reaction target matcher. */
export type ReactionTargetMatcher = z.infer<typeof ReactionTargetMatcherSchema>;

/** Zod schema for matching target context (like faction standings) in reactions. */
export const ReactionContextMatcherSchema = z.object({
  factionStanding: z
    .object({
      factionId: zRef('faction'),
      min: z.number().int().optional(),
      max: z.number().int().optional()
    })
    .optional()
});
/** Inferred type for dynamic reaction context matcher. */
export type ReactionContextMatcher = z.infer<typeof ReactionContextMatcherSchema>;

/** Zod schema for tag-driven reactions. */
export const ReactionDefinitionSchema = z.object({
  id: z.string(),
  verb: z.string(),
  priority: z.number().int().default(0),
  sourceMatcher: ReactionTargetMatcherSchema,
  targetMatcher: ReactionTargetMatcherSchema,
  contextMatcher: ReactionContextMatcherSchema.optional(),
  consequences: z.array(ConsequenceActionSchema),
  message: z.string().optional()
});
/** Inferred type for a reaction definition. */
export type ReactionDefinition = z.infer<typeof ReactionDefinitionSchema>;

/** Zod schema defining templates for procedural quests and repeatable civic notice-board jobs. */
export const ProceduralQuestTemplateSchema = z.object({
  id: z.string(),
  titleTemplate: z.string(),
  descriptionTemplate: z.string(),
  objectiveType: z.enum(['kill', 'gather', 'explore', 'talk', 'deliver', 'work_shift', 'escort', 'skill_performance']),
  boardCategory: z.enum(['delivery', 'farmhand', 'harvest', 'tavern_shift', 'escort', 'street_performance']).optional(),
  repeatable: z.boolean().optional(),
  targetTags: zTagArray().optional(),
  targetFactions: zRefArray('faction').optional(),
  targetIdFallback: zRef('entity_or_item').optional(),
  amountRange: z.tuple([z.number(), z.number()]),
  rewardXpMultiplier: z.number(),
  currencyReward: z.number().int().nonnegative().optional(),
  fameReward: z.number().int().optional(),
  standingFactionId: zRef('faction').optional(),
  standingReward: z.number().int().optional(),
  skillId: zRef('skill').optional(),
  skillDc: z.number().int().optional(),
  workShiftTurns: z.number().int().positive().optional()
});
/** Inferred type for procedural quest templates. */
export type ProceduralQuestTemplate = z.infer<typeof ProceduralQuestTemplateSchema>;

/** Zod schema defining dynamic relationship milestone triggers. */
export const RelationshipThresholdSchema = z.object({
  axis: z.string(),
  operator: z.enum(['>=', '<=', '==']),
  value: z.number().int(),
  consequence: ConsequenceActionSchema
});
/** Inferred type for a relationship threshold definition. */
export type RelationshipThreshold = z.infer<typeof RelationshipThresholdSchema>;

/** Zod schema for one candidate entry rolled by a seeded preference pool. */
export const PreferenceRollCandidateSchema = z.object({
  tag: z.string().min(1),
  kind: z.enum(['affinity', 'taboo', 'attraction', 'excluded_attraction']).default('affinity'),
  weightRange: z.tuple([z.number().int().min(-100).max(100), z.number().int().min(-100).max(100)]).optional()
});
/** Inferred type for a preference roll candidate. */
export type PreferenceRollCandidate = z.infer<typeof PreferenceRollCandidateSchema>;

/** Zod schema defining a layered species/culture/individual preference generation pool. */
export const PreferencePoolDefinitionSchema = z.object({
  id: z.string().min(1),
  layer: z.enum(['species', 'culture', 'individual', 'composite']).default('individual'),
  matchTagsAny: z.array(z.string()).default([]),
  matchFactionIds: z.array(z.string()).default([]),
  baseAffinities: z.record(z.string(), z.number().int().min(-100).max(100)).default({}),
  baseTabooTags: z.array(z.string()).default([]),
  baseAttractionTags: z.array(z.string()).default([]),
  baseExcludedAttractionTags: z.array(z.string()).default([]),
  rollCountRange: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]).default([0, 0]),
  rollCandidates: z.array(PreferenceRollCandidateSchema).default([])
});
/** Inferred type for a preference pool definition. */
export type PreferencePoolDefinition = z.infer<typeof PreferencePoolDefinitionSchema>;

/** Zod enum for multi-dimensional relationship exclusivity dimensions (`§Q.2`). */
export const ExclusivityDimensionSchema = z.enum(['emotional', 'physical']);
/** Inferred type for an exclusivity dimension. */
export type ExclusivityDimension = z.infer<typeof ExclusivityDimensionSchema>;

/**
 * Zod enum for declarative relationship exclusivity scopes (`§Q.2`).
 * Monogamy (`'strict_dyad'`) is never assumed by default unless declared by the bond or culture.
 */
export const ExclusivityAllowedScopeSchema = z.enum([
  'none',
  'strict_dyad',
  'within_household',
  'within_clan_or_faction',
  'within_culture',
  'rank_asymmetric'
]);
/** Inferred type for an allowed exclusivity scope. */
export type ExclusivityAllowedScope = z.infer<typeof ExclusivityAllowedScopeSchema>;

/** Zod schema for a single declarative exclusivity clause on a `BondTypeDefinition`. */
export const ExclusivityClauseSchema = z
  .object({
    dimension: ExclusivityDimensionSchema,
    allowedScope: ExclusivityAllowedScopeSchema.default('none'),
    maxPartners: z.number().int().positive().optional(),
    requiredPartnerSocialRankMaxOffset: z.number().int().optional(),
    breachModifierId: z.string().min(1).default('exclusivity_betrayal'),
    breachModifierLabel: z.string().min(1).default('Betrayed relationship exclusivity'),
    breachOpinionValue: z.number().int().max(0).default(-45),
    breachAxisDeltas: z.record(z.string(), z.number().int()).default({
      affection: -35,
      loyalty: -40,
      resentment: 45
    }),
    witnessAddsPersonalGrudge: z.boolean().default(true)
  })
  .strict();
/** Inferred type for a bond exclusivity clause. */
export type ExclusivityClause = z.infer<typeof ExclusivityClauseSchema>;

/** Zod schema for a Tier 1 typed `StatModifier` specification reusable by bonds and deity favor boons (`Rule #19`). */
export const Tier1StatModifierSpecSchema = z
  .object({
    targetStat: z.string().min(1),
    value: z.number(),
    bonusType: z.string().min(1).default('untyped')
  })
  .strict();
/** Inferred type for a Tier 1 stat modifier specification. */
export type Tier1StatModifierSpec = z.infer<typeof Tier1StatModifierSpecSchema>;

/** Backward-compatible alias for {@link Tier1StatModifierSpecSchema}. */
export const BondTacticalStatModifierSpecSchema = Tier1StatModifierSpecSchema;
/** Backward-compatible alias for {@link Tier1StatModifierSpec}. */
export type BondTacticalStatModifierSpec = Tier1StatModifierSpec;

/** Zod schema for a Wildermyth-style tactical combat synergy granted when fighting near a bonded actor (`§R`). */
export const BondTacticalSynergyDefinitionSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    maxRangeTiles: z.number().int().positive().default(3),
    requirePartnerInjured: z.boolean().optional(),
    dnd35eModifiers: z.array(BondTacticalStatModifierSpecSchema).default([]),
    classicAttackBonus: z.number().int().default(0),
    classicDefenseBonus: z.number().int().default(0)
  })
  .strict();
/** Inferred type for a bond tactical synergy definition. */
export type BondTacticalSynergyDefinition = z.infer<typeof BondTacticalSynergyDefinitionSchema>;

/** Zod schema for a declarative relationship bond type in `bond_types.json` (`bondTypes`). */
export const BondTypeDefinitionSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    category: z.enum(['platonic', 'romantic', 'familial', 'feudal', 'adversarial']).default('platonic'),
    polarity: z.enum(['positive', 'negative', 'neutral']).default('positive'),
    reciprocalByDefault: z.boolean().default(true),
    defaultStrength: z.number().int().min(0).max(100).default(75),
    roleTags: z.array(z.string()).default([]),
    exclusivityClauses: z.array(ExclusivityClauseSchema).default([]),
    tacticalSynergies: z.array(BondTacticalSynergyDefinitionSchema).default([])
  })
  .strict();
/** Inferred type for a bond type definition. */
export type BondTypeDefinition = z.infer<typeof BondTypeDefinitionSchema>;

/** Zod enum for Cartridge interpersonal eligibility categories (`RulesetContract.evaluateInterpersonalEligibility`). */
export const InterpersonalEligibilityCategorySchema = z.enum([
  'general',
  'romance',
  'intimacy',
  'reproduction',
  'taming'
]);
/** Inferred type for an interpersonal eligibility category. */
export type InterpersonalEligibilityCategory = z.infer<typeof InterpersonalEligibilityCategorySchema>;

/** Zod enum for high-level social action categories. */
export const SocialActionCategorySchema = z.enum([
  'conversational',
  'friendly',
  'empathetic',
  'romantic',
  'intimate',
  'coercive',
  'hostile',
  'tactical',
  'gift',
  'beast'
]);
/** Inferred type for a social action category. */
export type SocialActionCategory = z.infer<typeof SocialActionCategorySchema>;

/** Zod schema for a timed opinion modifier emitted by a social action outcome. */
export const SocialActionTimedModifierSpecSchema = z
  .object({
    modifierId: z.string().min(1),
    label: z.string().min(1),
    value: z.number().int(),
    decayPerDay: z.number().nonnegative().default(2),
    maxStacks: z.number().int().positive().optional()
  })
  .strict();

/** Zod schema for a bond grant emitted by a social action outcome. */
export const SocialActionBondGrantSpecSchema = z
  .object({
    bondKind: zRef('bondType', { inlineCreateTarget: 'bondType' }).min(1),
    strength: z.number().int().min(0).max(100).default(75),
    reciprocal: z.boolean().default(true)
  })
  .strict();

/** Zod schema for a directed axis, bond, and timed opinion modifier outcome produced by a social action. */
export const SocialActionOpinionOutcomeSchema = z
  .object({
    axisDeltas: z.record(z.string(), z.number().int()).optional(),
    opinionModifier: SocialActionTimedModifierSpecSchema.optional(),
    addBond: SocialActionBondGrantSpecSchema.optional(),
    removeBondKinds: zRefArray('bondType').optional(),
    removeBondRoleTagsAny: zTagArray().optional()
  })
  .strict();
/** Inferred type for a social action opinion outcome. */
export type SocialActionOpinionOutcome = z.infer<typeof SocialActionOpinionOutcomeSchema>;

/** Zod schema for a declarative social action in `social_actions.json` (`socialActions`). */
export const SocialActionDefinitionSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().min(1).optional(),
    category: SocialActionCategorySchema,
    eligibilityCategory: InterpersonalEligibilityCategorySchema.default('general'),
    exclusivityDimension: ExclusivityDimensionSchema.optional(),
    skillId: zRef('skill').min(1).optional(),
    resistanceFacetKey: z.string().min(1).optional(),
    baseDc: z.number().int().optional(),
    patienceCost: z.number().int().min(0).default(15),
    cooldownHours: z.number().min(0).default(0),
    requiresPrivacy: z.boolean().default(false),
    minEncounterMomentum: z.number().int().min(0).optional(),
    minOpinion: z.number().int().min(-100).max(100).optional(),
    requiredAxesMin: z.record(z.string(), z.number().int()).optional(),
    requiredAxesMax: z.record(z.string(), z.number().int()).optional(),
    requiredBondsAny: zRefArray('bondType').optional(),
    forbiddenBondsAny: zRefArray('bondType').optional(),
    consumesItemFromInventory: z.boolean().default(false),
    itemFilterMode: z.enum(['any_gift', 'target_feed_tags']).optional(),
    opensGiftPicker: z.boolean().optional(),
    giftAlwaysSucceeds: z.boolean().optional(),
    taming: z
      .object({
        rulesetCheckMode: z.enum(['wild_empathy', 'rear_wild']).optional(),
        requireRulesetSupport: z.boolean().default(false),
        baseBondGain: z.number().int().min(0).default(0),
        lovedItemBondBonus: z.number().int().min(0).default(0)
      })
      .strict()
      .optional(),
    secretHookAction: z.enum(['confront_secret', 'expose_secret', 'call_in_hook']).optional(),
    contestPowerAxis: z.string().min(1).optional(),
    traitModifierKey: z.string().min(1).optional(),
    affectsMerchantMarkup: z.boolean().optional(),
    memoryCounterKey: z.enum(['timesIntimidated', 'timesTalked']).optional(),
    triggersReproduction: z.boolean().optional(),
    countsAsPositiveMomentum: z.boolean().optional(),
    replyCategoryOnSuccess: z.string().min(1).optional(),
    replyCategoryOnFailure: z.string().min(1).optional(),
    nonVerbal: z.boolean().default(false),
    requiresKnownSecret: z.boolean().optional(),
    requiresUsableHook: z.boolean().optional(),
    requiredSelfTagsAll: z.array(z.string().min(1)).optional(),
    requiredSelfTagsAny: z.array(z.string().min(1)).optional(),
    requiredSelfTagsNone: z.array(z.string().min(1)).optional(),
    allowedStartingAttitudes: z
      .array(z.enum(['hostile', 'unfriendly', 'indifferent', 'neutral', 'friendly', 'helpful']))
      .optional(),
    requiresSettlement: z.boolean().optional(),
    requiresLanguageBarrier: z.boolean().optional(),
    dcFormula: z.enum(['fixed', 'diplomacy_attitude_ladder', 'intimidate_opposed']).optional(),
    differentCreatureTypeDcDelta: z.number().int().optional(),
    actionCost: z.enum(['standard', 'full_round', 'minute', 'narrative']).optional(),
    actionDurationTurns: z.number().int().positive().optional(),
    temporaryAttitudeShift: z
      .object({
        durationTurns: z.number().int().positive(),
        postExpiryStepDelta: z.number().int().optional(),
        postExpiryDurationTurns: z.number().int().positive().optional(),
        maxStepUp: z.number().int().positive().optional()
      })
      .strict()
      .optional(),
    grantsTemporaryComprehension: z
      .object({
        durationTurns: z.number().int().positive(),
        targetScoped: z.boolean().default(true)
      })
      .strict()
      .optional(),
    grantsSupplierAccess: z
      .object({
        durationTurns: z.number().int().positive(),
        categoryStepBonus: z.number().int().optional(),
        markupMultiplier: z.number().positive().optional()
      })
      .strict()
      .optional(),
    onSuccess: SocialActionOpinionOutcomeSchema.optional(),
    onFailure: SocialActionOpinionOutcomeSchema.optional()
  })
  .strict();
/** Inferred type for a declarative social action definition. */
export type SocialActionDefinition = z.infer<typeof SocialActionDefinitionSchema>;

/** Comparison operators supported by Stage 2 Ruskin `DialogueFactPredicateSchema`. */
export const DialogueFactOperatorSchema = z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'includes', 'not_includes']);
/** Inferred type for a dialogue fact predicate operator. */
export type DialogueFactOperator = z.infer<typeof DialogueFactOperatorSchema>;

/** Single predicate matching a key in the 11-building-block `DialogueContextFactBag`. */
export const DialogueFactPredicateSchema = z
  .object({
    factKey: z.string().min(1),
    op: DialogueFactOperatorSchema,
    value: z.union([z.string(), z.number(), z.boolean()])
  })
  .strict();
/** Inferred type for a dialogue fact predicate. */
export type DialogueFactPredicate = z.infer<typeof DialogueFactPredicateSchema>;

/** Weighted fuzzy boost predicate for Stage 2 Ruskin dialogue rule scoring (`§P.2`). */
export const WeightedDialogueFactPredicateSchema = z
  .object({
    predicate: DialogueFactPredicateSchema,
    weight: z.number()
  })
  .strict();
/** Inferred type for a weighted dialogue fact predicate. */
export type WeightedDialogueFactPredicate = z.infer<typeof WeightedDialogueFactPredicateSchema>;

/** Zod schema for a Stage 2 Ruskin contextual dialogue rule in `dialogue_pools.json` (`dialoguePools`) and deity whispers (`M209`). */
export const DialogueSnippetRuleSchema = z
  .object({
    id: z.string().min(1),
    category: z.string().min(1),
    priority: z.number().int().default(0),
    cooldownTurns: z.number().int().min(0).optional(),
    allOf: z.array(DialogueFactPredicateSchema).default([]),
    anyOf: z.array(DialogueFactPredicateSchema).optional(),
    noneOf: z.array(DialogueFactPredicateSchema).optional(),
    scoreBoostIf: z.array(WeightedDialogueFactPredicateSchema).optional(),
    templates: z.array(z.string().min(1)).default([]),
    slotPools: z.record(z.string().min(1), z.array(z.string().min(1))).optional()
  })
  .strict();
/** Inferred type for a Stage 2 procedural dialogue snippet rule. */
export type DialogueSnippetRule = z.infer<typeof DialogueSnippetRuleSchema>;

/** Polarity of a unified `DeedReactionRule` evaluation outcome. */
export const DeedReactionPolaritySchema = z.enum(['approve', 'disapprove', 'edict', 'anathema']);
/** Inferred type for `DeedReactionRule.polarity`. */
export type DeedReactionPolarity = z.infer<typeof DeedReactionPolaritySchema>;

/** Severity weight of a unified `DeedReactionRule`. */
export const DeedReactionSeveritySchema = z.enum(['minor', 'moderate', 'major', 'mortal']);
/** Inferred type for `DeedReactionRule.severity`. */
export type DeedReactionSeverity = z.infer<typeof DeedReactionSeveritySchema>;

/** Unified tag-conditional approval/disapproval rule reusable across NPCs, Factions/Laws, and Deities (`M208`/`M209`). */
export const DeedReactionRuleSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1).optional(),
    polarity: DeedReactionPolaritySchema.default('approve'),
    severity: DeedReactionSeveritySchema.default('moderate'),
    deedTagsAny: z.array(z.string().min(1)).default([]),
    deedTagsAll: z.array(z.string().min(1)).default([]),
    effectTagsAny: z.array(z.string().min(1)).default([]),
    targetTagsAny: z.array(z.string().min(1)).default([]),
    targetTagsAll: z.array(z.string().min(1)).default([]),
    targetTagsNone: z.array(z.string().min(1)).default([]),
    opinionDelta: z.number().int().default(0),
    standingDelta: z.number().int().default(0),
    fameDelta: z.number().int().default(0),
    infamyDelta: z.number().int().default(0),
    favorDelta: z.number().int().default(0),
    penanceAdded: z.number().int().nonnegative().default(0),
    axisDeltas: z.record(z.string(), z.number().int()).optional(),
    addsPersonalGrudge: z.boolean().default(false),
    whisperText: z.string().min(1).optional(),
    barkText: z.string().min(1).optional()
  })
  .strict();
/** Inferred type for a unified `DeedReactionRule`. */
export type DeedReactionRule = z.infer<typeof DeedReactionRuleSchema>;

/** Criminal offense pricing and settlement policy entry inside a `LawProfileDefinition`. */
export const CrimeOffenseRuleSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    deedTagsAny: z.array(z.string().min(1)).min(1),
    targetTagsNone: z.array(z.string().min(1)).default([]),
    baseFineUnits: z.number().int().nonnegative().default(DEFAULT_OFFENSE_FINE_UNITS),
    infamyDelta: z.number().int().nonnegative().default(DEFAULT_OFFENSE_INFAMY_GAIN),
    arrestable: z.boolean().default(true),
    confiscateStolen: z.boolean().default(true),
    allowFineSettlement: z.boolean().default(true),
    allowBribe: z.boolean().default(true),
    jailTurnsOverride: z.number().int().positive().optional()
  })
  .strict();
/** Inferred type for a jurisdictional criminal offense rule. */
export type CrimeOffenseRule = z.infer<typeof CrimeOffenseRuleSchema>;

/** Declarative regional jurisdiction law, crime tariff, guard settlement, and deed-reaction profile (`law_profiles.json`). */
export const LawProfileDefinitionSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    factionId: zRef('faction', { workbenchGroup: 'deity_law_workbench' }).min(1),
    areaIds: zRefArray('area', { inlineCreateTarget: 'area', workbenchGroup: 'deity_law_workbench' }).default([]),
    guardTagsAny: zTagArray().default(['role:guard', 'guard']),
    bribeMultiplier: z.number().positive().default(DEFAULT_BRIBE_MULTIPLIER),
    bribeBaseDc: z.number().int().positive().default(DEFAULT_BRIBE_BASE_DC),
    jailTurnsPerFineUnit: z.number().nonnegative().default(DEFAULT_JAIL_TURNS_PER_FINE_UNIT),
    minJailTurns: z.number().int().positive().default(DEFAULT_MIN_JAIL_TURNS),
    contrabandItemTags: zTagArray().default([]),
    offenses: z.array(CrimeOffenseRuleSchema).default([]),
    deedReactionRules: z.array(DeedReactionRuleSchema).default([])
  })
  .strict();
/** Inferred type for a declarative regional law profile definition. */
export type LawProfileDefinition = z.infer<typeof LawProfileDefinitionSchema>;

/** Kind of worshiped or revered power modeled by a `DeityDefinition` (`M209`). */
export const PatronKindSchema = z.enum(['deity', 'pantheon', 'philosophy', 'spirit', 'patron']);
/** Inferred type for `DeityDefinition.patronKind`. */
export type PatronKind = z.infer<typeof PatronKindSchema>;

/** Positive piety tier keys granting passive Layer B favor boons (`M209`). */
export const DeityFavorTierKeySchema = z.enum(['favored', 'chosen']);
/** Inferred type for a favor-tier boon key. */
export type DeityFavorTierKey = z.infer<typeof DeityFavorTierKeySchema>;

/** Layer B passive boon package granted at `'favored'` or `'chosen'` piety tier (`sourcePath: "religion:<deityId>/tier:<tier>"`). */
export const DeityFavorTierBoonSchema = z
  .object({
    label: z.string().min(1).optional(),
    dnd35eModifiers: z.array(Tier1StatModifierSpecSchema).default([]),
    classicAttackBonus: z.number().int().default(0),
    classicDefenseBonus: z.number().int().default(0),
    grantedTags: zTagArray().default([])
  })
  .strict();
/** Inferred type for a favor-tier passive boon package. */
export type DeityFavorTierBoon = z.infer<typeof DeityFavorTierBoonSchema>;

/**
 * Declarative Tier 1 Console Deity, Pantheon, Spirit, Patron, or Philosophy definition (`deities.json`, `M209`).
 * Composes shared Console primitives (`tagAffinities`, `tabooTags`, `DeedReactionRule`, `ConsequenceAction`,
 * `DialogueSnippetRule`, and `Tier1StatModifierSpec`) rather than bespoke religion-only mini-languages.
 */
export const DeityDefinitionSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    title: z.string().min(1).optional(),
    patronKind: PatronKindSchema.default('deity'),
    description: z.string().min(1).optional(),
    symbol: z.string().min(1).optional(),
    portfolio: z.string().min(1).optional(),
    /** Optional entity template ID (`entities.json`) used when this patron manifests an incarnate Avatar/Herald in the world. */
    avatarTemplateId: zRef('entity', { inlineCreateTarget: 'entity', workbenchGroup: 'deity_law_workbench' })
      .min(1)
      .optional(),
    domains: zRefArray('domain', { workbenchGroup: 'deity_law_workbench' }).default([]),
    favoredWeaponId: zRef('item', { inlineCreateTarget: 'item', workbenchGroup: 'deity_law_workbench' })
      .min(1)
      .optional(),
    deityAlignment: z.string().min(1).optional(),
    oneStepAlignmentRule: z.boolean().optional(),
    homePlane: z.string().min(1).optional(),
    allowedAlignments: z.array(z.string().min(1)).optional(),
    /**
     * Unified `-100..+100` affinity map (same primitive as `PreferencesComponent.tagAffinities`) encoding:
     * - Allied/rival faiths (`deity:<id>`)
     * - Favored/enemy factions, races, creature types & alignments (`faction:*`, `race:*`, `type:*`, `alignment:*`)
     * - Graduated *Elona/Elin* altar offering preferences (`sun`, `healing`, `food`, `scroll`, `metal`, `category:weapon`, etc.).
     */
    tagAffinities: z.record(z.string(), z.number().int().min(-100).max(100)).default({}),
    /** Hard taboos & abhorrences (same primitive as `PreferencesComponent.tabooTags`). */
    tabooTags: zTagArray({ workbenchGroup: 'deity_law_workbench' }).default([]),
    /** If false, enforces a strict *Elona*-style altar diet where unmatched neutral offerings are refused without consumption. */
    acceptUnmatchedOfferings: z.boolean().default(true),
    /** Multiplier scaling item base value into offering favor (0 disables value scaling). */
    offeringValueWeight: z.number().nonnegative().default(1),
    /** Unified edicts & anathemas evaluated via `evaluateDeedReactionRules` (`M208`). */
    deedReactionRules: z.array(DeedReactionRuleSchema).default([]),
    /** Passive Layer B boons active while at `'favored'` or `'chosen'` tier with 0 penance debt. */
    favorTierBoons: z
      .object({
        favored: DeityFavorTierBoonSchema.optional(),
        chosen: DeityFavorTierBoonSchema.optional()
      })
      .strict()
      .default({}),
    /** Rival shrine conversion policy. */
    altarTakeover: z
      .object({
        allowed: z.boolean().default(true),
        minFavorTier: z.enum(['neutral', 'favored', 'chosen']).default('favored'),
        favorBonusOnSuccess: z.number().int().nonnegative().default(15),
        desecrationSeverity: z.number().int().positive().default(70)
      })
      .strict()
      .optional(),
    /** Cooldown-gated prayer interventions executing standard Console `ConsequenceAction[]`. */
    prayerInterventions: z
      .object({
        cooldownTurns: z.number().int().nonnegative().default(200),
        nonlethalRebuke: z.boolean().default(true),
        favoredAid: z.array(ConsequenceActionSchema).default([]),
        chosenAid: z.array(ConsequenceActionSchema).default([]),
        anathemaRebuke: z.array(ConsequenceActionSchema).default([])
      })
      .strict()
      .optional(),
    /** Apostasy & shrine-desecration wrath executing standard Console `ConsequenceAction[]`. */
    apostasyWrath: z
      .object({
        durationTurns: z.number().int().nonnegative().default(100),
        penanceDebtAdded: z.number().int().nonnegative().optional(),
        consequences: z.array(ConsequenceActionSchema).default([])
      })
      .strict()
      .optional(),
    /** Diegetic god whispers reusing standard Ruskin `DialogueSnippetRule[]`. */
    whisperSnippets: z.array(DialogueSnippetRuleSchema).default([])
  })
  .strict();
/** Inferred type for a Tier 1 Console deity/patron/philosophy definition. */
export type DeityDefinition = z.infer<typeof DeityDefinitionSchema>;
