import { z } from 'zod';
import { ContentSourceOriginSchema, DnD35DamageTypeSchema } from './base_system.types.ts';
import { DnD35DeclarativeModifierSchema } from './effect_system.types.ts';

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
  basePpCost: z.number().int().positive(),
  manifestingTime: z.enum(['standard', 'move', 'full_round', 'swift', 'immediate', 'free']).default('standard'),
  rangeType: z.enum(['personal', 'touch', 'close', 'medium', 'long', 'fixed_ft']).default('close'),
  rangeFt: z.number().int().nonnegative().optional(),
  areaShape: z.enum(['single', 'cone', 'burst_self']).default('single'),
  areaRadiusFt: z.number().int().positive().optional(),
  targetScope: z
    .enum(['self', 'creature', 'ally', 'hostile', 'area_enemies', 'area_allies', 'area_all'])
    .default('creature'),
  descriptors: z.array(z.string()).default([]),
  saveType: z.enum(['none', 'fort', 'ref', 'will']).default('none'),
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
  baseDurationRounds: z.number().int().nonnegative().default(1),
  durationPerMlRounds: z.number().int().nonnegative().default(0),
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  dropHpToNegativeOneOnFailedSave: z.boolean().default(false),
  grantedPrFormulaBase: z.number().int().nonnegative().optional(),
  halvesIncomingMagicOrPsionicDamage: z.boolean().default(false),
  augmentation: DnD35PsionicAugmentationSchema.optional(),
  immediateReaction: DnD35PsionicImmediateReactionSchema.optional(),
  description: z.string()
});
export type DnD35PsionicPowerDefinition = z.infer<typeof DnD35PsionicPowerDefinitionSchema>;

/** Declarative HD-unlocked Psi-Like Ability grant on a template or race (`plaUnlocksByHd`). */
export const DnD35PlaUnlockEntrySchema = z.object({
  powerId: z.string(),
  usesPerDay: z.number().int().positive(),
  manifesterLevelSource: z.enum(['total_hd', 'class_level']).default('total_hd'),
  scalingAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('cha')
});
export type DnD35PlaUnlockEntry = z.infer<typeof DnD35PlaUnlockEntrySchema>;
