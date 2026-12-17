import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../../src/core/ecs/ecs_item_promoter.ts';
import { initRNG } from '../../../src/core/rng.ts';
import { applyCharacterCreationToPlayer } from '../../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { DND35E_CP_PER_GP } from '../../../src/rulesets/dnd35e/currency.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { isOffensiveDnD35Spell } from '../../../src/rulesets/dnd35e/magic/target_category_filter.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { addEntityCurrency } from '../../../src/systems/currency.system.ts';
import { buildAnatomyEquipmentSlots } from '../../../src/systems/inventory/equipment_slots.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent
} from '../../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../../src/types/game-state.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

const HALF2_DECLARED_SPELLS: ReadonlyArray<string> = [
  'globe_of_invulnerability', 'grasping_hand', 'greater_dispel_magic', 'greater_invisibility',
  'greater_magic_fang', 'greater_magic_weapon', 'greater_teleport', 'guidance', 'harm', 'heal',
  'heal_mass', 'heat_metal', 'heroes_feast', 'hold_animal', 'holy_aura', 'holy_smite',
  'horrid_wilting', 'ice_storm', 'identify', 'implosion', 'incendiary_cloud', 'inflict_light_wounds',
  'inflict_light_wounds_mass', 'invisibility', 'invisibility_purge', 'irians_light', 'iron_body',
  'keen_edge', 'legend_lore', 'lesser_restoration', 'light', 'lightning_bolt', 'locate_object',
  'mages_disjunction', 'magic_circle_against_evil', 'magic_stone', 'mass_death_ward',
  'mass_resist_energy', 'melfs_acid_arrow', 'meteor_swarm', 'mind_blank', 'miracle', 'mirror_image',
  'moment_of_prescience', 'neutralize_poison', 'nondetection', 'obscuring_mist', 'order_s_wrath',
  'owls_wisdom', 'phantasmal_killer', 'phase_door', 'plant_growth', 'polar_ray',
  'polymorph_any_object', 'power_word_blind', 'power_word_kill', 'power_word_stun',
  'produce_flame', 'protection_from_energy', 'protection_from_evil', 'protection_from_spells',
  'raise_dead', 'ray_of_enfeeblement', 'ray_of_frost', 'read_magic', 'reduce_person', 'regenerate',
  'remove_blindness_deafness', 'remove_curse', 'remove_disease', 'repel_wood', 'repulsion',
  'resist_energy', 'resistance', 'righteous_might', 'sanctuary', 'scorching_ray', 'screen',
  'searing_light', 'see_invisibility', 'shambler', 'shapechange', 'shatter', 'shield',
  'shield_of_faith', 'shield_of_law', 'shield_other', 'shillelagh', 'shocking_grasp', 'silence',
  'sleep', 'sleet_storm', 'slow', 'soften_earth_and_stone', 'solid_fog', 'sound_burst',
  'speak_with_animals', 'speak_with_dead', 'speak_with_plants', 'spell_immunity',
  'spell_resistance', 'spike_stones', 'spiritual_weapon', 'stinking_cloud', 'stone_to_flesh',
  'stoneskin', 'summon_monster_iii', 'sunbeam', 'superior_resistance', 'tongues', 'triadspell',
  'true_strike', 'vampiric_touch', 'virtue', 'web'
];

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

interface Half2ArenaFixture {
  readonly state: GameState;
  readonly castersByClass: Readonly<Record<string, EntityId>>;
  readonly weaponByCasterId: Readonly<Record<EntityId, EntityId>>;
  readonly enemyId: EntityId;
  readonly corpsePos: { readonly x: number; readonly y: number; readonly z: number };
  readonly allyId: EntityId;
}

function buildHalf2CastersArena(): Half2ArenaFixture {
  initRNG(22204);
  const sampleItemId = Object.keys(campaign.items).find((id) => campaign.items[id]?.equipSlot === 'main_hand') ?? Object.keys(campaign.items)[0]!;
  const patchedCampaign = {
    ...campaign,
    items: {
      ...campaign.items,
      test_spell_material_pouch: {
        id: 'test_spell_material_pouch',
        name: 'Sacred Flask & Focus',
        char: '!',
        color: '#ffffff',
        type: 'misc' as const,
        value: 1000,
        baseValue: 1000,
        weight: 1,
        tags: ['holy_water', 'unholy_water', 'diamond', 'material_component', 'spellcasting_focus', 'divine_focus']
      },
      test_caster_longsword: {
        ...campaign.items[sampleItemId]!,
        id: 'test_caster_longsword',
        name: 'Test Longsword',
        equipSlot: 'main_hand' as const,
        tags: ['weapon', 'melee', 'martial', 'slashing']
      }
    }
  };
  const arena = buildOpenArenaState(patchedCampaign as GameState['campaign'], { playerX: 5, playerY: 5, playerHp: 120 });
  let state = addComponent(arena.state, arena.playerId, { type: ComponentType.Faction, factionId: 'player' });
  const weaponByCasterId: Record<EntityId, EntityId> = {};

  const createCaster = (baseState: GameState, existingId: EntityId | undefined, classId: string): { s: GameState; id: EntityId } => {
    let s = baseState;
    let id = existingId;
    if (id === undefined) {
      const created = createEntity(s, `Caster2_${classId}`);
      s = created[0];
      id = created[1];
      s = addComponent(s, id, { type: ComponentType.Fighter, hp: 120, maxHp: 120, attack: 5, defense: 14, xp: 0, xpGiven: 0 });
      s = addComponent(s, id, { type: ComponentType.Actor, speed: 30 });
      s = addComponent(s, id, { type: ComponentType.Position, x: 5, y: 5, z: 0 });
      s = addComponent(s, id, { type: ComponentType.Faction, factionId: 'player' });
      s = addComponent(s, id, { type: ComponentType.StatusEffects, activeEffects: [] });
    }
    s = addComponent(s, id, { type: ComponentType.Equipment, slots: buildAnatomyEquipmentSlots('humanoid_biped') });
    s = addComponent(s, id, { type: ComponentType.Inventory, items: [], baseCapacity: 100, currencyBalance: 0 });
    s = applyCharacterCreationToPlayer(s, id, {
      raceId: 'human',
      classId,
      alignment: 'N',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 10, dex: 14, con: 14, int: 18, wis: 18, cha: 14 },
      selectedAcfs: [],
      domains: classId === 'cleric' ? ['war', 'healing'] : [],
      prohibitedSchools: [],
      skillRanks: { concentration: 4, spellcraft: 4 },
      selectedFeats: ['eschew_materials'],
      knownSpells: []
    });
    for (let lvl = 2; lvl <= 17; lvl++) {
      s = applyLevelUpToActor(s, id, {
        classId,
        hpMethod: 'average',
        addedSkillRanks: { concentration: 1, spellcraft: 1 },
        selectedFeats: []
      }).state;
    }
    s = addEntityCurrency(s, id, 100000 * DND35E_CP_PER_GP).state;
    const dnd = getDnD35EntityData(s, id);
    s = setDnD35EntityData(s, id, { ...dnd, xpTotal: 250000 });
    const [sMat1, matId1] = spawnItem(s, 'test_spell_material_pouch', 5, 5);
    const [sMat2, matId2] = spawnItem(sMat1, 'test_spell_material_pouch', 5, 5);
    const [sWep, wepId] = spawnItem(sMat2, 'test_caster_longsword', 5, 5);
    s = sWep;
    const inv = getComponent(s, id, ComponentType.Inventory) as InventoryComponent;
    s = addComponent(s, id, { ...inv, items: [...inv.items, matId1, matId2, wepId] });
    const equip = getComponent(s, id, ComponentType.Equipment) as EquipmentComponent;
    s = addComponent(s, id, {
      ...equip,
      slots: equip.slots.map((slot) =>
        slot.slotId === 'main_hand' ? { ...slot, equippedItem: wepId } : slot
      )
    });
    weaponByCasterId[id] = wepId;
    return { s, id };
  };

  const clericRes = createCaster(state, arena.playerId, 'cleric');
  const wizardRes = createCaster(clericRes.s, undefined, 'wizard');
  const druidRes = createCaster(wizardRes.s, undefined, 'druid');
  const bardRes = createCaster(druidRes.s, undefined, 'bard');
  state = bardRes.s;

  const makeTarget = (baseState: GameState, name: string, x: number, y: number, factionId: string, dead = false): { s: GameState; id: EntityId } => {
    const [s0, id] = createEntity(baseState, name);
    let s = addComponent(s0, id, { type: ComponentType.Fighter, hp: dead ? -12 : 80, maxHp: 80, attack: 2, defense: 10, xp: 0, xpGiven: 0 });
    s = addComponent(s, id, { type: ComponentType.Actor, speed: 30 });
    s = addComponent(s, id, { type: ComponentType.Position, x, y, z: 0 });
    s = addComponent(s, id, { type: ComponentType.Faction, factionId });
    if (factionId !== 'player') s = addComponent(s, id, { type: ComponentType.Attitude, attitude: 'hostile' });
    s = addComponent(s, id, { type: ComponentType.Equipment, slots: buildAnatomyEquipmentSlots('humanoid_biped') });
    s = addComponent(s, id, { type: ComponentType.Inventory, items: [], baseCapacity: 20, currencyBalance: 0 });
    s = addComponent(s, id, { type: ComponentType.StatusEffects, activeEffects: [] });
    s = applyCharacterCreationToPlayer(s, id, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'N',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });
    s = addComponent(s, id, { type: ComponentType.Fighter, hp: dead ? -12 : 80, maxHp: 80, attack: 2, defense: 10, xp: 0, xpGiven: 0 });
    if (dead) {
      s = addComponent(s, id, { type: ComponentType.Death, deathTurn: 1 });
    }
    return { s, id };
  };

  const foe = makeTarget(state, 'Hostile Foe 2', 7, 5, 'enemy', false);
  const corpse = makeTarget(foe.s, 'Fallen Adventurer', 5, 6, 'player', true);
  const ally = makeTarget(corpse.s, 'Allied Guard 2', 6, 5, 'player', false);
  state = ally.s;

  return {
    state,
    castersByClass: {
      cleric: clericRes.id,
      wizard: wizardRes.id,
      druid: druidRes.id,
      bard: bardRes.id
    },
    weaponByCasterId,
    enemyId: foe.id,
    corpsePos: { x: 5, y: 6, z: 0 },
    allyId: ally.id
  };
}

const HALF2_FIXTURE = buildHalf2CastersArena();

function resolveBestClassForSpell(levelByClass: Readonly<Record<string, number>>): string {
  for (const cls of ['cleric', 'wizard', 'druid', 'bard'] as const) {
    if (levelByClass[cls] !== undefined) return cls;
  }
  return 'wizard';
}

function runHalf2SpellBatch(spellIds: ReadonlyArray<string>): void {
  for (const spellId of spellIds) {
    const spell = sys.spells[spellId]!;
    expect(spell).toBeDefined();
    const classId = resolveBestClassForSpell(spell.levelByClass);
    const casterId = HALF2_FIXTURE.castersByClass[classId]!;
    const offensive = isOffensiveDnD35Spell(spell, HALF2_FIXTURE.state.campaign.status);
    const needsCorpse =
      spell.targeting?.validTargetCategories?.includes('corpse') ||
      spell.effectUnits.some((u) => u.type === 'resurrection' || u.type === 'corpse_commune');
    const needsItem =
      spell.targeting?.requiresTargetItemEntity ||
      spell.effectUnits.some((u) => u.type === 'item_overlay' || u.type === 'identify');
    const targetPos = needsCorpse
      ? HALF2_FIXTURE.corpsePos
      : spell.range === 'personal' || needsItem
        ? { x: 5, y: 5, z: 0 }
        : spell.range === 'touch'
          ? offensive
            ? { x: 5, y: 6, z: 0 }
            : { x: 5, y: 5, z: 0 }
          : offensive
            ? { x: 7, y: 5, z: 0 }
            : { x: 6, y: 5, z: 0 };

    const res = executeDnD35eSpellCast(HALF2_FIXTURE.state, casterId, targetPos, {
      classId,
      spellId,
      bypassSlotSpend: true,
      ...(needsItem ? { targetItemEntityId: HALF2_FIXTURE.weaponByCasterId[casterId] } : {}),
      ...(spell.wishDescriptor !== undefined
        ? { wishRequest: { mode: 'duplicate_spell' as const, emulatedSpellId: 'heal' } }
        : {})
    });
    if (!res.success) {
      throw new Error(`Spell ${spellId} failed live cast under ${classId}`);
    }
    expect(res.success).toBe(true);
  }
}

describe('Wave 222A: Declared-Only Spells Batch 2 (G-Z, 115 Spells) Live Pipeline & Remediations', () => {
  test('quarter 1 of G-Z declared spells (29 spells) execute cleanly through live executeDnD35eSpellCast', () => {
    runHalf2SpellBatch(HALF2_DECLARED_SPELLS.slice(0, 29));
  });

  test('quarter 2 of G-Z declared spells (29 spells) execute cleanly through live executeDnD35eSpellCast', () => {
    runHalf2SpellBatch(HALF2_DECLARED_SPELLS.slice(29, 58));
  });

  test('quarter 3 of G-Z declared spells (29 spells) execute cleanly through live executeDnD35eSpellCast', () => {
    runHalf2SpellBatch(HALF2_DECLARED_SPELLS.slice(58, 87));
  });

  test('quarter 4 of G-Z declared spells (28 spells) execute cleanly through live executeDnD35eSpellCast', () => {
    runHalf2SpellBatch(HALF2_DECLARED_SPELLS.slice(87));
  });

  test('remediated G-Z spell schemas (heal_mass domain, mass_death_ward cluster targeting)', () => {
    expect(sys.spells['heal_mass']!.levelByDomain['healing']).toBe(9);
    expect(sys.spells['mass_death_ward']!.targeting?.mode).toBe('multi_creature');
    expect(sys.spells['mass_death_ward']!.targeting?.maxClusterSpanFt).toBe(30);
    expect(sys.spells['reduce_person']!.levelByClass['wizard']).toBe(1);
    expect(sys.spells['greater_dispel_magic']!.levelByClass['cleric']).toBe(6);
    expect(sys.spells['greater_teleport']!.levelByClass['wizard']).toBe(7);
  });
});
