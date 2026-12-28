/**
 * @file Declarative New Magic-Item Construction Engine (`item_construction.ts` — Gap 14).
 * Supports Scrolls (including 0-level 0.5 factor with min 1 XP), Epic Scrolls, Martial Scripts,
 * Psionic Tattoos, and Deity-Linked Sanctified Relics, with atomic cooperative XP & prerequisite support.
 */

import { addComponent, createEntity, getComponent } from '../../../core/ecs/ecs_core.ts';
import { addEntityCurrency } from '../../../systems/currency.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { getTurnsPerDay } from '../../../systems/world_clock.system.ts';
import { advanceWorldTimeBulk } from '../../../systems/world_time_skip.ts';
import { ComponentType, type InventoryComponent, toItemInstanceId } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { DND35E_CP_PER_GP } from '../currency.ts';
import { DND35E_RITUAL_TAG, DND35E_STAT_TARGET } from '../constants/protocol_keys.constants.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { evaluateAndSpendCooperativeDnD35eXp, evaluateAndSpendDnD35eXp } from '../progression/xp_expenditure.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { type DnD35ItemCreationProfile, getDnD35SystemContent } from '../types/dnd35e_system.types.ts';

/** Request parameters for constructing a new scroll, script, tattoo, or sanctified relic. */
export interface ItemConstructionRequest {
  readonly featId: string;
  readonly itemKind: DnD35ItemCreationProfile['kind'];
  readonly customName: string;
  readonly baseItemId?: string | undefined;
  readonly spellOrPowerOrManeuverId?: string | undefined;
  readonly spellOrPowerLevel: number;
  readonly casterLevel: number;
  readonly marketValueGp?: number | undefined;
  readonly deityId?: string | undefined;
  readonly prerequisiteProviderIds?: ReadonlyArray<EntityId> | undefined;
  readonly cooperativeContributors?:
    ReadonlyArray<{ readonly entityId: EntityId; readonly xpShare: number }> | undefined;
  readonly advanceTime?: boolean | undefined;
}

/** Computed GP, XP, and downtime days for an item construction project. */
export interface ItemConstructionCostSummary {
  readonly marketPriceGp: number;
  readonly goldCostGp: number;
  readonly xpCost: number;
  readonly craftingDays: number;
}

/** Result of executing `executeItemConstruction`. */
export interface ItemConstructionResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly cost?: ItemConstructionCostSummary | undefined;
  readonly createdItemEntityId?: EntityId | undefined;
  readonly customTags?: ReadonlyArray<string> | undefined;
  readonly reason?: string | undefined;
}

/** Computes market price, craft GP cost, XP cost (min 1 XP for 0-level scrolls), and crafting days. */
export function computeItemConstructionCost(
  profile: DnD35ItemCreationProfile,
  spellOrPowerLevel: number,
  casterLevel: number,
  explicitMarketGp?: number
): ItemConstructionCostSummary {
  const safeLevel = Math.max(0, Math.floor(spellOrPowerLevel));
  const safeCl = Math.max(1, Math.floor(casterLevel));
  const levelFactor = safeLevel === 0 ? profile.zeroLevelFactor : safeLevel;
  const derivedGoldCost = profile.baseGpFactor * levelFactor * safeCl;
  const marketPriceGp = explicitMarketGp !== undefined && explicitMarketGp > 0 ? explicitMarketGp : derivedGoldCost * 2;
  const goldCostGp = explicitMarketGp !== undefined && explicitMarketGp > 0 ? explicitMarketGp / 2 : derivedGoldCost;
  const xpCost = Math.max(profile.minXpCost, Math.floor(marketPriceGp / profile.xpDivisor));
  const craftingDays = Math.max(1, Math.ceil((marketPriceGp / 1000) * profile.baseDaysPerThousandGp));
  return { marketPriceGp, goldCostGp, xpCost, craftingDays };
}

function providersSatisfyPrerequisite(
  state: Readonly<GameState>,
  providerIds: ReadonlyArray<EntityId>,
  request: ItemConstructionRequest
): boolean {
  const targetSpellId = request.spellOrPowerOrManeuverId;
  const sys = getDnD35SystemContent(state.campaign);
  const prereqEffectTags: string[] = [`item_kind:${request.itemKind}`];
  if (targetSpellId !== undefined) {
    const matchedSpell = sys?.spells?.[targetSpellId];
    const matchedPower = sys?.psionicPowers?.[targetSpellId];
    const matchedManeuver = sys?.maneuvers?.[targetSpellId];
    if (matchedSpell) {
      prereqEffectTags.push('crafting_prereq:spell', `school:${matchedSpell.school}`);
      for (const desc of matchedSpell.descriptors) prereqEffectTags.push(`descriptor:${desc}`);
    } else if (matchedPower) {
      prereqEffectTags.push('crafting_prereq:power');
    } else if (matchedManeuver) {
      prereqEffectTags.push('crafting_prereq:maneuver');
    } else {
      prereqEffectTags.push('crafting_prereq:spell');
    }
  }
  for (const pid of providerIds) {
    const pData = getDnD35EntityData(state, pid);
    if (request.deityId && pData.deityId === request.deityId) return true;
    if (!targetSpellId) return true;
    const hasSpell = Object.values(pData.spellbooksByClass ?? {}).some(
      (b) => b.knownSpellIds.includes(targetSpellId) || (b.preparedSpellIds ?? []).includes(targetSpellId)
    );
    const hasPower = Object.values(pData.knownPsionicPowersByClass ?? {}).some((l) => l.includes(targetSpellId));
    const hasManeuver = (pData.knownManeuvers ?? []).includes(targetSpellId);
    if (hasSpell || hasPower || hasManeuver) return true;

    const pDag = evaluateDnD35eEntityDAG(state as GameState, pid, { effectTags: prereqEffectTags });
    const subMods = (pDag?.statModifiers ?? []).filter(
      (m) => m.targetStat === DND35E_STAT_TARGET.CraftingPrereqSubstituteMaxLevel
    );
    if (subMods.length > 0) {
      const maxSubstitutedLevel = resolveTypedModifiers(subMods, {
        selfTags: pDag?.selfTags ?? [],
        effectTags: prereqEffectTags
      });
      if (maxSubstitutedLevel >= request.spellOrPowerLevel) return true;
    }
  }
  return targetSpellId === undefined && request.deityId === undefined;
}

/**
 * Validates feat/profile eligibility, prerequisite substitution, cooperative XP, GP, and spawns
 * the constructed item into the crafter's inventory.
 */
export function executeItemConstruction(
  state: GameState,
  crafterId: EntityId,
  request: ItemConstructionRequest
): ItemConstructionResult {
  const sys = getDnD35SystemContent(state.campaign);
  const crafterData = getDnD35EntityData(state, crafterId);
  const featDef = sys?.feats?.[request.featId];
  const profile = featDef?.itemCreationProfile ?? featDef?.effectBundle?.itemCreationProfile;
  if (!sys || !featDef || !profile || profile.kind !== request.itemKind) {
    return {
      state,
      success: false,
      reason: `Missing item creation feat profile for "${request.featId}" (${request.itemKind}).`
    };
  }
  if (!(crafterData.feats ?? []).some((f) => f === request.featId || f.startsWith(`${request.featId}:`))) {
    return { state, success: false, reason: `Crafter does not possess ${featDef.name}.` };
  }
  if (profile.maxSpellOrPowerLevel !== undefined && request.spellOrPowerLevel > profile.maxSpellOrPowerLevel) {
    return {
      state,
      success: false,
      reason: `${featDef.name} caps spell/power level at ${profile.maxSpellOrPowerLevel}.`
    };
  }
  if (profile.requiresDeityLink && !request.deityId) {
    return { state, success: false, reason: `${featDef.name} requires a linked patron deity.` };
  }

  const providers = Array.from(new Set([crafterId, ...(request.prerequisiteProviderIds ?? [])]));
  if (!providersSatisfyPrerequisite(state, providers, request)) {
    return {
      state,
      success: false,
      reason: `No participant provides prerequisite "${request.spellOrPowerOrManeuverId ?? request.deityId}".`
    };
  }

  const cost = computeItemConstructionCost(
    profile,
    request.spellOrPowerLevel,
    request.casterLevel,
    request.marketValueGp
  );
  const contribs = request.cooperativeContributors ?? [{ entityId: crafterId, xpShare: cost.xpCost }];
  const xpSumCheck = contribs.reduce((s, c) => s + Math.max(0, Math.floor(c.xpShare)), 0);
  if (xpSumCheck < cost.xpCost) {
    return {
      state,
      success: false,
      reason: `Cooperative XP contribution (${xpSumCheck}) is below required ${cost.xpCost} XP.`
    };
  }
  if (contribs.length > 1 && !profile.cooperativeXpAllowed) {
    return { state, success: false, reason: `${featDef.name} does not permit cooperative XP spending.` };
  }

  const xpDry = evaluateAndSpendCooperativeDnD35eXp(state, contribs, `Craft ${request.customName}`, { dryRun: true });
  if (!xpDry.ok) return { state, success: false, reason: xpDry.reason };

  const gpCp = Math.round(cost.goldCostGp * DND35E_CP_PER_GP);
  const gpRes = addEntityCurrency(state, crafterId, -gpCp);
  if (!gpRes.success) {
    return { state, success: false, reason: `Insufficient gold (${cost.goldCostGp} gp required).` };
  }
  let nextState = evaluateAndSpendCooperativeDnD35eXp(gpRes.state, contribs, `Craft ${request.customName}`, {
    dryRun: false
  }).state;
  const fallbackRes = evaluateAndSpendDnD35eXp(nextState, crafterId, 0, request.customName, { dryRun: true });
  nextState = fallbackRes.state;

  const [stateWithEnt, createdId] = createEntity(nextState);
  nextState = stateWithEnt;
  const relicTags = request.deityId ? [`${DND35E_RITUAL_TAG.SanctifiedRelicPrefix}${request.deityId}`] : [];
  nextState = addComponent(nextState, createdId, {
    type: ComponentType.Item,
    itemId: request.baseItemId ?? request.itemKind,
    instanceId: toItemInstanceId(`crafted_${request.itemKind}_${createdId}`),
    charges: 1,
    customName: request.customName,
    casterLevel: request.casterLevel
  });
  const craftedTags = [
    ...relicTags,
    ...(request.spellOrPowerOrManeuverId !== undefined ? [`crafted_effect:${request.spellOrPowerOrManeuverId}`] : [])
  ];
  if (craftedTags.length > 0) {
    nextState = addComponent(nextState, createdId, {
      type: ComponentType.Tags,
      tags: craftedTags
    });
  }
  const inv = getComponent(nextState, crafterId, ComponentType.Inventory) as InventoryComponent | undefined;
  nextState = addComponent(nextState, crafterId, {
    ...(inv ?? { type: ComponentType.Inventory, items: [], baseCapacity: 50, currencyBalance: 0 }),
    items: [...(inv?.items ?? []), createdId]
  });
  if (request.advanceTime === true && cost.craftingDays > 0) {
    const turns = cost.craftingDays * getTurnsPerDay(nextState);
    nextState = advanceWorldTimeBulk(nextState, turns, crafterId).state;
  }
  nextState = addMessage(
    nextState,
    `Constructed ${request.customName} (${cost.goldCostGp} gp, ${cost.xpCost} XP, ${cost.craftingDays}d).`,
    MessageLogCategory.System
  );
  return { state: nextState, success: true, cost, createdItemEntityId: createdId, customTags: relicTags };
}
