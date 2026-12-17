import {
  CARAVAN_SHOP_CASH_REFILL_RATIO,
  COHORT_DEFAULT_SPECIES_ID,
  SETTLEMENT_FOOD_PRICE_WEIGHT,
  SETTLEMENT_FOOD_SCARCITY_TAGS,
  SETTLEMENT_NEUTRAL_RATING,
  SETTLEMENT_NON_FOOD_SCARCITY_WEIGHT,
  SETTLEMENT_PROSPERITY_PRICE_WEIGHT,
  SETTLEMENT_SCARCITY_MAX_MULT,
  SETTLEMENT_SCARCITY_MIN_MULT,
  SHOP_READY_CASH_OVERFLOW_MULT
} from '../../constants/macro_world.constants.ts';
import { getActiveRuleset, getRuleset } from '../../rulesets/registry.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import type {
  DemographicProfileDefinition,
  SettlementCategoryDefinition
} from '../../types/campaign/settlement_demographics.ts';
import type { ShopComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { LifeStageTable } from '../../types/lifecycle.types.ts';
import type { LegendsWorldgenInput, MacroSimCampaignContext, MacroSiteRecord } from '../../types/macro_world.types.ts';
import { computeSettlementReadyCashCapBaseUnits } from './macro_demographics.ts';
import { buildLegendsInputFromCampaign } from './legends_simulator.ts';
import { buildMacroSimContext } from './macro_world.system.ts';

/** Resolved settlement economy parameters governing GP limits, shop liquid cash, and scarcity pricing. */
export interface ShopEconomyProfile {
  readonly areaId: string;
  readonly category: SettlementCategoryDefinition;
  readonly site?: MacroSiteRecord | undefined;
  readonly profile?: DemographicProfileDefinition | undefined;
  readonly adultPopulation: number;
  readonly gpLimitInBaseUnits: number;
  readonly defaultReadyCashCapBaseUnits: number;
  readonly currentReadyCashRemainingBaseUnits: number;
  readonly currentReadyCashCapBaseUnits: number;
}

/**
 * Resolves a `SettlementCategoryDefinition` by ID with precedence:
 * `state.campaign.settlementCategories` -> active `RulesetContract.resolveSettlementCategory?`.
 */
export function resolveSettlementCategory(
  state: Readonly<GameState>,
  categoryId: string
): SettlementCategoryDefinition | undefined {
  const fromCampaign = state.campaign?.settlementCategories?.[categoryId];
  if (fromCampaign !== undefined) return fromCampaign;
  return getActiveRuleset(state as GameState).resolveSettlementCategory?.(state, categoryId);
}

/**
 * Returns the merged map of all available `SettlementCategoryDefinition` entries
 * (active ruleset definitions overlaid by campaign definitions).
 */
export function resolveAllSettlementCategories(
  state: Readonly<GameState>
): Readonly<Record<string, SettlementCategoryDefinition>> {
  const rulesetAll = getActiveRuleset(state as GameState).resolveAllSettlementCategories?.(state) ?? {};
  return {
    ...rulesetAll,
    ...(state.campaign?.settlementCategories ?? {})
  };
}

/**
 * Resolves a `DemographicProfileDefinition` by ID with precedence:
 * `state.campaign.demographicProfiles` -> active `RulesetContract.resolveDemographicProfile?`.
 */
export function resolveDemographicProfile(
  state: Readonly<GameState>,
  profileId: string
): DemographicProfileDefinition | undefined {
  const fromCampaign = state.campaign?.demographicProfiles?.[profileId];
  if (fromCampaign !== undefined) return fromCampaign;
  return getActiveRuleset(state as GameState).resolveDemographicProfile?.(state, profileId);
}

/**
 * Returns the merged map of all available `DemographicProfileDefinition` entries
 * (active ruleset definitions overlaid by campaign definitions).
 */
export function resolveAllDemographicProfiles(
  state: Readonly<GameState>
): Readonly<Record<string, DemographicProfileDefinition>> {
  const rulesetAll = getActiveRuleset(state as GameState).resolveAllDemographicProfiles?.(state) ?? {};
  return {
    ...rulesetAll,
    ...(state.campaign?.demographicProfiles ?? {})
  };
}

/**
 * Canonical SPOC merging ruleset-authored `SettlementCategoryDefinition` entries with campaign overrides.
 */
export function resolveMergedSettlementCategoriesForCampaign(
  campaign: Readonly<CampaignData>
): Readonly<Record<string, SettlementCategoryDefinition>> {
  const contract = getRuleset(campaign.manifest?.rulesetId);
  const pseudoState = { campaign } as Readonly<GameState>;
  return {
    ...(contract.resolveAllSettlementCategories?.(pseudoState) ?? {}),
    ...(campaign.settlementCategories ?? {})
  };
}

/**
 * Canonical SPOC merging ruleset-authored `DemographicProfileDefinition` entries with campaign overrides.
 */
export function resolveMergedDemographicProfilesForCampaign(
  campaign: Readonly<CampaignData>
): Readonly<Record<string, DemographicProfileDefinition>> {
  const contract = getRuleset(campaign.manifest?.rulesetId);
  const pseudoState = { campaign } as Readonly<GameState>;
  return {
    ...(contract.resolveAllDemographicProfiles?.(pseudoState) ?? {}),
    ...(campaign.demographicProfiles ?? {})
  };
}

/**
 * Main-thread coordinator assembling `MacroSimCampaignContext` with both campaign registries
 * and active `RulesetContract` settlement categories, demographic profiles, and species stage tables.
 */
export function buildMacroSimContextWithRuleset(campaign: Readonly<CampaignData>): MacroSimCampaignContext {
  const contract = getRuleset(campaign.manifest?.rulesetId);
  const pseudoState = { campaign } as Readonly<GameState>;
  const settlementCategories = contract.resolveAllSettlementCategories?.(pseudoState);
  const demographicProfiles = contract.resolveAllDemographicProfiles?.(pseudoState);

  const candidateSpecies = new Set<string>([COHORT_DEFAULT_SPECIES_ID]);
  for (const prof of Object.values(demographicProfiles ?? {})) {
    for (const sp of Object.keys(prof.speciesWeights)) candidateSpecies.add(sp);
  }
  for (const prof of Object.values(campaign.demographicProfiles ?? {})) {
    for (const sp of Object.keys(prof.speciesWeights)) candidateSpecies.add(sp);
  }
  const stageTables: Record<string, LifeStageTable> = {};
  if (contract.resolveLifeStageTable) {
    for (const speciesId of candidateSpecies) {
      const table = contract.resolveLifeStageTable(pseudoState, speciesId);
      if (table) stageTables[speciesId] = table;
    }
  }

  return buildMacroSimContext(campaign, {
    ...(settlementCategories !== undefined ? { settlementCategories } : {}),
    ...(demographicProfiles !== undefined ? { demographicProfiles } : {}),
    ...(Object.keys(stageTables).length > 0 ? { stageTables } : {})
  });
}

/**
 * Main-thread wrapper over `buildLegendsInputFromCampaign` that includes active ruleset
 * settlement categories, demographic profiles, and stage tables in `input.context`.
 */
export function buildLegendsInputWithRuleset(
  campaign: Readonly<CampaignData>,
  seedFallback: number
): LegendsWorldgenInput {
  return buildLegendsInputFromCampaign(campaign, seedFallback, buildMacroSimContextWithRuleset(campaign));
}

/**
 * Canonical SPOC resolving the linked `MacroSiteRecord` for an area via
 * `area.macroSiteId`, `rules.macroWorld.areaSiteBindings[areaId]`, or `site.boundAreaId === areaId`.
 */
export function resolveMacroSiteForArea(
  state: Readonly<GameState>,
  areaId: string = state.currentAreaId
): MacroSiteRecord | undefined {
  if (!state.macroWorld) return undefined;
  const areaDef = state.campaign.areas[areaId];
  const explicitSiteId = areaDef?.macroSiteId ?? state.campaign.rules.macroWorld?.areaSiteBindings?.[areaId];
  if (explicitSiteId && state.macroWorld.sites[explicitSiteId]) {
    return state.macroWorld.sites[explicitSiteId];
  }
  return Object.values(state.macroWorld.sites).find((s) => s.boundAreaId === areaId);
}

/**
 * Returns all merged `SettlementCategoryDefinition` entries sorted ascending by `sizeRank`
 * (falling back to `minAdultPopulation`, then `gpLimitInBaseUnits`) (`Gap 33`–`34`).
 */
export function getOrderedSettlementCategories(
  state: Readonly<GameState>
): ReadonlyArray<SettlementCategoryDefinition> {
  return Object.values(resolveAllSettlementCategories(state)).sort((a, b) => {
    const rankDiff = (a.sizeRank ?? a.minAdultPopulation) - (b.sizeRank ?? b.minAdultPopulation);
    if (rankDiff !== 0) return rankDiff;
    return a.gpLimitInBaseUnits - b.gpLimitInBaseUnits;
  });
}

/**
 * Resolves the canonical `SettlementCategoryDefinition` governing `areaId` (via linked `MacroSiteRecord`,
 * `AreaDefinition.settlementCategoryId`, or site default), returning `undefined` for wilderness areas (`Gap 33`).
 */
export function resolveAreaSettlementCategory(
  state: Readonly<GameState>,
  areaId: string = state.currentAreaId
):
  | {
      readonly category: SettlementCategoryDefinition;
      readonly orderedIndex: number;
      readonly orderedCategories: ReadonlyArray<SettlementCategoryDefinition>;
      readonly site?: MacroSiteRecord | undefined;
    }
  | undefined {
  const areaDef = state.campaign.areas[areaId];
  const site = resolveMacroSiteForArea(state, areaId);
  const categoryId =
    site?.settlementCategoryId ??
    areaDef?.settlementCategoryId ??
    (site !== undefined ? state.campaign.rules.macroWorld?.defaultSettlementCategoryId : undefined);
  if (!categoryId) return undefined;

  const category = resolveSettlementCategory(state, categoryId);
  if (!category) return undefined;

  const orderedCategories = getOrderedSettlementCategories(state);
  const orderedIndex = Math.max(
    0,
    orderedCategories.findIndex((c) => c.id === category.id)
  );
  return {
    category,
    orderedIndex,
    orderedCategories,
    ...(site !== undefined ? { site } : {})
  };
}

/**
 * Canonical SPOC resolving settlement economic constraints (`gpLimitInBaseUnits`, per-shop ready cash,
 * linked `MacroSiteRecord`, and `DemographicProfileDefinition`) for a shop in an area.
 * Returns `undefined` when neither a site nor `AreaDefinition.settlementCategoryId` binds a settlement tier,
 * preserving unconstrained behavior for dungeon peddlers and unbound fixtures.
 */
export function resolveShopEconomyProfile(
  state: Readonly<GameState>,
  shop?: Readonly<ShopComponent>,
  areaId: string = state.currentAreaId,
  actorId?: EntityId,
  transactionKind: 'buy' | 'sell' | 'lookup' = 'lookup'
): ShopEconomyProfile | undefined {
  const areaDef = state.campaign.areas[areaId];
  const explicitSite = shop?.macroSiteId !== undefined ? state.macroWorld?.sites[shop.macroSiteId] : undefined;
  const site = explicitSite ?? resolveMacroSiteForArea(state, areaId);

  const categoryId =
    site?.settlementCategoryId ??
    areaDef?.settlementCategoryId ??
    (site !== undefined ? state.campaign.rules.macroWorld?.defaultSettlementCategoryId : undefined);
  if (!categoryId) return undefined;

  const baseCategory = resolveSettlementCategory(state, categoryId);
  if (!baseCategory) return undefined;

  const orderedCategories = getOrderedSettlementCategories(state);
  const baseIdx = Math.max(
    0,
    orderedCategories.findIndex((c) => c.id === baseCategory.id)
  );
  const actorMod =
    actorId !== undefined
      ? getActiveRuleset(state as GameState).resolveActorSettlementEconomyModifiers?.(state, actorId, {
          areaId,
          transactionKind
        })
      : undefined;
  const stepBonus = actorMod?.settlementCategoryStepBonus ?? 0;
  const effectiveIdx = Math.min(Math.max(0, baseIdx + stepBonus), Math.max(0, orderedCategories.length - 1));
  const category = orderedCategories[effectiveIdx] ?? baseCategory;

  const midpointAdults = Math.max(1, Math.floor((category.minAdultPopulation + category.maxAdultPopulation) / 2));
  const adultPopulation = site?.adultPopulation ?? site?.population ?? midpointAdults;
  const defaultCap = computeSettlementReadyCashCapBaseUnits(category, adultPopulation);

  const profileId =
    site?.demographicProfileId ??
    areaDef?.demographicProfileId ??
    state.campaign.rules.macroWorld?.defaultDemographicProfileId;
  const profile = profileId ? resolveDemographicProfile(state, profileId) : undefined;

  const currentCap = shop?.readyCashCapBaseUnits ?? defaultCap;
  const currentRemaining = shop?.readyCashRemainingBaseUnits ?? currentCap;
  const gpLimitInBaseUnits = Math.max(
    0,
    Math.floor(category.gpLimitInBaseUnits * (actorMod?.gpLimitMultiplier ?? 1)) +
      (actorMod?.gpLimitFlatBonusInBaseUnits ?? 0)
  );

  return {
    areaId,
    category,
    ...(site !== undefined ? { site } : {}),
    ...(profile !== undefined ? { profile } : {}),
    adultPopulation,
    gpLimitInBaseUnits,
    defaultReadyCashCapBaseUnits: defaultCap,
    currentReadyCashRemainingBaseUnits: currentRemaining,
    currentReadyCashCapBaseUnits: currentCap
  };
}

/** Returns an initialized/seeded copy of `ShopComponent` when spawned in a settled area, leaving unbound shops untouched. */
export function seedShopReadyCashFields(
  state: Readonly<GameState>,
  shop: ShopComponent,
  areaId: string = state.currentAreaId
): ShopComponent {
  const eco = resolveShopEconomyProfile(state, shop, areaId);
  if (!eco) return shop;
  return {
    ...shop,
    readyCashCapBaseUnits: eco.currentReadyCashCapBaseUnits,
    readyCashRemainingBaseUnits: eco.currentReadyCashRemainingBaseUnits,
    ...(eco.site !== undefined ? { macroSiteId: eco.site.id } : {})
  };
}

/** Credits or debits an individual shop's ready cash register (`clamp` between `0` and `cap * overflow`). */
export function applyShopReadyCashDelta(
  eco: Readonly<ShopEconomyProfile> | undefined,
  shop: ShopComponent,
  deltaBaseUnits: number
): ShopComponent {
  if (!eco) return shop;
  const cap = shop.readyCashCapBaseUnits ?? eco.defaultReadyCashCapBaseUnits;
  const current = shop.readyCashRemainingBaseUnits ?? cap;
  const maxRegister = Math.max(cap, Math.floor(cap * SHOP_READY_CASH_OVERFLOW_MULT));
  const nextRemaining = Math.max(0, Math.min(maxRegister, current + deltaBaseUnits));
  return {
    ...shop,
    readyCashCapBaseUnits: cap,
    readyCashRemainingBaseUnits: nextRemaining,
    ...(eco.site !== undefined ? { macroSiteId: eco.site.id } : {})
  };
}

/** Computes a caravan-arrival or restock refill step on a settlement merchant's ready cash pool. */
export function replenishShopReadyCash(
  eco: Readonly<ShopEconomyProfile> | undefined,
  shop: ShopComponent,
  fullReset: boolean
): ShopComponent {
  if (!eco) return shop;
  const cap = shop.readyCashCapBaseUnits ?? eco.defaultReadyCashCapBaseUnits;
  const current = shop.readyCashRemainingBaseUnits ?? cap;
  const nextRemaining = fullReset
    ? Math.max(current, cap)
    : current >= cap
      ? current
      : Math.min(cap, current + Math.floor(cap * CARAVAN_SHOP_CASH_REFILL_RATIO));
  return {
    ...shop,
    readyCashCapBaseUnits: cap,
    readyCashRemainingBaseUnits: nextRemaining,
    ...(eco.site !== undefined ? { macroSiteId: eco.site.id } : {})
  };
}

/**
 * Computes the bounded linear scarcity multiplier (`[0.80, 1.25]`) driven by `MacroSiteRecord.prosperity`
 * and `foodStock` (with heightened sensitivity for `food`/`consumable` tagged goods).
 */
export function computeSettlementScarcityMultiplier(
  site: Readonly<MacroSiteRecord> | undefined,
  itemTags?: ReadonlyArray<string>
): number {
  if (!site) return 1.0;

  const isFoodSupply = Boolean(itemTags && itemTags.some((tag) => SETTLEMENT_FOOD_SCARCITY_TAGS.includes(tag)));
  // Negative rating => scarcity (+price); positive rating => surplus (-price)
  const foodNorm = Math.max(-1, Math.min(1, (site.foodStock - SETTLEMENT_NEUTRAL_RATING) / SETTLEMENT_NEUTRAL_RATING));
  const prosNorm = Math.max(-1, Math.min(1, (site.prosperity - SETTLEMENT_NEUTRAL_RATING) / SETTLEMENT_NEUTRAL_RATING));

  const foodDelta = isFoodSupply
    ? -foodNorm * SETTLEMENT_FOOD_PRICE_WEIGHT
    : -foodNorm * SETTLEMENT_NON_FOOD_SCARCITY_WEIGHT;
  const prosperityDelta = -prosNorm * SETTLEMENT_PROSPERITY_PRICE_WEIGHT;
  const raw = 1.0 + foodDelta + prosperityDelta;
  return Math.max(SETTLEMENT_SCARCITY_MIN_MULT, Math.min(SETTLEMENT_SCARCITY_MAX_MULT, Number(raw.toFixed(4))));
}
