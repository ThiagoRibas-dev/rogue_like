import { FF_THOUGHT_DURATION_TURNS, FF_THOUGHT_MAX_STACKS, FF_THOUGHT_MOOD_DELTA } from './friendly_fire.constants.ts';

/** The stress threshold at which an entity forms a core memory and potentially promotes. */
export const STRESS_CORE_MEMORY_THRESHOLD = 100;

/** The maximum number of transient thoughts an entity can hold in MemoryComponent before culling. */
export const MAX_TRANSIENT_THOUGHTS = 10;

/** A facet value >= this is considered extreme (triggers auto-promotion). */
export const FACET_EXTREME_HIGH_THRESHOLD = 100;

/** A facet value <= this is considered extreme (triggers auto-promotion). */
export const FACET_EXTREME_LOW_THRESHOLD = 0;

/** A facet value >= this is considered dominant (visible in UI). */
export const FACET_DOMINANT_HIGH_THRESHOLD = 80;

/** A facet value <= this is considered dominant (visible in UI). */
export const FACET_DOMINANT_LOW_THRESHOLD = 20;

/** Minimum clamped score for a bipolar core value in `MemoryComponent.values` (`-50..50`). */
export const PERSONALITY_VALUE_MIN = -50;

/** Maximum clamped score for a bipolar core value in `MemoryComponent.values` (`-50..50`). */
export const PERSONALITY_VALUE_MAX = 50;

/** Base facet mutation applied during a core memory event. */
export const CORE_MEMORY_MUTATION_AMOUNT = 20;

/** Default number of talk interactions an NPC can handle before refusing options. */
export const DEFAULT_PATIENCE_THRESHOLD = 5;

/** Default turn duration for the annoyed social state. */
export const DEFAULT_ANNOYED_DURATION = 50;

/** Default turn duration for the grateful social state. */
export const DEFAULT_GRATEFUL_DURATION = 50;

/** Initial value for newly hydrated actor need meters (`0..100`). */
export const DEFAULT_NEED_VALUE = 80;

/** Maximum need meter capacity. */
export const MAX_NEED_VALUE = 100;

/** Minimum need meter value. */
export const MIN_NEED_VALUE = 0;

/** Need level at or below which critical distress thoughts & emergency AI self-care trigger. */
export const NEED_CRITICAL_THRESHOLD = 20;

/** Need level at or below which mild discomfort thoughts emit. */
export const NEED_LOW_THRESHOLD = 40;

/** Need level at or above which positive satisfaction thoughts emit. */
export const NEED_HIGH_THRESHOLD = 90;

/** Baseline neutral mood score (`0..100`). */
export const BASELINE_MOOD = 50;

/** Mood score threshold at or above which the actor is Ecstatic and eligible for Inspirations. */
export const MOOD_ECSTATIC_THRESHOLD = 85;

/** Mood score threshold at or above which the actor is Happy. */
export const MOOD_HAPPY_THRESHOLD = 65;

/** Mood score threshold at or below which the actor is Stressed. */
export const MOOD_STRESSED_THRESHOLD = 35;

/** Mood score threshold at or below which the actor is Breaking and risks a Mental Break. */
export const MOOD_BREAKING_THRESHOLD = 20;

/** Mood score threshold at or below which the actor is Catatonic. */
export const MOOD_CATATONIC_THRESHOLD = 8;

/** Default duration in turns for triggered Inspirations. */
export const DEFAULT_INSPIRATION_DURATION_TURNS = 100;

/** Default duration in turns for triggered Mental Breaks. */
export const DEFAULT_MENTAL_BREAK_DURATION_TURNS = 30;

/** Neighborhood Chebyshev radius scanned for furniture, allies, and threats during needs evaluation. */
export const NEEDS_NEIGHBORHOOD_RADIUS = 4;

/** Rest recovery rate per tick when adjacent to or on a bed. */
export const NEED_REST_BED_RECOVERY = 10;

/** Shelter recovery rate per tick when indoors or roofed. */
export const NEED_SHELTER_INDOOR_RECOVERY = 4;

/** Comfort drain rate per tick in freezing or scorching temperatures. */
export const NEED_COMFORT_EXTREME_TEMP_DRAIN = 8;

/** Comfort recovery rate per tick near furniture in an ideal temperature band. */
export const NEED_COMFORT_IDEAL_FURNITURE_RECOVERY = 5;

/** Comfort recovery rate per tick near furniture outside the ideal temperature band. */
export const NEED_COMFORT_FURNITURE_RECOVERY = 2;

/** Social recovery rate per tick when near non-hostile actors. */
export const NEED_SOCIAL_ALLY_RECOVERY = 4;

/** Safety drain rate per tick when injured or threatened by nearby hostiles. */
export const NEED_SAFETY_THREAT_DRAIN = 6;

/** Safety recovery rate per tick when unthreatened. */
export const NEED_SAFETY_SAFE_RECOVERY = 3;

/** HP ratio below which an actor counts as critically injured for safety evaluation. */
export const NEED_INJURED_HP_RATIO = 0.5;

/** Thought mood delta when suffering extreme cold or scorching heat. */
export const THOUGHT_MOOD_EXTREME_TEMP = -14;

/** Thought mood delta when rest falls to critical exhaustion. */
export const THOUGHT_MOOD_EXHAUSTED = -18;

/** Thought mood delta when rest reaches high satisfaction. */
export const THOUGHT_MOOD_WELL_RESTED = 8;

/** Thought mood delta when comfort falls below low threshold. */
export const THOUGHT_MOOD_UNCOMFORTABLE = -8;

/** Neutral fallback facet value when an actor lacks an explicit temperament trait. */
export const DEFAULT_FACET_NEUTRAL = 50;

/** Aggression/cruelty facet cutoff selecting a berserk mental break. */
export const BREAK_FACET_BERSERK_THRESHOLD = 70;

/** Cowardice facet cutoff selecting a hide-in-room mental break. */
export const BREAK_FACET_HIDE_THRESHOLD = 70;

/** Aggression facet cutoff selecting a tantrum mental break. */
export const BREAK_FACET_TANTRUM_THRESHOLD = 55;

/** Bravery facet cutoff selecting an inspired valor boost. */
export const INSPIRATION_FACET_VALOR_THRESHOLD = 65;

/** Diligence/patience facet cutoff selecting an inspired craft boost. */
export const INSPIRATION_FACET_CRAFT_THRESHOLD = 60;

/** Minimum dampener multiplier applied by temperament resilience to negative mood swings. */
export const RESILIENCE_DAMPENER_MIN = 0.65;

/** Baseline dampener intercept applied before subtracting resilience scaling. */
export const RESILIENCE_DAMPENER_BASE = 1.15;

/** Resilience scaling slope dampening negative mood swings. */
export const RESILIENCE_DAMPENER_SLOPE = 0.004;

/** Multiplier converting accumulated stress into mood penalty. */
export const STRESS_MOOD_PENALTY_FACTOR = 0.2;

/** Morale bonus granted across attack, saves, and skills while ecstatic. */
export const MOOD_ECSTATIC_MORALE_BONUS = 1;

/** Morale penalty applied across attack, saves, and skills while breaking or catatonic. */
export const MOOD_BREAKING_MORALE_PENALTY = -2;

/** Canonical semantic role keys resolved through `rules.psychology.facetBindings`. */
export enum FacetBindingKey {
  BreakBerserk = 'break_berserk',
  BreakHide = 'break_hide',
  BreakTantrum = 'break_tantrum',
  InspirationValor = 'inspiration_valor',
  InspirationCraft = 'inspiration_craft',
  Resilience = 'resilience',
  TradeGreed = 'trade_greed',
  TradeGenerosity = 'trade_generosity',
  IntimidationResist = 'intimidation_resist',
  PersuasionResist = 'persuasion_resist',
  TalkPatience = 'talk_patience'
}

/** Canonical semantic deed tags emitted by gameplay events for `CoreValueViolated` evaluation. */
export enum DeedTag {
  Harm = 'harm',
  Violence = 'violence',
  Kill = 'kill',
  Conflict = 'conflict',
  Assault = 'assault',
  Humiliation = 'humiliation',
  Theft = 'theft',
  PropertyLoss = 'property_loss',
  NearDeath = 'near_death',
  Starvation = 'starvation',
  Betrayal = 'betrayal',
  Sacrilege = 'sacrilege',
  Coercion = 'coercion',
  Authority = 'authority'
}

/** Canonical built-in situational thought slot keys resolved through `rules.psychology.thoughtDefinitions`. */
export enum ThoughtSlot {
  FreezingCold = 'freezing_cold',
  SwelteringHeat = 'sweltering_heat',
  Exhausted = 'exhausted',
  WellRested = 'well_rested',
  Uncomfortable = 'uncomfortable',
  CraftedItem = 'crafted_item',
  SiteRaided = 'site_raided',
  SiteBurned = 'site_burned',
  Harmed = 'harmed_in_combat',
  DefeatedFoe = 'defeated_foe',
  Kicked = 'kicked_indignity',
  HitByFriendlyFire = 'hit_by_friendly_fire',
  WitnessedKinHarmed = 'witnessed_kin_harmed',
  WitnessedTabooDeed = 'witnessed_taboo_deed',
  WitnessedVirtuousDeed = 'witnessed_virtuous_deed',
  Blackmailed = 'blackmailed',
  SecretExposed = 'secret_exposed'
}

/** Canonical recovery driver identifiers evaluated by `processActorNeedsTick`. */
export enum NeedRecoveryDriver {
  HungerSync = 'hunger_sync',
  NearbyTagRecovery = 'nearby_tag_recovery',
  OverheadShelter = 'overhead_shelter',
  TemperatureBandFurniture = 'temperature_band_furniture',
  NearbyAlly = 'nearby_ally',
  SafetyThreatOrHp = 'safety_threat_or_hp',
  FlatDecay = 'flat_decay'
}

/** Threshold comparison operators for declarative need thought triggers. */
export enum NeedTriggerComparison {
  Lte = 'lte',
  Gte = 'gte'
}

/** Canonical behavioral execution modes for open `JobTypeDefinition` entries. */
export enum JobBehaviorMode {
  Designation = 'designation',
  Haul = 'haul',
  Craft = 'craft',
  Leisure = 'leisure'
}

/** Canonical spatial target modes for open `JobTypeDefinition` entries. */
export enum JobTargetMode {
  Tile = 'tile',
  Entity = 'entity',
  Workshop = 'workshop'
}

/** Canonical validation rule modes for spatial designations. */
export enum DesignationValidationMode {
  MineableTile = 'mineable_tile',
  BlueprintNonSolid = 'blueprint_non_solid',
  TileTagsAny = 'tile_tags_any',
  EntityComponent = 'entity_component',
  AlwaysTrue = 'always_true'
}

/** Layered precedence tiers for deterministic `PreferencePoolDefinition` evaluation. */
export enum PreferencePoolLayer {
  Species = 'species',
  Culture = 'culture',
  Individual = 'individual',
  Composite = 'composite'
}

/** Candidate roll kinds inside a `PreferencePoolDefinition`. */
export enum PreferenceCandidateKind {
  Affinity = 'affinity',
  Taboo = 'taboo',
  Attraction = 'attraction',
  ExcludedAttraction = 'excluded_attraction'
}

/** Per-campaign crafting work-step rounding modes (`rules.workRate.stepRoundingMode`). */
export enum WorkRateRoundingMode {
  Fractional2dp = 'fractional_2dp',
  Floor = 'floor',
  Round = 'round',
  Ceil = 'ceil'
}

/** Built-in verbs referenced by psychology, social contest, and labor orchestration. */
export enum PsychologyVerb {
  Kick = 'kick',
  Eat = 'eat',
  Craft = 'craft',
  Intimidate = 'intimidate',
  Persuade = 'persuade',
  Pray = 'pray',
  Mine = 'mine',
  Chop = 'chop',
  Build = 'build',
  Harvest = 'harvest'
}

/** Canonical built-in physiological and psychological need identifiers. */
export enum CanonicalNeedKey {
  Rest = 'rest',
  Nourishment = 'nourishment',
  Shelter = 'shelter',
  Comfort = 'comfort',
  Social = 'social',
  Safety = 'safety'
}

/** Canonical mood tier classifications derived from aggregated actor mood (`0..100`). */
export enum CanonicalMoodTier {
  Ecstatic = 'ecstatic',
  Happy = 'happy',
  Content = 'content',
  Stressed = 'stressed',
  Breaking = 'breaking',
  Catatonic = 'catatonic'
}

/** Canonical positive inspiration states triggered at high mood. */
export enum CanonicalInspirationKind {
  WorkFrenzy = 'work_frenzy',
  InspiredCraft = 'inspired_craft',
  InspiredValor = 'inspired_valor'
}

/** Canonical emergent mental break states triggered when mood collapses. */
export enum CanonicalMentalBreakKind {
  DazeWander = 'daze_wander',
  HideInRoom = 'hide_in_room',
  Tantrum = 'tantrum',
  Berserk = 'berserk'
}

/** Canonical directed relationship axis keys read by social and trade systems. */
export enum RelationshipAxisKey {
  Loyalty = 'loyalty',
  Fear = 'fear',
  Respect = 'respect',
  Debt = 'debt',
  Resentment = 'resentment',
  Affection = 'affection',
  Attraction = 'attraction'
}

/** Default fallback maximum satiation when `rules.hunger.maxSatiation` is unset or zero. */
export const DEFAULT_MAX_SATIATION = 1000;

/** Canonical tag prefix for labor job passion affinities (`job:<id>`). */
export const TAG_PREFIX_JOB = 'job:' as const;

/** Canonical tag prefix for actor leisure hobbies (`hobby:<id>`). */
export const TAG_PREFIX_HOBBY = 'hobby:' as const;

/** Canonical tag prefix for creature type semantic tags (`type:<creatureType>`). */
export const TAG_PREFIX_CREATURE_TYPE = 'type:' as const;

/** Canonical tag prefix for workshop station tags (`workshop:<id>`). */
export const TAG_PREFIX_WORKSHOP = 'workshop:' as const;

/** Canonical semantic tag identifying sleepable bed furniture. */
export const TAG_FURNITURE_BED = 'furniture:bed' as const;

/** Canonical semantic tag identifying solid impassable entities. */
export const TAG_SOLID = 'solid' as const;

/** Canonical semantic tag identifying mineable terrain tiles. */
export const TAG_MINEABLE = 'mineable' as const;

/** Canonical semantic tag identifying edible consumable items. */
export const TAG_EDIBLE = 'edible' as const;

/** Canonical consumable effect type identifier that restores hunger/nourishment. */
export const EFFECT_TYPE_SATIATE = 'satiate' as const;

/** Canonical template ID representing the player actor. */
export const PLAYER_TEMPLATE_ID = 'player' as const;

/** Canonical fallback job type ID for workshop crafting. */
export const CANONICAL_CRAFTING_JOB_ID = 'crafting' as const;

/** Minimum clamped default stress delta derived from a thought's mood delta. */
export const THOUGHT_DEFAULT_STRESS_MIN = -25;

/** Maximum clamped default stress delta derived from a thought's mood delta. */
export const THOUGHT_DEFAULT_STRESS_MAX = 25;

/** Divisor converting a thought's mood delta into its default stress delta when omitted. */
export const THOUGHT_MOOD_TO_STRESS_DIVISOR = 2;

/** Canonical declarative thought slot key for freezing temperature discomfort. */
export const THOUGHT_SLOT_FREEZING_COLD = ThoughtSlot.FreezingCold;

/** Canonical declarative thought slot key for scorching heat discomfort. */
export const THOUGHT_SLOT_SWELTERING_HEAT = ThoughtSlot.SwelteringHeat;

/** Canonical declarative thought slot key for critical exhaustion. */
export const THOUGHT_SLOT_EXHAUSTED = ThoughtSlot.Exhausted;

/** Canonical declarative thought slot key for high rest satisfaction. */
export const THOUGHT_SLOT_WELL_RESTED = ThoughtSlot.WellRested;

/** Canonical declarative thought slot key for low comfort surroundings. */
export const THOUGHT_SLOT_UNCOMFORTABLE = ThoughtSlot.Uncomfortable;

/** Canonical declarative thought slot key for workshop item crafting satisfaction. */
export const THOUGHT_SLOT_CRAFTED_ITEM = ThoughtSlot.CraftedItem;

/** Canonical declarative thought slot key for survivors of raided macro sites. */
export const THOUGHT_SLOT_SITE_RAIDED = ThoughtSlot.SiteRaided;

/** Canonical declarative thought slot key for survivors of burned macro sites. */
export const THOUGHT_SLOT_SITE_BURNED = ThoughtSlot.SiteBurned;

/** Default duration in turns for medium-lived need-driven thoughts. */
export const THOUGHT_DURATION_MEDIUM = 60;

/** Default mood boost granted upon finishing a workshop crafting bill. */
export const THOUGHT_MOOD_CRAFTED_ITEM = 6;

/** Default duration in turns for workshop crafting satisfaction thoughts. */
export const THOUGHT_DURATION_CRAFTED_ITEM = 40;

/** Default maximum stacks allowed for workshop crafting thoughts. */
export const THOUGHT_MAX_STACKS_CRAFTED_ITEM = 2;

/** Default mood delta inflicted on traumatized survivors of a burned macro site. */
export const THOUGHT_MOOD_SITE_BURNED = -22;

/** Default mood delta inflicted on traumatized survivors of a raided macro site. */
export const THOUGHT_MOOD_SITE_RAIDED = -14;

/** Default duration in turns for macro-world site raid/burn trauma thoughts. */
export const THOUGHT_DURATION_SITE_TRAUMA = 120;

/** Default maximum stacks allowed for macro-world site raid/burn trauma thoughts. */
export const THOUGHT_MAX_STACKS_SITE_TRAUMA = 2;

/** Canonical declarative thought slot key for taking significant combat harm. */
export const THOUGHT_SLOT_HARMED = ThoughtSlot.Harmed;

/** Canonical declarative thought slot key for defeating a hostile foe. */
export const THOUGHT_SLOT_DEFEATED_FOE = ThoughtSlot.DefeatedFoe;

/** Canonical declarative thought slot key for suffering a humiliating kick/assault. */
export const THOUGHT_SLOT_KICKED = ThoughtSlot.Kicked;

/** Default mood delta when harmed significantly in combat. */
export const THOUGHT_MOOD_HARMED = -10;

/** Default mood boost when defeating a foe in combat. */
export const THOUGHT_MOOD_DEFEATED_FOE = 6;

/** Default mood delta when kicked in an indignity assault. */
export const THOUGHT_MOOD_KICKED = -12;

/** Default duration in turns for combat/indignity personality event thoughts. */
export const THOUGHT_DURATION_EVENT = 40;

/** Default duration in turns for defeating a foe. */
export const THOUGHT_DURATION_VICTORY = 30;

/** Default maximum stacks allowed for combat/event personality thoughts. */
export const THOUGHT_MAX_STACKS_EVENT = 2;

/** Minimum combat damage amount required to trigger a combat-harm personality deed thought. */
export const PERSONALITY_DAMAGE_MIN_THRESHOLD = 5;

/** Stress relief delta applied when an actor defeats a hostile foe. */
export const PERSONALITY_DEFEAT_FOE_STRESS_DELTA = -5;

/** Stress gain applied when an actor suffers a humiliating kick assault. */
export const PERSONALITY_KICK_STRESS_DELTA = 15;

/** Divisor converting an actor's talk-patience facet into bonus conversation turns. */
export const PATIENCE_FACET_DIVISOR = 20;

/** Baseline minimum conversation patience turns before facet scaling. */
export const PATIENCE_THRESHOLD_BASE = 2;

/** Baseline player score in personality-weighted social contests. */
export const SOCIAL_CONTEST_BASE_POWER = 50;

/** Multiplier converting a positive relationship axis (fear/respect) into social contest power. */
export const SOCIAL_AXIS_POWER_WEIGHT = 0.5;

/** Neutral baseline score for NPC rumor/secret sharing willingness. */
export const SOCIAL_WILLINGNESS_BASELINE = 50;

/** Multiplier applied to loyalty when computing NPC rumor sharing willingness. */
export const SOCIAL_WILLINGNESS_LOYALTY_WEIGHT = 0.5;

/** Multiplier applied to fear when computing NPC rumor sharing willingness. */
export const SOCIAL_WILLINGNESS_FEAR_WEIGHT = 0.25;

/** Default fast need decay rate per evaluation interval (rest, nourishment). */
export const NEED_FAST_DECAY_PER_INTERVAL = 2;

/** Default standard need decay rate per evaluation interval (shelter, comfort, social, safety). */
export const NEED_STANDARD_DECAY_PER_INTERVAL = 1;

/** Default Chebyshev radius for adjacent furniture recovery (e.g. beds). */
export const NEED_ADJACENT_PROXIMITY_RADIUS = 1;

/** Default numeric priority assigned to new spatial tile designations. */
export const DEFAULT_DESIGNATION_PRIORITY = 2;

/** Minimum clamped intrinsic tag affinity weight in `PreferencesComponent`. */
export const PREFERENCE_MIN_AFFINITY = -100;

/** Maximum clamped intrinsic tag affinity weight in `PreferencesComponent`. */
export const PREFERENCE_MAX_AFFINITY = 100;

/** Default inclusive minimum rolled affinity weight when a candidate omits `weightRange`. */
export const PREFERENCE_DEFAULT_ROLL_MIN = 20;

/** Default inclusive maximum rolled affinity weight when a candidate omits `weightRange`. */
export const PREFERENCE_DEFAULT_ROLL_MAX = 60;

/** Weight scaling factor for matching hobby affinity in focus work-rate calculations. */
export const HOBBY_AFFINITY_WEIGHT_FACTOR = 0.5;

/** Decimal precision places retained on returned focus work-rate multipliers. */
export const WORK_RATE_MULTIPLIER_DECIMALS = 4;

/** Default situational thought descriptor used when `rules.psychology.thoughtDefinitions` omits a slot. */
export interface DefaultThoughtDescriptor {
  readonly thoughtId: string;
  readonly moodDelta: number;
  readonly durationTurns: number;
  readonly maxStacks?: number | undefined;
}

const THOUGHT_MOOD_WITNESSED_KIN_HARMED = -25;
const THOUGHT_DURATION_WITNESSED_KIN_HARMED = 600;
const THOUGHT_MOOD_WITNESSED_TABOO = -12;
const THOUGHT_DURATION_WITNESSED_TABOO = 300;
const THOUGHT_MOOD_WITNESSED_VIRTUE = 10;
const THOUGHT_DURATION_WITNESSED_VIRTUE = 250;
const THOUGHT_MOOD_BLACKMAILED = -18;
const THOUGHT_DURATION_BLACKMAILED = 600;
const THOUGHT_MOOD_SECRET_EXPOSED = -22;
const THOUGHT_DURATION_SECRET_EXPOSED = 800;

/** Fallback declarative thought definitions used when a campaign omits `rules.psychology.thoughtDefinitions` overrides. */
export const DEFAULT_THOUGHT_DEFINITIONS: Readonly<Record<string, DefaultThoughtDescriptor>> = {
  [ThoughtSlot.FreezingCold]: {
    thoughtId: ThoughtSlot.FreezingCold,
    moodDelta: THOUGHT_MOOD_EXTREME_TEMP,
    durationTurns: THOUGHT_DURATION_MEDIUM
  },
  [ThoughtSlot.SwelteringHeat]: {
    thoughtId: ThoughtSlot.SwelteringHeat,
    moodDelta: THOUGHT_MOOD_EXTREME_TEMP,
    durationTurns: THOUGHT_DURATION_MEDIUM
  },
  [ThoughtSlot.Exhausted]: {
    thoughtId: ThoughtSlot.Exhausted,
    moodDelta: THOUGHT_MOOD_EXHAUSTED,
    durationTurns: THOUGHT_DURATION_MEDIUM
  },
  [ThoughtSlot.WellRested]: {
    thoughtId: ThoughtSlot.WellRested,
    moodDelta: THOUGHT_MOOD_WELL_RESTED,
    durationTurns: THOUGHT_DURATION_MEDIUM
  },
  [ThoughtSlot.Uncomfortable]: {
    thoughtId: ThoughtSlot.Uncomfortable,
    moodDelta: THOUGHT_MOOD_UNCOMFORTABLE,
    durationTurns: THOUGHT_DURATION_MEDIUM
  },
  [ThoughtSlot.CraftedItem]: {
    thoughtId: ThoughtSlot.CraftedItem,
    moodDelta: THOUGHT_MOOD_CRAFTED_ITEM,
    durationTurns: THOUGHT_DURATION_CRAFTED_ITEM,
    maxStacks: THOUGHT_MAX_STACKS_CRAFTED_ITEM
  },
  [ThoughtSlot.SiteRaided]: {
    thoughtId: 'site_raid_trauma',
    moodDelta: THOUGHT_MOOD_SITE_RAIDED,
    durationTurns: THOUGHT_DURATION_SITE_TRAUMA,
    maxStacks: THOUGHT_MAX_STACKS_SITE_TRAUMA
  },
  [ThoughtSlot.SiteBurned]: {
    thoughtId: 'site_raid_trauma',
    moodDelta: THOUGHT_MOOD_SITE_BURNED,
    durationTurns: THOUGHT_DURATION_SITE_TRAUMA,
    maxStacks: THOUGHT_MAX_STACKS_SITE_TRAUMA
  },
  [ThoughtSlot.Harmed]: {
    thoughtId: ThoughtSlot.Harmed,
    moodDelta: THOUGHT_MOOD_HARMED,
    durationTurns: THOUGHT_DURATION_EVENT,
    maxStacks: THOUGHT_MAX_STACKS_EVENT
  },
  [ThoughtSlot.DefeatedFoe]: {
    thoughtId: ThoughtSlot.DefeatedFoe,
    moodDelta: THOUGHT_MOOD_DEFEATED_FOE,
    durationTurns: THOUGHT_DURATION_VICTORY,
    maxStacks: THOUGHT_MAX_STACKS_EVENT
  },
  [ThoughtSlot.Kicked]: {
    thoughtId: ThoughtSlot.Kicked,
    moodDelta: THOUGHT_MOOD_KICKED,
    durationTurns: THOUGHT_DURATION_EVENT,
    maxStacks: THOUGHT_MAX_STACKS_EVENT
  },
  [ThoughtSlot.HitByFriendlyFire]: {
    thoughtId: ThoughtSlot.HitByFriendlyFire,
    moodDelta: FF_THOUGHT_MOOD_DELTA,
    durationTurns: FF_THOUGHT_DURATION_TURNS,
    maxStacks: FF_THOUGHT_MAX_STACKS
  },
  [ThoughtSlot.WitnessedKinHarmed]: {
    thoughtId: ThoughtSlot.WitnessedKinHarmed,
    moodDelta: THOUGHT_MOOD_WITNESSED_KIN_HARMED,
    durationTurns: THOUGHT_DURATION_WITNESSED_KIN_HARMED,
    maxStacks: THOUGHT_MAX_STACKS_EVENT
  },
  [ThoughtSlot.WitnessedTabooDeed]: {
    thoughtId: ThoughtSlot.WitnessedTabooDeed,
    moodDelta: THOUGHT_MOOD_WITNESSED_TABOO,
    durationTurns: THOUGHT_DURATION_WITNESSED_TABOO,
    maxStacks: THOUGHT_MAX_STACKS_EVENT
  },
  [ThoughtSlot.WitnessedVirtuousDeed]: {
    thoughtId: ThoughtSlot.WitnessedVirtuousDeed,
    moodDelta: THOUGHT_MOOD_WITNESSED_VIRTUE,
    durationTurns: THOUGHT_DURATION_WITNESSED_VIRTUE,
    maxStacks: THOUGHT_MAX_STACKS_EVENT
  },
  [ThoughtSlot.Blackmailed]: {
    thoughtId: ThoughtSlot.Blackmailed,
    moodDelta: THOUGHT_MOOD_BLACKMAILED,
    durationTurns: THOUGHT_DURATION_BLACKMAILED,
    maxStacks: THOUGHT_MAX_STACKS_EVENT
  },
  [ThoughtSlot.SecretExposed]: {
    thoughtId: ThoughtSlot.SecretExposed,
    moodDelta: THOUGHT_MOOD_SECRET_EXPOSED,
    durationTurns: THOUGHT_DURATION_SECRET_EXPOSED,
    maxStacks: THOUGHT_MAX_STACKS_EVENT
  }
};

/** Ordered fallback facet key resolution bindings used when `rules.psychology.facetBindings` omits a semantic role. */
export const DEFAULT_FACET_BINDINGS: Readonly<Record<FacetBindingKey, ReadonlyArray<string>>> = {
  [FacetBindingKey.BreakBerserk]: ['aggression', 'cruelty'],
  [FacetBindingKey.BreakHide]: ['cowardice'],
  [FacetBindingKey.BreakTantrum]: ['aggression', 'cruelty'],
  [FacetBindingKey.InspirationValor]: ['bravery', 'courage', 'ambition'],
  [FacetBindingKey.InspirationCraft]: ['diligence', 'patience', 'greed'],
  [FacetBindingKey.Resilience]: ['resilience', 'loyalty'],
  [FacetBindingKey.TradeGreed]: ['greed', 'greedy'],
  [FacetBindingKey.TradeGenerosity]: ['generosity', 'generous'],
  [FacetBindingKey.IntimidationResist]: ['bravery', 'courage'],
  [FacetBindingKey.PersuasionResist]: ['loyalty', 'valor', 'cooperation'],
  [FacetBindingKey.TalkPatience]: ['patience', 'generosity', 'cooperation', 'loyalty']
};

/** Ordered fallback core value to semantic deed tag bindings used when `rules.psychology.valueTagBindings` is omitted. */
export const DEFAULT_VALUE_TAG_BINDINGS: Readonly<Record<string, ReadonlyArray<string>>> = {
  peace: [
    DeedTag.Harm,
    DeedTag.Violence,
    DeedTag.Kill,
    DeedTag.Assault,
    'act:assault',
    'act:murder',
    'act:attack_nonhostile',
    'act:kill_nonhostile',
    'act:harm_innocent'
  ],
  benevolence: [
    DeedTag.Harm,
    'cruelty',
    DeedTag.Assault,
    DeedTag.Humiliation,
    'act:murder',
    'act:harm_innocent',
    'act:blackmail'
  ],
  wealth: [DeedTag.Theft, DeedTag.PropertyLoss, 'act:theft'],
  survival: [DeedTag.NearDeath, DeedTag.Starvation],
  honor: [
    DeedTag.Humiliation,
    DeedTag.Betrayal,
    'act:oath_breach',
    'act:exclusivity_breach',
    'act:infidelity',
    'act:blackmail'
  ],
  tradition: [DeedTag.Sacrilege, DeedTag.Humiliation, 'act:desecration', 'act:oath_breach'],
  spirituality: [DeedTag.Sacrilege, 'act:desecration']
};

/** Fallback social contest trait bonuses keyed by apply verb when `rules.psychology.socialTraitModifiers` is omitted. */
export const DEFAULT_SOCIAL_TRAIT_MODIFIERS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  [PsychologyVerb.Intimidate]: { fearsome: 20 },
  [PsychologyVerb.Persuade]: { charismatic: 20 }
};

/** Minimum absolute stress impact required for a deed to evaluate `CoreValueViolated` warnings. */
export const CORE_VALUE_VIOLATION_MIN_STRESS = 6;
