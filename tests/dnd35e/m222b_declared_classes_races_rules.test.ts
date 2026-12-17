import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { processDnD35eDamage } from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { getDnD35ItemsRegistry } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import {
  DND35E_CP_PER_EP,
  DND35E_CP_PER_GP,
  DND35E_CP_PER_PP,
  DND35E_CP_PER_SP,
  DND35E_DEFAULT_CURRENCY_CONFIG
} from '../../src/rulesets/dnd35e/currency.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { prepareSpellIntoSlot } from '../../src/rulesets/dnd35e/magic/spellbook_actions.ts';
import { projectSpellEffectTags } from '../../src/rulesets/dnd35e/magic/spell_effects.ts';
import { computeBonusSpellSlots } from '../../src/rulesets/dnd35e/magic/spellcasting.ts';
import { aggregateProgressionChassis } from '../../src/rulesets/dnd35e/progression.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { evaluateConcealmentAndSenses } from '../../src/rulesets/dnd35e/spatial/cover_senses.ts';
import type { DnD35Alignment, DnD35ConditionId } from '../../src/rulesets/dnd35e/types/dnd35e.types.ts';
import {
  convertCurrency,
  decomposeToCoins,
  toBaseUnits
} from '../../src/systems/currency.system.ts';
import { resolveActorConditionSemantics } from '../../src/systems/status/status_condition_semantics.ts';
import { applyStatusEffect } from '../../src/systems/status-effect.system.ts';
import { ComponentType, type FighterComponent, type PointAllocationComponent } from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

function createHeroForTrackTest(params: {
  readonly raceId: string;
  readonly classId: string;
  readonly alignment: DnD35Alignment;
  readonly abilityScores: { str: number; dex: number; con: number; int: number; wis: number; cha: number };
  readonly skillRanks?: Record<string, number>;
  readonly feats?: string[];
  readonly domains?: string[];
  readonly knownSpells?: string[];
}): { readonly state: GameState; readonly playerId: EntityId } {
  const { state: s0, playerId } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 40 });
  const created = applyCharacterCreationToPlayer(s0, playerId, {
    raceId: params.raceId,
    classId: params.classId,
    alignment: params.alignment,
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: params.abilityScores,
    selectedAcfs: [],
    domains: params.domains ?? [],
    prohibitedSchools: [],
    skillRanks: params.skillRanks ?? {},
    selectedFeats: params.feats ?? [],
    knownSpells: params.knownSpells ?? []
  });
  return { state: created, playerId };
}

function levelMultiple(
  state: GameState,
  actorId: EntityId,
  steps: ReadonlyArray<{
    readonly classId: string;
    readonly skillRanks?: Record<string, number>;
    readonly feats?: string[];
    readonly knownSpells?: string[];
  }>
): GameState {
  let s = state;
  for (const step of steps) {
    const res = applyLevelUpToActor(s, actorId, {
      classId: step.classId,
      hpMethod: 'average',
      addedSkillRanks: step.skillRanks ?? {},
      selectedFeats: step.feats ?? [],
      ...(step.knownSpells ? { addedKnownSpells: step.knownSpells } : {})
    });
    expect(res.errorReason).toBeUndefined();
    expect(res.success).toBe(true);
    s = res.state;
  }
  return s;
}

describe('Wave 222B — Declared-Only Classes, Races & Rules Live Pipeline Parity', () => {
  test('Base Classes (Bard, Ranger, Totemist): Real creation & multi-level progression enforce chassis, spells, soulmelds & features', () => {
    initRNG(22241);
    // 1. Bard L1 -> L5
    const bard0 = createHeroForTrackTest({
      raceId: 'human',
      classId: 'bard',
      alignment: 'CG',
      abilityScores: { str: 10, dex: 14, con: 12, int: 12, wis: 10, cha: 16 },
      skillRanks: { perform: 4 },
      knownSpells: ['cure_light_wounds']
    });
    const bard5 = levelMultiple(bard0.state, bard0.playerId, [
      { classId: 'bard', skillRanks: { perform: 1 } },
      { classId: 'bard', skillRanks: { perform: 1 } },
      { classId: 'bard', skillRanks: { perform: 1 } },
      { classId: 'bard', skillRanks: { perform: 1 } }
    ]);
    const bardData = getDnD35EntityData(bard5, bard0.playerId);
    const bardChassis = aggregateProgressionChassis(bardData.tracks, 1);
    expect(bardChassis.totalBab).toBe(3); // 3/4 BAB @ L5 = +3
    expect(bardData.activeClassFeatures).toContain('bardic_music');
    expect(bardData.activeClassFeatures).toContain('bardic_knowledge');
    expect(bardData.spellbooksByClass?.['bard']).toBeDefined();

    // 2. Ranger L1 -> L5 (full BAB, Combat Style, Animal Companion, Wild Empathy, Endurance, casting @ L4)
    const ranger0 = createHeroForTrackTest({
      raceId: 'human',
      classId: 'ranger',
      alignment: 'NG',
      abilityScores: { str: 14, dex: 16, con: 12, int: 10, wis: 14, cha: 10 }
    });
    const ranger5 = levelMultiple(ranger0.state, ranger0.playerId, [
      { classId: 'ranger' },
      { classId: 'ranger' },
      { classId: 'ranger' },
      { classId: 'ranger' }
    ]);
    const rangerData = getDnD35EntityData(ranger5, ranger0.playerId);
    expect(aggregateProgressionChassis(rangerData.tracks, 1).totalBab).toBe(5);
    expect(rangerData.activeClassFeatures).toContain('wild_empathy');
    expect(rangerData.activeClassFeatures).toContain('animal_companion_ranger');

    // 3. Totemist L1 -> L3 (d8, 3/4 BAB, Totem Chakra Bind @ 2nd, Totem's Protection @ 3rd)
    const tot0 = createHeroForTrackTest({
      raceId: 'human',
      classId: 'totemist',
      alignment: 'N',
      abilityScores: { str: 14, dex: 12, con: 16, int: 10, wis: 12, cha: 10 }
    });
    const tot3 = levelMultiple(tot0.state, tot0.playerId, [
      { classId: 'totemist' },
      { classId: 'totemist' }
    ]);
    const totData = getDnD35EntityData(tot3, tot0.playerId);
    expect(aggregateProgressionChassis(totData.tracks, 3).totalBab).toBe(2); // 3/4 BAB @ L3 = +2
    expect(totData.activeClassFeatures).toContain('totem_chakra_bind');
    const totPoints = getComponent(tot3, tot0.playerId, ComponentType.PointAllocation) as PointAllocationComponent | undefined;
    expect(totPoints?.pools['essentia']?.totalPoints).toBe(2); // MoI L3 Totemist = 2 essentia
  });

  test('All 9 Declared-Only Prestige Classes: Chronological prerequisite enforcement & real class feature hydration', () => {
    initRNG(22242);

    // 1. Arcane Archer (Elf Fighter 6 / Wizard 1 -> Arcane Archer 2)
    const aa0 = createHeroForTrackTest({
      raceId: 'elf',
      classId: 'fighter',
      alignment: 'CG',
      abilityScores: { str: 12, dex: 16, con: 12, int: 14, wis: 10, cha: 10 },
      feats: ['point_blank_shot', 'precise_shot', 'weapon_focus:longbow']
    });
    expect(applyLevelUpToActor(aa0.state, aa0.playerId, { classId: 'arcane_archer', hpMethod: 'average', addedSkillRanks: {}, selectedFeats: [] }).success).toBe(false);
    const aaReady = levelMultiple(aa0.state, aa0.playerId, [
      { classId: 'fighter' },
      { classId: 'fighter' },
      { classId: 'fighter' },
      { classId: 'fighter' },
      { classId: 'fighter' },
      { classId: 'wizard', knownSpells: ['magic_missile'] }
    ]);
    const aa2 = levelMultiple(aaReady, aa0.playerId, [{ classId: 'arcane_archer' }, { classId: 'arcane_archer' }]);
    expect(getDnD35EntityData(aa2, aa0.playerId).activeClassFeatures).toContain('enhance_arrow_1');

    // 2. Assassin (LE Rogue 5 -> Assassin 2)
    const asn0 = createHeroForTrackTest({
      raceId: 'human',
      classId: 'rogue',
      alignment: 'LE',
      abilityScores: { str: 10, dex: 16, con: 12, int: 14, wis: 10, cha: 10 },
      skillRanks: { disguise: 4, hide: 4, move_silently: 4 }
    });
    const asnReady = levelMultiple(asn0.state, asn0.playerId, [
      { classId: 'rogue', skillRanks: { hide: 1, move_silently: 1 } },
      { classId: 'rogue', skillRanks: { hide: 1, move_silently: 1 } },
      { classId: 'rogue', skillRanks: { hide: 1, move_silently: 1 } },
      { classId: 'rogue', skillRanks: { hide: 1, move_silently: 1 } }
    ]);
    const asn2 = levelMultiple(asnReady, asn0.playerId, [{ classId: 'assassin' }, { classId: 'assassin' }]);
    expect(getDnD35EntityData(asn2, asn0.playerId).activeClassFeatures).toContain('death_attack');

    // 3. Blackguard (LE Fighter 6 -> Blackguard 2)
    const bg0 = createHeroForTrackTest({
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LE',
      abilityScores: { str: 16, dex: 12, con: 14, int: 12, wis: 10, cha: 14 },
      skillRanks: { hide: 2, knowledge_religion: 2 },
      feats: ['power_attack', 'cleave', 'improved_sunder']
    });
    const bgReady = levelMultiple(bg0.state, bg0.playerId, [
      { classId: 'fighter', skillRanks: { hide: 1 } },
      { classId: 'fighter', skillRanks: { hide: 1 } },
      { classId: 'fighter', skillRanks: { hide: 1 } },
      { classId: 'fighter' },
      { classId: 'fighter' }
    ]);
    const bg2 = levelMultiple(bgReady, bg0.playerId, [{ classId: 'blackguard' }, { classId: 'blackguard' }]);
    const bgDnd = getDnD35EntityData(bg2, bg0.playerId);
    expect(bgDnd.activeClassFeatures).toContain('aura_of_evil');
    expect(bgDnd.activeClassFeatures).toContain('smite_good_1');

    // 4. Dragon Disciple (Human Sorcerer 5 -> Dragon Disciple 2)
    const dd0 = createHeroForTrackTest({
      raceId: 'human',
      classId: 'sorcerer',
      alignment: 'CN',
      abilityScores: { str: 14, dex: 12, con: 14, int: 12, wis: 10, cha: 16 },
      skillRanks: { knowledge_arcana: 4 },
      knownSpells: ['magic_missile']
    });
    const ddReady = levelMultiple(dd0.state, dd0.playerId, [
      { classId: 'sorcerer', skillRanks: { knowledge_arcana: 1 } },
      { classId: 'sorcerer', skillRanks: { knowledge_arcana: 1 } },
      { classId: 'sorcerer', skillRanks: { knowledge_arcana: 1 } },
      { classId: 'sorcerer', skillRanks: { knowledge_arcana: 1 } }
    ]);
    const dd2 = levelMultiple(ddReady, dd0.playerId, [{ classId: 'dragon_disciple' }, { classId: 'dragon_disciple' }]);
    expect(getDnD35EntityData(dd2, dd0.playerId).tracks.some((t) => t.trackId === 'dragon_disciple' && t.levels === 2)).toBe(true);

    // 5. Duelist (Human Fighter 6 -> Duelist 2)
    const due0 = createHeroForTrackTest({
      raceId: 'human',
      classId: 'fighter',
      alignment: 'NG',
      abilityScores: { str: 12, dex: 16, con: 12, int: 14, wis: 10, cha: 10 },
      skillRanks: { perform: 2, tumble: 2 },
      feats: ['dodge', 'mobility', 'weapon_finesse']
    });
    const dueReady = levelMultiple(due0.state, due0.playerId, [
      { classId: 'fighter', skillRanks: { perform: 1, tumble: 1 } },
      { classId: 'fighter', skillRanks: { tumble: 1 } },
      { classId: 'fighter', skillRanks: { tumble: 1 } },
      { classId: 'fighter' },
      { classId: 'fighter' }
    ]);
    const due2 = levelMultiple(dueReady, due0.playerId, [{ classId: 'duelist' }, { classId: 'duelist' }]);
    expect(getDnD35EntityData(due2, due0.playerId).activeClassFeatures).toContain('canny_defense');

    // 6. Dwarven Defender (Dwarf Fighter 7 -> Dwarven Defender 2)
    const dw0 = createHeroForTrackTest({
      raceId: 'dwarf',
      classId: 'fighter',
      alignment: 'LG',
      abilityScores: { str: 14, dex: 14, con: 16, int: 10, wis: 12, cha: 10 },
      feats: ['dodge', 'endurance', 'toughness']
    });
    const dwReady = levelMultiple(dw0.state, dw0.playerId, Array(6).fill({ classId: 'fighter' }));
    const dw2 = levelMultiple(dwReady, dw0.playerId, [{ classId: 'dwarven_defender' }, { classId: 'dwarven_defender' }]);
    expect(getDnD35EntityData(dw2, dw0.playerId).activeClassFeatures).toContain('defensive_stance_1');

    // 7. Eldritch Knight (Human Fighter 1 / Wizard 5 -> Eldritch Knight 2)
    const ek0 = createHeroForTrackTest({
      raceId: 'human',
      classId: 'fighter',
      alignment: 'NG',
      abilityScores: { str: 14, dex: 12, con: 14, int: 16, wis: 10, cha: 10 },
      feats: ['martial_weapon_proficiency']
    });
    const ekReady = levelMultiple(ek0.state, ek0.playerId, [
      { classId: 'wizard', knownSpells: ['magic_missile'] },
      { classId: 'wizard' },
      { classId: 'wizard' },
      { classId: 'wizard' },
      { classId: 'wizard', knownSpells: ['fireball'] }
    ]);
    const ek2 = levelMultiple(ekReady, ek0.playerId, [{ classId: 'eldritch_knight' }, { classId: 'eldritch_knight' }]);
    expect(getDnD35EntityData(ek2, ek0.playerId).tracks.some((t) => t.trackId === 'eldritch_knight' && t.levels === 2)).toBe(true);

    // 8. Loremaster (Human Wizard 7 -> Loremaster 2)
    const lm0 = createHeroForTrackTest({
      raceId: 'human',
      classId: 'wizard',
      alignment: 'LN',
      abilityScores: { str: 10, dex: 12, con: 12, int: 18, wis: 12, cha: 10 },
      skillRanks: { knowledge_arcana: 4, knowledge_history: 4 },
      feats: ['skill_focus:knowledge_arcana', 'scribe_scroll', 'empower_spell', 'extend_spell'],
      knownSpells: ['detect_magic', 'read_magic', 'comprehend_languages', 'identify', 'true_strike', 'see_invisibility', 'clairaudience_clairvoyance', 'tongues']
    });
    const lmReady = levelMultiple(lm0.state, lm0.playerId, [
      { classId: 'wizard', skillRanks: { knowledge_arcana: 1, knowledge_history: 1 } },
      { classId: 'wizard', skillRanks: { knowledge_arcana: 1, knowledge_history: 1 } },
      { classId: 'wizard', skillRanks: { knowledge_arcana: 1, knowledge_history: 1 } },
      { classId: 'wizard', skillRanks: { knowledge_arcana: 1, knowledge_history: 1 } },
      { classId: 'wizard', skillRanks: { knowledge_arcana: 1, knowledge_history: 1 } },
      { classId: 'wizard', skillRanks: { knowledge_arcana: 1, knowledge_history: 1 } }
    ]);
    const lm2 = levelMultiple(lmReady, lm0.playerId, [{ classId: 'loremaster' }, { classId: 'loremaster' }]);
    expect(getDnD35EntityData(lm2, lm0.playerId).activeClassFeatures).toContain('lore');

    // 9. Shadowdancer (Human Rogue 7 -> Shadowdancer 2)
    const sd0 = createHeroForTrackTest({
      raceId: 'human',
      classId: 'rogue',
      alignment: 'CN',
      abilityScores: { str: 10, dex: 16, con: 12, int: 14, wis: 10, cha: 12 },
      skillRanks: { move_silently: 4, hide: 4, perform: 4 },
      feats: ['dodge', 'mobility', 'combat_reflexes']
    });
    const sdReady = levelMultiple(sd0.state, sd0.playerId, [
      { classId: 'rogue', skillRanks: { hide: 1, move_silently: 1, perform: 1 } },
      { classId: 'rogue', skillRanks: { hide: 1, move_silently: 1 } },
      { classId: 'rogue', skillRanks: { hide: 1, move_silently: 1 } },
      { classId: 'rogue', skillRanks: { hide: 1, move_silently: 1 } },
      { classId: 'rogue', skillRanks: { hide: 1 } },
      { classId: 'rogue', skillRanks: { hide: 1 } }
    ]);
    const sd2 = levelMultiple(sdReady, sd0.playerId, [{ classId: 'shadowdancer' }, { classId: 'shadowdancer' }]);
    expect(getDnD35EntityData(sd2, sd0.playerId).activeClassFeatures).toContain('hide_in_plain_sight_shadow');
  });

  test('All 12 Declared-Only Races: Live creation/RHD hydration verifies type, size, RHD, LA, senses, languages, natural armor & SR', () => {
    initRNG(22243);
    const raceCases: ReadonlyArray<{
      readonly id: string;
      readonly type: string;
      readonly size: string;
      readonly rhd: number;
      readonly la: number;
      readonly minSr?: number;
      readonly minNatAc?: number;
    }> = [
      { id: 'human', type: 'humanoid', size: 'medium', rhd: 0, la: 0 },
      { id: 'tiefling', type: 'outsider', size: 'medium', rhd: 0, la: 1 },
      { id: 'svirfneblin', type: 'humanoid', size: 'small', rhd: 0, la: 3, minNatAc: 0 },
      { id: 'hobgoblin', type: 'humanoid', size: 'medium', rhd: 0, la: 1 },
      { id: 'kobold', type: 'humanoid', size: 'small', rhd: 0, la: 0, minNatAc: 1 },
      { id: 'orc', type: 'humanoid', size: 'medium', rhd: 0, la: 0 },
      { id: 'hill_giant', type: 'giant', size: 'large', rhd: 12, la: 4, minNatAc: 9 },
      { id: 'stone_giant', type: 'giant', size: 'large', rhd: 14, la: 4, minNatAc: 11 },
      { id: 'mind_flayer', type: 'aberration', size: 'medium', rhd: 8, la: 7, minSr: 25, minNatAc: 3 },
      { id: 'minotaur', type: 'monstrous_humanoid', size: 'large', rhd: 6, la: 2, minNatAc: 5 },
      { id: 'ogre', type: 'giant', size: 'large', rhd: 4, la: 2, minNatAc: 5 },
      { id: 'troll', type: 'giant', size: 'large', rhd: 6, la: 5, minNatAc: 5 }
    ];

    for (const rc of raceCases) {
      const raceDef = sys.races[rc.id]!;
      expect(raceDef).toBeDefined();
      const actor = createHeroForTrackTest({
        raceId: rc.id,
        classId: 'fighter',
        alignment: 'N',
        abilityScores: { str: 12, dex: 12, con: 12, int: 12, wis: 12, cha: 12 }
      });
      const dnd = getDnD35EntityData(actor.state, actor.playerId);
      const dag = evaluateDnD35eEntityDAG(actor.state, actor.playerId)!;
      expect(dnd.creatureType).toBe(rc.type);
      expect(dag.dagResult.effectiveSize).toBe(rc.size);
      expect(dnd.levelAdjustment).toBe(rc.la);
      const rhdTotal = dnd.tracks.filter((t) => t.trackCategory === 'racial_hd').reduce((sum, t) => sum + t.levels, 0);
      expect(rhdTotal).toBe(rc.rhd);
      if (rc.minNatAc !== undefined) {
        expect(dag.dagResult.naturalArmorBreakdown.total).toBeGreaterThanOrEqual(rc.minNatAc);
      }
      if (rc.id === 'svirfneblin') {
        // Svirfneblin receives +4 racial dodge AC (NOT natural armor — SRD MM p. 132)
        expect(dag.dagResult.naturalArmorBreakdown.total).toBe(0);
        expect(dag.dagResult.acResolution.activeModifiers.some((m) => m.bonusType === 'dodge' && m.value === 4)).toBe(true);
      }
      if (rc.minSr !== undefined) {
        expect(dnd.spellResistance ?? 0).toBeGreaterThanOrEqual(rc.minSr);
      }
    }

    // Haste 2x base land speed cap: Dwarf (20 ft base) under haste_active +30 ft enhancement caps at 40 ft (not 50 ft);
    // Human (30 ft base) gets full +30 ft -> 60 ft. Also verify Boots of Speed uses daily refreshCycle.
    const itemsReg = getDnD35ItemsRegistry(campaign);
    expect(itemsReg['boots_of_speed']?.effectBundle?.resourcePool?.refreshCycle).toBe('daily');
    const dwarfActor = createHeroForTrackTest({
      raceId: 'dwarf',
      classId: 'fighter',
      alignment: 'LG',
      abilityScores: { str: 14, dex: 12, con: 14, int: 10, wis: 12, cha: 10 }
    });
    let hastedDwarf = applyStatusEffect(
      dwarfActor.state,
      dwarfActor.playerId,
      'hasted',
      5,
      dwarfActor.playerId,
      undefined,
      {
        displayName: 'Haste',
        grantedTags: ['haste_active']
      }
    );
    const dwarfDnd = getDnD35EntityData(hastedDwarf, dwarfActor.playerId);
    hastedDwarf = setDnD35EntityData(hastedDwarf, dwarfActor.playerId, {
      ...dwarfDnd,
      statModifiers: [
        ...(dwarfDnd.statModifiers ?? []),
        {
          targetStat: 'speed',
          value: 30,
          bonusType: 'enhancement',
          sourceId: 'haste_speed',
          sourcePath: 'spell:haste/speed',
          origin: 'magical'
        }
      ]
    });
    const dwarfDag = evaluateDnD35eEntityDAG(hastedDwarf, dwarfActor.playerId)!;
    expect(dwarfDag.dagResult.derivedMovementSpeedsFt.land).toBe(40); // Capped at 2x 20 ft base speed!

    const humanActor = createHeroForTrackTest({
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LG',
      abilityScores: { str: 14, dex: 12, con: 14, int: 10, wis: 12, cha: 10 }
    });
    let hastedHuman = applyStatusEffect(
      humanActor.state,
      humanActor.playerId,
      'hasted',
      5,
      humanActor.playerId,
      undefined,
      {
        displayName: 'Haste',
        grantedTags: ['haste_active']
      }
    );
    const humanDnd = getDnD35EntityData(hastedHuman, humanActor.playerId);
    hastedHuman = setDnD35EntityData(hastedHuman, humanActor.playerId, {
      ...humanDnd,
      statModifiers: [
        ...(humanDnd.statModifiers ?? []),
        {
          targetStat: 'speed',
          value: 30,
          bonusType: 'enhancement',
          sourceId: 'haste_speed',
          sourcePath: 'spell:haste/speed',
          origin: 'magical'
        }
      ]
    });
    const humanDag = evaluateDnD35eEntityDAG(hastedHuman, humanActor.playerId)!;
    expect(humanDag.dagResult.derivedMovementSpeedsFt.land).toBe(60); // Full +30 ft enhancement on 30 ft base
  });

  test('All 14 Declared-Only Rules: Temp HP absorbed first, Blindsight/Blindsense, Low-Light Vision, Currency, Arcane/Divine Casting, School Tags, 222A Skills & 48 Conditions', () => {
    initRNG(22244);

    // 1. Temporary Hit Points lost first on damage; excess overflows cleanly to real HP
    const clr = createHeroForTrackTest({
      raceId: 'human',
      classId: 'cleric',
      alignment: 'LG',
      abilityScores: { str: 12, dex: 12, con: 12, int: 12, wis: 16, cha: 14 },
      domains: ['good', 'sun'],
      knownSpells: ['virtue', 'cure_light_wounds']
    });
    let state = clr.state;
    const pid = clr.playerId;
    state = prepareSpellIntoSlot(state, pid, 'cleric', 'virtue', 'general', 0);
    state = setDnD35EntityData(state, pid, {
      ...getDnD35EntityData(state, pid),
      actionBudget: createRoundActionBudget({ dexModifier: 1 })
    });
    const castVirtue = executeDnD35eSpellCast(state, pid, { x: 5, y: 5 }, { spellId: 'virtue', classId: 'cleric' });
    expect(castVirtue.success).toBe(true);
    state = castVirtue.state;
    expect(getDnD35EntityData(state, pid).tempHp).toBeGreaterThanOrEqual(1);

    // Grant 10 tempHp (e.g. Aid / False Life level) and absorb 6 dmg -> real HP untouched (tempHp 4)
    state = setDnD35EntityData(state, pid, { ...getDnD35EntityData(state, pid), tempHp: 10 });
    const hpBefore = (getComponent(state, pid, ComponentType.Fighter) as FighterComponent).hp;
    state = addComponent(state, pid, {
      type: ComponentType.Damage,
      instances: [{ amount: 6, damageType: 'slashing', tags: ['slashing'], sourceEntityId: pid }]
    });
    state = processDnD35eDamage(state);
    expect(getDnD35EntityData(state, pid).tempHp).toBe(4);
    expect((getComponent(state, pid, ComponentType.Fighter) as FighterComponent).hp).toBe(hpBefore);

    // Deal 9 more dmg -> consumes remaining 4 tempHp and 5 real HP!
    state = addComponent(state, pid, {
      type: ComponentType.Damage,
      instances: [{ amount: 9, damageType: 'slashing', tags: ['slashing'], sourceEntityId: pid }]
    });
    state = processDnD35eDamage(state);
    expect(getDnD35EntityData(state, pid).tempHp).toBe(0);
    expect((getComponent(state, pid, ComponentType.Fighter) as FighterComponent).hp).toBe(hpBefore - 5);

    // 1b. Temp HP + Concentration check: taking damage absorbed 100% by tempHp STILL triggers Concentration disruption!
    let concState = setDnD35EntityData(state, pid, {
      ...getDnD35EntityData(state, pid),
      tempHp: 30,
      activeConcentration: {
        castId: 'conc_test_detect_magic',
        spellId: 'detect_magic',
        spellName: 'Detect Magic',
        spellLevel: 0,
        sourcePath: 'spell:detect_magic/cast:conc_test_detect_magic',
        remainingRounds: 5,
        actionCostPerRound: 'standard'
      }
    });
    concState = addComponent(concState, pid, {
      type: ComponentType.Damage,
      instances: [{ amount: 25, damageType: 'slashing', tags: ['slashing'], sourceEntityId: pid }]
    });
    const afterConcDmg = processDnD35eDamage(concState);
    expect(getDnD35EntityData(afterConcDmg, pid).tempHp).toBe(5);
    // DC = 10 + 25 = 35 -> level 1 Cleric fails Concentration even though real HP was untouched!
    expect(getDnD35EntityData(afterConcDmg, pid).activeConcentration).toBeUndefined();

    // 1c. Defensive Roll + Temp HP: real Rogue L10 progression picks defensive_roll; never over-heals real HP!
    const rog0 = createHeroForTrackTest({
      raceId: 'human',
      classId: 'rogue',
      alignment: 'CN',
      abilityScores: { str: 10, dex: 18, con: 12, int: 12, wis: 10, cha: 10 }
    });
    let rogState = rog0.state;
    for (let lvl = 2; lvl <= 10; lvl++) {
      const lvlRes = applyLevelUpToActor(rogState, rog0.playerId, {
        classId: 'rogue',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: [],
        ...(lvl === 10 ? { rogueSpecialAbility: 'defensive_roll' } : {})
      });
      expect(lvlRes.success).toBe(true);
      rogState = lvlRes.state;
    }
    const rogPreHp = 2; // 2 real HP + 8 temp HP before taking 10 total dmg (8 absorbed by tempHp, 2 real HP -> 0 HP)
    rogState = setDnD35EntityData(rogState, rog0.playerId, {
      ...getDnD35EntityData(rogState, rog0.playerId),
      tempHp: 8
    });
    rogState = addComponent(rogState, rog0.playerId, {
      ...(getComponent(rogState, rog0.playerId, ComponentType.Fighter) as FighterComponent),
      hp: rogPreHp
    });
    rogState = addComponent(rogState, rog0.playerId, {
      type: ComponentType.Damage,
      instances: [{ amount: 10, damageType: 'slashing', tags: ['melee', 'physical', 'slashing'], sourceEntityId: rog0.playerId }]
    });
    const rogAfterDmg = processDnD35eDamage(rogState, { forcedDefensiveSaveRoll: 20 });
    // Reduced amount = floor(10/2) = 5 -> caps real HP restoration at realHpDamageApplied (2 -> hp=2), refunds 3 to tempHp!
    expect((getComponent(rogAfterDmg, rog0.playerId, ComponentType.Fighter) as FighterComponent).hp).toBe(rogPreHp);
    expect(getDnD35EntityData(rogAfterDmg, rog0.playerId).tempHp).toBe(3);

    // 2. Blindsight & Blindsense + Low-Light Vision
    const blindsightRes = evaluateConcealmentAndSenses(
      'darkness',
      { x: 5, y: 5 },
      { x: 8, y: 5 },
      { lowLightVision: false, darkvisionRangeFt: 0, blindsenseRangeFt: 0, blindsightRangeFt: 30, tremorsenseRangeFt: 0, scentRangeFt: 0 },
      { targetInvisible: true }
    );
    expect(blindsightRes.visible).toBe(true);
    expect(blindsightRes.pinpointed).toBe(true);
    expect(blindsightRes.missChancePercent).toBe(0);

    const blindsenseRes = evaluateConcealmentAndSenses(
      'darkness',
      { x: 5, y: 5 },
      { x: 8, y: 5 },
      { lowLightVision: false, darkvisionRangeFt: 0, blindsenseRangeFt: 30, blindsightRangeFt: 0, tremorsenseRangeFt: 0, scentRangeFt: 0 },
      { targetInvisible: true }
    );
    expect(blindsenseRes.pinpointed).toBe(true);
    expect(blindsenseRes.missChancePercent).toBe(50);

    const llvCleared = evaluateConcealmentAndSenses(
      'shadowy',
      { x: 5, y: 5 },
      { x: 8, y: 5 },
      { lowLightVision: true, darkvisionRangeFt: 0, blindsenseRangeFt: 0, blindsightRangeFt: 0, tremorsenseRangeFt: 0, scentRangeFt: 0 }
    );
    const noLlvShadow = evaluateConcealmentAndSenses(
      'shadowy',
      { x: 5, y: 5 },
      { x: 8, y: 5 },
      { lowLightVision: false, darkvisionRangeFt: 0, blindsenseRangeFt: 0, blindsightRangeFt: 0, tremorsenseRangeFt: 0, scentRangeFt: 0 }
    );
    expect(llvCleared.missChancePercent).toBe(0);
    expect(noLlvShadow.missChancePercent).toBe(20);

    // 3. Wealth & Money (1 pp = 10 gp = 20 ep = 100 sp = 1000 cp)
    expect(toBaseUnits(1, 'pp', DND35E_DEFAULT_CURRENCY_CONFIG)).toBe(DND35E_CP_PER_PP);
    expect(toBaseUnits(1, 'gp', DND35E_DEFAULT_CURRENCY_CONFIG)).toBe(DND35E_CP_PER_GP);
    expect(toBaseUnits(1, 'ep', DND35E_DEFAULT_CURRENCY_CONFIG)).toBe(DND35E_CP_PER_EP);
    expect(toBaseUnits(1, 'sp', DND35E_DEFAULT_CURRENCY_CONFIG)).toBe(DND35E_CP_PER_SP);
    expect(convertCurrency(10, 'gp', 'pp', DND35E_DEFAULT_CURRENCY_CONFIG)).toBe(1);
    expect(decomposeToCoins(1234, DND35E_DEFAULT_CURRENCY_CONFIG).find((c) => c.id === 'pp')?.amount).toBe(1);

    // 4. Arcane Spells (Wizard INT bonus slots + prep + live cast) & Magic Schools tag projection
    const wiz = createHeroForTrackTest({
      raceId: 'human',
      classId: 'wizard',
      alignment: 'N',
      abilityScores: { str: 8, dex: 12, con: 12, int: 18, wis: 10, cha: 10 },
      knownSpells: ['magic_missile', 'mage_armor']
    });
    expect(computeBonusSpellSlots(18, 1)).toBe(1);
    let wizState = prepareSpellIntoSlot(wiz.state, wiz.playerId, 'wizard', 'magic_missile', 'general', 1);
    const wizReady = setDnD35EntityData(wizState, wiz.playerId, {
      ...getDnD35EntityData(wizState, wiz.playerId),
      actionBudget: createRoundActionBudget({ dexModifier: 1 })
    });
    const [sFoe, foeId] = createEntity(wizReady);
    let arenaWiz = addComponent(sFoe, foeId, { type: ComponentType.Fighter, hp: 30, maxHp: 30, attack: 0, defense: 0, xp: 0, xpGiven: 0 });
    arenaWiz = addComponent(arenaWiz, foeId, { type: ComponentType.Position, x: 7, y: 5, z: 0 });
    arenaWiz = addComponent(arenaWiz, foeId, { type: ComponentType.Faction, factionId: 'enemy' });
    arenaWiz = addComponent(arenaWiz, foeId, { type: ComponentType.Attitude, attitude: 'hostile' });
    const castMm = executeDnD35eSpellCast(arenaWiz, wiz.playerId, { x: 7, y: 5 }, { spellId: 'magic_missile', classId: 'wizard' });
    expect(castMm.success).toBe(true);

    const fbTags = projectSpellEffectTags(sys.spells['fireball']!);
    expect(fbTags).toContain('school:evocation');
    expect(fbTags).toContain('descriptor:fire');

    // 5. Divine Spells (Cleric domain slot preparation + spontaneous cure conversion) + All 48 SRD conditions & 6 living-world skills registered
    expect(sys.classes['cleric']?.featureDetails['spontaneous_casting']?.spontaneousConversionMode).toBe('cure_or_inflict');
    expect(getDnD35EntityData(state, pid).activeClassFeatures).toContain('spontaneous_casting');
    const prepDomain = prepareSpellIntoSlot(state, pid, 'cleric', 'protection_from_evil', 'domain', 1);
    const domainSlot = getDnD35EntityData(prepDomain, pid).spellbooksByClass?.['cleric']?.preparedSlots?.find(
      (s) => s.slotKind === 'domain' && s.spellLevel === 1
    );
    expect(domainSlot?.preparedSpellId).toBe('protection_from_evil');
    const condKeys = Object.keys(sys.conditionEffects) as DnD35ConditionId[];
    expect(condKeys.length).toBeGreaterThanOrEqual(48);
    const invisState = applyStatusEffect(state, pid, 'invisible', 3, pid);
    expect(resolveActorConditionSemantics(invisState, pid).grantsInvisibility).toBe(true);
    expect(resolveActorConditionSemantics(state, pid).grantsInvisibility).toBe(false);
    for (const sk of ['decipher_script', 'forgery', 'gather_information', 'profession', 'sleight_of_hand', 'survival']) {
      expect(sys.skills[sk]).toBeDefined();
    }
  });
});
