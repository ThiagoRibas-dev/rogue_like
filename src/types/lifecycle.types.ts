import { z } from 'zod';
import { zRef, zRefArray, zTagArray } from './editor_metadata.types.ts';
import type { EntityId } from './game-state.types.ts';
import type { HusbandryProfile } from './campaign/settlement.ts';

/** Reproductive role hint attached to a configurable `GenderDefinition`. */
export const GenderReproductiveRoleSchema = z.enum(['carrier', 'fertilizer', 'catalyst', 'self_fertile']);
/** Inferred type for a gender's default reproductive role. */
export type GenderReproductiveRole = z.infer<typeof GenderReproductiveRoleSchema>;

/** Narrative pronoun set attached to a configurable `GenderDefinition`. */
export const GenderPronounsSchema = z.object({
  subject: z.string().min(1),
  object: z.string().min(1),
  possessive: z.string().min(1)
});
/** Inferred type for gender pronouns. */
export type GenderPronouns = z.infer<typeof GenderPronounsSchema>;

/**
 * Campaign/species-configurable gender definition (`genders.json`).
 * Supports arbitrary fantasy multi-gender configurations (2, 3, 5+ genders) without hardcoded male/female assumptions.
 */
export const GenderDefinitionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  /** Optional projected semantic tag (defaults to `gender:<id>`). */
  tag: z.string().min(1).optional(),
  pronouns: GenderPronounsSchema.optional(),
  /** Default reproductive roles used when a matrix row specifies `carrierSlot: 'by_gender_role'`. */
  reproductiveRoles: z.array(GenderReproductiveRoleSchema).default([])
});
/** Inferred type for a configurable gender definition. */
export type GenderDefinition = z.infer<typeof GenderDefinitionSchema>;

/** Weighted gender distribution entry used for deterministic actor spawn / newborn gender assignment. */
export const WeightedGenderEntrySchema = z.object({
  genderId: zRef('gender', { inlineCreateTarget: 'gender' }).min(1),
  weight: z.number().positive()
});
/** Inferred type for a weighted gender distribution entry. */
export type WeightedGenderEntry = z.infer<typeof WeightedGenderEntrySchema>;

/** Which parent slot carries gestation/lays eggs (or whether both carry, or an external egg/pod spawns immediately). */
export const CarrierSlotModeSchema = z.enum(['A', 'B', 'either', 'both', 'external', 'by_gender_role']);
/** Inferred type for carrier slot selection mode. */
export type CarrierSlotMode = z.infer<typeof CarrierSlotModeSchema>;

/** Which additive reproduction stat (`fertility`, `virility`, or `none`) governs a parent slot's conception contribution. */
export const SlotFertilityStatSchema = z.enum(['fertility', 'virility', 'none']);
/** Inferred type for a slot fertility stat selection. */
export type SlotFertilityStat = z.infer<typeof SlotFertilityStatSchema>;

/** Explicit per-slot fertility/virility stat binding overriding the default carrier=`fertility` / partner=`virility` mapping. */
export const SlotFertilityStatConfigSchema = z.object({
  slotA: SlotFertilityStatSchema.optional(),
  slotB: SlotFertilityStatSchema.optional()
});
/** Inferred type for per-slot fertility stat configuration. */
export type SlotFertilityStatConfig = z.infer<typeof SlotFertilityStatConfigSchema>;

/** Classification of a life-stage stat modifier used by *Timeless Body* (`freeze_aging_penalties`). */
export const LifeStageModifierCategorySchema = z.enum(['physical_aging_penalty', 'mental_aging_bonus', 'general']);
/** Inferred type for life-stage modifier category. */
export type LifeStageModifierCategory = z.infer<typeof LifeStageModifierCategorySchema>;

/** Declarative numeric stat modifier emitted by a life stage (`sourcePath: "lifecycle:stage/<stageId>/<id>"`). */
export const LifeStageStatModifierSchema = z.object({
  id: z.string().min(1),
  targetStat: z.string().min(1),
  value: z.number(),
  bonusType: z.string().min(1).default('untyped'),
  category: LifeStageModifierCategorySchema.default('general')
});
/** Inferred type for a declarative life-stage stat modifier. */
export type LifeStageStatModifier = z.infer<typeof LifeStageStatModifierSchema>;

/** Declarative behavioral rule override emitted by a life stage. */
export const LifeStageRuleOverrideSchema = z.object({
  id: z.string().min(1),
  ruleKey: z.string().min(1),
  value: z.union([z.boolean(), z.number(), z.string()]),
  priority: z.number().int().default(10)
});
/** Inferred type for a declarative life-stage rule override. */
export type LifeStageRuleOverride = z.infer<typeof LifeStageRuleOverrideSchema>;

/** Declarative single threshold stage inside a species `LifeStageTable`. */
export const LifeStageEntrySchema = z.object({
  stageId: z.string().min(1),
  label: z.string().min(1),
  minAgeDays: z.number().nonnegative().optional(),
  minAgeYears: z.number().nonnegative().optional(),
  isJuvenile: z.boolean().default(false),
  canReproduce: z.boolean().default(true),
  modifiers: z.array(LifeStageStatModifierSchema).default([]),
  ruleOverrides: z.array(LifeStageRuleOverrideSchema).default([]),
  grantedTags: zTagArray().default([])
});
/** Inferred type for a single life-stage entry. */
export type LifeStageEntry = z.infer<typeof LifeStageEntrySchema>;

/**
 * Provenance classification distinguishing whether a biological lifecycle or crossbreeding table
 * reflects published ruleset canon versus an engine simulation assumption.
 *
 * WHY THIS EXISTS (orthogonal to `ContentSourceOriginSchema`):
 * `ContentSourceOriginSchema` (`'srd' | 'non_srd' | 'homebrew'`) tracks IP/licensing origin.
 * In tabletop rulesets such as D&D 3.5e, PHB Table 6-5 gives canonical aging thresholds for the
 * 7 core PC races (`provenance: 'canonical'`), while the ruleset omits lifespans/conception chances/
 * gestation periods for monsters, livestock (`wolf`, `horse`, `bovine`), or crossbreeding hybrids.
 * Those ecology/husbandry numbers are authored with `provenance: 'simulation_assumption'` so
 * data authors, validators, and UI inspectors never confuse playable simulation defaults with SRD canon.
 */
export const LifecycleProvenanceSchema = z.enum(['canonical', 'simulation_assumption', 'homebrew']);
/** Inferred type for lifecycle/reproduction table provenance. */
export type LifecycleProvenance = z.infer<typeof LifecycleProvenanceSchema>;

/** Declarative species aging & maturation stage table (`stage_tables.json`). */
export const LifeStageTableSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  /**
   * Explicitly tags whether age thresholds come from published ruleset canon (`'canonical'`),
   * simulation defaults for playable ecology/husbandry (`'simulation_assumption'`), or custom content (`'homebrew'`).
   */
  provenance: LifecycleProvenanceSchema.default('simulation_assumption'),
  /** Optional rulebook/edition citation (recommended/verified when `provenance === 'canonical'`, e.g., `'D&D 3.5e PHB Table 6-5'`). */
  sourceReference: z.string().min(1).optional(),
  /** `'rhd_tier_external'` exempts true dragons / elemental tiers from humanoid aging frailty while keeping birthTurn & reproduction readiness. */
  progressionMode: z.enum(['standard', 'rhd_tier_external']).default('standard'),
  mortalityEnabled: z.boolean().default(true),
  maxAgeBaseYears: z.number().nonnegative().optional(),
  maxAgeBaseDays: z.number().nonnegative().optional(),
  /** Dice expression added to maxAgeBase (e.g. `'2d20'`, `'4d100'`, in years when `maxAgeBaseYears` is set, else days). */
  maxAgeDice: z.string().min(1).optional(),
  defaultBirthMode: z.enum(['live', 'egg']).default('live'),
  defaultGestationDays: z.number().positive().optional(),
  defaultIncubationDays: z.number().positive().optional(),
  defaultEggItemId: zRef('item', { inlineCreateTarget: 'item' }).min(1).optional(),
  /** Optional weighted distribution of configured gender IDs rolled for newly spawned or born actors of this species. */
  genderDistribution: z.array(WeightedGenderEntrySchema).optional(),
  stages: z.array(LifeStageEntrySchema).min(1)
});
/** Inferred type for a species life-stage table. */
export type LifeStageTable = z.infer<typeof LifeStageTableSchema>;

/** Synthesis strategy for resolving a born or hatched offspring actor (`'template'` vs `'blend_parents'`). */
export const OffspringSynthesisModeSchema = z.enum(['template', 'blend_parents']);
/** Inferred type for offspring synthesis strategy. */
export type OffspringSynthesisMode = z.infer<typeof OffspringSynthesisModeSchema>;

/** Declarative configuration guiding dynamic parent-blending offspring synthesis (`synthesisMode: 'blend_parents'`). */
export const OffspringBlendConfigSchema = z.object({
  nameFormat: z.enum(['hyphenated', 'carrier_first', 'custom']).default('hyphenated'),
  customName: z.string().min(1).optional(),
  inheritNaturalWeapons: z.boolean().default(true),
  inheritYields: z.boolean().default(true),
  inheritSpeciesTags: z.boolean().default(true),
  creatureTypeOverride: z.string().min(1).optional()
});
/** Inferred type for parent-blending offspring configuration. */
export type OffspringBlendConfig = z.infer<typeof OffspringBlendConfigSchema>;

/** Single weighted offspring template/race/hybrid outcome inside `SpeciesCompatibilityRule` or `GenderPairingMatrixEntry`. */
export const OffspringOutcomeEntrySchema = z
  .object({
    id: z.string().min(1),
    weight: z.number().positive(),
    templateId: zRef('entity', { inlineCreateTarget: 'entity' }).min(1).optional(),
    raceId: z.string().min(1).optional(),
    speciesTag: zRef('tag').min(1).optional(),
    stageTableId: zRef('stageTable', { inlineCreateTarget: 'stageTable' }).min(1).optional(),
    synthesisMode: OffspringSynthesisModeSchema.default('template'),
    blendConfig: OffspringBlendConfigSchema.optional(),
    appliedTemplateIds: z.array(z.string().min(1)).default([]),
    grantedTags: zTagArray().default([]),
    /** Optional gender weight distribution overriding the offspring species' default `LifeStageTable.genderDistribution`. */
    offspringGenderDistribution: z.array(WeightedGenderEntrySchema).optional()
  })
  .superRefine((val, ctx) => {
    if (!val.templateId && !val.raceId && val.synthesisMode !== 'blend_parents') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'OffspringOutcomeEntry requires templateId, raceId, or synthesisMode: "blend_parents".'
      });
    }
  });
/** Inferred type for a weighted offspring outcome entry. */
export type OffspringOutcomeEntry = z.infer<typeof OffspringOutcomeEntrySchema>;

/**
 * Single gender-conditional pairing row inside `SpeciesCompatibilityRule.genderMatrix`.
 * Supports asymmetric species/gender pairings (e.g. male elf + female human vs female elf + male human)
 * and arbitrary N-gender fantasy matrices. Pairings absent from the matrix produce no offspring.
 */
export const GenderPairingMatrixEntrySchema = z.object({
  id: z.string().min(1),
  /** Allowed gender IDs for the parent matched to `speciesA` (use `['*']` to explicitly match any gender). */
  gendersA: zRefArray('gender').min(1),
  /** Allowed gender IDs for the parent matched to `speciesB` (use `['*']` to explicitly match any gender). */
  gendersB: zRefArray('gender').min(1),
  /** Set `false` to explicitly mark this gender combination infertile even if a broader wildcard row exists. */
  compatible: z.boolean().default(true),
  baseConceptionChance: z.number().min(0).max(1).optional(),
  carrierSlot: CarrierSlotModeSchema.optional(),
  slotFertilityStats: SlotFertilityStatConfigSchema.optional(),
  birthMode: z.enum(['live', 'egg']).optional(),
  gestationDays: z.number().positive().optional(),
  layingDays: z.number().positive().optional(),
  incubationDays: z.number().positive().optional(),
  eggItemId: zRef('item', { inlineCreateTarget: 'item' }).min(1).optional(),
  outcomes: z.array(OffspringOutcomeEntrySchema).min(1).optional()
});
/** Inferred type for a gender-conditional pairing matrix row. */
export type GenderPairingMatrixEntry = z.infer<typeof GenderPairingMatrixEntrySchema>;

/** Declarative species-pair compatibility, gender matrix, gestation/egg, and weighted crossbreeding rule (`species_compatibility.json`). */
export const SpeciesCompatibilityRuleSchema = z.object({
  id: z.string().min(1),
  /**
   * Explicitly tags whether conception odds, gestation days, and crossbreeding pairing rules reflect
   * ruleset canon (`'canonical'`), playable simulation assumptions (`'simulation_assumption'`), or custom content (`'homebrew'`).
   */
  provenance: LifecycleProvenanceSchema.default('simulation_assumption'),
  /** Optional rulebook/source citation when parameters originate from a published source. */
  sourceReference: z.string().min(1).optional(),
  speciesA: z.string().min(1),
  speciesB: z.string().min(1),
  compatible: z.boolean().default(true),
  baseConceptionChance: z.number().min(0).max(1).default(0.25),
  carrierSlot: CarrierSlotModeSchema.default('by_gender_role'),
  slotFertilityStats: SlotFertilityStatConfigSchema.optional(),
  birthMode: z.enum(['live', 'egg']).default('live'),
  gestationDays: z.number().positive().default(90),
  layingDays: z.number().positive().optional(),
  incubationDays: z.number().positive().optional(),
  eggItemId: zRef('item', { inlineCreateTarget: 'item' }).min(1).optional(),
  gestationDaysMultiplier: z.number().positive().default(1),
  /** Numeric rule matching precedence (`priority` beats lower-priority rules even on identical specificity). */
  priority: z.number().int().default(0),
  /**
   * When `true`, allows this rule to bypass creature-ontology barriers (e.g. sentient+beast or non-biological types)
   * without disabling campaign `fertilityMode === 'off'`, juvenile protection, or contraception (`<= 0`).
   */
  bypassOntologyGate: z.boolean().default(false),
  /** Optional static/campaign rule ID explicitly replaced by this rule when evaluated as an override. */
  overridesRuleId: z.string().min(1).optional(),
  /** Strict gender-pairing matrix: a parent pair must match a `compatible !== false` entry here to conceive. */
  genderMatrix: z.array(GenderPairingMatrixEntrySchema).default([]),
  /** Default weighted offspring outcomes inherited by `genderMatrix` rows that omit row-specific `outcomes`. */
  outcomes: z.array(OffspringOutcomeEntrySchema).default([])
});
/** Inferred type for a species compatibility & crossbreeding rule. */
export type SpeciesCompatibilityRule = z.infer<typeof SpeciesCompatibilityRuleSchema>;

/** Scoped, `sourcePath`-revocable Layer-3 runtime species compatibility override registered in `GameState` or projected by status/items/ruleset (`Task 222.6`). */
export interface RuntimeSpeciesCompatibilityRuleEntry {
  readonly sourcePath: string;
  readonly rule: SpeciesCompatibilityRule;
  readonly areaId?: string | undefined;
  readonly expiresAtTurn?: number | undefined;
  readonly bypassOntologyGate?: boolean | undefined;
  readonly priority?: number | undefined;
  readonly overridesRuleId?: string | undefined;
}

/** Declarative non-lethal capture profile attached to a snare/net `TrapComponent`. */
export const TrapCaptureProfileSchema = z.object({
  restraintStatusId: zRef('status', { inlineCreateTarget: 'status' }).min(1),
  durationTurns: z.number().int().positive(),
  allowedTargetTagsAny: zTagArray().optional(),
  excludedTargetTagsAny: zTagArray().optional(),
  bondPenaltyOnCapture: z.number().int().nonnegative().optional()
});
/** Inferred type for a declarative non-lethal trap capture profile. */
export type TrapCaptureProfile = z.infer<typeof TrapCaptureProfileSchema>;

/** Declarative initial life-cycle seed attached to an `EntityTemplate`. */
export const EntityTemplateLifeCycleSchema = z.object({
  stageTableId: zRef('stageTable', { inlineCreateTarget: 'stageTable', workbenchGroup: 'npc_workbench' }).min(1),
  initialStageId: z.string().min(1).optional(),
  initialAgeDays: z.number().nonnegative().optional(),
  initialAgeYears: z.number().nonnegative().optional(),
  lifespanDaysOverride: z.number().positive().optional(),
  speciesTag: zRef('tag').min(1).optional(),
  /** Optional pinned gender ID from the campaign gender catalog (if omitted, rolled from `stageTable.genderDistribution`). */
  genderId: zRef('gender', { inlineCreateTarget: 'gender', workbenchGroup: 'npc_workbench' }).min(1).optional()
});
/** Inferred type for template-authored life-cycle initialization metadata. */
export type EntityTemplateLifeCycle = z.infer<typeof EntityTemplateLifeCycleSchema>;

/** Declarative taming profile attached to an `EntityTemplate` (wild animals/beasts). */
export const EntityTemplateTamingProfileSchema = z.object({
  tameable: z.boolean().default(true),
  feedTags: zTagArray().default(['food', 'edible']),
  domesticationThreshold: z.number().int().min(1).max(100).default(75),
  juvenileDomesticationThreshold: z.number().int().min(1).max(100).default(50),
  careNeedIds: zRefArray('need').default(['satiation', 'shelter']),
  defaultRoleOnTame: z
    .enum(['companion', 'livestock', 'resident', 'retainer', 'mount', 'guard', 'laborer', 'pet'])
    .default('companion')
});
/** Inferred type for template-authored taming metadata. */
export type EntityTemplateTamingProfile = z.infer<typeof EntityTemplateTamingProfileSchema>;

/** Spatial coordinate anchored to a `HouseholdRecord`'s home hearth. */
export interface HouseholdCoord {
  readonly x: number;
  readonly y: number;
  readonly z?: number | undefined;
}

/**
 * Top-level domestic/family estate record stored in `GameState.households`, orthogonal to political `Faction`s
 * and area-bound `SettlementSiteState` (`§M.3`, M212–M213).
 */
export interface HouseholdRecord {
  readonly id: string;
  readonly name: string;
  readonly headEntityId?: EntityId | undefined;
  readonly formerHeadEntityId?: EntityId | undefined;
  /** Optional player-designated successor EntityId prioritized during heir succession and head promotion (`M213`). */
  readonly designatedHeirEntityId?: EntityId | undefined;
  readonly memberEntityIds: ReadonlyArray<EntityId>;
  readonly homeAreaId: string;
  readonly homeCoord: HouseholdCoord;
  readonly sharedStockpileId?: string | undefined;
  readonly treasuryCopper: number;
  readonly livestockEntityIds: ReadonlyArray<EntityId>;
}

/** Compact parent lineage snapshot captured at conception so delivery/hatching works even if a parent dies beforehand. */
export interface ParentOffspringSnapshot {
  readonly entityId: EntityId;
  readonly speciesKey: string;
  readonly raceId?: string | undefined;
  readonly displayName: string;
  readonly speciesTags: ReadonlyArray<string>;
  readonly bloodlineTags: ReadonlyArray<string>;
  readonly templateId?: string | undefined;
  readonly stageTableId?: string | undefined;
  readonly husbandryProfile?: HusbandryProfile | undefined;
}

/** Serializable snapshot of the resolved offspring outcome stored during gestation or egg incubation. */
export interface GestationOutcomeSnapshot {
  readonly outcomeId: string;
  readonly templateId?: string | undefined;
  readonly raceId?: string | undefined;
  readonly speciesTag?: string | undefined;
  readonly stageTableId?: string | undefined;
  readonly synthesisMode?: OffspringSynthesisMode | undefined;
  readonly blendConfig?: OffspringBlendConfig | undefined;
  readonly appliedTemplateIds: ReadonlyArray<string>;
  readonly grantedTags: ReadonlyArray<string>;
  readonly offspringGenderDistribution?: ReadonlyArray<WeightedGenderEntry> | undefined;
  readonly parentSnapshots?: ReadonlyArray<ParentOffspringSnapshot> | undefined;
}

/**
 * Compact, JSON-serializable biological parentage node persisted in `GameState.genealogy` (`Task 222.6`).
 * Survives death, area unloading, and severed social bonds.
 */
export interface GenealogyRecord {
  readonly entityId: EntityId;
  readonly parentIds: ReadonlyArray<EntityId>;
  readonly birthTurn: number;
  readonly speciesKey: string;
  readonly raceId?: string | undefined;
  readonly bloodlineTags: ReadonlyArray<string>;
  readonly displayName?: string | undefined;
}

/** Detailed kin-distance measurement returned by `getBloodRelativeDetails` (`Task 222.6`). */
export interface BloodRelativeDetail {
  readonly entityId: EntityId;
  readonly upwardSteps: number;
  readonly downwardSteps: number;
  readonly degree: number;
}

/** Active pregnancy / egg-laying gestation record stored on a carrying parent's `LifeCycleComponent`. */
export interface GestationRecord {
  readonly partnerEntityId?: EntityId | undefined;
  readonly conceivedTurn: number;
  readonly dueTurn: number;
  readonly birthMode: 'live' | 'egg';
  readonly incubationDays?: number | undefined;
  readonly eggItemId?: string | undefined;
  readonly outcome: GestationOutcomeSnapshot;
  readonly householdId?: string | undefined;
}

/** Active incubation record stored on a fertilized carryable egg `ItemComponent` entity's `LifeCycleComponent`. */
export interface EggIncubationRecord {
  readonly laidTurn: number;
  readonly hatchTurn: number;
  readonly parentEntityIds: ReadonlyArray<EntityId>;
  readonly outcome: GestationOutcomeSnapshot;
  readonly inheritedFacets?: Readonly<Record<string, number>> | undefined;
  readonly inheritedValues?: Readonly<Record<string, number>> | undefined;
  readonly inheritedTagAffinities?: Readonly<Record<string, number>> | undefined;
  readonly householdId?: string | undefined;
}

/** Evaluated active life-stage stat modifier contribution with `sourcePath` provenance (`Rule #19`). */
export interface LifeStageModifierContribution {
  readonly id: string;
  readonly targetStat: string;
  readonly value: number;
  readonly bonusType: string;
  readonly category: LifeStageModifierCategory;
  readonly sourceId: string;
  readonly sourcePath: string;
}

/** Evaluated active life-stage rule override contribution. */
export interface LifeStageRuleOverrideContribution {
  readonly id: string;
  readonly ruleKey: string;
  readonly value: boolean | number | string;
  readonly priority: number;
  readonly sourcePath: string;
}

/** Full Horizon-3 live projection of an actor's active life stage (modifiers, rule overrides, tags). */
export interface ActiveLifeStageEffectsProjection {
  readonly stageTableId: string;
  readonly stageId: string;
  readonly chronologicalStageId?: string | undefined;
  readonly stageOffsetFromChronological?: number | undefined;
  readonly stageLabel: string;
  readonly isJuvenile: boolean;
  readonly canReproduce: boolean;
  readonly statModifiers: ReadonlyArray<LifeStageModifierContribution>;
  readonly ruleOverrides: ReadonlyArray<LifeStageRuleOverrideContribution>;
  readonly grantedTags: ReadonlyArray<string>;
}
