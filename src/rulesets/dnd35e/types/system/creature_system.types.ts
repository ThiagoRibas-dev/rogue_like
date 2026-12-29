import { z } from 'zod';
import {
  BabCurveIdSchema,
  ContentSourceOriginSchema,
  DnD35AdvancementHdEntrySchema,
  DnD35AlignmentSchema,
  DnD35DamageReductionSchema,
  DnD35DamageTypeSchema,
  DnD35FootprintDimensionsSchema,
  DnD35FootprintsBySizeSchema,
  DnD35MagicImmunityExceptionSchema,
  DnD35MovementModesSchema,
  DnD35ProgressionTrackSchema,
  DnD35SensoryProfileSchema,
  NaturalWeaponDescriptorSchema,
  RawAbilityScoresSchema,
  SaveCurveIdSchema,
  DnD35SaveTypeSchema,
  SizeCategorySchema
} from './base_system.types.ts';
import { HusbandryProfileSchema } from '../../../../types/campaign/settlement.ts';
import {
  DnD35DeclarativeModifierSchema,
  DnD35EffectBundleSchema,
  DnD35EssentiaReceptacleDescriptorSchema,
  DnD35IncomingDamageMultiplierSchema,
  DnD35InvariantProfileSchema,
  DnD35RacialConditionalModifierSchema,
  DnD35RuleOverrideEntrySchema,
  DnD35SpecialAttackUnitSchema,
  PrerequisiteNodeSchema
} from './effect_system.types.ts';
import { DnD35PlaUnlockEntrySchema } from './psionics_system.types.ts';

/** Zod schema for an actor's default equipped or inventory armament entry. */
export const DnD35DefaultEquipmentEntrySchema = z.object({
  itemId: z.string(),
  equipSlot: z.string().optional()
});
export type DnD35DefaultEquipmentEntry = z.infer<typeof DnD35DefaultEquipmentEntrySchema>;

/** Zod schema for an NPC weighted spell candidate entry (`spellId` + positive selection weight). */
export const DnD35WeightedSpellEntrySchema = z.object({
  spellId: z.string().min(1),
  weight: z.number().positive().default(1)
});
export type DnD35WeightedSpellEntry = z.infer<typeof DnD35WeightedSpellEntrySchema>;

/** Zod schema for deterministic NPC spell selection (`guaranteedSpells` + `weightedPool` capped by `spellsKnown`). */
export const DnD35SpellLoadoutSchema = z.object({
  guaranteedSpells: z.array(z.string().min(1)).default([]),
  weightedPool: z.array(DnD35WeightedSpellEntrySchema).default([]),
  schoolWeights: z.record(z.string(), z.number().positive()).optional(),
  fallbackToClassList: z.boolean().default(true)
});
export type DnD35SpellLoadoutSpec = z.infer<typeof DnD35SpellLoadoutSchema>;

/** Zod schema for a declarative System Content creature/character archetype (`archetypes.json` or hydrated from `races/<id>.json`). */
export const DnD35ArchetypeSchema = z.object({
  archetypeId: z.string(),
  raceId: z.string().optional(),
  ageCategoryId: z.string().optional(),
  spellLoadout: DnD35SpellLoadoutSchema.optional(),
  sizeCategory: SizeCategorySchema,
  abilityScores: RawAbilityScoresSchema,
  tracks: z.array(DnD35ProgressionTrackSchema).min(1),
  weaponDice: z.string(),
  weaponDamageType: DnD35DamageTypeSchema,
  weaponCritThreatMin: z.number().int().min(1).max(20),
  weaponCritMultiplier: z.number().int().min(2).max(4),
  weaponBypassTags: z.array(z.string()),
  armorBonus: z.number().int().nonnegative(),
  shieldBonus: z.number().int().nonnegative(),
  naturalArmorBonus: z.number().int().nonnegative(),
  damageReduction: DnD35DamageReductionSchema.optional(),
  energyResistance: z.record(z.string(), z.number().int().nonnegative()).default({}),
  immunities: z.array(z.string()).default([]),
  vulnerabilities: z.array(z.string()).default([]),
  spellResistance: z.number().int().nonnegative().optional(),
  feats: z.array(z.string()).default([]),
  skillRanks: z.record(z.string(), z.number().nonnegative()).default({}),
  creatureType: z.string().optional(),
  subtypes: z.array(z.string()).default([]),
  levelAdjustment: z.number().int().nonnegative().default(0),
  senses: DnD35SensoryProfileSchema.optional(),
  movementModes: DnD35MovementModesSchema.optional(),
  anatomyBodyPlan: z.enum(['humanoid_biped', 'quadruped', 'marilith_6arm', 'avian', 'serpentine']).optional(),
  naturalWeapons: z.array(NaturalWeaponDescriptorSchema).default([]),
  defaultEquipment: z.array(DnD35DefaultEquipmentEntrySchema).default([]),
  hasPounce: z.boolean().default(false),
  singleActionsOnly: z.boolean().default(false),
  isCompletelyFillingSpace: z.boolean().optional(),
  footprint: DnD35FootprintDimensionsSchema.optional(),
  footprintsBySize: DnD35FootprintsBySizeSchema.optional(),
  advancementByHd: z.record(z.string(), DnD35AdvancementHdEntrySchema).default({}),
  magicImmunityExceptions: z.array(DnD35MagicImmunityExceptionSchema).optional(),
  cr: z.number().optional()
});
/** Inferred type for a declarative System Content archetype. */
export type DnD35Archetype = z.infer<typeof DnD35ArchetypeSchema>;

/** Zod schema for explicit HD-scaled parameters on templates (e.g., Celestial/Fiendish DR & energy resistance). */
export const DnD35TemplateHdMatrixEntrySchema = z.object({
  damageReduction: DnD35DamageReductionSchema.optional(),
  energyResistances: z.record(z.string(), z.number().int().nonnegative()).optional(),
  crAdjustment: z.number().int().nonnegative().optional()
});
export type DnD35TemplateHdMatrixEntry = z.infer<typeof DnD35TemplateHdMatrixEntrySchema>;

/** Zod schema for a Spell-Like Ability (SLA) unlock entry on a race, RHD tier, or template. */
export const DnD35SlaUnlockEntrySchema = z.object({
  spellId: z.string(),
  /** Number of uses per day; `0` denotes At-Will (unlimited daily uses). */
  usesPerDay: z.number().int().nonnegative(),
  /** Optional shared daily resource pool ID when multiple SLA options draw from one daily budget (e.g. Genie Change Size). */
  sharedPoolId: z.string().min(1).optional(),
  casterLevel: z.number().int().positive().optional(),
  casterLevelFormula: z.enum(['fixed', 'total_hd', 'class_level', 'racial_hd', 'tier_or_caster_level']).optional(),
  scalingAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('cha')
});
export type DnD35SlaUnlockEntry = z.infer<typeof DnD35SlaUnlockEntrySchema>;

/** Zod schema for an inherited or acquired template definition (`templates.json`). */
export const DnD35TemplateSchema = z.object({
  templateId: z.string(),
  name: z.string(),
  sourceOrigin: ContentSourceOriginSchema.default('srd'),
  kind: z.enum(['inherited', 'acquired']),
  targetCreatureTypes: z.array(z.string()).optional(),
  excludedCreatureTypes: z.array(z.string()).optional(),
  requiredSubtypes: z.array(z.string()).optional(),
  excludedSubtypes: z.array(z.string()).optional(),
  minHitDice: z.number().int().positive().optional(),
  maxHitDice: z.number().int().positive().optional(),
  requiredEnvironmentTags: z.array(z.string()).optional(),
  requiredTemplateIds: z.array(z.string()).optional(),
  excludedTemplateIds: z.array(z.string()).optional(),
  requiredSelfTagsAll: z.array(z.string()).optional(),
  requiredSelfTagsNone: z.array(z.string()).optional(),
  requireLiving: z.boolean().optional(),
  requireCorporeal: z.boolean().optional(),
  allowedAlignments: z.array(DnD35AlignmentSchema).optional(),
  prerequisites: PrerequisiteNodeSchema.optional(),
  resultCreatureType: z.string().optional(),
  convertTypeMap: z.record(z.string(), z.string()).optional(),
  addSubtypes: z.array(z.string()).default([]),
  sizeCategoryChange: SizeCategorySchema.optional(),
  hitDieOverride: z.union([z.literal(4), z.literal(6), z.literal(8), z.literal(10), z.literal(12)]).optional(),
  hdMultiplier: z.number().positive().optional(),
  bonusHitDice: z.number().int().nonnegative().optional(),
  stripClassLevels: z.boolean().optional(),
  abilityScoreModifiers: z
    .object({
      str: z.number().int().optional(),
      dex: z.number().int().optional(),
      con: z.number().int().optional(),
      int: z.number().int().optional(),
      wis: z.number().int().optional(),
      cha: z.number().int().optional()
    })
    .default({}),
  minimumIntelligence: z.number().int().positive().optional(),
  naturalArmorBonusDelta: z.number().int().default(0),
  sizeTieredNaturalArmor: z.record(SizeCategorySchema, z.number().int().nonnegative()).optional(),
  damageReduction: DnD35DamageReductionSchema.optional(),
  energyResistances: z.record(z.string(), z.number().int().nonnegative()).default({}),
  hdScalingByHd: z.record(z.string(), DnD35TemplateHdMatrixEntrySchema).default({}),
  spellResistanceFormula: z
    .object({
      base: z.number().int().nonnegative(),
      perHitDie: z.number().int().nonnegative(),
      max: z.number().int().positive().optional()
    })
    .optional(),
  immunities: z.array(z.string()).default([]),
  spellResistanceBonus: z.number().int().nonnegative().optional(),
  powerResistanceFormula: z
    .object({
      base: z.number().int().nonnegative(),
      perHitDie: z.number().int().nonnegative(),
      min: z.number().int().nonnegative().optional(),
      max: z.number().int().positive().optional()
    })
    .optional(),
  powerResistanceBonus: z.number().int().nonnegative().optional(),
  powerPointsBonus: z.number().int().nonnegative().default(0),
  plaUnlocksByHd: z.record(z.string(), z.array(DnD35PlaUnlockEntrySchema)).default({}),
  slaUnlocksByHd: z.record(z.string(), z.array(DnD35SlaUnlockEntrySchema)).default({}),
  grantedFeats: z.array(z.string()).default([]),
  grantedTags: z.array(z.string()).default([]),
  grantedNaturalWeapons: z.array(NaturalWeaponDescriptorSchema).optional(),
  specialQualityBundles: z.array(DnD35EffectBundleSchema).default([]),
  stripNaturalArmor: z.boolean().optional(),
  deflectionBonusFromChaMinOne: z.boolean().optional(),
  flipAlignmentAxis: z
    .object({
      goodEvil: z.enum(['good', 'evil']),
      preserveLawChaos: z.boolean().default(true)
    })
    .optional(),
  stripTemplates: z.array(z.string()).default([]),
  stripSubtypes: z.array(z.string()).default([]),
  stripFeatCategories: z.array(z.string()).default([]),
  stripSpecialAttacksPolicy: z
    .enum(['none', 'all_su_and_sla', 'evil_only', 'preserve_breath_weapon', 'campaign_option'])
    .default('none'),
  flipDrBypass: z
    .object({
      from: z.string(),
      to: z.string()
    })
    .optional(),
  grantsAllLanguages: z.boolean().default(false),
  auraOfMenace: z
    .object({
      auraId: z.string().default('aura_of_menace'),
      name: z.string().default('Aura of Menace'),
      radiusFt: z.number().int().positive().default(20),
      saveType: DnD35SaveTypeSchema.default('will'),
      durationHours: z.number().int().positive().default(24),
      immunityCooldownHours: z.number().int().positive().default(24),
      breakOnTargetHit: z.boolean().default(true),
      penalties: z.array(DnD35DeclarativeModifierSchema).default([])
    })
    .optional(),
  rangedSpecialAttack: z
    .object({
      abilityId: z.string(),
      name: z.string(),
      rangeFt: z.number().int().positive().default(60),
      actionCost: z.enum(['standard', 'move', 'swift', 'free']).default('standard'),
      dicePerTwoHd: z.number().int().positive().default(1),
      maxDice: z.number().int().positive().default(10),
      dieSides: z.number().int().positive().default(6),
      damageType: z.string().default('untyped'),
      targetTagsAll: z.array(z.string()).default([])
    })
    .optional(),
  invariantProfile: DnD35InvariantProfileSchema.optional(),
  bonusFeatPerNHitDice: z.number().int().positive().optional(),
  bonusFeatSlotCategory: z.enum(['fighter_bonus', 'general']).optional(),
  bonusFeatAllowedCategories: z.array(z.string()).default([]),
  grantsWeaponProficiencies: z.array(z.string()).default([]),
  grantsArmorProficiencies: z.array(z.string()).default([]),
  levelAdjustmentDelta: z.number().int().default(0),
  crAdjustment: z.number().optional()
});
export type DnD35Template = z.infer<typeof DnD35TemplateSchema>;

/** Declarative multi-mode breath weapon definition (e.g. True Dragon cone/burst/energy blade). */
export const DnD35BreathWeaponModeSchema = z.object({
  modeId: z.string(),
  name: z.string(),
  effectKind: z.enum(['damage', 'ability_damage', 'condition', 'ephemeral_weapon']).default('damage'),
  shape: z.enum(['cone', 'line', 'burst', 'self']),
  baseRangeFt: z.number().int().positive().optional(),
  rangeFtBySize: z.record(SizeCategorySchema, z.number().int().positive()).optional(),
  damageTypes: z.array(DnD35DamageTypeSchema).default(['fire']),
  dieType: z
    .union([z.literal('d4'), z.literal('d6'), z.literal('d8'), z.literal('d10'), z.literal('d12')])
    .default('d6'),
  diceCountOverride: z.number().int().positive().optional(),
  abilityDamageStat: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
  abilityDamagePerTwoTiers: z.number().int().positive().optional(),
  abilityDamageFixed: z.number().int().positive().optional(),
  applyConditionId: z.string().optional(),
  conditionDurationDice: z.string().optional(),
  conditionPermanent: z.boolean().optional(),
  durationAddTierIndex: z.boolean().default(false),
  saveType: DnD35SaveTypeSchema.default('ref'),
  saveEffect: z.enum(['half', 'negates', 'partial']).default('half'),
  rechargeDice: z.string().default('1d4'),
  usesPerDay: z.number().int().positive().optional(),
  minTierIndex: z.number().int().positive().default(1),
  dcBase: z.number().int().default(10),
  dcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('con'),
  excludesNaturalWeaponIds: z.array(z.string()).default([]),
  maxIterativeAttacks: z.number().int().positive().optional(),
  durationRounds: z.number().int().positive().optional(),
  effectTags: z.array(z.string()).default([]),
  grantedTags: z.array(z.string()).optional()
});
export type DnD35BreathWeaponMode = z.infer<typeof DnD35BreathWeaponModeSchema>;

/** Zod schema for a single tier in a race's RHD progression ladder (e.g. Dragon age category or Elemental size step). */
export const DnD35ProgressionTierSchema = z.object({
  tierId: z.string(),
  name: z.string(),
  tierIndex: z.number().int().positive(),
  hitDice: z.number().int().positive(),
  sizeCategory: SizeCategorySchema,
  levelAdjustment: z.number().int().nullable().optional(),
  movementModes: DnD35MovementModesSchema.optional(),
  /** Stepwise ability score delta from the PREVIOUS tier (tier 0 = delta from race base, normally all 0). */
  abilityAdjustmentsStep: z
    .object({
      str: z.number().int().default(0),
      dex: z.number().int().default(0),
      con: z.number().int().default(0),
      int: z.number().int().default(0),
      wis: z.number().int().default(0),
      cha: z.number().int().default(0)
    })
    .default({}),
  /** Stepwise natural armor delta from the previous tier (tier 0 = delta from race base, normally 0). */
  naturalArmorBonusStep: z.number().int().default(0),
  breathDiceCount: z.number().int().positive().optional(),
  /** Omitted = carry forward from previous tier (tier 0 defaults to `false`). */
  frightfulPresence: z.boolean().optional(),
  spellResistance: z.number().int().nonnegative().optional(),
  innateCasterLevel: z.number().int().nonnegative().optional(),
  innateCastingClassId: z.string().optional(),
  damageReduction: DnD35DamageReductionSchema.optional(),
  unlockedNaturalWeapons: z.array(NaturalWeaponDescriptorSchema).default([]),
  unlockedBundles: z.array(DnD35EffectBundleSchema).default([]),
  cr: z.number().positive()
});
export type DnD35ProgressionTier = z.infer<typeof DnD35ProgressionTierSchema>;

/** Zod schema for a creature's Racial Hit Dice (RHD) progression track (`rhdProgression` on `DnD35RaceDefinitionSchema`). */
export const DnD35RhdProgressionSchema = z.object({
  baseHdCount: z.number().int().nonnegative().default(0),
  tierSynthesizerKind: z.enum(['dragon', 'elemental']).optional(),
  saveCurveOverrides: z
    .object({
      fortCurve: SaveCurveIdSchema.optional(),
      refCurve: SaveCurveIdSchema.optional(),
      willCurve: SaveCurveIdSchema.optional()
    })
    .optional(),
  advancementByHd: z.record(z.string(), DnD35AdvancementHdEntrySchema).default({}),
  tiers: z.array(DnD35ProgressionTierSchema).default([])
});
export type DnD35RhdProgression = z.infer<typeof DnD35RhdProgressionSchema>;

/** Zod schema for a unified playable or monstrous race definition (`races/<id>.json`). */
export const DnD35RaceDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceOrigin: ContentSourceOriginSchema.default('srd'),
  isPlayableRace: z.boolean().default(false),
  creatureType: z.string().default('humanoid'),
  subtypes: z.array(z.string()).default([]),
  alignment: z.string().optional(),
  size: SizeCategorySchema.default('medium'),
  baseLandSpeedFt: z.number().int().nonnegative().default(30),
  movementModes: DnD35MovementModesSchema.optional(),
  unencumberedSpeedInHeavyArmor: z.boolean().default(false),
  abilityAdjustments: z
    .object({
      str: z.number().int().nullable().default(0),
      dex: z.number().int().nullable().default(0),
      con: z.number().int().nullable().default(0),
      int: z.number().int().nullable().default(0),
      wis: z.number().int().nullable().default(0),
      cha: z.number().int().nullable().default(0)
    })
    .default({}),
  defaultAbilityScores: RawAbilityScoresSchema.optional(),
  senses: DnD35SensoryProfileSchema.optional(),
  darkvisionFt: z.number().int().nonnegative().optional(),
  lowLightVision: z.boolean().optional(),
  naturalArmorBonus: z.number().int().nonnegative().optional(),
  rhdProgression: DnD35RhdProgressionSchema.optional(),
  racialHitDice: z
    .object({
      count: z.number().int().positive(),
      hitDieSides: z.union([z.literal(4), z.literal(6), z.literal(8), z.literal(10), z.literal(12)]),
      babCurve: BabCurveIdSchema,
      fortCurve: SaveCurveIdSchema,
      refCurve: SaveCurveIdSchema,
      willCurve: SaveCurveIdSchema,
      skillPointsPerLevel: z.number().int().nonnegative()
    })
    .optional(),
  defaultClassLevels: z.array(z.object({ classId: z.string(), levels: z.number().int().positive() })).default([]),
  levelAdjustment: z.number().int().nonnegative().default(0),
  favoredClass: z.string().default('fighter'),
  classSkills: z.array(z.string()).default([]),
  bonusFeatAtFirstLevel: z.boolean().default(false),
  extraSkillPointsFirstLevel: z.number().int().nonnegative().default(0),
  extraSkillPointsPerLevel: z.number().int().nonnegative().default(0),
  spellResistanceFormula: z
    .object({ base: z.number().int().nonnegative(), perHitDie: z.number().int().nonnegative() })
    .optional(),
  spellResistance: z.number().int().nonnegative().optional(),
  powerResistanceFormula: z
    .object({
      base: z.number().int().nonnegative(),
      perHitDie: z.number().int().nonnegative(),
      min: z.number().int().nonnegative().optional(),
      max: z.number().int().positive().optional()
    })
    .optional(),
  powerResistance: z.number().int().nonnegative().optional(),
  powerPointsBonus: z.number().int().nonnegative().default(0),
  plaUnlocksByHd: z.record(z.string(), z.array(DnD35PlaUnlockEntrySchema)).default({}),
  slaUnlocksByTier: z.record(z.string(), z.array(DnD35SlaUnlockEntrySchema)).default({}),
  damageReduction: DnD35DamageReductionSchema.optional(),
  energyResistances: z.record(z.string(), z.number().int().nonnegative()).default({}),
  immunities: z.array(z.string()).default([]),
  vulnerabilities: z.array(z.string()).default([]),
  incomingDamageMultipliers: z.array(DnD35IncomingDamageMultiplierSchema).default([]),
  saveBonuses: z
    .object({ fort: z.number().int().optional(), ref: z.number().int().optional(), will: z.number().int().optional() })
    .optional(),
  conditionalModifiers: z.array(DnD35RacialConditionalModifierSchema).default([]),
  traitBundles: z.array(DnD35EffectBundleSchema).default([]),
  essentiaPoolBonus: z.number().int().nonnegative().optional(),
  essentiaReceptacles: z.array(DnD35EssentiaReceptacleDescriptorSchema).optional(),
  weaponFamiliarityIds: z.array(z.string()).default([]),
  automaticLanguages: z.array(z.string()).optional(),
  stageTableId: z.string().min(1).optional(),
  defaultHusbandryProfile: HusbandryProfileSchema.optional(),
  anatomyBodyPlan: z.enum(['humanoid_biped', 'quadruped', 'marilith_6arm', 'avian', 'serpentine']).optional(),
  naturalWeapons: z.array(NaturalWeaponDescriptorSchema).default([]),
  defaultEquipment: z.array(DnD35DefaultEquipmentEntrySchema).default([]),
  weaponDice: z.string().optional(),
  weaponDamageType: DnD35DamageTypeSchema.optional(),
  weaponCritThreatMin: z.number().int().min(1).max(20).optional(),
  weaponCritMultiplier: z.number().int().min(2).max(4).optional(),
  weaponBypassTags: z.array(z.string()).optional(),
  armorBonus: z.number().int().nonnegative().optional(),
  shieldBonus: z.number().int().nonnegative().optional(),
  feats: z.array(z.string()).default([]),
  racialBonusFeats: z.array(z.string()).default([]),
  skillRanks: z.record(z.string(), z.number().nonnegative()).default({}),
  hasPounce: z.boolean().default(false),
  singleActionsOnly: z.boolean().default(false),
  isCompletelyFillingSpace: z.boolean().optional(),
  footprint: DnD35FootprintDimensionsSchema.optional(),
  footprintsBySize: DnD35FootprintsBySizeSchema.optional(),
  magicImmunityExceptions: z.array(DnD35MagicImmunityExceptionSchema).optional(),
  companionTags: z.array(z.string()).default([]),
  masterEffectBundle: DnD35EffectBundleSchema.optional(),
  breathWeapons: z.array(DnD35BreathWeaponModeSchema).default([]),
  specialAttacks: z.array(DnD35SpecialAttackUnitSchema).default([]),
  innateSpellLoadout: DnD35SpellLoadoutSchema.optional(),
  cr: z.number().optional()
});
export type DnD35RaceDefinition = z.infer<typeof DnD35RaceDefinitionSchema>;

/** Zod schema for one of the 15 SRD Creature Type Racial HD engines (`creature_types/<id>.json`). */
export const DnD35CreatureTypeEngineSchema = z.object({
  typeId: z.string(),
  name: z.string(),
  hitDieSides: z.union([z.literal(4), z.literal(6), z.literal(8), z.literal(10), z.literal(12)]),
  babCurve: BabCurveIdSchema,
  fortCurve: SaveCurveIdSchema,
  refCurve: SaveCurveIdSchema,
  willCurve: SaveCurveIdSchema,
  goodSaveBySubtype: z
    .record(
      z.string(),
      z.object({
        fortCurve: SaveCurveIdSchema,
        refCurve: SaveCurveIdSchema,
        willCurve: SaveCurveIdSchema
      })
    )
    .optional(),
  skillPointsPerLevel: z.number().int().nonnegative(),
  classSkills: z.array(z.string()).default([]),
  defaultTraits: z.array(z.string()).default([]),
  immunities: z.array(z.string()).default([]),
  hasConstitutionScore: z.boolean().default(true),
  hasIntelligenceScore: z.boolean().default(true),
  nonabilities: z.array(z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha'])).default([]),
  weaponProficiencies: z.array(z.string()).default(['natural']),
  armorProficiencies: z.array(z.string()).default([]),
  physiology: z
    .object({
      eats: z.boolean().default(true),
      breathes: z.boolean().default(true),
      sleeps: z.boolean().default(true)
    })
    .default({}),
  traitBundles: z.array(DnD35EffectBundleSchema).default([]),
  constructBonusHpBySize: z.record(SizeCategorySchema, z.number().int().nonnegative()).optional(),
  /** Number of additional Racial Hit Dice equal to +1 CR when advancing a creature of this type (SRD Monster Manual Ch. 4: 2 for Dragon/Outsider, 3 for others). */
  advancementCrDivisor: z.number().int().positive().default(3),
  /** Optional non-vocal communication channel ID understood across species of this creature type (e.g. `'animal_speech'`, `'plant_speech'`, `'vermin_speech'`, `'ooze_speech'`). */
  nonVocalSpeechChannel: z.string().min(1).optional(),
  /** When true, creatures of this type still require their non-vocal speech channel or magic even if INT >= 3 (e.g. Animal, Plant). */
  nonVocalEvenWhenIntelligent: z.boolean().default(false),
  /** Optional display label fallback for magic enabling speech with this creature type (e.g. `'Speak with Dead'`, `'Speak with Vermin'`). */
  speechMagicFallbackLabel: z.string().min(1).optional(),
  /** When true, mindless instances of this creature type require dead-commune magic (`lang:speak_creature_type:<typeId>`) to communicate. */
  requiresDeadCommuneWhenMindless: z.boolean().default(false),
  /** Optional default life-stage table ID for tiered RHD races of this creature type (e.g. `'dragon_external'`, `'ageless'`). */
  defaultStageTableId: z.string().min(1).optional()
});
export type DnD35CreatureTypeEngine = z.infer<typeof DnD35CreatureTypeEngineSchema>;

/** Zod schema for a modular Creature Subtype definition (`subtypes/<id>.json`). */
export const DnD35SubtypeDefinitionSchema = z.object({
  subtypeId: z.string(),
  name: z.string(),
  description: z.string(),
  immunities: z.array(z.string()).default([]),
  vulnerabilities: z.array(z.string()).default([]),
  energyResistances: z.record(z.string(), z.number().int().nonnegative()).default({}),
  incomingDamageMultipliers: z.array(DnD35IncomingDamageMultiplierSchema).default([]),
  grantedTags: z.array(z.string()).default([]),
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  ruleOverrides: z.array(DnD35RuleOverrideEntrySchema).default([]),
  traitBundles: z.array(DnD35EffectBundleSchema).default([])
});
export type DnD35SubtypeDefinition = z.infer<typeof DnD35SubtypeDefinitionSchema>;
