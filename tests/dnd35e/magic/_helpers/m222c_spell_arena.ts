import { expect } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../../../src/core/ecs/ecs_item_promoter.ts';
import { initRNG } from '../../../../src/core/rng.ts';
import { applyCharacterCreationToPlayer } from '../../../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { DND35E_CP_PER_GP } from '../../../../src/rulesets/dnd35e/currency.ts';
import { executeDnD35eSpellCast } from '../../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { isOffensiveDnD35Spell } from '../../../../src/rulesets/dnd35e/magic/target_category_filter.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../../src/rulesets/dnd35e/srd_registry.ts';
import { type DnD35SystemContent, getDnD35SystemContent } from '../../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { addEntityCurrency } from '../../../../src/systems/currency.system.ts';
import { buildAnatomyEquipmentSlots } from '../../../../src/systems/inventory/equipment_slots.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent
} from '../../../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../../../src/types/game-state.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../../../_helpers/fixtures.ts';

export interface AuthorableSpellArena {
  readonly state: GameState;
  readonly sys: DnD35SystemContent;
  readonly castersByClass: Readonly<Record<string, EntityId>>;
  readonly enemyId: EntityId;
  readonly allyId: EntityId;
  readonly undeadEnemyId: EntityId;
  readonly animalEnemyId: EntityId;
  readonly outsiderEnemyId: EntityId;
}

const UNDEAD_SPELLS: ReadonlySet<string> = new Set(['bone_chill', 'bone_rot']);
const ANIMAL_SPELLS: ReadonlySet<string> = new Set(['daze_animal']);
const OUTSIDER_SPELLS: ReadonlySet<string> = new Set(['condemnation']);

function equipWeaponAndArmor(
  state: GameState,
  actorId: EntityId,
  x: number,
  y: number,
  includeArmor = true
): GameState {
  const [s1, wepId] = spawnItem(state, 'longsword', x, y);
  const [s2, armId] = includeArmor ? spawnItem(s1, 'leather_armor', x, y) : [s1, null];
  const inv = getComponent(s2, actorId, ComponentType.Inventory) as InventoryComponent;
  const addedItems = armId !== null ? [wepId, armId] : [wepId];
  const s3 = addComponent(s2, actorId, { ...inv, items: [...inv.items, ...addedItems] });
  const equip = getComponent(s3, actorId, ComponentType.Equipment) as EquipmentComponent;
  return addComponent(s3, actorId, {
    ...equip,
    slots: equip.slots.map((slot) =>
      slot.id === 'hand_1'
        ? { ...slot, equippedItem: wepId }
        : slot.id === 'torso_1' && armId !== null
          ? { ...slot, equippedItem: armId }
          : slot
    )
  });
}

export function buildAuthorableSpellArena(): AuthorableSpellArena {
  initRNG(22205);
  const baseCampaign = loadCampaignFromDisk('dnd35e-crypt');
  const sys = getDnD35SystemContent(baseCampaign)!;

  const patchedCampaign = {
    ...baseCampaign,
    items: {
      ...baseCampaign.items,
      test_spell_material_pouch: {
        id: 'test_spell_material_pouch',
        name: 'Grand Focus & Component Chest',
        char: '!',
        color: '#ffffff',
        type: 'misc' as const,
        value: 5000,
        baseValue: 5000,
        weight: 1,
        tags: ['holy_water', 'unholy_water', 'diamond', 'material_component', 'spellcasting_focus', 'divine_focus']
      }
    }
  };

  const arena = buildOpenArenaState(patchedCampaign as GameState['campaign'], {
    playerX: 5,
    playerY: 5,
    playerHp: 150
  });
  let state = addComponent(arena.state, arena.playerId, { type: ComponentType.Faction, factionId: 'player' });

  const createCaster = (
    baseState: GameState,
    existingId: EntityId | undefined,
    classId: string
  ): { s: GameState; id: EntityId } => {
    let s = baseState;
    let id = existingId;
    if (id === undefined) {
      const created = createEntity(s, `Caster222C_${classId}`);
      s = created[0];
      id = created[1];
      s = addComponent(s, id, { type: ComponentType.Fighter, hp: 150, maxHp: 150, attack: 6, defense: 14, xp: 0, xpGiven: 0 });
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
      alignment: classId === 'paladin' ? 'LG' : 'N',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 12, dex: 14, con: 14, int: 18, wis: 18, cha: 16 },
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
    const inv = getComponent(sMat2, id, ComponentType.Inventory) as InventoryComponent;
    s = addComponent(sMat2, id, { ...inv, items: [...inv.items, matId1, matId2] });
    s = equipWeaponAndArmor(s, id, 5, 5, classId !== 'wizard');
    return { s, id };
  };

  const clericRes = createCaster(state, arena.playerId, 'cleric');
  const wizardRes = createCaster(clericRes.s, undefined, 'wizard');
  const druidRes = createCaster(wizardRes.s, undefined, 'druid');
  const bardRes = createCaster(druidRes.s, undefined, 'bard');
  const paladinRes = createCaster(bardRes.s, undefined, 'paladin');
  const rangerRes = createCaster(paladinRes.s, undefined, 'ranger');
  state = rangerRes.s;

  const makeTarget = (
    baseState: GameState,
    name: string,
    x: number,
    y: number,
    factionId: string,
    raceId: string
  ): { s: GameState; id: EntityId } => {
    const [s0, id] = createEntity(baseState, name);
    let s = addComponent(s0, id, { type: ComponentType.Fighter, hp: 100, maxHp: 100, attack: 3, defense: 10, xp: 0, xpGiven: 0 });
    s = addComponent(s, id, { type: ComponentType.Actor, speed: 30 });
    s = addComponent(s, id, { type: ComponentType.Position, x, y, z: 0 });
    s = addComponent(s, id, { type: ComponentType.Faction, factionId });
    if (factionId !== 'player') s = addComponent(s, id, { type: ComponentType.Attitude, attitude: 'hostile' });
    s = addComponent(s, id, { type: ComponentType.Equipment, slots: buildAnatomyEquipmentSlots('humanoid_biped') });
    s = addComponent(s, id, { type: ComponentType.Inventory, items: [], baseCapacity: 40, currencyBalance: 0 });
    s = addComponent(s, id, { type: ComponentType.StatusEffects, activeEffects: [] });
    s = applyCharacterCreationToPlayer(s, id, {
      raceId,
      classId: 'fighter',
      alignment: factionId === 'player' ? 'LG' : 'CE',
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
    s = addComponent(s, id, { type: ComponentType.Fighter, hp: 100, maxHp: 100, attack: 3, defense: 10, xp: 0, xpGiven: 0 });
    s = equipWeaponAndArmor(s, id, x, y);
    return { s, id };
  };

  const foe = makeTarget(state, 'Hostile Foe', 5, 4, 'enemy', 'human');
  const ally = makeTarget(foe.s, 'Allied Guard', 6, 5, 'player', 'human');
  const undead = makeTarget(ally.s, 'Risen Skeleton', 4, 5, 'enemy', 'skeleton');
  const animal = makeTarget(undead.s, 'Dire Wolf', 5, 6, 'enemy', 'wolf');
  const outsider = makeTarget(animal.s, 'Hostile Outsider', 6, 4, 'enemy', 'tiefling');
  state = outsider.s;

  return {
    state,
    sys,
    castersByClass: {
      cleric: clericRes.id,
      wizard: wizardRes.id,
      druid: druidRes.id,
      bard: bardRes.id,
      paladin: paladinRes.id,
      ranger: rangerRes.id
    },
    enemyId: foe.id,
    allyId: ally.id,
    undeadEnemyId: undead.id,
    animalEnemyId: animal.id,
    outsiderEnemyId: outsider.id
  };
}

function resolveCasterClass(levelByClass: Readonly<Record<string, number>>): { classId: string; isSla: boolean } {
  for (const cls of ['cleric', 'wizard', 'druid', 'bard', 'paladin', 'ranger'] as const) {
    if (levelByClass[cls] !== undefined) return { classId: cls, isSla: false };
  }
  return { classId: 'wizard', isSla: true };
}

export function runAuthorableSpellBatch(arena: AuthorableSpellArena, spellIds: ReadonlyArray<string>): void {
  for (const spellId of spellIds) {
    const spell = arena.sys.spells[spellId]!;
    expect(spell).toBeDefined();
    const { classId, isSla } = resolveCasterClass(spell.levelByClass);
    const casterId = arena.castersByClass[classId]!;
    const offensive = isOffensiveDnD35Spell(spell, arena.state.campaign.status);
    const targetPos = UNDEAD_SPELLS.has(spellId)
      ? { x: 4, y: 5, z: 0 }
      : ANIMAL_SPELLS.has(spellId)
        ? { x: 5, y: 6, z: 0 }
        : OUTSIDER_SPELLS.has(spellId)
          ? { x: 6, y: 4, z: 0 }
          : spell.range === 'personal'
            ? { x: 5, y: 5, z: 0 }
            : spell.range === 'touch'
              ? offensive
                ? { x: 5, y: 4, z: 0 }
                : { x: 5, y: 5, z: 0 }
              : offensive
                ? { x: 5, y: 4, z: 0 }
                : { x: 6, y: 5, z: 0 };

    const res = executeDnD35eSpellCast(arena.state, casterId, targetPos, {
      classId,
      spellId,
      bypassSlotSpend: true,
      ...(isSla ? { isSpellLikeAbility: true, casterLevelOverride: 17 } : {})
    });
    if (!res.success) {
      throw new Error(`Authorable spell ${spellId} failed live cast under ${classId} (SLA=${isSla})`);
    }
    expect(res.success).toBe(true);
  }
}
