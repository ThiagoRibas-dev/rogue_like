import type { MacroBiomeKind, MacroSeason, MacroSiteStatus, MacroWeatherKind } from '../types/macro_world.types.ts';

/** Canonical trophic role identifiers for regional Ring-2 wildlife ecology rules. */
export enum WildTrophicRoleKind {
  Prey = 'prey',
  Predator = 'predator',
  Scavenger = 'scavenger'
}

/** Canonical machine-readable rejection codes when a merchant declines player item buyback. */
export enum MerchantBuybackRejectionReason {
  ExceedsGpLimit = 'exceeds_gp_limit',
  InsufficientReadyCash = 'insufficient_ready_cash',
  ContrabandRefused = 'contraband_refused'
}

/** Canonical fallback biological cohort stage identifiers when no explicit species table is loaded. */
export enum FallbackCohortStageId {
  Juvenile = 'juvenile',
  Adult = 'adult'
}

/** Canonical seasonal phase identifiers for the Ring-2 macro calendar. */
export enum MacroSeasonKind {
  Spring = 'spring',
  Summer = 'summer',
  Autumn = 'autumn',
  Winter = 'winter'
}

/** Canonical macro-world settlement status identifiers. */
export enum MacroSiteStatusKind {
  Intact = 'intact',
  Besieged = 'besieged',
  Raided = 'raided',
  Burned = 'burned',
  Ruined = 'ruined',
  Abandoned = 'abandoned'
}

/** Canonical continental biome identifiers used in Ring-2 worldgen and regional ecology. */
export enum MacroBiomeId {
  Ocean = 'ocean',
  Coast = 'coast',
  Plains = 'plains',
  Forest = 'forest',
  Hills = 'hills',
  Mountain = 'mountain',
  Desert = 'desert',
  Tundra = 'tundra',
  Swamp = 'swamp'
}

/** Canonical item tags sensitive to settlement food scarcity multipliers. */
export enum SettlementFoodScarcityTag {
  Food = 'food',
  Consumable = 'consumable',
  Ration = 'ration'
}

/** Canonical default item/template tags used when materializing traveling caravan merchants. */
export enum CaravanDefaultTag {
  Valuable = 'valuable',
  Weapon = 'weapon',
  Consumable = 'consumable',
  Merchant = 'merchant'
}

/** Canonical machine-readable reasons why a promoted cohort NPC cannot be demoted back to Ring 2. */
export enum DemotionBlockReason {
  Player = 'player',
  Persistent = 'persistent',
  ControlledCompanion = 'controlled_companion',
  Nemesis = 'nemesis',
  PlayerHousehold = 'player_household',
  QuestParticipant = 'quest_participant',
  PlayerBonded = 'player_bonded',
  MissingCohortOrigin = 'missing_cohort_origin'
}

/** Canonical campaign manifest capability feature flags surfaced on the campaign select menu. */
export enum CampaignFeatureFlag {
  LifeSim = 'lifeSim',
  Schedules = 'schedules',
  Ecology = 'ecology'
}

/** Human-readable UI badge labels keyed by {@link CampaignFeatureFlag}. */
export const CAMPAIGN_FEATURE_LABELS: Readonly<Record<CampaignFeatureFlag, string>> = {
  [CampaignFeatureFlag.LifeSim]: 'Life-Sim',
  [CampaignFeatureFlag.Schedules]: 'Schedules',
  [CampaignFeatureFlag.Ecology]: 'Ecology'
};

/** Ordered list of campaign feature flags rendered as menu badges when enabled. */
export const CAMPAIGN_FEATURE_ORDER: ReadonlyArray<CampaignFeatureFlag> = [
  CampaignFeatureFlag.LifeSim,
  CampaignFeatureFlag.Schedules,
  CampaignFeatureFlag.Ecology
];

/** Default coarse continental map width in macro regions. */
export const DEFAULT_MACRO_WORLD_WIDTH = 32;

/** Default coarse continental map height in macro regions. */
export const DEFAULT_MACRO_WORLD_HEIGHT = 32;

/** Default number of years simulated during offline Legends worldgen. */
export const DEFAULT_LEGENDS_HISTORY_YEARS = 150;

/** Default number of named sites seeded across the continent. */
export const DEFAULT_MACRO_SITE_COUNT = 12;

/** Default world turns between Ring 2 macro-world tick dispatches. */
export const DEFAULT_MACRO_TICK_INTERVAL_TURNS = 100;

/** Default seconds per global turn used when campaign `rules.worldClock` is omitted. */
export const DEFAULT_MACRO_SECONDS_PER_TURN = 60;

/** Default hours per calendar day used when campaign `rules.worldClock` is omitted. */
export const DEFAULT_MACRO_HOURS_PER_DAY = 24;

/** Canonical synthetic rule identifier for Ring 2 macro-world rumors injected into gossip queues. */
export const MACRO_WORLD_RUMOR_RULE_ID = 'macro_world_rumor';

/** Default turn delay before a Ring 2 macro-world rumor reaches eligible NPC gossip pools. */
export const MACRO_WORLD_RUMOR_DELAY_TURNS = 5;

/** Deterministic seed offset separating macro continent generation from local chunks. */
export const DEFAULT_WORLDGEN_SEED_OFFSET = 48185;

/** Number of in-game days per seasonal calendar quarter. */
export const DAYS_PER_SEASON = 30;

/** Number of seasons per full calendar year. */
export const SEASONS_PER_YEAR = 4;

/** Ordered seasonal calendar cycle. */
export const MACRO_SEASONS: ReadonlyArray<MacroSeason> = [
  MacroSeasonKind.Spring,
  MacroSeasonKind.Summer,
  MacroSeasonKind.Autumn,
  MacroSeasonKind.Winter
];

/** Canonical tuple of all supported regional macro weather front kinds. */
export const MACRO_WEATHER_KINDS = [
  'clear',
  'rain',
  'storm',
  'heatwave',
  'fog',
  'drought',
  'blizzard'
] as const satisfies readonly [MacroWeatherKind, ...MacroWeatherKind[]];

/** Maximum simultaneous active trade caravans on the continent. */
export const MAX_MACRO_CARAVANS = 12;

/** Maximum simultaneous roaming faction armies/warbands. */
export const MAX_MACRO_ARMIES = 10;

/** Maximum active traveling regional weather fronts. */
export const MAX_WEATHER_FRONTS = 4;

/** Maximum historical events retained in `LegendsArchive.events`. */
export const MAX_MACRO_EVENT_ARCHIVE = 500;

/** Maximum materialized delta IDs retained for idempotent site stamping. */
export const MAX_MATERIALIZED_DELTA_IDS = 1000;

/** Maximum pending site deltas retained in `MacroWorldState.pendingSiteDeltas`. */
export const MAX_PENDING_SITE_DELTAS = 160;

/** Maximum surviving living historical legends promoted into `persistentEntities` at Turn 1. */
export const MAX_SEEDED_LIVING_LEGENDS = 6;

/** Maximum historical figures generated/tracked in offline Legends worldgen. */
export const MAX_WORLD_HISTORICAL_FIGURES = 48;

/** Maximum unique historical artifacts forged across offline history. */
export const MAX_WORLD_ARTIFACTS = 18;

/** Maximum settlement prosperity rating. */
export const MAX_SITE_PROSPERITY = 100;

/** Minimum settlement prosperity rating. */
export const MIN_SITE_PROSPERITY = 0;

/** Maximum chunk offset radius around streaming origin `(0, 0)` where showcase sites anchor. */
export const STREAMING_OVERWORLD_SITE_SPAN_CHUNKS = 8;

/** Local ember temperature increase (°C) stamped on recently burned sites. */
export const BURNT_SITE_EMBER_TEMP_DELTA_C = 60;

/** Default spatial radius (in macro cells) covered by a single weather front. */
export const WEATHER_FRONT_BASE_RADIUS_CELLS = 5;

/** Normalized continental sea level elevation threshold (`0..1`). */
export const CONTINENT_SEA_LEVEL = 0.34;

/** Normalized coastal threshold (`0..1`). */
export const CONTINENT_COAST_MAX_ELEV = 0.4;

/** Normalized hill elevation threshold (`0..1`). */
export const CONTINENT_HILL_MIN_ELEV = 0.65;

/** Normalized mountain elevation threshold (`0..1`). */
export const CONTINENT_MOUNTAIN_MIN_ELEV = 0.78;

/** Number of years per generated era span during Legends worldgen. */
export const YEARS_PER_LEGENDS_ERA = 50;

/** Default prosperity restored when a friendly caravan completes delivery. */
export const CARAVAN_DELIVERY_PROSPERITY_GAIN = 6;

/** Initial food stock assigned to newly synthesized continental settlements. */
export const SITE_INITIAL_FOOD_STOCK = 75;

/** Minimum Chebyshev separation (in continent cells) enforced between initial sites. */
export const SITE_MIN_SEPARATION_CELLS = 3;

/** Maximum number of mountain/hill peaks carved into continental rivers. */
export const CONTINENT_PEAK_RIVER_COUNT = 4;

/** Initial duration (in Ring 2 ticks) of the starting weather front. */
export const WEATHER_INITIAL_DURATION_TICKS = 8;

/** Minimum food stock threshold allowing an intact site's prosperity to grow. */
export const SITE_FOOD_GROWTH_THRESHOLD = 40;

/** Minimum food stock clamp for settlements. */
export const SITE_MIN_FOOD_STOCK = 10;

/** Maximum food stock clamp for settlements. */
export const SITE_MAX_FOOD_STOCK = 100;

/** Seasonal food stock change per macro tick during winter. */
export const SITE_WINTER_FOOD_DELTA = -2;

/** Seasonal food stock change per macro tick outside winter. */
export const SITE_MILD_FOOD_DELTA = 2;

/** Maximum settlement garrison size. */
export const SITE_MAX_GARRISON = 60;

/** Per-tick probability an intact settlement recruits an extra garrison guard. */
export const SITE_GARRISON_REGEN_CHANCE = 0.25;

/** Per-tick probability a raided/burned settlement rebuilds back to intact status. */
export const SITE_REBUILD_CHANCE = 0.14;

/** Minimum prosperity floor applied when a site is rebuilt. */
export const SITE_REBUILD_MIN_PROSPERITY = 20;

/** Garrison reinforcement added when a settlement rebuilds. */
export const SITE_REBUILD_GARRISON_BONUS = 6;

/** Minimum garrison floor applied when a settlement rebuilds. */
export const SITE_REBUILD_MIN_GARRISON = 12;

/** Per-tick probability of dispatching a new overland merchant caravan. */
export const CARAVAN_SPAWN_CHANCE = 0.55;

/** Base escort strength of a newly dispatched merchant caravan. */
export const CARAVAN_BASE_ESCORT_STRENGTH = 10;

/** Divisor converting site prosperity into bonus caravan escort strength. */
export const CARAVAN_ESCORT_PROSPERITY_DIVISOR = 15;

/** Base trade goods valuation of a newly dispatched caravan. */
export const CARAVAN_BASE_GOODS_VALUE = 40;

/** Prosperity multiplier added to caravan goods valuation. */
export const CARAVAN_GOODS_PROSPERITY_MULT = 0.8;

/** Food stock delivered when a merchant caravan arrives safely. */
export const CARAVAN_DELIVERY_FOOD_GAIN = 8;

/** Per-tick probability of dispatching a faction patrol or raider warband. */
export const ARMY_SPAWN_CHANCE = 0.4;

/** Minimum garrison required to muster an outbound army or raid. */
export const ARMY_ORIGIN_MIN_GARRISON = 10;

/** Minimum strength of a spawned macro army/warband. */
export const ARMY_BASE_STRENGTH = 16;

/** Random additional strength span for spawned macro armies/warbands. */
export const ARMY_STRENGTH_RANGE = 24;

/** Random combat roll span added to an attacking army's strength. */
export const ARMY_ATTACK_ROLL_RANGE = 16;

/** Random combat roll span added to a defending site's garrison. */
export const ARMY_DEFENSE_ROLL_RANGE = 14;

/** Attack-over-defense margin required for a raid to torch a settlement (`burned`). */
export const ARMY_SEVERE_BURN_MARGIN = 12;

/** Prosperity lost when a site is burned by raiders. */
export const SITE_BURN_PROSPERITY_LOSS = 32;

/** Prosperity lost when a site is raided without burning. */
export const SITE_RAID_PROSPERITY_LOSS = 18;

/** Remaining garrison multiplier after a successful raid. */
export const SITE_RAID_GARRISON_RATIO = 0.45;

/** Minimum surviving garrison clamp after a raid. */
export const SITE_RAID_MIN_GARRISON = 4;

/** Remaining population multiplier after a successful raid. */
export const SITE_RAID_POP_RATIO = 0.75;

/** Minimum surviving population clamp after a raid. */
export const SITE_RAID_MIN_POP = 10;

/** Director encounter budget modifier injected when a bound macro site is raided. */
export const SITE_RAID_AREA_BUDGET_MODIFIER = 10;

/** Per-tick probability of spawning a new seasonal weather front when below capacity. */
export const WEATHER_FRONT_SPAWN_CHANCE = 0.45;

/** Minimum active duration (in Ring 2 ticks) for newly spawned weather fronts. */
export const WEATHER_FRONT_MIN_TICKS = 4;

/** Additional random duration span (in Ring 2 ticks) for newly spawned weather fronts. */
export const WEATHER_FRONT_EXTRA_TICKS = 8;

/** Additional random radius span (in continent cells) for newly spawned weather fronts. */
export const WEATHER_FRONT_EXTRA_RADIUS = 3;

/** Annual probability of spawning a new historical figure during Legends worldgen. */
export const LEGENDS_FIGURE_SPAWN_CHANCE = 0.35;

/** Minimum age in years before a historical figure risks natural passing. */
export const LEGENDS_ELDER_AGE_YEARS = 72;

/** Annual probability an elder historical figure passes away naturally. */
export const LEGENDS_ELDER_DEATH_CHANCE = 0.15;

/** Annual probability of forging a new legendary historical artifact. */
export const LEGENDS_ARTIFACT_FORGE_CHANCE = 0.18;

/** Annual probability of a historical figure clash or site raid during Legends worldgen. */
export const LEGENDS_CONFLICT_CHANCE = 0.28;

/** Probability a local defender clashes directly with the raiding force during a conflict. */
export const LEGENDS_DEFENDER_CLASH_CHANCE = 0.55;

/** Probability a clashing defender is slain rather than scarred. */
export const LEGENDS_DEFENDER_SLAIN_CHANCE = 0.35;

/** Probability two surviving clashing figures record a mutual historical rivalry. */
export const LEGENDS_RIVALRY_CHANCE = 0.4;

/** Probability an intact site falls or burns during an annual Legends conflict. */
export const LEGENDS_SITE_STRIKE_CHANCE = 0.25;

/** Probability a struck site collapses into ancient ruin instead of temporary burning. */
export const LEGENDS_SITE_DESTROY_CHANCE = 0.38;

/** Base Player Interaction Score seeded on promoted historical legends. */
export const LEGENDS_PIS_BASE = 25;

/** Additional PIS granted per historical kill on seeded living legends. */
export const LEGENDS_PIS_PER_KILL = 15;

/** Additional PIS granted per historical scar on seeded living legends. */
export const LEGENDS_PIS_PER_SCAR = 10;

/** Maximum epic Legends events promoted into initial `GameState.historicalLedger`. */
export const LEGENDS_LEDGER_CAP = 12;

/** Interval in simulated years between worker progress updates during Legends worldgen. */
export const LEGENDS_PROGRESS_YIELD_YEARS = 10;

/** Maximum ember voxel temperature (°C) stamped on recently burned sites. */
export const BURNT_SITE_MAX_EMBER_TEMP_C = 250;

/** Radius (tiles) of decaying smoke fields spawned at recently burned sites. */
export const BURNT_SITE_SMOKE_RADIUS = 1;

/** Duration (turns) of decaying smoke fields spawned at recently burned sites. */
export const BURNT_SITE_SMOKE_DURATION = 12;

/** Maximum cargo item templates stocked on a materialized caravan merchant. */
export const CARAVAN_MAX_SHOP_ITEMS = 4;

/** Default shop price markup applied to materialized traveling caravan merchants. */
export const CARAVAN_DEFAULT_MARKUP = 1.1;

/** Ambient outdoor temperature delta (°C) applied per weather front kind. */
export const WEATHER_TEMP_DELTA_BY_KIND: Readonly<Record<MacroWeatherKind, number>> = {
  clear: 0,
  fog: -2,
  rain: -5,
  storm: -8,
  blizzard: -22,
  drought: 10,
  heatwave: 16
};

/** ASCII glyphs and semantic hex colors rendered for continental biomes in LegendsModal. */
export const MACRO_BIOME_GLYPHS: Readonly<Record<MacroBiomeKind, { readonly glyph: string; readonly fg: string }>> = {
  ocean: { glyph: '~', fg: '#2b5876' },
  coast: { glyph: ',', fg: '#80a1c1' },
  plains: { glyph: '.', fg: '#7cb342' },
  forest: { glyph: '♣', fg: '#2e7d32' },
  hills: { glyph: 'n', fg: '#a1887f' },
  mountain: { glyph: '^', fg: '#90a4ae' },
  desert: { glyph: '≈', fg: '#d4a373' },
  tundra: { glyph: '*', fg: '#cfd8dc' },
  swamp: { glyph: ';', fg: '#558b2f' }
};

/** Status indicator glyphs displayed on continental maps and site cards. */
export const MACRO_SITE_STATUS_GLYPHS: Readonly<Record<MacroSiteStatus, string>> = {
  intact: '⌂',
  besieged: '⚔',
  raided: '!',
  burned: '🔥',
  ruined: '×',
  abandoned: '·'
};

/** Minimum linear settlement scarcity price multiplier (`0.80x` surplus ceiling). */
export const SETTLEMENT_SCARCITY_MIN_MULT = 0.8;

/** Maximum linear settlement scarcity price multiplier (`1.25x` shortage cap). */
export const SETTLEMENT_SCARCITY_MAX_MULT = 1.25;

/** Neutral midpoint rating (`50/100`) for `prosperity` and `foodStock` pricing curves. */
export const SETTLEMENT_NEUTRAL_RATING = 50;

/** Max +/- price weight contributed by food scarcity/surplus on food/consumable goods. */
export const SETTLEMENT_FOOD_PRICE_WEIGHT = 0.18;

/** Max +/- price weight contributed by prosperity deviation on general settlement goods. */
export const SETTLEMENT_PROSPERITY_PRICE_WEIGHT = 0.07;

/** Item tags treated as staple food/supplies sensitive to `foodStock` scarcity. */
export const SETTLEMENT_FOOD_SCARCITY_TAGS: ReadonlyArray<string> = [
  SettlementFoodScarcityTag.Food,
  SettlementFoodScarcityTag.Consumable,
  SettlementFoodScarcityTag.Ration
];

/** Fraction of a shop's `readyCashCapBaseUnits` replenished when an overland caravan arrives. */
export const CARAVAN_SHOP_CASH_REFILL_RATIO = 0.5;

/** Upper multiplier cap on a merchant's cash register when absorbing player buy purchases. */
export const SHOP_READY_CASH_OVERFLOW_MULT = 2.0;

/** Default DMG Table 5–3 class level hard cap (non-epic baseline). */
export const TABLE_5_3_MAX_NPC_LEVEL = 20;

/** Default fallback ready-cash formula divisor matching DMG Table 5–2 (`(gpLimit * adultPop) / 20`). */
export const DEFAULT_READY_CASH_FORMULA_DIVISOR = 20;

/** Continental region grid sector size in continent cells for `WildPopulationBucket` grouping. */
export const WILD_REGION_SECTOR_SIZE_CELLS = 8;

/** Region ID prefix for continental sector keys (`reg_<rx>_<ry>`). */
export const WILD_REGION_ID_PREFIX = 'reg_';

/** Percentage scale divisor (`0..100` -> `0..1`). */
export const PERCENT_SCALE = 100;

/** Default settlement category non-adult multiplier (`1.3`x adult headcount). */
export const DEFAULT_NON_ADULT_MULTIPLIER = 1.3;

/** Default settlement category garrison ratio (`1%` of adult population). */
export const DEFAULT_GARRISON_RATIO = 0.01;

/** Default settlement category militia ratio (`5%` of adult population). */
export const DEFAULT_MILITIA_RATIO = 0.05;

/** Default DMG Table 5–3 highest-level NPC roll count per class. */
export const DEFAULT_HIGHEST_LEVEL_ROLL_COUNT = 1;

/** Geometric decay ratio across ordered adult life stages when no explicit `stageWeights` are configured. */
export const COHORT_ADULT_STAGE_DECAY_RATIO = 0.55;

/** Minimum baseline adult population used when hydrating undersized or newly initialized settlement sites. */
export const COHORT_MIN_ADULT_BASELINE = 20;

/** Fallback adult stage duration multiplier relative to `DEFAULT_COHORT_STAGE_DURATION_DAYS`. */
export const COHORT_FALLBACK_ADULT_DURATION_MULT = 3;

/** Minimum food modifier multiplier throttling Ring-2 cohort births during famine. */
export const COHORT_FOOD_FACTOR_MIN = 0.25;

/** Maximum food modifier multiplier boosting Ring-2 cohort births during surplus. */
export const COHORT_FOOD_FACTOR_MAX = 1.5;

/** Settlement food stock reference point producing a `1.0x` cohort birth modifier. */
export const COHORT_FOOD_BASELINE_STOCK = 60;

/** Minimum elapsed days floor per Ring-2 cohort simulation step. */
export const COHORT_MIN_ELAPSED_DAYS = 0.01;

/** Non-food price weight sensitivity applied to general goods from `foodStock` deviation. */
export const SETTLEMENT_NON_FOOD_SCARCITY_WEIGHT = 0.04;

/** Default initial carrying capacity fill ratio for seeded regional wildlife buckets. */
export const WILD_DEFAULT_INITIAL_FILL_RATIO = 0.6;

/** Default logistic natural growth rate per macro tick for regional wildlife rules. */
export const WILD_DEFAULT_NATURAL_GROWTH_RATE = 0.08;

/** Default predation rate per macro tick for regional wildlife rules. */
export const WILD_DEFAULT_PREDATION_RATE = 0.04;

/** Default minimum migrant recovery floor when regional wildlife collapses. */
export const WILD_DEFAULT_MIN_RECOVERY_FLOOR = 2;

/** Default weighting of human settlement population pressure on regional wildlife carrying capacity. */
export const WILD_DEFAULT_SETTLEMENT_PRESSURE_WEIGHT = 0.15;

/** Regional settlement population divisor scaling human encroachment against wildlife carrying capacity. */
export const WILD_SETTLEMENT_PRESSURE_POP_SCALE = 10000;

/** Maximum carrying capacity penalty fraction caused by nearby urban populations. */
export const WILD_MAX_SETTLEMENT_PRESSURE_PENALTY = 0.45;

/** Winter seasonal multiplier applied to regional wildlife growth rates. */
export const WILD_WINTER_GROWTH_MULT = 0.55;

/** Spring seasonal multiplier applied to regional wildlife growth rates. */
export const WILD_SPRING_GROWTH_MULT = 1.2;

/** Neutral seasonal multiplier outside winter and spring for regional wildlife growth. */
export const WILD_NORMAL_GROWTH_MULT = 1.0;

/** Minimum prey carrying-capacity ratio sustaining predator and scavenger growth instead of starvation. */
export const WILD_PREDATOR_PREY_SUFFICIENCY_RATIO = 0.25;

/** Carrying-capacity carrion bonus contributed to scavengers by active nearby human settlements. */
export const WILD_SCAVENGER_SETTLEMENT_CARRY_BONUS = 0.25;

/** Starvation attrition scaler for scavengers relative to obligate predators. */
export const WILD_SCAVENGER_STARVATION_SCALE = 0.5;

/** Fallback biological stage duration in days when a stage table omits explicit `minAgeYears`. */
export const DEFAULT_COHORT_STAGE_DURATION_DAYS = 1800;

/** Baseline annual birth rate per fertile adult resident during healthy food stock. */
export const COHORT_ANNUAL_BIRTH_RATE = 0.045;

/** Seasonal winter modifier scaling Ring-2 cohort birth rate. */
export const COHORT_WINTER_BIRTH_MULT = 0.65;

/** Baseline natural mortality probability per macro tick for residents in a species' terminal stage. */
export const COHORT_TERMINAL_MORTALITY_PER_YEAR = 0.12;

/** Default fallback occupation ID assigned to young dependents in urban cohorts. */
export const COHORT_DEPENDENT_OCCUPATION_ID = 'dependent';

/** Default fallback occupation ID for adult villagers when a profile defines no explicit weights. */
export const COHORT_DEFAULT_ADULT_OCCUPATION_ID = 'farmer';

/** Default fallback species ID when settlement profiles or archetypes specify no species. */
export const COHORT_DEFAULT_SPECIES_ID = 'human';

/** Baseline predator starvation attrition rate per Ring-2 tick when local prey ratio falls low. */
export const WILD_PREDATOR_STARVATION_RATE = 0.06;

/** Per-tick probability an extinct regional wildlife bucket receives a migrant trickle up to `minRecoveryFloor`. */
export const WILD_RECOVERY_IMMIGRATION_CHANCE = 0.18;

/** Maximum LRU-retained demoted individual deltas stored per settlement (`M215`). */
export const MAX_DEMOTED_DELTAS_PER_SITE = 32;

/** Maximum notable social edges retained inside a single `DemotedIndividualDelta` (`M215`). */
export const DEMOTED_DELTA_MAX_NOTABLE_EDGES = 8;

/** Maximum simultaneous promoted cohort residents materialized in a single settlement (`M215`). */
export const COHORT_RESIDENT_DEFAULT_CAP_PER_SITE = 6;

/** Search radius (tiles) around a waking site anchor when placing promoted cohort residents (`M215`). */
export const COHORT_SPAWN_SEARCH_RADIUS = 6;

/** Significance weight contributed per historical scar when ranking `DemotedIndividualDelta` entries (`M215`). */
export const COHORT_SIGNIFICANCE_SCAR_WEIGHT = 10;

/** Significance weight contributed per notable social edge when ranking `DemotedIndividualDelta` entries (`M215`). */
export const COHORT_SIGNIFICANCE_EDGE_WEIGHT = 5;

/** Divisor converting absolute opinion magnitude into significance score points (`M215`). */
export const COHORT_SIGNIFICANCE_OPINION_DIVISOR = 10;

/** Inclusive minimum baseline personality facet score synthesized for promoted cohort members (`M215`). */
export const COHORT_FACET_DEFAULT_MIN = 25;

/** Inclusive maximum baseline personality facet score synthesized for promoted cohort members (`M215`). */
export const COHORT_FACET_DEFAULT_MAX = 75;

/** Fallback initial biological age in days when no stage duration metadata resolves (`20` years). */
export const COHORT_DEFAULT_INITIAL_AGE_DAYS = 7300;

/** Fallback biological lifespan in days when species/template omit explicit lifespan. */
export const COHORT_DEFAULT_LIFESPAN_DAYS = 29200;

/** Deterministic procedural first-name syllables for promoted residents without custom names. */
export const COHORT_NAME_PREFIXES: ReadonlyArray<string> = [
  'Al',
  'Bram',
  'Cor',
  'Dor',
  'El',
  'Fen',
  'Gar',
  'Hal',
  'Ivo',
  'Jor',
  'Kel',
  'Lor',
  'Mar',
  'Nor',
  'Or',
  'Ren'
];

/** Deterministic procedural surname/suffix syllables for promoted residents without custom names. */
export const COHORT_NAME_SUFFIXES: ReadonlyArray<string> = [
  'an',
  'en',
  'in',
  'on',
  'is',
  'eth',
  'ric',
  'wen',
  'ard',
  'lyn',
  'mar',
  'ton',
  'vyn',
  'gar',
  'del',
  'mir'
];

/** Neutral fallback gender pool used when no campaign gender registry entry is available. */
export const COHORT_DEFAULT_GENDER_IDS: ReadonlyArray<string> = ['female', 'male', 'nonbinary'];

/** FNV-1a 32-bit offset basis used by `hashCohortSeed` (`M215`). */
export const COHORT_SEED_FNV_OFFSET = 2166136261;

/** FNV-1a 32-bit prime multiplier used by `hashCohortSeed` (`M215`). */
export const COHORT_SEED_FNV_PRIME = 16777619;

/** Golden-ratio 32-bit index salt mixing `memberIndex` into `hashCohortSeed` (`M215`). */
export const COHORT_SEED_INDEX_SALT = 0x9e3779b1;

/** Canonical opinion modifier ID restored onto re-promoted cohort residents (`M215`). */
export const COHORT_RESTORED_OPINION_MODIFIER_ID = 'cohort_demoted_memory';

/** Human-readable label for opinion modifiers restored from `DemotedIndividualDelta` (`M215`). */
export const COHORT_RESTORED_OPINION_LABEL = 'Prior acquaintance';

/** Default bond strength restored when re-hydrating `DemotedNotableEdge.bonds` (`M215`). */
export const COHORT_RESTORED_BOND_STRENGTH = 50;

/** Inclusive span (`-30..+30`) used when synthesizing deterministic value alignments (`M215`). */
export const COHORT_VALUE_SPAN = 61;

/** Signed minimum offset (`-30`) used when synthesizing deterministic value alignments (`M215`). */
export const COHORT_VALUE_OFFSET = -30;

/** Probability (`0..1`) of rolling an optional honorific/title during deterministic identity synthesis (`M215`). */
export const COHORT_TITLE_ROLL_CHANCE = 0.25;

/** Extra years added above a terminal life stage's minimum age when bounding initial age rolls (`M215`). */
export const COHORT_TERMINAL_STAGE_EXTRA_YEARS = 5;

/** Loop safety multiplier relative to requested residents during proportional cohort materialization (`M215`). */
export const COHORT_MATERIALIZE_SAFETY_MULTIPLIER = 4;

/** Fallback first-name prefix syllable when `COHORT_NAME_PREFIXES` is empty (`M215`). */
export const COHORT_FALLBACK_FIRST_PREFIX = 'Al';

/** Fallback first-name suffix syllable when `COHORT_NAME_SUFFIXES` is empty (`M215`). */
export const COHORT_FALLBACK_FIRST_SUFFIX = 'en';

/** Fallback surname prefix syllable when `COHORT_NAME_PREFIXES` is empty (`M215`). */
export const COHORT_FALLBACK_LAST_PREFIX = 'Mar';

/** Fallback surname suffix syllable when `COHORT_NAME_SUFFIXES` is empty (`M215`). */
export const COHORT_FALLBACK_LAST_SUFFIX = 'ton';

/** Default personality facet keys used when a campaign omits `personalityGeneration` tables (`M215`). */
export const COHORT_DEFAULT_FACET_KEYS: ReadonlyArray<string> = ['bravery', 'sociability', 'diligence', 'caution'];

/** Default cultural value keys used when a campaign omits `personalityGeneration` tables (`M215`). */
export const COHORT_DEFAULT_VALUE_KEYS: ReadonlyArray<string> = ['community', 'tradition', 'commerce'];
