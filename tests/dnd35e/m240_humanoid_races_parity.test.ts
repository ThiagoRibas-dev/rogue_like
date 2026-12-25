import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { setTemperatureAt } from '../../src/map/map_accessor.ts';
import { checkActorAfflictionImmunity } from '../../src/rulesets/dnd35e/afflictions/affliction_immunity.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { onDnD35eWorldHourElapsed } from '../../src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { resolveActorSavingThrow } from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { DND35E_RULE_KEY } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { projectSpellEffectTags } from '../../src/rulesets/dnd35e/magic/spell_effects.ts';
import { hasActorImmunity } from '../../src/rulesets/dnd35e/semantic_tags.ts';
import { getDnD35eActorSkillModifier } from '../../src/rulesets/dnd35e/skills/trade_social_checks.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { isEntityImmuneToDrowning } from '../../src/systems/breath.system.ts';
import { processEquipItemIntent } from '../../src/systems/inventory.system.ts';
import {
  ComponentType,
  type InventoryComponent,
  type PositionComponent,
  toItemInstanceId
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function createBaseState(): GameState {
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildGameState(campaign);
}

function makeDraft(
  characterName: string,
  raceId: string,
  classId = 'fighter',
  opts?: {
    readonly alignment?: CharacterCreationDraft['alignment'];
    readonly abilities?: Partial<CharacterCreationDraft['baseAbilityScores']>;
    readonly skillRanks?: Readonly<Record<string, number>>;
  }
): CharacterCreationDraft {
  return {
    characterName,
    raceId,
    classId,
    alignment: opts?.alignment ?? 'LN',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: {
      str: opts?.abilities?.str ?? 12,
      dex: opts?.abilities?.dex ?? 12,
      con: opts?.abilities?.con ?? 10,
      int: opts?.abilities?.int ?? 10,
      wis: opts?.abilities?.wis ?? 10,
      cha: opts?.abilities?.cha ?? 10
    },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: opts?.skillRanks ? { ...opts.skillRanks } : {},
    selectedFeats: [],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
}

function equipCatalogItem(stateIn: GameState, actorId: EntityId, itemId: string): GameState {
  const [s1, itemEntityId] = createEntity(stateIn);
  let state = addComponent(s1, itemEntityId, {
    type: ComponentType.Item,
    itemId,
    itemInstanceId: toItemInstanceId(`inst_${itemId}_${itemEntityId}`),
    quantity: 1,
    identified: true
  });
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent;
  const idx = inv.items.length;
  state = addComponent(state, actorId, {
    ...inv,
    items: [...inv.items, itemEntityId]
  });
  const res = processEquipItemIntent(state, actorId, idx);
  expect(res.success).toBe(true);
  return res.state;
}

describe('Milestone 240 — Humanoid Races Parity (Authentic Live Pipeline)', () => {
  test('Dwarf, Duergar, and Earth Dwarf scope saves, immunities, SLAs, and save_all alias cleanly', () => {
    let state = createBaseState();
    const dwarfRes = createLiveDnD35eActor(state, makeDraft('Thorin', 'dwarf'), { x: 5, y: 5 });
    state = dwarfRes.state;
    const dwarfId = dwarfRes.entityId;
    const dwarfDag = evaluateDnD35eEntityDAG(state, dwarfId)!;
    // Level 1 Fighter, Con 12 (+1), Wis 10 (+0), Dex 12 (+1) => unconditional saves +3/+1/+0 (no broad +2/+2/+2!)
    expect(dwarfDag.dagResult.saves.fort).toBe(3);
    expect(dwarfDag.dagResult.saves.ref).toBe(1);
    expect(dwarfDag.dagResult.saves.will).toBe(0);
    expect(dwarfDag.selfTags).toContain('trait:stability');

    // Poison save gets +2 racial bonus live.
    const poisonSave = resolveActorSavingThrow({
      state,
      entityId: dwarfId,
      saveType: 'fort',
      saveModifier: dwarfDag.dagResult.saves.fort,
      dc: 15,
      effectTags: ['effect:poison'],
      forcedNaturalRoll: 10
    });
    expect(poisonSave.total).toBe(15); // 10 + 3 + 2

    // Spell and SLA classification tags both grant +2 racial bonus live.
    const sys = getDnD35SystemContent(state.campaign)!;
    const sleepSpell = sys.spells['sleep']!;
    const spellTags = projectSpellEffectTags(sleepSpell);
    const slaTags = projectSpellEffectTags(sleepSpell, undefined, { classificationOverride: 'sp' });
    expect(spellTags).toContain('classification:spell');
    expect(slaTags).toContain('classification:sp');

    const spellSave = resolveActorSavingThrow({
      state,
      entityId: dwarfId,
      saveType: 'will',
      saveModifier: dwarfDag.dagResult.saves.will,
      dc: 12,
      effectTags: spellTags,
      forcedNaturalRoll: 10
    });
    const slaSave = resolveActorSavingThrow({
      state,
      entityId: dwarfId,
      saveType: 'will',
      saveModifier: dwarfDag.dagResult.saves.will,
      dc: 12,
      effectTags: slaTags,
      forcedNaturalRoll: 10
    });
    expect(spellSave.total).toBe(12); // 10 + 0 + 2
    expect(slaSave.total).toBe(12); // 10 + 0 + 2

    // Legacy save_all alias in statModifiers is normalized identically in computeMarginalConditionalSaveBonus.
    const dwarfDnd = getDnD35EntityData(state, dwarfId);
    const aliasState = setDnD35EntityData(state, dwarfId, {
      ...dwarfDnd,
      statModifiers: [
        ...(dwarfDnd.statModifiers ?? []),
        {
          targetStat: 'save_all',
          value: 3,
          bonusType: 'sacred',
          sourceId: 'test_save_all_alias',
          sourcePath: 'test:save_all_alias',
          origin: 'su',
          condition: { effectTagsAny: ['test:alias_probe'] }
        }
      ]
    });
    const aliasSave = resolveActorSavingThrow({
      state: aliasState,
      entityId: dwarfId,
      saveType: 'will',
      saveModifier: dwarfDag.dagResult.saves.will,
      dc: 13,
      effectTags: ['test:alias_probe'],
      forcedNaturalRoll: 10
    });
    expect(aliasSave.total).toBe(13); // 10 + 0 + 3

    // Duergar: paralysis/phantasm/poison immunities + enlarge_person/invisibility SLAs + blocks Hold Person & Phantasmal Killer.
    const duergarRes = createLiveDnD35eActor(
      state,
      makeDraft('Grog', 'duergar', 'fighter', { abilities: { wis: 1 } }),
      {
        x: 6,
        y: 5,
        factionId: 'monsters'
      }
    );
    state = duergarRes.state;
    const duergarId = duergarRes.entityId;
    const duergarDnd = getDnD35EntityData(state, duergarId);
    expect(duergarDnd.immunities).toEqual(expect.arrayContaining(['paralysis', 'phantasm', 'poison']));
    expect((duergarDnd.spellLikeAbilities ?? []).map((s) => s.spellId)).toEqual(
      expect.arrayContaining(['enlarge_person', 'invisibility'])
    );

    const wizRes = createLiveDnD35eActor(
      state,
      makeDraft('Arcanist', 'human', 'wizard', {
        abilities: { str: 8, dex: 12, con: 12, int: 30, wis: 10, cha: 10 }
      }),
      { x: 5, y: 6, factionId: 'player' }
    );
    state = wizRes.state;
    const wizId = wizRes.entityId;
    const wizDnd = getDnD35EntityData(state, wizId);
    const wizBook = wizDnd.spellbooksByClass?.['wizard'];
    expect(wizBook).toBeDefined();

    // Cast Phantasmal Killer at Duergar (subschool: phantasm) -> blocked by immunity gate!
    const pkMsgBefore = state.messages.length;
    const pkCast = executeDnD35eSpellCast(
      state,
      wizId,
      { x: 6, y: 5 },
      { classId: 'wizard', spellId: 'phantasmal_killer', bypassSlotSpend: true, casterLevelOverride: 7 }
    );
    expect(pkCast.success).toBe(true);
    const duergarAfterPk = getComponent(pkCast.state, duergarId, ComponentType.Fighter) as { hp: number };
    const duergarMaxHp = (getComponent(state, duergarId, ComponentType.Fighter) as { maxHp: number }).maxHp;
    expect(duergarAfterPk.hp).toBe(duergarMaxHp);
    expect(pkCast.state.messages.slice(pkMsgBefore).some((m) => m.text.includes('immune to Phantasmal Killer'))).toBe(
      true
    );

    // Cast Hold Person at low-WIS Duergar (Will -5 vs DC 23) -> fails Will save and hits CONDITION_IMMUNITY_KEY_MAP!
    const holdMsgBefore = state.messages.length;
    const holdCast = executeDnD35eSpellCast(
      state,
      wizId,
      { x: 6, y: 5 },
      { classId: 'wizard', spellId: 'hold_person', bypassSlotSpend: true, casterLevelOverride: 5 }
    );
    expect(holdCast.success).toBe(true);
    expect(getDnD35EntityData(holdCast.state, duergarId).conditions).not.toContain('paralyzed');
    expect(holdCast.state.messages.slice(holdMsgBefore).some((m) => m.text.includes('immune to paralyzed'))).toBe(true);

    // Live SLA cast (isSpellLikeAbility: true) routes through classificationOverride: 'sp' cleanly.
    const slaHoldCast = executeDnD35eSpellCast(
      state,
      wizId,
      { x: 6, y: 5 },
      {
        classId: 'wizard',
        spellId: 'hold_person',
        isSpellLikeAbility: true,
        slaSaveAbilityId: 'int',
        bypassSlotSpend: true,
        casterLevelOverride: 5
      }
    );
    expect(slaHoldCast.success).toBe(true);
    expect(getDnD35EntityData(slaHoldCast.state, duergarId).conditions).not.toContain('paralyzed');

    // Earth Dwarf: +2 vs poison, +0 vs spells.
    const earthRes = createLiveDnD35eActor(state, makeDraft('Terran', 'earth_dwarf'), { x: 7, y: 5 });
    state = earthRes.state;
    const earthDag = evaluateDnD35eEntityDAG(state, earthRes.entityId)!;
    const earthPoison = resolveActorSavingThrow({
      state,
      entityId: earthRes.entityId,
      saveType: 'fort',
      saveModifier: earthDag.dagResult.saves.fort,
      dc: 15,
      effectTags: ['effect:poison'],
      forcedNaturalRoll: 10
    });
    const earthSpell = resolveActorSavingThrow({
      state,
      entityId: earthRes.entityId,
      saveType: 'will',
      saveModifier: earthDag.dagResult.saves.will,
      dc: 15,
      effectTags: spellTags,
      forcedNaturalRoll: 10
    });
    expect(earthPoison.total).toBe(10 + earthDag.dagResult.saves.fort + 2);
    expect(earthSpell.total).toBe(10 + earthDag.dagResult.saves.will);
  });

  test('Gnome, Air Gnome, and Svirfneblin enforce scoped saves, skills, DC, SLAs, breathlessness, and traits', () => {
    let state = createBaseState();
    const sys = getDnD35SystemContent(state.campaign)!;

    const gnomeRes = createLiveDnD35eActor(
      state,
      makeDraft('Gimble', 'gnome', 'fighter', { skillRanks: { craft_alchemy: 1 } }),
      { x: 5, y: 5 }
    );
    state = gnomeRes.state;
    const gnomeId = gnomeRes.entityId;
    const gnomeDag = evaluateDnD35eEntityDAG(state, gnomeId)!;
    // Level 1 Fighter, Con 12 (+1), Dex 12 (+1), Wis 10 (+0) -> +3/+1/+0 unconditional
    expect(gnomeDag.dagResult.saves.fort).toBe(3);
    expect(gnomeDag.dagResult.saves.ref).toBe(1);
    expect(gnomeDag.dagResult.saves.will).toBe(0);
    // +2 vs illusion saves
    const illusionSave = resolveActorSavingThrow({
      state,
      entityId: gnomeId,
      saveType: 'will',
      saveModifier: gnomeDag.dagResult.saves.will,
      dc: 12,
      effectTags: ['school:illusion'],
      forcedNaturalRoll: 10
    });
    expect(illusionSave.total).toBe(12);
    // +2 racial Listen (0 Wis + 2 racial) and Craft (alchemy) (1 rank + 0 Int + 2 racial = 3)
    expect(getDnD35eActorSkillModifier(state, gnomeId, 'listen')).toBe(2);
    expect(getDnD35eActorSkillModifier(state, gnomeId, 'craft_alchemy')).toBe(3);
    // +1 racial spell_save_dc on illusion spells
    const gnomeDnd = getDnD35EntityData(state, gnomeId);
    expect((gnomeDnd.spellLikeAbilities ?? []).map((s) => s.spellId)).toContain('speak_with_animals');
    const dcMod = (gnomeDag.statModifiers ?? []).find((m) => m.targetStat === 'spell_save_dc');
    expect(dcMod?.value).toBe(1);
    expect(dcMod?.condition?.effectTagsAny).toContain('school:illusion');

    // Air Gnome: saveBonuses empty (even vs illusion), trait:no_breathe blocks drowning, immune:inhaled_poison blocks inhaled poison.
    const airRes = createLiveDnD35eActor(state, makeDraft('Breeze', 'air_gnome'), { x: 6, y: 5 });
    state = airRes.state;
    const airId = airRes.entityId;
    const airDag = evaluateDnD35eEntityDAG(state, airId)!;
    expect(airDag.selfTags).toContain('trait:no_breathe');
    expect(airDag.selfTags).toContain('immune:inhaled_poison');
    expect(airDag.dagResult.saves.will).toBe(0);
    const airIllusionSave = resolveActorSavingThrow({
      state,
      entityId: airId,
      saveType: 'will',
      saveModifier: airDag.dagResult.saves.will,
      dc: 12,
      effectTags: ['school:illusion'],
      forcedNaturalRoll: 10
    });
    expect(airIllusionSave.total).toBe(10); // UA removes illusion save bonus
    expect(isEntityImmuneToDrowning(state, airId)).toBe(true);

    const inhaledPoison = Object.values(sys.poisons).find((p) => p.deliveryVectors.includes('inhaled'));
    expect(inhaledPoison).toBeDefined();
    const immCheck = checkActorAfflictionImmunity({
      affliction: inhaledPoison!,
      vector: 'inhaled',
      targetSelfTags: airDag.selfTags,
      targetImmunities: airDag.dndData.immunities,
      targetAbilityScores: airDag.dndData.abilityScores
    });
    expect(immCheck.immune).toBe(true);

    // Svirfneblin retains unconditional +2/+2/+2, +4 dodge AC, +1 illusion DC, and +2 Hide.
    const svirfRes = createLiveDnD35eActor(state, makeDraft('Deep', 'svirfneblin'), { x: 7, y: 5 });
    state = svirfRes.state;
    const svirfDag = evaluateDnD35eEntityDAG(state, svirfRes.entityId)!;
    // Level 1 Fighter, Con 10 (+0), Dex 14 (+2), Wis 12 (+1) -> +2+0+2=4 / +0+2+2=4 / +0+1+2=3
    expect(svirfDag.dagResult.saves.fort).toBe(4);
    expect(svirfDag.dagResult.saves.ref).toBe(4);
    expect(svirfDag.dagResult.saves.will).toBe(3);
    // AC = 10 + 2 (dex) + 1 (small) + 4 (dodge) = 17
    expect(svirfDag.dagResult.acBreakdown.fullAC).toBe(17);
    expect(
      (svirfDag.statModifiers ?? []).some(
        (m) =>
          m.targetStat === 'spell_save_dc' &&
          m.value === 1 &&
          m.condition?.effectTagsAny?.includes('school:illusion') === true
      )
    ).toBe(true);
    // Hide = +2 (dex) + 4 (small) + 2 (racial) = 8
    expect(getDnD35eActorSkillModifier(state, svirfRes.entityId, 'hide')).toBe(8);
  });

  test('Elf, Half-Elf, and Drow block Sleep live, scope saves, and expose Drow SLAs', () => {
    let state = createBaseState();
    const elfRes = createLiveDnD35eActor(state, makeDraft('Legolas', 'elf'), { x: 5, y: 5, factionId: 'monsters' });
    state = elfRes.state;
    const elfId = elfRes.entityId;
    const elfDag = evaluateDnD35eEntityDAG(state, elfId)!;
    expect(elfDag.dagResult.saves.will).toBe(0);
    expect(hasActorImmunity(elfDag.dndData.immunities, elfDag.selfTags, 'sleep')).toBe(true);
    const elfEnchSave = resolveActorSavingThrow({
      state,
      entityId: elfId,
      saveType: 'will',
      saveModifier: elfDag.dagResult.saves.will,
      dc: 12,
      effectTags: ['school:enchantment'],
      forcedNaturalRoll: 10
    });
    expect(elfEnchSave.total).toBe(12);
    expect(getDnD35eActorSkillModifier(state, elfId, 'listen')).toBe(2);
    expect(getDnD35eActorSkillModifier(state, elfId, 'search')).toBe(2);
    expect(getDnD35eActorSkillModifier(state, elfId, 'spot')).toBe(2);

    const wizRes = createLiveDnD35eActor(
      state,
      makeDraft('Enchanter', 'human', 'wizard', {
        abilities: { str: 8, dex: 12, con: 12, int: 18, wis: 10, cha: 10 }
      }),
      { x: 5, y: 6, factionId: 'player' }
    );
    state = wizRes.state;
    const sleepMsgBefore = state.messages.length;
    const sleepCast = executeDnD35eSpellCast(
      state,
      wizRes.entityId,
      { x: 5, y: 5 },
      { classId: 'wizard', spellId: 'sleep', bypassSlotSpend: true, casterLevelOverride: 3 }
    );
    expect(sleepCast.success).toBe(true);
    expect(getDnD35EntityData(sleepCast.state, elfId).conditions).not.toContain('asleep');
    expect(sleepCast.state.messages.slice(sleepMsgBefore).some((m) => m.text.includes('immune to Sleep'))).toBe(true);

    // Half-Elf has sleep immunity + enchantment save bonus + +1 Diplomacy/Gather Info/Listen/Search/Spot
    const heRes = createLiveDnD35eActor(state, makeDraft('Tanis', 'half_elf'), { x: 6, y: 5 });
    state = heRes.state;
    const heDag = evaluateDnD35eEntityDAG(state, heRes.entityId)!;
    expect(hasActorImmunity(heDag.dndData.immunities, heDag.selfTags, 'sleep')).toBe(true);
    expect(heDag.dagResult.saves.will).toBe(0);
    expect(getDnD35eActorSkillModifier(state, heRes.entityId, 'diplomacy')).toBe(1);
    expect(getDnD35eActorSkillModifier(state, heRes.entityId, 'gather_information')).toBe(1);
    expect(getDnD35eActorSkillModifier(state, heRes.entityId, 'listen')).toBe(1);
    expect(getDnD35eActorSkillModifier(state, heRes.entityId, 'search')).toBe(1);
    expect(getDnD35eActorSkillModifier(state, heRes.entityId, 'spot')).toBe(1);

    // Drow has sleep immunity, scoped +2 Will vs spells/SLAs, darkness & faerie_fire SLAs.
    const drowRes = createLiveDnD35eActor(state, makeDraft('Viconia', 'drow'), { x: 7, y: 5 });
    state = drowRes.state;
    const drowDag = evaluateDnD35eEntityDAG(state, drowRes.entityId)!;
    expect(hasActorImmunity(drowDag.dndData.immunities, drowDag.selfTags, 'sleep')).toBe(true);
    expect(drowDag.dagResult.saves.will).toBe(0);
    const drowSpellWill = resolveActorSavingThrow({
      state,
      entityId: drowRes.entityId,
      saveType: 'will',
      saveModifier: drowDag.dagResult.saves.will,
      dc: 12,
      effectTags: ['classification:sp'],
      forcedNaturalRoll: 10
    });
    expect(drowSpellWill.total).toBe(12);
    expect((drowDag.dndData.spellLikeAbilities ?? []).map((s) => s.spellId)).toEqual(
      expect.arrayContaining(['darkness', 'faerie_fire'])
    );
  });

  test('Halfling retains +1/+1/+1 and stacks +2 morale vs fear; Jungle Halfling stays UA-accurate', () => {
    let state = createBaseState();
    const hlRes = createLiveDnD35eActor(state, makeDraft('Frodo', 'halfling'), { x: 5, y: 5 });
    state = hlRes.state;
    const hlDag = evaluateDnD35eEntityDAG(state, hlRes.entityId)!;
    // Level 1 Fighter, Con 10 (+0), Dex 14 (+2), Wis 10 (+0) -> +3/+3/+1
    expect(hlDag.dagResult.saves.fort).toBe(3);
    expect(hlDag.dagResult.saves.ref).toBe(3);
    expect(hlDag.dagResult.saves.will).toBe(1);
    const fearSave = resolveActorSavingThrow({
      state,
      entityId: hlRes.entityId,
      saveType: 'will',
      saveModifier: hlDag.dagResult.saves.will,
      dc: 13,
      effectTags: ['descriptor:fear'],
      forcedNaturalRoll: 10
    });
    expect(fearSave.total).toBe(13); // 10 + 1 (racial) + 2 (morale)
    // Halfling: Str 10 (+0), Dex 14 (+2), Wis 10 (+0) + racial +2 Climb/Jump/Listen/Move Silently
    expect(getDnD35eActorSkillModifier(state, hlRes.entityId, 'listen')).toBe(2);
    expect(getDnD35eActorSkillModifier(state, hlRes.entityId, 'climb')).toBe(2);
    expect(getDnD35eActorSkillModifier(state, hlRes.entityId, 'jump')).toBe(2);
    expect(getDnD35eActorSkillModifier(state, hlRes.entityId, 'move_silently')).toBe(4);

    const jhRes = createLiveDnD35eActor(state, makeDraft('Pip', 'jungle_halfling'), { x: 6, y: 5 });
    state = jhRes.state;
    const jhDag = evaluateDnD35eEntityDAG(state, jhRes.entityId)!;
    expect(jhDag.dagResult.saves.will).toBe(0);
    const jhFear = resolveActorSavingThrow({
      state,
      entityId: jhRes.entityId,
      saveType: 'will',
      saveModifier: jhDag.dagResult.saves.will,
      dc: 12,
      effectTags: ['descriptor:fear'],
      forcedNaturalRoll: 10
    });
    expect(jhFear.total).toBe(10); // UA: no +1 general, no +2 morale vs fear
    const jhPoison = resolveActorSavingThrow({
      state,
      entityId: jhRes.entityId,
      saveType: 'fort',
      saveModifier: jhDag.dagResult.saves.fort,
      dc: 14,
      effectTags: ['poison'],
      forcedNaturalRoll: 10
    });
    expect(jhPoison.total).toBe(10 + jhDag.dagResult.saves.fort + 2);
  });

  test('Environmental cold/heat exposure runs hourly, applies racial/item/spell protections, and suppresses recovery', () => {
    let state = createBaseState();

    // Place a human with 2 prior nonlethal damage on a temperate tile (20°C) -> heals naturally!
    const tempHuman = createLiveDnD35eActor(state, makeDraft('Warm', 'human'), { x: 2, y: 2 });
    state = tempHuman.state;
    state = { ...state, map: setTemperatureAt(state.map, 2, 2, 20, 0) };
    state = setDnD35EntityData(state, tempHuman.entityId, {
      ...getDnD35EntityData(state, tempHuman.entityId),
      nonlethalDamage: 2
    });
    state = onDnD35eWorldHourElapsed(state, 1);
    expect(getDnD35EntityData(state, tempHuman.entityId).nonlethalDamage).toBe(1);
    expect(getDnD35EntityData(state, tempHuman.entityId).environmentalExposure).toBeUndefined();

    // Cold tile (-10°C): arctic_dwarf gets +4 vs env:cold, cold_weather_outfit gives +5 vs env:cold, endure_elements is exempt.
    state = { ...state, map: setTemperatureAt(state.map, 4, 4, -10, 0) };
    state = { ...state, map: setTemperatureAt(state.map, 5, 4, -10, 0) };
    state = { ...state, map: setTemperatureAt(state.map, 6, 4, -10, 0) };
    state = { ...state, map: setTemperatureAt(state.map, 7, 4, -10, 0) };

    const arcticRes = createLiveDnD35eActor(state, makeDraft('Boreal', 'arctic_dwarf'), { x: 4, y: 4 });
    state = arcticRes.state;
    const arcticDag = evaluateDnD35eEntityDAG(state, arcticRes.entityId)!;
    const arcticColdSave = resolveActorSavingThrow({
      state,
      entityId: arcticRes.entityId,
      saveType: 'fort',
      saveModifier: arcticDag.dagResult.saves.fort,
      dc: 20,
      effectTags: ['env:cold'],
      forcedNaturalRoll: 10
    });
    expect(arcticColdSave.total).toBe(10 + arcticDag.dagResult.saves.fort + 4);

    // Cold Weather Outfit equipped via live processEquipItemIntent grants +5 circumstance vs env:cold!
    const outfitted = createLiveDnD35eActor(state, makeDraft('Ranger', 'human'), { x: 5, y: 4 });
    state = equipCatalogItem(outfitted.state, outfitted.entityId, 'cold_weather_outfit');
    const outfittedDag = evaluateDnD35eEntityDAG(state, outfitted.entityId)!;
    const outfitColdSave = resolveActorSavingThrow({
      state,
      entityId: outfitted.entityId,
      saveType: 'fort',
      saveModifier: outfittedDag.dagResult.saves.fort,
      dc: 20,
      effectTags: ['env:cold'],
      forcedNaturalRoll: 10
    });
    expect(outfitColdSave.total).toBe(10 + outfittedDag.dagResult.saves.fort + 5);

    // Endure Elements protected hero stays unexposed on -10°C tile.
    const warded = createLiveDnD35eActor(state, makeDraft('Warded', 'human'), { x: 6, y: 4 });
    state = warded.state;
    const wardedDnd = getDnD35EntityData(state, warded.entityId);
    state = setDnD35EntityData(state, warded.entityId, {
      ...wardedDnd,
      statModifiers: [...(wardedDnd.statModifiers ?? [])],
      nonlethalDamage: 2
    });
    // Cast Endure Elements via live spell cast resolver!
    const caster = createLiveDnD35eActor(
      state,
      makeDraft('Cleric', 'human', 'cleric', {
        alignment: 'LG',
        abilities: { str: 10, dex: 10, con: 12, int: 10, wis: 16, cha: 10 }
      }),
      { x: 6, y: 5, factionId: 'player' }
    );
    state = caster.state;
    const eeCast = executeDnD35eSpellCast(
      state,
      caster.entityId,
      { x: 6, y: 4 },
      { classId: 'cleric', spellId: 'endure_elements', bypassSlotSpend: true, casterLevelOverride: 1 }
    );
    expect(eeCast.success).toBe(true);
    state = eeCast.state;
    const wardedDag = evaluateDnD35eEntityDAG(state, warded.entityId)!;
    expect(
      wardedDag.ruleOverrides?.some(
        (r) => r.ruleKey === DND35E_RULE_KEY.ImmuneEnvironmentalHeatCold && r.value === true
      )
    ).toBe(true);

    // Undead (con.base === null) is exempt from environmental cold exposure.
    const undeadRes = createLiveDnD35eActor(state, makeDraft('Lich', 'human'), { x: 7, y: 4 });
    state = undeadRes.state;
    const uDnd = getDnD35EntityData(state, undeadRes.entityId);
    state = setDnD35EntityData(state, undeadRes.entityId, {
      ...uDnd,
      creatureType: 'undead',
      abilityScores: {
        ...uDnd.abilityScores,
        con: { base: null, damage: 0, drain: 0, tempPenalty: 0 }
      }
    });

    // Advance 1 hour on cold tile: warded heals nonlethal (2->1) and stays unexposed; undead stays unexposed.
    state = onDnD35eWorldHourElapsed(state, 1);
    expect(getDnD35EntityData(state, warded.entityId).environmentalExposure).toBeUndefined();
    expect(getDnD35EntityData(state, warded.entityId).nonlethalDamage).toBe(1);
    expect(getDnD35EntityData(state, undeadRes.entityId).environmentalExposure).toBeUndefined();

    // Hot tile (40°C): desert_dwarf gets +4 vs env:heat, exposure check counter increments, DC escalates, resets on 20°C.
    state = { ...state, map: setTemperatureAt(state.map, 10, 10, 40, 0) };
    const desertRes = createLiveDnD35eActor(state, makeDraft('Sand', 'desert_dwarf'), { x: 10, y: 10 });
    state = desertRes.state;
    const desertDag = evaluateDnD35eEntityDAG(state, desertRes.entityId)!;
    const desertHeatSave = resolveActorSavingThrow({
      state,
      entityId: desertRes.entityId,
      saveType: 'fort',
      saveModifier: desertDag.dagResult.saves.fort,
      dc: 20,
      effectTags: ['env:heat'],
      forcedNaturalRoll: 10
    });
    expect(desertHeatSave.total).toBe(10 + desertDag.dagResult.saves.fort + 4);

    // Pre-seed nonlethal = 3; advancing 1 hour on 40°C suppresses natural healing AND increments exposure check counter.
    state = setDnD35EntityData(state, desertRes.entityId, {
      ...getDnD35EntityData(state, desertRes.entityId),
      nonlethalDamage: 3
    });
    state = onDnD35eWorldHourElapsed(state, 1);
    const afterHeat1 = getDnD35EntityData(state, desertRes.entityId);
    expect(afterHeat1.environmentalExposure).toEqual({ kind: 'heat', checks: 1 });
    expect(afterHeat1.nonlethalDamage).toBeGreaterThanOrEqual(3);

    // Second hour increments checks -> 2.
    state = onDnD35eWorldHourElapsed(state, 1);
    expect(getDnD35EntityData(state, desertRes.entityId).environmentalExposure).toEqual({ kind: 'heat', checks: 2 });

    // Returning to temperate (20°C) clears environmentalExposure and resumes nonlethal healing.
    const desertPos = getComponent(state, desertRes.entityId, ComponentType.Position) as PositionComponent;
    state = { ...state, map: setTemperatureAt(state.map, desertPos.x, desertPos.y, 20, 0) };
    const beforeCool = getDnD35EntityData(state, desertRes.entityId).nonlethalDamage;
    state = onDnD35eWorldHourElapsed(state, 1);
    const afterCool = getDnD35EntityData(state, desertRes.entityId);
    expect(afterCool.environmentalExposure).toBeUndefined();
    expect(afterCool.nonlethalDamage).toBe(beforeCool - 1);

    // Failed cold exposure branch: low-CON human (Fort -3) on -10°C tile fails save, takes nonlethal damage, becomes fatigued.
    state = { ...state, map: setTemperatureAt(state.map, 8, 4, -10, 0) };
    const fragileRes = createLiveDnD35eActor(state, makeDraft('Shiver', 'human', 'wizard', { abilities: { con: 4 } }), {
      x: 8,
      y: 4
    });
    state = fragileRes.state;
    // Cold-immune hero on -10°C tile stays unexposed and heals prior nonlethal damage normally.
    state = { ...state, map: setTemperatureAt(state.map, 9, 4, -10, 0) };
    const frostImmRes = createLiveDnD35eActor(state, makeDraft('Frostborn', 'human'), { x: 9, y: 4 });
    state = frostImmRes.state;
    state = setDnD35EntityData(state, frostImmRes.entityId, {
      ...getDnD35EntityData(state, frostImmRes.entityId),
      immunities: ['cold'],
      nonlethalDamage: 2
    });
    // Fire Elf (fire resistance 5) with low CON on 40°C hot tile absorbs 1d4 heat damage cleanly -> 0 nonlethal, no fatigue!
    state = { ...state, map: setTemperatureAt(state.map, 11, 10, 40, 0) };
    const fireElfRes = createLiveDnD35eActor(
      state,
      makeDraft('Ember', 'fire_elf', 'wizard', { abilities: { con: 4 } }),
      { x: 11, y: 10 }
    );
    state = fireElfRes.state;
    // Endure Elements breaks beyond its [-45°C, 60°C] comfortable range (-50°C exposes warded hero!).
    state = { ...state, map: setTemperatureAt(state.map, 6, 4, -50, 0) };

    state = onDnD35eWorldHourElapsed(state, 2);
    const fragileAfter = getDnD35EntityData(state, fragileRes.entityId);
    expect(fragileAfter.environmentalExposure).toEqual({ kind: 'cold', checks: 2 });
    expect(fragileAfter.nonlethalDamage).toBeGreaterThan(0);
    expect(fragileAfter.conditions.includes('fatigued') || fragileAfter.conditions.includes('exhausted')).toBe(true);

    const frostImmAfter = getDnD35EntityData(state, frostImmRes.entityId);
    expect(frostImmAfter.environmentalExposure).toBeUndefined();
    expect(frostImmAfter.nonlethalDamage).toBe(0);

    const fireElfAfter = getDnD35EntityData(state, fireElfRes.entityId);
    expect(fireElfAfter.environmentalExposure).toEqual({ kind: 'heat', checks: 2 });
    expect(fireElfAfter.nonlethalDamage).toBe(0);
    expect(fireElfAfter.conditions).not.toContain('fatigued');

    const wardedBeyondRange = getDnD35EntityData(state, warded.entityId);
    expect(wardedBeyondRange.environmentalExposure).toEqual({ kind: 'cold', checks: 2 });
  });
});
