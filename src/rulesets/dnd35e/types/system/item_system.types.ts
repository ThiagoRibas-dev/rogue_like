import { z } from 'zod';
import { ItemDefinitionSchema } from '../../../../types/campaign/item.ts';
import { zRef, zRefArray } from '../../../../types/editor_metadata.types.ts';
import {
  ContentSourceOriginSchema,
  DnD35AlignmentSchema,
  DnD35DamageTypeSchema,
  OnHitRiderDescriptorSchema
} from './base_system.types.ts';
import { DnD35MartialDisciplineSchema } from './maneuver_system.types.ts';
import {
  DnD35BonusTypeSchema,
  DnD35ConditionalPoolBonusSchema,
  DnD35EffectBundleSchema,
  DnD35ModifierTagConditionSchema,
  DnD35SpecialAttackUnitSchema,
  DnD35WeaponStrikeRiderSchema
} from './effect_system.types.ts';

/** Canonical D&D 3.5e special material types. */
export const DnD35SpecialMaterialSchema = z.enum([
  'mundane',
  'masterwork',
  'mithral',
  'adamantine',
  'darkwood',
  'alchemical_silver',
  'silver',
  'cold_iron'
]);
export type DnD35SpecialMaterial = z.infer<typeof DnD35SpecialMaterialSchema>;

/** Structured D&D 3.5e weapon statistics driving `weapon_profile_parser.ts` without hardcoded IDs. */
export const DnD35WeaponStatsSchema = z.object({
  proficiencyCategory: z.enum(['simple', 'martial', 'exotic']),
  weaponCategory: z.enum(['unarmed', 'melee', 'ranged', 'thrown']),
  effort: z.enum(['light', 'one_handed', 'two_handed']),
  damageDice: z.string(),
  damageType: DnD35DamageTypeSchema,
  secondaryDamageTypes: z.array(DnD35DamageTypeSchema).optional(),
  critThreatMin: z.number().int().min(15).max(20).default(20),
  critMultiplier: z.number().int().min(2).max(4).default(2),
  rangeIncrementFt: z.number().int().positive().optional(),
  reachFt: z.number().int().positive().default(5),
  strikesAdjacent: z.boolean().default(true),
  isDoubleWeapon: z.boolean().default(false),
  offHandDamageDice: z.string().optional(),
  offHandDamageType: DnD35DamageTypeSchema.optional(),
  offHandCritThreatMin: z.number().int().min(15).max(20).optional(),
  offHandCritMultiplier: z.number().int().min(2).max(4).optional(),
  isFinesseEligible: z.boolean().default(false),
  cannotTwoHandStr: z.boolean().default(false),
  isExotic1HMartial2H: z.boolean().default(false),
  proficiencyEquivalentWeaponId: zRef('item').optional().describe('Proficiency Equivalent Weapon'),
  familiaritySubtypes: zRefArray('subtype').default([]).describe('Familiarity Subtypes'),
  maxStrengthBonus: z.number().int().nonnegative().optional(),
  ammunitionType: z.string().optional(),
  returning: z.boolean().optional(),
  mountedChargeDamageMultiplier: z.number().min(1).optional(),
  maneuverTags: z
    .array(z.enum(['trip', 'disarm', 'brace_vs_charge', 'monk', 'nonlethal_only', 'composite_str']))
    .default([])
});
export type DnD35WeaponStats = z.infer<typeof DnD35WeaponStatsSchema>;

/** Structured D&D 3.5e armor & shield statistics driving `semantic_tags.ts` and Stage 3/4 Stat DAG. */
export const DnD35ArmorStatsSchema = z.object({
  armorCategory: z.enum(['light', 'medium', 'heavy', 'shield', 'tower_shield']),
  armorBonus: z.number().int().nonnegative(),
  maxDexBonus: z.number().int().nonnegative().nullable().default(null),
  armorCheckPenalty: z.number().int().max(0).default(0),
  arcaneSpellFailure: z.number().int().min(0).max(100).default(0),
  speed30Ft: z.number().int().positive().optional(),
  speed20Ft: z.number().int().positive().optional(),
  isMetal: z.boolean().default(false)
});
export type DnD35ArmorStats = z.infer<typeof DnD35ArmorStatsSchema>;

/** Declarative on-hit or on-crit damage rider granted by an item enhancement (e.g. Flaming, Flaming Burst, Holy). */
export const DnD35WeaponDamageRiderSchema = z.object({
  id: z.string(),
  trigger: z.enum(['on_hit', 'on_crit']),
  dice: z.string().optional(),
  diceByCritMultiplier: z.record(z.string(), z.string()).optional(),
  damageType: DnD35DamageTypeSchema,
  condition: DnD35ModifierTagConditionSchema.optional()
});
export type DnD35WeaponDamageRider = z.infer<typeof DnD35WeaponDamageRiderSchema>;

/** Declarative metamagic rod capability attached to an item definition. */
export const DnD35MetamagicRodDescriptorSchema = z.object({
  metamagicFeatId: zRef('feat').describe('Metamagic Feat'),
  maxSpellLevel: z.number().int().min(1).max(9),
  usesPerDay: z.number().int().positive().default(3)
});
export type DnD35MetamagicRodDescriptor = z.infer<typeof DnD35MetamagicRodDescriptorSchema>;

/** First-class D&D 3.5e Weapon/Armor Special Ability (Enhancement) definition (`item_enhancements.json`). */
export const DnD35ItemEnhancementSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  appliesTo: z.array(z.enum(['melee_weapon', 'ranged_weapon', 'thrown_weapon', 'armor', 'shield'])).min(1),
  requiredDamageTypes: z.array(DnD35DamageTypeSchema).optional(),
  requiredMaterialTags: z.array(z.string()).default([]),
  synergyPrerequisiteIds: z.array(z.string()).default([]),
  isMundaneModification: z.boolean().default(false),
  casterLevel: z.number().int().positive().optional(),
  auraSchool: z.string().optional(),
  requiredFeats: z.array(z.string()).default([]),
  requiredSpells: z.array(z.string()).default([]),
  bonusEquivalent: z.number().int().min(0).max(5).default(1),
  flatCostGp: z.number().nonnegative().optional(),
  rangeIncrementMultiplier: z.number().positive().optional(),
  grantsThrownRangeIncrementFt: z.number().int().positive().optional(),
  requiresDesignatedCreatureType: z.boolean().optional(),
  conditionalEnhancementBonusDelta: z.number().int().optional(),
  conditionalExtraDamageDice: z.string().optional(),
  damageRiders: z.array(DnD35WeaponDamageRiderSchema).default([]),
  onHitRiders: z.array(OnHitRiderDescriptorSchema).default([]),
  weaponStrikeRiders: z.array(DnD35WeaponStrikeRiderSchema).default([]),
  effectBundle: DnD35EffectBundleSchema.optional()
});
export type DnD35ItemEnhancement = z.infer<typeof DnD35ItemEnhancementSchema>;

/** Declarative Augment Crystal / socket descriptor gating attachment onto permanent item enhancements. */
export const DnD35SocketDescriptorSchema = z.object({
  hostCategories: z.array(z.enum(['weapon', 'armor', 'shield'])).min(1),
  minPermanentEnhancement: z.number().int().min(0).max(5).default(0),
  requireMasterwork: z.boolean().default(true),
  attachAction: z.enum(['free', 'move', 'standard']).default('move'),
  provokesAoO: z.boolean().default(false),
  grantsFreeDraw: z.boolean().optional(),
  callRangeFt: z.number().int().positive().optional(),
  grantsReturning: z.boolean().optional()
});
export type DnD35SocketDescriptor = z.infer<typeof DnD35SocketDescriptorSchema>;

/** Declarative spell-storage seal/ward descriptor (e.g. Glyph Seal, Greater Glyph Seal). */
export const DnD35SpellStorageProfileSchema = z.object({
  maxSpellLevel: z.number().int().min(0).max(9),
  triggerKind: z.enum(['glyph_ward']).default('glyph_ward'),
  defaultSearchDc: z.number().int().positive().optional(),
  defaultDisableDc: z.number().int().positive().optional()
});
export type DnD35SpellStorageProfile = z.infer<typeof DnD35SpellStorageProfileSchema>;

/** Declarative Relic activation gate (e.g. Boots of the Unending Journey true relic power). */
export const DnD35RelicGateSchema = z.object({
  deityId: zRef('deity').optional().describe('Patron Deity'),
  requiredFeatId: zRef('feat').default('true_believer').describe('Required Feat'),
  minHitDice: z.number().int().positive().default(1),
  sacrificeSpellSlotLevel: z.number().int().min(1).max(9).optional(),
  relicEffectBundle: DnD35EffectBundleSchema
});
export type DnD35RelicGate = z.infer<typeof DnD35RelicGateSchema>;

/** Declarative MIC Table 6-11 Common Item Effect slot affinity & pricing formula. */
export const DnD35CommonItemEffectSchema = z.object({
  id: z.string(),
  name: z.string(),
  modifierTarget: z.string(),
  bonusType: DnD35BonusTypeSchema,
  allowedSlots: z.array(z.string()).min(1),
  allowedTiers: z.array(z.number().int().positive()).min(1),
  costMultiplierGp: z.number().positive(),
  formulaKind: z.enum(['quadratic', 'linear']).default('quadratic'),
  casterLevelByTier: z.record(z.string(), z.number().int().positive()).default({})
});
export type DnD35CommonItemEffect = z.infer<typeof DnD35CommonItemEffectSchema>;

/** Declarative SRD & MIC magic item crafting / pricing rules registry (`crafting_rules.json`). */
export const DnD35CraftingRulesSchema = z.object({
  armorMultiplierGp: z.number().positive().default(1000),
  weaponMultiplierGp: z.number().positive().default(2000),
  actualEnhancementCap: z.number().int().positive().default(5),
  effectiveBonusCap: z.number().int().positive().default(10),
  minEnhancementForSpecialAbilities: z.number().int().positive().default(1),
  clPerEnhancement: z.number().int().positive().default(3),
  hardnessPerPlus: z.number().int().nonnegative().default(2),
  hpPerPlus: z.number().int().nonnegative().default(10),
  masterworkCostsGp: z
    .object({
      armor: z.number().nonnegative().default(150),
      weapon: z.number().nonnegative().default(300),
      double_weapon: z.number().nonnegative().default(600)
    })
    .default({ armor: 150, weapon: 300, double_weapon: 600 }),
  creationGoldRatio: z.number().positive().default(0.5),
  creationXpRatio: z.number().positive().default(0.04),
  gpPerCreationDay: z.number().positive().default(1000),
  minCreationDays: z.number().int().positive().default(1),
  multiAbilitySurchargeRatio: z.number().positive().default(1.5),
  offAffinitySurchargeRatio: z.number().positive().default(1.5),
  slotlessMultiplier: z.number().positive().default(2),
  skillDiscountRatio: z.number().positive().default(0.9),
  classOrAlignmentDiscountRatio: z.number().positive().default(0.7),
  ammunitionBatchSize: z.number().int().positive().default(50),
  itemSaveBaseDc: z.number().int().default(10),
  commonEffects: z.record(z.string(), DnD35CommonItemEffectSchema).default({})
});
export type DnD35CraftingRules = z.infer<typeof DnD35CraftingRulesSchema>;

/** Structured magical armament properties. */
export const DnD35MagicalPropertiesSchema = z.object({
  enhancementBonus: z.number().int().min(0).max(5).default(0),
  isMasterwork: z.boolean().default(false),
  keen: z.boolean().optional(),
  ghostTouch: z.boolean().optional(),
  animated: z.boolean().optional(),
  baneCreatureType: zRef('creatureType').optional().describe('Bane Creature Type'),
  enhancements: zRefArray('itemEnhancement').default([]).describe('Item Enhancements'),
  energyRiders: z
    .array(
      z.object({
        propertyId: z.string(),
        dice: z.string(),
        damageType: DnD35DamageTypeSchema
      })
    )
    .optional(),
  onHitEffectIds: zRefArray('effect').optional().describe('On-Hit Effects')
});
export type DnD35MagicalProperties = z.infer<typeof DnD35MagicalPropertiesSchema>;

/** Declarative ammunition breakage & floor-recovery profile (`Gap 32`). */
export const DnD35AmmunitionBreakageSchema = z.object({
  destroyOnHit: z.boolean().default(true),
  missBreakChancePercent: z.number().int().min(0).max(100).default(50),
  recoverableOnMissSurvive: z.boolean().default(true),
  stripCoatingOnRecover: z.boolean().default(true)
});
export type DnD35AmmunitionBreakage = z.infer<typeof DnD35AmmunitionBreakageSchema>;

/** Complete D&D 3.5e Item Definition schema (`public/data/rulesets/dnd35e/items/<id>.json`). */
export const DnD35ItemDefinitionSchema = ItemDefinitionSchema.extend({
  sourceOrigin: ContentSourceOriginSchema.default('srd'),
  weaponStats: DnD35WeaponStatsSchema.optional(),
  armorStats: DnD35ArmorStatsSchema.optional(),
  specialMaterial: DnD35SpecialMaterialSchema.optional(),
  magicalProperties: DnD35MagicalPropertiesSchema.optional(),
  enhancements: zRefArray('itemEnhancement').default([]).describe('Item Enhancements'),
  retrieveAction: z.enum(['free', 'move', 'standard']).optional(),
  retrieveProvokesAoO: z.boolean().optional(),
  requiredNeutralAlignmentComponent: z.boolean().optional(),
  allowedAlignments: z.array(DnD35AlignmentSchema).optional(),
  socketDescriptor: DnD35SocketDescriptorSchema.optional(),
  spellStorageProfile: DnD35SpellStorageProfileSchema.optional(),
  relicGate: DnD35RelicGateSchema.optional(),
  conditionalPoolBonuses: z.array(DnD35ConditionalPoolBonusSchema).default([]),
  metamagicRodDescriptor: DnD35MetamagicRodDescriptorSchema.optional(),
  casterLevel: z.number().int().positive().optional(),
  ammunitionBreakage: DnD35AmmunitionBreakageSchema.optional(),
  specialAttacks: z.array(DnD35SpecialAttackUnitSchema).default([]),
  weaponStrikeRiders: z.array(DnD35WeaponStrikeRiderSchema).default([]),
  preferredWeaponDisciplineTags: z.array(DnD35MartialDisciplineSchema).default([]),
  effectBundle: DnD35EffectBundleSchema.optional()
});
export type DnD35ItemDefinition = z.infer<typeof DnD35ItemDefinitionSchema>;
