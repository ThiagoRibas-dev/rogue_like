import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../../src/core/rng.ts';
import { applyCharacterCreationToPlayer } from '../../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { DND35E_PSIONICS_KEY } from '../../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { syncActorResourcePoolsComponent } from '../../../src/rulesets/dnd35e/level_ledger.ts';
import { executePsionicPower } from '../../../src/rulesets/dnd35e/magic/psionics_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildAnatomyEquipmentSlots } from '../../../src/systems/inventory/equipment_slots.ts';
import { resolveActorConditionSemantics } from '../../../src/systems/status/status_condition_semantics.ts';
import {
  ComponentType,
  type FighterComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent
} from '../../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../../src/types/game-state.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

const DECLARED_PSIONIC_POWER_IDS: ReadonlyArray<string> = [
  'aversion',
  'body_adjustment',
  'brain_lock',
  'energy_current',
  'fusion',
  'microcosm',
  'psionic_blast',
  'psionic_dominate',
  'psionic_teleport',
  'tower_of_iron_will'
];

function createLevel17PsionState(): {
  readonly state: GameState;
  readonly psionId: EntityId;
  readonly foeId: EntityId;
  readonly allyId: EntityId;
} {
  initRNG(22202);
  const arena = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 80 });
  const psionId = arena.playerId;
  let state = addComponent(arena.state, psionId, {
    type: ComponentType.Faction,
    factionId: 'player'
  });
  state = addComponent(state, psionId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });
  state = addComponent(state, psionId, {
    type: ComponentType.Inventory,
    items: [],
    baseCapacity: 40,
    currencyBalance: 0
  });
  state = applyCharacterCreationToPlayer(state, psionId, {
    raceId: 'human',
    classId: 'psion',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: { str: 10, dex: 14, con: 14, int: 18, wis: 12, cha: 14 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { concentration: 4, psicraft: 4 },
    selectedFeats: ['psionic_meditation'],
    knownSpells: []
  });

  for (let lvl = 2; lvl <= 17; lvl++) {
    state = applyLevelUpToActor(state, psionId, {
      classId: 'psion',
      hpMethod: 'average',
      addedSkillRanks: { concentration: 1, psicraft: 1 },
      selectedFeats: []
    }).state;
  }

  const psionFighter = getComponent(state, psionId, ComponentType.Fighter) as FighterComponent;
  state = addComponent(state, psionId, { ...psionFighter, xp: 250000 });
  const psionDnd = getDnD35EntityData(state, psionId);
  state = setDnD35EntityData(state, psionId, {
    ...psionDnd,
    xpTotal: 250000,
    knownPsionicPowersByClass: { psion: [...DECLARED_PSIONIC_POWER_IDS] },
    scalingPools: {
      ...(psionDnd.scalingPools ?? {}),
      [DND35E_PSIONICS_KEY.PowerPointsPoolId]: 300,
      [DND35E_PSIONICS_KEY.ManifesterLevelPoolId]: 17
    }
  });
  state = syncActorResourcePoolsComponent(state, psionId, getDnD35EntityData(state, psionId), sys);
  const pools = getComponent(state, psionId, ComponentType.ResourcePool) as ResourcePoolComponent;
  const ppPool = pools.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]!;
  state = addComponent(state, psionId, {
    ...pools,
    pools: {
      ...pools.pools,
      [DND35E_PSIONICS_KEY.PowerPointsPoolId]: { ...ppPool, current: 300, max: 300 }
    }
  });

  const makeNpc = (baseState: GameState, x: number, y: number, factionId: string, hp: number): { s: GameState; id: EntityId } => {
    const [createdState, id] = createEntity(baseState, factionId === 'player' ? 'Psion Ally' : 'Target Foe');
    let s = createdState;
    s = addComponent(s, id, { type: ComponentType.Fighter, hp, maxHp: hp, attack: 2, defense: 10, xp: 0, xpGiven: 0 });
    s = addComponent(s, id, { type: ComponentType.Actor, speed: 30 });
    s = addComponent(s, id, { type: ComponentType.Position, x, y, z: 0 });
    s = addComponent(s, id, { type: ComponentType.Faction, factionId });
    if (factionId !== 'player') {
      s = addComponent(s, id, { type: ComponentType.Attitude, attitude: 'hostile' });
    }
    s = addComponent(s, id, { type: ComponentType.Equipment, slots: buildAnatomyEquipmentSlots('humanoid_biped') });
    s = addComponent(s, id, { type: ComponentType.Inventory, items: [], baseCapacity: 20, currencyBalance: 0 });
    s = addComponent(s, id, { type: ComponentType.StatusEffects, activeEffects: [] });
    s = applyCharacterCreationToPlayer(s, id, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'TN',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 12, dex: 10, con: 12, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });
    s = addComponent(s, id, { type: ComponentType.Fighter, hp, maxHp: hp, attack: 2, defense: 10, xp: 0, xpGiven: 0 });
    return { s, id };
  };

  const foeRes = makeNpc(state, 7, 5, 'enemy', 60);
  const allyRes = makeNpc(foeRes.s, 6, 5, 'player', 50);
  return { state: allyRes.s, psionId, foeId: foeRes.id, allyId: allyRes.id };
}

describe('Wave 222A: All 10 Declared Psionic Powers Live Pipeline & XPH Remediations', () => {
  test('every one of the 10 declared-only psionic powers executes through live executePsionicPower', () => {
    const base = createLevel17PsionState();
    for (const powerId of DECLARED_PSIONIC_POWER_IDS) {
      const power = sys.psionicPowers?.[powerId]!;
      expect(power).toBeDefined();
      const targetPos =
        power.rangeType === 'personal' || power.targetScope === 'self' || power.areaShape === 'burst_self'
          ? { x: 5, y: 5, z: 0 }
          : power.targetScope === 'ally'
            ? { x: 6, y: 5, z: 0 }
            : power.id === 'psionic_teleport'
              ? { x: 9, y: 8, z: 0 }
              : { x: 7, y: 5, z: 0 };

      let testState = base.state;
      if (powerId === 'body_adjustment') {
        const fighter = getComponent(testState, base.psionId, ComponentType.Fighter) as FighterComponent;
        testState = addComponent(testState, base.psionId, { ...fighter, hp: 30, nonlethalDamage: 8 });
      }
      const res = executePsionicPower(testState, base.psionId, targetPos, {
        powerId,
        isPsiLikeAbility: false,
        forcedSaveRoll: 1,
        forcedPrRoll: 20
      });
      expect(res.success).toBe(true);
    }
  });

  test('aversion applies forced_flee + -2 penalties on failed save, augments duration (+1h/2 PP), and applies nothing on passed save', () => {
    const base = createLevel17PsionState();
    const aversionDef = sys.psionicPowers?.['aversion']!;
    expect(aversionDef.appliesStatusId).toBe('forced_flee');
    expect(aversionDef.augmentation?.durationRoundsPerStep).toBe(600);
    expect(aversionDef.modifiers.map((m) => m.value)).toEqual([-2, -2, -2]);

    const passedSaveRes = executePsionicPower(base.state, base.psionId, { x: 7, y: 5, z: 0 }, {
      powerId: 'aversion',
      isPsiLikeAbility: false,
      forcedSaveRoll: 20,
      forcedPrRoll: 20
    });
    expect(passedSaveRes.success).toBe(true);
    expect(resolveActorConditionSemantics(passedSaveRes.state, base.foeId).causesForcedFlee).toBe(false);
    const foeDagAfterPass = evaluateDnD35eEntityDAG(passedSaveRes.state, base.foeId);
    expect(foeDagAfterPass?.statModifiers.some((m) => m.sourcePath?.startsWith('psionic:aversion'))).toBe(false);

    const res = executePsionicPower(base.state, base.psionId, { x: 7, y: 5, z: 0 }, {
      powerId: 'aversion',
      isPsiLikeAbility: false,
      requestedAugmentPp: 4,
      forcedSaveRoll: 1,
      forcedPrRoll: 20
    });
    expect(res.success).toBe(true);
    const foeSem = resolveActorConditionSemantics(res.state, base.foeId);
    expect(foeSem.causesForcedFlee).toBe(true);
    const foeDag = evaluateDnD35eEntityDAG(res.state, base.foeId);
    expect(foeDag?.statModifiers.some((m) => m.value === -2 && m.targetStat === 'attack')).toBe(true);
    const foeStatuses = getComponent(res.state, base.foeId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const modStatus = foeStatuses.activeEffects.find((e) => e.effectId === 'psionic_aversion');
    expect(modStatus?.polarity).toBe('debuff');
  });

  test('fusion uses full_round manifestingTime, spends 50 XP, and grants fusion stat bonuses', () => {
    const base = createLevel17PsionState();
    const fusionDef = sys.psionicPowers?.['fusion']!;
    expect(fusionDef.manifestingTime).toBe('full_round');
    expect(fusionDef.xpCost).toBe(50);
    const xpBefore = (getComponent(base.state, base.psionId, ComponentType.Fighter) as FighterComponent).xp;

    const res = executePsionicPower(base.state, base.psionId, { x: 6, y: 5, z: 0 }, {
      powerId: 'fusion',
      isPsiLikeAbility: false
    });
    expect(res.success).toBe(true);
    expect((getComponent(res.state, base.psionId, ComponentType.Fighter) as FighterComponent).xp).toBe(xpBefore - 50);
    const allyStatuses = getComponent(res.state, base.allyId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(allyStatuses.activeEffects.some((e) => e.effectId === 'psionic_fusion')).toBe(true);
  });

  test('body_adjustment uses full_round manifestingTime and heals HP + nonlethal', () => {
    const base = createLevel17PsionState();
    const bodyAdj = sys.psionicPowers?.['body_adjustment']!;
    expect(bodyAdj.manifestingTime).toBe('full_round');

    const fighterBefore = getComponent(base.state, base.psionId, ComponentType.Fighter) as FighterComponent;
    const injured = addComponent(base.state, base.psionId, {
      ...fighterBefore,
      hp: Math.max(1, fighterBefore.maxHp - 18),
      nonlethalDamage: 6
    });
    const res = executePsionicPower(injured, base.psionId, { x: 5, y: 5, z: 0 }, {
      powerId: 'body_adjustment',
      isPsiLikeAbility: false
    });
    expect(res.success).toBe(true);
    const fighterAfter = getComponent(res.state, base.psionId, ComponentType.Fighter) as FighterComponent;
    expect(fighterAfter.hp).toBeGreaterThan(fighterBefore.maxHp - 18);
  });

  test('brain_lock applies dazed (not stunned) and omits non-RAW saveDcBonusPerStep augmentation', () => {
    const base = createLevel17PsionState();
    const brainLock = sys.psionicPowers?.['brain_lock']!;
    expect(brainLock.appliesStatusId).toBe('dazed');
    expect(brainLock.augmentation).toBeUndefined();

    const res = executePsionicPower(base.state, base.psionId, { x: 7, y: 5, z: 0 }, {
      powerId: 'brain_lock',
      isPsiLikeAbility: false,
      forcedSaveRoll: 1
    });
    expect(res.success).toBe(true);
    const statuses = getComponent(res.state, base.foeId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(statuses.activeEffects.some((e) => e.effectId === 'dazed')).toBe(true);
    expect(statuses.activeEffects.some((e) => e.effectId === 'stunned')).toBe(false);
  });

  test('microcosm enforces maxTargetHp 100 ceiling and traps targets at <= 100 HP as helpless', () => {
    const base = createLevel17PsionState();
    const micro = sys.psionicPowers?.['microcosm']!;
    expect(micro.maxTargetHp).toBe(100);

    const lowHpRes = executePsionicPower(base.state, base.psionId, { x: 7, y: 5, z: 0 }, {
      powerId: 'microcosm',
      isPsiLikeAbility: false,
      forcedPrRoll: 20
    });
    expect(lowHpRes.success).toBe(true);
    const lowStatuses = getComponent(lowHpRes.state, base.foeId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(lowStatuses.activeEffects.some((e) => e.effectId === 'helpless')).toBe(true);

    const foeFighter = getComponent(base.state, base.foeId, ComponentType.Fighter) as FighterComponent;
    const tankState = addComponent(base.state, base.foeId, {
      ...foeFighter,
      hp: 150,
      maxHp: 150
    });
    const highHpRes = executePsionicPower(tankState, base.psionId, { x: 7, y: 5, z: 0 }, {
      powerId: 'microcosm',
      isPsiLikeAbility: false,
      forcedPrRoll: 20
    });
    const highStatuses = getComponent(highHpRes.state, base.foeId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(highStatuses.activeEffects.some((e) => e.effectId === 'helpless')).toBe(false);
  });
});
