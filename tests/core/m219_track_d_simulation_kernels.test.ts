import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { getEntitiesAtPosition } from '../../src/core/ecs/ecs_spatial.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { rng } from '../../src/core/rng.ts';
import { createBlankSlateCampaign } from '../../src/editor/blank_slate_campaign.ts';
import { DefaultSciFiUIAdapter } from '../../src/rulesets/classic/ui/classic_ui_adapter.ts';
import { processDamageSystem } from '../../src/systems/damage.system.ts';
import { processDeathSystem, processDyingAndStabilizationTick } from '../../src/systems/death.system.ts';
import {
  evaluateInventoryCapacity,
  getEffectiveCapacity,
  grantAndEquipItemToActor,
  grantItemToActorInventory,
  processPickUpIntent
} from '../../src/systems/inventory.system.ts';
import { runActorTurnStart } from '../../src/systems/lifecycle.system.ts';
import { displaceEntitiesTransaction } from '../../src/systems/movement_displacement.ts';
import { executeBuyItem } from '../../src/systems/shop.system.ts';
import {
  addOrUpdateSocialBond,
  adjustDirectedSocialAxis,
  getIncomingSocialEdges,
  hasAnySocialGraphReferenceTo,
  pruneSocialGraphOnSave,
  removeSocialBond
} from '../../src/systems/social/social_graph.system.ts';
import {
  type Component,
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type PositionComponent,
  type ShopComponent
} from '../../src/types/components.types.ts';
import { GameEventType, type EntityDiedEvent } from '../../src/types/events.types.ts';
import type { CampaignData } from '../../src/types/campaign.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { buildOpenArenaState } from '../_helpers/fixtures.ts';

function buildD1Campaign(overrides?: Partial<CampaignData>): CampaignData {
  const base = createBlankSlateCampaign('classic');
  return {
    ...base,
    items: {
      ...base.items,
      travel_pack: {
        id: 'travel_pack',
        name: 'Travel Pack',
        unidentifiedName: 'Pack',
        description: 'Adds 4 inventory slots.',
        glyph: ']',
        fg: '#c0a060',
        bg: 'transparent',
        category: 'equipment',
        tags: ['container'],
        weight: 2,
        baseValue: 20,
        equippable: {
          slot: 'torso',
          carryBonus: 4,
          carryWeightBonusLbs: 15
        }
      },
      iron_ingot: {
        id: 'iron_ingot',
        name: 'Iron Ingot',
        unidentifiedName: 'Heavy Bar',
        description: 'A dense 15 lb bar of iron.',
        glyph: '=',
        fg: '#95a5a6',
        bg: 'transparent',
        category: 'misc',
        tags: ['metal'],
        weight: 15,
        baseValue: 5
      }
    },
    ...overrides
  };
}

describe('Milestone 219 — Track D1: Simulation & Lifecycle Kernels', () => {
  test('console:multi-entity-displacement-transaction swaps two entities atomically and rolls back all-or-nothing when blocked', () => {
    const campaign = buildD1Campaign();
    let { state } = buildOpenArenaState(campaign, { width: 12, height: 12, playerX: 1, playerY: 1 });
    let actorA: EntityId;
    let actorB: EntityId;
    [state, actorA] = spawnEntity(state, 'goblin', 3, 3);
    [state, actorB] = spawnEntity(state, 'goblin', 4, 3);

    // Place a solid wall at (0, 0) for the blocked transaction test
    const nextTiles = state.map.tiles.map((t) => (t.x === 0 && t.y === 0 ? { ...t, tileId: 'stone_wall' } : t));
    state = { ...state, map: { ...state.map, tiles: nextTiles } };

    const swapRes = displaceEntitiesTransaction({
      state,
      requests: [
        { entityId: actorA, targetX: 4, targetY: 3 },
        { entityId: actorB, targetX: 3, targetY: 3 }
      ],
      context: { isForced: false, isTeleport: true, sourceTag: 'benign_transposition' }
    });

    expect(swapRes.moved).toBe(true);
    expect(swapRes.stopReason).toBe('completed');
    const posA = getComponent(swapRes.state, actorA, ComponentType.Position) as PositionComponent;
    const posB = getComponent(swapRes.state, actorB, ComponentType.Position) as PositionComponent;
    expect({ x: posA.x, y: posA.y }).toEqual({ x: 4, y: 3 });
    expect({ x: posB.x, y: posB.y }).toEqual({ x: 3, y: 3 });
    expect(getEntitiesAtPosition(swapRes.state, 4, 3)).toContain(actorA);
    expect(getEntitiesAtPosition(swapRes.state, 4, 3)).not.toContain(actorB);
    expect(getEntitiesAtPosition(swapRes.state, 3, 3)).toContain(actorB);
    expect(getEntitiesAtPosition(swapRes.state, 3, 3)).not.toContain(actorA);

    // Now attempt a two-entity move where actorB's destination is a solid wall (0, 0)
    const blockedRes = displaceEntitiesTransaction({
      state: swapRes.state,
      requests: [
        { entityId: actorA, targetX: 5, targetY: 3 },
        { entityId: actorB, targetX: 0, targetY: 0 }
      ],
      context: { isForced: false, isTeleport: true, sourceTag: 'dimension_shuffle' }
    });

    expect(blockedRes.moved).toBe(false);
    expect(blockedRes.stopReason).toBe('solid_obstacle');
    // Neither entity moved (all-or-nothing) and spatialIndex stayed consistent
    const afterBlockedA = getComponent(blockedRes.state, actorA, ComponentType.Position) as PositionComponent;
    const afterBlockedB = getComponent(blockedRes.state, actorB, ComponentType.Position) as PositionComponent;
    expect({ x: afterBlockedA.x, y: afterBlockedA.y }).toEqual({ x: 4, y: 3 });
    expect({ x: afterBlockedB.x, y: afterBlockedB.y }).toEqual({ x: 3, y: 3 });
    expect(getEntitiesAtPosition(blockedRes.state, 5, 3)).not.toContain(actorA);
    expect(getEntitiesAtPosition(blockedRes.state, 4, 3)).toContain(actorA);
    expect(getEntitiesAtPosition(blockedRes.state, 3, 3)).toContain(actorB);
  });

  test('console:dying-and-stabilization-state transitions to dying, round-trips through save/load, stabilizes or dies once with unified death payload', () => {
    const base = buildD1Campaign();
    const campaign: CampaignData = {
      ...base,
      rules: {
        ...base.rules,
        vitality: {
          naturalHealingPerRound: 0,
          restHealingBonus: 0,
          bleedCheckIntervalTurns: 1,
          dyingEnabledForActors: 'all',
          defaultDeathThresholdHp: -5,
          defaultStabilizationChance: 0,
          defaultDyingBleedPerTurn: 1
        }
      }
    };

    const arena = buildOpenArenaState(campaign, { width: 12, height: 12, playerX: 2, playerY: 2 });
    let state = arena.state;
    const playerId = arena.playerId;
    let victimId: EntityId;
    [state, victimId] = spawnEntity(state, 'goblin', 5, 5);
    const initialFighter = getComponent(state, victimId, ComponentType.Fighter) as FighterComponent;

    // Deal exact HP + 1 damage so victim drops to -1 HP (above -5 death threshold)
    state = addComponent(state, victimId, {
      type: ComponentType.Damage,
      instances: [{ amount: initialFighter.hp + 1, sourceEntityId: playerId, tags: ['melee', 'slashing'] }]
    });
    state = processDamageSystem(state);
    state = processDeathSystem(state);

    // Victim must be alive in entities array with vitalityState === 'dying' (not immediately dead)
    expect(state.entities).toContain(victimId);
    const downedFighter = getComponent(state, victimId, ComponentType.Fighter) as FighterComponent;
    expect(downedFighter.hp).toBe(-1);
    expect(downedFighter.vitalityState).toBe('dying');
    expect(state.events.filter((e) => e.type === GameEventType.EntityDied)).toHaveLength(0);

    // Save/load round-trip preserves dying vitalityState and deathThresholdHp
    const roundTripped = deserializeGameState(serializeGameState(state), campaign);
    const reloadedFighter = getComponent(roundTripped, victimId, ComponentType.Fighter) as FighterComponent;
    expect(reloadedFighter.vitalityState).toBe('dying');
    expect(reloadedFighter.hp).toBe(-1);
    expect(reloadedFighter.deathThresholdHp).toBe(-5);

    // Branch A: Stabilization (100% chance) transitions dying -> stable once and stops bleeding
    const stableCampaign: CampaignData = {
      ...campaign,
      rules: {
        ...campaign.rules,
        vitality: {
          ...campaign.rules.vitality!,
          defaultStabilizationChance: 1
        }
      }
    };
    let stableState: GameState = { ...roundTripped, campaign: stableCampaign };
    stableState = processDyingAndStabilizationTick(stableState, victimId);
    const stabilizedFighter = getComponent(stableState, victimId, ComponentType.Fighter) as FighterComponent;
    expect(stabilizedFighter.vitalityState).toBe('stable');
    expect(stabilizedFighter.hp).toBe(-1);
    // Subsequent tick while stable does not bleed further
    stableState = processDyingAndStabilizationTick(stableState, victimId);
    expect((getComponent(stableState, victimId, ComponentType.Fighter) as FighterComponent).hp).toBe(-1);

    // Branch B: Continue bleeding on original 0%-stabilization state until reaching -5 HP -> single death pass
    let bleedState = roundTripped;
    for (let turn = 0; turn < 4; turn++) {
      bleedState = runActorTurnStart(bleedState, victimId);
    }
    expect(bleedState.entities).not.toContain(victimId);
    const deathEvents = bleedState.events.filter((e) => e.type === GameEventType.EntityDied) as EntityDiedEvent[];
    expect(deathEvents).toHaveLength(1);
    expect(deathEvents[0]!.victimId).toBe(victimId);
    expect(deathEvents[0]!.killerId).toBe(playerId);
    expect(deathEvents[0]!.causeOfDeath).toBeTruthy();
    expect(deathEvents[0]!.xpGranted).toBeGreaterThan(0);

    // Calling processDeathSystem a second time is idempotent (no duplicate death event)
    const afterSecondDeathPass = processDeathSystem(bleedState);
    expect(afterSecondDeathPass.events.filter((e) => e.type === GameEventType.EntityDied)).toHaveLength(1);
  });

  test('console:inventory-capacity-encumbrance-parity enforces equippable.carryBonus and reconciles weight limit across pickup, grant, and UIInventoryModel', () => {
    const base = buildD1Campaign();
    const campaign: CampaignData = {
      ...base,
      rules: {
        ...base.rules,
        inventory: {
          capacityMode: 'slots_and_weight',
          defaultMaxWeightLbs: 20,
          enforceWeightLimitOnPickup: true,
          weightBonusPerCarrySlotLbs: 0
        }
      }
    };

    const arena = buildOpenArenaState(campaign, { width: 12, height: 12, playerX: 3, playerY: 3 });
    let state = arena.state;
    const playerId = arena.playerId;
    const playerPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;

    // Set base capacity to 1 slot to test equippable.carryBonus precisely
    state = addComponent(state, playerId, {
      type: ComponentType.Inventory,
      items: [],
      baseCapacity: 1
    } as InventoryComponent);

    expect(getEffectiveCapacity(state, playerId)).toBe(1);

    // Equip travel_pack (+4 carryBonus, +15 carryWeightBonusLbs, weight 2) through the live equip pipeline
    const packEquip = grantAndEquipItemToActor(state, playerId, 'travel_pack');
    expect(packEquip.equipped).toBe(true);
    state = packEquip.state;

    // Effective capacity increased by exactly carryBonus (1 + 4 = 5)
    expect(getEffectiveCapacity(state, playerId)).toBe(5);
    const evalAfterPack = evaluateInventoryCapacity(state, playerId);
    expect(evalAfterPack.maxSlots).toBe(5);
    expect(evalAfterPack.maxWeightLbs).toBe(35); // 20 base + 15 pack bonus

    // Grant 2 iron ingots (30 lbs total + 2 lbs pack = 32 lbs <= 35 lbs) -> both succeed
    const grant1 = grantItemToActorInventory(state, playerId, 'iron_ingot');
    expect(grant1.droppedOnGround).toBe(false);
    const grant2 = grantItemToActorInventory(grant1.state, playerId, 'iron_ingot');
    expect(grant2.droppedOnGround).toBe(false);
    state = grant2.state;

    // Spawn a 3rd iron ingot (15 lbs) at player's feet -> 32 + 15 = 47 > 35 -> weight rejection!
    let heavyIngotId: EntityId;
    [state, heavyIngotId] = spawnItem(state, 'iron_ingot', playerPos.x, playerPos.y);

    const uiModel = new DefaultSciFiUIAdapter().getInventoryData({ state, entityId: playerId });
    const evalBeforeThird = evaluateInventoryCapacity(state, playerId, { itemDelta: 1, weightDeltaLbs: 15 });
    expect(evalBeforeThird.canAccept).toBe(false);
    expect(evalBeforeThird.rejectionReason).toBe('over_weight');
    expect(uiModel.maxSlots).toBe(5);
    expect(uiModel.usedSlots).toBe(3); // equipped travel_pack + 2 iron ingots
    expect(uiModel.currentWeightLbs).toBe(32);
    expect(uiModel.maxWeightLbs).toBe(35);

    const pickupRes = processPickUpIntent(state, playerId);
    expect(pickupRes.success).toBe(false);
    const invAfterPickup = getComponent(pickupRes.state, playerId, ComponentType.Inventory) as InventoryComponent;
    expect(invAfterPickup.items).not.toContain(heavyIngotId);
    expect(invAfterPickup.items).toHaveLength(3);

    // Grant SPOC also rejects the 3rd heavy ingot (drops it on ground instead of accepting into pack)
    const grant3 = grantItemToActorInventory(pickupRes.state, playerId, 'iron_ingot');
    expect(grant3.droppedOnGround).toBe(true);

    // Shop purchase SPOC also rejects overweight purchase through evaluateInventoryCapacity
    let shopState = pickupRes.state;
    let merchantId: EntityId;
    let shopIngotId: EntityId;
    [shopState, merchantId] = spawnEntity(shopState, 'goblin', playerPos.x + 1, playerPos.y);
    [shopState, shopIngotId] = spawnItem(shopState, 'iron_ingot', playerPos.x + 1, playerPos.y);
    shopState = addComponent(shopState, merchantId, {
      type: ComponentType.Shop,
      inventory: [shopIngotId],
      markup: 1,
      buybackRate: 0.5
    } as ShopComponent);
    const buyerInv = getComponent(shopState, playerId, ComponentType.Inventory) as InventoryComponent;
    shopState = addComponent(shopState, playerId, {
      ...buyerInv,
      currencyBalance: 10_000
    });
    const buyRes = executeBuyItem(shopState, playerId, merchantId, shopIngotId);
    expect(buyRes.success).toBe(false);
    expect(buyRes.state.messages[buyRes.state.messages.length - 1]?.text).toContain('weight');
  });

  test('console:incoming-social-edge-query resolves reverse edges accurately across mutations, bond removal, and save pruning', () => {
    const campaign = buildD1Campaign();
    let { state } = buildOpenArenaState(campaign, { width: 12, height: 12, playerX: 1, playerY: 1 });
    rng.setSeed(21944);
    let targetId: EntityId;
    let sourceA: EntityId;
    let sourceB: EntityId;
    let bystander: EntityId;
    [state, targetId] = spawnEntity(state, 'goblin', 3, 3);
    [state, sourceA] = spawnEntity(state, 'goblin', 4, 3);
    [state, sourceB] = spawnEntity(state, 'goblin', 5, 3);
    [state, bystander] = spawnEntity(state, 'goblin', 6, 3);

    state = adjustDirectedSocialAxis(state, sourceA, targetId, 'trust', 25);
    state = addOrUpdateSocialBond(state, sourceA, targetId, { bondKind: 'ally', strength: 50 });
    state = adjustDirectedSocialAxis(state, sourceB, targetId, 'fear', 40);
    // Bystander points at sourceA, NOT targetId
    state = adjustDirectedSocialAxis(state, bystander, sourceA, 'trust', 15);

    const initialIncoming = getIncomingSocialEdges(state, targetId);
    expect(initialIncoming.map((r) => r.sourceEntityId).sort((a, b) => a - b)).toEqual(
      [sourceA, sourceB].sort((a, b) => a - b)
    );
    const recA = initialIncoming.find((r) => r.sourceEntityId === sourceA)!;
    const recB = initialIncoming.find((r) => r.sourceEntityId === sourceB)!;
    expect(recA.edge.axes['trust']).toBe(25);
    expect(recA.edge.bonds.some((b) => b.bondKind === 'ally')).toBe(true);
    expect(recB.edge.axes['fear']).toBe(40);

    // Mutate axis & remove bond -> WeakMap cache invalidates cleanly for new immutable GameState
    state = adjustDirectedSocialAxis(state, sourceA, targetId, 'trust', 10);
    state = removeSocialBond(state, sourceA, targetId, 'ally');
    const afterMutation = getIncomingSocialEdges(state, targetId);
    const updatedRecA = afterMutation.find((r) => r.sourceEntityId === sourceA)!;
    expect(updatedRecA.edge.axes['trust']).toBe(35);
    expect(updatedRecA.edge.bonds).toHaveLength(0);

    // Prune social graphs with targetId + sourceA + sourceB reachable -> incoming query stays exact;
    // when targetId is excluded from reachableEntityIds, incoming query clears.
    const prunedKeepingTarget = pruneSocialGraphOnSave(state, new Set([targetId, sourceA, sourceB]));
    const afterPruneKeep = getIncomingSocialEdges(prunedKeepingTarget, targetId);
    expect(afterPruneKeep.map((r) => r.sourceEntityId).sort((a, b) => a - b)).toEqual(
      [sourceA, sourceB].sort((a, b) => a - b)
    );

    const prunedDroppingTarget = pruneSocialGraphOnSave(state, new Set([sourceA, sourceB]));
    expect(getIncomingSocialEdges(prunedDroppingTarget, targetId)).toHaveLength(0);

    // Dormant area bucket is also indexed by getIncomingSocialEdges and hasAnySocialGraphReferenceTo
    const dormantSourceId = 9001 as EntityId;
    const dormantComponents = new Map<EntityId, Readonly<Record<string, Component>>>();
    dormantComponents.set(dormantSourceId, {
      [ComponentType.SocialGraph]: {
        type: ComponentType.SocialGraph,
        edges: {
          [String(targetId)]: {
            targetEntityId: targetId,
            axes: { trust: 20 },
            bonds: [],
            modifiers: [],
            lastInteractionTurn: 1
          }
        }
      }
    });
    const dormantAreas = new Map(prunedDroppingTarget.areas);
    dormantAreas.set('dormant_test_area', {
      map: prunedDroppingTarget.map,
      entities: [dormantSourceId],
      components: dormantComponents,
      spatialIndex: new Map(),
      lastVisitedTurn: 0
    });
    const withDormantArea: GameState = {
      ...prunedDroppingTarget,
      areas: dormantAreas
    };
    const dormantIncoming = getIncomingSocialEdges(withDormantArea, targetId);
    expect(dormantIncoming.map((r) => r.sourceEntityId)).toEqual([dormantSourceId]);
    expect(hasAnySocialGraphReferenceTo(withDormantArea, targetId)).toBe(true);
  });
});
