import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../../src/core/rng.ts';
import { applyCharacterCreationToPlayer } from '../../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { DND35E_CP_PER_GP } from '../../../src/rulesets/dnd35e/currency.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { isOffensiveDnD35Spell } from '../../../src/rulesets/dnd35e/magic/target_category_filter.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { addEntityCurrency } from '../../../src/systems/currency.system.ts';
import { buildAnatomyEquipmentSlots } from '../../../src/systems/inventory/equipment_slots.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type StatusEffectsComponent
} from '../../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../../src/types/game-state.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

const HALF1_DECLARED_SPELLS: ReadonlyArray<string> = [
  'acid_fog', 'acid_splash', 'aid', 'air_walk', 'animal_shapes', 'animate_dead', 'animate_objects',
  'animate_plants', 'antilife_shell', 'antimagic_field', 'astral_projection', 'baleful_polymorph',
  'bane', 'barkskin', 'battletide', 'bears_endurance', 'blade_barrier', 'blade_tempest_invocation',
  'blasphemy', 'bless', 'blindness_deafness', 'blink', 'blur', 'break_enchantment', 'breath_of_life',
  'bulls_strength', 'calm_animals', 'calm_emotions', 'cats_grace', 'cause_fear', 'chain_lightning',
  'chaos_hammer', 'charm_person', 'clairaudience_clairvoyance', 'clenched_fist', 'cloak_of_chaos',
  'cloudkill', 'color_spray', 'command', 'command_plants', 'commune_with_nature',
  'comprehend_languages', 'cone_of_cold', 'confusion', 'consecrate', 'contagion', 'control_plants',
  'control_water', 'control_weather', 'control_winds', 'create_greater_undead', 'create_undead',
  'create_water', 'crushing_hand', 'cure_critical_wounds', 'cure_critical_wounds_mass',
  'cure_light_wounds_mass', 'cure_minor_wounds', 'cure_moderate_wounds', 'cure_serious_wounds',
  'darkness', 'daylight', 'daze', 'death_knell', 'death_ward', 'delay_death', 'delay_disease',
  'delayed_blast_fireball', 'desecrate', 'destruction', 'detect_magic', 'detect_secret_doors',
  'detect_thoughts', 'dictum', 'dimension_door', 'discern_location', 'disguise_self',
  'disintegrate', 'dispel_chaos', 'dispel_evil', 'dispel_good', 'dispel_law', 'dispel_magic',
  'displacement', 'disrupt_undead', 'divination', 'divine_power', 'dominate_animal',
  'eagles_splendor', 'earthquake', 'elemental_swarm', 'endure_elements', 'energy_drain',
  'enervation', 'entangle', 'entropic_shield', 'evards_black_tentacles', 'expeditious_retreat',
  'faerie_fire', 'false_vision', 'fear', 'feeblemind', 'find_the_path', 'finger_of_death',
  'fire_seeds', 'fire_shield', 'fire_storm', 'flame_strike', 'flesh_to_stone', 'fly', 'fog_cloud',
  'forcecage', 'foresight', 'foxs_cunning', 'freedom_of_movement', 'gaseous_form', 'ghoul_touch'
];

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

interface SpellArenaFixture {
  readonly state: GameState;
  readonly castersByClass: Readonly<Record<string, EntityId>>;
  readonly enemyId: EntityId;
  readonly dyingFoeId: EntityId;
  readonly allyId: EntityId;
}

function buildMultiClassCastersArena(): SpellArenaFixture {
  initRNG(22203);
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
      }
    }
  };
  const arena = buildOpenArenaState(patchedCampaign as GameState['campaign'], { playerX: 5, playerY: 5, playerHp: 120 });
  let state = addComponent(arena.state, arena.playerId, { type: ComponentType.Faction, factionId: 'player' });

  const createCaster = (baseState: GameState, existingId: EntityId | undefined, classId: string, x: number, y: number): { s: GameState; id: EntityId } => {
    let s = baseState;
    let id = existingId;
    if (id === undefined) {
      const created = createEntity(s, `Caster_${classId}`);
      s = created[0];
      id = created[1];
      s = addComponent(s, id, { type: ComponentType.Fighter, hp: 120, maxHp: 120, attack: 5, defense: 14, xp: 0, xpGiven: 0 });
      s = addComponent(s, id, { type: ComponentType.Actor, speed: 30 });
      s = addComponent(s, id, { type: ComponentType.Position, x, y, z: 0 });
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
    const matCreated1 = createEntity(s, 'Material Component Bundle 1');
    s = matCreated1[0];
    const matId1 = matCreated1[1];
    s = addComponent(s, matId1, { type: ComponentType.Item, itemId: 'test_spell_material_pouch' });
    const matCreated2 = createEntity(s, 'Material Component Bundle 2');
    s = matCreated2[0];
    const matId2 = matCreated2[1];
    s = addComponent(s, matId2, { type: ComponentType.Item, itemId: 'test_spell_material_pouch' });
    const inv = getComponent(s, id, ComponentType.Inventory) as InventoryComponent;
    s = addComponent(s, id, { ...inv, items: [...inv.items, matId1, matId2] });
    return { s, id };
  };

  const clericRes = createCaster(state, arena.playerId, 'cleric', 5, 5);
  const wizardRes = createCaster(clericRes.s, undefined, 'wizard', 5, 5);
  const druidRes = createCaster(wizardRes.s, undefined, 'druid', 5, 5);
  const bardRes = createCaster(druidRes.s, undefined, 'bard', 5, 5);
  state = bardRes.s;

  const makeTarget = (baseState: GameState, name: string, x: number, y: number, factionId: string, hp: number): { s: GameState; id: EntityId } => {
    const [s0, id] = createEntity(baseState, name);
    let s = addComponent(s0, id, { type: ComponentType.Fighter, hp, maxHp: hp, attack: 2, defense: 10, xp: 0, xpGiven: 0 });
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
    s = addComponent(s, id, { type: ComponentType.Fighter, hp, maxHp: hp, attack: 2, defense: 10, xp: 0, xpGiven: 0 });
    return { s, id };
  };

  const foe = makeTarget(state, 'Hostile Foe', 7, 5, 'enemy', 80);
  const dying = makeTarget(foe.s, 'Dying Foe', 5, 6, 'enemy', 20);
  const dyingFighter = getComponent(dying.s, dying.id, ComponentType.Fighter) as FighterComponent;
  state = addComponent(dying.s, dying.id, { ...dyingFighter, hp: -2 });
  const ally = makeTarget(state, 'Allied Guard', 6, 5, 'player', 60);
  state = ally.s;

  return {
    state,
    castersByClass: {
      cleric: clericRes.id,
      wizard: wizardRes.id,
      druid: druidRes.id,
      bard: bardRes.id
    },
    enemyId: foe.id,
    dyingFoeId: dying.id,
    allyId: ally.id
  };
}

const SHARED_FIXTURE = buildMultiClassCastersArena();

function resolveBestClassForSpell(levelByClass: Readonly<Record<string, number>>): string {
  for (const cls of ['cleric', 'wizard', 'druid', 'bard'] as const) {
    if (levelByClass[cls] !== undefined) return cls;
  }
  return 'wizard';
}

function runSpellBatch(spellIds: ReadonlyArray<string>): void {
  for (const spellId of spellIds) {
    const spell = sys.spells[spellId]!;
    expect(spell).toBeDefined();
    const classId = resolveBestClassForSpell(spell.levelByClass);
    const casterId = SHARED_FIXTURE.castersByClass[classId]!;
    const offensive = isOffensiveDnD35Spell(spell, SHARED_FIXTURE.state.campaign.status);
    const targetPos =
      spellId === 'death_knell'
        ? { x: 5, y: 6, z: 0 }
        : spell.range === 'personal'
          ? { x: 5, y: 5, z: 0 }
          : spell.range === 'touch'
            ? offensive
              ? { x: 5, y: 6, z: 0 }
              : { x: 5, y: 5, z: 0 }
            : offensive
              ? { x: 7, y: 5, z: 0 }
              : { x: 6, y: 5, z: 0 };

    const res = executeDnD35eSpellCast(SHARED_FIXTURE.state, casterId, targetPos, {
      classId,
      spellId,
      bypassSlotSpend: true
    });
    if (!res.success) {
      throw new Error(`Spell ${spellId} failed live cast under ${classId}`);
    }
    expect(res.success).toBe(true);
  }
}

describe('Wave 222A: Declared-Only Spells Batch 1 (A-F, 116 Spells) Live Pipeline & Remediations', () => {
  test('quarter 1 of A-F declared spells (29 spells) execute cleanly through live executeDnD35eSpellCast', () => {
    runSpellBatch(HALF1_DECLARED_SPELLS.slice(0, 29));
  });

  test('quarter 2 of A-F declared spells (29 spells) execute cleanly through live executeDnD35eSpellCast', () => {
    runSpellBatch(HALF1_DECLARED_SPELLS.slice(29, 58));
  });

  test('quarter 3 of A-F declared spells (29 spells) execute cleanly through live executeDnD35eSpellCast', () => {
    runSpellBatch(HALF1_DECLARED_SPELLS.slice(58, 87));
  });

  test('quarter 4 of A-F declared spells (29 spells) execute cleanly through live executeDnD35eSpellCast', () => {
    runSpellBatch(HALF1_DECLARED_SPELLS.slice(87));
  });

  test('remediated A-F spell schemas and mechanics (air_walk, divine_power, disintegrate, death_ward, death_knell, dispel_magic, clusters)', () => {
    expect(sys.spells['air_walk']!.effectUnits.some((u) => u.type === 'stat_bundle')).toBe(true);
    const awRes = executeDnD35eSpellCast(SHARED_FIXTURE.state, SHARED_FIXTURE.castersByClass['cleric']!, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'air_walk',
      bypassSlotSpend: true
    });
    expect(awRes.success).toBe(true);
    const awDag = evaluateDnD35eEntityDAG(awRes.state, SHARED_FIXTURE.castersByClass['cleric']!)!;
    expect(awDag.selfTags).toContain('terrain:airborne');

    const clericId = SHARED_FIXTURE.castersByClass['cleric']!;
    const dpBefore = evaluateDnD35eEntityDAG(SHARED_FIXTURE.state, clericId)!;
    const dpRes = executeDnD35eSpellCast(SHARED_FIXTURE.state, clericId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'divine_power',
      bypassSlotSpend: true
    });
    expect(dpRes.success).toBe(true);
    const dpDag = evaluateDnD35eEntityDAG(dpRes.state, clericId)!;
    expect(dpBefore.attackRoutine.strikes.length).toBe(3);
    expect(dpDag.dagResult.effectiveBab).toBe(17);
    expect(dpDag.dagResult.attackBonus).toBe(dpBefore.dagResult.attackBonus + 8);
    expect(dpDag.attackRoutine.strikes.length).toBe(4);
    expect(dpDag.statModifiers.some((m) => m.targetStat === 'str' && m.value === 6)).toBe(true);

    const disDmg = sys.spells['disintegrate']!.effectUnits[0];
    expect(disDmg?.type === 'damage' ? disDmg.partialSaveDamageDice : undefined).toBe('5d6');
    const foeDnd = getDnD35EntityData(SHARED_FIXTURE.state, SHARED_FIXTURE.enemyId);
    let savedDisState = setDnD35EntityData(SHARED_FIXTURE.state, SHARED_FIXTURE.enemyId, {
      ...foeDnd,
      statModifiers: [
        ...(foeDnd.statModifiers ?? []),
        {
          targetStat: 'save_fort',
          value: 60,
          bonusType: 'untyped',
          sourceId: 'test_fort_boost',
          sourcePath: 'test:fort_boost',
          origin: 'untyped'
        }
      ]
    });
    const foeFighterPre = getComponent(savedDisState, SHARED_FIXTURE.enemyId, ComponentType.Fighter) as FighterComponent;
    savedDisState = addComponent(savedDisState, SHARED_FIXTURE.enemyId, { ...foeFighterPre, hp: 200, maxHp: 200 });
    initRNG(22203);
    const disSavedRes = executeDnD35eSpellCast(savedDisState, SHARED_FIXTURE.castersByClass['wizard']!, { x: 7, y: 5, z: 0 }, {
      classId: 'wizard',
      spellId: 'disintegrate',
      bypassSlotSpend: true
    });
    expect(disSavedRes.success).toBe(true);
    const foeAfterDis = getComponent(disSavedRes.state, SHARED_FIXTURE.enemyId, ComponentType.Fighter) as FighterComponent;
    const disDamageDealt = 200 - foeAfterDis.hp;
    expect(disDamageDealt).toBeGreaterThanOrEqual(5);
    expect(disDamageDealt).toBeLessThanOrEqual(30);

    expect(sys.spells['death_ward']!.effectBundle?.immunities).toContain('negative');
    expect(sys.spells['death_knell']!.effectUnits.some((u) => u.type === 'healing' && u.isTemporaryHp)).toBe(true);

    const dyingDnd = getDnD35EntityData(SHARED_FIXTURE.state, SHARED_FIXTURE.dyingFoeId);
    const wardedDyingState = setDnD35EntityData(SHARED_FIXTURE.state, SHARED_FIXTURE.dyingFoeId, {
      ...dyingDnd,
      statModifiers: [
        ...(dyingDnd.statModifiers ?? []),
        {
          targetStat: 'save_will',
          value: 60,
          bonusType: 'untyped',
          sourceId: 'test_will_boost',
          sourcePath: 'test:will_boost',
          origin: 'untyped'
        }
      ]
    });
    initRNG(22203);
    const dkPassRes = executeDnD35eSpellCast(wardedDyingState, clericId, { x: 5, y: 6, z: 0 }, {
      classId: 'cleric',
      spellId: 'death_knell',
      bypassSlotSpend: true
    });
    expect(dkPassRes.success).toBe(true);
    const clericAfterPass = evaluateDnD35eEntityDAG(dkPassRes.state, clericId)!;
    expect(clericAfterPass.selfTags).not.toContain('death_knell_energized');
    expect(getDnD35EntityData(dkPassRes.state, clericId).tempHp).toBe(0);

    const vulnerableDyingState = setDnD35EntityData(SHARED_FIXTURE.state, SHARED_FIXTURE.dyingFoeId, {
      ...dyingDnd,
      statModifiers: [
        ...(dyingDnd.statModifiers ?? []),
        {
          targetStat: 'save_will',
          value: -60,
          bonusType: 'untyped',
          sourceId: 'test_will_drop',
          sourcePath: 'test:will_drop',
          origin: 'untyped'
        }
      ]
    });
    initRNG(22203);
    const dkFailRes = executeDnD35eSpellCast(vulnerableDyingState, clericId, { x: 5, y: 6, z: 0 }, {
      classId: 'cleric',
      spellId: 'death_knell',
      bypassSlotSpend: true
    });
    expect(dkFailRes.success).toBe(true);
    const clericAfterFail = evaluateDnD35eEntityDAG(dkFailRes.state, clericId)!;
    expect(clericAfterFail.selfTags).toContain('death_knell_energized');
    expect(getDnD35EntityData(dkFailRes.state, clericId).tempHp).toBeGreaterThanOrEqual(1);

    expect(sys.spells['control_plants']!.allowsSpellResistance).toBe(false);
    const cuUnit = sys.spells['create_undead']!.effectUnits[0];
    expect(cuUnit?.type === 'summon' ? cuUnit.summonPool.map((p) => p.raceId) : []).toEqual([
      'ghoul',
      'ghast',
      'mummy'
    ]);
    const chDmg = sys.spells['chaos_hammer']!.effectUnits[0];
    expect(chDmg?.condition?.targetTagsNone).toContain('alignment:chaotic');
    const cocUnit = sys.spells['cloak_of_chaos']!.effectUnits[0];
    const cocSrMod =
      cocUnit?.type === 'stat_bundle'
        ? cocUnit.effectBundle.modifiers.find((m) => m.target === 'spell_resistance')
        : undefined;
    expect(cocSrMod?.condition?.effectTagsAny).toContain('descriptor:lawful');

    expect(sys.spells['cure_critical_wounds']!.levelByDomain['healing']).toBe(4);
    expect(sys.spells['cure_critical_wounds_mass']!.levelByDomain['healing']).toBe(8);
    expect(sys.spells['cure_critical_wounds_mass']!.targeting?.mode).toBe('multi_creature');
    expect(sys.spells['cure_light_wounds_mass']!.levelByDomain['healing']).toBe(5);
    expect(sys.spells['cure_light_wounds_mass']!.targeting?.mode).toBe('multi_creature');
    expect(sys.spells['chain_lightning']!.targeting?.mode).toBe('multi_creature');
    expect(sys.spells['cloak_of_chaos']!.levelByDomain['chaos']).toBe(8);
    expect(sys.spells['cloak_of_chaos']!.components.focus).toBe(true);
    expect(sys.spells['comprehend_languages']!.components.divineFocus).toBe(true);
    expect(sys.spells['confusion']!.levelByDomain['trickery']).toBe(4);
    expect(sys.spells['confusion']!.components.divineFocus).toBe(true);
    expect(sys.spells['delay_death']!.range).toBe('touch');
    expect(sys.spells['destruction']!.levelByDomain['death']).toBe(7);
    expect(sys.spells['detect_secret_doors']!.duration).toBe('concentration, up to 1 min/level');
    expect(sys.spells['dictum']!.levelByDomain['law']).toBe(7);
    expect(sys.spells['dispel_magic']!.levelByClass['druid']).toBe(4);
    expect(sys.spells['dispel_magic']!.levelByClass['ranger']).toBeUndefined();
    expect(sys.spells['blade_tempest_invocation']!.range).toBe('personal');
    const cChDmg = sys.spells['chaos_hammer']!.effectUnits[0];
    expect(cChDmg?.type === 'damage' ? cChDmg.diceCountScaling?.maxCap : undefined).toBe(5);
    const dwRes = executeDnD35eSpellCast(SHARED_FIXTURE.state, clericId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'death_ward',
      bypassSlotSpend: true
    });
    expect(dwRes.success).toBe(true);
    const dwStatuses = getComponent(dwRes.state, clericId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(dwStatuses.activeEffects.some((e) => e.sourcePath?.startsWith('spell:death_ward'))).toBe(true);
    const dwDag = evaluateDnD35eEntityDAG(dwRes.state, clericId)!;
    expect(dwDag.selfTags).toContain('death_ward_active');
  });
});
