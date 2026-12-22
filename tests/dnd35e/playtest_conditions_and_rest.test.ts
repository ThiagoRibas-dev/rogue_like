import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from '../../src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts';
import {
  evaluateDnD35eActorDownedState,
  evaluateDnD35eActorStabilizationTick,
  resolveDnD35eNegativeHpProfile,
  syncDnD35eVitalityAfterHpChange
} from '../../src/rulesets/dnd35e/cartridge/dnd35e_downed_state.ts';
import { onDnD35eActorTurnStart } from '../../src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { resolveNaturalWeaponOnHitRiders } from '../../src/rulesets/dnd35e/combat/combat_exchange_phases.ts';
import { applyDnD35eHealingToActor } from '../../src/rulesets/dnd35e/combat/maneuver_healing.ts';
import {
  DND35E_MANEUVER_KEY
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { getRuleset } from '../../src/rulesets/registry.ts';
import { evaluateActorRestSafety, spawnCampAmbushPatrol } from '../../src/systems/rest.system.ts';
import { applyStatusEffect } from '../../src/systems/status/status_apply.ts';
import {
  resolveActorConditionSemantics,
  shouldSkipTurn
} from '../../src/systems/status/status_condition_semantics.ts';
import { processStatusEffectsTick } from '../../src/systems/status/status_tick.ts';
import { isActorCollapsedOrDead } from '../../src/systems/world_time_skip.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import type { GameState } from '../../src/types/game-state.types.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

function makeHeroDraft(selectedFeats: ReadonlyArray<string> = ['toughness']): CharacterCreationDraft {
  return {
    characterName: 'Valen',
    raceId: 'human',
    classId: 'fighter',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 14, dex: 12, con: 14, int: 10, wis: 12, cha: 10 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { spot: 2 },
    selectedFeats: [...selectedFeats],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
}

describe('Playtest Stabilization — Timed Riders, Condition Blocking, Flat-Footed Expiry, Negative-HP & Rest', () => {
  test('Ghoul onHitRider applies timed paralysis with source summary, blocks movement/turn, and expires cleanly', () => {
    initRNG(8101);
    const { state: s0 } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5 });
    const { state: s1, entityId: heroId } = createLiveDnD35eActor(s0, makeHeroDraft(['toughness']), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    const { state: s2, entityId: ghoulId } = createLiveDnD35eActor(
      s1,
      {
        ...makeHeroDraft([]),
        characterName: 'Crypt Ghoul',
        raceId: 'ghoul',
        classId: 'fighter'
      },
      { isPlayer: false, factionId: 'monsters', x: 6, y: 5 }
    );

    const ghoulRace = sys.races['ghoul']!;
    const clawWithRider = ghoulRace.naturalWeapons?.find((w) => (w.riders?.length ?? 0) > 0);
    expect(clawWithRider).toBeDefined();
    expect(clawWithRider!.riders!.some((r) => r.durationDice === '1d4+1')).toBe(true);

    const attackerDag = evaluateDnD35eEntityDAG(s2, ghoulId)!;
    const defenderDag = evaluateDnD35eEntityDAG(s2, heroId)!;

    const afterHit = resolveNaturalWeaponOnHitRiders({
      state: s2,
      attackerId: ghoulId,
      defenderId: heroId,
      onHitRiders: clawWithRider!.riders!,
      rawPhysicalDamage: 5,
      weaponDamageType: 'slashing',
      bypassTags: [],
      attackerData: attackerDag.dndData,
      defenderData: defenderDag.dndData,
      attackerSelfTags: attackerDag.selfTags,
      attackerEval: attackerDag,
      defenderEval: defenderDag,
      forcedRiderSaveRoll: 1
    });

    const dndAfter = getDnD35EntityData(afterHit, heroId);
    expect(dndAfter.conditions).toContain('paralyzed');

    const statusComp = getComponent(afterHit, heroId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const paralysisEffect = statusComp.activeEffects.find((e) => e.linkedConditionId === 'paralyzed');
    expect(paralysisEffect).toBeDefined();
    expect(paralysisEffect!.duration).toBeGreaterThanOrEqual(2);
    expect(paralysisEffect!.duration).toBeLessThanOrEqual(5);

    // Condition semantics must block movement & actions while paralyzed.
    const semantics = resolveActorConditionSemantics(afterHit, heroId);
    expect(semantics.blocksMovement).toBe(true);
    expect(semantics.blocksActions).toBe(true);
    expect(shouldSkipTurn(afterHit, heroId)).toBe(true);

    // Tick down the timed status until expiry and confirm 'paralyzed' is removed cleanly.
    let ticked = afterHit;
    const remaining = paralysisEffect!.duration;
    for (let i = 0; i < remaining; i++) {
      ticked = processStatusEffectsTick(ticked, heroId);
    }
    expect(getDnD35EntityData(ticked, heroId).conditions).not.toContain('paralyzed');
    expect(shouldSkipTurn(ticked, heroId)).toBe(false);
  });

  test('onAmbushSurprise flat-footed and legacy orphaned conditions clear cleanly on actor turn start', () => {
    initRNG(8102);
    const { state: s0 } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5 });
    const { state: s1, entityId: heroId } = createLiveDnD35eActor(s0, makeHeroDraft(['toughness']), {
      isPlayer: true
    });
    const ruleset = getRuleset('dnd35e');

    // Ambush surprise applies flat_footed + StatusFlatFootedUntilTurnStart.
    const surprised = ruleset.onAmbushSurprise!(s1, [heroId]);
    expect(getDnD35EntityData(surprised, heroId).conditions).toContain('flat_footed');
    const surprisedStatuses = getComponent(surprised, heroId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(
      surprisedStatuses.activeEffects.some((e) => e.effectId === DND35E_MANEUVER_KEY.StatusFlatFootedUntilTurnStart)
    ).toBe(true);

    const afterFirstTurnStart = onDnD35eActorTurnStart(surprised, heroId);
    expect(getDnD35EntityData(afterFirstTurnStart, heroId).conditions).not.toContain('flat_footed');

    // Legacy save reconciliation: orphaned 'paralyzed' and 'sickened' with no backing status clear on turn start.
    const heroDnd = getDnD35EntityData(afterFirstTurnStart, heroId);
    const poisonedSave = setDnD35EntityData(afterFirstTurnStart, heroId, {
      ...heroDnd,
      conditions: ['flat_footed', 'paralyzed', 'sickened']
    });
    const healedSave = onDnD35eActorTurnStart(poisonedSave, heroId);
    const healedConds = getDnD35EntityData(healedSave, heroId).conditions;
    expect(healedConds).not.toContain('flat_footed');
    expect(healedConds).not.toContain('paralyzed');
    expect(healedConds).not.toContain('sickened');

    // Permanent backing status effect (isPermanent: true, duration: -1) must NOT be stripped.
    let permState = setDnD35EntityData(healedSave, heroId, {
      ...getDnD35EntityData(healedSave, heroId),
      conditions: ['sickened']
    });
    permState = addComponent(permState, heroId, {
      type: ComponentType.StatusEffects,
      activeEffects: [
        {
          effectId: 'curse:permanent_nausea',
          duration: -1,
          isPermanent: true,
          linkedConditionId: 'sickened'
        }
      ]
    });
    permState = onDnD35eActorTurnStart(permState, heroId);
    expect(getDnD35EntityData(permState, heroId).conditions).toContain('sickened');

    // Non-player NPCs also clear orphaned 'paralyzed'/'sickened', while ability-collapse paralysis (STR 0) stays.
    const { state: sWithNpc, entityId: npcId } = createLiveDnD35eActor(healedSave, makeHeroDraft([]), {
      isPlayer: false,
      factionId: 'monsters',
      x: 7,
      y: 5
    });
    const npcDnd = getDnD35EntityData(sWithNpc, npcId);
    const npcOrphan = setDnD35EntityData(sWithNpc, npcId, {
      ...npcDnd,
      conditions: ['sickened', 'paralyzed']
    });
    const npcCleaned = onDnD35eActorTurnStart(npcOrphan, npcId);
    expect(getDnD35EntityData(npcCleaned, npcId).conditions).not.toContain('sickened');
    expect(getDnD35EntityData(npcCleaned, npcId).conditions).not.toContain('paralyzed');

    const npcStrZero = setDnD35EntityData(npcCleaned, npcId, {
      ...getDnD35EntityData(npcCleaned, npcId),
      abilityScores: {
        ...npcDnd.abilityScores,
        str: { ...npcDnd.abilityScores.str, base: 10, damage: 10 }
      },
      conditions: ['paralyzed']
    });
    expect(getDnD35EntityData(onDnD35eActorTurnStart(npcStrZero, npcId), npcId).conditions).toContain('paralyzed');
  });

  test('Negative-HP RAW lifecycle: dying blocks actions/rest; solo stable runs hourly 10% wake/bleed loop', () => {
    initRNG(8103);
    const { state: s0 } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5 });
    const { state: s1, entityId: heroId } = createLiveDnD35eActor(s0, makeHeroDraft(['toughness']), {
      isPlayer: true
    });

    const fighter = getComponent(s1, heroId, ComponentType.Fighter) as FighterComponent;
    // Deal lethal damage dropping hero to -1 HP through the real damage processor.
    let damaged = addComponent(s1, heroId, {
      type: ComponentType.Damage,
      instances: [{ amount: fighter.hp + 1, tags: ['slashing'] }]
    });
    damaged = processDnD35eDamage(damaged);

    const fAfter = getComponent(damaged, heroId, ComponentType.Fighter) as FighterComponent;
    expect(fAfter.hp).toBe(-1);
    expect(fAfter.vitalityState).toBe('dying');
    expect(shouldSkipTurn(damaged, heroId)).toBe(true);
    expect(isActorCollapsedOrDead(damaged, heroId)).toBe(true);
    expect(evaluateActorRestSafety(damaged, heroId).safe).toBe(false);

    // Stabilize at -1 HP and verify RAW PHB p. 145 solo hourly loop either wakes conscious-disabled or bleeds out.
    const dndDown = getDnD35EntityData(damaged, heroId);
    let stableUnconscious = setDnD35EntityData(damaged, heroId, { ...dndDown, isStable: true });
    stableUnconscious = syncDnD35eVitalityAfterHpChange(stableUnconscious, heroId);
    const fStable = getComponent(stableUnconscious, heroId, ComponentType.Fighter) as FighterComponent;
    expect(fStable.vitalityState).toBe('stable');

    let sawWakeUp = false;
    let sawDeath = false;
    for (let seed = 1; seed <= 40 && (!sawWakeUp || !sawDeath); seed++) {
      initRNG(seed * 97);
      const tickRes = evaluateDnD35eActorStabilizationTick(stableUnconscious, heroId);
      if (tickRes.outcome === 'stabilized') {
        sawWakeUp = true;
        expect(getDnD35EntityData(tickRes.state, heroId).consciousWhileStableNegativeHp).toBe(true);
        expect(isActorCollapsedOrDead(tickRes.state, heroId)).toBe(false);
        expect(shouldSkipTurn(tickRes.state, heroId)).toBe(false);
        expect(evaluateActorRestSafety(tickRes.state, heroId).safe).toBe(true);
      } else if (tickRes.outcome === 'dead') {
        sawDeath = true;
        expect(getComponent(tickRes.state, heroId, ComponentType.Death)).toBeDefined();
      }
    }
    expect(sawWakeUp).toBe(true);
    expect(sawDeath).toBe(true);

    // Healing a downed -1 HP actor back above 0 HP restores vitalityState === 'alive' and clears downed conditions.
    const healedBack = applyDnD35eHealingToActor(damaged, heroId, 5).state;
    const fHealed = getComponent(healedBack, heroId, ComponentType.Fighter) as FighterComponent;
    expect(fHealed.hp).toBe(4);
    expect(fHealed.vitalityState).toBe('alive');
    expect(getDnD35EntityData(healedBack, heroId).conditions).not.toContain('dying');
    expect(getDnD35EntityData(healedBack, heroId).conditions).not.toContain('unconscious');
  });

  test('Declarative negative-HP overrides: Diehard, Ferocity, custom death_hp_threshold, and SuppressHpDeathThreshold', () => {
    initRNG(8104);
    const { state: s0 } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5 });
    const { state: sDiehard, entityId: diehardHeroId } = createLiveDnD35eActor(
      s0,
      makeHeroDraft(['endurance', 'diehard']),
      { isPlayer: true }
    );

    const diehardProfile = resolveDnD35eNegativeHpProfile(sDiehard, diehardHeroId);
    expect(diehardProfile.actWhileNegativeHp).toBe(true);
    expect(diehardProfile.autoStabilizeNegativeHp).toBe(true);

    // Drop Diehard hero to -4 HP through real damage pipeline: auto-stabilizes & stays conscious/able to act & rest!
    const fDiehard = getComponent(sDiehard, diehardHeroId, ComponentType.Fighter) as FighterComponent;
    let sDiehardHit = addComponent(sDiehard, diehardHeroId, {
      type: ComponentType.Damage,
      instances: [{ amount: fDiehard.hp + 4, tags: ['slashing'] }]
    });
    sDiehardHit = processDnD35eDamage(sDiehardHit);
    const fDiehardAfter = getComponent(sDiehardHit, diehardHeroId, ComponentType.Fighter) as FighterComponent;
    expect(fDiehardAfter.hp).toBe(-4);
    expect(fDiehardAfter.vitalityState).toBe('alive');
    expect(shouldSkipTurn(sDiehardHit, diehardHeroId)).toBe(false);
    expect(isActorCollapsedOrDead(sDiehardHit, diehardHeroId)).toBe(false);
    expect(evaluateActorRestSafety(sDiehardHit, diehardHeroId).safe).toBe(true);

    // Declarative death_hp_threshold modifier (-20) extends survival range past -10 without hardcoding.
    const dndBase = getDnD35EntityData(sDiehardHit, diehardHeroId);
    const sExtended = setDnD35EntityData(sDiehardHit, diehardHeroId, {
      ...dndBase,
      statModifiers: [
        ...dndBase.statModifiers,
        {
          id: 'test_deep_vitality',
          targetStat: 'death_hp_threshold',
          bonusType: 'untyped',
          value: -10,
          sourceId: 'feat:test_deep_vitality',
          sourcePath: 'feat:test_deep_vitality'
        }
      ]
    });
    const extendedEval = evaluateDnD35eActorDownedState(sExtended, diehardHeroId, -15);
    expect(extendedEval.deathThresholdHp).toBe(-20);
    expect(extendedEval.isDead).toBe(false);
    expect(evaluateDnD35eActorDownedState(sExtended, diehardHeroId, -20).isDead).toBe(true);

    // Authentic Delay Death spell status (`spell:delay_death`) suppresses death threshold even at -50 HP.
    const sDelayDeath = applyStatusEffect(sDiehardHit, diehardHeroId, 'spell:delay_death', 5);
    const delayedEval = evaluateDnD35eActorDownedState(sDelayDeath, diehardHeroId, -50);
    expect(delayedEval.isDead).toBe(false);

    // When Delay Death expires while below death threshold (-15 HP), the actor immediately dies.
    let sDelayLowHp = addComponent(sDelayDeath, diehardHeroId, { ...fDiehardAfter, hp: -15 });
    const delayRemaining = (
      getComponent(sDelayLowHp, diehardHeroId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.effectId === 'spell:delay_death')!.duration;
    for (let i = 0; i < delayRemaining; i++) {
      sDelayLowHp = processStatusEffectsTick(sDelayLowHp, diehardHeroId);
    }
    expect(getComponent(sDelayLowHp, diehardHeroId, ComponentType.Death)).toBeDefined();

    // Authentic Boar race (Ferocity -> ActWhileNegativeHp) survives at -3 HP instead of instant-dying at 0 HP.
    const { state: sWithBoar, entityId: boarId } = createLiveDnD35eActor(
      sDiehard,
      { ...makeHeroDraft([]), characterName: 'Wild Boar', raceId: 'boar' },
      { isPlayer: false, factionId: 'monsters', x: 8, y: 5 }
    );
    const boarProfile = resolveDnD35eNegativeHpProfile(sWithBoar, boarId);
    expect(boarProfile.actWhileNegativeHp).toBe(true);
    expect(boarProfile.autoStabilizeNegativeHp).toBe(false);
    const fBoar = getComponent(sWithBoar, boarId, ComponentType.Fighter) as FighterComponent;
    let sBoarHit = addComponent(sWithBoar, boarId, {
      type: ComponentType.Damage,
      instances: [{ amount: fBoar.hp + 3, tags: ['slashing'] }]
    });
    sBoarHit = processDnD35eDamage(sBoarHit);
    const fBoarAfter = getComponent(sBoarHit, boarId, ComponentType.Fighter) as FighterComponent;
    expect(fBoarAfter.hp).toBe(-3);
    expect(fBoarAfter.vitalityState).toBe('dying');
    expect(getComponent(sBoarHit, boarId, ComponentType.Death)).toBeUndefined();
    expect(shouldSkipTurn(sBoarHit, boarId)).toBe(false);

    // Conscious ferocious hostile at -3 HP blocks player's solo hourly recovery loop (does not skip hours!).
    let sDownNearBoar = addComponent(sBoarHit, diehardHeroId, {
      ...(getComponent(sBoarHit, diehardHeroId, ComponentType.Fighter) as FighterComponent),
      hp: -1,
      vitalityState: 'stable'
    });
    sDownNearBoar = setDnD35EntityData(sDownNearBoar, diehardHeroId, {
      ...getDnD35EntityData(sDownNearBoar, diehardHeroId),
      isStable: true,
      consciousWhileStableNegativeHp: false
    });
    const turnBefore = sDownNearBoar.globalTurn;
    const blockedTick = evaluateDnD35eActorStabilizationTick(sDownNearBoar, diehardHeroId);
    expect(blockedTick.state.globalTurn).toBe(turnBefore);
  });

  test('spawnCampAmbushPatrol only spawns on reachable walkable tiles (never behind sealed walls)', () => {
    initRNG(8105);
    const { state: s0, playerId } = buildOpenArenaState(campaign, { width: 15, height: 15, playerX: 2, playerY: 2 });
    const wallTileId = Object.values(campaign.tiles).find((t) => !t.walkable)?.id ?? 'stone_wall';

    // Seal a 5x5 room around the player (x: 0..4, y: 0..4) with solid walls at x=5 and y=5.
    const walledTiles = s0.map.tiles.map((tile) => {
      if (tile.x === 5 || tile.y === 5) {
        return { ...tile, tileId: wallTileId };
      }
      return tile;
    });
    const walledState: GameState = {
      ...s0,
      map: { ...s0.map, tiles: walledTiles }
    };

    const ambushRes = spawnCampAmbushPatrol(walledState, playerId);
    expect(ambushRes.spawnedEntityIds.length).toBeGreaterThan(0);

    for (const spawnedId of ambushRes.spawnedEntityIds) {
      const pos = getComponent(ambushRes.state, spawnedId, ComponentType.Position) as PositionComponent;
      expect(pos).toBeDefined();
      // Must be inside the player's sealed reachable room (x < 5 && y < 5) and walkable!
      expect(pos.x).toBeLessThan(5);
      expect(pos.y).toBeLessThan(5);
      const cell = ambushRes.state.map.tiles.find((t) => t.x === pos.x && t.y === pos.y);
      expect(cell).toBeDefined();
      expect(campaign.tiles[cell!.tileId]?.walkable).toBe(true);
    }
  });
});
