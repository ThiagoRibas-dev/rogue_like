import { z } from 'zod';
import {
  ContentSourceOriginSchema,
  DnD35ActiveActionCostSchema,
  DnD35DamageTypeSchema,
  DnD35OptionalSaveTypeSchema
} from './base_system.types.ts';
import {
  DnD35DeclarativeModifierSchema,
  DnD35EffectBundleSchema,
  DnD35EffectLifecycleDescriptorSchema,
  DnD35PassiveAuraSchema,
  DnD35PlanarTransitDescriptorSchema,
  DnD35WishLikeDescriptorSchema
} from './effect_system.types.ts';
import { DnD35SpellEffectUnitSchema } from './spell_system.types.ts';

/** Canonical XPH Psionic discipline identifiers. */
export const DnD35PsionicDisciplineSchema = z.enum([
  'clairsentience',
  'metacreativity',
  'psychokinesis',
  'psychometabolism',
  'psychoportation',
  'telepathy'
]);
export type DnD35PsionicDiscipline = z.infer<typeof DnD35PsionicDisciplineSchema>;

/** Declarative Augmentation scaling specification for XPH powers and auto-augmented PLAs. */
export const DnD35PsionicAugmentationSchema = z.object({
  ppPerStep: z.number().int().positive().default(1),
  damageDicePerStep: z.number().int().nonnegative().default(0),
  damageFlatPerStep: z.number().int().nonnegative().default(0),
  healDicePerStep: z.number().int().nonnegative().default(0),
  modifierValuePerStep: z.number().int().nonnegative().default(0),
  durationRoundsPerStep: z.number().int().nonnegative().default(0),
  saveDcBonusPerStep: z.number().int().nonnegative().default(0),
  grantedPrPerStep: z.number().int().nonnegative().default(0),
  xpCostPerStep: z.number().int().nonnegative().default(0),
  summaryText: z.string().default('')
});
export type DnD35PsionicAugmentation = z.infer<typeof DnD35PsionicAugmentationSchema>;

/** Declarative off-turn / reactive Immediate Action profile on a Psionic Power or PLA. */
export const DnD35PsionicImmediateReactionSchema = z.object({
  triggerWindows: z
    .array(z.enum(['on_will_save', 'on_fort_save', 'on_ref_save', 'on_incoming_psionic_or_spell']))
    .min(1),
  saveBonusBase: z.number().int().default(0),
  bonusType: z.string().default('untyped'),
  grantedPrBase: z.number().int().nonnegative().default(0),
  grantedPrBonus: z.number().int().nonnegative().default(0),
  halvesIncomingMagicOrPsionicDamage: z.boolean().default(false),
  durationRounds: z.number().int().positive().default(1),
  floatingText: z.string().optional()
});
export type DnD35PsionicImmediateReaction = z.infer<typeof DnD35PsionicImmediateReactionSchema>;

/** Zod schema for an individual XPH Psionic Power or Psi-Like Ability (`psionic_powers/<id>.json`). */
export const DnD35PsionicPowerDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceOrigin: ContentSourceOriginSchema.default('srd'),
  discipline: DnD35PsionicDisciplineSchema,
  subdiscipline: z.string().optional(),
  level: z.number().int().min(1).max(9),
  levelByClass: z.record(z.string(), z.number().int().min(1).max(9)).default({}),
  basePpCost: z.number().int().positive(),
  manifestingTime: DnD35ActiveActionCostSchema.default('standard'),
  rangeType: z.enum(['personal', 'touch', 'close', 'medium', 'long', 'fixed_ft', 'unlimited']).default('close'),
  rangeFt: z.number().int().nonnegative().optional(),
  areaShape: z.enum(['single', 'cone', 'burst_self']).default('single'),
  areaRadiusFt: z.number().int().positive().optional(),
  targetScope: z
    .enum(['self', 'creature', 'ally', 'hostile', 'area_enemies', 'area_allies', 'area_all'])
    .default('creature'),
  descriptors: z.array(z.string()).default([]),
  saveType: DnD35OptionalSaveTypeSchema.default('none'),
  saveEffect: z.enum(['negates', 'half', 'partial', 'none']).default('negates'),
  saveModifierBonus: z.number().int().default(0),
  allowsPowerResistance: z.boolean().default(true),
  scalingAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('cha'),
  damageDice: z.string().optional(),
  damageType: DnD35DamageTypeSchema.optional(),
  baseDamageDiceCount: z.number().int().nonnegative().default(0),
  damageDieSides: z.number().int().positive().default(6),
  partialSaveDamageDice: z.string().optional(),
  healDice: z.string().optional(),
  baseHealDiceCount: z.number().int().nonnegative().default(0),
  healDieSides: z.number().int().positive().default(12),
  appliesStatusId: z.string().optional(),
  maxTargetHp: z.number().int().positive().optional(),
  baseDurationRounds: z.number().int().nonnegative().default(1),
  durationPerMlRounds: z.number().int().nonnegative().default(0),
  partialSaveDurationRounds: z.number().int().positive().optional(),
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  grantedTags: z.array(z.string()).default([]),
  dropHpToNegativeOneOnFailedSave: z.boolean().default(false),
  grantedPrFormulaBase: z.number().int().nonnegative().optional(),
  halvesIncomingMagicOrPsionicDamage: z.boolean().default(false),
  xpCost: z.number().int().nonnegative().default(0),
  allowExtraXpSpend: z.boolean().default(false),
  maxExtraXpSpend: z.number().int().nonnegative().optional(),
  restoresSpentXp: z.boolean().default(false),
  effectLifecycle: DnD35EffectLifecycleDescriptorSchema.optional(),
  planarTransit: DnD35PlanarTransitDescriptorSchema.optional(),
  wishDescriptor: DnD35WishLikeDescriptorSchema.optional(),
  augmentation: DnD35PsionicAugmentationSchema.optional(),
  immediateReaction: DnD35PsionicImmediateReactionSchema.optional(),
  effectUnits: z.array(DnD35SpellEffectUnitSchema).default([]),
  description: z.string()
});
export type DnD35PsionicPowerDefinition = z.infer<typeof DnD35PsionicPowerDefinitionSchema>;

/** Declarative Psionic Focus expenditure rider on Psionic feats (`Gaps 15-16`). */
export const DnD35PsionicFocusRiderSchema = z.object({
  trigger: z.enum(['on_manifest_power', 'on_weapon_strike', 'on_charge', 'on_ranged_deflect', 'on_maneuver_recovery']),
  focusCost: z.number().int().positive().default(1),
  saveDcBonus: z.number().int().default(0),
  bonusDamageDice: z.string().optional(),
  damageType: DnD35DamageTypeSchema.optional(),
  allowChargeTurn: z.boolean().default(false),
  deflectRangedAttack: z.boolean().default(false),
  resolveAsTouchAttack: z.boolean().default(false),
  conDamageOnHit: z.number().int().nonnegative().optional(),
  bypassIncorporealMissChance: z.boolean().default(false),
  alignmentDamageBypass: z.enum(['good', 'evil', 'lawful', 'chaotic', 'self_alignment']).optional(),
  dazzleRoundsOnEnergyPower: z.number().int().positive().optional(),
  ignoreHardnessBonus: z.number().min(0).max(1).optional(),
  replacesFeatId: z.string().optional()
});
export type DnD35PsionicFocusRider = z.infer<typeof DnD35PsionicFocusRiderSchema>;

/** Declarative Metapsionic feat descriptor (`Gap 21`). */
export const DnD35MetapsionicDescriptorSchema = z.object({
  ppFee: z.number().int().nonnegative(),
  focusCost: z.number().int().nonnegative().default(1),
  actionOverride: z.enum(['swift']).optional(),
  damageMultiplier: z.number().positive().optional(),
  maximizeDice: z.boolean().default(false),
  extendDurationMultiplier: z.number().positive().optional(),
  rangeMultiplier: z.number().positive().optional(),
  areaMultiplier: z.number().positive().optional(),
  chainSecondaryTargets: z.number().int().positive().optional(),
  delayRoundsMax: z.number().int().positive().optional(),
  burrowThroughCover: z.boolean().default(false),
  allowOpportunityManifesting: z.boolean().default(false),
  proneOnDamage: z.boolean().default(false),
  ppFeeReductionForBoundPower: z.number().int().nonnegative().optional(),
  energyDamageTypeOverride: z.string().optional(),
  drainPpOnHitDice: z.string().optional(),
  linkSecondaryPowerIdSupported: z.boolean().default(false),
  splitRayCount: z.number().int().min(2).optional(),
  twinResolution: z.boolean().default(false),
  unconditionalManifest: z.boolean().default(false),
  negativeEnergyUndeadMode: z.boolean().default(false),
  transdimensionalBypass: z.boolean().default(false),
  requiresDiscipline: DnD35PsionicDisciplineSchema.optional()
});
export type DnD35MetapsionicDescriptor = z.infer<typeof DnD35MetapsionicDescriptorSchema>;

/** Declarative HD-unlocked Psi-Like Ability grant on a template or race (`plaUnlocksByHd`). */
export const DnD35PlaUnlockEntrySchema = z.object({
  powerId: z.string(),
  usesPerDay: z.number().int().positive(),
  manifesterLevelSource: z.enum(['total_hd', 'class_level']).default('total_hd'),
  scalingAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('cha')
});
export type DnD35PlaUnlockEntry = z.infer<typeof DnD35PlaUnlockEntrySchema>;

/** Declarative Psionic manifesting profile attached to a psionic base class (`classes/<id>.json`). */
export const DnD35PsionicClassProfileSchema = z.object({
  manifesterListId: z.string().min(1),
  governingAbility: z.enum(['int', 'wis', 'cha']),
  manifesterLevelFormula: z.enum(['full', 'class_minus_4', 'half']).default('full'),
  disciplineSpecializationRequired: z.boolean().default(false),
  powerPointsByClassLevel: z.record(z.string(), z.number().int().nonnegative()).default({}),
  powersKnownByClassLevel: z.record(z.string(), z.number().int().nonnegative()).default({}),
  maxPowerLevelByClassLevel: z.record(z.string(), z.number().int().min(0).max(9)).default({}),
  uniquePowersPerDayByClassLevel: z.record(z.string(), z.number().int().nonnegative()).optional(),
  bonusPowerPointsFromAbility: z.boolean().default(true),
  specialtyDisciplines: z.array(DnD35PsionicDisciplineSchema).default([]),
  usesMantles: z.boolean().default(false)
});
export type DnD35PsionicClassProfile = z.infer<typeof DnD35PsionicClassProfileSchema>;

/** Zod schema for a self-contained Complete Psionic Mantle definition (`mantles/<id>.json`). */
export const DnD35PsionicMantleDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceOrigin: ContentSourceOriginSchema.default('non_srd'),
  description: z.string(),
  grantedPowerDescription: z.string(),
  grantedPowerBundle: DnD35EffectBundleSchema.optional(),
  passiveAura: DnD35PassiveAuraSchema.optional(),
  classSkillsAdded: z.array(z.string()).default([]),
  grantedTags: z.array(z.string()).default([]),
  powersByLevel: z.record(z.string(), z.array(z.string())).default({})
});
export type DnD35PsionicMantleDefinition = z.infer<typeof DnD35PsionicMantleDefinitionSchema>;
