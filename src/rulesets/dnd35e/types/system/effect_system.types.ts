import { z } from 'zod';
import { INVARIANT_CONDITION_RULE_VALUES } from '../../../../types/components/actor_components.types.ts';
import { DeityDefinitionSchema, SocialActionDefinitionSchema } from '../../../../types/campaign/social.ts';
import {
  ContentSourceOriginSchema,
  DnD35ActionCostSchema,
  DnD35AlignmentSchema,
  DnD35ConditionIdSchema,
  DnD35DamageReductionSchema,
  DnD35DamageTypeSchema,
  DnD35FootprintDimensionsSchema,
  DnD35FootprintsBySizeSchema,
  DnD35MovementModesSchema,
  DnD35SaveTypeSchema,
  DnD35SensoryProfileSchema,
  NaturalWeaponDescriptorSchema,
  SizeCategorySchema
} from './base_system.types.ts';
import { DnD35SpellSchoolSchema, PrerequisiteNodeSchema } from './prerequisite_schema.types.ts';

export { PrerequisiteNodeSchema };

/** Canonical Zod enum for supported invariant rules evaluated by engine & system validator. */
export const DnD35InvariantConditionRuleSchema = z.enum(INVARIANT_CONDITION_RULE_VALUES);
export type DnD35InvariantConditionRule = z.infer<typeof DnD35InvariantConditionRuleSchema>;

/** Canonical Zod schema for D&D 3.5e bonus types usable in declarative modifiers. */
export const DnD35BonusTypeSchema = z.enum([
  'alchemical',
  'armor',
  'armor_enhancement',
  'base',
  'circumstance',
  'competence',
  'cover',
  'deflection',
  'dodge',
  'enhancement',
  'exalted',
  'form_override',
  'haste',
  'inherent',
  'insight',
  'luck',
  'morale',
  'natural_armor',
  'natural_armor_enhancement',
  'perfection',
  'profane',
  'racial',
  'resistance',
  'sacred',
  'shield',
  'shield_enhancement',
  'size',
  'size_step',
  'threat_expansion',
  'untyped'
]);
export type DnD35BonusType = z.infer<typeof DnD35BonusTypeSchema>;

/** Composable target categories selectable by spells, effect units, and activated abilities. */
export const DnD35TargetCategorySchema = z.enum([
  'self',
  'ally',
  'enemy',
  'neutral',
  'creature',
  'object',
  'door',
  'wall',
  'trap',
  'corpse'
]);
export type DnD35TargetCategory = z.infer<typeof DnD35TargetCategorySchema>;

/** Declarative tag-matching condition interface supporting recursive boolean `anyOf`/`allOf` combinators. */
export interface DnD35ModifierTagCondition {
  readonly selfTagsAll?: ReadonlyArray<string> | undefined;
  readonly selfTagsAny?: ReadonlyArray<string> | undefined;
  readonly selfTagsNone?: ReadonlyArray<string> | undefined;
  readonly targetTagsAll?: ReadonlyArray<string> | undefined;
  readonly targetTagsAny?: ReadonlyArray<string> | undefined;
  readonly targetTagsNone?: ReadonlyArray<string> | undefined;
  readonly effectTagsAll?: ReadonlyArray<string> | undefined;
  readonly effectTagsAny?: ReadonlyArray<string> | undefined;
  readonly effectTagsNone?: ReadonlyArray<string> | undefined;
  readonly anyOf?: ReadonlyArray<DnD35ModifierTagCondition> | undefined;
  readonly allOf?: ReadonlyArray<DnD35ModifierTagCondition> | undefined;
  readonly designatedOpponent?: boolean | undefined;
  readonly targetSizeLargerThanSelf?: boolean | undefined;
  readonly deliveryMode?: 'ray' | 'ranged_touch' | 'melee_touch' | 'area' | undefined;
  readonly firstDeliveryOnly?: boolean | undefined;
  readonly combatRoundMax?: number | undefined;
}

/** Zod schema for tag-matching conditions on declarative modifiers and effect units. */
export const DnD35ModifierTagConditionSchema: z.ZodType<DnD35ModifierTagCondition> = z.lazy(() =>
  z.object({
    selfTagsAll: z.array(z.string()).optional(),
    selfTagsAny: z.array(z.string()).optional(),
    selfTagsNone: z.array(z.string()).optional(),
    targetTagsAll: z.array(z.string()).optional(),
    targetTagsAny: z.array(z.string()).optional(),
    targetTagsNone: z.array(z.string()).optional(),
    effectTagsAll: z.array(z.string()).optional(),
    effectTagsAny: z.array(z.string()).optional(),
    effectTagsNone: z.array(z.string()).optional(),
    anyOf: z.array(DnD35ModifierTagConditionSchema).optional(),
    allOf: z.array(DnD35ModifierTagConditionSchema).optional(),
    designatedOpponent: z.boolean().optional(),
    targetSizeLargerThanSelf: z.boolean().optional(),
    deliveryMode: z.enum(['ray', 'ranged_touch', 'melee_touch', 'area']).optional(),
    firstDeliveryOnly: z.boolean().optional(),
    combatRoundMax: z.number().int().positive().optional()
  })
);

/** Dynamic runtime modifier value formula schema (`highest_available_spell_level` or explicit `level_matrix`). */
export const DnD35ModifierValueFormulaSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('highest_available_spell_level'),
    requiredDomainId: z.string().optional(),
    requiredDescriptors: z.array(z.string()).optional(),
    requiredSchools: z.array(z.string()).optional(),
    minSpellLevel: z.number().int().min(1).max(9).default(1),
    multiplier: z.number().default(1)
  }),
  z.object({
    kind: z.literal('level_matrix'),
    source: z.enum(['character_level', 'class_level', 'scaling_pool', 'domain_level', 'skill_ranks']),
    sourceId: z.string().optional(),
    valuesByLevel: z.record(z.string(), z.number()),
    defaultValue: z.number().optional()
  }),
  z.object({
    kind: z.literal('domain_level'),
    domainId: z.string().optional(),
    multiplier: z.number().default(1),
    flatOffset: z.number().default(0),
    min: z.number().optional(),
    maxCap: z.number().optional()
  }),
  z.object({
    kind: z.literal('delayed_damage_buffer_tier'),
    step: z.number().int().positive().default(5),
    minNonZero: z.number().int().nonnegative().default(1),
    maxBonus: z.number().int().positive().default(6)
  }),
  z.object({
    kind: z.literal('ability_modifier'),
    ability: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']),
    minZero: z.boolean().optional(),
    multiplier: z.number().optional(),
    /** Optional class track ID whose level caps the resulting modifier (e.g. Duelist Canny Defense). */
    capByClassLevelId: z.string().optional()
  }),
  z.object({
    kind: z.literal('total_hd'),
    multiplier: z.number().default(1),
    flatOffset: z.number().default(0)
  }),
  z.object({
    kind: z.literal('allocated_points'),
    poolId: z.string(),
    receptacleId: z.string(),
    multiplier: z.number().default(1),
    flatOffset: z.number().default(0)
  }),
  z.object({
    kind: z.literal('feat_count'),
    featCategory: z.string().optional(),
    tagsAny: z.array(z.string()).optional(),
    tagsAll: z.array(z.string()).optional(),
    multiplier: z.number().default(1),
    flatOffset: z.number().default(0),
    maxCap: z.number().optional(),
    perLevelCap: z.boolean().optional()
  }),
  z.object({
    kind: z.literal('taint_score'),
    axis: z.enum(['corruption', 'depravity', 'higher']).default('higher'),
    multiplier: z.number().default(1),
    flatOffset: z.number().default(0),
    maxCap: z.number().optional()
  }),
  z.object({
    kind: z.literal('class_level'),
    classId: z.string().optional(),
    multiplier: z.number().default(1),
    flatOffset: z.number().default(0),
    min: z.number().optional(),
    maxCap: z.number().optional()
  }),
  z.object({
    kind: z.literal('initiator_level'),
    multiplier: z.number().default(1),
    flatOffset: z.number().default(0),
    min: z.number().optional(),
    maxCap: z.number().optional()
  }),
  z.object({
    kind: z.literal('distinct_readied_maneuver_disciplines'),
    multiplier: z.number().default(1),
    flatOffset: z.number().default(0),
    min: z.number().optional(),
    maxCap: z.number().optional()
  })
]);
export type DnD35ModifierValueFormula = z.infer<typeof DnD35ModifierValueFormulaSchema>;

/** Zod schema for a declarative Effect Provider modifier entry on a class feature, domain, feat, or race. */
export const DnD35DeclarativeModifierSchema = z.object({
  id: z.string(),
  target: z.string(),
  value: z.number(),
  valueFormula: DnD35ModifierValueFormulaSchema.optional(),
  capByActorMetric: z.enum(['total_hd']).optional(),
  sameSourceStackKey: z.string().optional(),
  stackWithSameTypeGroup: z.string().optional(),
  targetPoolTag: z.string().optional(),
  type: DnD35BonusTypeSchema,
  bonusTypeByAlignment: z
    .object({
      evil: DnD35BonusTypeSchema.default('profane'),
      other: DnD35BonusTypeSchema.default('sacred')
    })
    .optional(),
  effectTags: z.array(z.string()).optional(),
  condition: DnD35ModifierTagConditionSchema.optional()
});
export type DnD35DeclarativeModifier = z.infer<typeof DnD35DeclarativeModifierSchema>;

/** Structured value payload for `magic_item_effective_caster_class` RuleOverrides (e.g., Magic domain 1/2-level wizard equivalence). */
export const DnD35MagicItemCasterClassOverrideSchema = z.object({
  classId: z.string(),
  levelSource: z.enum(['class_level', 'domain_level', 'character_level', 'total_hd']).optional(),
  sourceClassId: z.string().optional(),
  domainId: z.string().optional(),
  levelDivisor: z.number().positive().default(1),
  minLevel: z.number().int().positive().default(1)
});
export type DnD35MagicItemCasterClassOverride = z.infer<typeof DnD35MagicItemCasterClassOverrideSchema>;

/** Zod schema for a declarative Rule Override entry inside an Effect Bundle. */
export const DnD35RuleOverrideEntrySchema = z.object({
  id: z.string(),
  ruleKey: z.string(),
  value: z.union([z.boolean(), z.number(), z.string(), DnD35MagicItemCasterClassOverrideSchema]),
  priority: z.number().int().default(10),
  minClassLevel: z.number().int().positive().optional(),
  effectiveClassId: z.string().min(1).optional(),
  condition: DnD35ModifierTagConditionSchema.optional()
});
export type DnD35RuleOverrideEntry = z.infer<typeof DnD35RuleOverrideEntrySchema>;

/** Declarative non-stacking STR/DEX ability penalty block emitted by a condition definition. */
export const DnD35ConditionAbilityPenaltiesSchema = z.object({
  str: z.number().int().nonnegative().default(0),
  dex: z.number().int().nonnegative().default(0)
});

/** Zod schema for a declarative tag-scoped incoming damage multiplier (e.g. Swarm half-weapon / Fire Shield half-cold). */
export const DnD35IncomingDamageMultiplierSchema = z.object({
  effectTagsAny: z.array(z.string().min(1)).min(1),
  effectTagsAll: z.array(z.string().min(1)).optional(),
  effectTagsNone: z.array(z.string().min(1)).optional(),
  /** Optional bearer self-tag gate (e.g. `stance:fire_shield_mode:warm`). */
  selfTagsAll: z.array(z.string().min(1)).optional(),
  multiplier: z.number().min(0).max(5),
  /** When true (PHB *Fire Shield*), succeeding on a Reflex-for-half save against matching energy deals 0 damage. */
  zeroOnSuccessfulRefHalf: z.boolean().optional()
});
export type DnD35IncomingDamageMultiplier = z.infer<typeof DnD35IncomingDamageMultiplierSchema>;

/** Zod schema for a declarative D&D 3.5e condition definition (`conditions/<id>.json`). */
export const DnD35ConditionDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().default(''),
  escalationGroup: z.string().optional(),
  escalationOrder: z.number().int().nonnegative().optional(),
  abilityPenaltyGroup: z.string().optional(),
  grantedTags: z.array(z.string()).default([]),
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  ruleOverrides: z.array(DnD35RuleOverrideEntrySchema).default([]),
  abilityPenalties: DnD35ConditionAbilityPenaltiesSchema.optional(),
  attitudeFloor: z.enum(['hostile', 'unfriendly', 'indifferent', 'friendly', 'helpful']).optional(),
  attitudeAppliesToSourceOnly: z.boolean().optional()
});
export type DnD35ConditionDefinition = z.infer<typeof DnD35ConditionDefinitionSchema>;

/** Zod schema for a structured or virtual feat grant (e.g., Ranger Combat Style or Monk Bonus Feats that bypass prerequisites). */
export const DnD35FeatGrantDescriptorSchema = z.object({
  featId: z.string(),
  ignorePrerequisites: z.boolean().default(false)
});
export type DnD35FeatGrantDescriptor = z.infer<typeof DnD35FeatGrantDescriptorSchema>;

/** Zod schema for an isolated spell-strike / iterative ray attack descriptor on an activated ability or spell unit. */
export const DnD35SpellStrikeDescriptorSchema = z.object({
  attackAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('wis'),
  useIterativeBab: z.boolean().default(true),
  touchAttack: z.boolean().default(false),
  critProfileSource: z.enum(['deity_favored_weapon', 'standard_20_x2']).default('standard_20_x2'),
  dice: z.string().default('1d8'),
  flatBonusPerClInterval: z.number().int().positive().optional(),
  flatBonusMaxCap: z.number().int().nonnegative().optional(),
  damageType: DnD35DamageTypeSchema.default('force'),
  bypassesDr: z.boolean().default(true),
  allowsSpellResistanceOnFirstHit: z.boolean().default(true),
  isolatedFromPhysicalFeats: z.boolean().default(true)
});
export type DnD35SpellStrikeDescriptor = z.infer<typeof DnD35SpellStrikeDescriptorSchema>;

/** Zod schema for a declarative form transformation overlay (e.g., Druid Shapeshift forms). */
export const DnD35FormOverlayDescriptorSchema = z.object({
  sizeCategory: SizeCategorySchema.optional(),
  footprint: DnD35FootprintDimensionsSchema.optional(),
  footprintsBySize: DnD35FootprintsBySizeSchema.optional(),
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  movementModes: DnD35MovementModesSchema.optional(),
  naturalWeapons: z.array(NaturalWeaponDescriptorSchema).default([]),
  grantedTags: z.array(z.string()).default([])
});
export type DnD35FormOverlayDescriptor = z.infer<typeof DnD35FormOverlayDescriptorSchema>;

/** Zod schema for an activated, toggled, variable-dial, or spell-like ability granted by an Effect Bundle. */
export const DnD35ActivatedAbilityDescriptorSchema = z.object({
  abilityId: z.string(),
  name: z.string(),
  shortLabel: z.string().optional(),
  description: z.string().optional(),
  minClassLevel: z.number().int().positive().optional(),
  actionCost: z.enum(['standard', 'move', 'full_round', 'swift', 'immediate', 'free', 'none']).default('standard'),
  usageLimitPoolId: z.string().optional(),
  spellLikeSpellId: z.string().optional(),
  usesPerDay: z.number().int().positive().optional(),
  spellLikeCasterLevel: z.number().int().positive().optional(),
  scalingAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
  casterLevelFormula: z.enum(['character_level', 'class_level', 'racial_hd', 'half_class_level', 'fixed_1']).optional(),
  toggleGroup: z.string().optional(),
  doctrineToggleKey: z.enum(['decisiveStrike', 'whirlingFrenzy']).optional(),
  grantsSelfTag: z.string().optional(),
  requiredSelfTagsAny: z.array(z.string()).optional(),
  isDefaultInGroup: z.boolean().optional(),
  validTargetCategories: z.array(DnD35TargetCategorySchema).optional(),
  formOverlay: DnD35FormOverlayDescriptorSchema.optional(),
  spellStrike: DnD35SpellStrikeDescriptorSchema.optional(),
  variableDial: z
    .object({
      min: z.number().int().nonnegative().default(0),
      maxCapRule: z.enum(['bab', 'fixed_5', 'class_level']),
      attackDeltaPerPoint: z.number().default(0),
      damageDeltaPerPoint: z.number().default(0),
      acDeltaPerPoint: z.number().default(0),
      twoHandedMultiplier: z.number().positive().optional(),
      legacyPropertyKey: z.enum(['powerAttackAmount', 'combatExpertiseAmount']).optional(),
      tempHpPerPoint: z.number().nonnegative().optional(),
      tempHpDurationRounds: z.number().int().positive().optional(),
      tempHpStatusId: z.string().optional(),
      requiredStrikeTagsAny: z.array(z.string()).optional()
    })
    .optional(),
  chargeCost: z.number().int().positive().optional(),
  grantBudgetAction: z.enum(['move', 'standard', 'full_round']).optional(),
  grantedOverlayTurns: z.number().int().positive().optional(),
  grantedOverlayModifiers: z.array(DnD35DeclarativeModifierSchema).optional(),
  grantedOverlayTags: z.array(z.string()).optional(),
  rangedTouchRay: z
    .object({
      rangeFt: z.number().int().positive().default(90),
      damageDice: z.string().default('1d6'),
      diceCountScaling: z
        .object({
          baseValue: z.number().default(0),
          perCL: z.number().default(0),
          clStepInterval: z.number().int().positive().default(1),
          startAboveCL: z.number().int().nonnegative().default(0),
          minCap: z.number().optional(),
          maxCap: z.number().optional()
        })
        .optional(),
      damageType: DnD35DamageTypeSchema.default('fire'),
      allowsSpellResistance: z.boolean().default(true),
      maxUsesPerRound: z.number().int().positive().default(1),
      requiresStanceTag: z.string().optional()
    })
    .optional()
});
export type DnD35ActivatedAbilityDescriptor = z.infer<typeof DnD35ActivatedAbilityDescriptorSchema>;

/** Declarative tag-conditional resource pool bonus (e.g., Reliquary Holy Symbol, Nightstick). */
export const DnD35ConditionalPoolBonusSchema = z.object({
  poolId: z.string(),
  targetPoolTag: z.string().optional(),
  value: z.number().int(),
  sameSourceStackKey: z.string().optional(),
  condition: DnD35ModifierTagConditionSchema.optional()
});
export type DnD35ConditionalPoolBonus = z.infer<typeof DnD35ConditionalPoolBonusSchema>;

/** Declarative tag-unified Smite strike profile (Paladin Smite Evil, Ordained Champion Smite, KotR Smite Undead, Crusader Smite). */
export const DnD35SmiteProfileSchema = z.object({
  smiteId: z.string(),
  name: z.string(),
  armedStatusId: z.string(),
  poolId: z.string(),
  alternatePoolTag: z.string().optional(),
  alternatePoolCost: z.number().int().positive().default(1),
  actionCost: z.enum(['standard', 'move', 'full_round', 'swift', 'immediate', 'free', 'none']).default('free'),
  targetCondition: DnD35ModifierTagConditionSchema.optional(),
  attackAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('cha'),
  fixedAttackBonus: z.number().int().optional(),
  damageScalingSource: z.enum(['scaling_pool', 'class_level', 'total_hd', 'domain_level']).default('class_level'),
  damageScalingId: z.string().optional(),
  damageMaxCap: z.number().int().positive().optional(),
  chargeMultiplierTag: z.string().optional(),
  chargeDamageMultiplier: z.number().int().positive().optional(),
  refundOnMissOrInvalidCharge: z.boolean().default(false),
  doubleBonusDamageOnNat20WithoutConfirm: z.boolean().default(false),
  rerollIncorporealMissChance: z.boolean().default(false)
});
export type DnD35SmiteProfile = z.infer<typeof DnD35SmiteProfileSchema>;

/** Declarative weapon-stored spell channeling profile (Ordained Champion, Spellsword, Duskblade). */
export const DnD35ChannelSpellProfileSchema = z.object({
  channelId: z.string(),
  name: z.string(),
  actionCost: z.enum(['move', 'standard', 'full_round']).default('move'),
  maxStoredSpells: z.number().int().positive().default(1),
  durationTurns: z.number().int().positive().default(4800),
  allowedCastTimes: z.array(z.string()).default(['free', 'swift', 'immediate', 'move', 'standard']),
  requiresCreatureTarget: z.boolean().default(true),
  singleTargetOverride: z.boolean().default(true),
  dischargeMode: z.enum(['next_hit', 'all_hits_this_round']).default('next_hit')
});
export type DnD35ChannelSpellProfile = z.infer<typeof DnD35ChannelSpellProfileSchema>;

/** Declarative runtime resolution payload for activated resource pools. */
export const DnD35PoolActionDescriptorSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('turn_or_rebuke_undead'),
    mode: z.enum(['turn', 'rebuke', 'by_alignment']).default('by_alignment'),
    isGreaterTurning: z.boolean().default(false),
    rangeFt: z.number().int().positive().default(60),
    levelSourceId: z.string().default('turn_undead_effective_level'),
    targetCondition: DnD35ModifierTagConditionSchema.optional(),
    turningDamageDice: z.string().default('2d6'),
    destroyHdDivisor: z.number().int().positive().default(2),
    turnResistanceStat: z.string().default('turn_resistance'),
    turnedStatusId: z.string().default('turned'),
    rebukedStatusId: z.string().default('rebuked'),
    commandedStatusId: z.string().default('commanded'),
    controlPoolKey: z.string().default('commanded_undead')
  }),
  z.object({
    kind: z.literal('aoe_damage_burst'),
    rangeFt: z.number().int().positive(),
    damageDiePerLevel: z.string().default('d6'),
    fixedDamageDice: z.string().optional(),
    levelSource: z.enum(['scaling_pool', 'class_level', 'character_level']).default('scaling_pool'),
    levelSourceId: z.string().optional(),
    damageType: DnD35DamageTypeSchema.default('positive'),
    saveType: DnD35SaveTypeSchema.default('will'),
    saveDcFormula: z
      .enum(['10_plus_level_plus_ability', '10_plus_half_level_plus_ability'])
      .default('10_plus_level_plus_ability'),
    saveAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('cha'),
    saveHalfDamage: z.boolean().default(true),
    proneOnFail: z.boolean().optional(),
    ignoreStability: z.boolean().optional(),
    targetCondition: DnD35ModifierTagConditionSchema.optional(),
    ignoreIncorporealMiss: z.boolean().default(true),
    subtractTargetStat: z.string().optional(),
    excludeAllies: z.boolean().optional()
  }),
  z.object({
    kind: z.literal('aoe_ally_buff'),
    rangeFt: z.number().int().positive(),
    statusId: z.string(),
    durationRounds: z.number().int().positive().default(1),
    effectTags: z.array(z.string()).default([]),
    modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
    includeSelf: z.boolean().default(false),
    targetCondition: DnD35ModifierTagConditionSchema.optional(),
    performanceTag: z.string().optional(),
    isMindAffecting: z.boolean().default(false),
    extraSelfStatusesByTag: z.record(z.string(), z.string()).optional(),
    maxTargetsFormula: DnD35ModifierValueFormulaSchema.optional(),
    bonusHpDicePerTarget: z.string().optional(),
    bonusHpConMultiplier: z.number().int().nonnegative().optional(),
    saveReplacementSkillId: z.string().optional(),
    saveReplacementEffectTagsAny: z.array(z.string()).optional(),
    grantedTags: z.array(z.string()).default([]),
    grantedTagsByAlignment: z.record(z.string(), z.array(z.string())).optional()
  }),
  z.object({
    kind: z.literal('self_heal'),
    healFormula: z.enum(['character_level', 'level_times_ability_mod', 'class_level', 'ability_modifier_min_one']),
    abilityId: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
    healingSourceKind: z.enum(['pool', 'maneuver']).default('pool'),
    consumeActualHealedAmount: z.boolean().optional(),
    targetMode: z.enum(['self', 'self_or_chosen_ally']).default('self'),
    rangeFt: z.number().int().positive().default(5)
  }),
  z.object({
    kind: z.literal('arm_smite'),
    smiteProfile: DnD35SmiteProfileSchema
  }),
  z.object({
    kind: z.literal('spell_slot_sacrifice_buff'),
    minSlotLevel: z.number().int().min(1).max(9).default(1),
    durationSource: z.enum(['class_level', 'fixed']).default('class_level'),
    durationSourceId: z.string().optional(),
    fixedDurationRounds: z.number().int().positive().optional(),
    effectKind: z.enum(['damage_reduction', 'melee_damage_bonus', 'armed_strike_attack_and_dice']),
    valueBaseOffset: z.number().int().default(1),
    attackBonus: z.number().int().optional(),
    bonusDicePerSlotLevel: z.number().int().positive().optional(),
    bonusDiceSides: z.number().int().positive().optional(),
    drBypassTags: z.array(z.string()).default(['chaotic']),
    bonusType: DnD35BonusTypeSchema.default('untyped'),
    statusId: z.string()
  }),
  z.object({
    kind: z.literal('modal_allocation_buff'),
    statusId: z.string(),
    durationRounds: z.number().int().positive().default(10),
    toggleGroup: z.string(),
    defaultModeId: z.string(),
    bonusTypeByAlignment: z
      .object({
        evil: DnD35BonusTypeSchema.default('profane'),
        other: DnD35BonusTypeSchema.default('sacred')
      })
      .optional(),
    valuesByCharacterLevel: z.record(z.string(), z.number().int()),
    modes: z
      .array(
        z.object({
          modeId: z.string(),
          label: z.string(),
          targetStat: z.string()
        })
      )
      .min(2),
    extraUsePoolTag: z.string().optional(),
    extraUsePoolCost: z.number().int().positive().optional()
  }),
  z.object({
    kind: z.literal('status_buff'),
    statusId: z.string(),
    durationRounds: z.number().int().positive().default(5),
    abilityDurationStat: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
    minDurationRounds: z.number().int().positive().optional(),
    modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
    ruleOverrides: z.array(DnD35RuleOverrideEntrySchema).default([]),
    grantedTags: z.array(z.string()).default([]),
    targetMode: z.enum(['self', 'chosen_ally', 'self_or_chosen_ally', 'chosen_enemy']).default('self'),
    excludeSourceActor: z.boolean().optional(),
    rangeFt: z.number().int().positive().default(30),
    bonusTypeByAlignment: z
      .object({
        evil: DnD35BonusTypeSchema.default('profane'),
        other: DnD35BonusTypeSchema.default('sacred')
      })
      .optional(),
    alternatePoolTag: z.string().optional(),
    alternatePoolCost: z.number().int().positive().optional(),
    requiredReserveFormula: DnD35ModifierValueFormulaSchema.optional(),
    minSpellLevel: z.number().int().min(1).max(9).optional(),
    rangeFtPerReserveLevel: z.number().int().positive().optional(),
    toggleOffIfActive: z.boolean().optional(),
    isPermanent: z.boolean().optional(),
    preventReactivateIfActive: z.boolean().optional(),
    blockedBySelfTagsAny: z.array(z.string()).optional(),
    includeGrantedAbilityModInDuration: z.boolean().optional(),
    grantedNaturalWeapons: z.array(NaturalWeaponDescriptorSchema).optional(),
    freeMetamagicNextSpell: z
      .object({
        metamagicFeatId: z.string().min(1).optional(),
        metamagicFeatIds: z.array(z.string().min(1)).optional(),
        anyOwnedMetamagic: z.boolean().optional(),
        overrideCastingTime: z.enum(['swift', 'immediate']).optional(),
        maxSpellLevel: z.number().int().min(0).max(9).optional(),
        tradition: z.enum(['arcane', 'divine', 'any']).default('any')
      })
      .optional(),
    suppressBoundVestigeRounds: z.number().int().positive().optional(),
    onExpireStoredPhaseAbilityLoss: z
      .object({
        featureId: z.string().min(1),
        ability: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']),
        harmKind: z.enum(['damage', 'drain']).default('damage'),
        riseTemplateOnZeroId: z.string().min(1).optional(),
        suppressRiseTemplateTags: z.array(z.string().min(1)).optional(),
        riseDelayDice: z.string().min(1).optional(),
        riseDelayUnit: z.enum(['rounds', 'days']).default('days'),
        riseFactionId: z.string().min(1).optional()
      })
      .optional(),
    onExpireConditionId: z.string().optional(),
    onExpireDurationRounds: z.number().int().positive().optional(),
    onExpireSuppressedByTags: z.array(z.string()).optional()
  }),
  z.object({
    kind: z.literal('shed_negative_level_will'),
    defaultDc: z.number().int().positive().default(15)
  }),
  z.object({
    kind: z.literal('aoe_remove_negative_levels_turning'),
    rangeFt: z.number().int().positive().default(30),
    alternatePoolTag: z.string().optional(),
    alternatePoolCost: z.number().int().positive().default(1)
  }),
  z.object({
    kind: z.literal('roll_reroll'),
    eligibleRollKinds: z
      .array(
        z.enum([
          'save',
          'attack',
          'skill',
          'ability_check',
          'damage',
          'power_damage',
          'manifester_level_check',
          'caster_level_check',
          'initiative',
          'healing'
        ])
      )
      .default(['save']),
    triggerCondition: z
      .object({
        onFailureOnly: z.boolean().default(true),
        belowExpectedAverage: z.boolean().optional(),
        naturalRollMax: z.number().int().positive().optional(),
        naturalRollMin: z.number().int().positive().optional(),
        saveTypes: z.array(DnD35SaveTypeSchema).optional(),
        effectTagsAny: z.array(z.string()).optional()
      })
      .default({ onFailureOnly: true }),
    resolutionMode: z.enum(['accept_second', 'take_higher', 'take_lower']).default('accept_second'),
    costPerUse: z.number().int().positive().default(1),
    actionCost: z.enum(['none', 'free', 'immediate', 'swift']).default('free'),
    bonusDelta: z.number().int().default(0),
    bonusType: DnD35BonusTypeSchema.default('luck'),
    label: z.string().optional()
  }),
  z.object({
    kind: z.literal('arm_declared_roll_bonus'),
    statusId: z.string(),
    durationRounds: z.number().int().positive().default(10),
    eligibleRollKinds: z
      .array(
        z.enum([
          'save',
          'attack',
          'skill',
          'ability_check',
          'damage',
          'power_damage',
          'manifester_level_check',
          'caster_level_check',
          'initiative',
          'healing'
        ])
      )
      .min(1),
    bonusValue: z.number().int(),
    valueFormula: DnD35ModifierValueFormulaSchema.optional(),
    bonusType: DnD35BonusTypeSchema.default('luck'),
    requiresConductPredicate: z.enum(['exalted', 'good', 'lawful']).optional(),
    requiredSelfTagsAll: z.array(z.string()).optional(),
    targetMode: z.enum(['self', 'chosen_ally', 'self_or_chosen_ally']).default('self'),
    rangeFt: z.number().int().positive().default(30)
  }),
  z.object({
    kind: z.literal('wild_shape'),
    levelSourceId: z.string().default('wild_shape_level'),
    formDurationHoursPerLevel: z.number().positive().default(1),
    healPerRestoredHd: z.number().int().nonnegative().default(1),
    allowedCreatureTypes: z.array(z.string()).default(['animal'])
  }),
  z.object({
    kind: z.literal('animate_corpse_zone'),
    rangeFt: z.number().int().positive().default(60),
    levelSourceId: z.string().default('turn_undead_effective_level'),
    alternatePoolTag: z.string().optional(),
    alternatePoolCost: z.number().int().positive().default(1),
    maxHdMultiplier: z.number().int().positive().default(2),
    recentCorpseThresholdDays: z.number().positive().default(1),
    recentTemplateId: z.string().default('zombie'),
    agedTemplateId: z.string().default('skeleton'),
    controlPoolKey: z.string().default('commanded_undead'),
    durationRounds: z.number().int().positive().default(10)
  }),
  z.object({
    kind: z.literal('reserve_save_or_condition'),
    rangeFt: z.number().int().positive().default(30),
    requiredReserveFormula: DnD35ModifierValueFormulaSchema,
    minSpellLevel: z.number().int().min(1).max(9).default(1),
    saveType: DnD35SaveTypeSchema.default('will'),
    saveDcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
    statusId: z.string(),
    durationRounds: z.number().int().positive().default(1),
    targetCondition: DnD35ModifierTagConditionSchema.optional(),
    modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
    grantedTags: z.array(z.string()).default([])
  }),
  z.object({
    kind: z.literal('immediate_self_status'),
    statusId: z.string(),
    durationRounds: z.number().int().positive().default(1),
    cooldownStatusId: z.string().optional(),
    cooldownRounds: z.number().int().positive().optional(),
    floatingText: z.string().optional()
  }),
  z.object({
    kind: z.literal('immediate_evade_teleport'),
    maxRangeTiles: z.number().int().positive().default(2),
    floatingText: z.string().optional(),
    actionVerb: z.string().optional()
  }),
  z.object({
    kind: z.literal('ranged_touch_ray'),
    rangeFt: z.number().int().positive().default(60),
    dicePerTwoHd: z.number().int().positive().default(1),
    maxDice: z.number().int().positive().default(10),
    dieSides: z.number().int().positive().default(6),
    damageType: z.string().default('untyped'),
    targetTagsAll: z.array(z.string()).default([]),
    requiredReserveFormula: DnD35ModifierValueFormulaSchema.optional(),
    minSpellLevel: z.number().int().min(1).max(9).optional(),
    rangeFtPerReserveLevel: z.number().int().positive().optional(),
    useRegularRangedAttack: z.boolean().optional()
  }),
  z.object({
    kind: z.literal('con_sacrifice_touch_heal'),
    maxConDamagePerUse: z.number().int().positive().default(6),
    stepConDamage: z.number().int().positive().default(2),
    hpPerHdPerStep: z.number().int().positive().default(1),
    abilityDamageHealPerStep: z.number().int().nonnegative().default(1),
    grantsDiseaseAndPoisonNeutralize: z.boolean().default(true)
  }),
  z.object({
    kind: z.literal('breath_weapon_mode'),
    modeId: z.string()
  }),
  z.object({
    kind: z.literal('toggle_meta_breath'),
    featId: z.string()
  }),
  z.object({
    kind: z.literal('opposed_social_attack'),
    attackerSkillId: z.string(),
    defenderResistanceMode: z.enum(['skill', 'level_plus_wis']).default('level_plus_wis'),
    defenderSkillId: z.string().optional(),
    rangeFt: z.number().int().positive().default(120),
    useVesselSightingRange: z.boolean().default(false),
    requiresTargetTagsAny: z.array(z.string()).default([]),
    outcomeTiers: z
      .array(
        z.object({
          minMargin: z.number().int().optional(),
          maxMargin: z.number().int().optional(),
          statusId: z.string(),
          escalateFear: z.boolean().default(true),
          durationRounds: z.number().int().positive().default(10),
          sightAnchored: z.boolean().default(false),
          afterSightLostRounds: z.number().int().positive().default(1)
        })
      )
      .min(1)
  }),
  z.object({
    kind: z.literal('sense_overlay'),
    senseType: z.enum(['scent', 'darkvision', 'blindsense', 'blindsight', 'tremorsense', 'low_light']),
    rangeFt: z.number().int().positive().default(30),
    durationMinutesPerHd: z.number().positive().default(1),
    statusId: z.string(),
    grantsSelfTag: z.string().optional()
  }),
  z.object({
    kind: z.literal('proximity_sense_sweep'),
    senseType: z.enum(['darkvision', 'blindsense', 'blindsight', 'tremorsense', 'scent']),
    rangeFt: z.number().int().positive().default(30),
    maxDarkvisionOverrideFt: z.number().int().positive().optional(),
    requiredSelfTagsAny: z.array(z.string()).default([])
  }),
  z.object({
    kind: z.literal('modify_taint'),
    axis: z.enum(['corruption', 'depravity', 'both']).default('both'),
    delta: z.number().int().default(1),
    targetMode: z.enum(['self', 'chosen_target']).default('chosen_target'),
    rangeFt: z.number().int().positive().default(5),
    saveType: DnD35SaveTypeSchema.optional(),
    saveDcFormula: z.enum(['10_plus_half_hd_plus_ability', '10_plus_level_plus_ability']).optional(),
    saveAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
    statusId: z.string().optional(),
    durationRounds: z.number().int().positive().optional(),
    modifiers: z.array(DnD35DeclarativeModifierSchema).default([])
  }),
  z.object({
    kind: z.literal('essentia_capacity_override'),
    durationRounds: z.number().int().positive().default(1),
    requiresPsionicFocus: z.boolean().default(true),
    targetReceptacleFilter: z
      .enum(['any_unlocked', 'feat_only', 'soulmeld_only', 'all_soulmelds'])
      .default('any_unlocked')
  }),
  z.object({
    kind: z.literal('rebind_chakra_soulmeld'),
    chakraId: z.string().min(1).default('totem'),
    actionCost: z.enum(['full_round', 'standard', 'move', 'swift']).default('full_round')
  }),
  z.object({
    kind: z.literal('manifest_weapon_action'),
    subAction: z
      .enum(['materialize', 'reshape', 'charge_psychic_strike', 'dismiss', 'bladewind', 'knife_to_the_soul'])
      .default('materialize'),
    formId: z.string().optional(),
    abilityTarget: z.enum(['int', 'wis', 'cha']).optional()
  }),
  z.object({
    kind: z.literal('reshape_soulmeld'),
    actionCost: z.enum(['full_round', 'standard', 'move', 'swift']).default('full_round'),
    provokesAoO: z.boolean().default(true),
    blocksChakraBindUntilRest: z.boolean().default(true)
  }),
  z.object({
    kind: z.literal('perform_ritual'),
    ritualId: z.string()
  }),
  z.object({
    kind: z.literal('gain_psionic_focus'),
    concentrationDc: z.number().int().positive().default(20)
  }),
  z.object({
    kind: z.literal('recover_single_maneuver'),
    focusCost: z.number().int().nonnegative().default(1),
    ppPerManeuverLevel: z.number().int().nonnegative().default(1)
  }),
  z.object({
    kind: z.literal('melee_touch_hp_threshold_death'),
    rangeFt: z.number().int().positive().default(5),
    dicePerLevel: z.string().default('1d6'),
    levelSource: z.enum(['class_level', 'character_level', 'total_hd', 'domain_level']).default('class_level'),
    classId: z.string().optional(),
    domainId: z.string().optional(),
    isDeathEffect: z.boolean().default(true),
    targetCondition: DnD35ModifierTagConditionSchema.optional()
  }),
  z.object({
    kind: z.literal('cast_sla_spell'),
    spellId: z.string(),
    casterLevelSource: z.enum(['class_level', 'total_hd', 'fixed', 'domain_level']).default('class_level'),
    classId: z.string().optional(),
    domainId: z.string().optional(),
    fixedCasterLevel: z.number().int().positive().optional(),
    casterLevelDivisor: z.number().positive().optional(),
    scalingAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('wis'),
    targetMode: z.enum(['self', 'chosen_ally', 'self_or_chosen_ally', 'any']).optional(),
    rangeFt: z.number().int().positive().optional()
  }),
  z.object({
    kind: z.literal('melee_save_or_effect'),
    rangeFt: z.number().int().positive().default(5),
    requireUnarmed: z.boolean().default(false),
    saveType: DnD35SaveTypeSchema.default('fort'),
    dcBase: z.number().int().default(10),
    dcLevelSource: z.enum(['class_level', 'character_level', 'total_hd']).default('class_level'),
    dcLevelDivisor: z.number().positive().default(1),
    dcClassId: z.string().optional(),
    dcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('wis'),
    effectKind: z.enum(['death', 'condition', 'status']).default('death'),
    conditionId: z.string().optional(),
    statusId: z.string().optional(),
    durationRounds: z.number().int().positive().default(1),
    effectTags: z.array(z.string()).default([]),
    targetCondition: DnD35ModifierTagConditionSchema.optional()
  }),
  z.object({
    kind: z.literal('ally_attack_intercept'),
    rangeFt: z.number().int().positive().default(5),
    incomingDamageMultiplier: z.number().positive().default(1.5),
    defaultPolicyEnabled: z.boolean().default(true),
    actionCost: z.enum(['free', 'swift', 'immediate']).default('immediate')
  }),
  z.object({
    kind: z.literal('lethal_stabilize_intercept'),
    clampHp: z.number().int().default(-9),
    minPreviousHp: z.number().int().default(1),
    autoStabilize: z.boolean().default(true),
    actionCost: z.enum(['none', 'free', 'immediate']).default('immediate')
  }),
  z.object({
    kind: z.literal('stance_subsumption'),
    overrideId: z.string().min(1),
    statusId: z.string().min(1),
    stanceGroupId: z.string().min(1).default('martial_stance'),
    requiredDisciplines: z.array(z.string().min(1)).default([]),
    keepSubsumedIfTag: z.string().min(1).optional(),
    maxMoveFtPerTurn: z.number().nonnegative().optional(),
    optionalSpellSlotBurn: z
      .object({
        tradition: z.enum(['arcane', 'divine', 'any']).default('arcane'),
        minSlotLevel: z.number().int().min(1).max(9).default(1),
        drPerSlotLevel: z.number().int().positive().optional(),
        maxDr: z.number().int().positive().optional(),
        drBypassTags: z.array(z.string()).default(['evil']),
        auraDamageDicePerSlot: z.string().optional(),
        auraRadiusFt: z.number().int().positive().optional(),
        durationRounds: z.number().int().positive().optional()
      })
      .optional(),
    alternatingTurnPhases: z.array(z.string().min(1)).optional(),
    grantedTags: z.array(z.string()).default([]),
    modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
    ruleOverrides: z.array(DnD35RuleOverrideEntrySchema).default([]),
    actionCost: z.enum(['free', 'swift', 'immediate', 'standard']).default('swift')
  }),
  z.object({
    kind: z.literal('expend_maneuver_action'),
    payloadKind: z.enum([
      'pouncing_dual_strike',
      'rending_bonus_damage',
      'grant_returning_buff',
      'ricochet_full_attack',
      'blade_storm_all_targets'
    ]),
    disciplines: z.array(z.string().min(1)).default([]),
    maneuverTypes: z.array(z.enum(['strike', 'boost', 'counter'])).default([]),
    statusId: z.string().optional(),
    bonusDamageDice: z.string().optional(),
    durationRounds: z.number().int().positive().default(1),
    rangeFt: z.number().int().positive().default(60),
    actionCost: z.enum(['free', 'swift', 'standard', 'full_round']).default('standard')
  }),
  z.object({
    kind: z.literal('grant_extra_action'),
    grantedActionKind: z.enum(['move', 'standard', 'full_round', 'swift']).default('swift'),
    actionCost: z.enum(['none', 'free', 'swift']).default('free')
  }),
  z.object({
    kind: z.literal('phased_touch_ability'),
    featureId: z.string().min(1),
    phaseOneKind: z.enum(['negative_energy_damage']).default('negative_energy_damage'),
    phaseTwoKind: z.enum(['heal_stored_amount']).default('heal_stored_amount'),
    baseDice: z.string().default('1d6'),
    addAbilityMod: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
    actionCost: z.enum(['standard', 'swift', 'free']).default('standard')
  }),
  z.object({
    kind: z.literal('reactive_ward_charge'),
    featureId: z.string().min(1),
    wardStatusId: z.string().min(1),
    wardDurationRounds: z.number().int().positive().default(2),
    triggerKind: z.enum(['on_energy_resist', 'on_hit_taken']).optional(),
    triggerDamageType: z.string().min(1).optional(),
    chargedStatusId: z.string().min(1).optional(),
    chargedDamageDice: z.string().optional(),
    chargedDamageType: z.string().optional(),
    chargedRangeFt: z.number().int().positive().default(60),
    chargedRadiusFt: z.number().int().nonnegative().default(0),
    chargedSaveType: z.enum(['fort', 'ref', 'will']).optional(),
    cooldownRounds: z.number().int().nonnegative().default(0),
    actionCost: z.enum(['immediate', 'swift', 'standard', 'free']).default('swift')
  }),
  z.object({
    kind: z.literal('temporary_maneuver_or_enemy_training'),
    featureId: z.string().min(1),
    allowedDisciplines: z.array(z.string().min(1)).default([]),
    statusId: z.string().min(1),
    requiredSelfTag: z.string().min(1).optional(),
    bonusAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('int'),
    durationRounds: z.number().int().positive().default(10),
    actionCost: z.enum(['free', 'swift', 'standard']).default('swift')
  }),
  z.object({
    kind: z.literal('immolation_nova'),
    radiusFt: z.number().int().positive().default(20),
    damageDice: z.string().default('20d6'),
    saveAbility: z.enum(['int', 'wis', 'cha']).default('int'),
    baseDc: z.number().int().default(19),
    reformationDelayDice: z.string().default('1d6'),
    postReformStatusId: z.string().default('dazed'),
    postReformStatusDurationTurns: z.number().int().positive().default(1),
    clearConditionIds: z
      .array(z.string())
      .default(['ability_damage', 'ability_drain', 'blinded', 'deafened', 'diseased', 'paralyzed', 'poisoned']),
    actionCost: z.enum(['standard', 'full_round']).default('standard')
  }),
  z.object({
    kind: z.literal('immediate_extra_turn'),
    requiredSelfTag: z.string().min(1).optional(),
    preserveInitiativeOrder: z.boolean().default(true),
    disallowDuringOwnTurn: z.boolean().default(true),
    actionCost: z.enum(['immediate', 'free']).default('immediate')
  }),
  z.object({
    kind: z.literal('create_terrain_pillar'),
    rangeFt: z.number().int().positive().default(60),
    tileId: z.string().min(1).default('stone_wall'),
    durationRounds: z.number().int().positive().default(10),
    saveDcBase: z.number().int().default(10),
    saveAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('str'),
    proneOnFail: z.boolean().default(true),
    actionCost: z.enum(['standard', 'swift']).default('standard')
  })
]);
export type DnD35PoolActionDescriptor = z.infer<typeof DnD35PoolActionDescriptorSchema>;

/** Declarative passive proximity aura granted by a class feature (e.g. Aura of Discipline, Empower Leader). */
export const DnD35PassiveAuraSchema = z.object({
  auraId: z.string(),
  radiusFt: z.number().int().positive(),
  radiusFormula: DnD35ModifierValueFormulaSchema.optional(),
  radiusMode: z.enum(['fixed', 'melee_reach']).default('fixed'),
  includeSelf: z.boolean().default(true),
  /** Which creatures within radiusFt receive this aura's modifiers/tags (default 'allies'). */
  recipientScope: z.enum(['allies', 'enemies', 'all']).default('allies'),
  requiresDesignatedLeader: z.boolean().default(false),
  excludeSourceActorFromTargetGrants: z.boolean().default(false),
  sourceCondition: DnD35ModifierTagConditionSchema.optional(),
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  grantedTags: z.array(z.string()).default([])
});
export type DnD35PassiveAura = z.infer<typeof DnD35PassiveAuraSchema>;

/** Declarative 1-round delayed save retry specification (e.g. Slippery Mind, Lliira's Blessing). */
export const DnD35NextRoundSaveRetrySchema = z.object({
  requiredTagsAny: z.array(z.string())
});
export type DnD35NextRoundSaveRetry = z.infer<typeof DnD35NextRoundSaveRetrySchema>;

/** Canonical declarative resource pool definition schema shared across features, domains, and bundles. */
export const DnD35ResourcePoolDescriptorSchema = z.object({
  poolId: z.string(),
  maxBase: z.number().int().nonnegative(),
  perClassLevel: z.number().nonnegative().optional(),
  maxByClassLevel: z.record(z.string(), z.number().int().nonnegative()).optional(),
  abilityModStat: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
  multiplyClassLevelByAbilityMod: z.boolean().optional(),
  refreshCycle: z
    .enum(['round', 'encounter', 'short_rest', 'rest_8h', 'daily', 'weekly', 'on_level_up'])
    .default('rest_8h'),
  actionCost: z.enum(['standard', 'move', 'full_round', 'swift', 'immediate', 'free', 'none']).optional(),
  icon: z.string().optional(),
  poolTags: z.array(z.string()).default([]),
  creatureKind: z.string().optional(),
  unlimitedUses: z.boolean().optional(),
  fuelPoolTag: z.string().optional(),
  fuelPoolCost: z.number().int().positive().optional(),
  minSkillRanks: z.record(z.string(), z.number().int().nonnegative()).optional(),
  poolAction: DnD35PoolActionDescriptorSchema.optional()
});
export type DnD35ResourcePoolDescriptor = z.infer<typeof DnD35ResourcePoolDescriptorSchema>;

/** Declarative creature special attack effect unit (`M220`: gaze, roar, trample, web, poison, energy drain, paralysis, swallow whole, etc.). */
export const DnD35SpecialAttackUnitSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum([
    'gaze',
    'roar',
    'trample',
    'web',
    'poison',
    'energy_drain',
    'paralysis',
    'swallow_whole',
    'constrict',
    'rend',
    'pounce_rake',
    'breath_like',
    'aura_pulse'
  ]),
  actionCost: DnD35ActionCostSchema.default('standard'),
  shape: z.enum(['single', 'cone', 'line', 'burst', 'emanation']).default('single'),
  rangeFt: z.number().int().nonnegative().default(30),
  saveType: DnD35SaveTypeSchema.optional(),
  dcBase: z.number().int().default(10),
  dcScaling: z.enum(['half_hd', 'full_hd', 'none']).default('half_hd'),
  dcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
  saveOutcome: z.enum(['negates', 'half', 'partial']).default('negates'),
  damageDice: z.string().optional(),
  damageType: DnD35DamageTypeSchema.optional(),
  conditionId: z.string().optional(),
  conditionDurationRounds: z.number().int().positive().default(3),
  conditionDurationDice: z.string().optional(),
  effectTags: z.array(z.string()).default([]),
  trigger: z.enum(['on_activate', 'on_hit', 'on_consume_grant', 'passive_gaze']).optional(),
  grantPoolUses: z.number().int().positive().optional(),
  grantDurationRounds: z.number().int().positive().optional(),
  rampingConcealmentPerRound: z.array(z.number().int().nonnegative()).optional(),
  lightRadiusFt: z.number().int().nonnegative().optional(),
  abilityDamageStat: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
  abilityDamageDice: z.string().optional(),
  negativeLevels: z.number().int().positive().optional(),
  secondarySaveDelayRounds: z.number().int().positive().optional(),
  cooldownDice: z.string().optional(),
  cooldownRounds: z.number().int().positive().optional(),
  usagePoolId: z.string().optional(),
  category: z.enum(['ex', 'su', 'sp']).default('su'),
  castSpellId: z.string().optional(),
  fixedCasterLevel: z.number().int().positive().optional(),
  fixedSaveDc: z.number().int().positive().optional(),
  requiresRangedTouch: z.boolean().optional(),
  arcGroupId: z.string().optional(),
  maxUsesPerRoundInArc: z.number().int().positive().optional(),
  ongoingDamageDice: z.string().optional(),
  ongoingDamageRounds: z.number().int().positive().optional(),
  ongoingDamageType: DnD35DamageTypeSchema.optional(),
  excludedTargetTagsAny: z.array(z.string()).default([])
});
export type DnD35SpecialAttackUnit = z.infer<typeof DnD35SpecialAttackUnitSchema>;

/** Declarative 7-kind weapon strike rider (`M220`). */
export const DnD35WeaponStrikeRiderSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('crit_gated_save'),
    id: z.string(),
    requireCritical: z.boolean().default(true),
    saveType: DnD35SaveTypeSchema,
    dcBase: z.number().int().default(10),
    dcHalfHd: z.boolean().default(true),
    dcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
    conditionId: z.string().optional(),
    durationRounds: z.number().int().positive().default(1),
    abilityDamageStat: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
    abilityDamageDice: z.string().optional(),
    clearAlternateFormStatuses: z.boolean().optional(),
    instantDeath: z.boolean().optional(),
    effectTags: z.array(z.string()).default([]),
    weaponCondition: DnD35ModifierTagConditionSchema.optional(),
    targetCondition: DnD35ModifierTagConditionSchema.optional()
  }),
  z.object({
    kind: z.literal('delayed_secondary_save'),
    id: z.string(),
    delayRounds: z.number().int().positive().default(10),
    saveType: DnD35SaveTypeSchema,
    dc: z.number().int().positive(),
    conditionId: z.string().optional(),
    abilityDamageStat: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
    damageDice: z.string().optional(),
    weaponCondition: DnD35ModifierTagConditionSchema.optional()
  }),
  z.object({
    kind: z.literal('encounter_hit_milestone'),
    id: z.string(),
    hitThreshold: z.number().int().positive().default(1),
    bonusDamageDice: z.string().optional(),
    bonusDamageType: DnD35DamageTypeSchema.optional(),
    conditionId: z.string().optional(),
    durationRounds: z.number().int().positive().default(1),
    weaponCondition: DnD35ModifierTagConditionSchema.optional()
  }),
  z.object({
    kind: z.literal('aligned_damage'),
    id: z.string(),
    alignmentTag: z.enum(['good', 'evil', 'lawful', 'chaotic']).optional(),
    requiredTargetTagsAny: z.array(z.string()).default([]),
    damageDice: z.string().default('2d6'),
    damageType: DnD35DamageTypeSchema.default('positive'),
    flatBonusPerCasterLevelMultiplier: z.number().nonnegative().optional(),
    flatBonusMaxCap: z.number().int().nonnegative().optional(),
    weaponCondition: DnD35ModifierTagConditionSchema.optional()
  }),
  z.object({
    kind: z.literal('per_weapon_extra_attack'),
    id: z.string(),
    extraAttacks: z.number().int().positive().default(1),
    attackPenaltyAll: z.number().int().default(-2),
    requiredWeaponTagsAny: z.array(z.string()).default([])
  }),
  z.object({
    kind: z.literal('sustained_damage'),
    id: z.string(),
    damageDice: z.string(),
    damageType: DnD35DamageTypeSchema,
    weaponCondition: DnD35ModifierTagConditionSchema.optional()
  }),
  z.object({
    kind: z.literal('dr_penetration'),
    id: z.string(),
    bypassTags: z.array(z.string()).min(1),
    weaponCondition: DnD35ModifierTagConditionSchema.optional()
  }),
  z.object({
    kind: z.literal('crit_bonus_dice'),
    id: z.string(),
    dicePerMultiplierStep: z.string().default('1d6'),
    damageType: DnD35DamageTypeSchema.optional(),
    weaponCondition: DnD35ModifierTagConditionSchema.optional()
  }),
  z.object({
    kind: z.literal('knockback_on_hit'),
    id: z.string(),
    pushDistanceFt: z.number().int().positive().default(5),
    pushDistanceDice: z.string().optional(),
    provokesAoO: z.boolean().default(false),
    applyProneOnFail: z.boolean().default(false),
    relativeSizeSaveMod: z.number().int().default(0),
    saveType: DnD35SaveTypeSchema.default('fort'),
    dcBase: z.number().int().default(10),
    dcHalfHd: z.boolean().default(true),
    dcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
    maxTargetRelativeSizeDelta: z.number().int().optional(),
    attackerCondition: DnD35ModifierTagConditionSchema.optional(),
    effectTagsAny: z.array(z.string()).default([])
  }),
  z.object({
    kind: z.literal('apply_status_bundle'),
    id: z.string(),
    target: z.enum(['attacker', 'defender']).default('defender'),
    statusId: z.string(),
    displayName: z.string().optional(),
    durationRounds: z.number().int().positive().default(1),
    polarity: z.enum(['buff', 'debuff']).default('debuff'),
    modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
    ruleOverrides: z.array(DnD35RuleOverrideEntrySchema).default([]),
    grantedTags: z.array(z.string()).default([]),
    damageReduction: DnD35DamageReductionSchema.optional(),
    excludeSourceActorFromTargetGrants: z.boolean().default(false),
    triggerOnMiss: z.boolean().default(false),
    suppressTargetAoOImmediately: z.boolean().default(false),
    oncePerEncounterPerTarget: z.boolean().default(false),
    ongoingDamageDice: z.string().optional(),
    ongoingDamageType: DnD35DamageTypeSchema.optional(),
    clearOnFullHp: z.boolean().default(false),
    immuneIfCritImmune: z.boolean().default(false),
    durationEqualsCritMultiplierOnCrit: z.boolean().default(false),
    saveType: DnD35SaveTypeSchema.optional(),
    dcBase: z.number().int().default(10),
    dcHalfHd: z.boolean().default(true),
    dcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
    saveDcMode: z.enum(['standard', 'damage_dealt', 'pre_attack_skill_roll']).default('standard'),
    linkedConditionId: z.string().optional(),
    fallIfFlyingSpeedZero: z.boolean().default(false),
    sharedSquareWithAttacker: z.boolean().default(false),
    attackerCondition: DnD35ModifierTagConditionSchema.optional(),
    targetCondition: DnD35ModifierTagConditionSchema.optional(),
    weaponCondition: DnD35ModifierTagConditionSchema.optional()
  }),
  z.object({
    kind: z.literal('ability_damage'),
    id: z.string(),
    ability: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']),
    damageDice: z.string(),
    saveType: z.union([DnD35SaveTypeSchema, z.literal('none')]).default('none'),
    saveEffect: z.enum(['negates', 'half', 'none']).default('none'),
    dcBase: z.number().int().default(10),
    dcHalfHd: z.boolean().default(false),
    dcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
    speedPenaltyFt: z.number().int().nonnegative().optional(),
    speedPenaltyDurationRounds: z.number().int().positive().default(10),
    speedPenaltyStatusId: z.string().optional(),
    targetCondition: DnD35ModifierTagConditionSchema.optional(),
    weaponCondition: DnD35ModifierTagConditionSchema.optional()
  }),
  z.object({
    kind: z.literal('save_or_die_or_bonus_damage'),
    id: z.string(),
    saveType: DnD35SaveTypeSchema.default('fort'),
    dcBase: z.number().int().default(10),
    dcHalfHd: z.boolean().default(false),
    dcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
    saveSuccessExtraDamageDice: z.string(),
    damageType: DnD35DamageTypeSchema.optional(),
    immuneIfCritImmune: z.boolean().default(true),
    requirePreAttackSkillSuccess: z.boolean().default(false),
    weaponCondition: DnD35ModifierTagConditionSchema.optional()
  }),
  z.object({
    kind: z.literal('opposed_trip_throw'),
    id: z.string(),
    checkBonus: z.number().int().default(0),
    allowDexForCheck: z.boolean().default(false),
    throwDistanceFt: z.number().int().nonnegative().default(0),
    applyProne: z.boolean().default(true),
    provokesAoO: z.boolean().default(false),
    throwDamageDice: z.string().optional(),
    extraDistanceFtPerMarginStep: z.number().int().nonnegative().optional(),
    extraDamageDicePerMarginStep: z.string().optional(),
    lineCollisionDamageDice: z.string().optional(),
    ignoreOccupiedSquaresOnThrow: z.boolean().default(false),
    secondaryTargetCollision: z
      .object({
        damageDice: z.string(),
        saveType: DnD35SaveTypeSchema.default('ref'),
        saveDcAbility: z.enum(['str', 'dex']).default('str'),
        applyProneOnFail: z.boolean().default(true)
      })
      .optional(),
    weaponCondition: DnD35ModifierTagConditionSchema.optional()
  }),
  z.object({
    kind: z.literal('opposed_disarm'),
    id: z.string(),
    checkBonus: z.number().int().default(0),
    provokesAoO: z.boolean().default(false),
    noCounterDisarm: z.boolean().default(true),
    requireDamageDealt: z.boolean().default(true),
    weaponCondition: DnD35ModifierTagConditionSchema.optional()
  })
]);
export type DnD35WeaponStrikeRider = z.infer<typeof DnD35WeaponStrikeRiderSchema>;

/** Declarative charge bonus/penalty & path turn profile (`M220`). */
export const DnD35ChargeProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  attackBonus: z.number().int().default(2),
  acPenalty: z.number().int().default(-2),
  damageMultiplier: z.number().int().positive().default(1),
  damageBonus: z.number().int().default(0),
  maxPathTurns: z.number().int().nonnegative().default(0),
  minTurnDistanceFt: z.number().int().nonnegative().default(10),
  bonusDamageDice: z.string().optional(),
  grantsFullAttackOnFirstRound: z.boolean().optional(),
  grantsFullAttack: z.boolean().optional(),
  noAoO: z.boolean().optional(),
  flyDuringCharge: z.boolean().optional(),
  ignoreDifficultTerrain: z.boolean().optional(),
  bullRushOnHit: z.boolean().optional(),
  bullRushOnly: z.boolean().optional(),
  bullRushNoAoo: z.boolean().optional(),
  bullRushDamageDice: z.string().optional(),
  bullRushDamageStrMult: z.number().nonnegative().default(1),
  noFollowAfterPush: z.boolean().default(true),
  conditionalTargetBonuses: z
    .array(
      z.object({
        targetCondition: DnD35ModifierTagConditionSchema,
        attackBonus: z.number().int().default(0),
        extraDamageDice: z.string().optional(),
        damageType: DnD35DamageTypeSchema.optional()
      })
    )
    .optional(),
  coordinatedAlliesCharge: z
    .object({
      allyRadiusFt: z.number().int().positive().default(30),
      allyBonusDamage: z.number().int().default(25),
      bonusAttackPerCharger: z.number().int().default(2),
      alliesNoAoO: z.boolean().default(true),
      dualHitStunRounds: z.number().int().positive().default(1)
    })
    .optional(),
  spawnTrailField: z
    .object({
      fieldId: z.string(),
      durationRounds: z.number().int().positive().default(5),
      inSquareDamageDice: z.string().default('6d6'),
      adjacentDamageDice: z.string().default('3d6'),
      damageType: DnD35DamageTypeSchema.default('fire')
    })
    .optional()
});
export type DnD35ChargeProfile = z.infer<typeof DnD35ChargeProfileSchema>;

/** Declarative cohort grant & ECL cap profile (`M220`). */
export const DnD35CohortGrantProfileSchema = z.object({
  grantsCohortAccess: z.boolean().default(true),
  grantsFollowersAccess: z.boolean().default(false),
  minMasterCharacterLevel: z.number().int().positive().default(6),
  maxCohortEclBelowMaster: z.number().int().nonnegative().default(2),
  maxActiveCohorts: z.number().int().positive().default(1),
  allowedCreatureTypes: z.array(z.string()).optional(),
  eclReductionForAllowedTypes: z.number().int().nonnegative().default(0),
  cohortTag: z.string().default('cohort')
});
export type DnD35CohortGrantProfile = z.infer<typeof DnD35CohortGrantProfileSchema>;

/** Declarative companion/familiar/psicrystal/monstrous companion/mount acquisition profile (`M220`). */
export const DnD35CompanionAcquisitionDescriptorSchema = z.object({
  kind: z.enum([
    'familiar',
    'improved_familiar',
    'psicrystal',
    'exalted_companion',
    'monstrous_companion',
    'special_mount'
  ]),
  allowedCompanionIds: z.array(z.string()).default([]),
  levelPenaltyByOption: z.record(z.string(), z.number().int().nonnegative()).default({}),
  autoGrantTemplateIds: z.array(z.string()).default([]),
  empathyCreatureTypes: z.array(z.string()).default([])
});
export type DnD35CompanionAcquisitionDescriptor = z.infer<typeof DnD35CompanionAcquisitionDescriptorSchema>;

/** Declarative feat-level summon ladder & Turn Undead recharge profile (`M220`). */
export const DnD35SummonLadderDescriptorSchema = z.object({
  poolId: z.string(),
  usesPerDay: z.number().int().positive().default(1),
  rechargePoolTag: z.string().optional(),
  rechargePoolCost: z.number().int().positive().default(1),
  durationRoundsPerLevel: z.number().int().positive().default(1),
  tiersByMinLevel: z.array(
    z.object({
      minLevel: z.number().int().positive(),
      raceId: z.string(),
      templateId: z.string().optional()
    })
  )
});
export type DnD35SummonLadderDescriptor = z.infer<typeof DnD35SummonLadderDescriptorSchema>;

/** Declarative feat-specific Handle Animal creature type / DC override (`M220`). */
export const DnD35HandleAnimalTargetOverrideSchema = z.object({
  allowedCreatureTypes: z.array(z.string()).min(1),
  maxIntOverride: z.number().int().positive().default(2),
  dcAdjustment: z.number().int().default(0)
});
export type DnD35HandleAnimalTargetOverride = z.infer<typeof DnD35HandleAnimalTargetOverrideSchema>;

/** Declarative DMG II Teamwork Benefit descriptor (`M220`). */
export const DnD35TeamworkBenefitDescriptorSchema = z.object({
  benefitId: z.string(),
  name: z.string(),
  leaderMinSkillRanks: z.record(z.string(), z.number().int().nonnegative()).default({}),
  leaderRequiredFeatId: z.string().optional(),
  memberMinBab: z.number().int().nonnegative().default(0),
  memberMinSkillRanks: z.record(z.string(), z.number().int().nonnegative()).default({}),
  rangeFt: z.number().int().positive().default(30),
  grantedModifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  grantedTags: z.array(z.string()).default([])
});
export type DnD35TeamworkBenefitDescriptor = z.infer<typeof DnD35TeamworkBenefitDescriptorSchema>;

/** Declarative pool action-cost override (e.g., Quicken Turning, Rapid Inspiration, Quicken Legacy). */
export const DnD35PoolActionCostOverrideSchema = z.object({
  id: z.string(),
  targetPoolTagsAny: z.array(z.string()).default([]),
  targetPoolActionKindsAny: z.array(z.string()).default([]),
  overrideActionCost: z.enum(['standard', 'move', 'full_round', 'swift', 'immediate', 'free', 'none']),
  maxUsesPerRound: z.number().int().positive().optional(),
  requiredSelfTagsAll: z.array(z.string()).optional(),
  fuelPoolId: z.string().optional(),
  fuelPoolCost: z.number().int().positive().optional()
});
export type DnD35PoolActionCostOverride = z.infer<typeof DnD35PoolActionCostOverrideSchema>;

/** Declarative performance eligibility override (e.g., Requiem affecting undead despite mind-affecting immunity). */
export const DnD35PerformanceEligibilityOverrideSchema = z.object({
  id: z.string(),
  performanceTag: z.string().optional(),
  allowTargetTagsAny: z.array(z.string()).min(1),
  bypassMindAffectingImmunity: z.boolean().default(true)
});
export type DnD35PerformanceEligibilityOverride = z.infer<typeof DnD35PerformanceEligibilityOverrideSchema>;

/** Declarative performance duration modifier (e.g., Requiem 0.5x undead duration, Lingering Song +5 rounds). */
export const DnD35PerformanceDurationModifierSchema = z.object({
  id: z.string(),
  performanceTag: z.string().optional(),
  targetTagsAny: z.array(z.string()).default([]),
  durationMultiplier: z.number().positive().default(1),
  bonusRounds: z.number().int().default(0),
  minDurationRounds: z.number().int().positive().default(1)
});
export type DnD35PerformanceDurationModifier = z.infer<typeof DnD35PerformanceDurationModifierSchema>;

/** Declarative Meta-SLA feat descriptor (e.g., Quicken/Empower/Purify Spell-Like Ability). */
export const DnD35MetaSlaDescriptorSchema = z.object({
  id: z.string(),
  usesPerDayPerAbility: z.number().int().positive().default(3),
  effectiveLevelBump: z.number().int().nonnegative().default(2),
  maxHalfClCap: z.boolean().default(true),
  metamagicActionOverride: z.enum(['swift', 'full_round']).optional(),
  damageMultiplier: z.number().positive().optional(),
  alignmentDamageProfile: z
    .object({
      good: z.object({ multiplier: z.number().min(0) }).optional(),
      neutral: z.object({ multiplier: z.number().min(0) }).optional(),
      evil: z.object({ multiplier: z.number().min(0) }).optional()
    })
    .optional()
});
export type DnD35MetaSlaDescriptor = z.infer<typeof DnD35MetaSlaDescriptorSchema>;

/** Declarative cross-feat adjustment to an existing Tactical Variable Dial (e.g., Quickstaff on Combat Expertise). */
export const DnD35VariableDialAdjustmentSchema = z.object({
  id: z.string(),
  targetAbilityId: z.string(),
  minDialPoints: z.number().int().nonnegative().default(1),
  activationCondition: DnD35ModifierTagConditionSchema.optional(),
  extraAcDelta: z.number().int().default(0),
  extraDamageDelta: z.number().int().default(0),
  extraAttackDelta: z.number().int().default(0),
  maxCapBonus: z.number().int().nonnegative().default(0)
});
export type DnD35VariableDialAdjustment = z.infer<typeof DnD35VariableDialAdjustmentSchema>;

/**
 * Universal Zod schema for a named, atomic Effect Bundle (`DnD35EffectBundleSchema`).
 * Reusable across Feats, Class Features, ACFs, Domain Granted Powers, Racial Traits,
 * Creature Types, Subtypes, and Templates.
 */
export const DnD35SneakAttackRiderSchema = z.object({
  id: z.string(),
  name: z.string(),
  sacrificedSneakDice: z.number().int().nonnegative().default(0),
  abilityDamageStat: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
  abilityDamageAmount: z.number().int().positive().optional(),
  conditionId: z.string().optional(),
  durationRounds: z.number().int().positive().optional(),
  stealArcanaKind: z.enum(['spell', 'power', 'spell_effect', 'energy_resistance']).optional(),
  appliesToSneakImmuneWithTag: z.string().optional()
});
export type DnD35SneakAttackRider = z.infer<typeof DnD35SneakAttackRiderSchema>;

export const DnD35TacticalOptionSchema = z.object({
  optionId: z.string(),
  name: z.string(),
  kind: z.enum([
    'dial_penalty_redirect',
    'setup_charge_payoff',
    'bab_substitution',
    'spell_rehearsal',
    'bull_rush_vector_redirect',
    'bull_rush_collision_trip'
  ]),
  requiredCondition: DnD35ModifierTagConditionSchema.optional(),
  sourceDialId: z.string().optional(),
  redirectPenaltyFrom: z.enum(['attack']).optional(),
  redirectPenaltyTo: z.enum(['ac']).optional(),
  minDialPoints: z.number().int().positive().optional(),
  setupTrigger: z.enum(['on_attack', 'on_hit', 'on_charge', 'on_spell_cast', 'on_dodge_or_move']).optional(),
  payoffTrigger: z.enum(['on_attack', 'on_charge', 'on_spell_cast', 'passive_turn']).optional(),
  payoffBonusPerStep: z.number().int().default(1),
  maxStacks: z.number().int().positive().default(5),
  expiresAfterRounds: z.number().int().positive().default(1),
  grantedModifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  grantedTags: z.array(z.string()).default([]),
  requiresCharge: z.boolean().optional(),
  maxLateralSquaresPerPushSquare: z.number().int().positive().optional(),
  suppressTripAoO: z.boolean().optional(),
  tripBothTargets: z.boolean().optional()
});
export type DnD35TacticalOption = z.infer<typeof DnD35TacticalOptionSchema>;

/** Declarative skill check substitution rule (e.g., Unnerving Calm using Concentration for Intimidate). */
export const DnD35SkillSubstitutionSchema = z.object({
  id: z.string(),
  targetSkillId: z.string(),
  substituteSkillId: z.string(),
  condition: DnD35ModifierTagConditionSchema.optional(),
  allowOnlyIfHigher: z.boolean().default(false)
});
export type DnD35SkillSubstitution = z.infer<typeof DnD35SkillSubstitutionSchema>;

/** Declarative class-level stacking override for dynamic level_matrix/class_level evaluations (e.g., Song of the White Raven). */
export const DnD35ClassLevelStackingOverrideSchema = z.object({
  id: z.string(),
  targetClassId: z.string(),
  addClassIds: z.array(z.string()).min(1),
  targetScopeTagsAny: z.array(z.string()).default([]),
  minSourceClassLevel: z.number().int().positive().default(1)
});
export type DnD35ClassLevelStackingOverride = z.infer<typeof DnD35ClassLevelStackingOverrideSchema>;

export const DnD35SpellListExpansionSchema = z.object({
  targetClassIds: z.array(z.string()).default([]),
  targetCastingTradition: z.enum(['arcane', 'divine']).optional(),
  sourceDomainIds: z.array(z.string()).default([]),
  spellIdsByLevel: z.record(z.string(), z.array(z.string())).default({}),
  grantsDomainPower: z.boolean().default(false)
});
export type DnD35SpellListExpansion = z.infer<typeof DnD35SpellListExpansionSchema>;

export const DnD35SkillActionCostOverrideSchema = z.object({
  skillId: z.string(),
  actionCost: z.enum(['free', 'swift', 'move', 'standard']),
  usesPerRound: z.number().int().positive().default(1),
  condition: DnD35ModifierTagConditionSchema.optional()
});
export type DnD35SkillActionCostOverride = z.infer<typeof DnD35SkillActionCostOverrideSchema>;

/** Declarative Incarnum Essentia receptacle descriptor for feats/classes (`Gap 11`). */
export const DnD35EssentiaReceptacleDescriptorSchema = z.object({
  receptacleId: z.string(),
  label: z.string(),
  lockUntilRest: z.boolean().default(true),
  capacityBonus: z.number().int().default(0),
  perPointModifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  perPointTags: z.array(z.string()).default([])
});
export type DnD35EssentiaReceptacleDescriptor = z.infer<typeof DnD35EssentiaReceptacleDescriptorSchema>;

/** Reusable manifested weapon form schema (used by class profiles and feat `additionalManifestedWeaponForms`). */
export const DnD35ManifestedWeaponFormSchema = z.object({
  formId: z.string(),
  name: z.string(),
  damageDice: z.string(),
  damageType: DnD35DamageTypeSchema.default('slashing'),
  critThreatMin: z.number().int().min(15).max(20).default(19),
  critMultiplier: z.number().int().min(2).max(4).default(2),
  isLight: z.boolean().default(false),
  allowsDualWieldRuleKey: z.boolean().default(false),
  attackMode: z.enum(['melee', 'ranged', 'ranged_touch']).default('melee'),
  rangeIncrementFt: z.number().int().positive().optional(),
  maxReachFt: z.number().int().positive().optional(),
  damageAbilityOverride: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional()
});
export type DnD35ManifestedWeaponForm = z.infer<typeof DnD35ManifestedWeaponFormSchema>;

/** Declarative additional form unlocked on an existing manifested weapon stacking group (e.g. exotic Mind Blade feats). */
export const DnD35AdditionalManifestedWeaponFormSchema = DnD35ManifestedWeaponFormSchema.extend({
  targetStackingGroupId: z.string().min(1).default('mind_blade')
});
export type DnD35AdditionalManifestedWeaponForm = z.infer<typeof DnD35AdditionalManifestedWeaponFormSchema>;

/** Declarative Psi-Like Ability grant attachable to any `DnD35EffectBundle` (with optional `sharedPoolId`). */
export const DnD35PlaGrantDescriptorSchema = z.object({
  powerId: z.string().min(1),
  usesPerDay: z.number().int().positive().default(1),
  sharedPoolId: z.string().min(1).optional(),
  manifesterLevelSource: z.enum(['total_hd', 'half_hd', 'class_level', 'fixed']).default('half_hd'),
  fixedManifesterLevel: z.number().int().positive().optional(),
  scalingAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('cha'),
  minHd: z.number().int().positive().optional()
});
export type DnD35PlaGrantDescriptor = z.infer<typeof DnD35PlaGrantDescriptorSchema>;

/** Declarative Soulknife / Call Weaponry manifested weapon profile (`Gap 11`). */
export const DnD35ManifestedWeaponProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  formActionCost: z.enum(['move', 'standard', 'free', 'swift']).default('move'),
  psychicStrikeActionCost: z.enum(['move', 'standard', 'free', 'swift']).default('move'),
  defaultFormId: z.string(),
  forms: z.array(DnD35ManifestedWeaponFormSchema).min(1),
  enhancementByClassLevel: z.record(z.string(), z.number().int().nonnegative()).default({}),
  psychicStrikeDiceByClassLevel: z.record(z.string(), z.number().int().nonnegative()).default({}),
  scalingPoolId: z.string().optional(),
  essentiaReceptacleId: z.string().optional(),
  stackingGroupId: z.string().optional()
});
export type DnD35ManifestedWeaponProfile = z.infer<typeof DnD35ManifestedWeaponProfileSchema>;

/** Declarative Spellthief Steal Arcana profile (`Gap 13`). */
export const DnD35StealArcanaDomainSchema = z.enum(['spell', 'power', 'spell_effect', 'energy_resistance']);
export type DnD35StealArcanaDomain = z.infer<typeof DnD35StealArcanaDomainSchema>;

export const DnD35StealArcanaProfileSchema = z.object({
  domains: z.array(DnD35StealArcanaDomainSchema).min(1),
  scalingPoolId: z.string().optional(),
  minClassLevel: z.number().int().positive().default(1),
  storageDurationTurns: z.number().int().positive().default(600),
  stolenEffectMaxRoundsPerLevel: z.number().int().positive().default(10)
});
export type DnD35StealArcanaProfile = z.infer<typeof DnD35StealArcanaProfileSchema>;

/** Declarative Item Creation feat profile (`Gap 14`). */
export const DnD35ItemCreationProfileSchema = z.object({
  kind: z.enum([
    'scroll',
    'epic_scroll',
    'martial_script',
    'psionic_tattoo',
    'power_stone',
    'dorje',
    'cognizance_crystal',
    'psicrown',
    'psionic_arms_and_armor',
    'psionic_construct',
    'universal_item',
    'sanctified_relic',
    'potion',
    'magic_arms_and_armor',
    'rod',
    'staff',
    'wand',
    'wondrous_item',
    'ring'
  ]),
  baseGpFactor: z.number().positive().default(12.5),
  xpDivisor: z.number().positive().default(25),
  zeroLevelFactor: z.number().positive().default(0.5),
  minXpCost: z.number().int().positive().default(1),
  maxSpellOrPowerLevel: z.number().int().min(0).max(9).optional(),
  requiresDeityLink: z.boolean().optional(),
  cooperativeXpAllowed: z.boolean().default(true),
  baseDaysPerThousandGp: z.number().positive().default(1)
});
export type DnD35ItemCreationProfile = z.infer<typeof DnD35ItemCreationProfileSchema>;

/** Declarative Performed Ritual descriptor (`Gap 14`). */
export const DnD35RitualProfileSchema = z.object({
  ritualId: z.string(),
  name: z.string(),
  minSkillRanks: z.record(z.string(), z.number().int().nonnegative()).default({}),
  gpCost: z.number().nonnegative().default(0),
  xpCost: z.number().int().nonnegative().default(0),
  durationHours: z.number().positive().default(24),
  castTimeMinutes: z.number().positive().default(10),
  cooperativeXpAllowed: z.boolean().default(true),
  requiresBloodBondPartners: z.boolean().optional(),
  statusId: z.string().default('ritual_blessing_active'),
  grantedModifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  grantedTags: z.array(z.string()).default([]),
  vengeanceOnPartnerDeath: z
    .object({
      statusId: z.string().default('ritual_blood_bond_vengeance'),
      durationRounds: z.number().int().positive().default(10),
      modifiers: z.array(DnD35DeclarativeModifierSchema).default([])
    })
    .optional()
});
export type DnD35RitualProfile = z.infer<typeof DnD35RitualProfileSchema>;

/** Declarative 3-round concentration substance detection profile (e.g., Thoon Quintessence, `Gap 23`). */
export const DnD35SubstanceDetectionProfileSchema = z.object({
  substanceId: z.string(),
  name: z.string(),
  requiresDetectMagicActive: z.boolean().default(true),
  revealPresenceRound: z.number().int().min(1).max(3).default(1),
  revealPotencyRound: z.number().int().min(1).max(3).default(3),
  rangeFt: z.number().int().positive().default(60),
  potencyThresholds: z
    .array(
      z.object({
        label: z.string(),
        minAmount: z.number().int().nonnegative(),
        maxAmount: z.number().int().nonnegative().optional()
      })
    )
    .default([])
});
export type DnD35SubstanceDetectionProfile = z.infer<typeof DnD35SubstanceDetectionProfileSchema>;

/** Declarative permanence, dismissal, charge-refresh & trigger-release lifecycle descriptor (`Gap 25`). */
export const DnD35EffectLifecycleDescriptorSchema = z.object({
  effectId: z.string(),
  displayName: z.string().optional(),
  isPermanent: z.boolean().default(false),
  dismissible: z.boolean().default(false),
  maxCharges: z.number().int().positive().optional(),
  chargeRefreshCycle: z
    .enum(['round', 'encounter', 'short_rest', 'rest_8h', 'daily', 'weekly', 'on_level_up'])
    .optional(),
  grantsPermanentTags: z.array(z.string()).default([]),
  makeTargetExistingEffectPermanent: z.boolean().default(false),
  triggerRelease: z
    .object({
      triggerWindows: z.array(z.string()).min(1),
      actionCost: z.enum(['free', 'immediate', 'none']).default('immediate'),
      consumesCharge: z.boolean().default(true),
      releasePowerId: z.string().optional(),
      releaseSpellId: z.string().optional(),
      releaseConditionId: z.string().optional(),
      releaseDamageDice: z.string().optional(),
      releaseDamageType: DnD35DamageTypeSchema.optional(),
      releaseDurationRounds: z.number().int().positive().optional(),
      healDice: z.string().optional(),
      cureConditionIds: z.array(z.string()).optional(),
      exclusiveGroup: z.string().optional()
    })
    .optional()
});
export type DnD35EffectLifecycleDescriptor = z.infer<typeof DnD35EffectLifecycleDescriptorSchema>;

/** Declarative planar transit, dreamscape, silver cord & demiplane gestation descriptor (`Gap 26`). */
export const DnD35PlanarTransitDescriptorSchema = z.object({
  transitKind: z.enum([
    'short_range_teleport',
    'long_range_teleport',
    'swap_positions',
    'ethereal_jaunt',
    'blink',
    'astral_projection',
    'dream',
    'demiplane',
    'astral_seed',
    'plane_shift'
  ]),
  maxRangeFt: z.number().int().nonnegative().optional(),
  endsCasterTurnAfterTransit: z.boolean().default(false),
  durationRoundsBase: z.number().int().nonnegative().optional(),
  durationRoundsPerMl: z.number().int().nonnegative().optional(),
  durationHours: z.number().positive().optional(),
  createSilverCord: z.boolean().default(false),
  gestationDays: z.number().int().nonnegative().default(0),
  linkedWillingMaxTargets: z.number().int().nonnegative().default(0),
  requireWillingAlly: z.boolean().optional(),
  provokesAoO: z.boolean().optional()
});
export type DnD35PlanarTransitDescriptor = z.infer<typeof DnD35PlanarTransitDescriptorSchema>;

/** Single authored option inside a Wish/Miracle/Bend Reality/Reality Revision descriptor (`Gap 27`). */
export const DnD35WishOptionSchema = z.object({
  optionId: z.string(),
  kind: z.enum([
    'duplicate_spell',
    'duplicate_power',
    'inherent_ability_bonus',
    'resurrection',
    'planar_transit',
    'heal_and_cure',
    'grant_stat_bundle',
    'restore_spent_xp'
  ]),
  xpCost: z.number().int().nonnegative().default(0),
  maxSpellOrPowerLevel: z.number().int().min(0).max(9).optional(),
  allowOutOfListMaxLevel: z.number().int().min(0).max(9).optional(),
  inherentCapTotal: z.number().int().min(1).max(5).default(5),
  flatHeal: z.number().int().nonnegative().optional(),
  cureConditionIds: z.array(z.string()).default([]),
  grantedModifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  durationRounds: z.number().int().nonnegative().optional(),
  planarTransit: DnD35PlanarTransitDescriptorSchema.optional()
});
export type DnD35WishOption = z.infer<typeof DnD35WishOptionSchema>;

/** Shared declarative Wish-like / Reality Revision descriptor for spells, powers & items (`Gap 27`). */
export const DnD35WishLikeDescriptorSchema = z.object({
  defaultOptionId: z.string().optional(),
  baseXpCost: z.number().int().nonnegative().default(0),
  maxDuplicatedLevel: z.number().int().min(0).max(9).default(8),
  maxNonListLevel: z.number().int().min(0).max(9).default(6),
  forbidDuplicateWishLike: z.boolean().default(true),
  partialSuccessPolicy: z.enum(['best_effort_partial', 'abort_atomic']).default('best_effort_partial'),
  isFreeXpSource: z.boolean().default(false),
  options: z.array(DnD35WishOptionSchema).default([])
});
export type DnD35WishLikeDescriptor = z.infer<typeof DnD35WishLikeDescriptorSchema>;

/** Declarative directional Antimagic Cone profile (e.g. Beholder central eye). */
export const DnD35AntimagicConeProfileSchema = z.object({
  coneId: z.string(),
  name: z.string(),
  rangeFt: z.number().int().positive().default(150),
  halfAngleDeg: z.number().positive().max(90).default(45),
  category: z.enum(['su', 'sp']).default('su'),
  blocksSelfMagicInCone: z.boolean().default(true)
});
export type DnD35AntimagicConeProfile = z.infer<typeof DnD35AntimagicConeProfileSchema>;

/** Declarative D&D 3.5e Regeneration profile (lethal-to-nonlethal conversion + per-round nonlethal healing). */
export const DnD35RegenerationProfileSchema = z.object({
  ratePerRound: z.number().int().positive(),
  lethalBypassDamageTagsAny: z.array(z.string()).min(1),
  requireAllBypassTags: z.boolean().default(false),
  category: z.enum(['ex', 'su']).default('ex')
});
export type DnD35RegenerationProfile = z.infer<typeof DnD35RegenerationProfileSchema>;

/** Declarative multi-hit Rend profile evaluated at the end of a full-attack routine (e.g. Troll, Girallon Arms, Girallon Windmill Flesh Rip). */
export const DnD35RendProfileSchema = z.object({
  requiredNaturalWeaponId: z.string().optional(),
  minHitsInRoutine: z.number().int().positive().default(2),
  damageDice: z.string(),
  extraDicePerAdditionalHit: z.string().optional(),
  maxExtraHits: z.number().int().nonnegative().optional(),
  strMultiplier: z.number().nonnegative().default(1.5),
  damageType: DnD35DamageTypeSchema.default('slashing'),
  label: z.string().optional()
});
export type DnD35RendProfile = z.infer<typeof DnD35RendProfileSchema>;

/** Declarative reactive combat triggers reusable across Feats, Class Features, Spells, Psionics, Stances, Boosts, and Strikes. */
export const DnD35ReactiveCombatTriggerSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('on_crit_stacking_bonus'),
    statusId: z.string(),
    displayName: z.string(),
    attackBonusPerStack: z.number().int().default(1),
    damageBonusPerStack: z.number().int().default(1),
    maxStacks: z.number().int().positive().default(20),
    durationRounds: z.number().int().positive().default(10)
  }),
  z.object({
    kind: z.literal('on_miss_vs_self_stacking_ac'),
    statusId: z.string(),
    displayName: z.string(),
    acBonusPerStack: z.number().int().positive().default(2),
    maxStacks: z.number().int().positive().default(20)
  }),
  z.object({
    kind: z.literal('on_miss_vs_self_free_step'),
    stepFt: z.number().int().positive().default(5),
    provokesAoO: z.boolean().default(false),
    consumeAooBudget: z.boolean().default(false)
  }),
  z.object({
    kind: z.literal('on_miss_chance_redirect'),
    rangeFt: z.number().int().positive().default(5)
  }),
  z.object({
    kind: z.literal('on_stationary_full_attack_aoe'),
    radiusFt: z.number().int().positive().default(5),
    damageDice: z.string().default('3d6'),
    damageType: DnD35DamageTypeSchema.default('fire')
  }),
  z.object({
    kind: z.literal('on_drop_foe_free_aoo'),
    maxPerRound: z.number().int().positive().default(1),
    triggerRadiusFt: z.number().int().positive().optional(),
    triggerOnAnyAttackerDrop: z.boolean().default(false)
  }),
  z.object({
    kind: z.literal('on_melee_hit_free_step'),
    stepFt: z.number().int().positive().default(5),
    provokesAoO: z.boolean().default(false)
  }),
  z.object({
    kind: z.literal('on_drop_foe_effect'),
    label: z.string().optional(),
    classification: z.enum(['ex', 'su']).default('ex'),
    aoeRadiusFt: z.number().int().nonnegative().default(30),
    targetScope: z.enum(['self', 'allies', 'enemies']).default('enemies'),
    saveType: DnD35SaveTypeSchema.optional(),
    saveEffect: z.enum(['negates', 'half', 'partial', 'none']).default('negates'),
    saveDcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha', 'highest_str_dex']).optional(),
    statusId: z.string().optional(),
    conditionId: DnD35ConditionIdSchema.optional(),
    durationRounds: z.number().int().positive().default(1),
    damageDice: z.string().optional(),
    damageType: DnD35DamageTypeSchema.optional(),
    modifiers: z.array(DnD35DeclarativeModifierSchema).default([])
  }),
  z.object({
    kind: z.literal('on_hit_allies_free_attack'),
    maxAllies: z.number().int().positive().default(6),
    requireFlanking: z.boolean().default(false),
    attackBonus: z.number().int().default(0)
  }),
  z.object({
    kind: z.literal('on_hit_allies_free_step'),
    rangeFt: z.number().int().nonnegative().default(30),
    stepFt: z.number().int().positive().default(5)
  }),
  z.object({
    kind: z.literal('on_first_melee_hit_free_attack_other_target'),
    maxPerInitiation: z.number().int().positive().default(1)
  })
]);
export type DnD35ReactiveCombatTrigger = z.infer<typeof DnD35ReactiveCombatTriggerSchema>;

/**
 * Generic declarative proximity aura emitter supporting continuous (`while_in_aura`),
 * lingering (`linger_after_exit`), and detached timed/permanent (`detached_duration`) payloads,
 * with optional saving throw gate and gaze attack defense integration.
 */
export const DnD35ProximityAuraDescriptorSchema = z.object({
  auraId: z.string(),
  name: z.string(),
  radiusFt: z.number().int().positive(),
  category: z.enum(['ex', 'su', 'sp']).default('su'),
  recipientScope: z.enum(['allies', 'enemies', 'all']).default('enemies'),
  includeSelf: z.boolean().default(false),
  requiresLineOfSight: z.boolean().default(false),
  requireAnchorConscious: z.boolean().default(true),
  isGazeAttack: z.boolean().default(false),
  requiredTargetTagsAny: z.array(z.string()).default([]),
  excludedTargetTagsAny: z.array(z.string()).default([]),
  blockedByTargetTagsAny: z.array(z.string()).default([]),
  maxTargetHdBelowSource: z.boolean().default(false),
  saveGate: z
    .object({
      saveType: DnD35SaveTypeSchema,
      dcBase: z.number().int().default(10),
      dcScaling: z.enum(['half_hd', 'full_hd', 'none']).default('half_hd'),
      dcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
      dcBonus: z.number().int().default(0),
      effectTags: z.array(z.string()).default([]),
      immunityCheckKeys: z.array(z.string()).default([]),
      immunityOnSaveHours: z.number().int().nonnegative().default(24)
    })
    .optional(),
  persistence: z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('while_in_aura') }),
    z.object({ mode: z.literal('linger_after_exit'), lingerRounds: z.number().int().positive() }),
    z.object({
      mode: z.literal('detached_duration'),
      durationRounds: z.number().int().positive().optional(),
      durationDice: z.string().optional(),
      durationHours: z.number().int().positive().optional(),
      isPermanent: z.boolean().default(false)
    })
  ]),
  payload: z.object({
    statusEffectId: z.string().optional(),
    conditionId: z.string().optional(),
    lowHdConditionId: z.string().optional(),
    lowHdMaxThreshold: z.number().int().positive().optional(),
    modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
    grantedTags: z.array(z.string()).default([]),
    afflictionId: z.string().optional(),
    polarity: z.enum(['buff', 'debuff', 'neutral']).default('debuff'),
    breakOnHitSource: z.boolean().default(false)
  })
});
export type DnD35ProximityAuraDescriptor = z.infer<typeof DnD35ProximityAuraDescriptorSchema>;

/** Declarative incoming-damage vulnerability or bleed rider evaluated when net HP damage > 0. */
export const DnD35IncomingDamageRiderSchema = z.object({
  riderId: z.string(),
  requiredDamageTypes: z.array(DnD35DamageTypeSchema).default([]),
  requirePhysical: z.boolean().default(false),
  abilityDamage: z
    .object({
      ability: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']),
      dice: z.string().default('1'),
      harmKind: z.enum(['damage', 'drain']).default('damage')
    })
    .optional(),
  bonusDamageDice: z.string().optional(),
  bonusDamageType: DnD35DamageTypeSchema.default('untyped'),
  condition: DnD35ModifierTagConditionSchema.optional()
});
export type DnD35IncomingDamageRider = z.infer<typeof DnD35IncomingDamageRiderSchema>;

/** Canonical interaction channels that a declarative ward can gate. */
export const DnD35InteractionWardActionSchema = z.enum(['melee_contact', 'attack', 'targeted_spell', 'approach']);
export type DnD35InteractionWardAction = z.infer<typeof DnD35InteractionWardActionSchema>;

/** Declarative 4-trait interaction/approach ward schema unifying alignment hedges, Sanctuary, Shield, and shell barriers. */
export const DnD35InteractionWardSchema = z.object({
  id: z.string().min(1),
  gatedActions: z.array(DnD35InteractionWardActionSchema).min(1),
  condition: DnD35ModifierTagConditionSchema.optional(),
  bypassGate: z.enum(['none', 'save', 'sr']).default('none'),
  saveType: DnD35SaveTypeSchema.optional(),
  breaksOnWardedAttack: z.boolean().default(false),
  breakScope: z.enum(['entire_effect', 'ward_only']).default('entire_effect')
});
export type DnD35InteractionWard = z.infer<typeof DnD35InteractionWardSchema>;

/** Declarative per-step movement hazard damage attached to an effect bundle (e.g. *Bloodbriars*). */
export const DnD35MovementStepDamageSchema = z.object({
  dice: z.string().min(1),
  damageType: DnD35DamageTypeSchema.default('slashing'),
  saveType: DnD35SaveTypeSchema.optional(),
  saveEffect: z.enum(['half', 'negates']).optional()
});
export type DnD35MovementStepDamage = z.infer<typeof DnD35MovementStepDamageSchema>;

/** Declarative illusion/divination countermeasure profile (e.g. *False Vision*, *Magic Aura*, *Screen*). */
export const DnD35IllusionMaskProfileSchema = z.object({
  maskKind: z.enum(['false_scrying', 'aura_mask', 'sensory_screen', 'figment_field']),
  maskedAuraSchool: z.string().optional(),
  falseSceneSummary: z.string().optional()
});
export type DnD35IllusionMaskProfile = z.infer<typeof DnD35IllusionMaskProfileSchema>;

/** Declarative finite ability-damage absorption pool (e.g. *Body Ward*: 5 pts of Str/Dex/Con damage). */
export const DnD35AbilityDamageAbsorptionSchema = z.object({
  amount: z.number().int().positive(),
  abilities: z.array(z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha'])).optional()
});
export type DnD35AbilityDamageAbsorption = z.infer<typeof DnD35AbilityDamageAbsorptionSchema>;

export const DnD35RollKindSchema = z.enum([
  'save',
  'attack',
  'skill',
  'ability_check',
  'damage',
  'power_damage',
  'manifester_level_check',
  'caster_level_check',
  'initiative',
  'healing'
]);

/**
 * Declarative d20 roll-substitution provider (`rollSubstitutions` on `DnD35EffectBundle`).
 * Generalizes fixed-die substitutions across stances, items, feats, class features, domains,
 * templates, and statuses (e.g., Take-11 once/round, Take-15 on Reflex 1/day, Take-5 on Fort,
 * or Take-10 if rolled lower).
 */
export const DnD35RollSubstitutionSpecSchema = z.object({
  id: z.string(),
  label: z.string().optional(),
  substituteValue: z.number().int().min(1).max(20).optional(),
  /** Optional skill ID whose live `1d20 + skillMod` roll replaces the entire target roll total. */
  substituteSkillId: z.string().min(1).optional(),
  eligibleRollKinds: z.array(DnD35RollKindSchema).min(1),
  saveTypes: z.array(DnD35SaveTypeSchema).optional(),
  skillIds: z.array(z.string()).optional(),
  effectTagsAny: z.array(z.string()).optional(),
  requiredSelfTagsAll: z.array(z.string()).optional(),
  timing: z.enum(['before_roll', 'after_roll_if_lower']).default('before_roll'),
  cadence: z.enum(['per_round', 'resource_pool', 'unlimited']).default('per_round'),
  usesPerRound: z.number().int().positive().default(1),
  poolId: z.string().optional(),
  costPerUse: z.number().int().positive().default(1),
  suppressCriticalThreat: z.boolean().default(true)
});
export type DnD35RollSubstitutionSpec = z.infer<typeof DnD35RollSubstitutionSpecSchema>;

export const DnD35EffectBundleSchema = z.object({
  bundleId: z.string(),
  name: z.string().default(''),
  category: z
    .enum(['ex', 'su', 'sp', 'trait', 'domain_power', 'feat', 'class_feature', 'acf', 'proficiency', 'item'])
    .default('trait'),
  usageMode: z.enum(['passive', 'activated', 'toggle', 'variable_dial', 'spell_like', 'triggered']).default('passive'),
  description: z.string().optional(),
  activationCondition: z
    .object({
      selfTagsAll: z.array(z.string()).optional(),
      selfTagsAny: z.array(z.string()).optional(),
      selfTagsNone: z.array(z.string()).optional()
    })
    .optional(),
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  mountModifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  ruleOverrides: z.array(DnD35RuleOverrideEntrySchema).default([]),
  grantedTags: z.array(z.string()).default([]),
  grantedTagsByAlignment: z.record(z.string(), z.array(z.string())).optional(),
  grantedLanguages: z.array(z.string()).default([]),
  grantedFeats: z.array(z.string()).default([]),
  virtualFeatGrants: z.array(DnD35FeatGrantDescriptorSchema).default([]),
  bonusFeatPool: z.array(z.string()).optional(),
  classSkillsAdded: z.array(z.string()).default([]),
  grantedSenses: DnD35SensoryProfileSchema.optional(),
  immunities: z.array(z.string()).default([]),
  vulnerabilities: z.array(z.string()).default([]),
  energyResistances: z.record(z.string(), z.number().int().nonnegative()).default({}),
  energyAbsorption: z.record(z.string(), z.number().int().nonnegative()).default({}),
  damageReduction: DnD35DamageReductionSchema.optional(),
  damageReductionCondition: DnD35ModifierTagConditionSchema.optional(),
  abilityDamageAbsorption: DnD35AbilityDamageAbsorptionSchema.optional(),
  interactionWards: z.array(DnD35InteractionWardSchema).default([]),
  spellResistance: z.number().int().nonnegative().optional(),
  activatedAbilities: z.array(DnD35ActivatedAbilityDescriptorSchema).default([]),
  specialAttacks: z.array(DnD35SpecialAttackUnitSchema).default([]),
  weaponStrikeRiders: z.array(DnD35WeaponStrikeRiderSchema).default([]),
  chargeProfile: DnD35ChargeProfileSchema.optional(),
  cohortGrantProfile: DnD35CohortGrantProfileSchema.optional(),
  companionAcquisition: DnD35CompanionAcquisitionDescriptorSchema.optional(),
  summonEffectUnit: DnD35SummonLadderDescriptorSchema.optional(),
  handleAnimalTargetOverride: DnD35HandleAnimalTargetOverrideSchema.optional(),
  teamworkBenefit: DnD35TeamworkBenefitDescriptorSchema.optional(),
  smiteProfile: DnD35SmiteProfileSchema.optional(),
  resourcePool: DnD35ResourcePoolDescriptorSchema.optional(),
  poolActionCostOverrides: z.array(DnD35PoolActionCostOverrideSchema).default([]),
  performanceEligibilityOverrides: z.array(DnD35PerformanceEligibilityOverrideSchema).default([]),
  performanceDurationModifiers: z.array(DnD35PerformanceDurationModifierSchema).default([]),
  grantedSocialActions: z.array(SocialActionDefinitionSchema).default([]),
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
  passiveAura: DnD35PassiveAuraSchema.optional(),
  proximityAuras: z.array(DnD35ProximityAuraDescriptorSchema).default([]),
  regeneration: DnD35RegenerationProfileSchema.optional(),
  rendProfile: DnD35RendProfileSchema.optional(),
  antimagicCone: DnD35AntimagicConeProfileSchema.optional(),
  skillSubstitutions: z.array(DnD35SkillSubstitutionSchema).default([]),
  classLevelStackingOverrides: z.array(DnD35ClassLevelStackingOverrideSchema).default([]),
  incomingDamageRiders: z.array(DnD35IncomingDamageRiderSchema).default([]),
  incomingDamageMultipliers: z.array(DnD35IncomingDamageMultiplierSchema).default([]),
  breaksOnHostileAction: z.boolean().optional(),
  onMovementStepDamage: DnD35MovementStepDamageSchema.optional(),
  illusionMaskProfile: DnD35IllusionMaskProfileSchema.optional(),
  reactiveTriggers: z.array(DnD35ReactiveCombatTriggerSchema).default([]),
  rollSubstitutions: z.array(DnD35RollSubstitutionSpecSchema).default([]),
  plaGrants: z.array(DnD35PlaGrantDescriptorSchema).default([]),
  additionalManifestedWeaponForms: z.array(DnD35AdditionalManifestedWeaponFormSchema).default([])
});
export type DnD35EffectBundle = z.infer<typeof DnD35EffectBundleSchema>;

/** Zod schema for cross-class scaling pool contributions (e.g. Uncanny Dodge, Turn Undead, Familiar master level). */
export const DnD35ScalingPoolContributionSchema = z.object({
  poolId: z.string(),
  multiplier: z.number().default(1),
  offset: z.number().default(0),
  minClassLevel: z.number().int().positive().default(1),
  capByCharacterLevel: z.boolean().optional()
});
export type DnD35ScalingPoolContribution = z.infer<typeof DnD35ScalingPoolContributionSchema>;

/** Zod schema for a structured class feature definition. */
export const DnD35ClassFeatureDetailSchema = z.object({
  id: z.string(),
  name: z.string(),
  category: z.enum(['ex', 'su', 'sp', 'bonus_feat', 'proficiency', 'caster_advancement']).default('ex'),
  usageMode: z.enum(['passive', 'activated', 'toggle', 'variable_dial', 'spell_like', 'triggered']).default('passive'),
  description: z.string().optional(),
  activationCondition: z
    .object({
      selfTagsAll: z.array(z.string()).optional(),
      selfTagsAny: z.array(z.string()).optional(),
      selfTagsNone: z.array(z.string()).optional()
    })
    .optional(),
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  ruleOverrides: z.array(DnD35RuleOverrideEntrySchema).default([]),
  classLevelStackingOverrides: z.array(DnD35ClassLevelStackingOverrideSchema).default([]),
  grantedTags: z.array(z.string()).default([]),
  grantedTagsByAlignment: z.record(z.string(), z.array(z.string())).optional(),
  grantedLanguages: z.array(z.string()).default([]),
  ageCategoryProjection: z
    .object({
      formula: z.enum(['half_class_level', 'class_level']).default('half_class_level'),
      bonusTierOffset: z.number().int().default(0),
      rankToAgeCategoryId: z.record(z.string(), z.string())
    })
    .optional(),
  grantedFeats: z.array(z.string()).default([]),
  virtualFeatGrants: z.array(DnD35FeatGrantDescriptorSchema).default([]),
  activatedAbilities: z.array(DnD35ActivatedAbilityDescriptorSchema).default([]),
  upgradeOnDuplicateFeatureId: z.string().optional(),
  scalingPoolContribution: DnD35ScalingPoolContributionSchema.optional(),
  resourcePool: DnD35ResourcePoolDescriptorSchema.optional(),
  poolActionCostOverrides: z.array(DnD35PoolActionCostOverrideSchema).default([]),
  bonusFeatPool: z.array(z.string()).optional(),
  bonusFeatPoolIgnorePrerequisites: z.boolean().optional(),
  bonusFeatAllowedCategories: z.array(z.string().min(1)).optional(),
  bonusFeatAllowedTags: z.array(z.string().min(1)).optional(),
  bonusFeatSlotCategory: z.enum(['fighter_bonus', 'wizard_bonus', 'general']).optional(),
  effectiveClassLevelContribution: z
    .object({
      targetClassId: z.string().min(1),
      offset: z.number().int().default(0),
      minClassLevel: z.number().int().min(1).default(1),
      stackGroupId: z.string().min(1).optional()
    })
    .optional(),
  grantsChoiceKind: z.enum(['domains', 'favored_enemy', 'combat_style', 'special_ability']).optional(),
  grantsBonusDomain: z
    .object({
      preferredDomainId: z.string().optional(),
      fallbackToDeityDomain: z.boolean().default(false),
      upgradePoolOnDuplicate: z
        .object({
          poolId: z.string(),
          deltaMax: z.number().int().positive()
        })
        .optional()
    })
    .optional(),
  domainPowerTradeOption: z
    .object({
      maxTrades: z.number().int().positive(),
      excludedDomainIds: z.array(z.string()).default([]),
      grantedFeatSlotCategory: z.enum(['fighter_bonus', 'general']).default('fighter_bonus')
    })
    .optional(),
  combatStyleFeatByChoice: z.record(z.string(), z.string()).optional(),
  spontaneousConversionMode: z.enum(['cure_or_inflict', 'domain', 'summon_nature_ally']).optional(),
  spontaneousConversionFixedDomainId: z.string().optional(),
  smiteProfile: DnD35SmiteProfileSchema.optional(),
  channelSpellProfile: DnD35ChannelSpellProfileSchema.optional(),
  passiveAura: DnD35PassiveAuraSchema.optional(),
  sneakAttackRiders: z.array(DnD35SneakAttackRiderSchema).default([]),
  delayedDamageCapacityByLevel: z.record(z.string(), z.number().int().nonnegative()).optional(),
  companionGrant: z
    .object({
      id: z.string(),
      raceId: z.string(),
      name: z.string().optional(),
      tags: z.array(z.string()),
      templateIds: z.array(z.string()).default([]),
      inheritMasterBaseSaves: z.boolean().default(false),
      effectiveHdMode: z.enum(['own', 'master_total_hd']).default('own'),
      hpFormula: z.enum(['own', 'half_master_max_hp', 'equal_master_max_hp']).default('own'),
      respawnPolicy: z.enum(['none', 'next_dawn', '1d6_rounds']).default('none'),
      grantedTags: z.array(z.string()).default([])
    })
    .optional(),
  companionUpgradeTags: z.array(z.string()).default([]),
  invariantProfile: z
    .object({
      trackId: z.string(),
      watchedRules: z.array(DnD35InvariantConditionRuleSchema),
      atoneable: z.boolean().default(true),
      requiresAtonement: z.boolean().optional(),
      gearViolationCooldownHours: z.number().nonnegative().optional(),
      allowedAlignments: z.array(z.string()).optional(),
      requiredSubordinateAlignments: z.array(z.string()).optional(),
      subordinateRoles: z.array(z.string()).optional(),
      subordinateTags: z.array(z.string()).optional(),
      blocksClassProgressionId: z.string().optional(),
      forfeitCompanionTags: z.array(z.string()).optional(),
      temporaryScopeRules: z.array(DnD35InvariantConditionRuleSchema).optional(),
      fullScopeRules: z.array(DnD35InvariantConditionRuleSchema).optional(),
      forbiddenDeedTags: z.array(z.string()).optional(),
      forbiddenEffectTags: z.array(z.string()).optional(),
      suppressCastingClassId: z.string().optional(),
      suppressFeatureClassId: z.string().optional(),
      suppressFeatureCategories: z.array(z.enum(['ex', 'su', 'sp'])).optional(),
      fullScopeSuppressFeatureCategories: z.array(z.enum(['ex', 'su', 'sp'])).optional(),
      suppressDomains: z.boolean().optional(),
      onBreakApplyStatusId: z.string().optional(),
      breakDurationTurns: z.number().int().positive().optional()
    })
    .optional(),
  companionHandleAnimalBonus: z.number().int().optional(),
  bonusTrickPool: z.array(z.string()).optional(),
  bonusTrickCount: z.number().int().nonnegative().optional(),
  cohortGrantProfile: DnD35CohortGrantProfileSchema.optional(),
  damageReduction: DnD35DamageReductionSchema.optional(),
  creatureTypeOverride: z.string().optional(),
  grantedSubtypes: z.array(z.string()).optional(),
  milestoneOfFeatureId: z.string().optional(),
  nextRoundSaveRetry: DnD35NextRoundSaveRetrySchema.optional(),
  effectBundle: DnD35EffectBundleSchema.optional(),
  parameterizedChoice: z
    .object({
      kind: z.enum(['martial_discipline', 'explicit_list']),
      replaceToken: z.string().min(1).default('{choice}'),
      options: z.array(z.string().min(1)).optional(),
      excludePriorChoicesFromFeatureIds: z.array(z.string().min(1)).default([]),
      label: z.string().optional()
    })
    .optional(),
  specialAttacks: z.array(DnD35SpecialAttackUnitSchema).default([]),
  weaponStrikeRiders: z.array(DnD35WeaponStrikeRiderSchema).default([])
});
export type DnD35ClassFeatureDetail = z.infer<typeof DnD35ClassFeatureDetailSchema>;

/** Declarative invariant oath / alignment / gear monitor descriptor usable by feats, templates, and class features. */
export const DnD35InvariantProfileSchema = DnD35ClassFeatureDetailSchema.shape.invariantProfile.unwrap();
export type DnD35InvariantProfile = z.infer<typeof DnD35InvariantProfileSchema>;

/** Declarative HD-tiered scaling block (used by feats such as Vow of Poverty). */
export const DnD35HdTieredFeatEffectSchema = z.object({
  minHd: z.number().int().positive(),
  maxHd: z.number().int().positive().optional(),
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  grantedTags: z.array(z.string()).default([]),
  damageReduction: z
    .object({
      amount: z.number().int().nonnegative(),
      bypassTags: z.array(z.string())
    })
    .optional(),
  energyResistances: z.record(z.string(), z.number().int().nonnegative()).default({}),
  abilityEnhancementBonuses: z.array(z.number().int().positive()).default([])
});
export type DnD35HdTieredFeatEffect = z.infer<typeof DnD35HdTieredFeatEffectSchema>;
export type DnD35SpontaneousConversionMode = 'cure_or_inflict' | 'domain' | 'summon_nature_ally';

/** Zod schema for an Alternate Class Feature (ACF) swap stage on multi-level ACFs. */
export const DnD35AcfStagedSwapSchema = z.object({
  level: z.number().int().positive(),
  replacesFeature: z.string().optional(),
  alsoReplacesFeatures: z.array(z.string()).default([]),
  grantedFeature: z.string()
});

/** Zod schema for an Alternate Class Feature (ACF) swap. */
export const DnD35AcfSwapSchema = z.object({
  acfId: z.string(),
  name: z.string(),
  replacesFeature: z.string(),
  alsoReplacesFeatures: z.array(z.string()).default([]),
  grantedFeature: z.string(),
  level: z.number().int().positive(),
  stagedSwaps: z.array(DnD35AcfStagedSwapSchema).optional(),
  description: z.string().optional(),
  requiredArcaneSchool: DnD35SpellSchoolSchema.optional(),
  prerequisites: PrerequisiteNodeSchema.optional(),
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  effectBundle: DnD35EffectBundleSchema.optional()
});
export type DnD35AcfSwap = z.infer<typeof DnD35AcfSwapSchema>;

/** Zod schema for a Cleric Domain definition (`domains.json` & `domains/<id>.json`). */
export const DnD35DomainDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceOrigin: ContentSourceOriginSchema.default('srd'),
  grantedPowerDescription: z.string(),
  allowedAlignments: z.array(DnD35AlignmentSchema).optional(),
  grantsDeityFavoredWeaponProficiencyAndFocus: z.boolean().optional(),
  grantedPowerBundle: DnD35EffectBundleSchema.optional(),
  classSkillsAdded: z.array(z.string()).default([]),
  featGrants: z.array(z.string()).default([]),
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  resourcePool: DnD35ResourcePoolDescriptorSchema.optional(),
  domainSpells: z.record(z.string(), z.string()).default({})
});
export type DnD35DomainDefinition = z.infer<typeof DnD35DomainDefinitionSchema>;

/** Zod schema for a D&D 3.5e Deity definition extending Tier 1 `DeityDefinitionSchema` (`deities/<id>.json`, `M209`). */
export const DnD35DeityDefinitionSchema = DeityDefinitionSchema.extend({
  sourceOrigin: ContentSourceOriginSchema.default('srd'),
  deityAlignment: DnD35AlignmentSchema,
  oneStepAlignmentRule: z.boolean().default(true),
  domains: z.array(z.string()).default([]),
  favoredWeaponId: z.string(),
  homePlane: z.string().optional()
});
export type DnD35DeityDefinition = z.infer<typeof DnD35DeityDefinitionSchema>;

/** Zod schema for a racial conditional modifier (e.g. +4 dodge vs giants). */
export const DnD35RacialConditionalModifierSchema = z.object({
  id: z.string(),
  target: z.string(),
  value: z.number(),
  type: DnD35BonusTypeSchema,
  condition: DnD35ModifierTagConditionSchema
});
export type DnD35RacialConditionalModifier = z.infer<typeof DnD35RacialConditionalModifierSchema>;
