import { z } from 'zod';
import { ContentSourceOriginSchema } from '../../../../types/campaign/meta.ts';
import { NaturalWeaponDescriptorSchema } from './base_system.types.ts';
import {
  DnD35ActivatedAbilityDescriptorSchema,
  DnD35DeclarativeModifierSchema,
  DnD35EffectBundleSchema,
  DnD35RendProfileSchema,
  DnD35RuleOverrideEntrySchema
} from './effect_system.types.ts';
import { DnD35SpellEffectUnitSchema } from './spell_system.types.ts';

/** Canonical Magic of Incarnum chakra bind identifiers (`Totem` is Totemist-specific and non-slot-blocking). */
export const DnD35ChakraIdSchema = z.enum([
  'crown',
  'feet',
  'hands',
  'arms',
  'brow',
  'shoulders',
  'throat',
  'waist',
  'heart',
  'soul',
  'totem'
]);
export type DnD35ChakraId = z.infer<typeof DnD35ChakraIdSchema>;

/** Declarative teleport ability profile triggered by a soulmeld (e.g., *Blink Shirt*). */
export const DnD35SoulmeldTeleportProfileSchema = z.object({
  baseRangeFt: z.number().int().positive(),
  rangeFtPerPoint: z.number().int().nonnegative().default(0),
  endsTurnAfterUse: z.boolean().default(true),
  requiresLineOfEffect: z.boolean().default(true)
});
export type DnD35SoulmeldTeleportProfile = z.infer<typeof DnD35SoulmeldTeleportProfileSchema>;

/** Effects unlocked when a soulmeld is bound to a specific chakra. */
export const DnD35SoulmeldChakraBindEffectSchema = z.object({
  description: z.string().default(''),
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  ruleOverrides: z.array(DnD35RuleOverrideEntrySchema).default([]),
  grantedTags: z.array(z.string()).default([]),
  immunities: z.array(z.string()).default([]),
  grantedNaturalWeapons: z.array(NaturalWeaponDescriptorSchema).default([]),
  rendProfile: DnD35RendProfileSchema.optional(),
  activatedAbilityActionCostOverride: z
    .enum(['standard', 'move', 'full_round', 'swift', 'immediate', 'free', 'none'])
    .optional(),
  activatedAbilities: z.array(DnD35ActivatedAbilityDescriptorSchema).default([])
});
export type DnD35SoulmeldChakraBindEffect = z.infer<typeof DnD35SoulmeldChakraBindEffectSchema>;

/** Declarative active ability granted by a shaped or chakra-bound soulmeld (`capability_effect_bridge.ts`). */
export const DnD35SoulmeldGrantedAbilitySchema = z.object({
  abilityId: z.string().min(1),
  name: z.string().min(1),
  abilityType: z.enum(['su', 'sp', 'ex']).default('su'),
  actionCost: z.enum(['standard', 'move', 'full_round', 'swift', 'immediate', 'free', 'none']).default('standard'),
  rangeFt: z.number().int().nonnegative().default(0),
  targetScope: z
    .enum(['self', 'ally', 'enemy', 'single_creature', 'area_allies', 'area_enemies', 'area_all'])
    .default('self'),
  areaRadiusFt: z.number().int().positive().optional(),
  duration: z.string().default('instantaneous'),
  saveType: z.enum(['none', 'fort', 'ref', 'will']).default('none'),
  saveEffect: z.enum(['none', 'negates', 'half', 'partial']).default('none'),
  allowsSpellResistance: z.boolean().default(false),
  requiresBoundChakra: DnD35ChakraIdSchema.optional(),
  description: z.string().default(''),
  spellEffectUnits: z.array(DnD35SpellEffectUnitSchema).default([]),
  effectBundle: DnD35EffectBundleSchema.optional()
});
export type DnD35SoulmeldGrantedAbility = z.infer<typeof DnD35SoulmeldGrantedAbilitySchema>;

/** Zod schema for a declarative Magic of Incarnum Soulmeld definition (`soulmelds/<id>.json`). */
export const DnD35SoulmeldDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceOrigin: ContentSourceOriginSchema.default('non_srd'),
  classLists: z.array(z.string()).min(1),
  chakras: z.array(DnD35ChakraIdSchema).min(1),
  alignmentDescriptors: z.array(z.enum(['good', 'evil', 'law', 'chaos'])).default([]),
  description: z.string(),
  shapedBundle: DnD35EffectBundleSchema.optional(),
  teleportAbility: z
    .object({
      abilityId: z.string(),
      name: z.string(),
      actionCost: z.enum(['standard', 'move', 'full_round', 'swift', 'immediate', 'free', 'none']).default('standard'),
      teleportProfile: DnD35SoulmeldTeleportProfileSchema
    })
    .optional(),
  grantedAbilities: z.array(DnD35SoulmeldGrantedAbilitySchema).default([]),
  boundEffectsByChakra: z.record(DnD35ChakraIdSchema, DnD35SoulmeldChakraBindEffectSchema).default({})
});
export type DnD35SoulmeldDefinition = z.infer<typeof DnD35SoulmeldDefinitionSchema>;

/** Explicit level-by-level meldshaping progression matrix attached to meldshaping classes (e.g., *Totemist*). */
export const DnD35ClassMeldshaperProfileSchema = z.object({
  meldshaperListId: z.string(),
  governingAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('con'),
  soulmeldsByClassLevel: z.record(z.string(), z.number().int().nonnegative()),
  essentiaByClassLevel: z.record(z.string(), z.number().int().nonnegative()),
  chakraBindsByClassLevel: z.record(z.string(), z.number().int().nonnegative()),
  unlockedChakrasByClassLevel: z.record(z.string(), z.array(DnD35ChakraIdSchema)).default({}),
  bonusCapacityByChakraAtLevel: z
    .record(z.string(), z.record(DnD35ChakraIdSchema, z.number().int().nonnegative()))
    .default({})
});
export type DnD35ClassMeldshaperProfile = z.infer<typeof DnD35ClassMeldshaperProfileSchema>;
