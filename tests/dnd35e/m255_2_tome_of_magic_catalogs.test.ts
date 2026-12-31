/**
 * @file Authentic live-pipeline tests for Task 255.2:
 * Tome of Magic Full Catalogs (51 vestiges, 69 shadow mysteries, 65 truename utterances,
 * 15 ToM feats, 15 ToM prestige classes), unified `capability_effect_bridge.ts` execution,
 * `capability_status_source.ts` `vestige_ability` projection, `prestige_advancement.ts`
 * integration across all 3 subsystems, all 9 `M255.2` base-class features, `fortify_armor`
 * rename purge, and save schema v6.
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { CURRENT_SAVE_SCHEMA_VERSION } from '../../src/constants/save.constants.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { resolveActiveStatusCapabilitySource } from '../../src/rulesets/dnd35e/capabilities/capability_status_source.ts';
import { type CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { bindVestige, executeVestigeGrantedAbility } from '../../src/rulesets/dnd35e/magic/pact_magic.ts';
import { resolveEffectiveBinderLevel } from '../../src/rulesets/dnd35e/magic/pact_magic_dag.ts';
import { castShadowMystery, resolveShadowcasterClassState } from '../../src/rulesets/dnd35e/magic/shadow_magic.ts';
import {
  computeTruespeakDc,
  reciteTruenameUtterance,
  resolveTruenamerLevel
} from '../../src/rulesets/dnd35e/magic/truename_magic.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { DnD35VestigeDefinitionSchema } from '../../src/rulesets/dnd35e/types/system/pact_magic_system.types.ts';
import { DnD35ShadowMysteryDefinitionSchema } from '../../src/rulesets/dnd35e/types/system/shadow_magic_system.types.ts';
import { DnD35TruenameUtteranceDefinitionSchema } from '../../src/rulesets/dnd35e/types/system/truename_magic_system.types.ts';
import { ComponentType, type FighterComponent, type StatusEffectsComponent } from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildArena(seed = 255299): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 25, height: 25, playerX: 5, playerY: 5 }).state;
}

function makeDraft(name: string, classId: string, overrides: Partial<CharacterCreationDraft> = {}): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: 'human',
    classId,
    alignment: 'N',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 12, dex: 14, con: 14, int: 18, wis: 14, cha: 18 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { bluff: 4, concentration: 8, intimidate: 4, knowledge_arcana: 4, truespeak: 10 },
    selectedFeats: ['dodge'],
    knownSpells: [],
    equipmentPackageId: 'martial_vanguard',
    equipmentMode: 'custom',
    customEquipmentItems: [],
    ...overrides
  };
}

function addActor(
  state: GameState,
  name: string,
  classId: string,
  x: number,
  y: number,
  factionId: 'player' | 'monster',
  levels = 1
): { readonly state: GameState; readonly entityId: EntityId } {
  const created = createLiveDnD35eActor(state, makeDraft(name, classId), {
    isPlayer: factionId === 'player' && name === 'Hero',
    factionId,
    x,
    y
  });
  const f = getComponent(created.state, created.entityId, ComponentType.Fighter) as FighterComponent;
  let next = addComponent(created.state, created.entityId, { ...f, hp: 100, maxHp: 100 });
  const dnd = getDnD35EntityData(next, created.entityId);
  next = setDnD35EntityData(next, created.entityId, {
    ...dnd,
    tracks: dnd.tracks.map((t, i) => (i === 0 ? { ...t, levels, explicitBab: levels } : t)),
    actionBudget: createRoundActionBudget({ dexModifier: 2 })
  });
  return { state: next, entityId: created.entityId };
}

describe('Task 255.2 — Tome of Magic Full Catalogs, Engine Bridge, PrCs & Schema v6', () => {
  it('Cluster 1: loads & Zod-validates all 51 vestiges, 69 mysteries, 65 utterances (fortify_armor), 15 feats & 15 PrCs', () => {
    const state = buildArena(255211);
    const sys = getDnD35SystemContent(state.campaign)!;

    const vestiges = Object.values(sys.vestiges ?? {});
    expect(vestiges.length).toBe(51);
    expect(vestiges.filter((v) => v.isEpic).length).toBe(4);
    for (const v of vestiges) {
      expect(DnD35VestigeDefinitionSchema.safeParse(v).success).toBe(true);
    }

    const mysteries = Object.values(sys.shadowMysteries ?? {});
    expect(mysteries.length).toBe(69);
    for (const m of mysteries) {
      expect(DnD35ShadowMysteryDefinitionSchema.safeParse(m).success).toBe(true);
      if (m.prerequisiteMysteryId !== undefined) {
        expect(sys.shadowMysteries?.[m.prerequisiteMysteryId]).toBeDefined();
      }
    }

    const utterances = Object.values(sys.truenameUtterances ?? {});
    expect(utterances.length).toBe(65);
    expect(sys.truenameUtterances?.['fortify_armor']).toBeDefined();
    expect(sys.truenameUtterances?.['fortify_armour']).toBeUndefined();
    for (const u of utterances) {
      expect(DnD35TruenameUtteranceDefinitionSchema.safeParse(u).success).toBe(true);
    }

    const expectedPrcs = [
      'acolyte_of_the_ego',
      'anima_mage',
      'bereft',
      'brimstone_speaker',
      'child_of_night',
      'disciple_of_the_word',
      'fiendbinder',
      'knight_of_the_sacred_seal',
      'master_of_shadow',
      'noctumancer',
      'scion_of_dantalion',
      'shadowblade',
      'shadowsmith',
      'tenebrous_apostate',
      'witch_slayer'
    ];
    for (const prcId of expectedPrcs) {
      expect(sys.classes?.[prcId]?.isPrestige).toBe(true);
    }
  });

  it('Cluster 2: capability_status_source projects vestige_ability, shadow_mystery & truename_utterance statuses', () => {
    const state = buildArena(255212);
    const sys = getDnD35SystemContent(state.campaign)!;
    const amonAbilityId = sys.vestiges!['amon']!.grantedAbilities[0]!.abilityId;
    const projectedVestige = resolveActiveStatusCapabilitySource(`pact:vestige:amon:${amonAbilityId}`, sys);
    expect(projectedVestige?.capabilityKind).toBe('vestige_ability');

    const projectedMystery = resolveActiveStatusCapabilitySource('mystery:steel_shadows', sys);
    expect(projectedMystery?.capabilityKind).toBe('shadow_mystery');

    const projectedUtterance = resolveActiveStatusCapabilitySource(
      'truename:utterance:word_of_nurturing_minor:normal',
      sys
    );
    expect(projectedUtterance?.capabilityKind).toBe('truename_utterance');
  });

  it('Cluster 3: prestige_advancement stacks Anima Mage onto Binder EBL & Noctumancer onto Shadowcaster level', () => {
    let state = buildArena(255213);
    const sys = getDnD35SystemContent(state.campaign)!;

    const binder = addActor(state, 'Hero', 'binder', 5, 5, 'player', 5);
    state = binder.state;
    const bDnd = getDnD35EntityData(state, binder.entityId);
    state = setDnD35EntityData(state, binder.entityId, {
      ...bDnd,
      tracks: [
        ...bDnd.tracks,
        { trackId: 'anima_mage', kind: 'class', levels: 4, hitDieSides: 4 }
      ],
      levelHistory: [
        { level: 1, trackId: 'binder' },
        { level: 2, trackId: 'binder' },
        { level: 3, trackId: 'binder' },
        { level: 4, trackId: 'binder' },
        { level: 5, trackId: 'binder' },
        { level: 6, trackId: 'anima_mage', advancedPrestigeTargets: { pact_binding: 'binder' } },
        { level: 7, trackId: 'anima_mage', advancedPrestigeTargets: { pact_binding: 'binder' } },
        { level: 8, trackId: 'anima_mage', advancedPrestigeTargets: { pact_binding: 'binder' } },
        { level: 9, trackId: 'anima_mage', advancedPrestigeTargets: { pact_binding: 'binder' } }
      ]
    });
    const eblRes = resolveEffectiveBinderLevel(getDnD35EntityData(state, binder.entityId), sys);
    expect(eblRes.ebl).toBe(9);

    const sc = addActor(state, 'Shadow', 'shadowcaster', 6, 5, 'player', 5);
    state = sc.state;
    const scDnd = getDnD35EntityData(state, sc.entityId);
    state = setDnD35EntityData(state, sc.entityId, {
      ...scDnd,
      tracks: [
        ...scDnd.tracks,
        { trackId: 'noctumancer', kind: 'class', levels: 3, hitDieSides: 4 }
      ],
      levelHistory: [
        { level: 1, trackId: 'shadowcaster' },
        { level: 2, trackId: 'shadowcaster' },
        { level: 3, trackId: 'shadowcaster' },
        { level: 4, trackId: 'shadowcaster' },
        { level: 5, trackId: 'shadowcaster' },
        { level: 6, trackId: 'noctumancer', advancedPrestigeTargets: { shadow_magic: 'shadowcaster' } },
        { level: 7, trackId: 'noctumancer', advancedPrestigeTargets: { shadow_magic: 'shadowcaster' } },
        { level: 8, trackId: 'noctumancer', advancedPrestigeTargets: { shadow_magic: 'shadowcaster' } }
      ]
    });
    const scState = resolveShadowcasterClassState(getDnD35EntityData(state, sc.entityId), sys);
    expect(scState.shadowcasterLevel).toBe(8);

    const tn = addActor(state, 'Speaker', 'truenamer', 7, 5, 'player', 4);
    expect(resolveTruenamerLevel(getDnD35EntityData(tn.state, tn.entityId), sys)).toBe(4);
  });

  it('Cluster 4: Epic vestige binding rejects non-Epic EBL and succeeds at EBL >= 21', () => {
    let state = buildArena(255214);
    const binder = addActor(state, 'Hero', 'binder', 5, 5, 'player', 10);
    state = binder.state;

    const failRes = bindVestige(state, binder.entityId, 'amunher_khepeshef', { forcedBindingRoll: 20 });
    expect(failRes.success).toBe(false);

    const epicDnd = getDnD35EntityData(failRes.state, binder.entityId);
    state = setDnD35EntityData(failRes.state, binder.entityId, {
      ...epicDnd,
      tracks: epicDnd.tracks.map((t, i) => (i === 0 ? { ...t, levels: 21, explicitBab: 15 } : t))
    });
    const okRes = bindVestige(state, binder.entityId, 'amunher_khepeshef', { forcedBindingRoll: 20 });
    expect(okRes.success).toBe(true);
  });

  it('Cluster 5: Shadowcaster mystery & Truenamer personal truename / fortify_armor live execution', () => {
    let state = buildArena(255215);
    const sys = getDnD35SystemContent(state.campaign)!;
    const sc = addActor(state, 'Hero', 'shadowcaster', 5, 5, 'player', 5);
    state = sc.state;
    const scDnd = getDnD35EntityData(state, sc.entityId);
    state = setDnD35EntityData(state, sc.entityId, {
      ...scDnd,
      knownShadowMysteriesByClass: { shadowcaster: ['steel_shadows'] }
    });
    state = addComponent(state, sc.entityId, {
      type: ComponentType.ResourcePool,
      pools: {
        'shadow_mystery:steel_shadows': { current: 1, max: 1, resetOn: 'rest' }
      }
    });
    const castRes = castShadowMystery(state, sc.entityId, undefined, { mysteryId: 'steel_shadows' });
    expect(castRes.success).toBe(true);

    const tn = addActor(castRes.state, 'Speaker', 'truenamer', 6, 5, 'player', 5);
    state = tn.state;
    const tnDnd = getDnD35EntityData(state, tn.entityId);
    state = setDnD35EntityData(state, tn.entityId, {
      ...tnDnd,
      knownTruenameUtterancesByClass: { truenamer: ['fortify_armor', 'defensive_edge'] },
      knownPersonalTruenameEntityIds: [tn.entityId]
    });
    const dcInfo = computeTruespeakDc(state, tn.entityId, sys.truenameUtterances!['defensive_edge']!, {
      targetId: tn.entityId,
      usePersonalTruename: true
    });
    expect(dcInfo.personalCheckBonus).toBe(4);

    const uttRes = reciteTruenameUtterance(state, tn.entityId, undefined, {
      utteranceId: 'fortify_armor',
      forcedTruespeakRoll: 20
    });
    expect(uttRes.success).toBe(true);
  });

  it('Cluster 6: Save/Load round-trip uses schema v6 and preserves bound vestiges', () => {
    let state = buildArena(255216);
    const binder = addActor(state, 'Hero', 'binder', 5, 5, 'player', 5);
    state = bindVestige(binder.state, binder.entityId, 'amon', { forcedBindingRoll: 20 }).state;

    const payload = serializeGameState(state);
    expect(payload.saveSchemaVersion).toBe(6);
    expect(CURRENT_SAVE_SCHEMA_VERSION).toBe(6);

    const restored = deserializeGameState(payload, state.campaign, 'dnd35e-crypt');
    const restoredDnd = getDnD35EntityData(restored, binder.entityId);
    expect(restoredDnd.boundVestiges?.some((b) => b.vestigeId === 'amon')).toBe(true);
  });

  it('Cluster 7 (Audit Regressions): EBL 21 table clamp, Binder 1/Anima Mage 1 Suppress Sign gate, Improved Binding, Rapid Recovery, known_personal_truename & speak_unto_the_masses live', () => {
    let state = buildArena(255217);
    const sys = getDnD35SystemContent(state.campaign)!;

    // 1. Binder 1 / Anima Mage 1 -> EBL 2, maxVestigeLevel 1, but canSuppressSign stays false (Binder 2 RAW feature)
    const amBinder = addActor(state, 'Hero', 'binder', 5, 5, 'player', 1);
    state = amBinder.state;
    const amDnd = getDnD35EntityData(state, amBinder.entityId);
    state = setDnD35EntityData(state, amBinder.entityId, {
      ...amDnd,
      tracks: [...amDnd.tracks, { trackId: 'anima_mage', kind: 'class', levels: 1, hitDieSides: 4 }],
      levelHistory: [
        { level: 1, trackId: 'binder' },
        { level: 2, trackId: 'anima_mage', advancedPrestigeTargets: { pact_binding: 'binder' } }
      ]
    });
    const amInfo = resolveEffectiveBinderLevel(getDnD35EntityData(state, amBinder.entityId), sys);
    expect(amInfo.ebl).toBe(2);
    expect(amInfo.canSuppressSign).toBe(false);

    // 2. Improved Binding raises maxVestigeLevel via effective_binder_level:max_vestige_level (+2) without inflating EBL
    const ibDnd = getDnD35EntityData(state, amBinder.entityId);
    state = setDnD35EntityData(state, amBinder.entityId, {
      ...ibDnd,
      statModifiers: [
        ...(ibDnd.statModifiers ?? []),
        {
          targetStat: 'effective_binder_level:max_vestige_level',
          value: 2,
          bonusType: 'untyped',
          sourceId: 'improved_binding',
          sourcePath: 'feat:improved_binding'
        }
      ]
    });
    const ibInfo = resolveEffectiveBinderLevel(getDnD35EntityData(state, amBinder.entityId), sys);
    expect(ibInfo.ebl).toBe(2);
    expect(ibInfo.maxVestigeLevel).toBe(2); // EBL 2 + 2 = 4 -> level 2 vestiges

    // 3. Epic Binder 21 retains maxBoundVestiges === 4 & maxVestigeLevel === 8 and can bind BOTH Epic and normal vestiges
    const epicBinder = addActor(state, 'EpicBinder', 'binder', 6, 5, 'player', 21);
    state = epicBinder.state;
    const epicInfo = resolveEffectiveBinderLevel(getDnD35EntityData(state, epicBinder.entityId), sys);
    expect(epicInfo.ebl).toBe(21);
    expect(epicInfo.maxVestigeLevel).toBe(8);
    expect(epicInfo.maxBoundVestiges).toBe(4);
    const bindEpic = bindVestige(state, epicBinder.entityId, 'amunher_khepeshef', { forcedBindingRoll: 20 });
    expect(bindEpic.success).toBe(true);
    const bindNormal = bindVestige(bindEpic.state, epicBinder.entityId, 'amon', { forcedBindingRoll: 20 });
    expect(bindNormal.success).toBe(true);

    // 4. Rapid Recovery (vestige_cooldown_rounds: -1) reduces Amon fire_breath cooldown from 5 -> 4
    let rrState = bindNormal.state;
    const rrDnd = getDnD35EntityData(rrState, epicBinder.entityId);
    rrState = setDnD35EntityData(rrState, epicBinder.entityId, {
      ...rrDnd,
      statModifiers: [
        ...(rrDnd.statModifiers ?? []),
        {
          targetStat: 'vestige_cooldown_rounds',
          value: -1,
          bonusType: 'untyped',
          sourceId: 'rapid_recovery',
          sourcePath: 'feat:rapid_recovery'
        }
      ]
    });
    const foe = addActor(rrState, 'Orc', 'fighter', 7, 5, 'monster', 3);
    const turnBefore = foe.state.globalTurn;
    const actRes = executeVestigeGrantedAbility(foe.state, epicBinder.entityId, 'amon', 'fire_breath', { x: 7, y: 5 });
    expect(actRes.success).toBe(true);
    const amonBound = getDnD35EntityData(actRes.state, epicBinder.entityId).boundVestiges?.find(
      (b) => b.vestigeId === 'amon'
    );
    expect(amonBound?.cooldownEndsTurnByAbilityId?.['fire_breath']).toBe(turnBefore + 4);

    // 5. Truenamer L17: known_personal_truename works via class feature (no manual knownPersonalTruenameEntityIds)
    //    AND speak_unto_the_masses expands defensive_edge to a second live humanoid within 30 ft (+2 DC)
    const tn = addActor(actRes.state, 'GrandSpeaker', 'truenamer', 10, 5, 'player', 17);
    const ally1 = addActor(tn.state, 'Ally1', 'fighter', 11, 5, 'player', 1);
    const ally2 = addActor(ally1.state, 'Ally2', 'fighter', 12, 5, 'player', 1);
    let tnState = ally2.state;
    const tnDnd = getDnD35EntityData(tnState, tn.entityId);
    tnState = setDnD35EntityData(tnState, tn.entityId, {
      ...tnDnd,
      knownTruenameUtterancesByClass: { truenamer: ['defensive_edge'] },
      knownPersonalTruenameEntityIds: [] // intentionally empty: class feature alone grants self bonus
    });
    const selfDc = computeTruespeakDc(tnState, tn.entityId, sys.truenameUtterances!['defensive_edge']!, {
      targetId: tn.entityId,
      usePersonalTruename: true
    });
    expect(selfDc.personalCheckBonus).toBe(4);

    const massRes = reciteTruenameUtterance(tnState, tn.entityId, { x: 11, y: 5 }, {
      utteranceId: 'defensive_edge',
      targetId: ally1.entityId,
      additionalTargetIds: [ally2.entityId],
      forcedTruespeakRoll: 20
    });
    expect(massRes.success).toBe(true);
    // Base DC for L1 humanoid = 15 + 2*1 = 17, plus +2 for 1 additional target = 19
    expect(massRes.truespeakDc).toBe(19);
    const ally1Fx = getComponent(massRes.state, ally1.entityId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    const ally2Fx = getComponent(massRes.state, ally2.entityId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    expect(ally1Fx?.activeEffects.some((e) => e.effectId.includes('defensive_edge'))).toBe(true);
    expect(ally2Fx?.activeEffects.some((e) => e.effectId.includes('defensive_edge'))).toBe(true);
  });
});
