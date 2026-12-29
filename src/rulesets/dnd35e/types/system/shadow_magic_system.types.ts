import { z } from 'zod';
import {
  ContentSourceOriginSchema,
  DnD35ActiveActionCostSchema,
  DnD35OptionalSaveTypeSchema
} from './base_system.types.ts';
import { DnD35EffectBundleSchema } from './effect_system.types.ts';
import { DnD35SpellEffectUnitSchema } from './spell_system.types.ts';

/** Canonical Tome of Magic Shadow Magic mystery tier category. */
export const DnD35ShadowMysteryCategorySchema = z.enum(['fundamental', 'apprentice', 'initiate', 'master']);
export type DnD35ShadowMysteryCategory = z.infer<typeof DnD35ShadowMysteryCategorySchema>;

/** Effective manifestation tier for a Shadowcaster mystery (Spell -> SLA -> Su). */
export const DnD35ShadowMysteryCastModeSchema = z.enum(['spell', 'sla', 'su']);
export type DnD35ShadowMysteryCastMode = z.infer<typeof DnD35ShadowMysteryCastModeSchema>;

/**
 * Declarative Shadow Magic Mystery / Fundamental definition
 * (`public/data/rulesets/dnd35e/shadow_mysteries/<id>.json`, Tome of Magic RAW).
 */
export const DnD35ShadowMysteryDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceOrigin: ContentSourceOriginSchema.default('non_srd'),
  category: DnD35ShadowMysteryCategorySchema,
  level: z.number().int().min(0).max(9),
  pathId: z.string().optional(),
  stepIndex: z.number().int().nonnegative().default(0),
  prerequisiteMysteryId: z.string().optional(),
  castingTime: DnD35ActiveActionCostSchema.default('standard'),
  rangeType: z.enum(['personal', 'touch', 'close', 'medium', 'long', 'fixed_ft']).default('personal'),
  rangeFt: z.number().int().nonnegative().optional(),
  targetScope: z.enum(['self', 'single_creature', 'ally', 'enemy', 'area']).default('self'),
  areaRadiusFt: z.number().int().nonnegative().optional(),
  duration: z.string().default('1 round/level'),
  saveType: DnD35OptionalSaveTypeSchema.default('none'),
  saveEffect: z.enum(['none', 'half', 'negates', 'partial']).default('none'),
  allowsSpellResistance: z.boolean().default(true),
  description: z.string(),
  spellEffectUnits: z.array(DnD35SpellEffectUnitSchema).default([]),
  effectBundle: DnD35EffectBundleSchema.optional()
});
export type DnD35ShadowMysteryDefinition = z.infer<typeof DnD35ShadowMysteryDefinitionSchema>;

/**
 * Declarative class profile for Tome of Magic RAW Shadowcasters.
 * Dual MAD (Int >= 10 + level cast gate, Cha Save DC), Spell -> SLA -> Su progression,
 * `floor(distinctPaths / bonusFeatDivisorPaths)` bonus feats, and biological Sustaining Shadow features.
 */
export const DnD35ClassShadowMagicProfileSchema = z.object({
  castAbilityGate: z.enum(['int', 'wis', 'cha']).default('int'),
  saveDcAbility: z.enum(['int', 'wis', 'cha']).default('cha'),
  initiateUnlockLevel: z.number().int().positive().default(7),
  masterUnlockLevel: z.number().int().positive().default(13),
  unlimitedFundamentalsMinLevel: z.number().int().positive().default(14),
  fundamentalUsesPerDayBeforeUnlimited: z.number().int().positive().default(3),
  usesPerDaySpellMode: z.number().int().positive().default(1),
  usesPerDaySlaMode: z.number().int().positive().default(2),
  usesPerDaySuMode: z.number().int().positive().default(3),
  bonusFeatDivisorPaths: z.number().int().positive().default(2)
});
export type DnD35ClassShadowMagicProfile = z.infer<typeof DnD35ClassShadowMagicProfileSchema>;
