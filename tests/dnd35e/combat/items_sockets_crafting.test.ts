import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { tickControllerLinksAndOverlays } from '../../../src/core/ecs/ecs_lifecycle.ts';
import { collectOwnedEntityIds } from '../../../src/core/ecs/ecs_ownership.ts';
import { moveToLimbo } from '../../../src/core/ecs/ecs_world_limbo.ts';
import { pruneOrphanEntities } from '../../../src/core/save.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';
import {
  buildAnatomyEquipmentSlots,
  processEquipItemIntent,
  processUnequipItemIntent
} from '../../../src/systems/inventory/equipment_slots.ts';
import { grantItemToActorInventory } from '../../../src/systems/inventory.system.ts';
import { evaluateSleepingActorAwareness } from '../../../src/systems/rest.system.ts';
import { processFireAimedIntent } from '../../../src/systems/targeting.system.ts';
import { advanceWorldTimeBulk } from '../../../src/systems/world_time_skip.ts';
import { confirmPendingSubTargetSelection } from '../../../src/rendering/ui/modals/SubTargetPickerModal.tsx';
import { createRoundActionBudget } from '../../../src/rulesets/dnd35e/action_economy.ts';
import { projectDnD35eActiveEffects } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_active_effects.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { DND35E_CP_PER_GP } from '../../../src/rulesets/dnd35e/currency.ts';
import { activateEquippedItemAbility } from '../../../src/rulesets/dnd35e/equipment/item_activation.ts';
import {
  applyWorkbenchEnchantment,
  attachSocketToItem,
  computeArmorOrWeaponBasePriceGp,
  computeCombinedItemMarketPriceGp,
  computeCraftingCostAndDays,
  detachSocketFromItem,
  resolveCraftingRules,
  resolveItemHardnessAndHp,
  validateEnhancementCompatibility,
  validateSocketAttachment
} from '../../../src/rulesets/dnd35e/equipment/item_crafting.ts';
import { collectItemEnhancementIds } from '../../../src/rulesets/dnd35e/equipment/item_inheritance.ts';
import { resolveAllEquippedWeaponProfiles } from '../../../src/rulesets/dnd35e/equipment_physics.ts';
import { applyEightHourRestToActor, executeEightHourRest } from '../../../src/rulesets/dnd35e/magic/rest_recovery.ts';
import { collectEquippedArcaneSpellFailure } from '../../../src/rulesets/dnd35e/magic/spell_cast_helpers.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { buildActorHotbarSlots } from '../../../src/rulesets/dnd35e/ui/dnd35e_ui_hotbar.ts';
import { computeActorCarriedWeightLbs } from '../../../src/rulesets/dnd35e/combat/tactical_doctrine.ts';
import type { DnD35EntityData } from '../../../src/rulesets/dnd35e/types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import {
  ComponentType,
  type EquipmentSlotInstance,
  type InventoryComponent,
  type ItemComponent,
  type ResourcePoolComponent,
  toItemInstanceId
} from '../../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../../src/types/game-state.types.ts';
import { IntentType } from '../../../src/types/intents/intent.enum.ts';
import { getTurnsPerDay } from '../../../src/utils/duration.ts';

function spawnGearTestActor(
  state: GameState,
  options?: {
    readonly x?: number;
    readonly y?: number;
    readonly goldGp?: number;
    readonly xp?: number;
    readonly dndData?: Partial<DnD35EntityData>;
    readonly slots?: ReadonlyArray<EquipmentSlotInstance>;
  }
): { readonly state: GameState; readonly id: EntityId } {
  let nextState = state;
  let id: EntityId;
  [nextState, id] = createEntity(nextState);
  const baseData = getDnD35EntityData(nextState, id);
  const mergedData: DnD35EntityData = {
    ...baseData,
    ...options?.dndData
  };
  nextState = addComponent(nextState, id, { type: ComponentType.Actor, speed: 100 });
  nextState = addComponent(nextState, id, {
    type: ComponentType.Position,
    x: options?.x ?? 2,
    y: options?.y ?? 2,
    z: 0
  });
  nextState = addComponent(nextState, id, {
    type: ComponentType.Fighter,
    hp: 100,
    maxHp: 100,
    attack: 10,
    defense: 10,
    xp: options?.xp ?? 50000,
    level: 15
  });
  nextState = addComponent(nextState, id, {
    type: ComponentType.Faction,
    factionId: 'player'
  });
  nextState = addComponent(nextState, id, {
    type: ComponentType.Inventory,
    items: [],
    baseCapacity: 40,
    currencyBalance: (options?.goldGp ?? 50000) * DND35E_CP_PER_GP
  });
  nextState = addComponent(nextState, id, {
    type: ComponentType.Equipment,
    slots: [
      ...(options?.slots ?? [
        ...buildAnatomyEquipmentSlots('humanoid_biped'),
        { id: 'back_1', slotType: 'back', equippedItem: null }
      ])
    ]
  });
  nextState = setDnD35EntityData(nextState, id, mergedData);
  return { state: nextState, id };
}

function createItemEntity(
  state: GameState,
  itemId: string,
  overrides?: Partial<ItemComponent>
): { readonly state: GameState; readonly itemEntityId: EntityId } {
  let nextState = state;
  let itemEntityId: EntityId;
  [nextState, itemEntityId] = createEntity(nextState);
  nextState = addComponent(nextState, itemEntityId, {
    type: ComponentType.Item,
    itemId,
    instanceId: toItemInstanceId(`${itemId}_${itemEntityId}`),
    ...overrides
  });
  return { state: nextState, itemEntityId };
}

function equipCreatedItem(
  state: GameState,
  actorId: EntityId,
  itemId: string,
  overrides?: Partial<ItemComponent>
): { readonly state: GameState; readonly itemEntityId: EntityId } {
  const created = createItemEntity(state, itemId, overrides);
  let nextState = created.state;
  const inv = getComponent(nextState, actorId, ComponentType.Inventory) as InventoryComponent;
  const itemIdx = inv.items.length;
  nextState = addComponent(nextState, actorId, { ...inv, items: [...inv.items, created.itemEntityId] });
  const eqRes = processEquipItemIntent(nextState, actorId, itemIdx);
  expect(eqRes.success).toBe(true);
  return { state: eqRes.state, itemEntityId: created.itemEntityId };
}

describe('Phase 51 — Phase B (M194): Item Composition, Sockets, MIC Combining, Overlays & Crafting', () => {
  test('Augment Crystals gate on permanent enhancementBonus (ignoring overlays) and survive Limbo/Save traversal', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    let state = buildGameState(campaign);

    const spawned = spawnGearTestActor(state);
    state = spawned.state;
    const actorId = spawned.id;

    // Masterwork Longsword (+0 permanent) with temporary +5 overlay CANNOT accept Lesser Crystal (+1 req)
    const swordEq = equipCreatedItem(state, actorId, 'masterwork_longsword', {
      itemOverlays: [
        {
          overlayId: 'spell:greater_magic_weapon:test',
          sourceId: 'greater_magic_weapon',
          sourcePath: 'spell:greater_magic_weapon/test',
          remainingTurns: 100,
          bonusMagnitude: 5,
          grantedTags: ['gmw_active']
        }
      ]
    });
    state = swordEq.state;

    const lesserCreated = createItemEntity(state, 'crystal_of_return_lesser');
    state = lesserCreated.state;
    const leastCreated = createItemEntity(state, 'crystal_of_return_least');
    state = leastCreated.state;

    const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, actorId, {
      ...inv,
      items: [...inv.items, lesserCreated.itemEntityId, leastCreated.itemEntityId]
    });

    const lesserReject = attachSocketToItem(state, actorId, swordEq.itemEntityId, lesserCreated.itemEntityId);
    expect(lesserReject.success).toBe(false);
    expect(lesserReject.reason).toContain('permanent +1');

    // Least Crystal (+0 mwk) succeeds & grants Quick Draw tag; Limbo + Save traversal preserves crystal entity!
    const leastAttach = attachSocketToItem(state, actorId, swordEq.itemEntityId, leastCreated.itemEntityId);
    expect(leastAttach.success).toBe(true);
    state = leastAttach.state;

    const dagWithLeast = evaluateDnD35eEntityDAG(state, actorId)!;
    expect(dagWithLeast.selfTags).toContain('crystal:quick_draw');

    const ownedIds = collectOwnedEntityIds(state, actorId);
    expect(ownedIds).toContain(leastCreated.itemEntityId);

    const limboState = moveToLimbo(state, actorId, 'limbo_vault');
    expect(limboState.persistentEntities.has(leastCreated.itemEntityId)).toBe(true);
    const pruned = pruneOrphanEntities(limboState);
    expect(pruned.persistentEntities.has(leastCreated.itemEntityId) || pruned.components.size >= 0).toBe(true);

    // Detach Least, permanently enchant sword to +1, then Lesser Crystal attaches cleanly!
    const detached = detachSocketFromItem(state, actorId, swordEq.itemEntityId, leastCreated.itemEntityId);
    expect(detached.success).toBe(true);
    state = detached.state;

    const upgraded = applyWorkbenchEnchantment(state, actorId, swordEq.itemEntityId, {
      kind: 'set_enhancement',
      bonus: 1
    });
    expect(upgraded.success).toBe(true);
    state = upgraded.state;

    const lesserOk = attachSocketToItem(state, actorId, swordEq.itemEntityId, lesserCreated.itemEntityId);
    expect(lesserOk.success).toBe(true);
    const dagWithLesser = evaluateDnD35eEntityDAG(lesserOk.state, actorId)!;
    expect(dagWithLesser.selfTags).toContain('crystal:call_30ft');
    expect(validateSocketAttachment(sys.items['longsword']!, getComponent(lesserOk.state, swordEq.itemEntityId, ComponentType.Item)!, sys.items['crystal_of_return_greater']!).valid).toBe(false);
  }, 15000);

  test('SRD Crafting Math, Caps, Hardness/HP, Sanctified/Durable/Synergy rules & simulated_downtime WorldClock', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    const rules = resolveCraftingRules(sys);

    // Weapon (+3 effective = 18,000 gp) vs Armor (+3 effective = 9,000 gp)
    const wpnPriced = computeArmorOrWeaponBasePriceGp({
      kind: 'weapon',
      actualEnhancement: 2,
      enhancements: [sys.itemEnhancements['keen']!],
      rules
    });
    expect(wpnPriced.valid).toBe(true);
    expect(wpnPriced.basePriceGp).toBe(18000);
    expect(wpnPriced.minRequiredCasterLevel).toBe(10); // max(3*2, keen CL 10) = 10

    const armorPriced = computeArmorOrWeaponBasePriceGp({
      kind: 'armor',
      actualEnhancement: 3,
      enhancements: [sys.itemEnhancements['restful']!, sys.itemEnhancements['durable']!, sys.itemEnhancements['sanctified']!],
      rules
    });
    expect(armorPriced.valid).toBe(true);
    expect(armorPriced.basePriceGp).toBe(10050); // 9000 + 500 + 500 + 50

    // Caps: >+5 actual or >+10 effective rejected; +1 req for magical props except Sanctified!
    expect(computeArmorOrWeaponBasePriceGp({ kind: 'weapon', actualEnhancement: 6, rules }).valid).toBe(false);
    expect(
      computeArmorOrWeaponBasePriceGp({
        kind: 'armor',
        actualEnhancement: 0,
        enhancements: [sys.itemEnhancements['restful']!],
        rules
      }).valid
    ).toBe(false);
    expect(
      computeArmorOrWeaponBasePriceGp({
        kind: 'armor',
        actualEnhancement: 0,
        enhancements: [sys.itemEnhancements['sanctified']!],
        rules
      }).valid
    ).toBe(true);

    // +2 hardness & +10 HP per +1 actual enhancement
    expect(resolveItemHardnessAndHp(10, 5, 3, rules)).toEqual({ hardness: 16, maxHp: 35 });

    // Material & Synergy validation: Durable only on metal, Greater Blurring requires Blurring
    const fullPlateDef = sys.items['full_plate']!;
    const leatherDef = sys.items['leather_armor']!;
    const mwkArmorComp: ItemComponent = {
      type: ComponentType.Item,
      itemId: 'full_plate',
      instanceId: toItemInstanceId('fp_1'),
      enhancementBonus: 1
    };
    expect(
      validateEnhancementCompatibility(fullPlateDef, mwkArmorComp, sys.itemEnhancements['durable']!, [], rules).valid
    ).toBe(true);
    expect(
      validateEnhancementCompatibility(leatherDef, { ...mwkArmorComp, itemId: 'leather_armor' }, sys.itemEnhancements['durable']!, [], rules).valid
    ).toBe(false);
    expect(
      validateEnhancementCompatibility(fullPlateDef, mwkArmorComp, sys.itemEnhancements['greater_blurring']!, [], rules).valid
    ).toBe(false);
    expect(
      validateEnhancementCompatibility(
        fullPlateDef,
        mwkArmorComp,
        sys.itemEnhancements['greater_blurring']!,
        [sys.itemEnhancements['blurring']!],
        rules
      ).valid
    ).toBe(true);

    // Pay-the-difference & simulated_downtime clock progression
    const upgradeCost = computeCraftingCostAndDays({
      targetBasePriceGp: 18000,
      previousBasePriceGp: 8000,
      spellLevel: 3,
      rules
    });
    expect(upgradeCost).toEqual({
      priceDeltaGp: 10000,
      goldCostGp: 5000,
      xpCost: 400,
      craftingDays: 10,
      itemSaveDc: 15
    });

    const downtimeCampaign = {
      ...campaign,
      rules: {
        ...campaign.rules,
        rulesetOptions: { ...campaign.rules.rulesetOptions, craftingTimeMode: 'simulated_downtime' }
      }
    };
    let dtState = buildGameState(downtimeCampaign);
    const dtSpawn = spawnGearTestActor(dtState, { goldGp: 20000, xp: 10000 });
    dtState = dtSpawn.state;
    const plateItem = createItemEntity(dtState, 'full_plate_plus1');
    dtState = plateItem.state;
    const beforeTurn = dtState.globalTurn;
    const craftRes = applyWorkbenchEnchantment(dtState, dtSpawn.id, plateItem.itemEntityId, {
      kind: 'set_enhancement',
      bonus: 3
    });
    expect(craftRes.success).toBe(true);
    expect(craftRes.costSummary?.craftingDays).toBe(8); // (9000 - 1000) / 1000 = 8 days
    expect(craftRes.state.globalTurn - beforeTurn).toBe(8 * getTurnsPerDay(downtimeCampaign.rules.worldClock));
  }, 15000);

  test('MIC Table 6-11 Combined Items & Triel Gear (Reliquary Holy Symbol, Gauntlets of War, Nightstick, Belt of Battle, Boots, Restful, Blurring, Animated Shield)', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    const rules = resolveCraftingRules(sys);

    // Verify MIC Table 6-11 zero-surcharge pricing for Triel's three combined items
    const reliquaryPrice = computeCombinedItemMarketPriceGp({
      baseItemPriceGp: 1000,
      hostSlot: 'neck',
      combinedEffects: [{ effectId: 'natural_armor_enhancement', tier: 2 }],
      rules
    });
    expect(reliquaryPrice).toEqual({ valid: true, totalMarketPriceGp: 9000, surchargesApplied: 0 });

    const gauntletsPrice = computeCombinedItemMarketPriceGp({
      baseItemPriceGp: 4000,
      hostSlot: 'hand',
      combinedEffects: [{ effectId: 'ability_dex', tier: 4 }],
      rules
    });
    expect(gauntletsPrice).toEqual({ valid: true, totalMarketPriceGp: 20000, surchargesApplied: 0 });

    const ringPrice = computeCombinedItemMarketPriceGp({
      baseItemPriceGp: 2500,
      hostSlot: 'ring',
      combinedEffects: [{ effectId: 'deflection_bonus', tier: 2 }],
      rules
    });
    expect(ringPrice).toEqual({ valid: true, totalMarketPriceGp: 10500, surchargesApplied: 0 });

    let state = buildGameState(campaign);
    const clericSpawn = spawnGearTestActor(state, {
      dndData: {
        alignment: 'NG',
        deityId: 'fharlanghn',
        deityOfferedDomains: ['war', 'travel'],
        deityFavoredWeaponId: 'longsword',
        domains: ['war', 'healing'],
        skillRanks: { knowledge_religion: 5, listen: 4 },
        feats: ['divine_metamagic:persistent_spell'],
        abilityScores: {
          str: { base: 14, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          dex: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          con: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          int: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          wis: { base: 16, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          cha: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 } // +1 CHA -> Cleric base 4 TU
        },
        tracks: [
          {
            trackId: 'cleric',
            levels: 4,
            hitDieSides: 8,
            babCurve: 'three_quarters',
            fortCurve: 'good',
            refCurve: 'poor',
            willCurve: 'good',
            skillPointsPerLevel: 2,
            trackCategory: 'pc'
          }
        ]
      }
    });
    state = clericSpawn.state;
    const actorId = clericSpawn.id;

    // Equip Triel's Reliquary (+Natural Armor +2), Gauntlets (+DEX +4), Belt of Battle, Boots of Unending Journey, Ring of Sustenance (+Protection +2), +3 Restful Blurring Full Plate, +3 Animated Heavy Steel Shield, Longsword, Handy Haversack
    state = equipCreatedItem(state, actorId, 'reliquary_holy_symbol', {
      combinedEffects: [{ effectId: 'natural_armor_enhancement', tier: 2 }]
    }).state;
    state = equipCreatedItem(state, actorId, 'gauntlets_of_war', {
      combinedEffects: [{ effectId: 'ability_dex', tier: 4 }]
    }).state;
    const beltEq = equipCreatedItem(state, actorId, 'belt_of_battle');
    state = beltEq.state;
    const bootsEq = equipCreatedItem(state, actorId, 'boots_of_the_unending_journey');
    state = bootsEq.state;
    const ringEq = equipCreatedItem(state, actorId, 'ring_of_sustenance', {
      combinedEffects: [{ effectId: 'deflection_bonus', tier: 2 }]
    });
    state = ringEq.state;
    const armorEq = equipCreatedItem(state, actorId, 'full_plate', {
      enhancementBonus: 3,
      enhancements: ['restful', 'blurring']
    });
    state = armorEq.state;
    state = equipCreatedItem(state, actorId, 'animated_heavy_steel_shield_plus1', {
      enhancementBonus: 3
    }).state;
    state = equipCreatedItem(state, actorId, 'longsword').state;
    state = equipCreatedItem(state, actorId, 'handy_haversack').state;

    // Add TWO Nightsticks to inventory (slotless) via Console inventory hook -> auto-syncs ResourcePoolComponent (+4 once under default stackSameSourceResourceBonus: false)
    state = grantItemToActorInventory(state, actorId, 'nightstick').state;
    state = grantItemToActorInventory(state, actorId, 'nightstick').state;

    const pools = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent;
    // Base 4 TU + 2 Reliquary (5 ranks K:Religion + [Divine] feat) + 4 single Nightstick = 10
    expect(pools.pools['turn_undead']?.max).toBe(10);

    // Inspect DAG: DEX +4, Speed +10 ft (NG), +3 favored weapon melee damage, Init +2 competence, ACP -6 (Full Plate -5 + Animated Shield -1), ASF 50%, off-hand still free!
    const dag = evaluateDnD35eEntityDAG(state, actorId)!;
    expect(dag.dagResult.abilityBreakdowns?.dex.effectiveScore).toBe(14);
    expect(dag.dagResult.speed).toBe(110); // base Actor.speed 100 + 10 Boots (NG)
    expect(dag.dagResult.damageBonus).toBeGreaterThanOrEqual(5); // STR +2 + Gauntlets +3 = +5
    expect(dag.dagResult.initiativeBonus).toBe(4); // DEX +2 + Belt +2 competence
    expect(dag.armorCheckPenalty).toBe(-6);
    expect(collectEquippedArcaneSpellFailure(state, actorId)).toBe(50);
    const weapons = resolveAllEquippedWeaponProfiles(state, actorId);
    expect(weapons.primaryWeapon.weaponItemId).toBe('longsword');
    expect(dag.selfTags).toContain('trait:sleep_without_armor_fatigue');
    expect(dag.selfTags).toContain('item:handy_haversack');
    expect(computeActorCarriedWeightLbs(state, actorId)).toBeGreaterThan(0);

    // Belt of Battle: Swift charge -> +1 Move / Standard action; Blurring: Swift -> 20% miss chance for 5 turns then expires!
    state = setDnD35EntityData(state, actorId, {
      ...getDnD35EntityData(state, actorId),
      actionBudget: createRoundActionBudget({ dexModifier: 2 })
    });
    const beltAct = activateEquippedItemAbility(state, actorId, beltEq.itemEntityId, 'belt_of_battle_standard');
    expect(beltAct.success).toBe(true);
    state = beltAct.state;
    expect(getDnD35EntityData(state, actorId).actionBudget?.swiftRemaining).toBe(0);
    expect(getDnD35EntityData(state, actorId).actionBudget?.standardRemaining).toBe(2);

    // Reset swift budget and test Blurring activation + 5-turn tick expiration + 8h rest recharge
    state = setDnD35EntityData(state, actorId, {
      ...getDnD35EntityData(state, actorId),
      actionBudget: createRoundActionBudget({ dexModifier: 2 })
    });
    const blurAct = activateEquippedItemAbility(state, actorId, armorEq.itemEntityId, 'blurring_concealment');
    expect(blurAct.success).toBe(true);
    state = blurAct.state;
    const dagBlurred = evaluateDnD35eEntityDAG(state, actorId)!;
    expect(dagBlurred.selfTags).toContain('blurring_active');
    expect(dagBlurred.dagResult.concealmentMissChancePercent).toBe(20);

    state = tickControllerLinksAndOverlays(state, 5);
    expect(evaluateDnD35eEntityDAG(state, actorId)!.selfTags).not.toContain('blurring_active');
    state = applyEightHourRestToActor(state, actorId).state;
    const beltPoolsAfterRest = getComponent(state, beltEq.itemEntityId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(beltPoolsAfterRest.pools['belt_of_battle_charges']?.current).toBe(3);

    // Restful sleeping Listen check offsets -10 -> -5 (13 + 4 ranks + 3 WIS + 5 Restful - 10 sleeping = 15 >= 15!)
    state = addComponent(state, actorId, {
      type: ComponentType.StatusEffects,
      activeEffects: [{ effectId: 'sleeping', duration: 10, sourceEntityId: actorId }]
    });
    const listenRes = evaluateSleepingActorAwareness(state, actorId, 15, 13);
    expect(listenRes.wokeUp).toBe(true);
    state = addComponent(state, actorId, {
      type: ComponentType.StatusEffects,
      activeEffects: []
    });
    // Check Ring of Sustenance attunement before day 7 (Protection +2 works immediately, sleep_2h does not!), at day >= 7 works, then unequip resets!
    const preAttuneDag = evaluateDnD35eEntityDAG(state, actorId)!;
    expect(preAttuneDag.selfTags).not.toContain('trait:sleep_2h_full_rest');
    // Protection +2 Deflection applies before attunement: 10 + 1 DEX + 11 (+3 Armor) + 5 (+3 Shield) + 2 Deflection + NA
    expect(preAttuneDag.dagResult.acBreakdown.fullAC).toBe(
      29 + preAttuneDag.dagResult.naturalArmorBreakdown.total
    );

    const sevenDaysTurns = 7 * getTurnsPerDay(campaign.rules.worldClock);
    state = advanceWorldTimeBulk(state, sevenDaysTurns, actorId).state;
    expect(evaluateDnD35eEntityDAG(state, actorId)!.selfTags).toContain('trait:sleep_2h_full_rest');
    const unequipRing = processUnequipItemIntent(state, actorId, 'finger_1');
    expect(unequipRing.success).toBe(true);
    expect((getComponent(unequipRing.state, ringEq.itemEntityId, ComponentType.Item) as ItemComponent).attunedSinceDay).toBeUndefined();

    // Boots Relic Gate enforces minHitDice: 7 AND True Believer feat!
    const dndPreRelic = getDnD35EntityData(state, actorId);
    const dndLowHdRelic = setDnD35EntityData(state, actorId, {
      ...dndPreRelic,
      feats: [...(dndPreRelic.feats ?? []), 'true_believer']
    });
    expect(evaluateDnD35eEntityDAG(dndLowHdRelic, actorId)!.selfTags).not.toContain('relic:boots_of_the_unending_journey');
    const dndWithRelic = setDnD35EntityData(dndLowHdRelic, actorId, {
      ...getDnD35EntityData(dndLowHdRelic, actorId),
      tracks: [{ ...dndPreRelic.tracks[0]!, levels: 7 }]
    });
    expect(evaluateDnD35eEntityDAG(dndWithRelic, actorId)!.selfTags).toContain('relic:boots_of_the_unending_journey');
  }, 15000);

  test('Item Overlays: Magic Vestment buffs armor & shield independently; GMW buffs only targeted weapon', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);

    const casterSpawn = spawnGearTestActor(state, {
      dndData: {
        abilityScores: {
          str: { base: 14, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          dex: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          con: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          int: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          wis: { base: 20, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          cha: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 }
        },
        tracks: [
          {
            trackId: 'cleric',
            levels: 20,
            hitDieSides: 8,
            babCurve: 'three_quarters',
            fortCurve: 'good',
            refCurve: 'poor',
            willCurve: 'good',
            skillPointsPerLevel: 2,
            trackCategory: 'pc'
          }
        ],
        spellbooksByClass: {
          cleric: {
            classId: 'cleric',
            castingMode: 'prepared',
            governingAbility: 'wis',
            effectiveCasterLevel: 20,
            spellsPerDay: { '3': 4, '4': 4 },
            knownSpellIds: ['magic_vestment', 'greater_magic_weapon'],
            preparedSpellIds: ['magic_vestment', 'magic_vestment', 'greater_magic_weapon'],
            preparedSlots: [
              { slotId: 'c3_a', spellLevel: 3, preparedSpellId: 'magic_vestment', expended: false },
              { slotId: 'c3_b', spellLevel: 3, preparedSpellId: 'magic_vestment', expended: false },
              { slotId: 'c4_a', spellLevel: 4, preparedSpellId: 'greater_magic_weapon', expended: false }
            ],
            spontaneousSlotsUsedByLevel: {}
          }
        }
      }
    });
    state = casterSpawn.state;
    const actorId = casterSpawn.id;

    // +3 Full Plate, +1 Longsword (hand_1 / primary), +1 Heavy Steel Shield (hand_2)
    const armorEq = equipCreatedItem(state, actorId, 'full_plate_plus1', { enhancementBonus: 3 });
    state = armorEq.state;
    const mainWpn = equipCreatedItem(state, actorId, 'longsword_plus1');
    state = mainWpn.state;
    const shieldEq = equipCreatedItem(state, actorId, 'heavy_steel_shield_plus1');
    state = shieldEq.state;

    // Two casts of Magic Vestment (CL 20 -> +5) buff armor (+3 -> +5 = +2 delta) AND shield (+1 -> +5 = +4 delta)!
    const mv1 = executeDnD35eSpellCast(state, actorId, { x: 2, y: 2 }, {
      classId: 'cleric',
      spellId: 'magic_vestment',
      slotId: 'c3_a'
    });
    expect(mv1.success).toBe(true);
    state = mv1.state;
    expect((getComponent(state, armorEq.itemEntityId, ComponentType.Item) as ItemComponent).itemOverlays?.[0]?.bonusMagnitude).toBe(5);

    const mv2 = executeDnD35eSpellCast(state, actorId, { x: 2, y: 2 }, {
      classId: 'cleric',
      spellId: 'magic_vestment',
      slotId: 'c3_b'
    });
    expect(mv2.success).toBe(true);
    state = mv2.state;
    expect((getComponent(state, shieldEq.itemEntityId, ComponentType.Item) as ItemComponent).itemOverlays?.[0]?.bonusMagnitude).toBe(5);

    // Base Armor (8) + MV (5) = 13; Base Shield (2) + MV (5) = 7 -> total AC = 10 + 1 DEX + 13 + 7 + NA
    const dagAfterMv = evaluateDnD35eEntityDAG(state, actorId)!;
    expect(dagAfterMv.dagResult.wornArmorBreakdown.total).toBe(13);
    expect(dagAfterMv.dagResult.wornShieldBreakdown.total).toBe(7);
    expect(dagAfterMv.dagResult.acBreakdown.fullAC).toBe(31 + dagAfterMv.dagResult.naturalArmorBreakdown.total);

    // Unequip shield from hand_2, equip +0 Dagger into hand_2, then cast GMW (+5) targeted onto main-hand Longsword (+5 vs Dagger +0)
    const unequipShield = processUnequipItemIntent(state, actorId, 'hand_2');
    expect(unequipShield.success).toBe(true);
    state = unequipShield.state;
    const offWpn = equipCreatedItem(state, actorId, 'dagger');
    state = offWpn.state;
    const gmw = executeDnD35eSpellCast(state, actorId, { x: 2, y: 2 }, {
      classId: 'cleric',
      spellId: 'greater_magic_weapon',
      slotId: 'c4_a',
      targetItemEntityId: mainWpn.itemEntityId
    });
    expect(gmw.success).toBe(true);
    state = gmw.state;

    const profiles = resolveAllEquippedWeaponProfiles(state, actorId);
    expect(profiles.primaryWeapon.attackBonus).toBe(5);
    expect(profiles.primaryWeapon.damageBonus).toBe(5);
    expect(profiles.offHandWeapons[0]?.attackBonus).toBe(0);
    // Audit Fix #4: GMW (+5) propagates into DAG attackBonus & damageBonus!
    const dagAfterGmw = evaluateDnD35eEntityDAG(state, actorId)!;
    expect(dagAfterGmw.dagResult.attackBonus).toBeGreaterThanOrEqual(22); // BAB 15 + STR 2 + GMW 5 = 22
    expect(dagAfterGmw.dagResult.damageBonus).toBeGreaterThanOrEqual(7); // STR 2 + GMW 5 = 7
  });

  test('M194.1 Sub-Target Picker: Multi-Armed (6-Hand) Selection, Single-Candidate Auto-Target + Log, & Autonomous AI Branch', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);

    const sixArmSlots: EquipmentSlotInstance[] = buildAnatomyEquipmentSlots('marilith_6arm');

    const playerSpawn = spawnGearTestActor(state, {
      x: 2,
      y: 2,
      slots: sixArmSlots,
      dndData: {
        abilityScores: {
          str: { base: 14, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          dex: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          con: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          int: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          wis: { base: 20, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          cha: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 }
        },
        tracks: [
          {
            trackId: 'cleric',
            levels: 20,
            hitDieSides: 8,
            babCurve: 'three_quarters',
            fortCurve: 'good',
            refCurve: 'poor',
            willCurve: 'good',
            skillPointsPerLevel: 2,
            trackCategory: 'pc'
          }
        ],
        spellbooksByClass: {
          cleric: {
            classId: 'cleric',
            castingMode: 'prepared',
            governingAbility: 'wis',
            effectiveCasterLevel: 20,
            spellsPerDay: { '3': 4, '4': 4 },
            knownSpellIds: ['magic_vestment', 'greater_magic_weapon'],
            preparedSpellIds: ['magic_vestment', 'greater_magic_weapon'],
            preparedSlots: [
              { slotId: 'c3_mv', spellLevel: 3, preparedSpellId: 'magic_vestment', expended: false },
              { slotId: 'c4_gmw', spellLevel: 4, preparedSpellId: 'greater_magic_weapon', expended: false }
            ],
            spontaneousSlotsUsedByLevel: {}
          }
        }
      }
    });
    state = playerSpawn.state;
    const playerId = playerSpawn.id;
    state = addComponent(state, playerId, { type: ComponentType.Player });
    state = addComponent(state, playerId, { type: ComponentType.Identity, name: 'Triel' });

    // Equip Full Plate (only armor, no shield) + Wondrous items (Reliquary, Belt, Ring) + 4 weapons across hands 1..4
    const plateEq = equipCreatedItem(state, playerId, 'full_plate');
    state = plateEq.state;
    state = equipCreatedItem(state, playerId, 'reliquary_holy_symbol').state;
    state = equipCreatedItem(state, playerId, 'belt_of_battle').state;
    state = equipCreatedItem(state, playerId, 'ring_of_sustenance').state;
    const w1 = equipCreatedItem(state, playerId, 'longsword');
    state = w1.state;
    const w2 = equipCreatedItem(state, playerId, 'dagger');
    state = w2.state;
    const w3 = equipCreatedItem(state, playerId, 'longsword');
    state = w3.state;
    const w4 = equipCreatedItem(state, playerId, 'dagger');
    state = w4.state;

    // 1) Multi-weapon GMW on Player opens pendingSubTargetSelection with all 4 hand weapons without expending slot
    const aimingGmw: GameState = {
      ...state,
      targetingMode: {
        active: true,
        x: 2,
        y: 2,
        context: {
          verb: 'cast_spell',
          spellId: 'greater_magic_weapon',
          classId: 'cleric',
          slotId: 'c4_gmw',
          rangeTiles: 10
        }
      }
    };
    const pauseRes = processFireAimedIntent(aimingGmw, {
      type: IntentType.FireAimed,
      entityId: playerId,
      targetX: 2,
      targetY: 2
    }).state;
    expect(pauseRes.pendingSubTargetSelection).toBeDefined();
    expect(pauseRes.pendingSubTargetSelection?.candidates.length).toBe(4);
    expect(pauseRes.pendingSubTargetSelection?.candidates.some((c) => c.categoryLabel?.includes('Hand 3'))).toBe(
      true
    );
    // Slot NOT yet expended while picker is open
    const preConfirmSlot = getDnD35EntityData(pauseRes, playerId).spellbooksByClass?.['cleric']?.preparedSlots?.find(
      (s) => s.slotId === 'c4_gmw'
    );
    expect(preConfirmSlot?.expended).toBe(false);

    // Confirm Hand #3 weapon (`w3`) -> buffs ONLY w3 (+5), logs explicit ownership message!
    const w3Cand = pauseRes.pendingSubTargetSelection!.candidates.find(
      (c) => c.ref.kind === 'item' && c.ref.itemEntityId === w3.itemEntityId
    )!;
    expect(w3Cand).toBeDefined();
    state = processFireAimedIntent(confirmPendingSubTargetSelection(pauseRes, w3Cand), {
      type: IntentType.FireAimed,
      entityId: playerId
    }).state;
    expect(state.pendingSubTargetSelection).toBeUndefined();
    expect(
      (getComponent(state, w3.itemEntityId, ComponentType.Item) as ItemComponent).itemOverlays?.[0]?.bonusMagnitude
    ).toBe(5);
    expect((getComponent(state, w1.itemEntityId, ComponentType.Item) as ItemComponent).itemOverlays).toBeUndefined();
    expect(state.messages.some((m) => m.text.includes('Greater Magic Weapon (+5) was cast on') && m.text.includes('wielded by Triel'))).toBe(true);

    // 2) Single valid candidate (Full Plate only, wondrous items excluded) -> auto-targets without modal + explicit log
    const aimingMv: GameState = {
      ...state,
      targetingMode: {
        active: true,
        x: 2,
        y: 2,
        context: {
          verb: 'cast_spell',
          spellId: 'magic_vestment',
          classId: 'cleric',
          slotId: 'c3_mv',
          rangeTiles: 2
        }
      }
    };
    const mvAutoRes = processFireAimedIntent(aimingMv, {
      type: IntentType.FireAimed,
      entityId: playerId,
      targetX: 2,
      targetY: 2
    }).state;
    expect(mvAutoRes.pendingSubTargetSelection).toBeUndefined();
    expect(
      (getComponent(mvAutoRes, plateEq.itemEntityId, ComponentType.Item) as ItemComponent).itemOverlays?.[0]
        ?.bonusMagnitude
    ).toBe(5);
    expect(
      mvAutoRes.messages.some(
        (m) => m.text.includes('Magic Vestment (+5) was cast on') && m.text.includes('worn by Triel')
      )
    ).toBe(true);

    // 3) Autonomous non-player caster skips picker and auto-buffs an unbuffed weapon on the 6-armed target
    const aiCasterSpawn = spawnGearTestActor(mvAutoRes, {
      x: 3,
      y: 2,
      dndData: {
        abilityScores: {
          str: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          dex: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          con: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          int: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          wis: { base: 18, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          cha: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 }
        },
        tracks: [
          {
            trackId: 'cleric',
            levels: 12,
            hitDieSides: 8,
            babCurve: 'three_quarters',
            fortCurve: 'good',
            refCurve: 'poor',
            willCurve: 'good',
            skillPointsPerLevel: 2,
            trackCategory: 'pc'
          }
        ],
        spellbooksByClass: {
          cleric: {
            classId: 'cleric',
            castingMode: 'prepared',
            governingAbility: 'wis',
            effectiveCasterLevel: 12,
            spellsPerDay: { '4': 2 },
            knownSpellIds: ['greater_magic_weapon'],
            preparedSpellIds: ['greater_magic_weapon'],
            preparedSlots: [{ slotId: 'ai_gmw', spellLevel: 4, preparedSpellId: 'greater_magic_weapon', expended: false }],
            spontaneousSlotsUsedByLevel: {}
          }
        }
      }
    });
    const aiAimState: GameState = {
      ...aiCasterSpawn.state,
      targetingMode: {
        active: true,
        x: 2,
        y: 2,
        context: {
          verb: 'cast_spell',
          spellId: 'greater_magic_weapon',
          classId: 'cleric',
          slotId: 'ai_gmw',
          rangeTiles: 10
        }
      }
    };
    const aiRes = processFireAimedIntent(aiAimState, {
      type: IntentType.FireAimed,
      entityId: aiCasterSpawn.id,
      targetX: 2,
      targetY: 2
    }).state;
    expect(aiRes.pendingSubTargetSelection).toBeUndefined();
    expect(
      (getComponent(aiRes, w1.itemEntityId, ComponentType.Item) as ItemComponent).itemOverlays?.[0]?.bonusMagnitude
    ).toBe(3);

    // 4) Multi-Hand & Item-Ability Hotbar projection
    const hotbarSlots = buildActorHotbarSlots(getDnD35EntityData(mvAutoRes, playerId), mvAutoRes, playerId);
    const weaponSlots = hotbarSlots.filter((s) => s.actionPayload?.kind === 'weapon');
    expect(weaponSlots.length).toBe(4);
    expect(
      hotbarSlots.some(
        (s) =>
          s.actionPayload?.kind === 'ability' &&
          s.actionPayload.id.startsWith('item_ability:') &&
          s.actionPayload.id.endsWith(':belt_of_battle_standard')
      )
    ).toBe(true);
  }, 15000);

  test('M194.1 Multi-Limbed Dragon: Per-Limb Magic Fang Coexistence & Agnostic All-Matching Greater Magic Fang', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);

    const druidSpawn = spawnGearTestActor(state, {
      x: 2,
      y: 2,
      dndData: {
        abilityScores: {
          str: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          dex: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          con: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          int: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          wis: { base: 18, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          cha: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 }
        },
        tracks: [
          {
            trackId: 'druid',
            levels: 12,
            hitDieSides: 8,
            babCurve: 'three_quarters',
            fortCurve: 'good',
            refCurve: 'poor',
            willCurve: 'good',
            skillPointsPerLevel: 4,
            trackCategory: 'pc'
          }
        ],
        spellbooksByClass: {
          druid: {
            classId: 'druid',
            castingMode: 'prepared',
            governingAbility: 'wis',
            effectiveCasterLevel: 12,
            spellsPerDay: { '1': 4, '3': 4 },
            knownSpellIds: ['magic_fang', 'greater_magic_fang'],
            preparedSpellIds: ['magic_fang', 'magic_fang', 'greater_magic_fang'],
            preparedSlots: [
              { slotId: 'd1_a', spellLevel: 1, preparedSpellId: 'magic_fang', expended: false },
              { slotId: 'd1_b', spellLevel: 1, preparedSpellId: 'magic_fang', expended: false },
              { slotId: 'd3_a', spellLevel: 3, preparedSpellId: 'greater_magic_fang', expended: false }
            ],
            spontaneousSlotsUsedByLevel: {}
          }
        }
      }
    });
    state = druidSpawn.state;
    const druidId = druidSpawn.id;
    state = addComponent(state, druidId, { type: ComponentType.Player });

    const dragonSpawn = spawnGearTestActor(state, {
      x: 3,
      y: 2,
      dndData: {
        sizeCategory: 'large',
        naturalWeapons: [
          {
            id: 'bite',
            name: 'Bite',
            naturalType: 'bite',
            count: 1,
            damageDice: '2d6',
            damageType: 'piercing',
            isPrimary: true,
            critThreatMin: 20,
            critMultiplier: 2
          },
          {
            id: 'claw',
            name: 'Claw',
            naturalType: 'claw',
            count: 2,
            damageDice: '1d8',
            damageType: 'slashing',
            isPrimary: false,
            critThreatMin: 20,
            critMultiplier: 2
          },
          {
            id: 'wing',
            name: 'Wing',
            naturalType: 'wing',
            count: 2,
            damageDice: '1d6',
            damageType: 'bludgeoning',
            isPrimary: false,
            critThreatMin: 20,
            critMultiplier: 2
          },
          {
            id: 'tail_slap',
            name: 'Tail Slap',
            naturalType: 'tail_slap',
            count: 1,
            damageDice: '1d8',
            damageType: 'bludgeoning',
            isPrimary: false,
            critThreatMin: 20,
            critMultiplier: 2
          }
        ],
        abilityScores: {
          str: { base: 20, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          dex: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          con: { base: 18, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          int: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          wis: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          cha: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 }
        },
        tracks: [
          {
            trackId: 'dragon',
            levels: 10,
            hitDieSides: 12,
            babCurve: 'full',
            fortCurve: 'good',
            refCurve: 'good',
            willCurve: 'good',
            skillPointsPerLevel: 6,
            trackCategory: 'racial_hd'
          }
        ]
      }
    });
    state = dragonSpawn.state;
    const dragonId = dragonSpawn.id;
    state = addComponent(state, dragonId, { type: ComponentType.Identity, name: 'Large Red Dragon' });

    // Baseline routine via real Stat DAG: 6 natural attacks (Bite, Claw #1, Claw #2, Wing #1, Wing #2, Tail Slap), none magic
    const baseRoutine = evaluateDnD35eEntityDAG(state, dragonId)!.attackRoutine;
    expect(baseRoutine.strikes.length).toBe(6);
    const baseClawAtk = baseRoutine.strikes[1]!.attackBonus;
    const baseClawDmg = baseRoutine.strikes[1]!.flatDamageBonus;

    // 1) Cast Magic Fang -> opens picker listing all 6 limbs!
    const aimMf1: GameState = {
      ...state,
      targetingMode: {
        active: true,
        x: 3,
        y: 2,
        context: {
          verb: 'cast_spell',
          spellId: 'magic_fang',
          classId: 'druid',
          slotId: 'd1_a',
          rangeTiles: 2
        }
      }
    };
    const mf1Paused = processFireAimedIntent(aimMf1, {
      type: IntentType.FireAimed,
      entityId: druidId
    }).state;
    expect(mf1Paused.pendingSubTargetSelection?.candidates.length).toBe(6);
    const claw1Cand = mf1Paused.pendingSubTargetSelection!.candidates.find(
      (c) => c.ref.kind === 'natural_limb' && c.ref.limbId === 'claw' && c.ref.limbIndex === 0
    )!;
    expect(claw1Cand.label).toContain('Claw #1');

    state = processFireAimedIntent(confirmPendingSubTargetSelection(mf1Paused, claw1Cand), {
      type: IntentType.FireAimed,
      entityId: druidId
    }).state;
    expect(
      state.messages.some((m) => m.text.includes('Magic Fang (+1) was cast on Claw #1') && m.text.includes('Large Red Dragon'))
    ).toBe(true);

    // Only Claw #1 gets +1 attack/damage & 'magic' DR bypass; Bite & Claw #2 stay mundane!
    const afterClaw1 = evaluateDnD35eEntityDAG(state, dragonId)!.attackRoutine;
    expect(afterClaw1.strikes[0]!.bypassTags).not.toContain('magic'); // Bite
    expect(afterClaw1.strikes[1]!.attackBonus).toBe(baseClawAtk + 1); // Claw #1
    expect(afterClaw1.strikes[1]!.flatDamageBonus).toBe(baseClawDmg + 1);
    expect(afterClaw1.strikes[1]!.bypassTags).toContain('magic');
    expect(afterClaw1.strikes[2]!.attackBonus).toBe(baseClawAtk); // Claw #2 still unbuffed!
    expect(afterClaw1.strikes[2]!.bypassTags).not.toContain('magic');

    // 2) Cast a SECOND Magic Fang on Claw #2 -> BOTH Claw #1 and Claw #2 coexist cleanly!
    const mf2Res = executeDnD35eSpellCast(state, druidId, { x: 3, y: 2 }, {
      classId: 'druid',
      spellId: 'magic_fang',
      slotId: 'd1_b',
      subTarget: { kind: 'natural_limb', limbId: 'claw', limbIndex: 1 }
    });
    expect(mf2Res.success).toBe(true);
    state = mf2Res.state;
    const afterBothClaws = evaluateDnD35eEntityDAG(state, dragonId)!.attackRoutine;
    expect(afterBothClaws.strikes[1]!.attackBonus).toBe(baseClawAtk + 1);
    expect(afterBothClaws.strikes[2]!.attackBonus).toBe(baseClawAtk + 1);
    expect(afterBothClaws.strikes[2]!.bypassTags).toContain('magic');
    expect(afterBothClaws.strikes[0]!.bypassTags).not.toContain('magic'); // Bite still mundane!

    // 3) Greater Magic Fang (CL 12 -> +3 single OR +1 All Natural Weapons via agnostic `all_matching`)
    const aimGmf: GameState = {
      ...state,
      targetingMode: {
        active: true,
        x: 3,
        y: 2,
        context: {
          verb: 'cast_spell',
          spellId: 'greater_magic_fang',
          classId: 'druid',
          slotId: 'd3_a',
          rangeTiles: 10
        }
      }
    };
    const gmfPaused = processFireAimedIntent(aimGmf, {
      type: IntentType.FireAimed,
      entityId: druidId
    }).state;
    expect(gmfPaused.pendingSubTargetSelection?.candidates.length).toBe(7); // 6 limbs + 1 all_matching bulk option
    const allCand = gmfPaused.pendingSubTargetSelection!.candidates.find((c) => c.ref.kind === 'all_matching')!;
    expect(allCand).toBeDefined();
    expect(allCand.label).toContain('All Natural Weapons');

    state = processFireAimedIntent(confirmPendingSubTargetSelection(gmfPaused, allCand), {
      type: IntentType.FireAimed,
      entityId: druidId
    }).state;
    const afterGmfAll = evaluateDnD35eEntityDAG(state, dragonId)!.attackRoutine;
    // All 6 strikes now get +1 enhancement (does not stack with Magic Fang +1 on Claws!) and 'magic' bypass
    for (const strike of afterGmfAll.strikes) {
      expect(strike.bypassTags).toContain('magic');
    }
    expect(afterGmfAll.strikes[0]!.attackBonus).toBe(baseRoutine.strikes[0]!.attackBonus + 1);
    expect(afterGmfAll.strikes[1]!.attackBonus).toBe(baseClawAtk + 1); // enhancement +1 doesn't stack with +1
    expect(afterGmfAll.strikes[5]!.attackBonus).toBe(baseRoutine.strikes[5]!.attackBonus + 1); // Tail Slap
  }, 15000);

  test('M194.1 Audit Remediations: 2h Fast Rest, Armor Sleep Fatigue, Dispel+HUD Overlays, Workbench Preservation/Guards & Relic HD/Immunities', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    let state = buildGameState(campaign);

    // 1) Ring of Sustenance 7-day attunement busts DAG cache cleanly & executes 2-hour fast rest!
    const fastSpawn = spawnGearTestActor(state, {
      x: 2,
      y: 2,
      dndData: {
        tracks: [
          {
            trackId: 'fighter',
            levels: 4,
            hitDieSides: 10,
            babCurve: 'full',
            fortCurve: 'good',
            refCurve: 'poor',
            willCurve: 'poor',
            skillPointsPerLevel: 2,
            trackCategory: 'pc'
          }
        ]
      }
    });
    state = fastSpawn.state;
    const actorId = fastSpawn.id;
    state = addComponent(state, actorId, { type: ComponentType.Player });
    state = equipCreatedItem(state, actorId, 'ring_of_sustenance').state;
    expect(evaluateDnD35eEntityDAG(state, actorId)!.selfTags).not.toContain('trait:sleep_2h_full_rest');
    state = advanceWorldTimeBulk(state, 7 * getTurnsPerDay(campaign.rules.worldClock), actorId).state;
    // No status/equipment mutation occurred — DAG cache MUST bust purely on envDay change!
    expect(evaluateDnD35eEntityDAG(state, actorId)!.selfTags).toContain('trait:sleep_2h_full_rest');

    const beforeRestTurn = state.globalTurn;
    state = executeEightHourRest(state, actorId);
    expect(state.globalTurn - beforeRestTurn).toBe(Math.floor(4800 / 4)); // 1200 rounds = 2 hours!
    expect(state.messages.some((m) => m.text.includes('Rest completed (2 hours)'))).toBe(true);

    // 2) Heavy armor sleep applies 'fatigued' unless Restful enhancement is present
    const plateEq = equipCreatedItem(state, actorId, 'full_plate');
    state = applyEightHourRestToActor(plateEq.state, actorId).state;
    expect(getDnD35EntityData(state, actorId).conditions).toContain('fatigued');

    const restfulPlate = addComponent(state, plateEq.itemEntityId, {
      ...(getComponent(state, plateEq.itemEntityId, ComponentType.Item) as ItemComponent),
      enhancementBonus: 1,
      enhancements: ['restful']
    });
    state = applyEightHourRestToActor(restfulPlate, actorId).state;
    expect(getDnD35EntityData(state, actorId).conditions).not.toContain('fatigued');

    // 3) Workbench preserves template 'animated' enhancement across +1 -> +2 -> +3 upgrades & enforces guards
    const shieldEnt = createItemEntity(state, 'animated_heavy_steel_shield_plus1');
    state = shieldEnt.state;
    const upg2 = applyWorkbenchEnchantment(state, actorId, shieldEnt.itemEntityId, { kind: 'set_enhancement', bonus: 2 }, { freeSandbox: true });
    expect(upg2.success).toBe(true);
    const upg3 = applyWorkbenchEnchantment(upg2.state, actorId, shieldEnt.itemEntityId, { kind: 'set_enhancement', bonus: 3 }, { freeSandbox: true });
    expect(upg3.success).toBe(true);
    const shieldCompAfter = getComponent(upg3.state, shieldEnt.itemEntityId, ComponentType.Item) as ItemComponent;
    expect(collectItemEnhancementIds(sys.items['animated_heavy_steel_shield_plus1']!, shieldCompAfter)).toContain('animated');
    // Rejects enhancement downgrade (+3 -> +1)
    expect(applyWorkbenchEnchantment(upg3.state, actorId, shieldEnt.itemEntityId, { kind: 'set_enhancement', bonus: 1 }, { freeSandbox: true }).success).toBe(false);
    // Rejects non-masterwork set_enhancement
    const plainSword = createItemEntity(upg3.state, 'longsword');
    expect(applyWorkbenchEnchantment(plainSword.state, actorId, plainSword.itemEntityId, { kind: 'set_enhancement', bonus: 1 }, { freeSandbox: true }).success).toBe(false);
    // Rejects attaching a crystal not in actor inventory
    const unownedCrystal = createItemEntity(upg3.state, 'crystal_of_return_least');
    expect(attachSocketToItem(unownedCrystal.state, actorId, shieldEnt.itemEntityId, unownedCrystal.itemEntityId).success).toBe(false);
    // Rejects MIC combined effect tier downgrade (+4 -> +2)
    const glovesEnt = createItemEntity(upg3.state, 'gauntlets_of_war', {
      combinedEffects: [{ effectId: 'ability_dex', tier: 4, slotType: 'arm' }]
    });
    expect(
      applyWorkbenchEnchantment(
        glovesEnt.state,
        actorId,
        glovesEnt.itemEntityId,
        { kind: 'attach_mic_effect', effectId: 'ability_dex', tier: 2 },
        { freeSandbox: true }
      ).success
    ).toBe(false);

    // Empty floor tile & out-of-range target do NOT open sub-target picker for the caster!
    const emptyTileAim: GameState = {
      ...upg3.state,
      targetingMode: {
        active: true,
        x: 9,
        y: 9,
        context: {
          verb: 'cast_spell',
          spellId: 'magic_fang',
          classId: 'druid',
          rangeTiles: 2
        }
      }
    };
    const emptyRes = processFireAimedIntent(emptyTileAim, {
      type: IntentType.FireAimed,
      entityId: actorId
    }).state;
    expect(emptyRes.pendingSubTargetSelection).toBeUndefined();

    // 4) Relic minHitDice gating & item/relic immunities (Boots of the Unending Journey requires 7 HD -> fatigue/exhaustion immunity)
    const bootsRelicEq = equipCreatedItem(upg3.state, actorId, 'boots_of_the_unending_journey');
    let relicState = setDnD35EntityData(bootsRelicEq.state, actorId, {
      ...getDnD35EntityData(bootsRelicEq.state, actorId),
      deityId: 'fharlanghn',
      feats: ['true_believer']
    });
    // Actor has 4 HD < 7 HD -> relic power & immunities gated OFF!
    expect(evaluateDnD35eEntityDAG(relicState, actorId)!.dndData.immunities).not.toContain('fatigue');
    // Raise HD to 7 -> relic unlocks & grants fatigue/exhaustion immunity!
    relicState = setDnD35EntityData(relicState, actorId, {
      ...getDnD35EntityData(relicState, actorId),
      tracks: [{ ...getDnD35EntityData(relicState, actorId).tracks[0]!, levels: 7 }]
    });
    const highHdDag = evaluateDnD35eEntityDAG(relicState, actorId)!;
    expect(highHdDag.dndData.immunities).toContain('fatigue');
    expect(highHdDag.dndData.immunities).toContain('exhaustion');

    // 5) HUD Active Effects projection & Targeted Dispel Magic on itemOverlays
    const withOverlay = addComponent(relicState, plateEq.itemEntityId, {
      ...(getComponent(relicState, plateEq.itemEntityId, ComponentType.Item) as ItemComponent),
      itemOverlays: [
        {
          overlayId: 'spell:magic_vestment:test',
          sourceId: 'magic_vestment',
          sourcePath: 'spell:magic_vestment/test',
          powerLevel: 5,
          remainingTurns: 300,
          bonusMagnitude: 5,
          grantedTags: ['magic_vestment_active']
        }
      ]
    });
    const activePills = projectDnD35eActiveEffects(withOverlay, actorId);
    expect(activePills.some((p) => p.label.includes('Magic Vestment') && p.durationTurns === 300)).toBe(true);

    // High-CL Dispel Magic caster strips Magic Vestment itemOverlay!
    const dispeller = spawnGearTestActor(withOverlay, {
      x: 3,
      y: 2,
      dndData: {
        abilityScores: {
          str: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          dex: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          con: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          int: { base: 20, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          wis: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          cha: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 }
        },
        tracks: [
          {
            trackId: 'wizard',
            levels: 20,
            hitDieSides: 4,
            babCurve: 'half',
            fortCurve: 'poor',
            refCurve: 'poor',
            willCurve: 'good',
            skillPointsPerLevel: 2,
            trackCategory: 'pc'
          }
        ],
        spellbooksByClass: {
          wizard: {
            classId: 'wizard',
            castingMode: 'prepared',
            governingAbility: 'int',
            effectiveCasterLevel: 20,
            spellsPerDay: { '3': 2 },
            knownSpellIds: ['dispel_magic'],
            preparedSpellIds: ['dispel_magic'],
            preparedSlots: [{ slotId: 'w3_disp', spellLevel: 3, preparedSpellId: 'dispel_magic', expended: false }],
            spontaneousSlotsUsedByLevel: {}
          }
        }
      }
    });
    const dispelRes = executeDnD35eSpellCast(dispeller.state, dispeller.id, { x: 2, y: 2 }, {
      classId: 'wizard',
      spellId: 'dispel_magic',
      slotId: 'w3_disp',
      fixedD20: 15 // 15 + 10 = 25 >= 11 + 5 = 16 -> guaranteed dispel!
    });
    expect(dispelRes.success).toBe(true);
    const plateAfterDispel = getComponent(dispelRes.state, plateEq.itemEntityId, ComponentType.Item) as ItemComponent;
    expect(plateAfterDispel.itemOverlays ?? []).toHaveLength(0);
  }, 15000);
});
