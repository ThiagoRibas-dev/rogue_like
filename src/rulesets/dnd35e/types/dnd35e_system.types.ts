import { z } from 'zod';
import type { CampaignData } from '../../../types/campaign.types.ts';
import { LifeStageTableSchema, SpeciesCompatibilityRuleSchema } from '../../../types/lifecycle.types.ts';
import {
  DemographicProfileDefinitionSchema,
  SettlementCategoryDefinitionSchema
} from '../../../types/campaign/settlement_demographics.ts';
import { DND35E_ALIGNMENT_TAG } from '../constants/protocol_keys.constants.ts';
import { DnD35AfflictionDefinitionSchema, type DnD35AfflictionDefinition } from '../afflictions/affliction_schemas.ts';
import { ContentSourceOriginSchema, DnD35AlignmentSchema, DnD35SaveTypeSchema } from './system/base_system.types.ts';
import {
  DnD35AcfSwapSchema,
  DnD35ActivatedAbilityDescriptorSchema,
  DnD35BonusTypeSchema,
  DnD35ChargeProfileSchema,
  DnD35ClassFeatureDetailSchema,
  DnD35ClassLevelStackingOverrideSchema,
  DnD35CohortGrantProfileSchema,
  DnD35CompanionAcquisitionDescriptorSchema,
  DnD35ConditionDefinitionSchema,
  DnD35DeclarativeModifierSchema,
  DnD35DeityDefinitionSchema,
  DnD35DomainDefinitionSchema,
  DnD35EffectBundleSchema,
  DnD35EssentiaReceptacleDescriptorSchema,
  DnD35HandleAnimalTargetOverrideSchema,
  DnD35HdTieredFeatEffectSchema,
  DnD35InvariantProfileSchema,
  DnD35ItemCreationProfileSchema,
  DnD35ManifestedWeaponProfileSchema,
  DnD35MetaSlaDescriptorSchema,
  DnD35PassiveAuraSchema,
  DnD35PerformanceDurationModifierSchema,
  DnD35PerformanceEligibilityOverrideSchema,
  DnD35PoolActionCostOverrideSchema,
  DnD35RitualProfileSchema,
  DnD35RuleOverrideEntrySchema,
  DnD35ScalingPoolContributionSchema,
  DnD35SkillActionCostOverrideSchema,
  DnD35SkillSubstitutionSchema,
  DnD35SneakAttackRiderSchema,
  DnD35SpecialAttackUnitSchema,
  DnD35SpellListExpansionSchema,
  DnD35StealArcanaDomainSchema,
  DnD35StealArcanaProfileSchema,
  DnD35SummonLadderDescriptorSchema,
  DnD35TacticalOptionSchema,
  DnD35TeamworkBenefitDescriptorSchema,
  DnD35VariableDialAdjustmentSchema,
  DnD35WeaponStrikeRiderSchema,
  PrerequisiteNodeSchema
} from './system/effect_system.types.ts';
import {
  DnD35ArchetypeSchema,
  DnD35CreatureTypeEngineSchema,
  DnD35RaceDefinitionSchema,
  DnD35SubtypeDefinitionSchema,
  DnD35TemplateSchema
} from './system/creature_system.types.ts';
import {
  DnD35CraftingRulesSchema,
  DnD35ItemDefinitionSchema,
  DnD35ItemEnhancementSchema,
  type DnD35ItemDefinition
} from './system/item_system.types.ts';
export * from './system/incarnum_system.types.ts';
import { DnD35ClassMeldshaperProfileSchema, DnD35SoulmeldDefinitionSchema } from './system/incarnum_system.types.ts';

// Re-export base types and schemas
export * from './system/base_system.types.ts';

// Re-export effect types and schemas
export * from './system/effect_system.types.ts';
import { DnD35NextRoundSaveRetrySchema, DnD35SubstanceDetectionProfileSchema } from './system/effect_system.types.ts';

// Re-export creature and race types and schemas
export * from './system/creature_system.types.ts';

// Re-export item types and schemas
export * from './system/item_system.types.ts';

// Re-export spell types and schemas
export * from './system/spell_system.types.ts';
import { DnD35SpellDefinitionSchema } from './system/spell_system.types.ts';
export * from './system/psionics_system.types.ts';
import {
  DnD35MetapsionicDescriptorSchema,
  DnD35PsionicClassProfileSchema,
  DnD35PsionicFocusRiderSchema,
  DnD35PsionicMantleDefinitionSchema,
  DnD35PsionicPowerDefinitionSchema
} from './system/psionics_system.types.ts';

// Re-export maneuver types and schemas
export * from './system/maneuver_system.types.ts';
import {
  DnD35ClassInitiatorProfileSchema,
  DnD35InitiatorRecoveryModeSchema,
  DnD35ManeuverDefinitionSchema
} from './system/maneuver_system.types.ts';
export * from './system/pact_magic_system.types.ts';
import { DnD35ClassPactBinderProfileSchema, DnD35VestigeDefinitionSchema } from './system/pact_magic_system.types.ts';
export * from './system/shadow_magic_system.types.ts';
import {
  DnD35ClassShadowMagicProfileSchema,
  DnD35ShadowMysteryDefinitionSchema
} from './system/shadow_magic_system.types.ts';
export * from './system/truename_magic_system.types.ts';
import {
  DnD35ClassTruenamerProfileSchema,
  DnD35TruenameUtteranceDefinitionSchema
} from './system/truename_magic_system.types.ts';

/** Canonical Prestige Class advancement subsystem slot keys across all D&D 3.5e subsystems. */
export const DnD35PrestigeSubsystemKeySchema = z.enum([
  'arcane',
  'divine',
  'any_spellcasting',
  'martial_initiator',
  'psionics',
  'shadow_magic',
  'pact_binding',
  'truenaming',
  'incarnum'
]);

/** Zod schema for a single row in a class's level-by-level progression table (levels 1..maxLevel). */
export const DnD35ClassLevelRowSchema = z.object({
  level: z.number().int().positive(),
  bab: z.number().int().nonnegative(),
  fortSave: z.number().int().nonnegative(),
  refSave: z.number().int().nonnegative(),
  willSave: z.number().int().nonnegative(),
  features: z.array(z.string()).default([]),
  bonusFeatSlot: z.boolean().optional(),
  spellsPerDay: z.record(z.string(), z.number().int().nonnegative()).optional(),
  domainSpellSlots: z.record(z.string(), z.number().int().nonnegative()).optional(),
  spellsKnown: z.record(z.string(), z.number().int().nonnegative()).optional(),
  advancesSpellcasting: z.enum(['arcane', 'divine', 'both', 'any']).optional(),
  advancesSubsystems: z.array(DnD35PrestigeSubsystemKeySchema).optional(),
  scalingValues: z.record(z.string(), z.union([z.number(), z.string()])).optional()
});
/** Inferred type for a single class level progression row. */
export type DnD35ClassLevelRow = z.infer<typeof DnD35ClassLevelRowSchema>;

/** Zod schema for a declarative character class definition (`classes.json` & `classes/<id>.json`). */
export const DnD35ClassDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceOrigin: ContentSourceOriginSchema.default('srd'),
  isPrestige: z.boolean().default(false),
  isNpcClass: z.boolean().default(false),
  maxLevel: z.number().int().positive().default(20),
  hitDieSides: z.union([z.literal(4), z.literal(6), z.literal(8), z.literal(10), z.literal(12)]),
  skillPointsPerLevel: z.number().int().nonnegative(),
  classSkills: z.array(z.string()).default([]),
  grantsLiteracy: z.boolean().default(true),
  supportsArcaneSchoolSpecialization: z.boolean().optional(),
  grantsDomainCount: z.number().int().positive().optional(),
  casterLevelFormula: z.enum(['full', 'half_from_4', 'half']).optional(),
  spellListAliasIds: z.array(z.string()).default([]),
  defaultAnimalCompanionId: z.string().optional(),
  castingMode: z.enum(['none', 'prepared', 'spontaneous', 'innate']).default('none'),
  castingTradition: z.enum(['none', 'arcane', 'divine']).default('none'),
  spellAcquisitionMode: z
    .enum(['none', 'spellbook_scribed', 'spontaneous_known', 'prayerbook_full_list', 'spontaneous_full_list'])
    .optional(),
  castingKeyAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
  saveDcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
  bonusSlotsAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
  addsDomainSpellsToKnown: z.boolean().optional(),
  allowedAlignments: z.array(DnD35AlignmentSchema).optional(),
  forbidOpposedAlignmentSpells: z.boolean().default(false),
  disallowTrueNeutralForNonNeutralDeity: z.boolean().default(false),
  startingGoldDice: z.string().optional(),
  averageStartingGoldGp: z.number().nonnegative().optional(),
  defaultStartingPackageId: z.string().optional(),
  prerequisites: PrerequisiteNodeSchema.optional(),
  proficiencies: z
    .object({
      weapons: z.array(z.string()).default([]),
      armor: z.array(z.string()).default([]),
      shields: z.array(z.string()).default([])
    })
    .optional(),
  progression: z.array(DnD35ClassLevelRowSchema).min(1),
  featureDetails: z.record(z.string(), DnD35ClassFeatureDetailSchema).default({}),
  acfSwaps: z.array(DnD35AcfSwapSchema).default([]),
  initiatorProfile: DnD35ClassInitiatorProfileSchema.optional(),
  meldshaperProfile: DnD35ClassMeldshaperProfileSchema.optional(),
  essentiaPoolBonus: z.number().int().nonnegative().optional(),
  essentiaReceptacles: z.array(DnD35EssentiaReceptacleDescriptorSchema).optional(),
  manifestedWeaponProfile: DnD35ManifestedWeaponProfileSchema.optional(),
  stealArcanaProfile: DnD35StealArcanaProfileSchema.optional(),
  pactBinderProfile: DnD35ClassPactBinderProfileSchema.optional(),
  psionicProfile: DnD35PsionicClassProfileSchema.optional(),
  shadowMagicProfile: DnD35ClassShadowMagicProfileSchema.optional(),
  truenamerProfile: DnD35ClassTruenamerProfileSchema.optional()
});
/** Inferred type for a declarative class definition. */
export type DnD35ClassDefinition = z.infer<typeof DnD35ClassDefinitionSchema>;

/** Zod schema for a declarative Skill Action inside a skill definition (`skills/<id>.json`). */
export const DnD35SkillActionDescriptorSchema = z.object({
  actionId: z.string(),
  name: z.string(),
  actionCost: z.enum(['none', 'free', 'move', 'standard', 'full_round', 'part_of_movement']),
  dc: z.number().int().optional(),
  opposedBySkill: z.string().optional(),
  description: z.string(),
  onSuccessModifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  onSuccessRuleOverrides: z.array(DnD35RuleOverrideEntrySchema).default([])
});
export type DnD35SkillActionDescriptor = z.infer<typeof DnD35SkillActionDescriptorSchema>;

/** Zod schema for a skill rank threshold grant (e.g. at 5 ranks unlock Dodge AC or grantedTags). */
export const DnD35SkillRankThresholdGrantSchema = z.object({
  minRanks: z.number().int().positive(),
  name: z.string().optional(),
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  ruleOverrides: z.array(DnD35RuleOverrideEntrySchema).default([]),
  grantedTags: z.array(z.string()).default([]),
  effectBundle: DnD35EffectBundleSchema.optional()
});
export type DnD35SkillRankThresholdGrant = z.infer<typeof DnD35SkillRankThresholdGrantSchema>;

/** Zod schema for a declarative skill definition (`skills/<id>.json`). */
export const DnD35SkillDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceOrigin: ContentSourceOriginSchema.default('srd'),
  skillGroup: z.enum(['general', 'knowledge', 'craft', 'perform', 'profession']).optional(),
  keyAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']),
  trainedOnly: z.boolean().default(false),
  acpMultiplier: z.union([z.literal(0), z.literal(1), z.literal(2)]).default(0),
  retryAllowed: z.boolean().default(true),
  take10Allowed: z.boolean().default(true),
  take20Allowed: z.boolean().default(true),
  isUsableActive: z.boolean().default(false),
  activeVerb: z.string().optional(),
  synergyFromSkills: z.array(z.string()).default([]),
  synergyNotes: z.string().optional(),
  actions: z.array(DnD35SkillActionDescriptorSchema).default([]),
  studiedCreatureTags: z.array(z.string()).default([]),
  rankThresholdModifiers: z.array(DnD35SkillRankThresholdGrantSchema).default([]),
  effectBundle: DnD35EffectBundleSchema.optional()
});
/** Inferred type for a declarative skill definition. */
export type DnD35SkillDefinition = z.infer<typeof DnD35SkillDefinitionSchema>;

/** Repeatable feat configuration distinguishing stacking vs targeted mechanics. */
export const DnD35FeatRepeatableSchema = z.object({
  mode: z.enum(['stacking', 'targeted']),
  targetCategory: z
    .enum([
      'weapon',
      'natural_weapon',
      'school',
      'skill',
      'ability',
      'class',
      'metamagic_feat',
      'maneuver',
      'stance',
      'soulmeld',
      'discipline',
      'power'
    ])
    .optional(),
  weaponProficiencyFilter: z.enum(['simple', 'martial', 'exotic']).optional(),
  allowedTargets: z.array(z.string()).optional(),
  maxRepeats: z.number().int().positive().optional()
});
export type DnD35FeatRepeatable = z.infer<typeof DnD35FeatRepeatableSchema>;

/** Structured metamagic feat descriptor (`feats/<id>.json`). */
export const DnD35MetamagicDescriptorSchema = z.object({
  slotLevelAdjustment: z.number().int().min(0).max(9),
  isVariableHeighten: z.boolean().optional(),
  actionTimeOverride: z.enum(['swift', 'full_round']).optional(),
  rangeMultiplier: z.number().positive().optional(),
  durationMultiplier: z.number().positive().optional(),
  fixedDurationOverride: z.enum(['24_hours']).optional(),
  allowedRanges: z.array(z.enum(['personal', 'fixed', 'touch', 'close', 'medium', 'long'])).optional(),
  forbidInstantaneous: z.boolean().optional(),
  forbidDischargeable: z.boolean().optional(),
  areaMultiplier: z.number().positive().optional(),
  empowerDamageMultiplier: z.number().positive().optional(),
  maximizeVariableDice: z.boolean().optional(),
  suppressVerbalComponent: z.boolean().optional(),
  suppressSomaticComponent: z.boolean().optional(),
  skipAlliesInAoE: z.boolean().optional(),
  projectTouchToCloseRange: z.boolean().optional(),
  castingTimeReduction: z
    .object({
      eligibleMinCastingTime: z
        .enum(['standard', 'full_round', '1_round', '1_minute', '10_minutes', '1_hour'])
        .optional(),
      stepDownMap: z.record(z.string(), z.string()).default({})
    })
    .optional(),
  delayedEcho: z
    .object({
      delayRounds: z.number().int().positive().default(1),
      allowRetarget: z.boolean().default(false),
      echoCasterLevelDelta: z.number().int().default(0)
    })
    .optional(),
  damageConversion: z
    .object({
      splitUntypedRatio: z.number().min(0).max(1).optional(),
      splitDamageType: z.string().optional(),
      bypassEnergyResistance: z.boolean().optional(),
      halfDamageAgainstImmunity: z.boolean().optional(),
      requiredSourceDamageTypes: z.array(z.string()).optional()
    })
    .optional(),
  locationCondition: z
    .object({
      requiresSanctum: z.boolean().default(true),
      inSanctumEffectiveLevelDelta: z.number().int().default(1),
      outOfSanctumEffectiveLevelDelta: z.number().int().default(-1)
    })
    .optional(),
  aoeShapeRemapOptions: z
    .array(
      z.object({
        shape: z.enum(['single', 'burst', 'spread', 'cone', 'line', 'cylinder', 'emanation', 'wall']),
        radiusFt: z.number().int().nonnegative()
      })
    )
    .optional(),
  imbueTouchIntoWeapon: z
    .object({
      maxHoldRounds: z.number().int().positive().default(10)
    })
    .optional(),
  alignmentDamageProfile: z
    .object({
      good: z.object({ multiplier: z.number().min(0), dieStepDelta: z.number().int().optional() }).optional(),
      neutral: z.object({ multiplier: z.number().min(0), dieStepDelta: z.number().int().optional() }).optional(),
      evil: z.object({ multiplier: z.number().min(0), dieStepDelta: z.number().int().optional() }).optional()
    })
    .optional()
});
export type DnD35MetamagicDescriptor = z.infer<typeof DnD35MetamagicDescriptorSchema>;

/** Resource-pool substitution rule for metamagic feats (e.g., Divine Metamagic, Metamagic Song, Sudden Metamagic). */
export const DnD35ResourceSubstitutedMetamagicSchema = z
  .object({
    requiredPoolTag: z.string().optional(),
    requiredPoolId: z.string().optional(),
    baseCost: z.number().int().nonnegative().default(1),
    costPerSlotBump: z.number().int().nonnegative().default(1),
    allowedCastingTraditions: z.array(z.enum(['arcane', 'divine'])).optional(),
    requiresOwnedTargetFeat: z.boolean().default(true),
    excludedMetamagicFeatIds: z.array(z.string()).default([]),
    allowedMetamagicFeatIds: z.array(z.string()).optional(),
    noCastingTimeIncrease: z.boolean().default(false)
  })
  .refine((val) => val.requiredPoolTag !== undefined || val.requiredPoolId !== undefined, {
    message: 'resourceSubstitutedMetamagic requires either requiredPoolTag or requiredPoolId'
  });
export type DnD35ResourceSubstitutedMetamagic = z.infer<typeof DnD35ResourceSubstitutedMetamagicSchema>;

/** Check-result scaling tier for skill-to-combat feats such as Knowledge Devotion. */
export const DnD35SkillCheckCombatBonusTierSchema = z.object({
  minCheck: z.number().int().optional(),
  maxCheck: z.number().int().optional(),
  bonus: z.number().int()
});
export type DnD35SkillCheckCombatBonusTier = z.infer<typeof DnD35SkillCheckCombatBonusTierSchema>;

/** Declarative skill-check-scaled combat bonus descriptor (e.g., Knowledge Devotion). */
export const DnD35SkillCheckCombatBonusSchema = z.object({
  skillPrefix: z.string().default('knowledge_'),
  bonusType: DnD35BonusTypeSchema.default('insight'),
  targets: z.array(z.string()).default(['attack', 'damage']),
  baselineTake10: z.boolean().default(true),
  tiers: z.array(DnD35SkillCheckCombatBonusTierSchema)
});
export type DnD35SkillCheckCombatBonus = z.infer<typeof DnD35SkillCheckCombatBonusSchema>;

/** Zod schema for a declarative feat definition (`feats.json` & `feats/<id>.json`). */
export const DnD35FeatDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceOrigin: ContentSourceOriginSchema.default('srd'),
  featCategory: z
    .enum([
      'general',
      'combat',
      'metamagic',
      'spellcasting',
      'skill',
      'proficiency',
      'monster',
      'item_creation',
      'divine',
      'exalted',
      'reserve',
      'domain',
      'tactical',
      'psionic',
      'metapsionic',
      'incarnum'
    ])
    .optional(),
  description: z.string().default(''),
  isFighterBonusFeat: z.boolean().default(false),
  devotionForDomainId: z.string().optional(),
  repeatable: DnD35FeatRepeatableSchema.optional(),
  tacticalDeckModifiers: z
    .object({
      extraInitialGranted: z.number().int().nonnegative().optional(),
      requiredRefreshPolicy: DnD35InitiatorRecoveryModeSchema.optional()
    })
    .optional(),
  grantsManeuverSelection: z
    .object({
      kind: z.enum(['maneuver', 'stance']),
      grantDisciplineKeySkillAsClassSkill: z.boolean().default(false)
    })
    .optional(),
  grantsSoulmeldSelection: z
    .object({
      allowAnyClassList: z.boolean().default(true),
      bonusShapedSlot: z.boolean().default(true)
    })
    .optional(),
  grantsPsionicPowerSelection: z
    .object({
      maxPowerLevel: z.number().int().min(1).max(9).optional(),
      maxPowerLevelOffsetFromHighestKnown: z.number().int().max(0).optional(),
      allowAnyClassList: z.boolean().default(true),
      bonusPowerPoints: z.number().int().nonnegative().default(0)
    })
    .optional(),
  metamagicDescriptor: DnD35MetamagicDescriptorSchema.optional(),
  resourceSubstitutedMetamagic: DnD35ResourceSubstitutedMetamagicSchema.optional(),
  skillCheckCombatBonus: DnD35SkillCheckCombatBonusSchema.optional(),
  periodicBonusFeat: z
    .object({
      featCategory: z.string(),
      grantOnAcquisition: z.boolean().default(true),
      intervalHd: z.number().int().positive().default(2),
      startHd: z.number().int().positive().default(2),
      requireActiveInvariantTrackId: z.string().optional()
    })
    .optional(),
  hdTieredEffects: z.array(DnD35HdTieredFeatEffectSchema).default([]),
  invariantProfile: DnD35InvariantProfileSchema.optional(),
  ravageEffect: z
    .object({
      conditionId: z.string(),
      afflictionId: z.string().optional(),
      delivery: z.enum(['unarmed_or_natural_hit', 'melee_hit']).default('unarmed_or_natural_hit'),
      saveType: DnD35SaveTypeSchema.default('fort'),
      dc: z.number().int().positive(),
      abilityDamageStat: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('dex'),
      initialDice: z.string(),
      secondaryDice: z.string(),
      secondaryDelayRounds: z.number().int().positive().default(10),
      requiredTargetTagsAny: z.array(z.string()).default([DND35E_ALIGNMENT_TAG.Evil]),
      bypassPoisonImmunity: z.boolean().default(true),
      addSourceCharismaBonus: z.boolean().default(true),
      extraEvilTierBonusDamage: z.number().int().nonnegative().default(1)
    })
    .optional(),
  shatterAttackingWeapons: z
    .object({
      saveType: DnD35SaveTypeSchema.default('fort'),
      dcBase: z.number().int().nonnegative().default(10),
      hdHalfScaling: z.boolean().default(true),
      abilityMod: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('con'),
      requireHitOnWielder: z.boolean().default(true),
      immuneTargetTags: z.array(z.string()).default(['weapon:natural'])
    })
    .optional(),
  stigmataProfile: z
    .object({
      maxConDamagePerUse: z.number().int().positive().default(6),
      stepConDamage: z.number().int().positive().default(2),
      hpPerHdPerStep: z.number().int().positive().default(1),
      abilityDamageHealPerStep: z.number().int().nonnegative().default(1),
      grantsDiseaseAndPoisonNeutralize: z.boolean().default(true)
    })
    .optional(),
  nextRoundSaveRetry: DnD35NextRoundSaveRetrySchema.optional(),
  lightAuraRadiusFt: z.number().int().nonnegative().optional(),
  cohortEclReduction: z.number().int().nonnegative().optional(),
  metaBreathProfile: z
    .object({
      toggleId: z.string(),
      name: z.string(),
      damageMultiplier: z.number().positive().default(0.5),
      applyConditionId: z.string().optional(),
      durationDice: z.string().optional(),
      ongoingDamageDice: z.string().optional(),
      extraCooldownRounds: z.number().int().default(0),
      cooldownDeltaRounds: z.number().int().optional(),
      shapeOverride: z.enum(['cone', 'line']).optional()
    })
    .optional(),
  chargeProfile: DnD35ChargeProfileSchema.optional(),
  cohortGrantProfile: DnD35CohortGrantProfileSchema.optional(),
  companionAcquisition: DnD35CompanionAcquisitionDescriptorSchema.optional(),
  companionHandleAnimalBonus: z.number().int().optional(),
  summonEffectUnit: DnD35SummonLadderDescriptorSchema.optional(),
  handleAnimalTargetOverride: DnD35HandleAnimalTargetOverrideSchema.optional(),
  teamworkBenefit: DnD35TeamworkBenefitDescriptorSchema.optional(),
  passiveAura: DnD35PassiveAuraSchema.optional(),
  prerequisites: z.preprocess(
    (val) => (Array.isArray(val) && val.length === 0 ? undefined : val),
    PrerequisiteNodeSchema.optional()
  ),
  effectBundle: DnD35EffectBundleSchema.optional(),
  scalingPoolContribution: DnD35ScalingPoolContributionSchema.optional(),
  metaSlaDescriptor: DnD35MetaSlaDescriptorSchema.optional(),
  variableDialAdjustments: z.array(DnD35VariableDialAdjustmentSchema).default([]),
  poolActionCostOverrides: z.array(DnD35PoolActionCostOverrideSchema).default([]),
  performanceEligibilityOverrides: z.array(DnD35PerformanceEligibilityOverrideSchema).default([]),
  performanceDurationModifiers: z.array(DnD35PerformanceDurationModifierSchema).default([]),
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  mountModifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  ruleOverrides: z.array(DnD35RuleOverrideEntrySchema).default([]),
  activatedAbilities: z.array(DnD35ActivatedAbilityDescriptorSchema).default([]),
  specialAttacks: z.array(DnD35SpecialAttackUnitSchema).default([]),
  weaponStrikeRiders: z.array(DnD35WeaponStrikeRiderSchema).default([]),
  sneakAttackRiders: z.array(DnD35SneakAttackRiderSchema).default([]),
  tacticalOptions: z.array(DnD35TacticalOptionSchema).default([]),
  spellListExpansions: z.array(DnD35SpellListExpansionSchema).default([]),
  skillActionCostOverrides: z.array(DnD35SkillActionCostOverrideSchema).default([]),
  essentiaPoolBonus: z.number().int().nonnegative().optional(),
  essentiaPoolBonusIfMeldshaper: z.number().int().nonnegative().optional(),
  essentiaReceptacle: DnD35EssentiaReceptacleDescriptorSchema.optional(),
  manifestedWeaponProfile: DnD35ManifestedWeaponProfileSchema.optional(),
  itemCreationProfile: DnD35ItemCreationProfileSchema.optional(),
  ritualProfile: DnD35RitualProfileSchema.optional(),
  stealArcanaDomains: z.array(DnD35StealArcanaDomainSchema).optional(),
  substanceDetectionProfiles: z.array(DnD35SubstanceDetectionProfileSchema).default([]),
  psionicFocusRider: DnD35PsionicFocusRiderSchema.optional(),
  metapsionicDescriptor: DnD35MetapsionicDescriptorSchema.optional(),
  countsAsFeatIds: z.array(z.string()).default([]),
  skillSubstitutions: z.array(DnD35SkillSubstitutionSchema).default([]),
  classLevelStackingOverrides: z.array(DnD35ClassLevelStackingOverrideSchema).default([])
});
/** Inferred type for a declarative feat definition. */
export type DnD35FeatDefinition = z.infer<typeof DnD35FeatDefinitionSchema>;

/** Zod schema for a Complete Scoundrel style declarative Skill Trick definition (`skill_tricks/<id>.json`). */
export const DnD35SkillTrickDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceOrigin: ContentSourceOriginSchema.default('non_srd'),
  category: z.enum(['interaction', 'manipulation', 'mental', 'movement']),
  skillPointCost: z.number().int().positive().default(2),
  description: z.string(),
  prerequisites: PrerequisiteNodeSchema.optional(),
  refreshCycle: z.enum(['encounter', 'rest_8h']).default('encounter'),
  effectBundle: DnD35EffectBundleSchema
});
export type DnD35SkillTrickDefinition = z.infer<typeof DnD35SkillTrickDefinitionSchema>;

/** Zod schema for Tier 3 `command_authority.json` (`M220`). */
export const DnD35CommandAuthoritySchema = z.object({
  defaultTierByDomain: z.record(
    z.string(),
    z.enum(['none', 'broad_delegation', 'schedule_and_policy', 'tactical_directive', 'direct_control'])
  ),
  tricks: z.record(
    z.string(),
    z.object({
      id: z.string(),
      name: z.string(),
      trainDc: z.number().int(),
      handleDc: z.number().int(),
      pushDc: z.number().int(),
      slotCost: z.number().int().positive(),
      description: z.string(),
      requiresTrait: z.string().optional(),
      unlocksStances: z.array(z.enum(['aggressive', 'defensive', 'passive', 'hold'])).optional(),
      unlocksVerbs: z.array(z.string()).optional(),
      unlocksFocusTarget: z.boolean().optional(),
      unlocksAllCreatureTypes: z.boolean().optional(),
      requiresToBreakOffCombat: z.boolean().optional(),
      unlocksWorkDelegation: z.boolean().optional()
    })
  ),
  generalPurposes: z.record(
    z.string(),
    z.object({
      id: z.string(),
      name: z.string(),
      trainDc: z.number().int(),
      trainingWeeks: z.number().int(),
      trickIds: z.array(z.string()),
      minIntRequired: z.number().int(),
      description: z.string(),
      upgradeFromPurposeId: z.string().optional(),
      upgradeWeeks: z.number().int().optional(),
      grantsWarTrainedMount: z.boolean().optional(),
      unlocksWorkDelegation: z.boolean().optional()
    })
  ),
  mountTasks: z.record(
    z.string(),
    z.object({
      id: z.string(),
      name: z.string(),
      dc: z.number().int(),
      actionCost: z.enum(['free', 'move', 'standard', 'none']),
      description: z.string(),
      bypassedIfWarTrained: z.boolean().optional(),
      requiresWarTrained: z.boolean().optional(),
      epic: z.boolean().optional(),
      appliesArmorCheckPenalty: z.boolean().optional(),
      militarySaddleBonus: z.number().int().optional(),
      capsByMountSkillId: z.string().optional(),
      setsMountCoverMode: z.enum(['none', 'cover', 'attack_from_cover']).optional(),
      togglesMountedState: z.boolean().optional(),
      onFailFallbackActionCost: z.enum(['free', 'move', 'none']).optional(),
      onFailFallDamageSides: z.number().int().positive().optional(),
      spurSpeedBonusFt: z.number().int().optional(),
      spurExponentialDamage: z.boolean().optional(),
      maxMountSizeStepsAboveRider: z.number().int().optional()
    })
  ),
  rules: z.array(
    z.object({
      id: z.string(),
      domain: z.string(),
      tier: z.enum(['none', 'broad_delegation', 'schedule_and_policy', 'tactical_directive', 'direct_control']),
      provenanceTagsAny: z.array(z.string()).optional(),
      provenanceTagsNone: z.array(z.string()).optional(),
      minInt: z.number().int().optional(),
      maxInt: z.number().int().optional(),
      minLoyalty: z.number().int().optional(),
      maxLoyalty: z.number().int().optional(),
      allowedMoodTiers: z.array(z.string()).optional(),
      deniedMoodTiers: z.array(z.string()).optional(),
      requiresTrainedTricks: z.boolean().optional(),
      requiresTrainedTrickIdsAny: z.array(z.string()).optional(),
      requiresWarTrainedMount: z.boolean().optional(),
      unconditionalCompliance: z.boolean().optional(),
      reasonTemplate: z.string().optional()
    })
  )
});
export type DnD35CommandAuthorityData = z.infer<typeof DnD35CommandAuthoritySchema>;

/** Zod schema for Tier 3 `leadership.json` (`M220`). */
export const DnD35LeadershipTableSchema = z.object({
  rows: z.array(
    z.object({
      score: z.number().int().positive(),
      cohortLevel: z.number().int().nonnegative(),
      followersByLevel: z.tuple([
        z.number().int().nonnegative(),
        z.number().int().nonnegative(),
        z.number().int().nonnegative(),
        z.number().int().nonnegative(),
        z.number().int().nonnegative(),
        z.number().int().nonnegative()
      ])
    })
  ),
  epicScaling: z
    .object({
      baseScore: z.number().int().default(25),
      cohortLevelPerTwoScores: z.number().int().default(1),
      cohortLevelPerOddScore: z.number().int().default(1),
      followersLevel1DeltaPerScore: z.number().int().default(25),
      followersLevel2DeltaPerScore: z.number().int().default(2),
      followersLevel3DeltaPerScore: z.number().int().default(1),
      followersLevel4DeltaPerTwoScores: z.number().int().default(1),
      followersLevel5DeltaPerTwoScores: z.number().int().default(1),
      followersLevel6DeltaPerTwoScores: z.number().int().default(1)
    })
    .optional()
});
export type DnD35LeadershipTableData = z.infer<typeof DnD35LeadershipTableSchema>;

/** Zod schema for Tier 3 `familiars.json` (`M220`). */
export const DnD35FamiliarsRegistrySchema = z.object({
  familiars: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      category: z.enum(['familiar', 'improved_familiar', 'psicrystal']),
      creatureRaceId: z.string(),
      minArcaneLevel: z.number().int().nonnegative().optional(),
      minManifesterLevel: z.number().int().nonnegative().optional(),
      requiresFeatId: z.string().optional(),
      masterEffects: z.object({
        modifiers: z.array(DnD35DeclarativeModifierSchema).default([])
      })
    })
  ),
  masterLevelProgression: z.array(
    z.object({
      minMasterLevel: z.number().int().positive(),
      maxMasterLevel: z.number().int().positive(),
      naturalArmorAdj: z.number().int().nonnegative(),
      intScore: z.number().int().positive(),
      specialAbilities: z.array(z.string()).default([])
    })
  )
});
export type DnD35FamiliarsRegistryData = z.infer<typeof DnD35FamiliarsRegistrySchema>;

/** Zod schema for Tier 3 `reincarnate_tables.json` (`221A.2`). */
export const DnD35ReincarnateEntrySchema = z.object({
  minRoll: z.number().int().min(1).max(100),
  maxRoll: z.number().int().min(1).max(100),
  raceId: z.string(),
  label: z.string(),
  physicalMods: z
    .object({
      str: z.number().int().default(0),
      dex: z.number().int().default(0),
      con: z.number().int().default(0)
    })
    .default({ str: 0, dex: 0, con: 0 })
});
export type DnD35ReincarnateEntry = z.infer<typeof DnD35ReincarnateEntrySchema>;

export const DnD35ReincarnateTableSchema = z.object({
  id: z.string(),
  name: z.string(),
  entries: z.array(DnD35ReincarnateEntrySchema).default([])
});
export type DnD35ReincarnateTable = z.infer<typeof DnD35ReincarnateTableSchema>;

/**
 * Zod schema for the D&D 3.5e System Content ("Core Rulebook") registries loaded from
 * `public/data/rulesets/dnd35e/`.
 */
export const DnD35SystemContentSchema = z.object({
  archetypes: z.record(z.string(), DnD35ArchetypeSchema).default({}),
  classes: z.record(z.string(), DnD35ClassDefinitionSchema).default({}),
  domains: z.record(z.string(), DnD35DomainDefinitionSchema).default({}),
  deities: z.record(z.string(), DnD35DeityDefinitionSchema).default({}),
  diseases: z.record(z.string(), DnD35AfflictionDefinitionSchema).optional().default({}),
  poisons: z.record(z.string(), DnD35AfflictionDefinitionSchema).optional().default({}),
  skills: z.record(z.string(), DnD35SkillDefinitionSchema).default({}),
  skillTricks: z.record(z.string(), DnD35SkillTrickDefinitionSchema).default({}),
  feats: z.record(z.string(), DnD35FeatDefinitionSchema).default({}),
  maneuvers: z.record(z.string(), DnD35ManeuverDefinitionSchema).default({}),
  soulmelds: z.record(z.string(), DnD35SoulmeldDefinitionSchema).default({}),
  psionicPowers: z.record(z.string(), DnD35PsionicPowerDefinitionSchema).default({}),
  mantles: z.record(z.string(), DnD35PsionicMantleDefinitionSchema).default({}),
  vestiges: z.record(z.string(), DnD35VestigeDefinitionSchema).default({}),
  shadowMysteries: z.record(z.string(), DnD35ShadowMysteryDefinitionSchema).default({}),
  truenameUtterances: z.record(z.string(), DnD35TruenameUtteranceDefinitionSchema).default({}),
  items: z.record(z.string(), DnD35ItemDefinitionSchema).default({}),
  itemEnhancements: z.record(z.string(), DnD35ItemEnhancementSchema).default({}),
  craftingRules: z.record(z.string(), DnD35CraftingRulesSchema).default({}),
  spells: z.record(z.string(), DnD35SpellDefinitionSchema).default({}),
  templates: z.record(z.string(), DnD35TemplateSchema).default({}),
  races: z.record(z.string(), DnD35RaceDefinitionSchema).default({}),
  creatureTypes: z.record(z.string(), DnD35CreatureTypeEngineSchema).default({}),
  subtypes: z.record(z.string(), DnD35SubtypeDefinitionSchema).default({}),
  conditionEffects: z.record(z.string(), DnD35ConditionDefinitionSchema).default({}),
  stageTables: z.record(z.string(), LifeStageTableSchema).default({}),
  speciesCompatibility: z.record(z.string(), SpeciesCompatibilityRuleSchema).default({}),
  settlementCategories: z.record(z.string(), SettlementCategoryDefinitionSchema).default({}),
  demographicProfiles: z.record(z.string(), DemographicProfileDefinitionSchema).default({}),
  reincarnateTables: z.record(z.string(), DnD35ReincarnateTableSchema).default({}),
  commandAuthority: DnD35CommandAuthoritySchema.optional(),
  leadershipTable: DnD35LeadershipTableSchema.optional(),
  familiars: DnD35FamiliarsRegistrySchema.optional()
});
/** Inferred type for D&D 3.5e System Content registries. */
export type DnD35SystemContent = z.infer<typeof DnD35SystemContentSchema>;
export type { DnD35AfflictionDefinition };

/**
 * WeakMap cache mapping a raw `campaign.systemContent` object reference to its validated
 * `DnD35SystemContent` instance (or `null` if invalid). Eliminates repeated O(N) Zod schema
 * parsing across 750+ SRD definitions during hot turn, stat DAG, and 60Hz render loops,
 * while automatically invalidating if the Campaign Editor or a test replaces `systemContent`.
 */
interface CachedSystemContentEntry {
  readonly parsed: DnD35SystemContent | null;
  readonly featsRef: unknown;
  readonly itemsRef: unknown;
  readonly spellsRef: unknown;
  readonly diseasesRef: unknown;
  readonly poisonsRef: unknown;
  readonly classesRef: unknown;
  readonly skillsRef: unknown;
  readonly racesRef: unknown;
  readonly templatesRef: unknown;
  readonly domainsRef: unknown;
  readonly creatureTypesRef: unknown;
  readonly stageTablesRef: unknown;
  readonly speciesCompatibilityRef: unknown;
  readonly vestigesRef: unknown;
  readonly shadowMysteriesRef: unknown;
  readonly truenameUtterancesRef: unknown;
}

const systemContentCache = new WeakMap<object, CachedSystemContentEntry>();
let lastLoadedSystemContent: DnD35SystemContent | null = null;

function isCachedEntryFresh(rawRef: Record<string, unknown>, entry: CachedSystemContentEntry): boolean {
  return (
    entry.featsRef === rawRef['feats'] &&
    entry.itemsRef === rawRef['items'] &&
    entry.spellsRef === rawRef['spells'] &&
    entry.diseasesRef === rawRef['diseases'] &&
    entry.poisonsRef === rawRef['poisons'] &&
    entry.classesRef === rawRef['classes'] &&
    entry.skillsRef === rawRef['skills'] &&
    entry.racesRef === rawRef['races'] &&
    entry.templatesRef === rawRef['templates'] &&
    entry.domainsRef === rawRef['domains'] &&
    entry.creatureTypesRef === rawRef['creatureTypes'] &&
    entry.stageTablesRef === rawRef['stageTables'] &&
    entry.speciesCompatibilityRef === rawRef['speciesCompatibility'] &&
    entry.vestigesRef === rawRef['vestiges'] &&
    entry.shadowMysteriesRef === rawRef['shadowMysteries'] &&
    entry.truenameUtterancesRef === rawRef['truenameUtterances']
  );
}

function buildCacheEntry(rawRef: Record<string, unknown>, parsed: DnD35SystemContent | null): CachedSystemContentEntry {
  return {
    parsed,
    featsRef: rawRef['feats'],
    itemsRef: rawRef['items'],
    spellsRef: rawRef['spells'],
    diseasesRef: rawRef['diseases'],
    poisonsRef: rawRef['poisons'],
    classesRef: rawRef['classes'],
    skillsRef: rawRef['skills'],
    racesRef: rawRef['races'],
    templatesRef: rawRef['templates'],
    domainsRef: rawRef['domains'],
    creatureTypesRef: rawRef['creatureTypes'],
    stageTablesRef: rawRef['stageTables'],
    speciesCompatibilityRef: rawRef['speciesCompatibility'],
    vestigesRef: rawRef['vestiges'],
    shadowMysteriesRef: rawRef['shadowMysteries'],
    truenameUtterancesRef: rawRef['truenameUtterances']
  };
}

/**
 * Returns the most recently parsed `DnD35SystemContent` registry when pure helpers are invoked
 * without an explicit `GameState` or `CampaignData` reference.
 *
 * @returns Last parsed `DnD35SystemContent`, or `null` if none has been loaded yet.
 */
export function getLastLoadedDnD35SystemContent(): DnD35SystemContent | null {
  return lastLoadedSystemContent;
}

function hasNonEmptySystemContent(sys: DnD35SystemContent): boolean {
  return (
    Object.keys(sys.classes).length > 0 ||
    Object.keys(sys.skills).length > 0 ||
    Object.keys(sys.feats).length > 0 ||
    Object.keys(sys.spells).length > 0 ||
    Object.keys(sys.races).length > 0
  );
}

function recordLastLoadedSystemContent(parsed: DnD35SystemContent): void {
  if (lastLoadedSystemContent === null || hasNonEmptySystemContent(parsed)) {
    lastLoadedSystemContent = parsed;
  }
}

/**
 * Safely parses raw system content records into a validated DnD35SystemContent structure.
 * @param raw Raw system content record dictionary.
 * @returns Validated DnD35SystemContent object.
 */
export function parseDnD35SystemContent(raw: unknown): DnD35SystemContent {
  if (typeof raw === 'object' && raw !== null) {
    const rawRecord = raw as Record<string, unknown>;
    const cached = systemContentCache.get(raw);
    if (cached?.parsed && isCachedEntryFresh(rawRecord, cached)) {
      recordLastLoadedSystemContent(cached.parsed);
      return cached.parsed;
    }
    const parsed = DnD35SystemContentSchema.parse(raw);
    const entry = buildCacheEntry(rawRecord, parsed);
    systemContentCache.set(raw, entry);
    systemContentCache.set(parsed, buildCacheEntry(parsed as unknown as Record<string, unknown>, parsed));
    recordLastLoadedSystemContent(parsed);
    return parsed;
  }
  const parsed = DnD35SystemContentSchema.parse(raw ?? {});
  recordLastLoadedSystemContent(parsed);
  return parsed;
}

/**
 * Retrieves and parses the D&D 3.5e system content from a campaign document if available.
 * Memoized by `campaign.systemContent` object identity for O(1) hot-path lookups.
 * @param campaign The campaign data structure.
 * @returns Validated DnD35SystemContent or null.
 */
export function getDnD35SystemContent(campaign: CampaignData): DnD35SystemContent | null {
  if (!campaign.systemContent || campaign.manifest?.rulesetId !== 'dnd35e') return null;
  const rawRef = campaign.systemContent;
  const cached = systemContentCache.get(rawRef);
  if (cached !== undefined && isCachedEntryFresh(rawRef, cached)) {
    if (cached.parsed) recordLastLoadedSystemContent(cached.parsed);
    return cached.parsed;
  }
  const result = DnD35SystemContentSchema.safeParse(rawRef);
  const parsed = result.success ? result.data : null;
  systemContentCache.set(rawRef, buildCacheEntry(rawRef, parsed));
  if (parsed) {
    systemContentCache.set(parsed, buildCacheEntry(parsed as unknown as Record<string, unknown>, parsed));
    recordLastLoadedSystemContent(parsed);
  }
  return parsed;
}

interface CachedItemsRegistryEntry {
  readonly campaignItemsRef: unknown;
  readonly campaignItemsKeyCount: number;
  readonly sysItemsRef: unknown;
  readonly sysItemsKeyCount: number;
  readonly merged: Record<string, DnD35ItemDefinition>;
}

const dnd35ItemsRegistryCache = new WeakMap<CampaignData, CachedItemsRegistryEntry>();

/**
 * Returns the merged Tier 2 + campaign item definition map (campaign overrides winning for shared fields while
 * preserving Tier 2 D&D 3.5e metadata stripped from Tier 1 `campaign.items`).
 * Memoized per `CampaignData` reference and auto-invalidated if either `campaign.items` or `sysContent.items` changes.
 *
 * @param campaign Active CampaignData.
 * @returns Combined item registry record.
 */
export function getDnD35ItemsRegistry(campaign: CampaignData): Record<string, DnD35ItemDefinition> {
  const sysItems = getDnD35SystemContent(campaign)?.items;
  const campaignItemsKeyCount = Object.keys(campaign.items).length;
  const sysItemsKeyCount = sysItems ? Object.keys(sysItems).length : 0;
  const cached = dnd35ItemsRegistryCache.get(campaign);
  if (
    cached !== undefined &&
    cached.campaignItemsRef === campaign.items &&
    cached.campaignItemsKeyCount === campaignItemsKeyCount &&
    cached.sysItemsRef === sysItems &&
    cached.sysItemsKeyCount === sysItemsKeyCount
  ) {
    return cached.merged;
  }

  const merged: Record<string, DnD35ItemDefinition> = { ...(sysItems ?? {}) };
  for (const [id, campDef] of Object.entries(campaign.items)) {
    const sysDef = merged[id];
    const campPartial = campDef as unknown as Partial<DnD35ItemDefinition>;
    merged[id] = sysDef ? ({ ...sysDef, ...campPartial } as DnD35ItemDefinition) : (campPartial as DnD35ItemDefinition);
  }
  dnd35ItemsRegistryCache.set(campaign, {
    campaignItemsRef: campaign.items,
    campaignItemsKeyCount,
    sysItemsRef: sysItems,
    sysItemsKeyCount,
    merged
  });
  return merged;
}
