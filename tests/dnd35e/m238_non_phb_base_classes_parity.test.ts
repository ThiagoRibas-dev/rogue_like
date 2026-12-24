import { describe, expect, test } from 'bun:test';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { computeLevelUpFeatSlots, isFeatAllowedInSlot } from '../../src/rulesets/dnd35e/builder/builder_feats.ts';
import { buildPostLevelUpPrerequisiteContext } from '../../src/rulesets/dnd35e/builder/builder_validation.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveActorSavingThrow } from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import {
  DND35E_FEATURE_TAG,
  DND35E_PACT_KEY,
  DND35E_TRAIT_TAG
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { exposeActorToAffliction } from '../../src/rulesets/dnd35e/afflictions/affliction_exposure.ts';
import { checkActorAfflictionImmunity } from '../../src/rulesets/dnd35e/afflictions/affliction_immunity.ts';
import { hasDnD35eActiveRuleOverride } from '../../src/rulesets/dnd35e/lifecycle_resolver.ts';
import { bindVestige } from '../../src/rulesets/dnd35e/magic/pact_magic.ts';
import { evaluatePrerequisiteAST } from '../../src/rulesets/dnd35e/prerequisites.ts';
import { aggregateProgressionChassis } from '../../src/rulesets/dnd35e/progression.ts';
import { hasActorImmunity } from '../../src/rulesets/dnd35e/semantic_tags.ts';
import { evaluateConcealmentAndSenses } from '../../src/rulesets/dnd35e/spatial/cover_senses.ts';
import { resolveDnD35eMovementModes } from '../../src/rulesets/dnd35e/spatial/dnd35e_spatial_3d.ts';
import { resolveActorEffectiveSensoryProfile } from '../../src/rulesets/dnd35e/spatial/sense_resolver.ts';
import { getDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { isEntityImmuneToDrowning } from '../../src/systems/breath.system.ts';
import { evaluateTileTraversal } from '../../src/systems/movement_displacement.ts';
import type { TileDefinition } from '../../src/types/campaign/world.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { scanDnD35eRuleset } from '../../scripts/audit-content-parity/ruleset_checks.ts';
import { buildSrcConsumerIndex } from '../../scripts/audit-content-parity/src_consumer_index.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dir, '..', '..');

function advanceClassToLevel(
  stateIn: GameState,
  entityId: EntityId,
  classId: string,
  targetTotalHd: number
): GameState {
  let state = stateIn;
  const sys = getDnD35SystemContent(state.campaign)!;
  const classDef = sys.classes[classId]!;
  while (true) {
    const dnd = getDnD35EntityData(state, entityId);
    const prevHd = aggregateProgressionChassis(dnd.tracks, 0, dnd.levelAdjustment ?? 0).totalHD;
    if (prevHd >= targetTotalHd) break;
    const nextHd = prevHd + 1;
    const curClsLvl = dnd.tracks.find((t) => t.trackId === classId)?.levels ?? 0;
    const slots = computeLevelUpFeatSlots(classDef, curClsLvl + 1, nextHd, dnd.selectedAcfs ?? []);
    const picked: string[] = [];
    for (const slot of slots) {
      const ctx = buildPostLevelUpPrerequisiteContext(
        dnd,
        { classId, hpMethod: 'average', selectedFeats: picked, addedSkillRanks: {} },
        classDef,
        sys,
        picked,
        [],
        []
      );
      const cand = Object.values(sys.feats).find((f) => {
        if (f.targetCategory || f.requiresWeaponChoice || f.requiresSkillChoice || f.requiresSpellSchoolChoice) {
          return false;
        }
        if (dnd.feats.includes(f.id) || picked.includes(f.id)) return false;
        if (!isFeatAllowedInSlot(f, slot)) return false;
        return slot.ignorePrerequisites === true || !f.prerequisites || evaluatePrerequisiteAST(f.prerequisites, ctx);
      });
      if (!cand) throw new Error(`No feat candidate for ${classId} at HD ${nextHd}`);
      picked.push(cand.id);
    }
    const res = applyLevelUpToActor(state, entityId, {
      classId,
      hpMethod: 'average',
      selectedFeats: picked,
      addedSkillRanks: {},
      ...(nextHd % 4 === 0 ? { abilityScoreIncrease: 'cha' as const } : {})
    });
    if (!res.success) {
      throw new Error(`Level up failed for ${classId} at HD ${nextHd}: ${res.error ?? 'unknown'}`);
    }
    state = res.state;
  }
  return state;
}

function buildHumanDraft(
  name: string,
  classId: string,
  opts?: {
    readonly alignment?: CharacterCreationDraft['alignment'];
    readonly cha?: number;
    readonly feats?: ReadonlyArray<string>;
  }
): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: 'human',
    classId,
    alignment: opts?.alignment ?? 'LG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 25,
    baseAbilityScores: { str: 14, dex: 12, con: 14, int: 12, wis: 12, cha: opts?.cha ?? 16 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: {},
    selectedFeats: opts?.feats ? [...opts.feats] : ['toughness', 'improved_initiative'],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
}

describe('Milestone 238 — Non-PHB Base Classes Parity', () => {
  test('Favored Soul L17 wings grant flight:good, can_fly rule override, and unimpeded chasm traversal', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const created = createLiveDnD35eActor(buildGameState(campaign), buildHumanDraft('Wings', 'favoredsoul'), {
      isPlayer: true
    });
    const state17 = advanceClassToLevel(created.state, created.entityId, 'favoredsoul', 17);
    const dag17 = evaluateDnD35eEntityDAG(state17, created.entityId)!;

    expect(dag17.selfTags).toContain('flight:good');
    expect(hasDnD35eActiveRuleOverride(state17, created.entityId, 'can_fly')).toBe(true);

    const modes17 = resolveDnD35eMovementModes(state17, created.entityId);
    expect(modes17?.fly).toBeGreaterThan(0);

    const chasmTile: TileDefinition = {
      id: 'deep_chasm',
      name: 'Deep Chasm',
      char: ' ',
      fg: '#000',
      bg: '#000',
      walkable: false,
      transparent: true,
      blocksLight: false,
      movementCost: 100,
      tags: ['chasm', 'pit']
    };
    const traversal = evaluateTileTraversal(chasmTile, modes17);
    expect(traversal.passability).toBe('unimpeded');
    expect(traversal.triggersSolidCollision).toBe(false);
  });

  test('Shadowcaster umbral sight scales to 60 ft See in Darkness, scopes nonmagical immunities, and stops breathing at L20', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const created = createLiveDnD35eActor(buildGameState(campaign), buildHumanDraft('Umbra', 'shadowcaster'), {
      isPlayer: true
    });

    const state3 = advanceClassToLevel(created.state, created.entityId, 'shadowcaster', 3);
    const senses3 = resolveActorEffectiveSensoryProfile(state3, created.entityId);
    expect(senses3.darkvisionRangeFt).toBe(30);
    expect(senses3.seeInDarkness).toBeUndefined();

    const state11 = advanceClassToLevel(state3, created.entityId, 'shadowcaster', 11);
    const senses11 = resolveActorEffectiveSensoryProfile(state11, created.entityId);
    expect(senses11.darkvisionRangeFt).toBe(60);
    expect(senses11.seeInDarkness).toBe(true);

    // Magical darkness cleared within 60 ft for Shadowcaster L11, blocked beyond 60 ft
    expect(
      evaluateConcealmentAndSenses('darkness', { x: 0, y: 0 }, { x: 12, y: 0 }, senses11, {
        isMagicalDarkness: true
      }).missChancePercent
    ).toBe(0);
    expect(
      evaluateConcealmentAndSenses('darkness', { x: 0, y: 0 }, { x: 13, y: 0 }, senses11, {
        isMagicalDarkness: true
      }).missChancePercent
    ).toBe(50);

    // Ordinary darkvision without See in Darkness cannot pierce magical darkness
    expect(
      evaluateConcealmentAndSenses(
        'darkness',
        { x: 0, y: 0 },
        { x: 4, y: 0 },
        {
          lowLightVision: false,
          darkvisionRangeFt: 60,
          blindsenseRangeFt: 0,
          blindsightRangeFt: 0,
          tremorsenseRangeFt: 0,
          scentRangeFt: 0
        },
        { isMagicalDarkness: true }
      ).missChancePercent
    ).toBe(50);

    const state15 = advanceClassToLevel(state11, created.entityId, 'shadowcaster', 15);
    const dag15 = evaluateDnD35eEntityDAG(state15, created.entityId)!;
    expect(dag15.selfTags).toContain('immune:poison:nonmagical');
    expect(dag15.selfTags).toContain('immune:disease:nonmagical');

    const nonMagPoison = exposeActorToAffliction({
      state: state15,
      targetId: created.entityId,
      afflictionId: 'arsenic',
      forcedSaveRoll: 2
    });
    expect(nonMagPoison.exposed).toBe(false);

    const sys = getDnD35SystemContent(state15.campaign)!;
    const eternalTorpor = sys.diseases['eternal_torpor_affliction']!;
    const suCheck = checkActorAfflictionImmunity({
      affliction: eternalTorpor,
      vector: 'contact',
      magicClass: 'su',
      targetImmunities: dag15.dndData.immunities ?? [],
      targetSelfTags: [...dag15.selfTags, 'alignment:evil'],
      targetAbilityScores: dag15.dndData.abilityScores,
      targetActiveEffectIds: []
    });
    expect(suCheck.immune).toBe(false);

    const state20 = advanceClassToLevel(state15, created.entityId, 'shadowcaster', 20);
    const dag20 = evaluateDnD35eEntityDAG(state20, created.entityId)!;
    expect(dag20.selfTags).toContain(DND35E_TRAIT_TAG.NoBreathe);
    expect(isEntityImmuneToDrowning(state20, created.entityId)).toBe(true);
  });

  test('Binder L19 Soul Guardian immunities activate strictly while bound to a vestige', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const created = createLiveDnD35eActor(buildGameState(campaign), buildHumanDraft('Vex', 'binder'), {
      isPlayer: true
    });
    const state19 = advanceClassToLevel(created.state, created.entityId, 'binder', 19);

    const unboundDag = evaluateDnD35eEntityDAG(state19, created.entityId)!;
    expect(unboundDag.selfTags).not.toContain(DND35E_PACT_KEY.TagBoundVestige);
    expect(hasActorImmunity(unboundDag.dndData.immunities ?? [], unboundDag.selfTags, 'fear')).toBe(false);
    expect(hasActorImmunity(unboundDag.dndData.immunities ?? [], unboundDag.selfTags, 'energy_drain')).toBe(false);
    expect(hasActorImmunity(unboundDag.dndData.immunities ?? [], unboundDag.selfTags, 'mind_affecting')).toBe(false);
    expect(unboundDag.selfTags).not.toContain('trait:slippery_mind');

    const boundRes = bindVestige(state19, created.entityId, 'naberius', { forcedBindingRoll: 20 });
    expect(boundRes.success).toBe(true);

    const boundDag = evaluateDnD35eEntityDAG(boundRes.state, created.entityId)!;
    expect(boundDag.selfTags).toContain(DND35E_PACT_KEY.TagBoundVestige);
    expect(hasActorImmunity(boundDag.dndData.immunities ?? [], boundDag.selfTags, 'fear')).toBe(true);
    expect(hasActorImmunity(boundDag.dndData.immunities ?? [], boundDag.selfTags, 'energy_drain')).toBe(true);
    expect(hasActorImmunity(boundDag.dndData.immunities ?? [], boundDag.selfTags, 'mind_affecting')).toBe(true);
    expect(boundDag.selfTags).toContain('trait:slippery_mind');
    expect(boundDag.selfTags).toContain('feature:slippery_mind');
  });

  test('Beguiler trapfinding, Soulborn timeless body, and Incarnate true incarnation project live', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');

    const beguiler = createLiveDnD35eActor(buildGameState(campaign), buildHumanDraft('Lia', 'beguiler'), {
      isPlayer: true
    });
    const begDag = evaluateDnD35eEntityDAG(beguiler.state, beguiler.entityId)!;
    expect(begDag.selfTags).toContain('trait:trapfinding');

    const soulborn = createLiveDnD35eActor(buildGameState(campaign), buildHumanDraft('Thane', 'soulborn'), {
      isPlayer: true
    });
    const sb20 = advanceClassToLevel(soulborn.state, soulborn.entityId, 'soulborn', 20);
    expect(hasDnD35eActiveRuleOverride(sb20, soulborn.entityId, 'freeze_aging_penalties')).toBe(true);
    expect(hasDnD35eActiveRuleOverride(sb20, soulborn.entityId, 'immune_magical_aging')).toBe(true);

    const incarnate = createLiveDnD35eActor(
      buildGameState(campaign),
      buildHumanDraft('Auri', 'incarnate', { alignment: 'NG' }),
      { isPlayer: true }
    );
    const inc20 = advanceClassToLevel(incarnate.state, incarnate.entityId, 'incarnate', 20);
    const incDag = evaluateDnD35eEntityDAG(inc20, incarnate.entityId)!;
    expect(incDag.selfTags).toContain('type:outsider');
    expect(incDag.selfTags).toContain('subtype:native');
  });

  test('Crusader Indomitable Soul grants CHA to Will alone and is suppressed by Paladin Divine Grace', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const solo = createLiveDnD35eActor(buildGameState(campaign), buildHumanDraft('Valen', 'crusader', { cha: 16 }), {
      isPlayer: true
    });
    const soloC2 = advanceClassToLevel(solo.state, solo.entityId, 'crusader', 2);
    const soloDag = evaluateDnD35eEntityDAG(soloC2, solo.entityId)!;
    const soloSave = resolveActorSavingThrow({
      state: soloC2,
      entityId: solo.entityId,
      saveType: 'will',
      saveModifier: soloDag.dagResult.saves.will,
      dc: 10,
      forcedNaturalRoll: 10
    });
    // Base Will 0 + WIS +1 + Indomitable Soul CHA +3 + roll 10 = 14
    expect(soloDag.dagResult.saves.will).toBe(4);
    expect(soloSave.total).toBe(14);

    // Real Paladin 2 / Crusader 2 multiclass: Paladin Divine Grace emits feature:divine_grace and suppresses Indomitable Soul
    const mc = createLiveDnD35eActor(buildGameState(campaign), buildHumanDraft('Galahad', 'paladin', { cha: 16 }), {
      isPlayer: true
    });
    const mcP2 = advanceClassToLevel(mc.state, mc.entityId, 'paladin', 2);
    const mcP2Dag = evaluateDnD35eEntityDAG(mcP2, mc.entityId)!;
    expect(mcP2Dag.selfTags).toContain(DND35E_FEATURE_TAG.DivineGrace);

    const mcP2C2 = advanceClassToLevel(mcP2, mc.entityId, 'crusader', 4);
    const mcDag = evaluateDnD35eEntityDAG(mcP2C2, mc.entityId)!;
    expect(mcDag.selfTags).toContain(DND35E_FEATURE_TAG.DivineGrace);
    const indomitableMods = mcDag.statModifiers.filter((m) => m.sourceId === 'indomitable_soul_will');
    expect(indomitableMods.length).toBeLessThanOrEqual(1);

    const mcSave = resolveActorSavingThrow({
      state: mcP2C2,
      entityId: mc.entityId,
      saveType: 'will',
      saveModifier: mcDag.dagResult.saves.will,
      dc: 10,
      forcedNaturalRoll: 10
    });
    // Base Will 0 (Pal2=0, Cru2=0) + WIS +1 + Divine Grace CHA +3 (16+1=17 at HD4 -> +3) + roll 10 = 14 (NOT 17!)
    expect(mcDag.dagResult.saves.will).toBe(4);
    expect(mcSave.total).toBe(14);
  });

  test('Warblade Weapon Aptitude counts as Fighter level -2 and M238 resolved findings stay clean', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const wb = createLiveDnD35eActor(buildGameState(campaign), buildHumanDraft('Tordek', 'warblade'), {
      isPlayer: true
    });
    const wb6 = advanceClassToLevel(wb.state, wb.entityId, 'warblade', 6);
    const sys = getDnD35SystemContent(wb6.campaign)!;
    const wbDnd = getDnD35EntityData(wb6, wb.entityId);
    const wbPrereqCtx = buildPostLevelUpPrerequisiteContext(
      wbDnd,
      { classId: 'warblade', hpMethod: 'average', selectedFeats: [], addedSkillRanks: {} },
      sys.classes['warblade']!,
      sys,
      [],
      [],
      []
    );
    // Simulates advancing to Warblade 7 -> Fighter effective level 7 - 2 = 5
    expect(wbPrereqCtx.classLevels['fighter']).toBe(5);

    const consumerIndex = buildSrcConsumerIndex(REPO_ROOT);
    const scan = scanDnD35eRuleset(REPO_ROOT, consumerIndex);
    const resolvedChecks: ReadonlyArray<readonly [string, string | undefined]> = [
      ['favoredsoul', 'favored_soul_wings'],
      ['shadowcaster', 'umbral_sight_60'],
      ['shadowcaster', 'sustaining_shadow_3'],
      ['shadowcaster', 'sustaining_shadow_4'],
      ['beguiler', 'trapfinding'],
      ['soulborn', 'timeless_body'],
      ['incarnate', 'true_incarnation'],
      ['crusader', 'steely_resolve'],
      ['soulknife', 'mind_blade_enhancement_1']
    ];
    for (const [entryId, subKey] of resolvedChecks) {
      const hits = scan.findings.filter(
        (f) => f.registry === 'classes' && f.entryId === entryId && (subKey === undefined || f.subKey === subKey)
      );
      expect(hits).toEqual([]);
    }
  });
});
