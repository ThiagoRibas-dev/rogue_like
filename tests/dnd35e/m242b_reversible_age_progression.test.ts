/**
 * @file Authentic live-pipeline integration tests for Milestone 242b —
 * Unified Reversible Age/Size Progression (Stepwise Diffs + Carry-Forward + Horizon 3 ageYearsDelta/ageStageOffset),
 * PC-NPC Horizon 1 symmetry, LifeCycle initialization, Frightful Presence source-threat flee, and fixed climb speed.
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, createEntity, getComponent, removeEntity } from '../../src/core/ecs/ecs_core.ts';
import { updateSpatialIndex } from '../../src/core/ecs/ecs_spatial.ts';
import { initRNG } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { onDnD35eEntitySpawned } from '../../src/rulesets/dnd35e/cartridge/dnd35e_spawn_hydrator.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import {
  collectActorProximityAuras,
  evaluateProximityAuras
} from '../../src/rulesets/dnd35e/combat/proximity_aura_resolver.ts';
import { foldProgressionTierSnapshot } from '../../src/rulesets/dnd35e/families/progression_tier_projection.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { getDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { processAITurn } from '../../src/systems/ai.system.ts';
import { buildAnatomyEquipmentSlots } from '../../src/systems/inventory.system.ts';
import { collectActiveLifeStageEffects } from '../../src/systems/lifecycle/age_stage.system.ts';
import { applyStatusEffect, removeStatusEffect } from '../../src/systems/status-effect.system.ts';
import { resolveActorConditionSemantics } from '../../src/systems/status/status_condition_semantics.ts';
import {
  ComponentType,
  type LifeCycleComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildArena(seed: number = 242200, width: number = 50, height: number = 50): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  const withFactions = {
    ...campaign,
    factions: {
      ...campaign.factions,
      monsters: { player: 'hostile', monster: 'neutral', monsters: 'neutral' },
      monster: { ...(campaign.factions['monster'] ?? {}), player: 'hostile' },
      player: { ...(campaign.factions['player'] ?? {}), monster: 'hostile', monsters: 'hostile' }
    }
  };
  return buildOpenArenaState(withFactions, { width, height, playerX: 5, playerY: 5 }).state;
}

function spawnNpcByArchetype(
  stateIn: GameState,
  opts: {
    readonly archetypeId: string;
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly factionId?: string | undefined;
    readonly isPlayer?: boolean | undefined;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  let state: GameState = { ...stateIn, engineMode: EngineMode.TurnBased };
  const templateId = `m242b_tpl_${opts.archetypeId}`;
  state = {
    ...state,
    campaign: {
      ...state.campaign,
      entities: {
        ...state.campaign.entities,
        [templateId]: {
          id: templateId,
          name: opts.name,
          glyph: 'D',
          color: '#ef4444',
          archetypeId: opts.archetypeId
        }
      }
    }
  };
  if (opts.isPlayer) {
    const existing = state.entities.find((e) => getComponent(state, e, ComponentType.Player) !== undefined);
    if (existing !== undefined) state = removeEntity(state, existing);
  }
  const [s1, entityId] = createEntity(state);
  state = s1;
  if (opts.isPlayer) {
    state = addComponent(state, entityId, { type: ComponentType.Player });
  }
  state = addComponent(state, entityId, { type: ComponentType.Template, templateId });
  state = addComponent(state, entityId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, entityId, { type: ComponentType.Identity, name: opts.name, mannerisms: [] });
  state = addComponent(state, entityId, { type: ComponentType.Name, name: opts.name, description: opts.name });
  state = addComponent(state, entityId, { type: ComponentType.Position, x: opts.x, y: opts.y, z: 0 });
  state = addComponent(state, entityId, { type: ComponentType.Faction, factionId: opts.factionId ?? 'monsters' });
  if ((opts.factionId ?? 'monsters') === 'monsters') {
    state = addComponent(state, entityId, { type: ComponentType.Attitude, attitude: 'hostile' });
  }
  state = addComponent(state, entityId, {
    type: ComponentType.Fighter,
    hp: 100,
    maxHp: 100,
    attack: 5,
    defense: 10,
    level: 1,
    xp: 0,
    xpGiven: 0
  });
  state = addComponent(state, entityId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  state = addComponent(state, entityId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('quadruped')
  });
  state = addComponent(state, entityId, { type: ComponentType.StatusEffects, activeEffects: [] });
  state = onDnD35eEntitySpawned(state, entityId);
  state = updateSpatialIndex(state);
  return { state, entityId };
}

function makeDraft(raceId: string, overrides?: Partial<CharacterCreationDraft>): CharacterCreationDraft {
  return {
    characterName: `PC_${raceId}`,
    raceId,
    classId: 'fighter',
    alignment: 'TN',
    abilityMethod: 'point_buy',
    pointBuyBudget: 28,
    baseAbilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: {},
    selectedFeats: [],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: [],
    ...overrides
  };
}

describe('Milestone 242b — Unified Reversible Age/Size Progression (Live Pipeline)', () => {
  it('stores immutable Tier 0 base scores and NA for both PC and NPC dragons (Horizon 1 parity)', () => {
    let state = buildArena(242201);
    const sys = getDnD35SystemContent(state.campaign)!;
    const redRace = sys.races['dragon_red']!;
    const redAdultFolded = foldProgressionTierSnapshot(redRace, 'adult')!;

    // Spawn NPC Adult Red Dragon
    const npc = spawnNpcByArchetype(state, { archetypeId: 'dragon_red_adult', name: 'AdultRed', x: 15, y: 15 });
    state = npc.state;
    const npcDnd = getDnD35EntityData(state, npc.entityId);
    // Base stored on DnD35EntityData is Tier 0 (Wyrmling: Str 17, Wis 11, NA 6)
    expect(npcDnd.abilityScores.str.base).toBe(17);
    expect(npcDnd.abilityScores.wis.base).toBe(11);
    expect(npcDnd.naturalArmorBonus).toBe(6);
    // Live DAG projects Adult deltas (Str 33, Wis 19, NA 21)
    const npcDag = evaluateDnD35eEntityDAG(state, npc.entityId)!;
    expect(npcDag.dagResult.effectiveAbilities.str.base).toBe(33);
    expect(npcDag.dagResult.effectiveAbilities.wis.base).toBe(19);
    expect(npcDag.dagResult.naturalArmorBreakdown.total).toBe(21);
    expect(redAdultFolded.abilityDeltaFromBase.wis).toBe(8);

    // Create PC Red Dragon starting at Adult tier with base 10 point-buy array
    const pc = createLiveDnD35eActor(state, makeDraft('dragon_red', { dragonAgeCategoryId: 'adult' }), {
      factionId: 'player',
      isPlayer: true,
      x: 5,
      y: 5
    });
    state = pc.state;
    const pcDnd = getDnD35EntityData(state, pc.entityId);
    expect(pcDnd.abilityScores.str.base).toBe(17); // Tier 0 base only (10 + 7), NOT 10 + 7 + 16
    expect(pcDnd.naturalArmorBonus).toBe(6); // Tier 0 base only, NOT 21
    const pcDag = evaluateDnD35eEntityDAG(state, pc.entityId)!;
    expect(pcDag.dagResult.effectiveAbilities.str.base).toBe(33);
    expect(pcDag.dagResult.naturalArmorBreakdown.total).toBe(21);

    // LifeCycle initialization matches ageCategoryId (NOT hardcoded young_adult)
    const npcLc = getComponent(state, npc.entityId, ComponentType.LifeCycle) as LifeCycleComponent;
    expect(npcLc.stageTableId).toBe('dragon_external');
    expect(npcLc.currentStageId).toBe('adult');
  });

  it('reversibly shifts an Adult Red Dragon down to Very Young and back with zero loss, preserving levelHistory and supporting save/load mid-shift', () => {
    let state = buildArena(242202);
    const sys = getDnD35SystemContent(state.campaign)!;
    const adult = spawnNpcByArchetype(state, { archetypeId: 'dragon_red_adult', name: 'RedShift', x: 20, y: 20 });
    state = adult.state;
    const dndBefore = structuredClone(getDnD35EntityData(state, adult.entityId));
    const dagBefore = evaluateDnD35eEntityDAG(state, adult.entityId)!;
    expect(dagBefore.dagResult.effectiveSize).toBe('huge');
    expect(dagBefore.dndData.spellResistance).toBe(21);
    expect(dagBefore.dndData.damageReduction?.amount).toBe(5);
    expect(
      collectActorProximityAuras(state, adult.entityId, dagBefore.dndData, dagBefore.selfTags, sys).some(
        (a) => a.descriptor.auraId === 'frightful_presence'
      )
    ).toBe(true);

    // Apply reversible magical de-aging (-4 tiers: adult -> very_young)
    state = applyStatusEffect(state, adult.entityId, 'temporal_youth', 10, undefined, undefined, {
      displayName: 'Temporal Youth',
      ageStageOffset: -4,
      polarity: 'debuff'
    });

    const dagShifted = evaluateDnD35eEntityDAG(state, adult.entityId)!;
    expect(dagShifted.dndData.ageCategoryId).toBe('very_young');
    expect(dagShifted.dagResult.effectiveSize).toBe('large');
    expect(dagShifted.dagResult.effectiveAbilities.str.base).toBe(21); // Very Young SRD Str
    expect(dagShifted.dagResult.naturalArmorBreakdown.total).toBe(9); // Very Young SRD NA
    expect(dagShifted.dndData.spellResistance).toBeUndefined(); // No SR at Very Young!
    expect(dagShifted.dndData.damageReduction).toBeUndefined(); // No DR at Very Young!
    expect(
      collectActorProximityAuras(state, adult.entityId, dagShifted.dndData, dagShifted.selfTags, sys).some(
        (a) => a.descriptor.auraId === 'frightful_presence'
      )
    ).toBe(false);
    // Underlying Horizon 1 base stats & HD are untouched
    expect(getDnD35EntityData(state, adult.entityId).abilityScores.str.base).toBe(17);
    expect(getDnD35EntityData(state, adult.entityId).tracks[0]?.levels).toBe(22);

    // Save & load round-trip mid-shift preserves shifted projection
    const restored = deserializeGameState(
      JSON.parse(JSON.stringify(serializeGameState(state))),
      state.campaign,
      state.campaignId
    );
    expect(evaluateDnD35eEntityDAG(restored, adult.entityId)!.dndData.ageCategoryId).toBe('very_young');

    // Expire / dispel the effect -> byte-identical DnD35EntityData & exact Adult stats restored
    const restoredAfter = removeStatusEffect(restored, adult.entityId, 'temporal_youth');
    expect(getDnD35EntityData(restoredAfter, adult.entityId)).toEqual(dndBefore);
    const dagRestored = evaluateDnD35eEntityDAG(restoredAfter, adult.entityId)!;
    expect(dagRestored.dndData.ageCategoryId).toBe('adult');
    expect(dagRestored.dagResult.effectiveSize).toBe('huge');
    expect(dagRestored.dagResult.effectiveAbilities.str.base).toBe(33);
    expect(dagRestored.dndData.spellResistance).toBe(21);
    expect(dagRestored.dndData.damageReduction?.amount).toBe(5);
    expect(
      collectActorProximityAuras(restoredAfter, adult.entityId, dagRestored.dndData, dagRestored.selfTags, sys).some(
        (a) => a.descriptor.auraId === 'frightful_presence'
      )
    ).toBe(true);

    // Clamping: Wyrmling -10 stays wyrmling, Great Wyrm +10 stays great_wyrm
    state = applyStatusEffect(state, adult.entityId, 'extreme_youth', 5, undefined, undefined, {
      ageStageOffset: -20
    });
    expect(evaluateDnD35eEntityDAG(state, adult.entityId)!.dndData.ageCategoryId).toBe('wyrmling');
    state = removeStatusEffect(state, adult.entityId, 'extreme_youth');
    state = applyStatusEffect(state, adult.entityId, 'extreme_age', 5, undefined, undefined, {
      ageStageOffset: 20
    });
    expect(evaluateDnD35eEntityDAG(state, adult.entityId)!.dndData.ageCategoryId).toBe('great_wyrm');
  });

  it('supports reversible ageStageOffset on Elementals (ageless table), ageYearsDelta on Humanoids, and Wyvern stage table', () => {
    let state = buildArena(242203);

    // 1. Small Fire Elemental gets ageless stage table and reversible +2 shift -> Large
    const elem = spawnNpcByArchetype(state, { archetypeId: 'elemental_fire_small', name: 'FireS', x: 10, y: 10 });
    state = elem.state;
    const elemLc = getComponent(state, elem.entityId, ComponentType.LifeCycle) as LifeCycleComponent;
    expect(elemLc.stageTableId).toBe('ageless');
    const elemSmallStr = evaluateDnD35eEntityDAG(state, elem.entityId)!.dagResult.effectiveAbilities.str.base!;
    state = applyStatusEffect(state, elem.entityId, 'grow_elem', 5, undefined, undefined, { ageStageOffset: 2 });
    const elemLargeDag = evaluateDnD35eEntityDAG(state, elem.entityId)!;
    expect(elemLargeDag.dndData.ageCategoryId).toBe('large');
    expect(elemLargeDag.dagResult.effectiveSize).toBe('large');
    expect(elemLargeDag.dagResult.effectiveAbilities.str.base!).toBeGreaterThan(elemSmallStr);
    state = removeStatusEffect(state, elem.entityId, 'grow_elem');
    expect(evaluateDnD35eEntityDAG(state, elem.entityId)!.dagResult.effectiveAbilities.str.base!).toBe(elemSmallStr);

    // 2. Humanoid ageYearsDelta applies PHB aging penalties non-destructively without changing birthTurn
    const human = createLiveDnD35eActor(state, makeDraft('human'), { factionId: 'player', x: 5, y: 5 });
    state = human.state;
    const humanLcBefore = getComponent(state, human.entityId, ComponentType.LifeCycle) as LifeCycleComponent;
    const strBefore = evaluateDnD35eEntityDAG(state, human.entityId)!.dagResult.effectiveAbilities.str.base!;
    state = applyStatusEffect(state, human.entityId, 'ghost_aging', 10, undefined, undefined, { ageYearsDelta: 45 });
    const proj = collectActiveLifeStageEffects(state, human.entityId)!;
    expect(proj.stageId).toBe('old');
    expect((getComponent(state, human.entityId, ComponentType.LifeCycle) as LifeCycleComponent).birthTurn).toBe(
      humanLcBefore.birthTurn
    );
    expect(evaluateDnD35eEntityDAG(state, human.entityId)!.dagResult.effectiveAbilities.str.base!).toBe(strBefore - 3);
    state = removeStatusEffect(state, human.entityId, 'ghost_aging');
    expect(evaluateDnD35eEntityDAG(state, human.entityId)!.dagResult.effectiveAbilities.str.base!).toBe(strBefore);

    // 3. Wyvern uses its own stage table
    const wyv = spawnNpcByArchetype(state, { archetypeId: 'wyvern', name: 'Wyv', x: 20, y: 10 });
    state = wyv.state;
    const wyvLc = getComponent(state, wyv.entityId, ComponentType.LifeCycle) as LifeCycleComponent;
    expect(wyvLc.stageTableId).toBe('wyvern');
  });

  it('tracks forcedFleeSourceEntityId for Frightful Presence panicked targets and grants flat 20-ft climb from spider_climb', () => {
    let state = buildArena(242204);

    // Frightful Presence panicked low-HD victim flees away from the DRAGON (x=10), NOT closer decoy ally (x=17)
    const dragon = spawnNpcByArchetype(state, {
      archetypeId: 'dragon_red_adult',
      name: 'FearDragon',
      x: 10,
      y: 25,
      factionId: 'monsters'
    });
    state = dragon.state;
    const victim = createLiveDnD35eActor(state, makeDraft('human'), {
      factionId: 'player',
      isPlayer: true,
      x: 15,
      y: 25
    });
    state = victim.state;
    state = addComponent(state, victim.entityId, { type: ComponentType.AI, profileId: 'default' });
    const decoy = spawnNpcByArchetype(state, {
      archetypeId: 'goblin',
      name: 'CloserDecoy',
      x: 17,
      y: 25,
      factionId: 'monsters'
    });
    state = decoy.state;

    state = evaluateProximityAuras(state, dragon.entityId, { forcedSaveRoll: 1 });
    const victimStatuses = getComponent(state, victim.entityId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const fpEff = victimStatuses.activeEffects.find((e) => e.effectId === 'frightful_presence');
    expect(fpEff?.linkedConditionId).toBe('panicked');
    expect(fpEff?.grantedTags).toContain('condition:forced_flee');

    const sem = resolveActorConditionSemantics(state, victim.entityId);
    expect(sem.causesForcedFlee).toBe(true);
    expect(sem.forcedFleeSourceEntityId).toBe(dragon.entityId);

    const aiRes = processAITurn(state, victim.entityId);
    expect(aiRes.intent?.type).toBe(IntentType.Move);
    if (aiRes.intent?.type === IntentType.Move) {
      const pos = getComponent(state, victim.entityId, ComponentType.Position) as PositionComponent;
      const beforeDist = Math.hypot(pos.x - 10, pos.y - 25);
      const afterDist = Math.hypot(pos.x + aiRes.intent.dx - 10, pos.y + aiRes.intent.dy - 25);
      expect(afterDist).toBeGreaterThan(beforeDist);
    }

    // Flat 20-ft climb speed from spider_climb (even on a 60-ft land speed Gold Dragon!)
    const gold = spawnNpcByArchetype(state, {
      archetypeId: 'dragon_gold_great_wyrm',
      name: 'GoldClimber',
      x: 30,
      y: 30,
      factionId: 'player'
    });
    state = gold.state;
    const castRes = executeDnD35eSpellCast(state, gold.entityId, { x: 30, y: 30 }, {
      classId: 'sorcerer',
      spellId: 'spider_climb',
      isSpellLikeAbility: true,
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 20
    });
    expect(castRes.success).toBe(true);
    const goldDag = evaluateDnD35eEntityDAG(castRes.state, gold.entityId)!;
    expect(goldDag.dagResult.derivedMovementSpeedsFt?.climb).toBe(20);
  });
});
