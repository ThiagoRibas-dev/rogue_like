import {
  DEFAULT_SETTLEMENT_POLICIES,
  INNKEEPER_BASE_BED_REVENUE_UNITS,
  PROPERTY_TAX_BASE_UNITS_PER_RANK,
  PROPERTY_TAX_CYCLE_DAYS,
  SHOP_STOCK_DAILY_SALES_PER_KEEPER,
  SHOP_STOCK_RETAIL_MARKUP,
  SHOPKEEPER_BASE_DAILY_REVENUE_UNITS,
  TAX_DELINQUENCY_CYCLE_THRESHOLD,
  TAX_DELINQUENCY_STANDING_PENALTY
} from '../../constants/settlement.constants.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import type {
  SettlementCommerceSkillRequirement,
  SettlementPolicyDefinition
} from '../../types/campaign/settlement.ts';
import type { GameState } from '../../types/game-state.types.ts';

/** Aggregated effective modifier, boolean, and economy override profile for a settlement area. */
export interface EffectiveSettlementPolicyProfile {
  readonly activePolicyIds: ReadonlyArray<string>;
  readonly fertilityCapBonus: number;
  readonly cropGrowthMultiplier: number;
  readonly weedGrowthMultiplier: number;
  readonly livestockYieldMultiplier: number;
  readonly workRateBonus: number;
  readonly tourismAppealBonus: number;
  readonly taxRateMultiplier: number;
  readonly upkeepBaseUnitsPerDay: number;
  readonly delegateFarming: boolean;
  readonly openForBusiness: boolean;
  readonly autoShipping: boolean;
  readonly autoTaxPayment: boolean;
  readonly ignoreSeasonPenalty: boolean;
  readonly taxRateBaseUnitsPerRank: number;
  readonly taxCycleDays: number;
  readonly taxDelinquencyCycleThreshold: number;
  readonly taxDelinquencyStandingPenalty: number;
  readonly shopStockRetailMarkup: number;
  readonly shopStockDailySalesPerKeeper: number;
  readonly shopkeeperBaseDailyRevenueUnits: number;
  readonly innkeeperBaseBedRevenueUnits: number;
  readonly commerceSkillRequirements?: ReadonlyArray<SettlementCommerceSkillRequirement> | undefined;
}

/**
 * Resolves the merged settlement policy registry (`DEFAULT_SETTLEMENT_POLICIES` + `campaign.policies`).
 *
 * @param campaign Loaded campaign data.
 * @returns Policy lookup record keyed by policy ID.
 */
export function resolveSettlementPolicies(
  campaign: Readonly<CampaignData>
): Readonly<Record<string, SettlementPolicyDefinition>> {
  return {
    ...DEFAULT_SETTLEMENT_POLICIES,
    ...(campaign.policies ?? {})
  };
}

/**
 * Resolves the aggregated declarative policy profile for `areaId` from its active policy IDs.
 * Evaluates strictly generic numeric, boolean, and economy policy fields with zero content-ID branching (`Rule #21`).
 *
 * @param state Current readonly GameState.
 * @param areaId Settlement area ID (defaults to `state.currentAreaId`).
 * @returns Effective policy profile.
 */
export function resolveEffectiveSettlementPolicyProfile(
  state: Readonly<GameState>,
  areaId: string = state.currentAreaId
): EffectiveSettlementPolicyProfile {
  const settlement = state.colonyState?.settlements[areaId];
  const activeIds = settlement?.activePolicies ?? [];
  const registry = resolveSettlementPolicies(state.campaign);

  let fertilityCapBonus = 0;
  let cropGrowthMultiplier = 1;
  let weedGrowthMultiplier = 1;
  let livestockYieldMultiplier = 1;
  let workRateBonus = 0;
  let tourismAppealBonus = 0;
  let taxRateMultiplier = 1;
  let upkeepBaseUnitsPerDay = 0;
  let delegateFarming = false;
  let openForBusiness = false;
  let autoShipping = false;
  let autoTaxPayment = false;
  let ignoreSeasonPenalty = false;
  let taxRateBaseUnitsPerRank: number = PROPERTY_TAX_BASE_UNITS_PER_RANK;
  let taxCycleDays: number = PROPERTY_TAX_CYCLE_DAYS;
  let taxDelinquencyCycleThreshold: number = TAX_DELINQUENCY_CYCLE_THRESHOLD;
  let taxDelinquencyStandingPenalty: number = TAX_DELINQUENCY_STANDING_PENALTY;
  let shopStockRetailMarkup: number = SHOP_STOCK_RETAIL_MARKUP;
  let shopStockDailySalesPerKeeper: number = SHOP_STOCK_DAILY_SALES_PER_KEEPER;
  let shopkeeperBaseDailyRevenueUnits: number = SHOPKEEPER_BASE_DAILY_REVENUE_UNITS;
  let innkeeperBaseBedRevenueUnits: number = INNKEEPER_BASE_BED_REVENUE_UNITS;
  let commerceSkillRequirements: ReadonlyArray<SettlementCommerceSkillRequirement> | undefined;

  const validActiveIds: string[] = [];
  for (const policyId of activeIds) {
    const def = registry[policyId];
    if (!def) continue;
    if (settlement && settlement.rank < def.minSettlementRank) continue;
    validActiveIds.push(policyId);
    fertilityCapBonus += def.fertilityCapBonus;
    cropGrowthMultiplier *= def.cropGrowthMultiplier;
    weedGrowthMultiplier *= def.weedGrowthMultiplier;
    livestockYieldMultiplier *= def.livestockYieldMultiplier;
    workRateBonus += def.workRateBonus;
    tourismAppealBonus += def.tourismAppealBonus;
    taxRateMultiplier *= def.taxRateMultiplier;
    upkeepBaseUnitsPerDay += def.upkeepBaseUnitsPerDay;
    if (def.delegateFarming) delegateFarming = true;
    if (def.openForBusiness) openForBusiness = true;
    if (def.autoShipping) autoShipping = true;
    if (def.autoTaxPayment) autoTaxPayment = true;
    if (def.ignoreSeasonPenalty) ignoreSeasonPenalty = true;

    const eco = def.economy;
    if (eco) {
      if (eco.taxRateBaseUnitsPerRank !== undefined) taxRateBaseUnitsPerRank = eco.taxRateBaseUnitsPerRank;
      if (eco.taxCycleDays !== undefined) taxCycleDays = eco.taxCycleDays;
      if (eco.taxDelinquencyCycleThreshold !== undefined) {
        taxDelinquencyCycleThreshold = eco.taxDelinquencyCycleThreshold;
      }
      if (eco.taxDelinquencyStandingPenalty !== undefined) {
        taxDelinquencyStandingPenalty = -Math.abs(eco.taxDelinquencyStandingPenalty);
      }
      if (eco.shopStockRetailMarkup !== undefined) shopStockRetailMarkup = eco.shopStockRetailMarkup;
      if (eco.shopStockDailySalesPerKeeper !== undefined) {
        shopStockDailySalesPerKeeper = eco.shopStockDailySalesPerKeeper;
      }
      if (eco.shopkeeperBaseDailyRevenueUnits !== undefined) {
        shopkeeperBaseDailyRevenueUnits = eco.shopkeeperBaseDailyRevenueUnits;
      }
      if (eco.innkeeperBaseBedRevenueUnits !== undefined) {
        innkeeperBaseBedRevenueUnits = eco.innkeeperBaseBedRevenueUnits;
      }
      if (eco.commerceSkillRequirements !== undefined && eco.commerceSkillRequirements.length > 0) {
        commerceSkillRequirements = eco.commerceSkillRequirements;
      }
    }
  }

  return {
    activePolicyIds: validActiveIds,
    fertilityCapBonus,
    cropGrowthMultiplier,
    weedGrowthMultiplier,
    livestockYieldMultiplier,
    workRateBonus,
    tourismAppealBonus,
    taxRateMultiplier,
    upkeepBaseUnitsPerDay,
    delegateFarming,
    openForBusiness,
    autoShipping,
    autoTaxPayment,
    ignoreSeasonPenalty,
    taxRateBaseUnitsPerRank,
    taxCycleDays,
    taxDelinquencyCycleThreshold,
    taxDelinquencyStandingPenalty,
    shopStockRetailMarkup,
    shopStockDailySalesPerKeeper,
    shopkeeperBaseDailyRevenueUnits,
    innkeeperBaseBedRevenueUnits,
    ...(commerceSkillRequirements !== undefined ? { commerceSkillRequirements } : {})
  };
}
