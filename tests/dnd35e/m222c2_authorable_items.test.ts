import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { evaluateDeclarativeWeaponStrikeRiders } from '../../src/rulesets/dnd35e/combat/declarative_strike_riders.ts';
import { applyDeclarativeWeaponStrikeRidersOnHit } from '../../src/rulesets/dnd35e/combat/strike_declarative_rider_apply.ts';
import {
  DND35E_RULE_KEY,
  DND35E_TRAIT_TAG,
  DR_BYPASS_KEY,
  hasBypassTag
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { computeHandleAnimalCheckContext } from '../../src/rulesets/dnd35e/handle_animal_resolver.ts';
import { applyEightHourRestToActor } from '../../src/rulesets/dnd35e/magic/rest_recovery.ts';
import { summarizeMetamagic } from '../../src/rulesets/dnd35e/magic/spell_cast_helpers.ts';
import {
  buildActorResourcePoolsComponent,
  collectActorItemPoolModifiers
} from '../../src/rulesets/dnd35e/progression/ledger_resource_pools.ts';
import { resolveActorSkillsSnapshot } from '../../src/rulesets/dnd35e/skills/skill_synergies.ts';
import { getDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { ITEM_IDS } from '../../src/rulesets/dnd35e/system_content_item_ids.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { applyItemEffect } from '../../src/systems/effects.system.ts';
import { processEquipItemIntent } from '../../src/systems/inventory/equipment_slots.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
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
    skillRanks: { hide: 1, move_silently: 1, swim: 1, search: 1, diplomacy: 1 },
    selectedFeats: ['power_attack', 'dodge', 'shield_proficiency'],
    knownSpells: []
  });
  return { state: clearGearAndInventory(created, playerId), playerId };
}

describe('Wave 222C-2 — 47 SRD Items, 17 Enhancements & Mithral Chain Shirt Parity', () => {
  test('Registry completeness: all 47 new SRD items, 17 new enhancements, and mithral_chain_shirt description fix', () => {
    const newItems = [
      'adamantine_battleaxe',
      'adamantine_breastplate',
      'adamantine_dagger',
      'belt_of_dwarvenkind',
      'bottle_of_air',
      'bracers_of_archery_lesser',
      'breastplate_of_command',
      'circlet_of_persuasion',
      'cloak_of_displacement_minor',
      'dwarven_plate',
      'elixir_of_hiding',
      'elixir_of_love',
      'elixir_of_sneaking',
      'elixir_of_swimming',
      'elixir_of_vision',
      'elven_chain',
      'eyes_of_the_eagle',
      'gauntlets_of_ogre_power',
      'gloves_of_swimming_and_climbing',
      'goggles_of_minute_seeing',
      'hand_of_the_mage',
      'hat_of_disguise',
      'helm_of_comprehend_languages_and_read_magic',
      'horseshoes_of_speed',
      'lens_of_detection',
      'masterwork_cold_iron_longsword',
      'mithral_shirt',
      'necklace_of_adaptation',
      'pearl_of_the_sirines',
      'periapt_of_proof_against_poison',
      'periapt_of_wound_closure',
      'ring_of_blinking',
      'ring_of_climbing',
      'ring_of_climbing_improved',
      'ring_of_freedom_of_movement',
      'ring_of_jumping',
      'ring_of_jumping_improved',
      'ring_of_swimming',
      'ring_of_swimming_improved',
      'rod_of_metamagic_enlarge_lesser',
      'rod_of_metamagic_maximize_lesser',
      'rod_of_metamagic_silent_lesser',
      'shifters_sorrow',
      'silver_dagger_masterwork',
      'sustaining_spoon',
      'vest_of_escape',
      'vestment_druids'
    ];
    for (const id of newItems) {
      expect(ITEM_IDS).toContain(id);
      expect(sys.items[id]?.id).toBe(id);
    }

    const newEnhancements = [
      'axiomatic',
      'brilliant_energy',
      'distance',
      'throwing',
      'shadow',
      'shadow_improved',
      'shadow_greater',
      'silent_moves',
      'silent_moves_improved',
      'silent_moves_greater',
      'slick',
      'slick_improved',
      'slick_greater',
      'spell_resistance_13',
      'spell_resistance_15',
      'spell_resistance_17',
      'spell_resistance_19'
    ];
    for (const id of newEnhancements) {
      expect(sys.itemEnhancements[id]?.id).toBe(id);
    }

    // Mithral Chain Shirt description fix (ACP 0, ASF 10%)
    expect(sys.items['mithral_chain_shirt']?.description).toContain('ACP 0, ASF 10%');
  });

  test('Adamantine Armor DR (Breastplate 2/-, Dwarven Plate 3/-), Spell Resistance Enhancements (SR 13/15/17/19) & Distance/Throwing Weapon Profiles', () => {
    const { state: baseState, playerId } = makeFreshFighter(22251);

    // Adamantine Breastplate -> DR 2/-
    const bpState = equipCreatedItem(baseState, playerId, 'adamantine_breastplate').state;
    const bpDag = evaluateDnD35eEntityDAG(bpState, playerId)!;
    expect(bpDag.dndData.temporaryDamageReductions?.some((dr) => dr.amount === 2 && dr.bypassTags.includes('-'))).toBe(true);

    // Dwarven Plate (adamantine full plate) -> DR 3/-
    const dpState = equipCreatedItem(baseState, playerId, 'dwarven_plate').state;
    const dpDag = evaluateDnD35eEntityDAG(dpState, playerId)!;
    expect(dpDag.dndData.temporaryDamageReductions?.some((dr) => dr.amount === 3 && dr.bypassTags.includes('-'))).toBe(true);

    // Spell Resistance armor enhancements -> SR 13, 15, 17, 19
    for (const [enhId, expectedSr] of [
      ['spell_resistance_13', 13],
      ['spell_resistance_15', 15],
      ['spell_resistance_17', 17],
      ['spell_resistance_19', 19]
    ] as const) {
      const srState = equipCreatedItem(baseState, playerId, 'chainmail', {
        enhancementBonus: 1,
        enhancements: [enhId]
      }).state;
      const srDag = evaluateDnD35eEntityDAG(srState, playerId)!;
      expect(srDag.dndData.spellResistance).toBe(expectedSr);
    }

    // Distance enhancement doubles longbow range increment (100 ft -> 200 ft)
    const bowNormal = equipCreatedItem(baseState, playerId, 'longbow', { enhancementBonus: 1 }).state;
    const bowDist = equipCreatedItem(baseState, playerId, 'longbow', {
      enhancementBonus: 1,
      enhancements: ['distance']
    }).state;
    const normRange = evaluateDnD35eEntityDAG(bowNormal, playerId)!.resolvedWeapons.primaryWeapon.rangeIncrementFt!;
    const distRange = evaluateDnD35eEntityDAG(bowDist, playerId)!.resolvedWeapons.primaryWeapon.rangeIncrementFt!;
    expect(distRange).toBe(normRange * 2);

    // Throwing enhancement grants melee weapon a 10 ft thrown range increment & isThrown flag
    const thrownSword = equipCreatedItem(baseState, playerId, 'longsword', {
      enhancementBonus: 1,
      enhancements: ['throwing']
    }).state;
    const thrownProf = evaluateDnD35eEntityDAG(thrownSword, playerId)!.resolvedWeapons.primaryWeapon;
    expect(thrownProf.isThrown).toBe(true);
    expect(thrownProf.rangeIncrementFt).toBe(10);
  });

  test('Breastplate of Command (passive ally aura), Shifters Sorrow (non-crit revert alternate form + silver bypass), Periapt of Wound Closure (2x rest healing + bleed/stabilize), Belt of Dwarvenkind (Dwarven language + darkvision + CON), Cloak of Displacement & Druid Vestment', () => {
    const { state: baseState, playerId } = makeFreshFighter(22252);

    // Breastplate of Command -> +2 competence CHA skills + ally fear-save aura within 360 ft
    const cmdState = equipCreatedItem(baseState, playerId, 'breastplate_of_command').state;
    const [sAlly, allyId] = createEntity(cmdState);
    let allyState = addComponent(sAlly, allyId, {
      type: ComponentType.Fighter,
      hp: 25,
      maxHp: 25,
      attack: 0,
      defense: 0,
      xp: 0,
      xpGiven: 0
    });
    allyState = addComponent(allyState, allyId, { type: ComponentType.Actor, speed: 30 });
    allyState = addComponent(allyState, allyId, { type: ComponentType.Position, x: 10, y: 5, z: 0 });
    allyState = addComponent(allyState, allyId, { type: ComponentType.Faction, factionId: 'player' });
    allyState = applyCharacterCreationToPlayer(allyState, allyId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 28,
      baseAbilityScores: { str: 12, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });
    const allyDag = evaluateDnD35eEntityDAG(allyState, allyId)!;
    expect(allyDag.statModifiers.some((m) => m.targetStat === 'save_all' && m.value === 2)).toBe(true);

    // Shifter's Sorrow -> silver + magic bypass, non-critical Will DC 15 clears alternate form status!
    const ssState = equipCreatedItem(baseState, playerId, 'shifters_sorrow').state;
    const ssDag = evaluateDnD35eEntityDAG(ssState, playerId)!;
    expect(hasBypassTag(ssDag.attackRoutine.strikes[0]!.bypassTags, DR_BYPASS_KEY.Silver)).toBe(true);
    const [sShape, shapeId] = createEntity(ssState);
    let shapeState = addComponent(sShape, shapeId, {
      type: ComponentType.Fighter,
      hp: 30,
      maxHp: 30,
      attack: 0,
      defense: 0,
      xp: 0,
      xpGiven: 0
    });
    shapeState = addComponent(shapeState, shapeId, { type: ComponentType.Actor, speed: 30 });
    shapeState = addComponent(shapeState, shapeId, { type: ComponentType.Position, x: 6, y: 5, z: 0 });
    shapeState = addComponent(shapeState, shapeId, { type: ComponentType.Faction, factionId: 'enemy' });
    shapeState = addComponent(shapeState, shapeId, {
      type: ComponentType.PropertyOverlay,
      source: 'shapeshift',
      priority: 10,
      grantedTags: ['form:wolf', 'trait:shapeshift_active']
    });
    const shapeDag = evaluateDnD35eEntityDAG(shapeState, shapeId)!;
    const ssRiders = sys.items['shifters_sorrow']?.weaponStrikeRiders ?? [];
    const ssEval = evaluateDeclarativeWeaponStrikeRiders({
      riders: ssRiders,
      isCriticalConfirmed: false,
      attackerHd: 1,
      attackerAbilityMods: ssDag.dagResult.effectiveAbilityModifiers,
      defenderSaveMods: shapeDag.dagResult.saves,
      attackerTags: ssDag.selfTags,
      defenderTags: [...shapeDag.selfTags, 'subtype:shapechanger'],
      weaponTags: ['weapon:shifters_sorrow'],
      priorHitsOnTarget: 0,
      currentRound: 1,
      forcedSaveRoll: 1
    });
    expect(ssEval.clearAlternateFormStatuses).toBe(true);
    expect(ssEval.bonusAlignedDamage).toBeGreaterThanOrEqual(2);
    expect(ssEval.bonusAlignedDamage).toBeLessThanOrEqual(12);
    const ssNonShapeEval = evaluateDeclarativeWeaponStrikeRiders({
      riders: ssRiders,
      isCriticalConfirmed: false,
      attackerHd: 1,
      attackerAbilityMods: ssDag.dagResult.effectiveAbilityModifiers,
      defenderSaveMods: shapeDag.dagResult.saves,
      attackerTags: ssDag.selfTags,
      defenderTags: ['type:humanoid'],
      weaponTags: ['weapon:shifters_sorrow'],
      priorHitsOnTarget: 0,
      currentRound: 1,
      forcedSaveRoll: 1
    });
    expect(ssNonShapeEval.bonusAlignedDamage).toBe(0);
    const afterRevert = applyDeclarativeWeaponStrikeRidersOnHit({
      state: shapeState,
      attackerId: playerId,
      defenderId: shapeId,
      attackerData: ssDag.dndData,
      attackerEval: ssDag,
      defenderEval: shapeDag,
      defenderSelfTags: shapeDag.selfTags,
      strikeWeaponTags: ['weapon:shifters_sorrow'],
      bypassTags: ssDag.attackRoutine.strikes[0]!.bypassTags,
      hitChain: { sourceEntityId: playerId, tags: ['melee'] },
      attackerWeaponRiders: ssRiders,
      isCriticalConfirmed: false,
      forcedRiderSaveRoll: 1,
      newInstances: []
    });
    expect(getComponent(afterRevert.state, shapeId, ComponentType.PropertyOverlay)).toBeUndefined();

    // Periapt of Wound Closure -> 2x natural rest healing + AutoStabilizeNegativeHp + NegateBleed
    const periaptState = equipCreatedItem(baseState, playerId, 'periapt_of_wound_closure').state;
    const periaptDag = evaluateDnD35eEntityDAG(periaptState, playerId)!;
    expect(periaptDag.selfTags).toContain(DND35E_TRAIT_TAG.DoubleNaturalHealing);
    expect(periaptDag.selfTags).toContain(DND35E_TRAIT_TAG.NegateBleed);
    expect(
      periaptDag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.AutoStabilizeNegativeHp && r.value === true)
    ).toBe(true);
    const f0 = getComponent(periaptState, playerId, ComponentType.Fighter) as FighterComponent;
    const wounded = addComponent(periaptState, playerId, { ...f0, hp: 5, maxHp: 40 });
    const rested = applyEightHourRestToActor(wounded, playerId);
    const fRested = getComponent(rested.state, playerId, ComponentType.Fighter) as FighterComponent;
    expect(fRested.hp - 5).toBe(2); // 1 HD * 2x = 2 HP!

    // Belt of Dwarvenkind -> grants 'dwarven' language, +2 CON for non-dwarves, 60 ft darkvision
    const beltState = equipCreatedItem(baseState, playerId, 'belt_of_dwarvenkind').state;
    const beltDag = evaluateDnD35eEntityDAG(beltState, playerId)!;
    expect(beltDag.dndData.languages).toContain('dwarven');
    expect(beltDag.dagResult.effectiveAbilities.con.base).toBe(14);

    // Cloak of Displacement (Minor) -> 20% miss chance
    const cloakState = equipCreatedItem(baseState, playerId, 'cloak_of_displacement_minor').state;
    const cloakDag = evaluateDnD35eEntityDAG(cloakState, playerId)!;
    expect(cloakDag.statModifiers.some((m) => m.targetStat === 'miss_chance' && m.value === 20)).toBe(true);

    // Druid's Vestment -> +1 daily Wild Shape pool on Druid 5
    const { state: sDruid0, playerId: druidId } = buildOpenArenaState(campaign, { playerX: 3, playerY: 3, playerHp: 40 });
    let druidState = applyCharacterCreationToPlayer(sDruid0, druidId, {
      raceId: 'human',
      classId: 'druid',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 28,
      baseAbilityScores: { str: 10, dex: 12, con: 12, int: 10, wis: 16, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });
    for (let i = 0; i < 4; i++) {
      druidState = applyLevelUpToActor(druidState, druidId, {
        classId: 'druid',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      }).state;
    }
    const wsBefore =
      (getComponent(druidState, druidId, ComponentType.ResourcePool) as ResourcePoolComponent)?.pools['wild_shape']?.max ?? 0;
    const druidWithVest = equipCreatedItem(clearGearAndInventory(druidState, druidId), druidId, 'vestment_druids').state;
    const druidDnd = getDnD35EntityData(druidWithVest, druidId);
    const itemPoolCtx = collectActorItemPoolModifiers(druidWithVest, druidId, druidDnd, sys);
    const rebuiltPools = buildActorResourcePoolsComponent(druidDnd, sys, undefined, undefined, itemPoolCtx);
    expect(rebuiltPools?.pools['wild_shape']?.max).toBe(wsBefore + 1);

    // Circlet of Persuasion -> +3 competence bonus to untrained Handle Animal Charisma check (`cha_check`)!
    const baseChaCheck = computeHandleAnimalCheckContext(baseState, playerId, allyId).chaModifier;
    const circletState = equipCreatedItem(baseState, playerId, 'circlet_of_persuasion').state;
    const circletChaCheck = computeHandleAnimalCheckContext(circletState, playerId, allyId).chaModifier;
    expect(circletChaCheck - baseChaCheck).toBe(3);
  });

  test('Metamagic Rods (Enlarge, Maximize, Silent Lesser) & Elixirs (Hiding, Sneaking, Swimming, Vision) live consumable effects', () => {
    const { state: baseState, playerId } = makeFreshFighter(22253);

    // Metamagic Rods (Lesser) slot-free summary
    for (const [itemId, rodKey, flagKey] of [
      ['rod_of_metamagic_enlarge_lesser', 'rod:enlarge', 'enlarge'],
      ['rod_of_metamagic_maximize_lesser', 'rod:maximize', 'maximize'],
      ['rod_of_metamagic_silent_lesser', 'rod:silent', 'silent']
    ] as const) {
      expect(sys.items[itemId]?.metamagicRodDescriptor?.maxSpellLevel).toBe(3);
      const summary = summarizeMetamagic([rodKey], sys);
      expect(summary.slotBump).toBe(0);
      if (flagKey === 'enlarge') {
        expect(summary.rangeMultiplier).toBe(2);
      } else {
        expect(summary.flags[flagKey]).toBe(true);
      }
    }

    // Elixirs of Hiding, Sneaking, Swimming, Vision -> +10 competence skill bonus on consumption!
    for (const [effectId, label, skillId] of [
      ['elixir_of_hiding_dose', 'Elixir of Hiding', 'hide'],
      ['elixir_of_sneaking_dose', 'Elixir of Sneaking', 'move_silently'],
      ['elixir_of_swimming_dose', 'Elixir of Swimming', 'swim'],
      ['elixir_of_vision_dose', 'Elixir of Vision', 'search']
    ] as const) {
      const consumedState = applyItemEffect(baseState, playerId, effectId, label, playerId);
      const dag = evaluateDnD35eEntityDAG(consumedState, playerId)!;
      const dnd = getDnD35EntityData(consumedState, playerId);
      const snap = resolveActorSkillsSnapshot({
        skillRanks: dnd.skillRanks,
        effectiveAbilityModifiers: dag.dagResult.effectiveAbilityModifiers,
        statModifiers: dag.statModifiers,
        skillRegistry: sys.skills
      });
      // 1 rank + 1 ability mod + 10 competence elixir = 12!
      expect(snap[skillId]?.totalModifier).toBe(12);
    }
  });
});
