import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { resolveDnD35eMeleeAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { computeActorCarriedWeightLbs } from '../../src/rulesets/dnd35e/combat/tactical_doctrine.ts';
import { DR_BYPASS_KEY, hasBypassTag } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { activateEquippedItemAbility } from '../../src/rulesets/dnd35e/equipment/item_activation.ts';
import { summarizeMetamagic } from '../../src/rulesets/dnd35e/magic/spell_cast_helpers.ts';
import { resolveActorSkillsSnapshot } from '../../src/rulesets/dnd35e/skills/skill_synergies.ts';
import { resolveActorEffectiveSensoryProfile } from '../../src/rulesets/dnd35e/spatial/sense_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { applyItemEffect } from '../../src/systems/effects.system.ts';
import { evaluateInventoryCapacity } from '../../src/systems/inventory.system.ts';
import { processEquipItemIntent } from '../../src/systems/inventory/equipment_slots.ts';
import { matchesEntityTagCondition } from '../../src/systems/reaction.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type ResourcePoolComponent,
  toItemInstanceId
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

function clearGearAndInventory(state: GameState, actorId: EntityId): GameState {
  const eq = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent;
  let next = addComponent(state, actorId, {
    ...eq,
    slots: eq.slots.map((s) => ({ ...s, equippedItem: null }))
  });
  const inv = getComponent(next, actorId, ComponentType.Inventory) as InventoryComponent;
  next = addComponent(next, actorId, { ...inv, items: [] });
  return next;
}

function equipCreatedItem(
  state: GameState,
  actorId: EntityId,
  itemId: string,
  overrides?: Partial<ItemComponent>
): { readonly state: GameState; readonly itemEntityId: EntityId } {
  const [s1, itemEntityId] = createEntity(state);
  let s = addComponent(s1, itemEntityId, {
    type: ComponentType.Item,
    itemId,
    instanceId: toItemInstanceId(`${itemId}_${itemEntityId}`),
    ...overrides
  });
  const inv = getComponent(s, actorId, ComponentType.Inventory) as InventoryComponent;
  const idx = inv.items.length;
  s = addComponent(s, actorId, { ...inv, items: [...inv.items, itemEntityId] });
  const eqRes = processEquipItemIntent(s, actorId, idx);
  expect(eqRes.success).toBe(true);
  return { state: eqRes.state, itemEntityId };
}

function makeFreshFighter(seed: number): { readonly state: GameState; readonly playerId: EntityId } {
  initRNG(seed);
  const { state: s0, playerId } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 40 });
  const created = applyCharacterCreationToPlayer(s0, playerId, {
    raceId: 'human',
    classId: 'fighter',
    alignment: 'LG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 28,
    baseAbilityScores: { str: 12, dex: 12, con: 12, int: 12, wis: 12, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { hide: 1, move_silently: 1 },
    selectedFeats: ['power_attack', 'dodge', 'shield_proficiency'],
    knownSpells: []
  });
  return { state: clearGearAndInventory(created, playerId), playerId };
}

describe('Wave 222B — Declared-Only Items, Enhancements & Shipped Item Parity', () => {
  test('Ability-enhancing wondrous item families (+2/+4/+6 Amulet of Health, Cloak of Charisma, Gloves of Dexterity, Headband of Intellect, Periapt of Wisdom)', () => {
    const cases: ReadonlyArray<{
      readonly itemId: string;
      readonly ability: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
      readonly expectedScore: number;
    }> = [
      { itemId: 'amulet_of_health_plus2', ability: 'con', expectedScore: 14 },
      { itemId: 'amulet_of_health_plus4', ability: 'con', expectedScore: 16 },
      { itemId: 'amulet_of_health_plus6', ability: 'con', expectedScore: 18 },
      { itemId: 'cloak_of_charisma_plus2', ability: 'cha', expectedScore: 14 },
      { itemId: 'cloak_of_charisma_plus4', ability: 'cha', expectedScore: 16 },
      { itemId: 'cloak_of_charisma_plus6', ability: 'cha', expectedScore: 18 },
      { itemId: 'gloves_of_dexterity_plus2', ability: 'dex', expectedScore: 14 },
      { itemId: 'gloves_of_dexterity_plus4', ability: 'dex', expectedScore: 16 },
      { itemId: 'gloves_of_dexterity_plus6', ability: 'dex', expectedScore: 18 },
      { itemId: 'headband_of_intellect_plus2', ability: 'int', expectedScore: 14 },
      { itemId: 'headband_of_intellect_plus4', ability: 'int', expectedScore: 16 },
      { itemId: 'headband_of_intellect_plus6', ability: 'int', expectedScore: 18 },
      { itemId: 'periapt_of_wisdom_plus2', ability: 'wis', expectedScore: 14 },
      { itemId: 'periapt_of_wisdom_plus4', ability: 'wis', expectedScore: 16 },
      { itemId: 'periapt_of_wisdom_plus6', ability: 'wis', expectedScore: 18 }
    ];

    const { state: baseState, playerId } = makeFreshFighter(22231);
    for (const c of cases) {
      const equipped = equipCreatedItem(baseState, playerId, c.itemId);
      const dag = evaluateDnD35eEntityDAG(equipped.state, playerId)!;
      expect(dag.dagResult.effectiveAbilities[c.ability].base).toBe(c.expectedScore);
    }
  });

  test('Goggles of Night (60ft Darkvision), Boots/Cloak of Elvenkind (+5 Move Silently/Hide), Amulet of Mighty Fists (+1 unarmed only), Darkwood Buckler, Bag of Holding, Handy Haversack, Boots of Speed (free Haste) & Empower Rod', () => {
    let { state, playerId } = makeFreshFighter(22232);

    // Goggles of Night -> Human gains 60 ft Darkvision via live sensory profile
    const humanBaseSenses = resolveActorEffectiveSensoryProfile(state, playerId);
    expect(humanBaseSenses.darkvisionRangeFt).toBe(0);
    const gogglesState = equipCreatedItem(state, playerId, 'goggles_of_night').state;
    expect(resolveActorEffectiveSensoryProfile(gogglesState, playerId).darkvisionRangeFt).toBe(60);

    // Boots & Cloak of Elvenkind -> +5 competence Move Silently & Hide
    let stealthState = equipCreatedItem(state, playerId, 'boots_of_elvenkind').state;
    stealthState = equipCreatedItem(stealthState, playerId, 'cloak_of_elvenkind').state;
    const stealthDag = evaluateDnD35eEntityDAG(stealthState, playerId)!;
    const stealthDnd = getDnD35EntityData(stealthState, playerId);
    const stealthSkills = resolveActorSkillsSnapshot({
      skillRanks: stealthDnd.skillRanks,
      effectiveAbilityModifiers: stealthDag.dagResult.effectiveAbilityModifiers,
      statModifiers: stealthDag.statModifiers,
      skillRegistry: sys.skills
    });
    expect(stealthSkills['move_silently']?.totalModifier).toBe(7); // 1 rank + 1 dex + 5 boots
    expect(stealthSkills['hide']?.totalModifier).toBe(7); // 1 rank + 1 dex + 5 cloak

    // Darkwood Buckler -> ACP 0, weight 2.5 lb, +1 shield AC
    const bucklerState = equipCreatedItem(state, playerId, 'darkwood_buckler').state;
    const bucklerDag = evaluateDnD35eEntityDAG(bucklerState, playerId)!;
    expect(bucklerDag.armorCheckPenalty).toBe(0);
    expect(bucklerDag.dagResult.wornShieldBreakdown.total).toBe(1);
    expect(sys.items['darkwood_buckler']?.weight).toBe(2.5);

    // Amulet of Mighty Fists +1 -> +1 strike attack/damage on unarmed strike, +0 on longsword!
    const amuletState = equipCreatedItem(state, playerId, 'amulet_of_mighty_fists_plus1').state;
    const unarmedDag = evaluateDnD35eEntityDAG(amuletState, playerId)!;
    expect(unarmedDag.attackRoutine.strikes[0]?.weaponId).toBe('unarmed_strike');
    expect(unarmedDag.attackRoutine.strikes[0]?.attackBonus).toBe(3); // +1 BAB + 1 STR + 1 Amulet
    const swordWithAmulet = equipCreatedItem(amuletState, playerId, 'longsword').state;
    const swordDag = evaluateDnD35eEntityDAG(swordWithAmulet, playerId)!;
    expect(swordDag.attackRoutine.strikes[0]?.weaponId).toBe('longsword');
    expect(swordDag.attackRoutine.strikes[0]?.attackBonus).toBe(2); // +1 BAB + 1 STR (+0 Amulet!)

    // Bag of Holding Type I (+20 slots, +250 lb, fixed 15 lb) & Handy Haversack (+12 slots, +120 lb, fixed 5 lb)
    const baseCap = evaluateInventoryCapacity(state, playerId);
    const bagState = equipCreatedItem(state, playerId, 'bag_of_holding_type_i').state;
    const bagCap = evaluateInventoryCapacity(bagState, playerId);
    expect(bagCap.maxSlots - baseCap.maxSlots).toBe(20);
    expect(bagCap.maxWeightLbs - baseCap.maxWeightLbs).toBe(250);
    expect(computeActorCarriedWeightLbs(bagState, playerId)).toBeGreaterThanOrEqual(15);

    const haversackState = equipCreatedItem(state, playerId, 'handy_haversack').state;
    const havCap = evaluateInventoryCapacity(haversackState, playerId);
    expect(havCap.maxSlots - baseCap.maxSlots).toBe(12);
    expect(havCap.maxWeightLbs - baseCap.maxWeightLbs).toBe(120);

    // Boots of Speed -> free-action activation grants Haste (+1 atk, +1 dodge AC/Ref, +30 speed, +1 extra attack) and uses 1/10 charges
    const bootsEq = equipCreatedItem(state, playerId, 'boots_of_speed');
    let speedState = setDnD35EntityData(bootsEq.state, playerId, {
      ...getDnD35EntityData(bootsEq.state, playerId),
      actionBudget: createRoundActionBudget({ dexModifier: 1 })
    });
    const speedAct = activateEquippedItemAbility(speedState, playerId, bootsEq.itemEntityId, 'boots_of_speed_haste');
    expect(speedAct.success).toBe(true);
    speedState = speedAct.state;
    const bootsPools = getComponent(speedState, bootsEq.itemEntityId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(bootsPools.pools['boots_of_speed_haste']?.current).toBe(9);
    const baseBootsDag = evaluateDnD35eEntityDAG(bootsEq.state, playerId)!;
    const hastedDag = evaluateDnD35eEntityDAG(speedState, playerId)!;
    expect(hastedDag.dagResult.speed - baseBootsDag.dagResult.speed).toBe(30); // +30 haste enhancement speed
    expect(hastedDag.dagResult.saves.ref).toBe(2); // 0 base + 1 dex + 1 dodge
    expect(hastedDag.statModifiers.some((m) => m.targetStat === 'extra_full_bab_attacks' && m.value === 1)).toBe(true);

    // Lesser Rod of Metamagic, Empower -> slot-free Empower
    expect(sys.items['rod_of_metamagic_empower_lesser']?.metamagicRodDescriptor?.maxSpellLevel).toBe(3);
    const rodSummary = summarizeMetamagic(['rod:empower'], sys);
    expect(rodSummary.flags.empower).toBe(true);
    expect(rodSummary.slotBump).toBe(0);
  });

  test('All 6 Weapon Enhancements (Flaming Burst, Icy Burst, Shock, Shocking Burst, Holy, Unholy) & Shipped Elixir/Robe Parity', () => {
    initRNG(22233);
    const { state: baseState, playerId } = makeFreshFighter(22233);

    const [sEnemy, enemyId] = createEntity(baseState);
    let meleeBase = addComponent(sEnemy, enemyId, {
      type: ComponentType.Fighter,
      hp: 60,
      maxHp: 60,
      attack: 0,
      defense: 0,
      xp: 0,
      xpGiven: 0
    });
    meleeBase = addComponent(meleeBase, enemyId, { type: ComponentType.Actor, speed: 30 });
    meleeBase = addComponent(meleeBase, enemyId, { type: ComponentType.Position, x: 6, y: 5, z: 0 });
    meleeBase = addComponent(meleeBase, enemyId, { type: ComponentType.Faction, factionId: 'enemy' });
    meleeBase = addComponent(meleeBase, enemyId, { type: ComponentType.Attitude, attitude: 'hostile' });

    for (const [enhId, expectedDmgType, expectCrit] of [
      ['flaming_burst', 'fire', true],
      ['icy_burst', 'cold', true],
      ['shock', 'electricity', false],
      ['shocking_burst', 'electricity', true]
    ] as const) {
      const eq = equipCreatedItem(meleeBase, playerId, 'longsword', { enhancements: [enhId] });
      const dag = evaluateDnD35eEntityDAG(eq.state, playerId)!;
      const strike = dag.attackRoutine.strikes[0]!;
      const hitRider = strike.damageRiders?.find((r) => r.trigger === 'on_hit');
      expect(hitRider?.damageType).toBe(expectedDmgType);
      expect(hitRider?.dice).toBe('1d6');
      if (expectCrit) {
        const critRider = strike.damageRiders?.find((r) => r.trigger === 'on_crit');
        expect(critRider?.damageType).toBe(expectedDmgType);
        expect(critRider?.diceByCritMultiplier?.['2']).toBe('1d10');
      }
      const afterStrike = resolveDnD35eMeleeAttack(eq.state, playerId, enemyId);
      expect(afterStrike).toBeDefined();
    }

    // Holy (+2d6 vs alignment:evil, bypass:good) & Unholy (+2d6 vs alignment:good, bypass:evil)
    const holyEq = equipCreatedItem(meleeBase, playerId, 'longsword', { enhancementBonus: 1, enhancements: ['holy'] });
    const holyDag = evaluateDnD35eEntityDAG(holyEq.state, playerId)!;
    const holyStrike = holyDag.attackRoutine.strikes[0]!;
    expect(hasBypassTag(holyStrike.bypassTags, DR_BYPASS_KEY.Good)).toBe(true);
    const holyRider = holyStrike.damageRiders?.[0]!;
    expect(holyRider.dice).toBe('2d6');
    expect(matchesEntityTagCondition(holyRider.condition!, ['alignment:evil'], [], holyDag.selfTags)).toBe(true);
    expect(matchesEntityTagCondition(holyRider.condition!, ['alignment:N'], [], holyDag.selfTags)).toBe(false);

    const unholyEq = equipCreatedItem(meleeBase, playerId, 'longsword', { enhancementBonus: 1, enhancements: ['unholy'] });
    const unholyDag = evaluateDnD35eEntityDAG(unholyEq.state, playerId)!;
    const unholyStrike = unholyDag.attackRoutine.strikes[0]!;
    expect(hasBypassTag(unholyStrike.bypassTags, DR_BYPASS_KEY.Evil)).toBe(true);
    const unholyRider = unholyStrike.damageRiders?.[0]!;
    expect(unholyRider.dice).toBe('2d6');
    expect(matchesEntityTagCondition(unholyRider.condition!, ['alignment:good'], [], unholyDag.selfTags)).toBe(true);
    expect(matchesEntityTagCondition(unholyRider.condition!, ['alignment:N'], [], unholyDag.selfTags)).toBe(false);

    // Shipped M220 items parity: Elixir of Fire Breath + Robe of Scintillating Colors
    const [sElixir, elixirId] = createEntity(baseState);
    const withElixirItem = addComponent(sElixir, elixirId, {
      type: ComponentType.Item,
      itemId: 'elixir_of_fire_breath',
      instanceId: toItemInstanceId(`elixir_${elixirId}`)
    });
    const withElixir = applyItemEffect(withElixirItem, playerId, 'item_special:elixir_of_fire_breath', 'Elixir of Fire Breath', playerId, { itemEntityId: elixirId });
    const elixirPools = getComponent(withElixir, playerId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(elixirPools.pools['elixir_fire_breath']?.max).toBe(3);

    const robeEq = equipCreatedItem(withElixir, playerId, 'robe_of_scintillating_colors');
    const robeAct = activateEquippedItemAbility(robeEq.state, playerId, robeEq.itemEntityId, 'scintillating_colors_gaze');
    expect(robeAct.success).toBe(true);
  });
});
