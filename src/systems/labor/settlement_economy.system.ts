import {
  COMMERCE_APPRAISE_WEIGHT,
  COMMERCE_DIPLOMACY_WEIGHT,
  COMMERCE_SKILL_BONUS_PER_POINT,
  ECONOMY_CATCHUP_QUANTUM_HOURS,
  FALLBACK_PRODUCE_UNIT_PRICE,
  INNKEEPER_BASE_BED_REVENUE_UNITS,
  MIN_COMMERCE_SKILL_FACTOR,
  PROPERTY_TAX_BASE_UNITS_PER_RANK,
  PROPERTY_TAX_CYCLE_DAYS,
  SETTLEMENT_RANK_REVENUE_SLOPE,
  SHOP_STOCK_DAILY_SALES_PER_KEEPER,
  SHOP_STOCK_RETAIL_MARKUP,
  SHOPKEEPER_BASE_DAILY_REVENUE_UNITS,
  TAX_DELINQUENCY_CYCLE_THRESHOLD,
  TAX_DELINQUENCY_STANDING_PENALTY
} from '../../constants/settlement.constants.ts';
import { addComponent, getComponent, getPlayerEntityId } from '../../core/ecs/ecs_core.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import { ComponentType, type ItemComponent, type MemoryComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { resolveCurrencyConfig, resolveItemBaseValueInBaseUnits } from '../currency.system.ts';
import { recordCrimeBounty, resolveJurisdictionLawProfile } from '../crime.system.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { getEffectiveWorldClockConfig, getTurnsPerDay } from '../world_clock.system.ts';
import { destroyItemEntity } from './farming.system.ts';
import {
  collectAreaGuestBeds,
  resolveActorBedQualityMultiplier,
  resolveAreaSettlement,
  updateAreaSettlement
} from './settlement.system.ts';
import { resolveEffectiveSettlementPolicyProfile } from './settlement_policy.system.ts';
import { collectStockpileItemEntities, findStockpilesByRole } from './stockpile.system.ts';

/** Result returned by `processShippingChestLiquidation`. */
export interface ShippingLiquidationResult {
  readonly state: GameState;
  readonly itemsSold: number;
  readonly earnedBaseUnits: number;
}

/** Result returned by `applySettlementEconomyCatchUp`. */
export interface SettlementEconomyCatchUpResult {
  readonly state: GameState;
  readonly daysProcessed: number;
  readonly shopRevenueUnits: number;
  readonly lodgingRevenueUnits: number;
  readonly shippingRevenueUnits: number;
  readonly upkeepPaidUnits: number;
  readonly taxPaidUnits: number;
  readonly taxDelinquent: boolean;
}

function isLivingStaffMember(state: Readonly<GameState>, entityId: EntityId, areaId: string): boolean {
  if (getComponent(state, entityId, ComponentType.Death) !== undefined) return false;
  if (areaId === state.currentAreaId && !state.entities.includes(entityId)) return false;
  return true;
}

/**
 * Computes a delegated Shopkeeper or Innkeeper's commerce multiplier via the active ruleset's
 * `getActorSkillModifier` (`diplomacy` + `appraise`, reflecting `Charisma + Negotiation` in D&D 3.5e
 * and renown/diplomacy in Classic with zero ruleset branching in Console), scaled by bed quality.
 */
export function computeDelegatedCommerceMultiplier(state: Readonly<GameState>, actorId: EntityId): number {
  const ruleset = getActiveRuleset(state);
  const diplomacyMod = ruleset.getActorSkillModifier?.(state, actorId, 'diplomacy') ?? 0;
  const appraiseMod = ruleset.getActorSkillModifier?.(state, actorId, 'appraise') ?? 0;
  const effectiveSkill = diplomacyMod * COMMERCE_DIPLOMACY_WEIGHT + appraiseMod * COMMERCE_APPRAISE_WEIGHT;
  const skillFactor = Math.max(MIN_COMMERCE_SKILL_FACTOR, 1 + effectiveSkill * COMMERCE_SKILL_BONUS_PER_POINT);
  const bedFactor = resolveActorBedQualityMultiplier(state, actorId);
  return Number((skillFactor * bedFactor).toFixed(3));
}

/**
 * Liquidates all items resting in `'shipping'` stockpiles for `areaId` into `SettlementSiteState.treasuryBaseUnits`,
 * valued via `calculateItemPrice` and scaled by the best assigned Shopkeeper's commerce bonus (if any).
 */
export function processShippingChestLiquidation(
  state: GameState,
  areaId: string = state.currentAreaId
): ShippingLiquidationResult {
  if (areaId !== state.currentAreaId) {
    return { state, itemsSold: 0, earnedBaseUnits: 0 };
  }
  const settlement = resolveAreaSettlement(state, areaId);
  if (!settlement) return { state, itemsSold: 0, earnedBaseUnits: 0 };

  const shippingZones = findStockpilesByRole(state, 'shipping', areaId);
  if (shippingZones.length === 0) return { state, itemsSold: 0, earnedBaseUnits: 0 };

  let bestCommerceMult = 1.0;
  for (const keeperId of settlement.assignedShopkeeperIds) {
    if (!isLivingStaffMember(state, keeperId, areaId)) continue;
    bestCommerceMult = Math.max(bestCommerceMult, computeDelegatedCommerceMultiplier(state, keeperId));
  }

  let nextState = state;
  let itemsSold = 0;
  let earnedBaseUnits = 0;

  for (const zone of shippingZones) {
    const itemIds = collectStockpileItemEntities(nextState, zone);
    for (const itemEntId of itemIds) {
      const itemComp = getComponent(nextState, itemEntId, ComponentType.Item) as ItemComponent | undefined;
      if (!itemComp) continue;
      const itemDef = nextState.campaign.items[itemComp.itemId];
      const baseValueUnits = itemDef
        ? resolveItemBaseValueInBaseUnits(itemDef, resolveCurrencyConfig(nextState))
        : FALLBACK_PRODUCE_UNIT_PRICE;
      const price = Math.max(1, Math.round(baseValueUnits * bestCommerceMult));
      nextState = destroyItemEntity(nextState, itemEntId);
      earnedBaseUnits += price;
      itemsSold += 1;
    }
  }

  if (earnedBaseUnits > 0) {
    nextState = updateAreaSettlement(nextState, areaId, (s) => ({
      ...s,
      treasuryBaseUnits: s.treasuryBaseUnits + earnedBaseUnits
    }));
  }

  return { state: nextState, itemsSold, earnedBaseUnits };
}

/**
 * Runs $O(1)$ monotonic analytical catch-up for delegated Shopkeeper sales, Innkeeper lodging/tourism income,
 * Shipping Chest auto-liquidation, daily policy upkeep, and sovereign property tax cycles (`§O.1`, `§O.2`, `§O.7`).
 * Strictly idempotent on repeated calls at the same `globalTurn`.
 */
export function applySettlementEconomyCatchUp(
  state: GameState,
  areaId: string = state.currentAreaId
): SettlementEconomyCatchUpResult {
  const settlement = resolveAreaSettlement(state, areaId);
  if (!settlement) {
    return {
      state,
      daysProcessed: 0,
      shopRevenueUnits: 0,
      lodgingRevenueUnits: 0,
      shippingRevenueUnits: 0,
      upkeepPaidUnits: 0,
      taxPaidUnits: 0,
      taxDelinquent: false
    };
  }

  const currentTurn = state.globalTurn ?? 0;
  const deltaTurns = currentTurn - settlement.lastEconomyCatchUpTurn;
  if (deltaTurns <= 0) {
    return {
      state,
      daysProcessed: 0,
      shopRevenueUnits: 0,
      lodgingRevenueUnits: 0,
      shippingRevenueUnits: 0,
      upkeepPaidUnits: 0,
      taxPaidUnits: 0,
      taxDelinquent: false
    };
  }

  const turnsPerDay = getTurnsPerDay(state);
  const hoursPerDay = Math.max(1, getEffectiveWorldClockConfig(state).hoursPerDay);
  const turnsPerQuantum = Math.max(1, Math.round((turnsPerDay / hoursPerDay) * ECONOMY_CATCHUP_QUANTUM_HOURS));
  const completedQuanta = Math.floor(deltaTurns / turnsPerQuantum);
  if (completedQuanta <= 0) {
    return {
      state,
      daysProcessed: 0,
      shopRevenueUnits: 0,
      lodgingRevenueUnits: 0,
      shippingRevenueUnits: 0,
      upkeepPaidUnits: 0,
      taxPaidUnits: 0,
      taxDelinquent: false
    };
  }

  const processedTurns = completedQuanta * turnsPerQuantum;
  const nextCatchUpTurn = settlement.lastEconomyCatchUpTurn + processedTurns;
  const deltaDays = processedTurns / turnsPerDay;
  const policy = resolveEffectiveSettlementPolicyProfile(state, areaId);
  let nextState = state;

  // 1. Shipping Chest liquidation if autoShipping policy is enacted
  let shippingRevenueUnits = 0;
  if (policy.autoShipping) {
    const shipRes = processShippingChestLiquidation(nextState, areaId);
    nextState = shipRes.state;
    shippingRevenueUnits = shipRes.earnedBaseUnits;
  }

  // 2. Delegated Shopkeeper sales (selling 'shop_stock' stockpile items + passive retail margin)
  const liveShopkeepers = settlement.assignedShopkeeperIds.filter((id) => isLivingStaffMember(nextState, id, areaId));
  let shopRevenueUnits = 0;
  if (policy.openForBusiness && liveShopkeepers.length > 0) {
    let totalShopMult = 0;
    for (const keeperId of liveShopkeepers) {
      totalShopMult += computeDelegatedCommerceMultiplier(nextState, keeperId);
    }

    // Sell stocked goods from 'shop_stock' stockpiles proportionally to elapsed days
    const maxStockSales = Math.floor(deltaDays * SHOP_STOCK_DAILY_SALES_PER_KEEPER * liveShopkeepers.length);
    let soldFromStock = 0;
    if (maxStockSales > 0 && areaId === nextState.currentAreaId) {
      const avgMult = totalShopMult / liveShopkeepers.length;
      const shopZones = findStockpilesByRole(nextState, 'shop_stock', areaId);
      for (const zone of shopZones) {
        if (soldFromStock >= maxStockSales) break;
        const itemIds = collectStockpileItemEntities(nextState, zone);
        for (const itemEntId of itemIds) {
          if (soldFromStock >= maxStockSales) break;
          const itemComp = getComponent(nextState, itemEntId, ComponentType.Item) as ItemComponent | undefined;
          if (!itemComp) continue;
          const itemDef = nextState.campaign.items[itemComp.itemId];
          const baseValueUnits = itemDef
            ? resolveItemBaseValueInBaseUnits(itemDef, resolveCurrencyConfig(nextState))
            : FALLBACK_PRODUCE_UNIT_PRICE;
          const salePrice = Math.max(1, Math.round(baseValueUnits * avgMult * SHOP_STOCK_RETAIL_MARKUP));
          nextState = destroyItemEntity(nextState, itemEntId);
          shopRevenueUnits += salePrice;
          soldFromStock += 1;
        }
      }
    }

    const rankScale = 1 + (settlement.rank - 1) * SETTLEMENT_RANK_REVENUE_SLOPE;
    const tourismScale = 1 + policy.tourismAppealBonus;
    shopRevenueUnits += Math.round(
      deltaDays * SHOPKEEPER_BASE_DAILY_REVENUE_UNITS * totalShopMult * rankScale * tourismScale
    );
  }

  // 3. Delegated Innkeeper lodging & tourism income scaled by guest bed quality + skill
  const liveInnkeepers = settlement.assignedInnkeeperIds.filter((id) => isLivingStaffMember(nextState, id, areaId));
  let lodgingRevenueUnits = 0;
  if (policy.openForBusiness && liveInnkeepers.length > 0) {
    let bestInnkeeperMult = 0;
    for (const innkeeperId of liveInnkeepers) {
      bestInnkeeperMult = Math.max(bestInnkeeperMult, computeDelegatedCommerceMultiplier(nextState, innkeeperId));
    }
    const guestBeds = areaId === nextState.currentAreaId ? collectAreaGuestBeds(nextState) : [];
    const effectiveBedUnits =
      guestBeds.length > 0 ? guestBeds.reduce((sum, b) => sum + b.quality, 0) : Math.max(1, settlement.rank);
    const tourismScale = 1 + policy.tourismAppealBonus;
    lodgingRevenueUnits = Math.round(
      deltaDays * INNKEEPER_BASE_BED_REVENUE_UNITS * effectiveBedUnits * bestInnkeeperMult * tourismScale
    );
  }

  // 4. Policy upkeep & sovereign property tax billing cycles
  const upkeepCost = Math.round(deltaDays * policy.upkeepBaseUnitsPerDay);
  const currentDay = Math.floor(nextCatchUpTurn / turnsPerDay);
  const elapsedDaysSinceTax = Math.max(0, currentDay - settlement.lastTaxCycleDay);
  const completedTaxCycles = Math.floor(elapsedDaysSinceTax / PROPERTY_TAX_CYCLE_DAYS);

  const latestSettlement = resolveAreaSettlement(nextState, areaId) ?? settlement;
  let treasury = latestSettlement.treasuryBaseUnits + shopRevenueUnits + lodgingRevenueUnits;
  const upkeepPaidUnits = Math.min(treasury, upkeepCost);
  treasury -= upkeepPaidUnits;

  let unpaidTax = latestSettlement.unpaidTaxBaseUnits;
  let missedCycles = latestSettlement.missedTaxCycles;
  let taxPaidUnits = 0;
  let taxDelinquent = false;
  let nextTaxCycleDay = latestSettlement.lastTaxCycleDay;

  if (completedTaxCycles > 0) {
    nextTaxCycleDay = latestSettlement.lastTaxCycleDay + completedTaxCycles * PROPERTY_TAX_CYCLE_DAYS;
    const jurisdictionId = latestSettlement.taxJurisdictionId;
    if (jurisdictionId !== undefined) {
      const cycleTax = Math.round(PROPERTY_TAX_BASE_UNITS_PER_RANK * latestSettlement.rank * policy.taxRateMultiplier);
      const totalTaxDue = unpaidTax + cycleTax * completedTaxCycles;

      if (policy.autoTaxPayment && treasury >= totalTaxDue) {
        treasury -= totalTaxDue;
        taxPaidUnits = totalTaxDue;
        unpaidTax = 0;
        missedCycles = 0;
      } else if (policy.autoTaxPayment && treasury > 0) {
        taxPaidUnits = treasury;
        unpaidTax = totalTaxDue - treasury;
        treasury = 0;
        missedCycles += completedTaxCycles;
      } else {
        unpaidTax = totalTaxDue;
        missedCycles += completedTaxCycles;
      }

      if (unpaidTax > 0 && missedCycles >= TAX_DELINQUENCY_CYCLE_THRESHOLD) {
        taxDelinquent = true;
        const ownerId = latestSettlement.ownerEntityId ?? getPlayerEntityId(nextState);
        const lawProfile =
          nextState.campaign.lawProfiles[jurisdictionId] ??
          resolveJurisdictionLawProfile(nextState, jurisdictionId, areaId);
        const rulingFactionId = lawProfile?.factionId ?? jurisdictionId;

        if (ownerId !== undefined) {
          const memory = getComponent(nextState, ownerId, ComponentType.Memory) as MemoryComponent | undefined;
          if (memory) {
            const prevStanding = memory.factionStandings[rulingFactionId] ?? 0;
            nextState = addComponent(nextState, ownerId, {
              ...memory,
              factionStandings: {
                ...memory.factionStandings,
                [rulingFactionId]: prevStanding + TAX_DELINQUENCY_STANDING_PENALTY
              }
            });
          }

          if (lawProfile) {
            const bountyRes = recordCrimeBounty(nextState, {
              jurisdictionId: lawProfile.id,
              factionId: lawProfile.factionId,
              areaId,
              offenderEntityId: ownerId,
              deedTags: ['act:tax_evasion', 'act:theft']
            });
            nextState = bountyRes.state;
          }
        }
        nextState = addMessage(
          nextState,
          `${latestSettlement.name} is delinquent on property taxes (${unpaidTax} units owed to ${rulingFactionId})!`,
          MessageLogCategory.System
        );
      }
    }
  }

  nextState = updateAreaSettlement(nextState, areaId, (s) => ({
    ...s,
    treasuryBaseUnits: Math.max(0, treasury),
    unpaidTaxBaseUnits: unpaidTax,
    missedTaxCycles: missedCycles,
    lastEconomyCatchUpTurn: nextCatchUpTurn,
    lastTaxCycleDay: nextTaxCycleDay
  }));

  return {
    state: nextState,
    daysProcessed: Number(deltaDays.toFixed(2)),
    shopRevenueUnits,
    lodgingRevenueUnits,
    shippingRevenueUnits,
    upkeepPaidUnits,
    taxPaidUnits,
    taxDelinquent
  };
}
