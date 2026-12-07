import type { SettlementPolicyDefinition } from '../types/campaign/settlement.ts';
import type { SettlementRoleDefinition } from '../types/campaign/vocabularies.ts';

/** Canonical synthetic dialogue tree ID for Hearthstone / settlement governance hubs. */
export const HEARTHSTONE_HUB_DIALOGUE_ID = '__hearthstone__' as const;

/** Canonical synthetic dialogue tree ID for civic Notice-Board repeatable job hubs. */
export const NOTICE_BOARD_HUB_DIALOGUE_ID = '__notice_board__' as const;

/** Base territory fertility capacity for a Rank 1 settlement before farmers, beds, or policies. */
export const BASE_TERRITORY_FERTILITY_CAP = 12 as const;

/** Additional territory fertility cap granted per settlement rank above 1. */
export const FERTILITY_CAP_PER_RANK = 6 as const;

/** Base fertility contribution per Farmer resident before bed quality scaling. */
export const FARMER_BASE_FERTILITY_BONUS = 6 as const;

/** Fertility drain applied by a fully weed-overgrown plot (`weedLevel === 1.0`). */
export const MAX_WEED_FERTILITY_DRAIN = 1.5 as const;

/** Canonical semantic tag identifying sleep/lodging bed furniture entities. */
export const TAG_FURNITURE_BED = 'furniture:bed' as const;

/** Canonical semantic tag prefix for numeric bed/furniture quality overrides (`furniture:quality_<n>`). */
export const TAG_FURNITURE_QUALITY_PREFIX = 'furniture:quality_' as const;

/** Canonical semantic tag identifying an explicit guest lodging room/bed anchor. */
export const TAG_PLACE_GUEST_ROOM = 'place:guest_room' as const;

/** Alternate semantic tag marking a bed strictly as guest lodging. */
export const TAG_FURNITURE_GUEST_BED = 'furniture:guest_bed' as const;

/** Minimum moisture level required for optimal crop growth without drought slowdown. */
export const OPTIMAL_CROP_MOISTURE_THRESHOLD = 0.35 as const;

/** Extra moisture buffer restored above the optimal threshold by delegated farmhands. */
export const DELEGATED_WATER_TARGET_OFFSET = 0.35 as const;

/** Growth rate multiplier when a crop is planted outside its preferred seasons (unless ignored by policy). */
export const OFF_SEASON_CROP_GROWTH_MULTIPLIER = 0.25 as const;

/** Moisture added to a crop plot by a manual or delegated `water` action. */
export const WATER_ACTION_MOISTURE_RESTORE = 0.65 as const;

/** Initial moisture level when soil is freshly tilled. */
export const INITIAL_TILLED_MOISTURE = 0.4 as const;

/** Initial moisture level when a crop is sown directly onto previously untilled ground. */
export const INITIAL_SOWN_MOISTURE = 0.5 as const;

/** Weed reduction applied when re-tilling an existing plot. */
export const TILL_WEED_REDUCTION = 0.5 as const;

/** Growth progress increment granted by a manual or delegated `tend` action. */
export const TEND_GROWTH_BOOST = 0.12 as const;

/** Post-harvest growth progress retained by regrowing perennial crops. */
export const REGROW_RESET_PROGRESS = 0.35 as const;

/** Moisture consumed from a plot upon harvesting a non-regrowing crop. */
export const HARVEST_MOISTURE_DRAIN = 0.15 as const;

/** Floor moisture preserved after a harvest drain. */
export const MIN_POST_HARVEST_MOISTURE = 0.1 as const;

/** Weed level threshold at which delegated farmhands emit a `clear_weed` designation. */
export const DELEGATED_WEED_CLEAR_THRESHOLD = 0.45 as const;

/** Default base daily weed growth rate when a tilled plot has no planted crop definition. */
export const DEFAULT_BASE_WEED_RATE = 0.08 as const;

/** Scaling factor converting a crop's `weedChance` into daily weed accumulation. */
export const DAILY_WEED_GROWTH_SCALE = 0.25 as const;

/** Minimum crop growth multiplier under severe drought/dry soil. */
export const MIN_MOISTURE_GROWTH_MULTIPLIER = 0.25 as const;

/** Minimum crop growth multiplier under maximum weed overgrowth. */
export const MIN_WEED_GROWTH_MULTIPLIER = 0.4 as const;

/** Linear penalty slope reducing crop growth rate per unit of `weedLevel`. */
export const WEED_GROWTH_PENALTY_WEIGHT = 0.5 as const;

/** Exponent applied to over-capacity territory fertility utilization ratio (`utilizationRatio > 1`). */
export const FERTILITY_PENALTY_EXPONENT = 1.5 as const;

/** Minimum growth rate multiplier when a territory is severely over its fertility cap. */
export const MIN_FERTILITY_GROWTH_MULTIPLIER = 0.15 as const;

/** Moisture decay per in-game day during dry/clear weather. */
export const DAILY_MOISTURE_DECAY = 0.22 as const;

/** Moisture restored per in-game day during rain or storm weather. */
export const DAILY_RAIN_MOISTURE_GAIN = 0.55 as const;

/** Extra moisture decay per day during drought or heatwave weather. */
export const DAILY_DROUGHT_MOISTURE_DECAY = 0.45 as const;

/** Maximum adjacent strain quality cap achievable through cross-pollination in M210. */
export const MAX_CROP_STRAIN_QUALITY = 5.0 as const;

/** Incremental strain quality step gained on a successful adjacent strain propagation roll. */
export const CROP_STRAIN_MUTATION_STEP = 0.25 as const;

/** Fallback base currency value when a harvested produce item lacks an explicit definition. */
export const FALLBACK_PRODUCE_UNIT_PRICE = 5 as const;

/** Minimum bed quality work/output multiplier clamp. */
export const MIN_BED_QUALITY_MULTIPLIER = 0.75 as const;

/** Maximum bed quality work/output multiplier clamp. */
export const MAX_BED_QUALITY_MULTIPLIER = 1.75 as const;

/** Scaling slope converting `(furnitureQuality - 1.0)` into resident output bonus. */
export const BED_QUALITY_BONUS_SLOPE = 0.35 as const;

/** Weight of Diplomacy modifier in delegated Shopkeeper/Innkeeper commerce scaling. */
export const COMMERCE_DIPLOMACY_WEIGHT = 0.65 as const;

/** Weight of Appraise modifier in delegated Shopkeeper/Innkeeper commerce scaling. */
export const COMMERCE_APPRAISE_WEIGHT = 0.35 as const;

/** Fractional commerce multiplier bonus per effective skill point (`+5%`). */
export const COMMERCE_SKILL_BONUS_PER_POINT = 0.05 as const;

/** Minimum commerce skill multiplier clamp (`50%`). */
export const MIN_COMMERCE_SKILL_FACTOR = 0.5 as const;

/** Maximum `shop_stock` items liquidated per assigned Shopkeeper per in-game day. */
export const SHOP_STOCK_DAILY_SALES_PER_KEEPER = 2 as const;

/** Retail price markup applied to items sold directly by an assigned Shopkeeper (`+15%`). */
export const SHOP_STOCK_RETAIL_MARKUP = 1.15 as const;

/** Revenue scaling bonus per settlement rank above Rank 1 (`+20%`). */
export const SETTLEMENT_RANK_REVENUE_SLOPE = 0.2 as const;

/** Minimum whole-hour quantum before `applySettlementEconomyCatchUp` commits revenue/upkeep (prevents live 10-turn rounding loss). */
export const ECONOMY_CATCHUP_QUANTUM_HOURS = 1 as const;

/** Base daily passive revenue (in copper/base currency units) per assigned Shopkeeper at skill 0. */
export const SHOPKEEPER_BASE_DAILY_REVENUE_UNITS = 150 as const;

/** Base daily lodging revenue (in base currency units) per guest bed managed by an Innkeeper. */
export const INNKEEPER_BASE_BED_REVENUE_UNITS = 100 as const;

/** Base property tax (in base currency units) per tax cycle per settlement rank in a ruled jurisdiction. */
export const PROPERTY_TAX_BASE_UNITS_PER_RANK = 250 as const;

/** Number of in-game days per property tax billing cycle. */
export const PROPERTY_TAX_CYCLE_DAYS = 7 as const;

/** Number of missed tax cycles before jurisdiction standing penalty and M208 tax bounty trigger. */
export const TAX_DELINQUENCY_CYCLE_THRESHOLD = 2 as const;

/** Standing loss inflicted on the ruling faction when a settlement crosses the tax delinquency threshold. */
export const TAX_DELINQUENCY_STANDING_PENALTY = -10 as const;

/** Default number of in-game days between Notice-Board repeatable job refreshes. */
export const NOTICE_BOARD_REFRESH_DAYS = 3 as const;

/** Maximum number of active postings displayed simultaneously on an area Notice Board. */
export const NOTICE_BOARD_MAX_POSTINGS = 6 as const;

/** Initial forage level (0..100) for newly created pasture zones. */
export const DEFAULT_PASTURE_FORAGE_LEVEL = 100 as const;

/** Minimum pasture forage level required for livestock to graze autonomously without consuming trough feed. */
export const MIN_GRAZING_FORAGE_LEVEL = 10 as const;

/** Default forage recovery per in-game day on an under-capacity pasture zone (0..100 scale). */
export const PASTURE_DAILY_FORAGE_REGEN = 18 as const;

/** Fallback base currency value when a livestock yield item lacks an explicit definition. */
export const FALLBACK_LIVESTOCK_UNIT_PRICE = 4 as const;

/** Canonical built-in settlement civic role definitions (`M219`). */
export const DEFAULT_SETTLEMENT_ROLES: Readonly<Record<string, SettlementRoleDefinition>> = {
  shopkeeper: {
    id: 'shopkeeper',
    label: 'Shopkeeper',
    description: 'Liquidates shop stock and earns daily retail commerce revenue.',
    authorityRequirement: 'broad_delegation',
    dialogueOptionLabel: 'Shopkeeper',
    dialogueSummaryLabel: 'Shopkeeper(s)',
    dailyBaseRevenueUnits: SHOPKEEPER_BASE_DAILY_REVENUE_UNITS,
    commerceWeight: 1,
    shopkeeperBehavior: true,
    innkeeperBehavior: false
  },
  innkeeper: {
    id: 'innkeeper',
    label: 'Innkeeper',
    description: 'Manages guest beds and earns daily lodging and tourism revenue.',
    authorityRequirement: 'broad_delegation',
    dialogueOptionLabel: 'Innkeeper',
    dialogueSummaryLabel: 'Innkeeper(s)',
    dailyBaseRevenueUnits: INNKEEPER_BASE_BED_REVENUE_UNITS,
    commerceWeight: 1,
    shopkeeperBehavior: false,
    innkeeperBehavior: true
  }
};

/** Canonical built-in fallback settlement policies when a campaign omits `policies.json`. */
export const DEFAULT_SETTLEMENT_POLICIES: Readonly<Record<string, SettlementPolicyDefinition>> = {
  delegated_farming: {
    id: 'delegated_farming',
    name: 'Delegated Farming',
    description: 'Residents automatically till, sow, water, tend, and harvest settlement crop plots.',
    minSettlementRank: 1,
    fertilityCapBonus: 0,
    cropGrowthMultiplier: 1.05,
    weedGrowthMultiplier: 1,
    livestockYieldMultiplier: 1,
    workRateBonus: 0,
    tourismAppealBonus: 0,
    taxRateMultiplier: 1,
    upkeepBaseUnitsPerDay: 20,
    delegateFarming: true,
    openForBusiness: false,
    autoShipping: false,
    autoTaxPayment: false,
    ignoreSeasonPenalty: false
  },
  weed_control: {
    id: 'weed_control',
    name: 'Weed Control',
    description: 'Scheduled clearing drastically curbs weed growth and protects territory fertility.',
    minSettlementRank: 1,
    fertilityCapBonus: 2,
    cropGrowthMultiplier: 1,
    weedGrowthMultiplier: 0.2,
    livestockYieldMultiplier: 1,
    workRateBonus: 0,
    tourismAppealBonus: 0,
    taxRateMultiplier: 1,
    upkeepBaseUnitsPerDay: 15,
    delegateFarming: false,
    openForBusiness: false,
    autoShipping: false,
    autoTaxPayment: false,
    ignoreSeasonPenalty: false
  },
  soil_enhancement: {
    id: 'soil_enhancement',
    name: 'Soil Enhancement',
    description: 'Composting and crop rotation raise territory fertility capacity and accelerate crop growth.',
    minSettlementRank: 1,
    fertilityCapBonus: 10,
    cropGrowthMultiplier: 1.2,
    weedGrowthMultiplier: 1,
    livestockYieldMultiplier: 1,
    workRateBonus: 0,
    tourismAppealBonus: 0,
    taxRateMultiplier: 1,
    upkeepBaseUnitsPerDay: 35,
    delegateFarming: false,
    openForBusiness: false,
    autoShipping: false,
    autoTaxPayment: false,
    ignoreSeasonPenalty: false
  },
  open_for_business: {
    id: 'open_for_business',
    name: 'Open for Business',
    description: 'Welcomes travelers and merchants, enabling delegated shopkeeper sales and inn lodging revenue.',
    minSettlementRank: 1,
    fertilityCapBonus: 0,
    cropGrowthMultiplier: 1,
    weedGrowthMultiplier: 1,
    livestockYieldMultiplier: 1,
    workRateBonus: 0,
    tourismAppealBonus: 0.35,
    taxRateMultiplier: 1.1,
    upkeepBaseUnitsPerDay: 25,
    delegateFarming: false,
    openForBusiness: true,
    autoShipping: false,
    autoTaxPayment: false,
    ignoreSeasonPenalty: false
  },
  auto_shipping: {
    id: 'auto_shipping',
    name: 'Auto-Shipping',
    description: 'Automatically sells Shipping Chest stock and background farm/pasture surpluses into the treasury.',
    minSettlementRank: 1,
    fertilityCapBonus: 0,
    cropGrowthMultiplier: 1,
    weedGrowthMultiplier: 1,
    livestockYieldMultiplier: 1.05,
    workRateBonus: 0,
    tourismAppealBonus: 0,
    taxRateMultiplier: 1,
    upkeepBaseUnitsPerDay: 20,
    delegateFarming: false,
    openForBusiness: false,
    autoShipping: true,
    autoTaxPayment: false,
    ignoreSeasonPenalty: false
  },
  auto_tax: {
    id: 'auto_tax',
    name: 'Auto-Tax Remittance',
    description: 'Automatically pays sovereign property taxes from the settlement treasury on each billing cycle.',
    minSettlementRank: 1,
    fertilityCapBonus: 0,
    cropGrowthMultiplier: 1,
    weedGrowthMultiplier: 1,
    livestockYieldMultiplier: 1,
    workRateBonus: 0,
    tourismAppealBonus: 0,
    taxRateMultiplier: 0.95,
    upkeepBaseUnitsPerDay: 0,
    delegateFarming: false,
    openForBusiness: false,
    autoShipping: false,
    autoTaxPayment: true,
    ignoreSeasonPenalty: false
  }
};
