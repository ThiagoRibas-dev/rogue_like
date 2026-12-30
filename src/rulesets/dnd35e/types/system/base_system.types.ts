import { z } from 'zod';
import {
  CONTENT_SOURCE_ORIGIN_LABELS,
  type ContentSourceOrigin,
  ContentSourceOriginSchema,
  formatContentSourceOrigin
} from '../../../../types/campaign/meta.ts';

export { CONTENT_SOURCE_ORIGIN_LABELS, type ContentSourceOrigin, ContentSourceOriginSchema, formatContentSourceOrigin };

/** Zod schema for the 6 canonical D&D 3.5e ability score keys. */
export const AbilityIdSchema = z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']);
/** Inferred type for canonical D&D 3.5e ability score keys. */
export type AbilityId = z.infer<typeof AbilityIdSchema>;

/** Zod schema for a 6-ability score map where `null` represents a Nonability (`—`). */
export const RawAbilityScoresSchema = z.object({
  str: z.number().int().nullable(),
  dex: z.number().int().nullable(),
  con: z.number().int().nullable(),
  int: z.number().int().nullable(),
  wis: z.number().int().nullable(),
  cha: z.number().int().nullable()
});
/** Inferred type for raw ability scores (`number | null`). */
export type RawAbilityScores = z.infer<typeof RawAbilityScoresSchema>;

/** Zod schema for BAB progression curve identifiers. */
export const BabCurveIdSchema = z.enum(['full', 'three_quarters', 'half']);
/** Inferred type for BAB progression curves. */
export type BabCurveId = z.infer<typeof BabCurveIdSchema>;

/** Zod schema for Saving Throw progression curves. */
export const SaveCurveIdSchema = z.enum(['good', 'poor']);
/** Inferred type for Saving Throw progression curves. */
export type SaveCurveId = z.infer<typeof SaveCurveIdSchema>;

/** Canonical Zod schema for the three D&D 3.5e saving throw categories. */
export const DnD35SaveTypeSchema = z.enum(['fort', 'ref', 'will']);
/** Inferred type for D&D 3.5e saving throw categories. */
export type DnD35SaveType = z.infer<typeof DnD35SaveTypeSchema>;

/** Canonical Zod schema for optional saving throw entries (`'none'` or one of the 3 saves). */
export const DnD35OptionalSaveTypeSchema = z.enum(['none', 'fort', 'ref', 'will']);
/** Inferred type for optional saving throw entries. */
export type DnD35OptionalSaveType = z.infer<typeof DnD35OptionalSaveTypeSchema>;

/** Canonical Zod schema for D&D 3.5e action costs (including `'none'`). */
export const DnD35ActionCostSchema = z.enum(['standard', 'move', 'full_round', 'swift', 'immediate', 'free', 'none']);
/** Inferred type for D&D 3.5e action costs. */
export type DnD35ActionCost = z.infer<typeof DnD35ActionCostSchema>;

/** Canonical Zod schema for active D&D 3.5e action costs (excluding `'none'`). */
export const DnD35ActiveActionCostSchema = z.enum(['standard', 'move', 'full_round', 'swift', 'immediate', 'free']);
/** Inferred type for active D&D 3.5e action costs. */
export type DnD35ActiveActionCost = z.infer<typeof DnD35ActiveActionCostSchema>;

/** Zod schema for D&D 3.5e 9-tier size categories. */
export const SizeCategorySchema = z.enum([
  'fine',
  'diminutive',
  'tiny',
  'small',
  'medium',
  'large',
  'huge',
  'gargantuan',
  'colossal'
]);
/** Inferred type for D&D 3.5e size categories. */
export type SizeCategory = z.infer<typeof SizeCategorySchema>;

/** Zod schema for declarative rectangular footprint dimensions in 5-ft grid squares. */
export const DnD35FootprintDimensionsSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive()
});
/** Inferred type for declarative creature footprint dimensions. */
export type DnD35FootprintDimensions = z.infer<typeof DnD35FootprintDimensionsSchema>;

/** Zod schema mapping creature size categories to custom footprint dimensions (useful for advancing elongated monsters). */
export const DnD35FootprintsBySizeSchema = z.object({
  fine: DnD35FootprintDimensionsSchema.optional(),
  diminutive: DnD35FootprintDimensionsSchema.optional(),
  tiny: DnD35FootprintDimensionsSchema.optional(),
  small: DnD35FootprintDimensionsSchema.optional(),
  medium: DnD35FootprintDimensionsSchema.optional(),
  large: DnD35FootprintDimensionsSchema.optional(),
  huge: DnD35FootprintDimensionsSchema.optional(),
  gargantuan: DnD35FootprintDimensionsSchema.optional(),
  colossal: DnD35FootprintDimensionsSchema.optional()
});
/** Inferred type for per-size custom footprint overrides. */
export type DnD35FootprintsBySize = z.infer<typeof DnD35FootprintsBySizeSchema>;

/** Zod schema for D&D 3.5e damage types. */
export const DnD35DamageTypeSchema = z.enum([
  'bludgeoning',
  'piercing',
  'slashing',
  'acid',
  'cold',
  'electricity',
  'fire',
  'sonic',
  'force',
  'positive',
  'negative',
  'untyped'
]);
/** Inferred type for D&D 3.5e damage types. */
export type DnD35DamageType = z.infer<typeof DnD35DamageTypeSchema>;

/** Zod schema for the 9 canonical D&D 3.5e alignments. */
export const DnD35AlignmentSchema = z.enum(['LG', 'NG', 'CG', 'LN', 'N', 'CN', 'LE', 'NE', 'CE']);
/** Inferred type for D&D 3.5e alignments. */
export type DnD35AlignmentSchemaType = z.infer<typeof DnD35AlignmentSchema>;

/** Canonical Zod schema for D&D 3.5e Tome of Battle initiator deck recovery modes. */
export const DnD35InitiatorRecoveryModeSchema = z.enum([
  'random_draw_auto_refresh',
  'full_recovery_swift_attack',
  'single_recovery_full_round',
  'encounter_once'
]);
/** Inferred type for D&D 3.5e initiator deck recovery modes. */
export type DnD35InitiatorRecoveryMode = z.infer<typeof DnD35InitiatorRecoveryModeSchema>;

/** Zod schema for a single Hit Dice / Class progression track on an archetype. */
export const DnD35ProgressionTrackSchema = z.object({
  trackId: z.string(),
  levels: z.number().int().positive(),
  hitDieSides: z.union([z.literal(4), z.literal(6), z.literal(8), z.literal(10), z.literal(12)]),
  babCurve: BabCurveIdSchema,
  fortCurve: SaveCurveIdSchema,
  refCurve: SaveCurveIdSchema,
  willCurve: SaveCurveIdSchema,
  skillPointsPerLevel: z.number().int().nonnegative(),
  explicitBab: z.number().int().nonnegative().optional(),
  explicitFort: z.number().int().nonnegative().optional(),
  explicitRef: z.number().int().nonnegative().optional(),
  explicitWill: z.number().int().nonnegative().optional(),
  trackCategory: z.enum(['racial_hd', 'pc', 'npc', 'prestige']).optional()
});
/** Inferred type for a declarative progression track. */
export type DnD35ProgressionTrack = z.infer<typeof DnD35ProgressionTrackSchema>;

/** Zod schema for a Damage Reduction (`DR X / bypass`) rule. */
export const DnD35DamageReductionSchema = z.object({
  amount: z.number().int().nonnegative(),
  bypassTags: z.array(z.string()),
  requireAllTags: z.boolean().optional(),
  absorbPerCl: z.number().int().positive().optional(),
  absorbMax: z.number().int().positive().optional(),
  absorbFlat: z.number().int().positive().optional(),
  /** Optional caster-level-stepped DR amount overrides (e.g. Righteous Might: 3 at CL 1, 6 at CL 12, 9 at CL 15). */
  tiers: z
    .array(
      z.object({
        minCl: z.number().int().positive(),
        amount: z.number().int().nonnegative()
      })
    )
    .optional()
});
/** Inferred type for Damage Reduction rules. */
export type DnD35DamageReduction = z.infer<typeof DnD35DamageReductionSchema>;

/** Zod schema for canonical D&D 3.5e condition identifiers. */
export const DnD35ConditionIdSchema = z.enum([
  'ability_damaged',
  'ability_drained',
  'asleep',
  'blinded',
  'blown_away',
  'bound',
  'calmed',
  'charging',
  'charmed',
  'checked',
  'confused',
  'cowering',
  'dazed',
  'dazzled',
  'dead',
  'deafened',
  'disabled',
  'diseased',
  'dominated',
  'dying',
  'energy_drained',
  'entangled',
  'exhausted',
  'fascinated',
  'fatigued',
  'flat_footed',
  'frightened',
  'grappled',
  'helpless',
  'incorporeal',
  'invisible',
  'knocked_down',
  'nauseated',
  'panicked',
  'paralyzed',
  'petrified',
  'pinned',
  'prone',
  'shaken',
  'sickened',
  'slowed',
  'stable',
  'staggered',
  'stunned',
  'turned',
  'unconscious'
]);
/** Inferred type for canonical D&D 3.5e condition identifiers. */
export type DnD35ConditionId = z.infer<typeof DnD35ConditionIdSchema>;

/** Zod schema for an on-hit poison, disease, curse, paralysis, ability loss, grab, rust, engulf, or condition rider. */
export const OnHitRiderDescriptorSchema = z.object({
  riderId: z.string(),
  type: z.enum([
    'poison',
    'disease',
    'energy_drain',
    'curse',
    'paralysis',
    'ravage',
    'condition',
    'ability_damage',
    'ability_drain',
    'improved_grab',
    'rust_equipment',
    'engulf'
  ]),
  delivery: z.enum(['injury', 'contact']),
  saveType: DnD35SaveTypeSchema.optional(),
  dc: z.number().int().positive().optional(),
  poisonId: z.string().optional(),
  diseaseId: z.string().optional(),
  afflictionId: z.string().optional(),
  initialEffectDescription: z.string(),
  secondaryEffectDescription: z.string().optional(),
  secondaryDelayRounds: z.number().int().positive().optional(),
  grantedTags: z.array(z.string()).optional(),
  requiredTargetTagsAny: z.array(z.string()).optional(),
  excludedTargetTagsAny: z.array(z.string()).optional(),
  bypassImmunityTags: z.array(z.string()).optional(),
  abilityDamageStat: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
  initialDamageDice: z.string().optional(),
  secondaryDamageDice: z.string().optional(),
  addSourceCharismaToPrimaryDamage: z.boolean().default(false),
  flatPrimaryBonusDamage: z.number().int().nonnegative().default(0),
  appliedConditionId: DnD35ConditionIdSchema.optional(),
  durationRounds: z.number().int().positive().optional(),
  durationDice: z.string().optional(),
  attackerTempHpGain: z.number().int().positive().optional(),
  constrictDamageDice: z.string().optional(),
  constrictDamageType: DnD35DamageTypeSchema.optional(),
  singleLimbPenalty: z.boolean().optional(),
  maxTargetSizeDelta: z.number().int().optional(),
  extractOnFullAttach: z.boolean().optional(),
  extractRequiredHits: z.number().int().positive().optional(),
  engulfDamageDice: z.string().optional(),
  engulfDamageType: DnD35DamageTypeSchema.optional(),
  engulfConditionId: DnD35ConditionIdSchema.optional()
});
/** Inferred type for on-hit rider descriptors. */
export type OnHitRiderDescriptor = z.infer<typeof OnHitRiderDescriptorSchema>;

/** Zod schema for a natural weapon attack entry. */
export const NaturalWeaponDescriptorSchema = z.object({
  id: z.string(),
  name: z.string(),
  naturalType: z.enum([
    'bite',
    'claw',
    'gore',
    'slam',
    'sting',
    'tentacle',
    'talon',
    'tail_slap',
    'wings',
    'crush',
    'tail_sweep',
    'hoof',
    'swarm',
    'ray',
    'spikes'
  ]),
  isPrimary: z.boolean().default(false),
  count: z.number().int().positive().default(1),
  damageDice: z.string(),
  damageType: DnD35DamageTypeSchema,
  critThreatMin: z.number().int().min(1).max(20).default(20),
  critMultiplier: z.number().int().min(2).max(4).default(2),
  reachFt: z.number().int().positive().optional(),
  limbGroupId: z.string().optional(),
  autoHit: z.boolean().optional(),
  isTouchAttack: z.boolean().optional(),
  dealsNoHpDamage: z.boolean().optional(),
  isRanged: z.boolean().optional(),
  rangeIncrementFt: z.number().int().positive().optional(),
  volleyPoolId: z.string().optional(),
  riders: z.array(OnHitRiderDescriptorSchema).optional()
});
/** Inferred type for natural weapon descriptors. */
export type NaturalWeaponDescriptor = z.infer<typeof NaturalWeaponDescriptorSchema>;

/** Zod schema for an explicit Hit Dice advancement entry supporting RAW monster advancement deltas and overrides. */
export const DnD35AdvancementHdEntrySchema = z.object({
  sizeCategory: SizeCategorySchema,
  crAdjustment: z.number().nonnegative().optional(),
  crOverride: z.number().nonnegative().optional(),
  abilityDeltas: z
    .object({
      str: z.number().int().optional(),
      dex: z.number().int().optional(),
      con: z.number().int().optional(),
      int: z.number().int().optional(),
      wis: z.number().int().optional(),
      cha: z.number().int().optional()
    })
    .optional(),
  naturalArmorDelta: z.number().int().optional(),
  saveBonuses: z
    .object({
      fort: z.number().int().optional(),
      ref: z.number().int().optional(),
      will: z.number().int().optional()
    })
    .optional(),
  attackBonusDelta: z.number().int().optional(),
  reachFt: z.number().int().nonnegative().optional(),
  footprint: DnD35FootprintDimensionsSchema.optional(),
  naturalWeaponsOverride: z
    .array(
      z.object({
        id: z.string(),
        damageDice: z.string(),
        reachFt: z.number().int().positive().optional()
      })
    )
    .optional(),
  unlockedBundleIds: z.array(z.string()).optional()
});
/** Inferred type for explicit Hit Dice advancement entries. */
export type DnD35AdvancementHdEntry = z.infer<typeof DnD35AdvancementHdEntrySchema>;

/** Zod schema for sensory profile on an archetype or race. */
export const DnD35SensoryProfileSchema = z.object({
  lowLightVision: z.boolean().default(false),
  darkvisionRangeFt: z.number().int().nonnegative().default(0),
  blindsenseRangeFt: z.number().int().nonnegative().default(0),
  blindsightRangeFt: z.number().int().nonnegative().default(0),
  tremorsenseRangeFt: z.number().int().nonnegative().default(0),
  scentRangeFt: z.number().int().nonnegative().default(0)
});
/** Inferred type for sensory profiles. */
export type DnD35SensoryProfile = z.infer<typeof DnD35SensoryProfileSchema>;

/** Zod schema for multi-mode movement speeds on an archetype or race. */
export const DnD35MovementModesSchema = z.object({
  land: z.number().int().nonnegative().default(30),
  burrow: z.number().int().nonnegative().optional(),
  climb: z.number().int().nonnegative().optional(),
  fly: z.number().int().nonnegative().optional(),
  swim: z.number().int().nonnegative().optional(),
  maneuverability: z.enum(['clumsy', 'poor', 'average', 'good', 'perfect']).optional()
});
/** Inferred type for movement modes. */
export type DnD35MovementModes = z.infer<typeof DnD35MovementModesSchema>;

/** Zod schema for a declarative magic immunity exception rule (e.g. SRD Golem elemental/spell interactions). */
export const DnD35MagicImmunityExceptionSchema = z.object({
  triggerTagsAny: z.array(z.string()).min(1),
  effectType: z.enum(['heal_per_damage_divisor', 'slow', 'bypass_immunity']),
  damageDivisor: z.number().int().positive().optional(),
  slowRounds: z.number().int().positive().optional(),
  breaksHaste: z.boolean().optional(),
  description: z.string()
});
/** Inferred type for a declarative magic immunity exception rule. */
export type DnD35MagicImmunityException = z.infer<typeof DnD35MagicImmunityExceptionSchema>;

/** Campaign-configurable D&D 3.5e ruleset variant switches stored under `RulesConfig.rulesetOptions`. */
export const DnD35RulesetOptionsSchema = z
  .object({
    actionPointsMode: z.enum(['none', 'eberron', 'unearthed_arcana']).default('none').describe('Action Points Mode'),
    allowRelaxedDomainTradeOrder: z.boolean().default(false).describe('Allow Relaxed Domain Trade Order'),
    stackSameSourceResourceBonus: z.boolean().default(false).describe('Stack Same-Source Resource Bonuses'),
    turningPoolBoostDistribution: z
      .enum(['per_creature_kind', 'per_matching_pool', 'single_designated_pool'])
      .default('per_matching_pool')
      .describe('Turning Pool Boost Distribution'),
    sanctifiedStripAbilitiesPolicy: z
      .enum(['all_su_and_sla', 'evil_only', 'preserve_breath_weapon'])
      .default('all_su_and_sla')
      .describe('Sanctified Strip Abilities Policy'),
    psionicsMagicTransparency: z.boolean().default(true).describe('Psionics–Magic Transparency'),
    inboundPpSurchargePolicy: z
      .enum(['drain_reserve', 'surcharge_or_negate'])
      .default('drain_reserve')
      .describe('Inbound PP Surcharge Policy'),
    craftingTimeMode: z
      .enum(['instant_workbench', 'simulated_downtime'])
      .default('instant_workbench')
      .describe('Item Crafting Time Mode'),
    energyResistanceCap: z.number().int().nonnegative().optional().describe('Energy Resistance Cap'),
    hiddenDiseaseIncubation: z
      .boolean()
      .default(false)
      .describe('Hide Incubating Diseases Until Onset (Rules Compendium)'),
    enableDiseaseContagion: z.boolean().default(false).describe('Enable Contagious Disease Contact Transfer'),
    enableAsymptomaticCarrierOnNat1: z
      .boolean()
      .default(false)
      .describe('Natural 1 Initial Save Creates Asymptomatic Carrier')
  })
  .describe('D&D 3.5e Ruleset Options');
/** Inferred type for campaign-configurable D&D 3.5e ruleset options. */
export type DnD35RulesetOptions = z.infer<typeof DnD35RulesetOptionsSchema>;

/** Canonical default D&D 3.5e ruleset options matching RAW/research §7.5 defaults. */
export const DEFAULT_DND35E_RULESET_OPTIONS: DnD35RulesetOptions = DnD35RulesetOptionsSchema.parse({});
