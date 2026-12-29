import { z } from 'zod';
import { ContentSourceOriginSchema, DnD35OptionalSaveTypeSchema } from './base_system.types.ts';
import { DnD35EffectBundleSchema } from './effect_system.types.ts';
import { DnD35SpellEffectUnitSchema } from './spell_system.types.ts';

/** Canonical Tome of Magic Truename Magic Lexicons. */
export const DnD35TruenameLexiconSchema = z.enum(['evolving_mind', 'crafted_tool', 'perfected_map']);
export type DnD35TruenameLexicon = z.infer<typeof DnD35TruenameLexiconSchema>;

/** Effect payload for either Normal or Reversed delivery of a Truename Utterance. */
export const DnD35TruenameUtteranceEffectModeSchema = z.object({
  summary: z.string(),
  targetScope: z.enum(['self', 'ally', 'enemy', 'creature', 'object', 'area']).default('creature'),
  saveType: DnD35OptionalSaveTypeSchema.default('none'),
  saveEffect: z.enum(['none', 'half', 'negates', 'partial']).default('none'),
  allowsSpellResistance: z.boolean().default(true),
  duration: z.string().default('5 rounds'),
  spellEffectUnits: z.array(DnD35SpellEffectUnitSchema).default([]),
  effectBundle: DnD35EffectBundleSchema.optional()
});
export type DnD35TruenameUtteranceEffectMode = z.infer<typeof DnD35TruenameUtteranceEffectModeSchema>;

/** Declarative Truename Utterance definition (`public/data/rulesets/dnd35e/truename_utterances/<id>.json`). */
export const DnD35TruenameUtteranceDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceOrigin: ContentSourceOriginSchema.default('non_srd'),
  lexicon: DnD35TruenameLexiconSchema,
  level: z.number().int().min(1).max(6),
  speakingTime: z.enum(['standard', 'move', 'full_round', 'swift', 'free']).default('standard'),
  rangeFt: z.number().int().nonnegative().default(60),
  areaRadiusFt: z.number().int().nonnegative().optional(),
  hasReversedForm: z.boolean().default(false),
  normalEffect: DnD35TruenameUtteranceEffectModeSchema,
  reversedEffect: DnD35TruenameUtteranceEffectModeSchema.optional(),
  description: z.string()
});
export type DnD35TruenameUtteranceDefinition = z.infer<typeof DnD35TruenameUtteranceDefinitionSchema>;

/** Declarative class profile enabling Truenaming & Utterance Recitation (`Truenamer`). */
export const DnD35ClassTruenamerProfileSchema = z.object({
  truespeakAbility: z.enum(['int', 'wis', 'cha']).default('int'),
  saveDcAbility: z.enum(['int', 'wis', 'cha']).default('cha'),
  utterancesKnownByLevel: z
    .record(z.string(), z.record(DnD35TruenameLexiconSchema, z.number().int().nonnegative()))
    .default({}),
  maxUtteranceLevelByLevel: z
    .record(z.string(), z.record(DnD35TruenameLexiconSchema, z.number().int().nonnegative()))
    .default({})
});
export type DnD35ClassTruenamerProfile = z.infer<typeof DnD35ClassTruenamerProfileSchema>;
