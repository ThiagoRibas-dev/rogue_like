import { DEFAULT_SETTLEMENT_POLICIES } from '../../constants/settlement.constants.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import type { SettlementPolicyDefinition } from '../../types/campaign/settlement.ts';
import type { GameState } from '../../types/game-state.types.ts';

/** Aggregated effective modifier & boolean policy profile for a settlement area. */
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
 * Evaluates strictly generic numeric and boolean policy fields with zero content-ID branching (`Rule #21`).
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
    ignoreSeasonPenalty
  };
}
