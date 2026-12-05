import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { BOND_ROLE_TAG_KIN } from '../../src/constants/social.constants.ts';
import { DEED_TAG } from '../../src/constants/social.constants.ts';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { createDefaultMemoryComponent } from '../../src/core/ecs/ecs_display.ts';
import { clearInputQueue } from '../../src/core/input_queue.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveTypedModifiersWithBreakdown } from '../../src/rulesets/dnd35e/modifiers/stacking_engine.ts';
import { getDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { processDeathSystem } from '../../src/systems/death.system.ts';
import { getDeceasedActorRecord, restoreDeceasedActorToWorld } from '../../src/systems/deceased_archive.system.ts';
import { atoneInvariantTrack, isInvariantTrackActive } from '../../src/systems/invariant_track.system.ts';
import { evaluateWitnessedDeed } from '../../src/systems/reputation.system.ts';
import { addOrUpdateSocialBond, getDirectedSocialEdge } from '../../src/systems/social/social_graph.system.ts';
import { applyStatusEffect } from '../../src/systems/status-effect.system.ts';
import {
  ComponentType,
  type CorpseComponent,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import { initRNG } from '../../src/core/rng.ts';
import { createLiveDnD35eActor, levelUpActorTo } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, DEFAULT_TEST_RNG_SEED, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function getExaltedAcBonus(state: Parameters<typeof evaluateDnD35eEntityDAG>[0], entityId: number): number {
  const evaluated = evaluateDnD35eEntityDAG(state, entityId);
  if (!evaluated) return 0;
  return resolveTypedModifiersWithBreakdown(evaluated.statModifiers, 'ac', {
    selfTags: evaluated.selfTags
  })
    .activeModifiers.filter((m) => m.bonusType === 'exalted')
    .reduce((sum, m) => sum + m.value, 0);
}

describe('Cross-Concern Integration — D&D 3.5e Vow Revocation, Deceased Archive, Resurrection & Social Continuity', () => {
  const cachedCampaign = loadCampaignFromDisk('dnd35e-crypt');

  beforeEach(() => {
    initRNG(DEFAULT_TEST_RNG_SEED);
    clearInputQueue();
  });

  afterEach(() => {
    clearInputQueue();
  });

  test('lethal deed breaks Vow of Peace in live DAG, companion dies to deceasedActors archive, atonement restores vow AC & resurrection preserves exact EntityId and bonds', () => {
    const arena = buildOpenArenaState(cachedCampaign, {
      width: 16,
      height: 16,
      playerX: 4,
      playerY: 5
    });

    const heroCreated = createLiveDnD35eActor(
      arena.state,
      {
        characterName: 'Brother Kell',
        raceId: 'human',
        classId: 'monk',
        alignment: 'LG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 32,
        baseAbilityScores: { str: 14, dex: 12, con: 14, int: 12, wis: 16, cha: 12 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { concentration: 4, diplomacy: 4, sense_motive: 4, spot: 4 },
        selectedFeats: ['sacred_vow', 'vow_of_nonviolence'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: true, x: 4, y: 5 }
    );
    let state = levelUpActorTo(heroCreated.state, heroCreated.entityId, 'monk', 3, {
      featOverridesByHd: { 3: 'vow_of_peace' },
      skillPointTarget: 'concentration'
    });
    const heroId = heroCreated.entityId;
    state = addComponent(state, heroId, createDefaultMemoryComponent());

    // Verify Vow of Peace is active and grants +2 exalted AC in live DAG
    expect(isInvariantTrackActive(state, heroId, 'vow_of_peace')).toBe(true);
    expect(getExaltedAcBonus(state, heroId)).toBe(2);

    // Build a live bonded sibling companion + living bystander witness/victim
    const compCreated = createLiveDnD35eActor(
      state,
      {
        characterName: 'Seren Kell',
        raceId: 'human',
        classId: 'fighter',
        alignment: 'NG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 28,
        baseAbilityScores: { str: 15, dex: 12, con: 14, int: 10, wis: 12, cha: 10 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { climb: 4 },
        selectedFeats: ['toughness', 'dodge'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: false, factionId: 'player', x: 5, y: 5 }
    );
    state = compCreated.state;
    const companionId = compCreated.entityId;
    state = addComponent(state, companionId, createDefaultMemoryComponent());
    state = addComponent(state, companionId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'pelor',
      favorScore: 25,
      penanceDebt: 0,
      taboosViolated: []
    });
    state = addOrUpdateSocialBond(state, heroId, companionId, {
      bondKind: 'sibling',
      strength: 95,
      roleTags: [BOND_ROLE_TAG_KIN]
    });

    const victimCreated = createLiveDnD35eActor(
      state,
      {
        characterName: 'Brigand Captain',
        raceId: 'human',
        classId: 'fighter',
        alignment: 'NE',
        abilityMethod: 'point_buy',
        pointBuyBudget: 25,
        baseAbilityScores: { str: 14, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { intimidate: 4 },
        selectedFeats: ['power_attack', 'cleave'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: false, factionId: 'monsters', x: 6, y: 5 }
    );
    state = victimCreated.state;
    const victimId = victimCreated.entityId;

    // 1. Witnessed lethal deed violates Vow of Peace -> revokes exalted AC bonus in live DAG
    const deedRes = evaluateWitnessedDeed(state, {
      actorId: heroId,
      targetEntityId: victimId,
      targetFactionId: 'monsters',
      deedTags: [DEED_TAG.Murder],
      severity: 70,
      polarity: 'negative',
      isKill: true,
      explicitWitnessIds: [companionId]
    });
    state = deedRes.state;
    expect(isInvariantTrackActive(state, heroId, 'vow_of_peace')).toBe(false);
    expect(getExaltedAcBonus(state, heroId)).toBe(0);

    // 2. Apply transient paralysis status to companion before death -> processDeathSystem archives cleanly
    state = applyStatusEffect(state, companionId, 'paralyzed', 4, victimId);
    state = addComponent(state, companionId, {
      type: ComponentType.Death,
      causeOfDeath: 'fell defending Brother Kell',
      killerId: victimId
    });
    state = processDeathSystem(state);

    expect(state.entities.includes(companionId)).toBe(false);
    const archivedCompanion = getDeceasedActorRecord(state, companionId);
    expect(archivedCompanion).toBeDefined();
    expect(archivedCompanion?.resurrectable).toBe(true);
    expect(archivedCompanion?.afterlifeDestinationId).toBe('deity:pelor');

    const corpseExists = state.entities.some(
      (id) => (getComponent(state, id, ComponentType.Corpse) as CorpseComponent | undefined)?.sourceEntityId === companionId
    );
    expect(corpseExists).toBe(true);
    expect(getDirectedSocialEdge(state, heroId, companionId)?.targetMemorial).toBeDefined();

    // 3. Atonement restores Vow of Peace & exalted AC bonus in live DAG
    const atoneRes = atoneInvariantTrack(state, heroId, 'vow_of_peace');
    expect(atoneRes.restored).toBe(true);
    state = atoneRes.state;
    expect(isInvariantTrackActive(state, heroId, 'vow_of_peace')).toBe(true);
    expect(getExaltedAcBonus(state, heroId)).toBe(2);

    // 4. Resurrection restores companion onto exact original EntityId with clean StatusEffects and intact sibling bond
    const reviveRes = restoreDeceasedActorToWorld(state, companionId, { x: 6, y: 6, z: 0 }, { removeCorpse: true });
    expect(reviveRes.restored).toBe(true);
    state = reviveRes.state;

    expect(state.entities).toContain(companionId);
    expect(getDeceasedActorRecord(state, companionId)).toBeUndefined();
    const restoredEdge = getDirectedSocialEdge(state, heroId, companionId);
    expect(restoredEdge?.targetMemorial).toBeUndefined();
    expect(restoredEdge?.bonds.some((b) => b.bondKind === 'sibling')).toBe(true);

    const restoredPos = getComponent(state, companionId, ComponentType.Position) as PositionComponent | undefined;
    expect(restoredPos?.x).toBe(6);
    expect(restoredPos?.y).toBe(6);
    const restoredFighter = getComponent(state, companionId, ComponentType.Fighter) as FighterComponent | undefined;
    expect((restoredFighter?.hp ?? 0) > 0).toBe(true);
    const restoredStatuses = getComponent(state, companionId, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect(restoredStatuses?.activeEffects.length ?? 0).toBe(0);
    expect(getDnD35EntityData(state, companionId).alignment).toBe('NG');
  });
});
