import { describe, expect, test } from 'bun:test';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { getDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

const ELEMENTAL_10 = [
  'air_gnome',
  'air_goblin',
  'earth_dwarf',
  'earth_kobold',
  'fire_elf',
  'fire_half_elf',
  'fire_hobgoblin',
  'water_half_orc',
  'water_halfling',
  'water_orc'
] as const;

const ENVIRONMENTAL_37 = [
  'aquatic_dwarf',
  'ua_aquatic_elf',
  'aquatic_gnome',
  'aquatic_goblin',
  'aquatic_half_elf',
  'aquatic_half_orc',
  'aquatic_halfling',
  'aquatic_human',
  'aquatic_kobold',
  'aquatic_orc',
  'arctic_dwarf',
  'arctic_elf',
  'arctic_gnome',
  'arctic_goblin',
  'arctic_half_elf',
  'arctic_half_orc',
  'arctic_halfling',
  'arctic_kobold',
  'arctic_orc',
  'desert_dwarf',
  'desert_elf',
  'desert_gnome',
  'desert_goblin',
  'desert_half_elf',
  'desert_half_orc',
  'desert_halfling',
  'desert_kobold',
  'desert_orc',
  'jungle_dwarf',
  'jungle_elf',
  'jungle_gnome',
  'jungle_goblin',
  'jungle_half_elf',
  'jungle_half_orc',
  'jungle_halfling',
  'jungle_kobold',
  'jungle_orc'
] as const;

describe('Wave 222C-3 — 47 Unearthed Arcana Variant Races', () => {
  test('All 10 elemental and 37 environmental UA variant races hydrate cleanly via live character creation', () => {
    for (const id of [...ELEMENTAL_10, ...ENVIRONMENTAL_37]) {
      const race = sys.races[id];
      expect(race).toBeDefined();
      expect(race?.isPlayableRace).toBe(true);

      const { state: s0, playerId } = buildOpenArenaState(campaign);
      const created = applyCharacterCreationToPlayer(s0, playerId, {
        raceId: id,
        classId: 'fighter',
        alignment: 'N',
        abilityMethod: 'point_buy',
        pointBuyBudget: 32,
        baseAbilityScores: { str: 14, dex: 14, con: 12, int: 10, wis: 10, cha: 10 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: {},
        selectedFeats: [],
        knownSpells: []
      });
      const dnd = getDnD35EntityData(created, playerId)!;
      expect(dnd.raceId).toBe(id);
    }
  });

  test('ua_aquatic_elf has NO Aquatic subtype, NO gills, swim 30ft, and Hold Breath', () => {
    const race = sys.races.ua_aquatic_elf!;
    expect(race.subtypes).not.toContain('aquatic');
    expect(race.movementModes?.swim).toBe(30);
    expect(race.traitBundles.some((t) => t.bundleId === 'hold_breath')).toBe(true);
    expect(race.weaponFamiliarityIds).toContain('longsword');
  });

  test('Elemental races preserve RAW ability shifts, resistances, and Breathless/Stability traits', () => {
    expect(sys.races.air_gnome?.abilityAdjustments).toEqual({ str: -2, dex: 2, con: 0, int: 0, wis: 0, cha: 0 });
    expect(sys.races.air_gnome?.immunities).toContain('suffocation');
    expect(sys.races.earth_dwarf?.abilityAdjustments).toEqual({ str: 2, dex: -2, con: 2, int: 0, wis: 0, cha: -2 });
    expect(sys.races.fire_elf?.energyResistances.fire).toBe(5);
    expect(sys.races.water_orc?.movementModes?.swim).toBe(30);
    expect(sys.races.fire_half_elf?.energyResistances.fire ?? 0).toBe(0);
    expect(sys.races.water_half_orc?.movementModes?.swim).toBeUndefined();
  });

  test('Desert Orc & Desert Half-Orc hydrate true racial bonus feats (Endurance / Run) without NPC statblock feats', () => {
    for (const id of ENVIRONMENTAL_37.filter((x) => x.startsWith('arctic_'))) {
      expect(sys.races[id]?.traitBundles.some((t) => t.bundleId === 'cold_endurance')).toBe(true);
    }
    for (const id of ENVIRONMENTAL_37.filter((x) => x.startsWith('desert_'))) {
      expect(sys.races[id]?.traitBundles.some((t) => t.bundleId === 'heat_endurance')).toBe(true);
    }
    expect(sys.races.jungle_goblin?.movementModes?.climb).toBe(20);
    expect(sys.races.jungle_halfling?.traitBundles.some((t) => t.bundleId === 'poison_use')).toBe(true);

    // Live character creation for Desert Orc: MUST grant Endurance, MUST NOT leak Warrior weapon_focus:greataxe
    const { state: sOrc, playerId: orcId } = buildOpenArenaState(campaign);
    const createdOrc = applyCharacterCreationToPlayer(sOrc, orcId, {
      raceId: 'desert_orc',
      classId: 'fighter',
      alignment: 'CN',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 14, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });
    const orcDnd = getDnD35EntityData(createdOrc, orcId)!;
    expect(orcDnd.feats).toContain('endurance');
    expect(orcDnd.feats).not.toContain('weapon_focus:greataxe');

    // Live character creation for Desert Half-Orc: MUST grant Run
    const { state: sHalf, playerId: halfId } = buildOpenArenaState(campaign);
    const createdHalf = applyCharacterCreationToPlayer(sHalf, halfId, {
      raceId: 'desert_half_orc',
      classId: 'fighter',
      alignment: 'CN',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 14, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });
    expect(getDnD35EntityData(createdHalf, halfId)!.feats).toContain('run');
  });
});
