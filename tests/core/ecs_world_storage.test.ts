import { afterEach, describe, expect, it } from 'bun:test';
import { resetInMemoryChunkStore } from '../../src/core/chunk_store.ts';
import { addComponent, createEntity, getComponent, getPlayerEntityId, removeComponent } from '../../src/core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../src/core/ecs/ecs_display.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { collectOwnedEntityIds } from '../../src/core/ecs/ecs_ownership.ts';
import { getEntitiesAtPosition } from '../../src/core/ecs/ecs_spatial.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { moveToLimbo, wakeEntityIntoActiveArea } from '../../src/core/ecs/ecs_world_limbo.ts';
import { relocateEntityToActiveArea } from '../../src/core/ecs/ecs_world_relocation.ts';
import { removeEntityFromWorld } from '../../src/core/ecs/ecs_world_removal.ts';
import {
  getWorldEntityComponent,
  isEntityIdInUse,
  locateEntityInWorld,
  updateEntityComponentsInWorld
} from '../../src/core/ecs/ecs_world_storage.ts';
import {
  forEachWorldEntity,
  mapAllWorldEntityComponents,
  someWorldEntityComponents
} from '../../src/core/ecs/ecs_world_traversal.ts';
import { cancelPendingSave } from '../../src/core/persistence_service.ts';
import {
  deserializeGameState,
  pruneExpiredThoughtsFromState,
  pruneOrphanEntities,
  serializeGameState
} from '../../src/core/save.ts';
import { initRNG } from '../../src/core/rng.ts';
import { initEngine } from '../../src/core/scheduler.ts';
import { clearStreamingPrefetchCache, updateStreamingWorldWindow } from '../../src/systems/map/chunk_streaming.ts';
import { processChangeAreaIntent } from '../../src/systems/map.system.ts';
import { fillVacancy } from '../../src/systems/nemesis/nemesis_hierarchy.ts';
import { processNemesisSystem } from '../../src/systems/nemesis/nemesis_tracker.ts';
import { findAllNemeses, removeNemesisEntity } from '../../src/systems/rivalry/query.ts';
import { processRivalryGeneration } from '../../src/systems/rivalry/rivalry_scheduler.ts';
import { pruneSocialGraphOnSave } from '../../src/systems/social/social_graph.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemLegacyComponent,
  type LifeCycleComponent,
  type MemoryComponent,
  type PositionComponent,
  type SocialGraphComponent
} from '../../src/types/components.types.ts';
import { type EntityId, type GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { toSpatialKey } from '../../src/utils/grid.ts';
import { buildGameState, deepFreezeGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function giveInventoryAndEquippedSword(
  state: GameState,
  actorId: EntityId,
  itemIdToEquip: string,
  carriedItemId: string
): { readonly state: GameState; readonly swordId: EntityId; readonly potionId: EntityId } {
  let nextState = state;
  let swordId: EntityId;
  let potionId: EntityId;
  [nextState, swordId] = spawnItem(nextState, itemIdToEquip, 0, 0);
  [nextState, potionId] = spawnItem(nextState, carriedItemId, 0, 0);
  nextState = removeComponent(nextState, swordId, ComponentType.Position);
  nextState = removeComponent(nextState, potionId, ComponentType.Position);

  const inv = (getComponent(nextState, actorId, ComponentType.Inventory) as InventoryComponent | undefined) ?? {
    type: ComponentType.Inventory,
    items: [],
    baseCapacity: 10
  };
  nextState = addComponent(nextState, actorId, {
    ...inv,
    items: [...inv.items, potionId]
  });

  const existingEquip = getComponent(nextState, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (existingEquip && existingEquip.slots.length > 0) {
    const handIdx = existingEquip.slots.findIndex((s) => s.slotType === 'hand' && s.equippedItem === null);
    const targetIdx = handIdx >= 0 ? handIdx : 0;
    const targetSlot = existingEquip.slots[targetIdx]!;
    nextState = addComponent(nextState, actorId, {
      ...existingEquip,
      slots: [
        ...existingEquip.slots.slice(0, targetIdx),
        { ...targetSlot, equippedItem: swordId },
        ...existingEquip.slots.slice(targetIdx + 1)
      ]
    });
  } else {
    nextState = addComponent(nextState, actorId, {
      type: ComponentType.Equipment,
      slots: [{ id: 'hand_main', slotType: 'hand', equippedItem: swordId }]
    });
  }

  return { state: nextState, swordId, potionId };
}

describe('Tier 1 ECS World-Storage 5-Bucket SPOC, Ownership Closure & Guarded Relocation', () => {
  const campaign = loadCampaignFromDisk('default');

  afterEach(() => {
    resetInMemoryChunkStore();
    clearStreamingPrefetchCache();
    cancelPendingSave();
    initEngine();
  });

  it('locates, checks ID usage, and mutates a 2x2 dormant area actor with symmetric 3D spatialIndex sync', () => {
    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;
    const startAreaId = state.currentAreaId;
    const targetAreaId = Object.keys(campaign.areas).find((id) => id !== startAreaId)!;

    let giantId: EntityId;
    [state, giantId] = spawnEntity(state, 'troll', 4, 4);
    state = addComponent(state, giantId, {
      type: ComponentType.Position,
      x: 4,
      y: 4,
      z: 0,
      footprintWidth: 2,
      footprintHeight: 2
    });

    const movedToSecondArea = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId
    });
    expect(movedToSecondArea.success).toBe(true);
    const frozenBefore = deepFreezeGameState(movedToSecondArea.state);

    const located = locateEntityInWorld(frozenBefore, giantId);
    expect(located?.bucket).toBe('area');
    expect(located?.areaId).toBe(startAreaId);
    expect(isEntityIdInUse(frozenBefore, giantId)).toBe(true);
    expect(getWorldEntityComponent(frozenBefore, giantId, ComponentType.Position)?.footprintWidth).toBe(2);

    const updated = updateEntityComponentsInWorld(frozenBefore, giantId, (comps) => ({
      ...comps,
      [ComponentType.Position]: {
        ...(comps[ComponentType.Position] as PositionComponent),
        x: 8,
        y: 9,
        z: 1
      }
    }));

    const dormantArea = updated.areas.get(startAreaId)!;
    expect(dormantArea.spatialIndex.get(toSpatialKey(4, 4, 0)) ?? []).not.toContain(giantId);
    expect(dormantArea.spatialIndex.get(toSpatialKey(5, 5, 0)) ?? []).not.toContain(giantId);
    expect(dormantArea.spatialIndex.get(toSpatialKey(8, 9, 1))).toContain(giantId);
    expect(dormantArea.spatialIndex.get(toSpatialKey(9, 10, 1))).toContain(giantId);
  });

  it('removes evicted chunk roots with owned closures and scrubs parent pointers on partial child deletion', () => {
    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;

    const enterFrontier = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: 'endless_frontier',
      targetX: 0,
      targetY: 0
    });
    expect(enterFrontier.success).toBe(true);
    state = enterFrontier.state;

    // Spawn nemesis orc (root + sword + potion) and bystander orc (root + sword + potion) in chunk (0,0,0)
    let nemesisId: EntityId;
    [state, nemesisId] = spawnEntity(state, 'orc', 2, 2);
    const nemGear = giveInventoryAndEquippedSword(state, nemesisId, 'short_sword', 'health_potion');
    state = addComponent(nemGear.state, nemesisId, {
      type: ComponentType.Nemesis,
      hierarchyId: 'warband',
      rankId: 'captain',
      tier: 1,
      cheatedDeathCount: 0,
      lastDeathTurn: 0
    });

    let bystanderId: EntityId;
    [state, bystanderId] = spawnEntity(state, 'orc', 3, 3);
    const bystanderGear = giveInventoryAndEquippedSword(state, bystanderId, 'short_sword', 'health_potion');
    state = bystanderGear.state;

    // Evict chunk (0,0,0) into active_evicted
    state = updateStreamingWorldWindow(state, -140, 0, { enablePrefetch: false });
    expect(locateEntityInWorld(state, nemesisId)?.bucket).toBe('active_evicted');
    expect(locateEntityInWorld(state, nemGear.swordId)?.bucket).toBe('active_evicted');
    expect(locateEntityInWorld(state, nemGear.swordId)?.isOwnedChild).toBe(true);
    expect(findAllNemeses(state).map((n) => n.entityId)).toContain(nemesisId);

    // Deleting nemesis removes root + owned items completely from active_evicted
    state = removeNemesisEntity(state, nemesisId);
    expect(locateEntityInWorld(state, nemesisId)).toBeUndefined();
    expect(locateEntityInWorld(state, nemGear.swordId)).toBeUndefined();
    expect(locateEntityInWorld(state, nemGear.potionId)).toBeUndefined();
    expect(findAllNemeses(state)).toHaveLength(0);

    // Deleting only bystander's equipped sword removes child and scrubs parent Equipment slot inside evicted chunk
    const removeChildRes = removeEntityFromWorld(state, bystanderGear.swordId);
    expect(removeChildRes.removedIds.has(bystanderGear.swordId)).toBe(true);
    state = removeChildRes.state;
    expect(locateEntityInWorld(state, bystanderGear.swordId)).toBeUndefined();
    const bystanderEquip = getWorldEntityComponent(state, bystanderId, ComponentType.Equipment);
    expect(bystanderEquip?.slots.some((s) => s.equippedItem === bystanderGear.swordId)).toBe(false);
    expect(locateEntityInWorld(state, bystanderGear.potionId)?.bucket).toBe('active_evicted');

    // Transitioning away moves chunk (0,0,0) into area_evicted and removeEntityFromWorld removes it cleanly there too
    state = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: 'safe_hub'
    }).state;
    expect(locateEntityInWorld(state, bystanderId)?.bucket).toBe('area_evicted');
    state = removeEntityFromWorld(state, [bystanderId]).state;
    expect(locateEntityInWorld(state, bystanderId)).toBeUndefined();
    expect(locateEntityInWorld(state, bystanderGear.potionId)).toBeUndefined();
  });

  it('preserves references held in active_evicted during orphan GC and prunes world-wide social/thought state via SPOC', () => {
    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;

    state = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: 'endless_frontier',
      targetX: 0,
      targetY: 0
    }).state;

    // Create a deceased founder kept in state.components (reachable only via ItemLegacy on an evicted actor's sword)
    let founderId: EntityId;
    [state, founderId] = createEntity(state);
    state = addComponent(state, founderId, {
      type: ComponentType.Identity,
      name: 'Aldric Vane',
      mannerisms: []
    });

    // Create a genuinely dead unreferenced orphan entity in state.components (not in state.entities)
    let deadOrphanId: EntityId;
    [state, deadOrphanId] = createEntity(state);
    state = addComponent(state, deadOrphanId, { type: ComponentType.Tags, tags: ['stray_orphan'] });
    state = { ...state, entities: state.entities.filter((id) => id !== founderId && id !== deadOrphanId) };

    let relicCarrierId: EntityId;
    [state, relicCarrierId] = spawnEntity(state, 'orc', 2, 2);
    const gear = giveInventoryAndEquippedSword(state, relicCarrierId, 'short_sword', 'health_potion');
    state = gear.state;

    const legacy: ItemLegacyComponent = {
      type: ComponentType.ItemLegacy,
      founderEntityId: founderId,
      founderName: 'Aldric Vane',
      consecratedTurn: 1,
      generationCount: 1,
      lineageOwnerNames: ['Aldric Vane'],
      notableDeeds: [],
      fameScore: 10,
      isDesignatedHeirloom: true,
      tracks: [],
      bonds: []
    };
    state = addComponent(state, gear.swordId, legacy);

    // Attach expired + live thoughts and a dead social edge onto relicCarrier before eviction
    const mem: MemoryComponent = {
      type: ComponentType.Memory,
      factionStandings: {},
      grudges: [],
      facts: [],
      knowledge: {},
      thoughts: [
        { turn: 1, eventSummary: 'Expired memory', stressDelta: -1, expiresAtTurn: 5 },
        { turn: 8, eventSummary: 'Fresh memory', stressDelta: 1, expiresAtTurn: 999 }
      ]
    };
    const social: SocialGraphComponent = {
      type: ComponentType.SocialGraph,
      edges: {
        [String(deadOrphanId)]: {
          targetEntityId: deadOrphanId,
          axes: { fondness: 15 },
          opinionModifiers: [],
          bonds: [],
          lastInteractionTurn: 1
        },
        [String(playerId)]: {
          targetEntityId: playerId,
          axes: { fondness: 20 },
          opinionModifiers: [],
          bonds: [],
          lastInteractionTurn: 1
        }
      }
    };
    state = addComponent(state, relicCarrierId, mem);
    state = addComponent(state, relicCarrierId, social);
    state = { ...state, globalTurn: 10 };

    // Evict chunk (0,0,0)
    state = updateStreamingWorldWindow(state, -140, 0, { enablePrefetch: false });
    expect(locateEntityInWorld(state, relicCarrierId)?.bucket).toBe('active_evicted');

    // Run orphan GC + thought pruning
    const sanitized = pruneExpiredThoughtsFromState(pruneOrphanEntities(state));
    expect(sanitized.components.has(founderId)).toBe(true);
    expect(sanitized.components.has(deadOrphanId)).toBe(false);

    const evictedMemory = getWorldEntityComponent(sanitized, relicCarrierId, ComponentType.Memory);
    expect(evictedMemory?.thoughts?.map((t) => t.eventSummary)).toEqual(['Fresh memory']);

    const evictedSocial = getWorldEntityComponent(sanitized, relicCarrierId, ComponentType.SocialGraph);
    expect(evictedSocial?.edges[String(deadOrphanId)]).toBeUndefined();
    expect(evictedSocial?.edges[String(playerId)]).toBeDefined();

    // No-op re-run preserves exact state reference (zero unnecessary COW allocations)
    expect(pruneExpiredThoughtsFromState(sanitized)).toBe(sanitized);
    expect(pruneSocialGraphOnSave(sanitized, new Set([playerId, deadOrphanId]))).toBe(sanitized);
  });

  it('Part A: preserves full ownership closure through moveToLimbo, wakeEntityIntoActiveArea, and processNemesisSystem', () => {
    let state = buildGameState(campaign);
    const startAreaId = state.currentAreaId;

    let nemesisId: EntityId;
    [state, nemesisId] = spawnEntity(state, 'orc', 6, 6);
    const gear = giveInventoryAndEquippedSword(state, nemesisId, 'short_sword', 'health_potion');
    state = addComponent(gear.state, nemesisId, {
      type: ComponentType.Identity,
      name: 'Azog',
      title: 'the Unbroken',
      mannerisms: []
    });
    state = addComponent(state, nemesisId, {
      type: ComponentType.Nemesis,
      hierarchyId: 'warband',
      rankId: 'warchief',
      tier: 2,
      cheatedDeathCount: 1,
      lastDeathTurn: 3,
      returnDelay: 1,
      targetAreaId: startAreaId
    });

    // Move to limbo and verify persistent closure
    let limboState = moveToLimbo(state, nemesisId, startAreaId);
    expect(locateEntityInWorld(limboState, nemesisId)?.bucket).toBe('persistent');
    expect(locateEntityInWorld(limboState, gear.swordId)?.bucket).toBe('persistent');
    expect(locateEntityInWorld(limboState, gear.potionId)?.bucket).toBe('persistent');

    // Direct wakeEntityIntoActiveArea wakes root AND owned equipment/inventory cleanly
    const wokenDirect = wakeEntityIntoActiveArea(limboState, nemesisId);
    expect(wokenDirect.woken).toBe(true);
    expect(wokenDirect.state.persistentEntities.has(nemesisId)).toBe(false);
    expect(wokenDirect.state.persistentEntities.has(gear.swordId)).toBe(false);
    expect(wokenDirect.state.persistentEntities.has(gear.potionId)).toBe(false);
    expect(locateEntityInWorld(wokenDirect.state, nemesisId)?.bucket).toBe('active');
    expect(locateEntityInWorld(wokenDirect.state, gear.swordId)?.bucket).toBe('active');
    expect(locateEntityInWorld(wokenDirect.state, gear.potionId)?.bucket).toBe('active');

    // Re-limbo and verify processNemesisSystem counts down returnDelay=1->0 and spawns root+owned on walkable tile
    limboState = moveToLimbo(state, nemesisId, startAreaId);
    const afterNemesisTick = processNemesisSystem(limboState);

    expect(afterNemesisTick.persistentEntities.has(nemesisId)).toBe(false);
    expect(afterNemesisTick.persistentEntities.has(gear.swordId)).toBe(false);
    expect(afterNemesisTick.persistentEntities.has(gear.potionId)).toBe(false);

    const pos = getComponent(afterNemesisTick, nemesisId, ComponentType.Position);
    expect(pos).toBeDefined();
    expect(getEntitiesAtPosition(afterNemesisTick, pos!.x, pos!.y, pos!.z ?? 0)).toContain(nemesisId);
    expect(getComponent(afterNemesisTick, gear.swordId, ComponentType.Position)).toBeUndefined();
    expect(getComponent(afterNemesisTick, gear.potionId, ComponentType.Position)).toBeUndefined();
    expect(resolveEntityDisplayName(afterNemesisTick, nemesisId)).toBe('Azog the Unbroken');
  });

  it('Part B: relocates across area and area_evicted with place/strip policies, companion splitting, and safety guards', () => {
    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;
    const hubAreaId = state.currentAreaId;
    const secondAreaId = Object.keys(campaign.areas).find((id) => id !== hubAreaId)!;

    // 1. Seed a dormant 'area' root (2x2), equipped sword, following companion (+item), and held companion
    let heroId: EntityId;
    [state, heroId] = spawnEntity(state, 'troll', 4, 4);
    state = addComponent(state, heroId, {
      type: ComponentType.Position,
      x: 4,
      y: 4,
      footprintWidth: 2,
      footprintHeight: 2
    });
    const heroGear = giveInventoryAndEquippedSword(state, heroId, 'short_sword', 'health_potion');
    state = heroGear.state;

    let followerId: EntityId;
    [state, followerId] = spawnEntity(state, 'goblin', 5, 4);
    state = addComponent(state, followerId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: heroId,
      tags: ['party_member'],
      stance: 'defensive'
    });

    let heldAllyId: EntityId;
    [state, heldAllyId] = spawnEntity(state, 'goblin', 6, 4);
    state = addComponent(state, heldAllyId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: heroId,
      tags: ['party_member'],
      stance: 'hold'
    });

    // Leave hubAreaId so all of them enter 'area' cold storage
    state = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: secondAreaId
    }).state;
    expect(locateEntityInWorld(state, heroId)?.bucket).toBe('area');

    // Relocate hero from dormant 'area' onto active floor at (7, 8)
    const placeRes = relocateEntityToActiveArea(state, heroId, {
      position: { mode: 'place', x: 7, y: 8, z: 0 },
      includeOwned: true,
      includeFollowingCompanions: true
    });
    expect(placeRes.relocated).toBe(true);
    expect(placeRes.sourceBucket).toBe('area');
    state = placeRes.state;

    // 2x2 footprint preserved on hero; follower moved; non-spatial gear has no ground Position; held ally stays in dormant area
    const heroPos = getComponent(state, heroId, ComponentType.Position);
    expect(heroPos?.x).toBe(7);
    expect(heroPos?.y).toBe(8);
    expect(heroPos?.footprintWidth).toBe(2);
    expect(heroPos?.footprintHeight).toBe(2);
    expect(getEntitiesAtPosition(state, 8, 9, 0)).toContain(heroId);
    expect(getComponent(state, followerId, ComponentType.Position)?.x).toBe(7);
    expect(getComponent(state, heroGear.swordId, ComponentType.Position)).toBeUndefined();
    expect(locateEntityInWorld(state, heldAllyId)?.bucket).toBe('area');
    expect(state.areas.get(hubAreaId)?.spatialIndex.get(toSpatialKey(4, 4, 0)) ?? []).not.toContain(heroId);

    // 2. Now set up 'area_evicted' with a root + potion + follower companion + follower's item
    state = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: 'endless_frontier',
      targetX: 0,
      targetY: 0
    }).state;

    let banditLeaderId: EntityId;
    [state, banditLeaderId] = spawnEntity(state, 'orc', 2, 2, undefined, ['health_potion']);
    const leaderPotionId = (getComponent(state, banditLeaderId, ComponentType.Inventory) as InventoryComponent).items[0]!;
    let packedAllyId: EntityId;
    [state, packedAllyId] = spawnEntity(state, 'goblin', 3, 2, undefined, ['health_potion']);
    const allyPotionId = (getComponent(state, packedAllyId, ComponentType.Inventory) as InventoryComponent).items[0]!;
    state = addComponent(state, packedAllyId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: banditLeaderId,
      tags: ['hireling'],
      stance: 'defensive'
    });

    // Evict chunk (0,0,0), verify packed ownership closure includes packedAlly + allyPotion, then travel to safe_hub -> area_evicted
    state = updateStreamingWorldWindow(state, -140, 0, { enablePrefetch: false });
    expect(collectOwnedEntityIds(state, banditLeaderId)).toContain(packedAllyId);
    expect(collectOwnedEntityIds(state, banditLeaderId)).toContain(allyPotionId);

    state = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: hubAreaId
    }).state;
    expect(locateEntityInWorld(state, banditLeaderId)?.bucket).toBe('area_evicted');
    expect(someWorldEntityComponents(state, (id) => id === packedAllyId)).toBe(true);

    // Guard check: attempting to relocate owned child or root with includeOwned=false from evicted chunk is blocked
    const blockedChild = relocateEntityToActiveArea(state, leaderPotionId, { position: { mode: 'strip' } });
    expect(blockedChild.relocated).toBe(false);
    expect(blockedChild.blockedReason).toBe('owned_child_in_evicted_chunk');

    const blockedSplitOwned = relocateEntityToActiveArea(state, banditLeaderId, {
      position: { mode: 'strip' },
      includeOwned: false
    });
    expect(blockedSplitOwned.relocated).toBe(false);
    expect(blockedSplitOwned.blockedReason).toBe('owned_child_in_evicted_chunk');

    // Relocate banditLeader with mode:'strip' and includeFollowingCompanions:false -> stays companion subtree packed in area_evicted
    const stripRes = relocateEntityToActiveArea(state, banditLeaderId, {
      position: { mode: 'strip' },
      includeOwned: true,
      includeFollowingCompanions: false
    });
    expect(stripRes.relocated).toBe(true);
    expect(stripRes.sourceBucket).toBe('area_evicted');
    state = stripRes.state;

    expect(locateEntityInWorld(state, banditLeaderId)?.bucket).toBe('active');
    expect(getComponent(state, banditLeaderId, ComponentType.Position)).toBeUndefined();
    expect(locateEntityInWorld(state, leaderPotionId)?.bucket).toBe('active');
    expect(locateEntityInWorld(state, packedAllyId)?.bucket).toBe('area_evicted');
    expect(locateEntityInWorld(state, allyPotionId)?.bucket).toBe('area_evicted');

    // Confirm forEachWorldEntity sees no duplicate root IDs
    const seenCounts = new Map<EntityId, number>();
    forEachWorldEntity(state, (id) => {
      seenCounts.set(id, (seenCounts.get(id) ?? 0) + 1);
    });
    expect(seenCounts.get(banditLeaderId)).toBe(1);
    expect(seenCounts.get(packedAllyId)).toBe(1);
  });

  it('guards split closures and scrubs surviving parent pointers across area/persistent, strips stray item positions, chains evicted followers, preserves LifeCycle IDs on save, and consolidates fillVacancy + rivalry scheduling', () => {
    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;
    const hubAreaId = state.currentAreaId;
    const secondAreaId = Object.keys(campaign.areas).find((id) => id !== hubAreaId)!;

    // Low #4: Removing a componentless dangling ID avoids cloning components/spatialIndex
    const danglingId = 999991 as EntityId;
    const withDangling: GameState = { ...state, entities: [...state.entities, danglingId] };
    const cleanedDangling = removeEntityFromWorld(withDangling, danglingId);
    expect(cleanedDangling.removedCount).toBe(1);
    expect(cleanedDangling.state.entities).not.toContain(danglingId);
    expect(cleanedDangling.state.components).toBe(withDangling.components);
    expect(cleanedDangling.state.spatialIndex).toBe(withDangling.spatialIndex);

    // H1: Seed dormant 'area' merchant with equipped sword and verify !includeOwned guard + child extraction pointer scrub
    let merchantId: EntityId;
    [state, merchantId] = spawnEntity(state, 'orc', 4, 4);
    const merchantGear = giveInventoryAndEquippedSword(state, merchantId, 'short_sword', 'health_potion');
    state = merchantGear.state;

    state = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: secondAreaId
    }).state;
    expect(locateEntityInWorld(state, merchantId)?.bucket).toBe('area');

    const splitAreaBlocked = relocateEntityToActiveArea(state, merchantId, {
      position: { mode: 'strip' },
      includeOwned: false
    });
    expect(splitAreaBlocked.relocated).toBe(false);
    expect(splitAreaBlocked.blockedReason).toBe('split_owned_closure_blocked');

    const detachedAreaChild = relocateEntityToActiveArea(state, merchantGear.swordId, {
      position: { mode: 'place', x: 5, y: 5 }
    });
    expect(detachedAreaChild.relocated).toBe(true);
    state = detachedAreaChild.state;
    expect(locateEntityInWorld(state, merchantGear.swordId)?.bucket).toBe('active');
    const dormantEquipAfter = getWorldEntityComponent(state, merchantId, ComponentType.Equipment);
    expect(dormantEquipAfter?.slots.some((s) => s.equippedItem === merchantGear.swordId)).toBe(false);

    // H1 + M2: Move an entity with gear + PIS into persistent limbo; verify !includeOwned guard AND fillVacancy preservation
    let captainCandidateId: EntityId;
    [state, captainCandidateId] = spawnEntity(state, 'orc', 3, 3);
    const capGear = giveInventoryAndEquippedSword(state, captainCandidateId, 'short_sword', 'health_potion');
    state = addComponent(capGear.state, captainCandidateId, {
      type: ComponentType.Chronicle,
      pis: 950,
      scars: [],
      coreMemories: [],
      eventExcerpts: []
    });
    state = moveToLimbo(state, captainCandidateId, hubAreaId);
    expect(locateEntityInWorld(state, captainCandidateId)?.bucket).toBe('persistent');

    const splitPersistentBlocked = relocateEntityToActiveArea(state, captainCandidateId, {
      position: { mode: 'strip' },
      includeOwned: false
    });
    expect(splitPersistentBlocked.relocated).toBe(false);
    expect(splitPersistentBlocked.blockedReason).toBe('split_owned_closure_blocked');

    const afterVacancy = fillVacancy(state, 'monster_hierarchy', 'grunt');
    expect(locateEntityInWorld(afterVacancy, captainCandidateId)?.bucket).toBe('persistent');
    expect(getWorldEntityComponent(afterVacancy, captainCandidateId, ComponentType.Nemesis)?.rankId).toBe('grunt');
    expect(locateEntityInWorld(afterVacancy, capGear.swordId)?.bucket).toBe('persistent');

    // M3 + Low #3 + M1 + M2 (rivalry): Enter endless_frontier, build chained follower + stale item pos + LifeCycle partner + 2 nemeses
    state = processChangeAreaIntent(afterVacancy, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: 'endless_frontier',
      targetX: 0,
      targetY: 0
    }).state;

    let nomadRootId: EntityId;
    [state, nomadRootId] = spawnEntity(state, 'orc', 2, 2);
    const nomadGear = giveInventoryAndEquippedSword(state, nomadRootId, 'short_sword', 'health_potion');
    state = addComponent(nomadGear.state, nomadGear.potionId, {
      type: ComponentType.Position,
      x: 2,
      y: 2
    });
    const highPartnerId = 88888 as EntityId;
    const lc: LifeCycleComponent = {
      type: ComponentType.LifeCycle,
      birthTurn: 0,
      stageTableId: 'humanoid_standard',
      currentStageId: 'adult',
      gestation: {
        partnerEntityId: highPartnerId,
        conceivedTurn: 1,
        dueTurn: 50,
        birthMode: 'live',
        outcome: {
          outcomeId: 'orc_child',
          templateId: 'orc',
          appliedTemplateIds: [],
          grantedTags: []
        }
      }
    };
    state = addComponent(state, nomadRootId, lc);

    let scoutAId: EntityId;
    [state, scoutAId] = spawnEntity(state, 'goblin', 3, 2);
    state = addComponent(state, scoutAId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: nomadRootId,
      tags: ['party_member'],
      stance: 'defensive'
    });

    let petBId: EntityId;
    [state, petBId] = spawnEntity(state, 'goblin', 4, 2);
    state = addComponent(state, petBId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: scoutAId,
      tags: ['party_member'],
      stance: 'defensive'
    });

    let heldGuardId: EntityId;
    [state, heldGuardId] = spawnEntity(state, 'goblin', 4, 3);
    state = addComponent(state, heldGuardId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: nomadRootId,
      tags: ['guard'],
      stance: 'hold'
    });

    // Spawn two nemeses in endless_frontier to verify M2 rivalry_scheduler area resolution after eviction
    let rivAId: EntityId;
    [state, rivAId] = spawnEntity(state, 'orc', 5, 2);
    state = addComponent(state, rivAId, {
      type: ComponentType.Nemesis,
      hierarchyId: 'warband',
      rankId: 'captain',
      tier: 1,
      cheatedDeathCount: 0,
      lastDeathTurn: 0
    });
    let rivBId: EntityId;
    [state, rivBId] = spawnEntity(state, 'orc', 5, 3);
    state = addComponent(state, rivBId, {
      type: ComponentType.Nemesis,
      hierarchyId: 'warband',
      rankId: 'captain',
      tier: 1,
      cheatedDeathCount: 0,
      lastDeathTurn: 0
    });

    // Evict chunk (0,0,0) into active_evicted
    state = updateStreamingWorldWindow(state, -140, 0, { enablePrefetch: false });
    expect(locateEntityInWorld(state, nomadRootId)?.bucket).toBe('active_evicted');
    // Also inject heldGuardId into nomadRootId's packed ownedEntities to test partitionDormantChunkOwnedByFollowers hold-split even when packed
    const rootGrid = state.map.chunkGrid!;
    const rootChunkKey = locateEntityInWorld(state, nomadRootId)!.chunkKey!;
    const heldRecord = rootGrid.evictedChunkEntities[rootChunkKey]!.find((r) => r.entityId === heldGuardId)!;
    const withPackedHold: GameState = {
      ...state,
      map: {
        ...state.map,
        chunkGrid: {
          ...rootGrid,
          evictedChunkEntities: {
            ...rootGrid.evictedChunkEntities,
            [rootChunkKey]: rootGrid.evictedChunkEntities[rootChunkKey]!.filter((r) => r.entityId !== heldGuardId).map(
              (r) =>
                r.entityId === nomadRootId
                  ? {
                      ...r,
                      ownedEntities: [
                        ...r.ownedEntities,
                        { entityId: heldRecord.entityId, components: heldRecord.components }
                      ]
                    }
                  : r
            )
          }
        }
      }
    };

    // Chained evicted-chunk follower lookup from child scoutAId finds petBId
    expect(collectOwnedEntityIds(withPackedHold, scoutAId)).toContain(petBId);

    // M1: Serialize with artificially low nextEntityId -> deserialize preserves LifeCycle partnerEntityId (> highPartnerId)
    const serialized = serializeGameState({ ...withPackedHold, nextEntityId: 1 });
    const rehydrated = deserializeGameState(serialized, campaign);
    expect(rehydrated.nextEntityId).toBeGreaterThan(highPartnerId);

    // Direct 'active_evicted' relocation strips stale item PositionComponent, pulls chained followers, and leaves 'hold' guard behind
    const activeEvictedReloc = relocateEntityToActiveArea(withPackedHold, nomadRootId, {
      position: { mode: 'place', x: -138, y: 2 },
      includeOwned: true,
      includeFollowingCompanions: true
    });
    expect(activeEvictedReloc.relocated).toBe(true);
    expect(activeEvictedReloc.sourceBucket).toBe('active_evicted');
    state = activeEvictedReloc.state;
    expect(getComponent(state, nomadRootId, ComponentType.Position)?.x).toBe(-138);
    expect(getComponent(state, scoutAId, ComponentType.Position)?.x).toBe(-138);
    expect(getComponent(state, petBId, ComponentType.Position)?.x).toBe(-138);
    expect(getComponent(state, nomadGear.potionId, ComponentType.Position)).toBeUndefined();
    expect(getEntitiesAtPosition(state, -138, 2, 0)).not.toContain(nomadGear.potionId);
    expect(locateEntityInWorld(state, heldGuardId)?.bucket).toBe('active_evicted');

    // Travel away so rivAId + rivBId enter 'area_evicted' and verify processRivalryGeneration sets targetAreaId = 'endless_frontier'
    state = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: hubAreaId
    }).state;
    expect(locateEntityInWorld(state, rivAId)?.bucket).toBe('area_evicted');
    let rivState: GameState = { ...state, pendingRivalries: [] };
    for (let seed = 1; seed <= 30 && rivState.pendingRivalries.length === 0; seed++) {
      initRNG(seed);
      rivState = processRivalryGeneration(rivState);
    }
    expect(rivState.pendingRivalries.length).toBeGreaterThan(0);
    expect(rivState.pendingRivalries[0]?.targetAreaId).toBe('endless_frontier');
  });
});
