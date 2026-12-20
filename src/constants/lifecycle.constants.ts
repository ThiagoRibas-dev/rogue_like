import type { GenderDefinition } from '../types/lifecycle.types.ts';
import { DAYS_PER_SEASON, SEASONS_PER_YEAR } from './macro_world.constants.ts';

/**
 * Default number of in-world days per calendar year for life-cycle aging (`120`, matching
 * `DAYS_PER_SEASON * SEASONS_PER_YEAR` in `macro_world.constants.ts`).
 */
export const DEFAULT_AGING_DAYS_PER_YEAR = DAYS_PER_SEASON * SEASONS_PER_YEAR;

/** Default baseline biological fertility score before additive `StatModifier`s (`100`). */
export const DEFAULT_BASELINE_FERTILITY = 100;

/** Default baseline biological virility score before additive `StatModifier`s (`100`). */
export const DEFAULT_BASELINE_VIRILITY = 100;

/** Minimum strictly positive effective fertility/virility required for biological conception (`<= 0` guarantees contraception). */
export const MIN_VIABLE_REPRODUCTION_SCORE = 1;

/** Default conception probability when no explicit compatibility rule overrides it (`0.25`). */
export const DEFAULT_CONCEPTION_CHANCE = 0.25;

/** Default live-bearing gestation duration in in-world days (`90`). */
export const DEFAULT_GESTATION_DAYS = 90;

/** Default egg-laying gestation interval before an oviparous mother lays a physical egg item (`2` days). */
export const DEFAULT_EGG_LAYING_DAYS = 2;

/** Default egg incubation period in in-world days before hatching (`14` days). */
export const DEFAULT_EGG_INCUBATION_DAYS = 14;

/** Default `ControllerLinkComponent.bondStrength` (`0..100`) required for a linked juvenile beast to graduate domesticated at adulthood (`50`). */
export const DEFAULT_JUVENILE_DOMESTICATION_BOND_THRESHOLD = 50;

/** Default `ControllerLinkComponent.bondStrength` (`0..100`) required for food-taming an adult wild beast (`75`). */
export const DEFAULT_ADULT_TAMING_BOND_THRESHOLD = 75;

/** Default minimum bond strength (`0`). */
export const MIN_BOND_STRENGTH = 0;

/** Default maximum bond strength (`100`). */
export const MAX_BOND_STRENGTH = 100;

/** Base `bondStrength` gained from feeding a wild or juvenile beast (`25`). */
export const FOOD_TAMING_BASE_BOND_GAIN = 25;

/** Additional `bondStrength` gained when feeding a beast a `'loved'` preference item (`15`). */
export const FOOD_TAMING_LOVED_BONUS_GAIN = 15;

/** `bondStrength` gained on a successful `soothe_beast` social action (`15`). */
export const SOOTHE_BEAST_BOND_GAIN = 15;

/** `bondStrength` gained on a successful D&D 3.5e *Wild Empathy* check (`20`). */
export const WILD_EMPATHY_BOND_GAIN = 20;

/** Initial `bondStrength` stamped when a beast is successfully reared via *Handle Animal* (`75`). */
export const REARED_BEAST_INITIAL_BOND_STRENGTH = 75;

/** SRD PHB p. 35 Wild Empathy check penalty when calming an INT 1–2 magical beast (`-4`). */
export const WILD_EMPATHY_MAGICAL_BEAST_PENALTY = -4;

/** Base DC for improving a wild beast's attitude via *Wild Empathy* (`15`). */
export const WILD_EMPATHY_BASE_DC = 15;

/** Maximum Intelligence score of a magical beast eligible for SRD *Wild Empathy* (`2`). */
export const WILD_EMPATHY_MAGICAL_BEAST_MAX_INT = 2;

/** Hierarchical `sourcePath` prefix for non-destructive life-stage `StatModifier`s (`Rule #19`). */
export const LIFECYCLE_SOURCE_PATH_PREFIX = 'lifecycle:stage/' as const;

/** Semantic tag prefix emitted for an actor's active life stage (`lifecycle:stage:<stageId>`). */
export const TAG_PREFIX_LIFECYCLE_STAGE = 'lifecycle:stage:' as const;

/** Semantic tag emitted whenever an actor's current life stage has `isJuvenile: true`. */
export const TAG_LIFECYCLE_JUVENILE = 'lifecycle:juvenile' as const;

/** Semantic tag emitted whenever an actor's current life stage is adult or elder (`!isJuvenile`). */
export const TAG_LIFECYCLE_ADULT = 'lifecycle:adult' as const;

/** Semantic tag emitted when an actor reaches an aging-penalty elder stage (`middle`/`old`/`venerable`). */
export const TAG_LIFECYCLE_ELDER = 'lifecycle:elder' as const;

/** Semantic tag applied to wild creatures restrained by a non-lethal capture snare/trap. */
export const TAG_LIFECYCLE_CAPTURED = 'captured' as const;

/** Semantic tag prefix identifying an actor's biological species key (`species:<id>`). */
export const TAG_PREFIX_SPECIES = 'species:' as const;

/** Semantic tag prefix identifying an actor's configured gender ID (`gender:<id>`). */
export const TAG_PREFIX_GENDER = 'gender:' as const;

/** Legacy semantic tag prefix recognized when reading gender tags (`sex:<id>`). */
export const TAG_PREFIX_SEX_LEGACY = 'sex:' as const;

/** Wildcard token matching any gender ID inside a `GenderPairingMatrixEntry`. */
export const GENDER_WILDCARD = '*' as const;

/** Semantic tag marking a class feature / bundle that grants *Wild Empathy* capability. */
export const TAG_CAPABILITY_WILD_EMPATHY = 'capability:wild_empathy' as const;

/** Canonical `StatModifier.targetStat` for biological fertility (`Rule #17`). */
export const STAT_TARGET_FERTILITY = 'fertility' as const;

/** Canonical `StatModifier.targetStat` for biological virility (`Rule #17`). */
export const STAT_TARGET_VIRILITY = 'virility' as const;

/** Canonical `RuleOverride.ruleKey` freezing future physical aging penalties (SRD *Timeless Body*). */
export const RULE_KEY_FREEZE_AGING_PENALTIES = 'freeze_aging_penalties' as const;

/** Canonical `RuleOverride.ruleKey` granting immunity to magical aging effects (SRD *Timeless Body*). */
export const RULE_KEY_IMMUNE_MAGICAL_AGING = 'immune_magical_aging' as const;

/** Canonical `CauseOfDeath` token emitted when an actor dies naturally upon exceeding `lifespanDays`. */
export const CAUSE_OF_DEATH_OLD_AGE = 'old_age' as const;

/** Deterministic RNG variance (`±8`) applied around parental midpoint when blending offspring personality facets/values. */
export const OFFSPRING_FACET_MUTATION_RANGE = 8;

/** Default initial `bondStrength` on newly hatched/born household offspring bonded to parent (`85`). */
export const OFFSPRING_KIN_BOND_STRENGTH = 85;

/** Default domestic beast care needs tracked on juvenile/tamed `ControllerLinkComponent.careNeedIds`. */
export const DEFAULT_BEAST_CARE_NEED_IDS: ReadonlyArray<string> = ['satiation', 'shelter'];

/** Fallback species table ID when an actor's template omits an explicit `stageTableId`. */
export const DEFAULT_HUMANOID_STAGE_TABLE_ID = 'human' as const;

/** `ControllerLinkComponent.tags` exempt from juvenile-to-adult feral reversion checks. */
export const EXEMPT_DOMESTICATION_LINK_TAGS: ReadonlyArray<string> = [
  'animal_companion',
  'familiar',
  'special_mount',
  'party_member',
  'summon'
];

/** Default fallback gender catalog used when a campaign omits `genders.json` entries. */
export const DEFAULT_GENDER_CATALOG: Readonly<Record<string, GenderDefinition>> = {
  male: {
    id: 'male',
    label: 'Male',
    tag: 'gender:male',
    pronouns: { subject: 'he', object: 'him', possessive: 'his' },
    reproductiveRoles: ['fertilizer']
  },
  female: {
    id: 'female',
    label: 'Female',
    tag: 'gender:female',
    pronouns: { subject: 'she', object: 'her', possessive: 'her' },
    reproductiveRoles: ['carrier']
  },
  neuter: {
    id: 'neuter',
    label: 'Neuter',
    tag: 'gender:neuter',
    pronouns: { subject: 'it', object: 'it', possessive: 'its' },
    reproductiveRoles: []
  }
};

/** Default numeric precedence for static Layer-1/Layer-2 `SpeciesCompatibilityRule` entries (`0`). */
export const DEFAULT_STATIC_COMPATIBILITY_PRIORITY = 0;

/** Default numeric precedence for Layer-3 runtime `SpeciesCompatibilityRule` overrides (`100`). */
export const DEFAULT_RUNTIME_COMPATIBILITY_PRIORITY = 100;

/** Prefix identifying permanent biological `PropertyOverlayLayer` sources preserved across alternate-form reversions. */
export const LIFECYCLE_OVERLAY_SOURCE_PREFIX = 'lifecycle:' as const;

/** Canonical `PropertyOverlayLayer.layerId` for permanent dynamic parent-blended offspring traits. */
export const HYBRID_BLEND_OVERLAY_LAYER_ID = 'lifecycle:hybrid_blend' as const;

/** Canonical `PropertyOverlayLayer.source` for permanent dynamic parent-blended offspring traits. */
export const HYBRID_BLEND_OVERLAY_SOURCE = 'lifecycle:hybrid_blend' as const;

/** Priority of permanent hybrid blend overlay layer (`20`, below temporary Wild Shape `100` / Shapeshift `120`). */
export const HYBRID_BLEND_OVERLAY_PRIORITY = 20;

/** Semantic tag marking dynamically synthesized cross-species hybrid offspring. */
export const TAG_LIFECYCLE_HYBRID = 'lifecycle:hybrid' as const;

/** Semantic tag prefix identifying persistent heritable bloodline markers (`bloodline:<id>`). */
export const TAG_PREFIX_BLOODLINE = 'bloodline:' as const;

/** Semantic tag prefix identifying persistent ancestral heritage markers (`heritage:<id>`). */
export const TAG_PREFIX_HERITAGE = 'heritage:' as const;

/** Maximum number of deduplicated natural weapons inherited on a dynamically blended hybrid offspring (`4`). */
export const MAX_HYBRID_NATURAL_WEAPONS = 4;

/** Default minimum interval in calendar days between autonomous pasture catch-up breeding passes (`1`). */
export const DEFAULT_PASTURE_BREEDING_INTERVAL_DAYS = 1;

/** Hard upper bound on autonomous breeding passes evaluated per pasture during a multi-day catch-up jump (`3`). */
export const MAX_PASTURE_CATCHUP_BREEDING_PASSES = 3;

/** Default Chebyshev search radius (tiles) when looking up a nearby mate for unassigned `'breed'` verb invocations (`3`). */
export const DEFAULT_MANUAL_BREED_SEARCH_RADIUS = 3;
