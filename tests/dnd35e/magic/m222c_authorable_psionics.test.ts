import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../../src/core/rng.ts';
import { applyCharacterCreationToPlayer } from '../../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveCombatManeuver } from '../../../src/rulesets/dnd35e/combat/maneuvers_conditions.ts';
import { DND35E_PSIONICS_KEY } from '../../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { syncActorResourcePoolsComponent } from '../../../src/rulesets/dnd35e/level_ledger.ts';
import { executePsionicPower } from '../../../src/rulesets/dnd35e/magic/psionics_resolver.ts';
import { resolveEffectiveResistanceAgainstEffect } from '../../../src/rulesets/dnd35e/magic/resistance_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { projectCharacterSheetData } from '../../../src/rulesets/dnd35e/ui/dnd35e_ui_char_sheet.ts';
import { buildAnatomyEquipmentSlots } from '../../../src/systems/inventory/equipment_slots.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent
} from '../../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../../src/types/game-state.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

const AUTHORABLE_PSIONIC_POWER_IDS: ReadonlyArray<string> = [
  'adapt_body',
  'adrenaline_boost',
  'breath_of_the_black_dragon',
  'breathless',
  'chameleon',
  'conceal_thoughts',
  'crisis_of_breath',
  'dimension_swap',
  'grip_of_iron',
  'inertial_armor',
  'inflict_pain',
  'precognition_offensive',
  'prescience_offensive',
  'recall_agony',
  'swarm_of_crystals',
  'telekinetic_thrust',
  'thicken_skin',
  'thought_shield',
  'ultrablast'
];

function createLevel17PsionArena(): {
  readonly state: GameState;
  readonly psionId: EntityId;
  readonly foeId: EntityId;
  readonly allyId: EntityId;
} {
  initRNG(22231);
  const arena = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 90 });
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
    classId: 'wizard',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: { str: 10, dex: 14, con: 14, int: 18, wis: 12, cha: 14 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { concentration: 4, psicraft: 4, hide: 4, bluff: 4 },
    selectedFeats: ['psionic_meditation'],
    knownSpells: []
  });

  for (let lvl = 2; lvl <= 17; lvl++) {
    state = applyLevelUpToActor(state, psionId, {
      classId: 'wizard',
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
    knownPsionicPowersByClass: { psion: [...AUTHORABLE_PSIONIC_POWER_IDS] },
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

  const makeNpc = (baseState: GameState, name: string, x: number, y: number, factionId: string, hp: number): { s: GameState; id: EntityId } => {
    const [createdState, id] = createEntity(baseState, name);
    let s = addComponent(createdState, id, { type: ComponentType.Fighter, hp, maxHp: hp, attack: 2, defense: 10, xp: 0, xpGiven: 0 });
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

  const foeRes = makeNpc(state, 'Hostile Warrior', 7, 5, 'enemy', 120);
  const allyRes = makeNpc(foeRes.s, 'Psion Ally', 6, 5, 'player', 60);
  return { state: allyRes.s, psionId, foeId: foeRes.id, allyId: allyRes.id };
}

const ARENA = createLevel17PsionArena();

describe('Wave 222C-1: All 19 Authorable-Now Psionic Powers Live Pipeline', () => {
  test('every one of the 19 authorable-now psionic powers loads cleanly and executes through live executePsionicPower', () => {
    for (const powerId of AUTHORABLE_PSIONIC_POWER_IDS) {
      const power = sys.psionicPowers?.[powerId];
      expect(power).toBeDefined();
      const targetPos =
        power!.rangeType === 'personal' || power!.targetScope === 'self'
          ? { x: 5, y: 5, z: 0 }
          : power!.targetScope === 'ally'
            ? { x: 6, y: 5, z: 0 }
            : { x: 7, y: 5, z: 0 };

      const res = executePsionicPower(ARENA.state, ARENA.psionId, targetPos, {
        powerId,
        isPsiLikeAbility: false,
        forcedSaveRoll: 1,
        forcedPrRoll: 20
      });
      expect(res.success).toBe(true);
    }
  });

  test('adrenaline_boost, inertial_armor, thicken_skin, and grip_of_iron scale with augmentation through DAG', () => {
    const adr = executePsionicPower(ARENA.state, ARENA.psionId, { x: 5, y: 5, z: 0 }, {
      powerId: 'adrenaline_boost',
      isPsiLikeAbility: false,
      requestedAugmentPp: 6
    });
    expect(adr.success).toBe(true);
    const adrDag = evaluateDnD35eEntityDAG(adr.state, ARENA.psionId)!;
    expect(adrDag.dagResult.abilityBreakdowns!.str.effectiveScore).toBe(14); // 10 + 4 insight
    expect(adrDag.dagResult.abilityBreakdowns!.dex.effectiveScore).toBe(18); // 14 + 4 insight

    const ia = executePsionicPower(ARENA.state, ARENA.psionId, { x: 5, y: 5, z: 0 }, {
      powerId: 'inertial_armor',
      isPsiLikeAbility: false,
      requestedAugmentPp: 4
    });
    expect(ia.success).toBe(true);
    const iaDag = evaluateDnD35eEntityDAG(ia.state, ARENA.psionId)!;
    expect(iaDag.dagResult.acBreakdown.fullAC).toBe(18); // 10 base + 2 dex + 6 armor
    expect(iaDag.dagResult.acBreakdown.touchAC).toBe(12);
    const iaIncorpDag = evaluateDnD35eEntityDAG(ia.state, ARENA.psionId, {
      effectTags: ['attack:incorporeal_touch']
    })!;
    expect(iaIncorpDag.dagResult.acBreakdown.touchAC).toBe(18); // force armor applies vs incorporeal touch
    expect(iaDag.statModifiers.some((m) => m.targetStat === 'ac' && m.bonusType === 'armor' && m.value === 6)).toBe(true);

    const baseDag = evaluateDnD35eEntityDAG(ARENA.state, ARENA.psionId)!;
    const ts = executePsionicPower(ARENA.state, ARENA.psionId, { x: 5, y: 5, z: 0 }, {
      powerId: 'thicken_skin',
      isPsiLikeAbility: false,
      requestedAugmentPp: 6
    });
    expect(ts.success).toBe(true);
    const tsDag = evaluateDnD35eEntityDAG(ts.state, ARENA.psionId)!;
    expect(tsDag.dagResult.acBreakdown.fullAC - baseDag.dagResult.acBreakdown.fullAC).toBe(3); // +1 base + 2 from +6 PP
    expect(tsDag.dagResult.acBreakdown.touchAC).toBe(baseDag.dagResult.acBreakdown.touchAC);
    expect(tsDag.statModifiers.some((m) => m.targetStat === 'natural_armor' && m.bonusType === 'natural_armor_enhancement' && m.value === 3)).toBe(true);

    const baseSheet = projectCharacterSheetData({ state: ARENA.state, entityId: ARENA.psionId });
    const grip = executePsionicPower(ARENA.state, ARENA.psionId, { x: 5, y: 5, z: 0 }, {
      powerId: 'grip_of_iron',
      isPsiLikeAbility: false,
      requestedAugmentPp: 4
    });
    expect(grip.success).toBe(true);
    const gripDag = evaluateDnD35eEntityDAG(grip.state, ARENA.psionId)!;
    expect(gripDag.statModifiers.some((m) => m.targetStat === 'grapple' && m.value === 6)).toBe(true);
    const gripSheet = projectCharacterSheetData({ state: grip.state, entityId: ARENA.psionId });
    expect(gripSheet.grappleBonus - baseSheet.grappleBonus).toBe(6);
    const grappleCheck = resolveCombatManeuver({
      maneuver: 'grapple',
      attackerSize: 'medium',
      defenderSize: 'medium',
      attackerBab: 8,
      defenderBab: 8,
      attackerStrMod: 0,
      defenderStrOrDexMod: 0,
      attackerTouchAttackBonus: 12,
      defenderTouchAC: 10,
      forcedTouchRoll: 15,
      forcedOpposedRolls: { rollA: 10, rollB: 10 },
      attackerStatModifiers: gripDag.statModifiers,
      attackerSelfTags: gripDag.selfTags
    });
    expect(grappleCheck.opposedSuccess).toBe(true);
    expect(grappleCheck.attackerTotal - grappleCheck.defenderTotal).toBe(6);
  });

  test('chameleon, conceal_thoughts, precognition_offensive, prescience_offensive, and thought_shield project canonical DAG/PR effects', () => {
    const cham = executePsionicPower(ARENA.state, ARENA.psionId, { x: 5, y: 5, z: 0 }, {
      powerId: 'chameleon',
      isPsiLikeAbility: false
    });
    expect(evaluateDnD35eEntityDAG(cham.state, ARENA.psionId)?.statModifiers.some((m) => m.targetStat === 'skill:hide' && m.value === 10)).toBe(true);

    const conceal = executePsionicPower(ARENA.state, ARENA.psionId, { x: 6, y: 5, z: 0 }, {
      powerId: 'conceal_thoughts',
      isPsiLikeAbility: false
    });
    expect(evaluateDnD35eEntityDAG(conceal.state, ARENA.allyId)?.statModifiers.some((m) => m.targetStat === 'skill:bluff' && m.value === 10)).toBe(true);

    const precog = executePsionicPower(ARENA.state, ARENA.psionId, { x: 5, y: 5, z: 0 }, {
      powerId: 'precognition_offensive',
      isPsiLikeAbility: false,
      requestedAugmentPp: 3
    });
    expect(evaluateDnD35eEntityDAG(precog.state, ARENA.psionId)?.statModifiers.some((m) => m.targetStat === 'attack' && m.value === 2)).toBe(true);

    const presc = executePsionicPower(ARENA.state, ARENA.psionId, { x: 5, y: 5, z: 0 }, {
      powerId: 'prescience_offensive',
      isPsiLikeAbility: false,
      requestedAugmentPp: 3
    });
    expect(evaluateDnD35eEntityDAG(presc.state, ARENA.psionId)?.statModifiers.some((m) => m.targetStat === 'damage' && m.value === 3)).toBe(true);

    const ts = executePsionicPower(ARENA.state, ARENA.psionId, { x: 5, y: 5, z: 0 }, {
      powerId: 'thought_shield',
      isPsiLikeAbility: false,
      requestedAugmentPp: 4
    });
    const effRes = resolveEffectiveResistanceAgainstEffect(ts.state, ARENA.psionId, 'psionic');
    expect(effRes.effectiveResistance).toBeGreaterThanOrEqual(17);
  });

  test('damage, debuff, and transit powers (breath_of_the_black_dragon, swarm_of_crystals, ultrablast, recall_agony, inflict_pain, crisis_of_breath, dimension_swap)', () => {
    const foeHpBefore = (getComponent(ARENA.state, ARENA.foeId, ComponentType.Fighter) as FighterComponent).hp;

    for (const dmgPowerId of ['breath_of_the_black_dragon', 'recall_agony', 'swarm_of_crystals', 'ultrablast']) {
      const res = executePsionicPower(ARENA.state, ARENA.psionId, { x: 7, y: 5, z: 0 }, {
        powerId: dmgPowerId,
        isPsiLikeAbility: false,
        forcedSaveRoll: 1
      });
      expect(res.success).toBe(true);
      const hpAfter = (getComponent(res.state, ARENA.foeId, ComponentType.Fighter) as FighterComponent).hp;
      expect(hpAfter).toBeLessThan(foeHpBefore);
    }

    const painRes = executePsionicPower(ARENA.state, ARENA.psionId, { x: 7, y: 5, z: 0 }, {
      powerId: 'inflict_pain',
      isPsiLikeAbility: false,
      forcedSaveRoll: 1
    });
    expect(painRes.success).toBe(true);
    const foeDag = evaluateDnD35eEntityDAG(painRes.state, ARENA.foeId)!;
    expect(foeDag.statModifiers.some((m) => m.targetStat === 'attack' && m.value === -4)).toBe(true);

    const cobRes = executePsionicPower(ARENA.state, ARENA.psionId, { x: 7, y: 5, z: 0 }, {
      powerId: 'crisis_of_breath',
      isPsiLikeAbility: false,
      forcedSaveRoll: 1
    });
    const cobStatuses = getComponent(cobRes.state, ARENA.foeId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(cobStatuses.activeEffects.some((e) => e.effectId === 'disabled')).toBe(true);

    const swapRes = executePsionicPower(ARENA.state, ARENA.psionId, { x: 6, y: 5, z: 0 }, {
      powerId: 'dimension_swap',
      isPsiLikeAbility: false
    });
    expect(swapRes.success).toBe(true);
    const psionPos = getComponent(swapRes.state, ARENA.psionId, ComponentType.Position) as PositionComponent;
    const allyPos = getComponent(swapRes.state, ARENA.allyId, ComponentType.Position) as PositionComponent;
    expect(psionPos.x).toBe(6);
    expect(psionPos.y).toBe(5);
    expect(allyPos.x).toBe(5);
    expect(allyPos.y).toBe(5);

    const adaptRes = executePsionicPower(ARENA.state, ARENA.psionId, { x: 5, y: 5, z: 0 }, {
      powerId: 'adapt_body',
      isPsiLikeAbility: false
    });
    expect(adaptRes.success).toBe(true);
    const adaptStatuses = getComponent(adaptRes.state, ARENA.psionId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(adaptStatuses.activeEffects.some((e) => e.effectId === 'psionic_adapt_body')).toBe(true);
    expect(adaptStatuses.activeEffects.some((e) => e.effectId === DND35E_PSIONICS_KEY.HalfMagicPsionicDamageStatusId)).toBe(false);
    expect(evaluateDnD35eEntityDAG(adaptRes.state, ARENA.psionId)!.selfTags).toContain('trait:environmental_adapted');

    const brRes = executePsionicPower(ARENA.state, ARENA.psionId, { x: 5, y: 5, z: 0 }, {
      powerId: 'breathless',
      isPsiLikeAbility: false
    });
    expect(brRes.success).toBe(true);
    const brStatuses = getComponent(brRes.state, ARENA.psionId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(brStatuses.activeEffects.some((e) => e.effectId === 'psionic_breathless')).toBe(true);
    expect(evaluateDnD35eEntityDAG(brRes.state, ARENA.psionId)!.selfTags).toContain('trait:no_breathe');
    expect(evaluateDnD35eEntityDAG(brRes.state, ARENA.psionId)!.selfTags).toContain('immune:suffocation');
  });
});
