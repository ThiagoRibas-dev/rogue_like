import { z } from 'zod';
import {
  ContentSourceOriginSchema,
  DnD35ActionCostSchema,
  DnD35AlignmentSchema,
  DnD35OptionalSaveTypeSchema,
  NaturalWeaponDescriptorSchema
} from './base_system.types.ts';
import {
  DnD35DeclarativeModifierSchema,
  DnD35EffectBundleSchema,
  DnD35RuleOverrideEntrySchema
} from './effect_system.types.ts';
import { DnD35SpellEffectUnitSchema } from './spell_system.types.ts';

/** Canonical Pact Augmentation bonus kinds selectable by a Binder (`Tome of Magic` p. 10). */
export const DnD35PactAugmentationIdSchema = z.enum([
  'bonus_hp_5',
  'energy_resistance_5',
  'insight_saves_1',
  'damage_reduction_1',
  'insight_ac_1',
  'insight_attack_1',
  'insight_damage_1',
  'insight_initiative_2'
]);
export type DnD35PactAugmentationId = z.infer<typeof DnD35PactAugmentationIdSchema>;

/** Declarative granted ability conferred by a bound Vestige. */
export const DnD35VestigeAbilityDescriptorSchema = z.object({
  abilityId: z.string(),
  name: z.string(),
  abilityType: z.enum(['su', 'sp', 'ex']).default('su'),
  actionCost: DnD35ActionCostSchema.default('standard'),
  cooldownRounds: z.number().int().nonnegative().default(0),
  rangeFt: z.number().int().nonnegative().default(30),
  targetScope: z.enum(['self', 'single_creature', 'ally', 'enemy', 'area']).default('self'),
  areaRadiusFt: z.number().int().nonnegative().optional(),
  duration: z.string().default('instantaneous'),
  saveType: DnD35OptionalSaveTypeSchema.default('none'),
  saveEffect: z.enum(['none', 'half', 'negates', 'partial']).default('none'),
  allowsSpellResistance: z.boolean().default(false),
  description: z.string(),
  spellEffectUnits: z.array(DnD35SpellEffectUnitSchema).default([]),
  effectBundle: DnD35EffectBundleSchema.optional()
});
export type DnD35VestigeAbilityDescriptor = z.infer<typeof DnD35VestigeAbilityDescriptorSchema>;

/** Optional companion descriptor granted while bound to a vestige. */
export const DnD35VestigeCompanionGrantSchema = z.object({
  id: z.string(),
  raceId: z.string(),
  name: z.string().optional(),
  tags: z.array(z.string()).default(['summoned', 'pact_companion']),
  grantedTags: z.array(z.string()).default([])
});
export type DnD35VestigeCompanionGrant = z.infer<typeof DnD35VestigeCompanionGrantSchema>;

/** Declarative Vestige definition (`public/data/rulesets/dnd35e/vestiges/<id>.json`). */
export const DnD35VestigeDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  title: z.string().optional(),
  sourceOrigin: ContentSourceOriginSchema.default('non_srd'),
  level: z.number().int().min(1).max(9),
  isEpic: z.boolean().default(false),
  bindingDc: z.number().int().min(1),
  specialRequirementDescription: z.string().optional(),
  requiresSkillRankMin: z.record(z.string(), z.number().int().nonnegative()).optional(),
  requiresAlignmentIn: z.array(DnD35AlignmentSchema).optional(),
  signDescription: z.string(),
  influenceDescription: z.string(),
  grantedTags: z.array(z.string()).default([]),
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  ruleOverrides: z.array(DnD35RuleOverrideEntrySchema).default([]),
  grantedNaturalWeapons: z
    .array(
      NaturalWeaponDescriptorSchema.extend({
        requiresUnsuppressedSign: z.boolean().default(false)
      })
    )
    .default([]),
  grantedAbilities: z.array(DnD35VestigeAbilityDescriptorSchema).default([]),
  companionGrant: DnD35VestigeCompanionGrantSchema.optional(),
  description: z.string()
});
export type DnD35VestigeDefinition = z.infer<typeof DnD35VestigeDefinitionSchema>;

/** Declarative class profile enabling Pact Magic / Soul Binding (`Binder`, prestige pact classes). */
export const DnD35ClassPactBinderProfileSchema = z.object({
  eblFormula: z.enum(['full', 'half']).default('full'),
  maxVestigeLevelByClassLevel: z.record(z.string(), z.number().int().nonnegative()).default({}),
  maxBoundVestigesByClassLevel: z.record(z.string(), z.number().int().nonnegative()).default({}),
  pactAugmentationCountByClassLevel: z.record(z.string(), z.number().int().nonnegative()).default({}),
  canSuppressSignMinLevel: z.number().int().positive().default(2)
});
export type DnD35ClassPactBinderProfile = z.infer<typeof DnD35ClassPactBinderProfileSchema>;
