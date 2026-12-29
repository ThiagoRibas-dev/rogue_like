/**
 * @file Authentic live-pipeline integration tests for Milestone 254c:
 * - Tier 1 `reaction_prompt.ts` & Tier 2 `reaction_orchestrator.ts` (`auto_pause_prompt`, `pre_arm_next_roll` reset, Validate/Commit, live `good_karma` melee & ranged ally-intercept parity)
 * - Polymorphic `COMBAT_MANEUVER_UNITS` across all 7 maneuvers (trip, bull rush, disarm, sunder, overrun, grapple, feint)
 * - Unified `aoe_save_payload_engine.ts` (geometric cone targeting without explicit target, Reflex Evasion `0` dmg on both monster special attacks and `executeDragonBreathWeaponMode`)
 * - Shared `strike_shared_phases.ts` (crit immunity, ally intercept, batched strike damage)
 * - All 4 `B9` Validate -> Execute -> Commit regression fixes + mid-action live-budget preservation:
 *   1. Melee reach/volley pre-filter leaves `actionBudget` intact when 0 strikes are executable
 *   2. Martial strike maneuver leaves `TacticalDeck` card & `actionBudget` intact on block or defer, commits on legal hit/miss while preserving mid-strike reaction spend
 *   3. Active perception check leaves `actionBudget`, Quick Reconnoiter free-use, and log clean on defer; preserves mid-check immediate discharge budget on commit
 *   4. Exhausted-pool `victors_luck` roll reroll leaves immediate/swift `actionBudget` intact; charged pool rerolls & commits both pool and budget
 * - PHB p. 118 RAW mounted charge `lance` (`x2` without Spirited Charge, `x3` with Spirited Charge, `combineAbstractMultipliers`) verified in live `resolveDnD35eMeleeAttack`
 * - Turn-budget SPOC (`Apply` `order_harry`, `charge`, RTwP `selfManagedBudget` energy settlement) & O(1) 3D footprint distance SPOC
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { updateSpatialIndex } from '../../src/core/ecs/ecs_spatial.ts';
import { initRNG } from '../../src/core/rng.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import {
  processDnD35eDamage,
  resolveDnD35eMeleeAttack
} from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveDnD35eRangedAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import {
  evaluateDnD35eActorIntentAffordability,
  resolveDnD35eActionEnergyCost
} from '../../src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts';
import { resolveTargetEvasionTier } from '../../src/rulesets/dnd35e/combat/aoe_save_payload_engine.ts';
import {
  executeDragonBreathWeaponMode,
  executeLiveDnD35eSpecialAttackUnit,
  resolveActorBreathWeaponModes
} from '../../src/rulesets/dnd35e/combat/breath_weapon_resolver.ts';
import {
  collectMountedChargeDamageMultipliers,
  resolveMountedChargeDamageMultiplier
} from '../../src/rulesets/dnd35e/combat/combat_acf_riders.ts';
import { executeDnD35eManeuverInitiation } from '../../src/rulesets/dnd35e/combat/maneuver_resolver.ts';
import {
  COMBAT_MANEUVER_UNITS,
  executeDnD35eCombatManeuverAction,
  resolveCombatManeuver,
  resolveManeuverRuleOverrides,
  type CombatManeuverType
} from '../../src/rulesets/dnd35e/combat/maneuvers_conditions.ts';
import {
  commitValidatedActionBudget,
  validateImmediateOrSwiftAction
} from '../../src/rulesets/dnd35e/combat/reaction_orchestrator.ts';
import { tryExecuteDeclarativeRollReroll } from '../../src/rulesets/dnd35e/combat/roll_intervention.ts';
import { isTargetImmuneToCriticalHits } from '../../src/rulesets/dnd35e/combat/strike_shared_phases.ts';
import { DND35E_FEATURE_TAG, DND35E_RULE_KEY } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { combineAbstractMultipliers } from '../../src/rulesets/dnd35e/math/multipliers.ts';
import { executeActivePerceptionCheck } from '../../src/rulesets/dnd35e/skills/perception_check_resolver.ts';
import {
  measureDnD35Distance3DFt,
  measureFootprintToFootprintDistance3DFt
} from '../../src/rulesets/dnd35e/spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import {
  getDnD35SystemContent,
  type DnD35SpecialAttackUnit
} from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import {
  clearPreArmedReactionPolicy,
  isPlayerOrCompanionReactor,
  raisePendingReactionPrompt,
  resolveReactionPolicyMode
} from '../../src/systems/combat/reaction_prompt.ts';
import { grantAndEquipItemToActor } from '../../src/systems/inventory.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type TacticalDeckComponent,
  type TacticalDoctrineComponent
} from '../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildArena(seed: number = 254300): { state: GameState; playerId: EntityId } {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 24, height: 24, playerX: 6, playerY: 6 });
}

function spawnFighter(
  state: GameState,
  name: string,
  x: number,
  y: number,
  factionId: string,
  overrides?: {
    readonly raceId?: string;
    readonly dragonAgeCategoryId?: string;
    readonly selectedFeats?: ReadonlyArray<string>;
    readonly skillRanks?: Readonly<Record<string, number>>;
    readonly classId?: string;
    readonly str?: number;
    readonly dex?: number;
    readonly con?: number;
    readonly wis?: number;
  }
): { state: GameState; actorId: EntityId } {
  const { state: created, entityId } = createLiveDnD35eActor(
    state,
    {
      characterName: name,
      raceId: overrides?.raceId ?? 'human',
      ...(overrides?.dragonAgeCategoryId !== undefined ? { dragonAgeCategoryId: overrides.dragonAgeCategoryId } : {}),
      classId: overrides?.classId ?? 'fighter',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: {
        str: overrides?.str ?? 16,
        dex: overrides?.dex ?? 14,
        con: overrides?.con ?? 14,
        int: 10,
        wis: overrides?.wis ?? 12,
        cha: 10
      },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: overrides?.skillRanks ?? {},
      selectedFeats: overrides?.selectedFeats ?? [],
      knownSpells: [],
      equipmentMode: 'custom',
      selectedGearIds: []
    },
    { x, y, factionId }
  );
  let next = updateSpatialIndex(created);
  const fighter = getComponent(next, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (fighter) {
    next = addComponent(next, entityId, { ...fighter, hp: 120, maxHp: 120 });
  }
  return { state: next, actorId: entityId };
}

function attachFreshBudget(state: GameState, actorId: EntityId): GameState {
  const data = getDnD35EntityData(state, actorId);
  return setDnD35EntityData(state, actorId, {
    ...data,
    actionBudget: createRoundActionBudget({ dexModifier: 2 })
  });
}

describe('Milestone 254c — Tier 2 Combat Pipelines Parity & B9 Fixes', () => {
  it('Tier 1 reaction_prompt.ts raises auto-pause prompts and clears pre-armed policies', () => {
    const base = buildArena(254301);
    let { state, actorId: heroId } = spawnFighter(base.state, 'Hero', 5, 5, 'player');
    expect(isPlayerOrCompanionReactor(state, base.playerId)).toBe(true);
    expect(isPlayerOrCompanionReactor(state, heroId)).toBe(false);

    state = addComponent(state, heroId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: base.playerId
    });
    expect(isPlayerOrCompanionReactor(state, heroId)).toBe(true);

    const policyKey = 'test_immediate';
    state = addComponent(state, heroId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        [policyKey]: {
          enabled: true,
          trigger: 'before_melee_attack',
          mode: 'pre_arm_next_roll',
          preArmed: true
        }
      }
    });
    const docBefore = getComponent(state, heroId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    expect(resolveReactionPolicyMode(docBefore.reactionPolicies?.[policyKey])).toEqual({
      eligible: true,
      mode: 'pre_arm_next_roll'
    });

    state = clearPreArmedReactionPolicy(state, heroId, policyKey);
    const docAfter = getComponent(state, heroId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    expect(resolveReactionPolicyMode(docAfter.reactionPolicies?.[policyKey])).toEqual({
      eligible: false,
      mode: 'pre_arm_next_roll'
    });

    state = raisePendingReactionPrompt(state, {
      reactorId: heroId,
      trigger: 'before_melee_attack',
      title: 'Immediate Reaction',
      summary: 'Test prompt',
      options: [{ optionId: 'decline', label: 'Decline' }],
      deferredContext: {
        kind: 'melee_attack',
        attackerId: heroId,
        defenderId: base.playerId
      }
    });
    expect(state.rtwpState.paused).toBe(true);
    expect(state.pendingReactionPrompt?.reactorId).toBe(heroId);
    expect(state.pendingReactionPrompt?.trigger).toBe('before_melee_attack');
  });

  it('Live reaction_orchestrator + strike_shared_phases redirect both melee and ranged attacks via Good Karma', () => {
    // 1. Live Melee Attack redirected to adjacent ally with Good Karma (1.5x damage + pool + immediate budget)
    const baseMelee = buildArena(254311);
    let stateM = { ...baseMelee.state, engineMode: EngineMode.TurnBased };
    const atkM = spawnFighter(stateM, 'Brute', 6, 5, 'monster', { str: 18 });
    stateM = atkM.state;
    const allyM = spawnFighter(stateM, 'ProtectedAlly', 5, 5, 'player', { dex: 10 });
    stateM = allyM.state;
    const guardianM = spawnFighter(stateM, 'Guardian', 5, 6, 'player', {
      selectedFeats: ['good_karma'],
      dex: 10
    });
    stateM = guardianM.state;
    stateM = addComponent(stateM, guardianM.actorId, {
      type: ComponentType.ResourcePool,
      pools: {
        good_karma_reroll: { current: 1, max: 1, refreshCycle: 'rest_8h' }
      }
    } as ResourcePoolComponent);
    const equipM = grantAndEquipItemToActor(stateM, atkM.actorId, 'longsword');
    stateM = attachFreshBudget(equipM.state, guardianM.actorId);
    stateM = attachFreshBudget(stateM, atkM.actorId);

    const allyHpBeforeM = (getComponent(stateM, allyM.actorId, ComponentType.Fighter) as FighterComponent).hp;
    const guardHpBeforeM = (getComponent(stateM, guardianM.actorId, ComponentType.Fighter) as FighterComponent).hp;
    const meleeRes = resolveDnD35eMeleeAttack(
      stateM,
      { type: IntentType.MeleeAttack, entityId: atkM.actorId, defenderId: allyM.actorId },
      { forcedAttackRoll: 18 }
    );
    expect(meleeRes.success).toBe(true);
    const settledMeleeState = processDnD35eDamage(meleeRes.state);
    expect((getComponent(settledMeleeState, allyM.actorId, ComponentType.Fighter) as FighterComponent).hp).toBe(
      allyHpBeforeM
    );
    expect(
      (getComponent(settledMeleeState, guardianM.actorId, ComponentType.Fighter) as FighterComponent).hp
    ).toBeLessThan(guardHpBeforeM);
    expect(
      (getComponent(settledMeleeState, guardianM.actorId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'good_karma_reroll'
      ]?.current
    ).toBe(0);
    expect(getDnD35EntityData(settledMeleeState, guardianM.actorId).actionBudget?.immediateUsedOffTurn).toBe(true);

    // 2. Live Ranged Attack redirected identically via Good Karma
    const baseRanged = buildArena(254312);
    let stateR = { ...baseRanged.state, engineMode: EngineMode.TurnBased };
    const archer = spawnFighter(stateR, 'Archer', 10, 5, 'monster', { dex: 18 });
    stateR = archer.state;
    const allyR = spawnFighter(stateR, 'ProtectedAlly', 5, 5, 'player', { dex: 10 });
    stateR = allyR.state;
    const guardianR = spawnFighter(stateR, 'Guardian', 5, 6, 'player', {
      selectedFeats: ['good_karma'],
      dex: 10
    });
    stateR = guardianR.state;
    stateR = addComponent(stateR, guardianR.actorId, {
      type: ComponentType.ResourcePool,
      pools: {
        good_karma_reroll: { current: 1, max: 1, refreshCycle: 'rest_8h' }
      }
    } as ResourcePoolComponent);
    stateR = attachFreshBudget(stateR, guardianR.actorId);

    const allyHpBeforeR = (getComponent(stateR, allyR.actorId, ComponentType.Fighter) as FighterComponent).hp;
    const guardHpBeforeR = (getComponent(stateR, guardianR.actorId, ComponentType.Fighter) as FighterComponent).hp;
    const rangedRes = resolveDnD35eRangedAttack(stateR, archer.actorId, allyR.actorId, {
      distanceFt: 25,
      rangeIncrementFt: 100,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      damageType: 'piercing',
      ammoRemaining: 10,
      forcedAttackRoll: 18
    });
    expect(rangedRes.allowed).toBe(true);
    expect(rangedRes.hit).toBe(true);
    expect((getComponent(rangedRes.state, allyR.actorId, ComponentType.Fighter) as FighterComponent).hp).toBe(
      allyHpBeforeR
    );
    expect(
      (getComponent(rangedRes.state, guardianR.actorId, ComponentType.Fighter) as FighterComponent).hp
    ).toBeLessThan(guardHpBeforeR);
    expect(
      (getComponent(rangedRes.state, guardianR.actorId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'good_karma_reroll'
      ]?.current
    ).toBe(0);
    expect(getDnD35EntityData(rangedRes.state, guardianR.actorId).actionBudget?.immediateUsedOffTurn).toBe(true);
  });

  it('COMBAT_MANEUVER_UNITS dispatches all 7 maneuvers polymorphically with full outcome coverage', () => {
    const allManeuvers: ReadonlyArray<CombatManeuverType> = [
      'trip',
      'bull_rush',
      'disarm',
      'sunder',
      'overrun',
      'grapple',
      'feint'
    ];
    for (const m of allManeuvers) {
      expect(COMBAT_MANEUVER_UNITS[m]).toBeDefined();
      const overrides = resolveManeuverRuleOverrides(m, []);
      expect(overrides.provokesAoO).toBe(true);
      if (m === 'feint') {
        expect(overrides.actionCost).toBe('standard');
        expect(
          resolveManeuverRuleOverrides('feint', [
            { id: 'imp_feint', ruleKey: DND35E_RULE_KEY.FeintAsMoveAction, value: true }
          ]).actionCost
        ).toBe('move');
      }
    }

    const commonParams = {
      attackerSize: 'medium' as const,
      defenderSize: 'medium' as const,
      attackerBab: 6,
      defenderBab: 2,
      attackerStrMod: 4,
      defenderStrOrDexMod: 1,
      attackerTouchAttackBonus: 10,
      defenderTouchAC: 10,
      forcedTouchRoll: 15,
      forcedOpposedRolls: { rollA: 18, rollB: 4 }
    };

    // 1. Trip (with Improved Trip -> no AoO + free follow-up attack)
    const tripRes = resolveCombatManeuver({
      ...commonParams,
      maneuver: 'trip',
      hasImprovedManeuverFeat: true
    });
    expect(tripRes.opposedSuccess).toBe(true);
    expect(tripRes.provokedAoO).toBe(false);
    expect(tripRes.grantedFreeFollowupAttack).toBe(true);

    // 2. Bull Rush
    const bullAction = executeDnD35eCombatManeuverAction({
      ...commonParams,
      maneuver: 'bull_rush',
      attackerPos: { x: 5, y: 5 },
      defenderPos: { x: 6, y: 5 }
    });
    expect(bullAction.maneuverResult.opposedSuccess).toBe(true);
    expect(bullAction.pushDistanceFt).toBeGreaterThanOrEqual(5);

    // 3. Disarm
    const disarmAction = executeDnD35eCombatManeuverAction({
      ...commonParams,
      maneuver: 'disarm',
      defenderEquippedWeaponId: 'longsword'
    });
    expect(disarmAction.disarmedWeaponId).toBe('longsword');

    // 4. Sunder
    const sunderAction = executeDnD35eCombatManeuverAction({
      ...commonParams,
      maneuver: 'sunder',
      defenderEquippedWeaponId: 'longsword'
    });
    expect(sunderAction.maneuverResult.opposedSuccess).toBe(true);
    expect(sunderAction.sunderedWeaponBroken).toBe(true);

    // 5. Overrun (knocks defender prone and advances attacker into defender's square)
    const overrunAction = executeDnD35eCombatManeuverAction({
      ...commonParams,
      maneuver: 'overrun',
      attackerPos: { x: 5, y: 5 },
      defenderPos: { x: 6, y: 5 }
    });
    expect(overrunAction.maneuverResult.opposedSuccess).toBe(true);
    expect(overrunAction.defenderConditions).toContain('prone');
    expect(overrunAction.attackerPos).toEqual({ x: 6, y: 5 });

    // 6. Grapple (standard applies 'grappled' to both; single-limb Improved Grab keeps attacker ungrappled)
    const grappleAction = executeDnD35eCombatManeuverAction({
      ...commonParams,
      maneuver: 'grapple'
    });
    expect(grappleAction.maneuverResult.opposedSuccess).toBe(true);
    expect(grappleAction.attackerConditions).toContain('grappled');
    expect(grappleAction.defenderConditions).toContain('grappled');

    const singleLimbGrapple = executeDnD35eCombatManeuverAction({
      ...commonParams,
      maneuver: 'grapple',
      attackerBab: 26,
      singleLimbImprovedGrab: true
    });
    expect(singleLimbGrapple.maneuverResult.opposedSuccess).toBe(true);
    expect(singleLimbGrapple.maneuverResult.attackerRemainsUngrappled).toBe(true);
    expect(singleLimbGrapple.attackerConditions).not.toContain('grappled');
    expect(singleLimbGrapple.defenderConditions).toContain('grappled');

    // 7. Feint (renders defender flat-footed)
    const feintAction = executeDnD35eCombatManeuverAction({
      ...commonParams,
      maneuver: 'feint'
    });
    expect(feintAction.maneuverResult.opposedSuccess).toBe(true);
    expect(feintAction.defenderConditions).toContain('flat_footed');
  });

  it('aoe_save_payload_engine handles geometric cone targeting and Reflex Evasion parity for both special attacks and Dragon Breath', () => {
    expect(resolveTargetEvasionTier('ref', [DND35E_FEATURE_TAG.Evasion])).toBe('evasion');
    expect(resolveTargetEvasionTier('ref', [DND35E_FEATURE_TAG.ImprovedEvasion])).toBe('improved_evasion');
    expect(resolveTargetEvasionTier('fort', [DND35E_FEATURE_TAG.ImprovedEvasion])).toBe('none');

    const base = buildArena(254302);
    let { state, actorId: attackerId } = spawnFighter(base.state, 'Drake', 5, 5, 'monster', { str: 16 });
    const rogueRes = spawnFighter(state, 'Rogue', 7, 5, 'player', {
      classId: 'rogue',
      dex: 18,
      str: 10
    });
    state = rogueRes.state;
    const rogueId = rogueRes.actorId;
    // Level Rogue to 2 via live level-up pipeline so Evasion is granted authentically.
    const lvlRes = applyLevelUpToActor(state, rogueId, {
      classId: 'rogue',
      hpMethod: 'average',
      addedSkillRanks: {},
      selectedFeats: []
    });
    expect(lvlRes.success).toBe(true);
    state = lvlRes.state;
    const rogueDag = evaluateDnD35eEntityDAG(state, rogueId);
    expect(rogueDag?.selfTags.includes(DND35E_FEATURE_TAG.Evasion)).toBe(true);

    const guardRes = spawnFighter(state, 'Guard', 7, 6, 'player', { dex: 16, str: 12 });
    state = guardRes.state;
    const guardId = guardRes.actorId;
    const behindRes = spawnFighter(state, 'BehindScout', 3, 5, 'player', { dex: 10, str: 12 });
    state = behindRes.state;
    const behindId = behindRes.actorId;

    const coneBlast: DnD35SpecialAttackUnit = {
      id: 'test_ref_cone',
      name: 'Test Fire Cone',
      kind: 'breath_like',
      category: 'su',
      actionCost: 'standard',
      rangeFt: 30,
      shape: 'cone',
      saveType: 'ref',
      dcBase: 5,
      dcScaling: 'none',
      saveOutcome: 'half',
      damageDice: '6d6',
      damageType: 'fire',
      conditionDurationRounds: 1,
      effectTags: ['fire'],
      excludedTargetTagsAny: []
    };

    // 1. Geometric cone WITHOUT explicit targetEntityId: aims East toward (9,5) -> hits Guard (7,6),
    //    Rogue (7,5) takes 0 via Evasion, and BehindScout (3,5) behind the cone is completely missed!
    const rogueHpBefore = (getComponent(state, rogueId, ComponentType.Fighter) as FighterComponent).hp;
    const guardHpBefore = (getComponent(state, guardId, ComponentType.Fighter) as FighterComponent).hp;
    const behindHpBefore = (getComponent(state, behindId, ComponentType.Fighter) as FighterComponent).hp;

    const geoRes = executeLiveDnD35eSpecialAttackUnit(state, attackerId, coneBlast, {
      targetPos: { x: 9, y: 5 },
      forcedSaveRoll: 20
    });
    expect(geoRes.affectedTargetIds).toContain(guardId);
    expect(geoRes.affectedTargetIds).not.toContain(rogueId);
    expect(geoRes.affectedTargetIds).not.toContain(behindId);
    expect((getComponent(geoRes.state, rogueId, ComponentType.Fighter) as FighterComponent).hp).toBe(rogueHpBefore);
    expect((getComponent(geoRes.state, guardId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(
      guardHpBefore
    );
    expect((getComponent(geoRes.state, behindId, ComponentType.Fighter) as FighterComponent).hp).toBe(behindHpBefore);

    // 2. Live executeDragonBreathWeaponMode on authentic Red Dragon Wyrmling (shares unified AoE loop & Evasion)
    const dragonRes = spawnFighter(geoRes.state, 'Ignis', 5, 5, 'monster', {
      raceId: 'dragon_red',
      dragonAgeCategoryId: 'wyrmling'
    });
    let dragonState = dragonRes.state;
    const dragonId = dragonRes.actorId;
    const sysContent = getDnD35SystemContent(dragonState.campaign);
    const breathModes = resolveActorBreathWeaponModes(getDnD35EntityData(dragonState, dragonId), sysContent);
    expect(breathModes.modes.length).toBeGreaterThan(0);
    const fireModeId = breathModes.modes[0]!.modeId;

    const rogueHpBeforeDragon = (getComponent(dragonState, rogueId, ComponentType.Fighter) as FighterComponent).hp;
    const guardHpBeforeDragon = (getComponent(dragonState, guardId, ComponentType.Fighter) as FighterComponent).hp;
    dragonState = executeDragonBreathWeaponMode(dragonState, dragonId, fireModeId, {
      targetPos: { x: 9, y: 5 },
      forcedSaveRoll: 20,
      forcedRechargeRoll: 3
    });
    expect((getComponent(dragonState, rogueId, ComponentType.Fighter) as FighterComponent).hp).toBe(
      rogueHpBeforeDragon
    );
    expect((getComponent(dragonState, guardId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(
      guardHpBeforeDragon
    );
    expect(getDnD35EntityData(dragonState, dragonId).breathCooldownRemainingRounds).toBe(3);
  });

  it('strike_shared_phases detects critical-hit immunity from traits and immunities', () => {
    const base = buildArena(254309);
    const { state, actorId } = spawnFighter(base.state, 'Dummy', 5, 5, 'monster');
    const data = getDnD35EntityData(state, actorId);
    expect(
      isTargetImmuneToCriticalHits(
        { ...data, abilityScores: { ...data.abilityScores, con: { ...data.abilityScores.con, base: null } } },
        ['type:undead']
      )
    ).toBe(true);
    expect(isTargetImmuneToCriticalHits({ ...data, immunities: ['critical_hits'] }, ['type:humanoid'])).toBe(true);
    expect(isTargetImmuneToCriticalHits(data, ['type:elemental'])).toBe(true);
    expect(isTargetImmuneToCriticalHits(data, ['type:humanoid'])).toBe(false);
  });

  it('B9 Site 1: reach weapon attacking an adjacent enemy returns success: false and preserves actionBudget', () => {
    const base = buildArena(254303);
    let { state, actorId: lancerId } = spawnFighter(base.state, 'Lancer', 5, 5, 'player');
    const foeRes = spawnFighter(state, 'Goblin', 6, 5, 'monster');
    state = foeRes.state;
    const foeId = foeRes.actorId;
    const equipRes = grantAndEquipItemToActor(state, lancerId, 'lance');
    expect(equipRes.equipped).toBe(true);
    state = attachFreshBudget({ ...equipRes.state, engineMode: EngineMode.TurnBased }, lancerId);

    const attackRes = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: lancerId, defenderId: foeId },
      { enforceReach: true, forcedAttackRoll: 18 }
    );
    expect(attackRes.success).toBe(false);
    expect(getDnD35EntityData(attackRes.state, lancerId).actionBudget?.standardRemaining).toBe(1);
    expect(getDnD35EntityData(attackRes.state, lancerId).actionBudget?.moveRemaining).toBe(1);
  });

  it('B9 Site 2: martial strike preserves deck card & budget on block/defer and preserves mid-strike reaction spend on commit', () => {
    const base = buildArena(254304);
    let { state, actorId: warbladeId } = spawnFighter(base.state, 'Warblade', 5, 5, 'player', {
      selectedFeats: ['victors_luck']
    });
    const foeRes = spawnFighter(state, 'Target', 6, 5, 'monster');
    state = foeRes.state;
    const foeId = foeRes.actorId;

    const equipRes = grantAndEquipItemToActor(state, warbladeId, 'lance');
    state = equipRes.state;
    state = addComponent(state, warbladeId, {
      type: ComponentType.TacticalDeck,
      decks: {
        warblade: {
          deckId: 'warblade',
          knownIds: ['mountain_hammer'],
          readiedIds: ['mountain_hammer'],
          grantedIds: ['mountain_hammer'],
          expendedIds: [],
          recoveryMode: 'manual'
        }
      }
    });
    state = attachFreshBudget({ ...state, engineMode: EngineMode.TurnBased }, warbladeId);

    // 1. Adjacent target with lance (strikesAdjacent: false) -> blocked; card & budget remain untouched.
    const blocked = executeDnD35eManeuverInitiation(state, warbladeId, 'mountain_hammer', foeId, {
      forcedAttackRoll: 18
    });
    expect(blocked.success).toBe(false);
    const deckAfterBlock = getComponent(blocked.state, warbladeId, ComponentType.TacticalDeck) as TacticalDeckComponent;
    expect(deckAfterBlock.decks['warblade']?.expendedIds).toEqual([]);
    expect(getDnD35EntityData(blocked.state, warbladeId).actionBudget?.standardRemaining).toBe(1);

    // Move target to 10 ft (legal lance reach!)
    const foePos = getComponent(state, foeId, ComponentType.Position) as PositionComponent;
    state = addComponent(state, foeId, { ...foePos, x: 7, y: 5 });
    state = updateSpatialIndex(state);

    // 2. Hostile initiator vs player-controlled defender with auto_pause_prompt ward -> deferred;
    //    deck card & budget MUST remain unconsumed!
    let deferState = addComponent(state, warbladeId, {
      type: ComponentType.Faction,
      factionId: 'monster'
    });
    deferState = addComponent(deferState, foeId, {
      type: ComponentType.Faction,
      factionId: 'player'
    });
    deferState = addComponent(deferState, foeId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: base.playerId
    });
    deferState = addComponent(deferState, foeId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'status:ward_dodge': { enabled: true, trigger: 'before_melee_attack', mode: 'auto_pause_prompt' }
      }
    });
    deferState = addComponent(deferState, foeId, {
      type: ComponentType.StatusEffects,
      activeEffects: [
        {
          effectId: 'ward_dodge',
          duration: 5,
          displayName: 'Ward Dodge',
          dischargePayload: {
            triggerWindows: ['before_melee_attack'],
            actionCost: 'free',
            grantedModifiers: [
              {
                targetStat: 'ac',
                value: 4,
                bonusType: 'dodge',
                sourceId: 'spell:ward_dodge',
                origin: 'sp'
              }
            ]
          }
        }
      ]
    });
    const deferred = executeDnD35eManeuverInitiation(deferState, warbladeId, 'mountain_hammer', foeId, {
      forcedAttackRoll: 18
    });
    expect(deferred.deferred).toBe(true);
    expect(deferred.state.pendingReactionPrompt).toBeDefined();
    const deckAfterDefer = getComponent(
      deferred.state,
      warbladeId,
      ComponentType.TacticalDeck
    ) as TacticalDeckComponent;
    expect(deckAfterDefer.decks['warblade']?.expendedIds).toEqual([]);
    expect(getDnD35EntityData(deferred.state, warbladeId).actionBudget?.standardRemaining).toBe(1);

    // 3. Legal strike with mid-strike immediate/swift reroll (Victor's Luck on natural 1 miss):
    //    commit MUST preserve BOTH standardRemaining === 0 AND swiftRemaining === 0 (live budget commit)!
    const rerollState = {
      ...addComponent(state, warbladeId, {
        type: ComponentType.ResourcePool,
        pools: {
          victors_luck_reroll: { current: 1, max: 1, refreshCycle: 'rest_8h' }
        }
      } as ResourcePoolComponent),
      activeTurnEntityId: warbladeId
    };
    const struck = executeDnD35eManeuverInitiation(rerollState, warbladeId, 'mountain_hammer', foeId, {
      forcedAttackRoll: 1
    });
    expect(struck.success).toBe(true);
    const deckAfterStrike = getComponent(struck.state, warbladeId, ComponentType.TacticalDeck) as TacticalDeckComponent;
    expect(deckAfterStrike.decks['warblade']?.expendedIds).toContain('mountain_hammer');
    expect(getDnD35EntityData(struck.state, warbladeId).actionBudget?.standardRemaining).toBe(0);
    expect(getDnD35EntityData(struck.state, warbladeId).actionBudget?.swiftRemaining).toBe(0);
    expect(
      (getComponent(struck.state, warbladeId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'victors_luck_reroll'
      ]?.current
    ).toBe(0);
  });

  it('B9 Site 3: active perception preserves budget/Quick Reconnoiter on defer and preserves mid-check immediate discharge on commit', () => {
    const base = buildArena(254305);
    let { state, actorId: scoutId } = spawnFighter(base.state, 'Scout', 5, 5, 'player', {
      selectedFeats: ['quick_reconnoiter'],
      skillRanks: { spot: 4 }
    });
    state = attachFreshBudget({ ...state, engineMode: EngineMode.TurnBased }, scoutId);
    state = addComponent(state, scoutId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: base.playerId
    });
    state = addComponent(state, scoutId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'status:divine_insight': { enabled: true, trigger: 'on_skill_check', mode: 'auto_pause_prompt' }
      }
    });
    state = addComponent(state, scoutId, {
      type: ComponentType.StatusEffects,
      activeEffects: [
        {
          effectId: 'divine_insight',
          duration: 5,
          displayName: 'Divine Insight',
          dischargePayload: {
            triggerWindows: ['on_skill_check'],
            actionCost: 'free',
            grantedModifiers: [
              {
                targetStat: 'skill:spot',
                value: 5,
                bonusType: 'insight',
                sourceId: 'spell:divine_insight',
                origin: 'sp'
              }
            ]
          }
        }
      ]
    });

    // 1. Quick Reconnoiter defer leaves budget, Quick Reconnoiter free-use counter, and log clean.
    const msgCountBefore = state.messages.length;
    const res = executeActivePerceptionCheck(state, scoutId, 'spot', { dc: 10, forcedD20: 15 });
    expect(res.deferred).toBe(true);
    expect(getDnD35EntityData(res.state, scoutId).actionBudget?.moveRemaining).toBe(1);
    const docAfterDefer = getComponent(res.state, scoutId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    expect(Object.keys(docAfterDefer.triggeredReactionsUsedThisRound ?? {})).toEqual([]);
    const addedMessages = res.state.messages.slice(msgCountBefore).map((m) => m.text);
    expect(addedMessages.some((t) => t.includes('rolled 0'))).toBe(false);

    // 2. Non-Quick-Reconnoiter (move-cost Spot):
    //    (a) defer preserves moveRemaining === 1
    //    (b) non-deferred check with immediate-cost auto_trigger discharge commits BOTH moveRemaining === 0 AND swiftRemaining === 0
    const plainRes = spawnFighter(base.state, 'PlainWatcher', 8, 5, 'player', { skillRanks: { spot: 4 } });
    let plainState = attachFreshBudget({ ...plainRes.state, engineMode: EngineMode.TurnBased }, plainRes.actorId);
    const plainId = plainRes.actorId;
    plainState = addComponent(plainState, plainId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: base.playerId
    });
    plainState = addComponent(plainState, plainId, {
      type: ComponentType.StatusEffects,
      activeEffects: [
        {
          effectId: 'surge_insight',
          duration: 5,
          displayName: 'Surge Insight',
          dischargePayload: {
            triggerWindows: ['on_skill_check'],
            actionCost: 'immediate',
            grantedModifiers: [
              {
                targetStat: 'skill:spot',
                value: 6,
                bonusType: 'insight',
                sourceId: 'spell:surge_insight',
                origin: 'sp'
              }
            ]
          }
        }
      ]
    });

    const plainDeferState = addComponent(plainState, plainId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'status:surge_insight': { enabled: true, trigger: 'on_skill_check', mode: 'auto_pause_prompt' }
      }
    });
    const plainDefer = executeActivePerceptionCheck(plainDeferState, plainId, 'spot', { dc: 10, forcedD20: 15 });
    expect(plainDefer.deferred).toBe(true);
    expect(getDnD35EntityData(plainDefer.state, plainId).actionBudget?.moveRemaining).toBe(1);

    const plainAutoState = addComponent(plainState, plainId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'status:surge_insight': { enabled: true, trigger: 'on_skill_check', mode: 'auto_trigger' }
      }
    });
    const plainResolved = executeActivePerceptionCheck(plainAutoState, plainId, 'spot', { dc: 10, forcedD20: 15 });
    expect(plainResolved.deferred).toBeUndefined();
    expect(getDnD35EntityData(plainResolved.state, plainId).actionBudget?.moveRemaining).toBe(0);
    expect(getDnD35EntityData(plainResolved.state, plainId).actionBudget?.swiftRemaining).toBe(0);
  });

  it('B9 Site 4: real victors_luck reroll leaves budget untouched when exhausted and commits pool + budget when charged', () => {
    const base = buildArena(254306);
    let { state, actorId: luckId } = spawnFighter(base.state, 'Lucky', 5, 5, 'player', {
      selectedFeats: ['victors_luck']
    });
    state = attachFreshBudget({ ...state, engineMode: EngineMode.TurnBased }, luckId);
    expect(getDnD35EntityData(state, luckId).feats).toContain('victors_luck');

    // 1. Exhausted victors_luck_reroll pool (current: 0) -> MUST NOT burn immediate/swift budget!
    const exhaustedState = addComponent(state, luckId, {
      type: ComponentType.ResourcePool,
      pools: {
        victors_luck_reroll: { current: 0, max: 1, refreshCycle: 'rest_8h' }
      }
    } as ResourcePoolComponent);
    const check = validateImmediateOrSwiftAction(exhaustedState, luckId, 'immediate', true);
    expect(check.allowed).toBe(true);
    const exhaustedRes = tryExecuteDeclarativeRollReroll({
      state: exhaustedState,
      entityId: luckId,
      rollKind: 'attack',
      initialNaturalRoll: 2,
      initialTotal: 5,
      succeeded: false,
      rollLabel: 'longsword attack',
      rerollFn: () => ({ naturalRoll: 19, total: 22, succeeded: true })
    });
    expect(exhaustedRes.rerolled).toBe(false);
    expect(getDnD35EntityData(exhaustedRes.state, luckId).actionBudget?.swiftRemaining).toBe(1);
    expect(getDnD35EntityData(exhaustedRes.state, luckId).actionBudget?.immediateUsedOffTurn).toBe(false);

    // 2. Charged victors_luck_reroll pool (current: 1) -> rerolls AND commits pool (0) + swiftRemaining (0) on-turn!
    const chargedState = {
      ...addComponent(state, luckId, {
        type: ComponentType.ResourcePool,
        pools: {
          victors_luck_reroll: { current: 1, max: 1, refreshCycle: 'rest_8h' }
        }
      } as ResourcePoolComponent),
      activeTurnEntityId: luckId
    };
    const chargedRes = tryExecuteDeclarativeRollReroll({
      state: chargedState,
      entityId: luckId,
      rollKind: 'attack',
      initialNaturalRoll: 2,
      initialTotal: 5,
      succeeded: false,
      rollLabel: 'longsword attack',
      rerollFn: () => ({ naturalRoll: 19, total: 22, succeeded: true })
    });
    expect(chargedRes.rerolled).toBe(true);
    expect(chargedRes.naturalRoll).toBe(19);
    expect(getDnD35EntityData(chargedRes.state, luckId).actionBudget?.swiftRemaining).toBe(0);
    expect(
      (getComponent(chargedRes.state, luckId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'victors_luck_reroll'
      ]?.current
    ).toBe(0);

    // Verify commitValidatedActionBudget helper commits strictly when invoked.
    const committed = commitValidatedActionBudget(exhaustedRes.state, luckId, check.nextBudget);
    expect(getDnD35EntityData(committed, luckId).actionBudget?.swiftRemaining).toBe(0);
  });

  it('Lance mounted charge uses PHB p. 118 RAW and combineAbstractMultipliers in both helpers and live melee combat', () => {
    const base = buildArena(254307);
    let { state, actorId: knightId } = spawnFighter(base.state, 'Knight', 5, 5, 'player');
    const equipRes = grantAndEquipItemToActor(state, knightId, 'lance');
    expect(equipRes.equipped).toBe(true);
    state = equipRes.state;

    const knightDag = evaluateDnD35eEntityDAG(state, knightId);
    const lanceStrike = knightDag?.attackRoutine.strikes[0];
    expect(lanceStrike?.mountedChargeDamageMultiplier).toBe(2);

    // Helper math checks: PHB p. 118 RAW + combineAbstractMultipliers
    expect(
      collectMountedChargeDamageMultipliers([], ['mounted:true'], lanceStrike?.mountedChargeDamageMultiplier)
    ).toEqual([2]);
    expect(resolveMountedChargeDamageMultiplier([], ['mounted:true'], lanceStrike?.mountedChargeDamageMultiplier)).toBe(
      2
    );
    const spiritedRule = [{ id: 'sc', ruleKey: DND35E_RULE_KEY.SpiritedChargeMultiplier, value: 2 }];
    expect(
      resolveMountedChargeDamageMultiplier(spiritedRule, ['mounted:true'], lanceStrike?.mountedChargeDamageMultiplier)
    ).toBe(3);
    const factors = collectMountedChargeDamageMultipliers(
      spiritedRule,
      ['mounted:true'],
      lanceStrike?.mountedChargeDamageMultiplier
    );
    expect(combineAbstractMultipliers([...factors, 2])).toBe(4);
    expect(resolveMountedChargeDamageMultiplier(spiritedRule, [], lanceStrike?.mountedChargeDamageMultiplier)).toBe(1);

    // Live resolveDnD35eMeleeAttack mounted charge comparison (same RNG seed -> strictly x1 < x2 < x3 actual HP damage)
    const runLiveLanceCharge = (opts: { readonly mounted: boolean; readonly spiritedCharge: boolean }): number => {
      const arena = buildArena(254310);
      let s = { ...arena.state, engineMode: EngineMode.TurnBased };
      const charger = spawnFighter(s, 'Lancer', 5, 5, 'player', {
        str: 18,
        ...(opts.spiritedCharge ? { selectedFeats: ['mounted_combat', 'ride_by_attack', 'spirited_charge'] } : {})
      });
      s = charger.state;
      const target = spawnFighter(s, 'Dummy', 7, 5, 'monster', { dex: 10 });
      s = target.state;
      if (opts.mounted) {
        const mount = spawnFighter(s, 'Warhorse', 5, 5, 'player');
        s = addComponent(mount.state, charger.actorId, {
          type: ComponentType.ControllerLink,
          controllerEntityId: arena.playerId,
          mountedOnId: mount.actorId
        });
      }
      const equipped = grantAndEquipItemToActor(s, charger.actorId, 'lance');
      s = attachFreshBudget(equipped.state, charger.actorId);
      const hpBefore = (getComponent(s, target.actorId, ComponentType.Fighter) as FighterComponent).hp;
      initRNG(254399);
      const res = resolveDnD35eMeleeAttack(
        s,
        { type: IntentType.MeleeAttack, entityId: charger.actorId, defenderId: target.actorId },
        { isChargeAttack: true, forcedAttackRoll: 15 }
      );
      expect(res.success).toBe(true);
      const settled = processDnD35eDamage(res.state);
      const hpAfter = (getComponent(settled, target.actorId, ComponentType.Fighter) as FighterComponent).hp;
      return hpBefore - hpAfter;
    };

    const dmgDismounted = runLiveLanceCharge({ mounted: false, spiritedCharge: false });
    const dmgMountedRaw = runLiveLanceCharge({ mounted: true, spiritedCharge: false });
    const dmgMountedSpirited = runLiveLanceCharge({ mounted: true, spiritedCharge: true });
    expect(dmgDismounted).toBeGreaterThan(0);
    expect(dmgMountedRaw).toBeGreaterThan(dmgDismounted);
    expect(dmgMountedSpirited).toBeGreaterThan(dmgMountedRaw);
  });

  it('Turn-budget SPOC aligns Apply (order_harry / charge), RTwP selfManagedBudget energy settlement, and 3D footprint distance', () => {
    const base = buildArena(254308);
    let { state, actorId } = spawnFighter(base.state, 'Tactician', 5, 5, 'player');
    state = attachFreshBudget({ ...state, engineMode: EngineMode.TurnBased }, actorId);

    // order_harry uses swift (allowed when only swift remains, standard spent).
    const noStd = setDnD35EntityData(state, actorId, {
      ...getDnD35EntityData(state, actorId),
      actionBudget: {
        ...getDnD35EntityData(state, actorId).actionBudget!,
        standardRemaining: 0,
        moveRemaining: 0,
        swiftRemaining: 1
      }
    });
    const harryIntent = {
      type: IntentType.Apply as const,
      entityId: actorId,
      verb: 'order_harry',
      target: { type: 'entity' as const, entityId: actorId }
    };
    expect(evaluateDnD35eActorIntentAffordability(noStd, harryIntent).allowed).toBe(true);
    const harrySettled = resolveDnD35eActionEnergyCost(noStd, harryIntent, 100);
    expect(harrySettled.energyCost).toBe(100);

    // charge requires full-round (standard + move + 0 ft moved) in BOTH affordability and energy cost.
    const chargeIntent = {
      type: IntentType.Apply as const,
      entityId: actorId,
      verb: 'charge',
      target: { type: 'entity' as const, entityId: actorId }
    };
    expect(evaluateDnD35eActorIntentAffordability(state, chargeIntent).allowed).toBe(true);
    const afterCharge = resolveDnD35eActionEnergyCost(state, chargeIntent, 100);
    expect(afterCharge.energyCost).toBe(100);
    expect(getDnD35EntityData(afterCharge.state, actorId).actionBudget).toBeUndefined();

    // RTwP selfManagedBudget UseAbility (e.g., item_ability) that mutated standardRemaining: 1 -> 0
    // MUST settle HALF_ROUND_ENERGY_COST (50), NOT 0!
    const preRtwp = attachFreshBudget({ ...base.state, engineMode: EngineMode.RTwP }, actorId);
    const postRtwp = setDnD35EntityData(preRtwp, actorId, {
      ...getDnD35EntityData(preRtwp, actorId),
      actionBudget: {
        ...getDnD35EntityData(preRtwp, actorId).actionBudget!,
        standardRemaining: 0
      }
    });
    const selfManagedIntent = {
      type: IntentType.UseAbility as const,
      entityId: actorId,
      effectId: 'item_ability:999:test_act'
    };
    const rtwpSettled = resolveDnD35eActionEnergyCost(postRtwp, selfManagedIntent, 100, preRtwp);
    expect(rtwpSettled.energyCost).toBe(50);

    // O(1) 3D footprint distance parity between 2x2 Large at z=0 and 1x1 Medium at z=2.
    const largePos = { x: 4, y: 4, z: 0, footprintWidth: 2, footprintHeight: 2 };
    const medPos = { x: 7, y: 6, z: 2, footprintWidth: 1, footprintHeight: 1 };
    expect(measureFootprintToFootprintDistance3DFt(largePos, medPos)).toBe(measureDnD35Distance3DFt(5, 5, 0, 7, 6, 2));
  });
});
