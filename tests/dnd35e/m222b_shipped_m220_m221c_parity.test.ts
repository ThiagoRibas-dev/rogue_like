import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { executeDnD35eResourcePoolAbility } from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { DND35E_PSIONICS_KEY } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { resolveFeatEffectBundle } from '../../src/rulesets/dnd35e/effect_bundle.ts';
import { syncActorResourcePoolsComponent } from '../../src/rulesets/dnd35e/level_ledger.ts';
import { summarizeMetapsionics } from '../../src/rulesets/dnd35e/magic/metapsionic_resolver.ts';
import { gainPsionicFocus } from '../../src/rulesets/dnd35e/magic/psionic_focus.ts';
import { executePsionicPower } from '../../src/rulesets/dnd35e/magic/psionics_resolver.ts';
import { executeDnD35eSpellCast, resolveDnD35eSpellItemEffect } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { prepareSpellIntoSlot } from '../../src/rulesets/dnd35e/magic/spellbook_actions.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { applyCreatureTemplate } from '../../src/rulesets/dnd35e/templates.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { reallocatePoolPoints } from '../../src/systems/point_allocation.system.ts';
import { runActorTurnStart } from '../../src/systems/lifecycle.system.ts';
import { applyStatusEffect } from '../../src/systems/status-effect.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type ResourcePoolComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

const ALL_SHIPPED_MISSING_FEAT_IDS: ReadonlyArray<string> = [
  'oaken_resilience',
  'protected_destiny',
  'psionic_affinity',
  'psionic_body',
  'psionic_endowment',
  'psionic_hole',
  'psionic_mastery',
  'psionic_meditation',
  'psionic_weapon',
  'psithief',
  'psycarnum_blade',
  'psycarnum_infusion',
  'psychic_luck',
  'psychic_refusal',
  'psychic_renewal',
  'pure_soul',
  'purify_spell',
  'purify_spell_like_ability',
  'quick_reconnoiter',
  'quicken_manifestation',
  'quicken_power',
  'quicken_turning',
  'quickstaff',
  'ranged_inspiration',
  'rapid_inspiration',
  'rapid_meldshaping',
  'rapid_spell',
  'raptor_school',
  'reactive_resistance',
  'reckless_wand_wielder',
  'repeat_spell',
  'requiem',
  'residual_magic',
  'resourceful_buyer',
  'ritual_blessing',
  'ritual_blood_bonds',
  'ritual_transference',
  'sacred_spell',
  'sanctify_relic',
  'sanctum_spell',
  'sapphire_fist',
  'savvy_rogue',
  'scavenging_gullet',
  'scent',
  'scorpions_instincts',
  'scorpions_sense',
  'scourge_of_the_seas',
  'scribe_martial_script',
  'scribe_scroll',
  'scribe_tattoo',
  'sculpt_spell',
  'searing_spell',
  'second_wind',
  'sense_quintessence',
  'servant_of_the_heavens',
  'shadow_blade',
  'shadow_trickster',
  'shadow_veil',
  'shadow_vision',
  'shock_trooper',
  'smiting_spell',
  'song_of_the_white_raven',
  'split_psionic_ray',
  'stygian_power',
  'tainted_fury',
  'touch_of_taint',
  'transdimensional_power',
  'twin_power',
  'two_bladed_mind_blade',
  'unconditional_power',
  'wanderers_diplomacy'
];

function hydratePsion(
  state: GameState,
  entityId: EntityId,
  ppAmount: number,
  ml: number,
  powers: ReadonlyArray<string>
): GameState {
  const phrenic = applyCreatureTemplate(getDnD35EntityData(state, entityId), sys.templates['phrenic']!, { sysContent: sys });
  let s = setDnD35EntityData(state, entityId, {
    ...phrenic,
    scalingPools: { ...(phrenic.scalingPools ?? {}), [DND35E_PSIONICS_KEY.PowerPointsPoolId]: ppAmount, [DND35E_PSIONICS_KEY.ManifesterLevelPoolId]: ml },
    knownPsionicPowersByClass: { psion: [...powers] }
  });
  s = syncActorResourcePoolsComponent(s, entityId, getDnD35EntityData(s, entityId), sys);
  const pools = getComponent(s, entityId, ComponentType.ResourcePool) as ResourcePoolComponent;
  const pp = pools.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]!;
  return addComponent(s, entityId, {
    ...pools,
    pools: { ...pools.pools, [DND35E_PSIONICS_KEY.PowerPointsPoolId]: { ...pp, current: ppAmount, max: Math.max(pp.max, ppAmount) } }
  });
}

describe('Wave 222B — Shipped M220–M221C Live Parity Sweep', () => {
  test('All 8 previously untested shipped feats execute cleanly (Residual Magic, Ritual Blessing/Transference, Sapphire Fist, Split Psionic Ray, Stygian Power, Touch of Taint, Unconditional Power)', () => {
    initRNG(22251);

    // 1. Residual Magic (CL carry into scroll/wand on following turn) + Ritual Blessing (+1 sacred atk/saves) + Ritual Transference (50 XP -> +2 vs SR)
    const { state: s0, playerId } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 60 });
    let state = applyCharacterCreationToPlayer(s0, playerId, {
      raceId: 'human',
      classId: 'wizard',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 10, dex: 12, con: 14, int: 18, wis: 12, cha: 12 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { spellcraft: 4, knowledge_religion: 4 },
      selectedFeats: ['residual_magic', 'ritual_blessing', 'ritual_transference', 'touch_of_taint'],
      knownSpells: ['magic_missile', 'mage_armor']
    });
    for (let i = 0; i < 4; i++) {
      state = applyLevelUpToActor(state, playerId, {
        classId: 'wizard',
        hpMethod: 'average',
        addedSkillRanks: { spellcraft: 1 },
        selectedFeats: []
      }).state;
    }

    // Prepare spell in safe camp before spawning adjacent hostile foe!
    state = prepareSpellIntoSlot(state, playerId, 'wizard', 'magic_missile', 'general', 1);
    const [s1, foeId] = createEntity(state);
    state = addComponent(s1, foeId, { type: ComponentType.Fighter, hp: 50, maxHp: 50, attack: 0, defense: 0, xp: 0, xpGiven: 0 });
    state = addComponent(state, foeId, { type: ComponentType.Position, x: 7, y: 5, z: 0 });
    state = addComponent(state, foeId, { type: ComponentType.Faction, factionId: 'enemy' });
    state = addComponent(state, foeId, { type: ComponentType.Attitude, attitude: 'hostile' });
    state = setDnD35EntityData(state, playerId, {
      ...getDnD35EntityData(state, playerId),
      actionBudget: createRoundActionBudget({ dexModifier: 1 })
    });
    const castRes = executeDnD35eSpellCast(state, playerId, { x: 7, y: 5 }, { spellId: 'magic_missile', classId: 'wizard' });
    expect(castRes.success).toBe(true);
    expect(getDnD35EntityData(castRes.state, playerId).lastCastSpellId).toBe('magic_missile');
    expect(getDnD35EntityData(castRes.state, playerId).lastCastSpellCl).toBe(5);
    const wandFollow = resolveDnD35eSpellItemEffect(
      { ...castRes.state, globalTurn: (castRes.state.globalTurn ?? 0) + 1 },
      playerId,
      'spell:magic_missile',
      'Wand of Magic Missile',
      foeId,
      { itemCategory: 'wand' }
    );
    expect(wandFollow).not.toBeNull();
    state = wandFollow!;

    // Ritual Blessing + Ritual Transference (requires XP + GP + full-round turn budget each)
    state = addComponent(state, playerId, { ...(getComponent(state, playerId, ComponentType.Fighter) as FighterComponent), xp: 15000 });
    const inv = getComponent(state, playerId, ComponentType.Inventory)!;
    state = addComponent(state, playerId, { ...inv, currencyBalance: 50000 });
    state = runActorTurnStart({ ...state, globalTurn: (state.globalTurn ?? 0) + 1 }, playerId);
    const blessRes = executeDnD35eResourcePoolAbility(state, playerId, 'ritual_blessing', { advanceTime: false });
    expect(blessRes.success).toBe(true);
    const nextTurnState = runActorTurnStart({ ...blessRes.state, globalTurn: (blessRes.state.globalTurn ?? 0) + 1 }, playerId);
    const transRes = executeDnD35eResourcePoolAbility(nextTurnState, playerId, 'ritual_transference', { advanceTime: false });
    expect(transRes.success).toBe(true);
    expect((getComponent(transRes.state, playerId, ComponentType.Fighter) as FighterComponent).xp).toBe(14950); // 50 XP spent
    const postRitualDag = evaluateDnD35eEntityDAG(transRes.state, playerId)!;
    expect(postRitualDag.selfTags).toContain('ritual:blessing');
    expect(postRitualDag.selfTags).toContain('ritual:transference');

    // Touch of Taint (when tainted actor touches foe -> raises foe's corruption/depravity on failed Fort save)
    let taintState = runActorTurnStart({ ...transRes.state, globalTurn: (transRes.state.globalTurn ?? 0) + 1 }, playerId);
    taintState = setDnD35EntityData(taintState, playerId, {
      ...getDnD35EntityData(taintState, playerId),
      taint: { corruption: 3, depravity: 3 }
    });
    taintState = applyCharacterCreationToPlayer(taintState, foeId, {
      raceId: 'human',
      classId: 'wizard',
      alignment: 'N',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 8, dex: 10, con: 8, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });
    taintState = addComponent(taintState, foeId, { type: ComponentType.Position, x: 6, y: 5, z: 0 });
    const touchRes = executeDnD35eResourcePoolAbility(taintState, playerId, 'touch_of_taint', {
      targetEntityId: foeId,
      forcedSaveRoll: 1
    });
    expect(touchRes.success).toBe(true);
    expect((getDnD35EntityData(touchRes.state, foeId).taint?.corruption ?? 0)).toBeGreaterThanOrEqual(1);

    // 2. Sapphire Fist: invest 1 essentia into feat:sapphire_fist -> unarmed strike_damage +1 insight
    const { state: sIn0, playerId: monkPid } = buildOpenArenaState(campaign, { playerX: 2, playerY: 2, playerHp: 40 });
    let monkState = applyCharacterCreationToPlayer(sIn0, monkPid, {
      raceId: 'human',
      classId: 'totemist',
      alignment: 'LN',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 12, dex: 14, con: 14, int: 10, wis: 14, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['stunning_fist', 'sapphire_fist'],
      knownSpells: []
    });
    const investRes = reallocatePoolPoints(monkState, monkPid, 'essentia', { 'feat:sapphire_fist': 1 });
    expect(investRes.success).toBe(true);
    const monkDag = evaluateDnD35eEntityDAG(investRes.state, monkPid)!;
    expect(monkDag.statModifiers.some((m) => m.targetStat === 'strike_damage' && m.value === 1 && m.bonusType === 'insight')).toBe(true);

    // 3. Split Psionic Ray (+2 PP, splitRayCount 2) + Stygian Power (pierces undead mind-affecting immunity!) + Unconditional Power (manifests while Dazed!)
    const { state: sPsi0, playerId: psiPid } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 60 });
    const [sPsi1, undeadFoeId] = createEntity(sPsi0);
    let psiState = applyCharacterCreationToPlayer(sPsi1, psiPid, {
      raceId: 'human',
      classId: 'wizard',
      alignment: 'LE',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 10, dex: 12, con: 14, int: 18, wis: 14, cha: 12 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { concentration: 20 },
      selectedFeats: ['split_psionic_ray', 'stygian_power', 'unconditional_power', 'psionic_meditation'],
      knownSpells: []
    });
    psiState = hydratePsion(psiState, psiPid, 80, 17, ['mind_thrust', 'astral_seed', 'reality_revision']);
    psiState = addComponent(psiState, undeadFoeId, { type: ComponentType.Fighter, hp: 60, maxHp: 60, attack: 0, defense: 0, xp: 0, xpGiven: 0 });
    psiState = addComponent(psiState, undeadFoeId, { type: ComponentType.Position, x: 6, y: 5, z: 0 });
    psiState = addComponent(psiState, undeadFoeId, { type: ComponentType.Faction, factionId: 'enemy' });
    psiState = addComponent(psiState, undeadFoeId, { type: ComponentType.Attitude, attitude: 'hostile' });
    psiState = applyCharacterCreationToPlayer(psiState, undeadFoeId, {
      raceId: 'skeleton',
      classId: 'fighter',
      alignment: 'NE',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 12, dex: 12, con: 10, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });
    psiState = addComponent(psiState, undeadFoeId, { type: ComponentType.Position, x: 6, y: 5, z: 0 });

    const splitPreview = summarizeMetapsionics(getDnD35EntityData(psiState, psiPid), sys, ['split_psionic_ray']);
    expect(splitPreview.ppFee).toBe(2);
    expect(splitPreview.splitRayCount).toBe(2);

    // Gain focus & cast Stygian Power + Mind Thrust vs Undead -> pierces undead mind-affecting immunity!
    psiState = gainPsionicFocus(runActorTurnStart(psiState, psiPid), psiPid, { forcedRoll: 15 }).state;
    const undeadHpBefore = (getComponent(psiState, undeadFoeId, ComponentType.Fighter) as FighterComponent).hp;
    const stygianRes = executePsionicPower(runActorTurnStart({ ...psiState, globalTurn: psiState.globalTurn + 1 }, psiPid), psiPid, { x: 6, y: 5 }, {
      powerId: 'mind_thrust',
      isPsiLikeAbility: false,
      metapsionicFeatIds: ['stygian_power'],
      forcedSaveRoll: 1
    });
    expect(stygianRes.success).toBe(true);
    expect((getComponent(stygianRes.state, undeadFoeId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(undeadHpBefore);

    // Apply 'dazed' and verify Unconditional Power still manifests!
    let dazedState = gainPsionicFocus(runActorTurnStart({ ...stygianRes.state, globalTurn: stygianRes.state.globalTurn + 1 }, psiPid), psiPid, { forcedRoll: 15 }).state;
    dazedState = applyStatusEffect(dazedState, psiPid, 'dazed', 2, psiPid);
    const uncondRes = executePsionicPower(runActorTurnStart({ ...dazedState, globalTurn: dazedState.globalTurn + 1 }, psiPid), psiPid, { x: 5, y: 5 }, {
      powerId: 'mind_thrust',
      isPsiLikeAbility: false,
      metapsionicFeatIds: ['unconditional_power']
    });
    expect(uncondRes.success).toBe(true);
  });

  test('Both previously untested shipped psionic powers (Astral Seed & Reality Revision) execute end-to-end', () => {
    initRNG(22252);
    const { state: s0, playerId } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 60 });
    let state = applyCharacterCreationToPlayer(s0, playerId, {
      raceId: 'human',
      classId: 'wizard',
      alignment: 'N',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 10, dex: 12, con: 14, int: 18, wis: 14, cha: 12 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { concentration: 20 },
      selectedFeats: [],
      knownSpells: []
    });
    state = hydratePsion(state, playerId, 60, 17, ['astral_seed', 'reality_revision']);
    state = addComponent(state, playerId, { ...(getComponent(state, playerId, ComponentType.Fighter) as FighterComponent), xp: 20000 });

    // 1. Astral Seed creates 10-day pendingPlanarGestation (plane: 'astral_seed')
    const seedRes = executePsionicPower(runActorTurnStart(state, playerId), playerId, { x: 5, y: 5 }, {
      powerId: 'astral_seed',
      isPsiLikeAbility: false
    });
    expect(seedRes.success).toBe(true);
    expect(getDnD35EntityData(seedRes.state, playerId).pendingPlanarGestation?.plane).toBe('astral_seed');

    // 2. Reality Revision debits 5,000 XP and applies +1 inherent Str bonus cleanly
    const revRes = executePsionicPower(runActorTurnStart({ ...seedRes.state, globalTurn: seedRes.state.globalTurn + 1 }, playerId), playerId, { x: 5, y: 5 }, {
      powerId: 'reality_revision',
      isPsiLikeAbility: false,
      wishRequest: {
        optionId: 'inherent_bonus',
        targetEntityId: playerId,
        targetAbility: 'str',
        inherentDelta: 1
      }
    });
    expect(revRes.success).toBe(true);
    expect((getComponent(revRes.state, playerId, ComponentType.Fighter) as FighterComponent).xp).toBe(15000);
    expect(getDnD35EntityData(revRes.state, playerId).abilityScores.str.inherentBonus).toBe(1);
  });

  test('Full Registry & Bundle Parity Sweep: all 71 shipped missing feats, 7 psionic powers, 3 alt-magic classes & 3 spells resolve cleanly', () => {
    for (const fid of ALL_SHIPPED_MISSING_FEAT_IDS) {
      const def = sys.feats[fid];
      expect(def).toBeDefined();
      const bundle = resolveFeatEffectBundle(def!);
      expect(bundle.bundleId.length).toBeGreaterThan(0);
    }
    for (const pid of ['astral_seed', 'bend_reality', 'contingency_psionic', 'dream_travel', 'genesis', 'incarnate', 'reality_revision']) {
      expect(sys.psionicPowers?.[pid]).toBeDefined();
    }
    for (const cid of ['binder', 'shadowcaster', 'truenamer']) {
      expect(sys.classes[cid]).toBeDefined();
    }
    for (const sid of ['animate_city', 'detect_taint', 'wish']) {
      expect(sys.spells[sid]).toBeDefined();
    }
  });
});
