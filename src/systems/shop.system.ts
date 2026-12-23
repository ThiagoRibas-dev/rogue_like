import type { GameState, EntityId } from '../types/game-state.types.ts';
import { getComponent, addComponent, removeComponent, isPlayerEntity } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { spawnItem } from '../core/ecs/ecs_item_promoter.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import { ComponentType } from '../types/components.types.ts';
import type {
  EquipmentComponent,
  InventoryComponent,
  ItemComponent,
  MemoryComponent,
  ShopComponent
} from '../types/components.types.ts';
import { GameEventType, type ApplyResolvedEvent, type GameEvent } from '../types/events.types.ts';
import type { Quest } from '../types/quests.types.ts';
import { rng } from '../core/rng.ts';
import {
  clampSessionMarkup,
  createDefaultMemoryComponent,
  evaluateMerchantBuybackEligibility,
  filterItemsBySettlementGpLimit,
  getEffectiveItemPriceInBaseUnits,
  getTradeSkillHaggleStatus,
  HAGGLE_ANNOYED_DURATION,
  recordTradeHaggleOutcomeFacts
} from '../utils/trade.ts';
import {
  applyShopReadyCashDelta,
  replenishShopReadyCash,
  resolveShopEconomyProfile
} from './macro/settlement_registry.ts';
import {
  addEntityCurrency,
  formatCurrency,
  getEntityCurrencyBalance,
  resolveCurrencyConfig
} from './currency.system.ts';
import { evaluateInventoryCapacity } from './inventory.system.ts';
import { grantQuest, processQuestEvent } from './quest.system.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';

const CONSOLE_HAGGLE_ROLL_SCALE = 100;
const CONSOLE_APPRAISE_SUCCESS_THRESHOLD = 45;
const CONSOLE_HAGGLE_SUCCESS_THRESHOLD = 50;
const CONSOLE_HAGGLE_DISCOUNT_DELTA = -0.15;
const CONSOLE_HAGGLE_PENALTY_DELTA = 0.15;
const CONSOLE_HAGGLE_FAIL_ANNOYED_CHANCE = 0.5;

const TRADE_SKILL_EVENT_VERB: Readonly<Record<string, ApplyResolvedEvent['verb']>> = {
  appraise: 'appraise',
  diplomacy: 'persuade',
  intimidate: 'intimidate',
  bluff: 'haggle',
  persuade: 'persuade',
  haggle: 'haggle'
};

/**
 * Executes a purchase of an item from a merchant's `ShopComponent.inventory` by a buyer entity.
 */
export function executeBuyItem(
  state: GameState,
  buyerId: EntityId,
  shopEntityId: EntityId,
  itemEntityId: EntityId
): { readonly state: GameState; readonly success: boolean; readonly events?: readonly GameEvent[] } {
  const shop = getComponent(state, shopEntityId, ComponentType.Shop) as ShopComponent | undefined;
  const buyerInv = getComponent(state, buyerId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!shop || !buyerInv) {
    return {
      state: addMessage(state, 'Unable to trade here.', MessageLogCategory.System),
      success: false
    };
  }

  if (!shop.inventory.includes(itemEntityId)) {
    return {
      state: addMessage(state, 'That item is no longer in stock.', MessageLogCategory.System),
      success: false
    };
  }

  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  const itemDef = itemComp ? state.campaign.items[itemComp.itemId] : undefined;
  if (!itemComp || !itemDef) {
    return { state, success: false };
  }

  const currencyCfg = resolveCurrencyConfig(state);
  const price = getEffectiveItemPriceInBaseUnits(state, itemDef, shopEntityId, buyerId, false, itemComp);
  const buyerBalance = getEntityCurrencyBalance(state, buyerId);
  if (buyerBalance < price) {
    const needed = formatCurrency(price, currencyCfg);
    const owned = formatCurrency(buyerBalance, currencyCfg);
    return {
      state: addMessage(state, `Not enough coin! Need ${needed} (you carry ${owned}).`, MessageLogCategory.System),
      success: false
    };
  }

  const capCheck = evaluateInventoryCapacity(state, buyerId, {
    itemDelta: 1,
    weightDeltaLbs: itemDef.weight ?? 0
  });
  if (!capCheck.canAccept) {
    const msg =
      capCheck.rejectionReason === 'over_weight'
        ? `You cannot carry any more weight (${capCheck.currentWeightLbs}/${capCheck.maxWeightLbs} lbs)!`
        : 'Your inventory is full!';
    return {
      state: addMessage(state, msg, MessageLogCategory.System),
      success: false
    };
  }

  let nextState = addEntityCurrency(state, buyerId, -price).state;
  const shopInv = getComponent(nextState, shopEntityId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (shopInv) {
    nextState = addEntityCurrency(nextState, shopEntityId, price).state;
  }

  const latestShop = getComponent(nextState, shopEntityId, ComponentType.Shop) as ShopComponent;
  const shopEco = resolveShopEconomyProfile(nextState, latestShop, nextState.currentAreaId, buyerId, 'buy');
  const nextShop = applyShopReadyCashDelta(
    shopEco,
    {
      ...latestShop,
      inventory: latestShop.inventory.filter((id) => id !== itemEntityId)
    },
    price
  );
  nextState = addComponent(nextState, shopEntityId, nextShop);

  const latestBuyerInv = getComponent(nextState, buyerId, ComponentType.Inventory) as InventoryComponent;
  nextState = addComponent(nextState, buyerId, {
    ...latestBuyerInv,
    items: [...latestBuyerInv.items, itemEntityId]
  });

  const npcMemory = getComponent(nextState, shopEntityId, ComponentType.Memory) as MemoryComponent | undefined;
  if (npcMemory) {
    nextState = addComponent(nextState, shopEntityId, {
      ...npcMemory,
      timesTraded: (npcMemory.timesTraded ?? 0) + 1
    });
  }

  if (isPlayerEntity(nextState, buyerId)) {
    nextState = processQuestEvent(nextState, 'gather', itemComp.itemId, 1);
  }

  const shopName = resolveEntityDisplayName(nextState, shopEntityId, 'Merchant');
  const itemName = itemDef.name ?? itemComp.itemId;
  nextState = addMessage(
    nextState,
    `Bought ${itemName} from ${shopName} for ${formatCurrency(price, currencyCfg)}.`,
    MessageLogCategory.System
  );

  const event: ApplyResolvedEvent = {
    type: GameEventType.ApplyResolved,
    entityId: buyerId,
    verb: 'buy',
    target: { type: 'entity', entityId: shopEntityId },
    toolEntityId: itemEntityId
  };

  return { state: nextState, success: true, events: [event] };
}

/**
 * Executes a sale of an item from a seller's inventory to a merchant's `ShopComponent.inventory`.
 */
export function executeSellItem(
  state: GameState,
  sellerId: EntityId,
  shopEntityId: EntityId,
  itemEntityId: EntityId
): { readonly state: GameState; readonly success: boolean; readonly events?: readonly GameEvent[] } {
  const shop = getComponent(state, shopEntityId, ComponentType.Shop) as ShopComponent | undefined;
  const sellerInv = getComponent(state, sellerId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!shop || !sellerInv) {
    return {
      state: addMessage(state, 'Unable to trade here.', MessageLogCategory.System),
      success: false
    };
  }

  if (!sellerInv.items.includes(itemEntityId)) {
    return {
      state: addMessage(state, 'You do not carry that item.', MessageLogCategory.System),
      success: false
    };
  }

  const sellerEquip = getComponent(state, sellerId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (sellerEquip && sellerEquip.slots.some((s) => s.equippedItem === itemEntityId)) {
    return {
      state: addMessage(state, 'Unequip that item before selling it.', MessageLogCategory.System),
      success: false
    };
  }

  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  const itemDef = itemComp ? state.campaign.items[itemComp.itemId] : undefined;
  if (!itemComp || !itemDef) {
    return { state, success: false };
  }

  const isBuyable =
    !itemDef.currencyGrant &&
    (shop.buyTags.length === 0 || (itemDef.tags !== undefined && itemDef.tags.some((t) => shop.buyTags.includes(t))));
  if (!isBuyable) {
    return {
      state: addMessage(state, 'The merchant is not interested in buying that item.', MessageLogCategory.System),
      success: false
    };
  }

  const currencyCfg = resolveCurrencyConfig(state);
  const sellPrice = getEffectiveItemPriceInBaseUnits(state, itemDef, shopEntityId, sellerId, true, itemComp);
  if (sellPrice <= 0) {
    return {
      state: addMessage(state, 'That item has no resale value.', MessageLogCategory.System),
      success: false
    };
  }

  const eligibility = evaluateMerchantBuybackEligibility(
    state,
    shopEntityId,
    itemDef,
    sellPrice,
    sellerId,
    itemEntityId
  );
  if (!eligibility.allowed) {
    return {
      state: addMessage(
        state,
        eligibility.reason ?? 'The merchant cannot afford that item.',
        MessageLogCategory.System
      ),
      success: false
    };
  }

  let nextState = addEntityCurrency(state, sellerId, sellPrice).state;

  const latestSellerInv = getComponent(nextState, sellerId, ComponentType.Inventory) as InventoryComponent;
  nextState = addComponent(nextState, sellerId, {
    ...latestSellerInv,
    items: latestSellerInv.items.filter((id) => id !== itemEntityId)
  });

  const latestShop = getComponent(nextState, shopEntityId, ComponentType.Shop) as ShopComponent;
  const updatedShop = applyShopReadyCashDelta(
    eligibility.economyProfile,
    {
      ...latestShop,
      inventory: [...latestShop.inventory, itemEntityId]
    },
    -sellPrice
  );
  nextState = addComponent(nextState, shopEntityId, updatedShop);

  const npcMemory = getComponent(nextState, shopEntityId, ComponentType.Memory) as MemoryComponent | undefined;
  if (npcMemory) {
    nextState = addComponent(nextState, shopEntityId, {
      ...npcMemory,
      timesTraded: (npcMemory.timesTraded ?? 0) + 1
    });
  }

  const shopName = resolveEntityDisplayName(nextState, shopEntityId, 'Merchant');
  const itemName = resolveEntityDisplayName(nextState, itemEntityId, itemComp.itemId);
  nextState = addMessage(
    nextState,
    `Sold ${itemName} to ${shopName} for ${formatCurrency(sellPrice, currencyCfg)}.`,
    MessageLogCategory.System
  );

  const event: ApplyResolvedEvent = {
    type: GameEventType.ApplyResolved,
    entityId: sellerId,
    verb: 'sell',
    target: { type: 'entity', entityId: shopEntityId },
    toolEntityId: itemEntityId
  };

  return { state: nextState, success: true, events: [event] };
}

/**
 * Resolves a trade social/haggling attempt (`appraise`, `diplomacy`, `bluff`, `intimidate`),
 * delegating to the active ruleset cartridge when implemented or falling back to Console personality contest.
 */
export function executeTradeSocialAction(
  state: GameState,
  actorId: EntityId,
  shopEntityId: EntityId,
  skillId: string
): { readonly state: GameState; readonly success: boolean; readonly events?: readonly GameEvent[] } {
  const rulesetOutcome = getActiveRuleset(state).resolveTradeSocialSkill?.(state, actorId, shopEntityId, skillId);
  if (rulesetOutcome) {
    const event: ApplyResolvedEvent = {
      type: GameEventType.ApplyResolved,
      entityId: actorId,
      verb: TRADE_SKILL_EVENT_VERB[skillId] ?? 'haggle',
      target: { type: 'entity', entityId: shopEntityId }
    };
    return { state: rulesetOutcome.state, success: rulesetOutcome.success, events: [event] };
  }

  const memory =
    (getComponent(state, shopEntityId, ComponentType.Memory) as MemoryComponent | undefined) ??
    createDefaultMemoryComponent();
  const haggleStatus = getTradeSkillHaggleStatus(memory, skillId);
  if (!haggleStatus.canAttempt) {
    const refusal = haggleStatus.locked
      ? 'This merchant refuses to revisit that negotiation tactic.'
      : 'You cannot press that negotiation further with this merchant.';
    return {
      state: addMessage(state, refusal, MessageLogCategory.System),
      success: false
    };
  }

  const roll = rng.getUniform() * CONSOLE_HAGGLE_ROLL_SCALE;
  const threshold = skillId === 'appraise' ? CONSOLE_APPRAISE_SUCCESS_THRESHOLD : CONSOLE_HAGGLE_SUCCESS_THRESHOLD;
  const success = roll >= threshold;
  const currentMod = memory.sessionMarkupModifier ?? 0;
  const nextMod = clampSessionMarkup(
    currentMod + (success ? CONSOLE_HAGGLE_DISCOUNT_DELTA : CONSOLE_HAGGLE_PENALTY_DELTA)
  );
  const becameAnnoyed = !success && rng.getUniform() < CONSOLE_HAGGLE_FAIL_ANNOYED_CHANCE;

  let nextState = addComponent(state, shopEntityId, {
    ...memory,
    sessionMarkupModifier: nextMod,
    facts: recordTradeHaggleOutcomeFacts(memory.facts, skillId, success),
    ...(becameAnnoyed ? { annoyedDuration: HAGGLE_ANNOYED_DURATION } : {})
  });
  nextState = addMessage(
    nextState,
    success
      ? `Your ${skillId} succeeds — merchant drops prices temporarily.`
      : `Your ${skillId} backfires — merchant raises prices!`,
    MessageLogCategory.System
  );
  return { state: nextState, success };
}

/**
 * Restocks a shop if it is completely empty.
 * Either magically restocks the inventory or generates a dynamic fetch quest.
 */
export function restockShop(state: GameState, shopEntityId: EntityId): GameState {
  const shop = getComponent(state, shopEntityId, ComponentType.Shop) as ShopComponent | undefined;
  if (!shop) return state;

  if (shop.inventory.length > 0) return state; // Only restock if completely empty

  if (shop.buyTags.length === 0) return state; // Can't procedurally restock if they don't buy anything

  const currencyCfg = resolveCurrencyConfig(state);
  const shopEco = resolveShopEconomyProfile(state, shop, state.currentAreaId);
  // Find items that match buyTags (excluding monetary tokens) and respect settlement GP limit
  const validItems = filterItemsBySettlementGpLimit(
    state.campaign.items,
    shop.buyTags,
    shopEco?.gpLimitInBaseUnits,
    currencyCfg
  );

  if (validItems.length === 0) return state;

  // 50% chance to just magically restock standard items, 50% chance to post a fetch quest
  const shouldPostQuest = rng.getUniform() > 0.5;

  let nextState = state;

  if (!shouldPostQuest) {
    // Magically restock 1-3 items and replenish settlement ready cash register
    const amount = Math.floor(rng.getUniform() * 3) + 1;
    const newItems: EntityId[] = [...shop.inventory];

    for (let i = 0; i < amount; i++) {
      const itemDef = rng.getItem([...validItems])!;
      let itemEntityId: EntityId;
      [nextState, itemEntityId] = spawnItem(nextState, itemDef.id, 0, 0);
      nextState = removeComponent(nextState, itemEntityId, ComponentType.Position);
      newItems.push(itemEntityId);
    }

    const replenished = replenishShopReadyCash(
      shopEco,
      {
        ...shop,
        inventory: newItems
      },
      true
    );
    nextState = addComponent(nextState, shopEntityId, replenished);
  } else {
    nextState = addComponent(nextState, shopEntityId, replenishShopReadyCash(shopEco, shop, true));
    // Post a fetch quest to the dynamic quests
    const targetItemDef = rng.getItem([...validItems])!;
    const amount = Math.floor(rng.getUniform() * 3) + 1;

    const questId = `dyn_restock_${shopEntityId}_${nextState.nextQuestId}`;

    const shopName = resolveEntityDisplayName(nextState, shopEntityId, 'Merchant');

    const quest: Quest = {
      id: questId,
      title: `Supply Run for ${shopName}`,
      description: `${shopName} is completely out of stock and needs ${amount}x ${targetItemDef.name ?? targetItemDef.id}.`,
      objectives: [
        {
          id: 'obj_0',
          type: 'gather',
          targetId: targetItemDef.id,
          requiredAmount: amount,
          description: `Bring ${amount}x ${targetItemDef.name ?? targetItemDef.id} to ${shopName}.`
        }
      ],
      rewards: [
        {
          type: 'xp',
          amount: (targetItemDef.baseValue ?? 10) * amount * 2
        }
      ]
    };

    nextState = {
      ...nextState,
      nextQuestId: nextState.nextQuestId + 1,
      dynamicQuests: {
        ...nextState.dynamicQuests,
        [questId]: quest
      }
    };

    const playerEntities = nextState.entities.filter((e) => isPlayerEntity(nextState, e));
    const playerId = playerEntities[0];
    if (playerId !== undefined) {
      nextState = grantQuest(nextState, playerId, questId);
      nextState = addMessage(
        nextState,
        `${shopName} posted a request: "Out of stock! I need ${amount}x ${targetItemDef.name ?? targetItemDef.id}."`,
        MessageLogCategory.System
      );
    }
  }

  return nextState;
}
