import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity } from '../../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../../src/core/rng.ts';
import {
  createRoundActionBudget,
  executeDnD35eCanonicalAction
} from '../../../src/rulesets/dnd35e/action_economy.ts';
import {
  resolveAoOPushbackAndMovementHalt,
  resolveAttackRedirectionReaction
} from '../../../src/rulesets/dnd35e/action_economy_reactions.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveAttackRoll } from '../../../src/rulesets/dnd35e/combat/attack_roll.ts';
import {
  collectActorMetaBreathFeats,
  executeDnD35eSpecialAttackUnit
} from '../../../src/rulesets/dnd35e/combat/breath_weapon_resolver.ts';
import {
  executeDnD35eSpringAttackFlow,
  resolveActorChargeBonusProfile,
  validateChargePathWithTurns
} from '../../../src/rulesets/dnd35e/combat/charge_resolver.ts';
import {
  evaluateDeclarativeWeaponStrikeRiders,
  tickDelayedSecondarySaveRiders
} from '../../../src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts';
import { buildFullAttackSequence } from '../../../src/rulesets/dnd35e/combat/full_attack_sequence.ts';
import { executeDnD35eCombatManeuverAction } from '../../../src/rulesets/dnd35e/combat/maneuvers_conditions.ts';
import { executeBreakObjectStandardAction } from '../../../src/rulesets/dnd35e/combat/object_durability_resolver.ts';
import { resolveStunningFistStrike } from '../../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { resolveCarryingCapacityWithGravityAndModifiers } from '../../../src/rulesets/dnd35e/equipment_physics.ts';
import {
  computeAoEAffectedSquares,
  computeAoEAffectedSquares3D
} from '../../../src/rulesets/dnd35e/magic/aoe_rest.ts';
import { resolveTypedModifiers } from '../../../src/rulesets/dnd35e/modifiers/stacking_engine.ts';
import { evaluatePrerequisiteAST } from '../../../src/rulesets/dnd35e/prerequisites.ts';
import { spendActorActionPointForD20Roll } from '../../../src/rulesets/dnd35e/progression/action_points.ts';
import { resolveElevationAndFallMovementRiders } from '../../../src/rulesets/dnd35e/spatial/dnd35e_spatial_3d.ts';
import { resolveActorMeleeReachBand } from '../../../src/rulesets/dnd35e/spatial/footprint_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import {
  ComponentType,
  type StructuralComponent
} from '../../../src/types/components.types.ts';
import type { EntityId } from '../../../src/types/game-state.types.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

describe('Milestone 220 — Tasks 220.1, 220.2 & 220.3 (Action Taxonomy, Ranged, Maneuvers, Charge, Reactions, Movement & Riders)', () => {
  test('Task 220.1: Canonical Action Taxonomy Orchestrator, Ranged Increments/Cover, Combat Maneuver State Transitions & Emanation Zones', () => {
    initRNG('m220-task-220-1');
    const budget = createRoundActionBudget({
      tacticalSpeedFt: 30,
      dexModifier: 2,
      hasCombatReflexes: false
    });

    // 1. Canonical Action Taxonomy Orchestrator (cartridge:action-taxonomy-orchestrator)
    const swiftRes = executeDnD35eCanonicalAction({
      budget,
      actionId: 'activate_boost',
      actionCost: 'swift',
      provokesAoO: false,
      executeEffect: () => 'boost_active'
    });
    expect(swiftRes.allowed).toBe(true);
    expect(swiftRes.budget.swiftRemaining).toBe(0);
    expect(swiftRes.result).toBe('boost_active');

    const moveRes = executeDnD35eCanonicalAction({
      budget: swiftRes.budget,
      actionId: 'first_move',
      actionCost: 'move',
      provokesAoO: false,
      executeEffect: () => 'moved_once'
    });
    expect(moveRes.allowed).toBe(true);
    const secondMoveUsingStandard = executeDnD35eCanonicalAction({
      budget: moveRes.budget,
      actionId: 'second_move_via_standard',
      actionCost: 'move',
      provokesAoO: false,
      executeEffect: () => 'moved_twice'
    });
    expect(secondMoveUsingStandard.allowed).toBe(true);
    expect(secondMoveUsingStandard.budget.standardRemaining).toBe(0);

    // 2. Ranged Weapon Attack Pipeline (cartridge:ranged-weapon-attack-pipeline)
    const rangedRoll = resolveAttackRoll({
      attackBonus: 5,
      targetAC: 19,
      weaponDice: '1d8',
      strModifier: 0,
      handedness: 'two_handed',
      flatDamageBonus: 0,
      critThreatMin: 20,
      critMultiplier: 3,
      concealmentMissChancePercent: 0,
      forcedAttackRoll: 15
    });
    expect(rangedRoll.totalAttackRoll).toBe(20);
    expect(rangedRoll.hit).toBe(true);

    // 3. Live Combat Maneuver Orchestration (cartridge:maneuver-state-orchestration)
    const grappleStart = executeDnD35eCombatManeuverAction({
      maneuver: 'grapple',
      attackerBab: 6,
      attackerStrMod: 4,
      attackerTouchAttackBonus: 10,
      attackerSize: 'medium',
      defenderBab: 1,
      defenderStrOrDexMod: 0,
      defenderSize: 'medium',
      defenderTouchAC: 10,
      hasImprovedManeuverFeat: true,
      attackerConditions: [],
      defenderConditions: [],
      forcedTouchRoll: 15,
      forcedOpposedRolls: { rollA: 15, rollB: 5 }
    });
    expect(grappleStart.maneuverResult.opposedSuccess).toBe(true);
    expect(grappleStart.attackerConditions).toContain('grappled');
    expect(grappleStart.defenderConditions).toContain('grappled');

    const bullRush = executeDnD35eCombatManeuverAction({
      maneuver: 'bull_rush',
      attackerBab: 8,
      attackerStrMod: 10,
      attackerTouchAttackBonus: 12,
      attackerSize: 'large',
      defenderBab: 2,
      defenderStrOrDexMod: 0,
      defenderSize: 'medium',
      defenderTouchAC: 10,
      hasImprovedManeuverFeat: true,
      attackerConditions: [],
      defenderConditions: [],
      attackerPos: { x: 2, y: 2 },
      defenderPos: { x: 3, y: 2 },
      forcedOpposedRolls: { rollA: 16, rollB: 4 }
    });
    expect(bullRush.maneuverResult.opposedSuccess).toBe(true);
    expect(bullRush.defenderPos.x).toBeGreaterThan(3);

    // 4. AoE Emanation Geometry & Persistent Aura Zones (cartridge:aoe-emanation-support)
    const emanationTiles = computeAoEAffectedSquares(
      'emanation',
      { x: 5, y: 5 },
      { x: 5, y: 5 },
      10,
      () => false
    );
    expect(emanationTiles.length).toBeGreaterThan(9);
    const emanation3D = computeAoEAffectedSquares3D(
      'emanation',
      { x: 5, y: 5, z: 0 },
      { x: 5, y: 5, z: 0 },
      10,
      () => false
    );
    expect(emanation3D.length).toBeGreaterThan(emanationTiles.length);
  });

  test('Task 220.2: Action Point Spend, Charge Profiles & Single-Turn Path, Spring Attack, Cover Denial, Reactions, Rerolls & Special Attacks', () => {
    initRNG('m220-task-220-2');

    // 1. Live Action-Point Spend (cartridge:action-point-spend-live-pipeline)
    const apRes = spendActorActionPointForD20Roll({
      characterLevel: 8,
      mode: 'eberron',
      currentPoolPoints: 3,
      actionPointSpentThisRound: false,
      forcedRolls: [3, 6]
    });
    expect(apRes.allowed).toBe(true);
    expect(apRes.bonus).toBe(6);
    expect(apRes.remainingPool).toBe(2);

    // 2. Charge Bonus Profiles & Single-Turn Charge Paths (cartridge:charge-bonus-profile-selection, cartridge:charge-path-single-turn-allowance)
    const bestCharge = resolveActorChargeBonusProfile({
      availableProfiles: [
        {
          profileId: 'reckless_charge',
          name: 'Reckless Charge',
          attackBonus: 4,
          acPenalty: -4,
          damageMultiplier: 1,
          bonusDamageFlat: 0,
          maxPathTurns: 1,
          minTurnDistanceFt: 10,
          requiresFirstRound: false
        }
      ],
      isFirstRoundOfCombat: true
    });
    expect(bestCharge.attackBonus).toBe(4);
    expect(bestCharge.maxPathTurns).toBe(1);

    const straightTurnPath = validateChargePathWithTurns({
      waypoints: [
        { x: 0, y: 0 },
        { x: 2, y: 0 },
        { x: 2, y: 2 }
      ],
      maxPathTurns: 1,
      minTurnDistanceFt: 10,
      maxChargeDistanceFt: 60
    });
    expect(straightTurnPath.valid).toBe(true);
    expect(straightTurnPath.turnCount).toBe(1);

    // 3. Spring Attack Move-Attack-Move (cartridge:spring-attack-move-attack-flow)
    const springRes = executeDnD35eSpringAttackFlow({
      hasSpringAttackFeat: true,
      isWearingHeavyArmor: false,
      tacticalSpeedFt: 30,
      preAttackDistanceFt: 15,
      postAttackDistanceFt: 15,
      attackBonus: 10,
      targetAC: 15,
      forcedAttackRoll: 12
    });
    expect(springRes.allowed).toBe(true);
    expect(springRes.hit).toBe(true);
    expect(springRes.provokesAoOFromTarget).toBe(false);

    // 4. AoO Pushback/Halt & Reaction Attack Redirection (cartridge:aoo-pushback-opposed-strength-displacement, cartridge:attack-redirection-reaction-action)
    const moverBudget = createRoundActionBudget({
      tacticalSpeedFt: 30,
      dexModifier: 2,
      hasCombatReflexes: false
    });
    const pushbackRes = resolveAoOPushbackAndMovementHalt({
      mode: 'opposed_strength_pushback',
      damageDealt: 12,
      reactorOpposedStrTotal: 19,
      moverOpposedStrTotal: 11,
      moverBudget
    });
    expect(pushbackRes.movementHalted).toBe(true);
    expect(pushbackRes.pushedBackFt).toBe(5);

    const defenderBudget = createRoundActionBudget({
      tacticalSpeedFt: 30,
      dexModifier: 2,
      hasCombatReflexes: false
    });
    const redirectRes = resolveAttackRedirectionReaction({
      defenderBudget,
      consumeKind: 'immediate',
      incomingAttackTotal: 18,
      candidateTargets: [
        {
          entityId: 99 as EntityId,
          ac: 16,
          isAdjacentAndInReach: true
        }
      ]
    });
    expect(redirectRes.redirected).toBe(true);
    expect(redirectRes.hitsNewTarget).toBe(true);
    expect(redirectRes.updatedDefenderBudget.immediateUsedOffTurn).toBe(true);

    // 5. Miss Rerolls & Take-10/Iterative Gating (cartridge:attack-roll-reroll-on-miss, cartridge:attack-take10-and-iterative-gating)
    const rerollRes = resolveAttackRoll({
      attackBonus: 12,
      targetAC: 20,
      weaponDice: '1d8',
      strModifier: 4,
      handedness: 'one_handed',
      flatDamageBonus: 0,
      critThreatMin: 20,
      critMultiplier: 2,
      forcedAttackRoll: 3,
      rerollOnMiss: {
        bonusDelta: -2,
        forcedReroll: 14
      }
    });
    expect(rerollRes.rerolledMiss).toBe(true);
    expect(rerollRes.hit).toBe(true);

    const take10Roll = resolveAttackRoll({
      attackBonus: 12,
      targetAC: 20,
      weaponDice: '1d8',
      strModifier: 0,
      handedness: 'two_handed',
      flatDamageBonus: 0,
      critThreatMin: 20,
      critMultiplier: 3,
      take10OnAttackRoll: true
    });
    expect(take10Roll.naturalAttackRoll).toBe(10);
    expect(take10Roll.hit).toBe(true);

    const gatedSequence = buildFullAttackSequence({
      totalBab: 16,
      baseAttackModifier: 20,
      overrides: {
        disableIterativeAttacks: true,
        extraPrimaryFullBabAttacks: 1,
        perWeaponExtraAttackPenalty: -2
      }
    });
    expect(gatedSequence.entries.length).toBe(1);
    expect(gatedSequence.entries[0]?.attackBonus).toBe(18);

    // 6. Generic Creature Special Attacks (cartridge:generic-special-attack-effect-units, cartridge:special-attack-live-verification)
    const gazeRes = executeDnD35eSpecialAttackUnit({
      unit: {
        attackId: 'medusa_gaze',
        name: 'Petrifying Gaze',
        kind: 'gaze',
        saveType: 'fort',
        dcBase: 10,
        dcScaling: 'half_hd',
        dcAbility: 'cha',
        conditionId: 'petrified'
      },
      attackerHd: 6,
      attackerAbilityMod: 3,
      targetSaveModifier: 2,
      forcedSaveRoll: 8
    });
    expect(gazeRes.saveDc).toBe(16);
    expect(gazeRes.saveSucceeded).toBe(false);
    expect(gazeRes.appliedConditionId).toBe('petrified');
  });

  test('Task 220.3: Movement-Mode Speeds, Elevation/Fall Riders, Natural Reach, Gravity Capacity, Designated Dodge, 7 Weapon Riders, Breath/Stunning & Break-Object', () => {
    initRNG('m220-task-220-3');
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);
    const [s1, actorId] = createEntity(state);
    state = addComponent(s1, actorId, {
      type: ComponentType.Position,
      x: 2,
      y: 2,
      z: 0
    });
    state = addComponent(state, actorId, {
      type: ComponentType.Fighter,
      hp: 40,
      maxHp: 40,
      attack: 5,
      defense: 15,
      level: 5,
      xp: 0,
      xpGiven: 0
    });
    const baseDnd = getDnD35EntityData(state, actorId);
    state = setDnD35EntityData(state, actorId, {
      ...baseDnd,
      actionBudget: createRoundActionBudget({
        tacticalSpeedFt: 30,
        dexModifier: 2,
        hasCombatReflexes: false
      }),
      movementModes: { land: 30, fly: 60 },
      statModifiers: [
        {
          targetStat: 'fly_speed',
          bonusType: 'enhancement',
          value: 30,
          sourceId: 'greater_wings',
          sourcePath: 'feat:greater_wings/fly_speed'
        },
        {
          targetStat: 'natural_weapon_reach',
          bonusType: 'untyped',
          value: 5,
          sourceId: 'extended_reach',
          sourcePath: 'feat:extended_reach/reach'
        },
        {
          targetStat: 'break_object_check',
          bonusType: 'competence',
          value: 4,
          sourceId: 'Mighty_Ram',
          sourcePath: 'feat:mighty_ram/break'
        }
      ]
    });

    // 1. Movement-Mode Speeds & min_movement_speed Prerequisite (cartridge:movement-mode-speed-modifier-and-prerequisite)
    const dagEval = evaluateDnD35eEntityDAG(state, actorId);
    const speeds = dagEval?.dagResult.derivedMovementSpeedsFt ?? { land: 30 };
    expect(speeds.fly).toBe(90);

    const prereqCheck = evaluatePrerequisiteAST(
      { type: 'min_movement_speed', mode: 'fly', minSpeedFt: 60 },
      {
        abilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        totalBab: 1,
        feats: [],
        skillRanks: {},
        classLevels: {},
        characterLevel: 1,
        size: 'medium',
        movementSpeedsFt: speeds
      }
    );
    expect(prereqCheck).toBe(true);

    // 2. Elevation/Fall Movement Riders (cartridge:elevation-and-fall-movement-riders)
    const elevRes = resolveElevationAndFallMovementRiders({
      fromZ: 4,
      toZ: 0,
      feetPerZLevel: 5,
      isPurposefulDrop: true,
      jumpCheckTotal: 18,
      tumbleCheckTotal: 16,
      isDiveAttack: true
    });
    expect(elevRes.fallDistanceFt).toBe(20);
    expect(elevRes.effectiveLethalFallDice6).toBe(0);
    expect(elevRes.highGroundMeleeAttackBonus).toBe(1);
    expect(elevRes.diveAttackDamageMultiplier).toBe(2);

    // 3. Natural Weapon Reach Modifier (cartridge:natural-weapon-reach-modifier)
    const reachBand = resolveActorMeleeReachBand(state, actorId, dagEval);
    expect(reachBand.naturalReachFt).toBe(10);

    // 4. Carrying Capacity Multiplier & Plane Gravity Tags (cartridge:carrying-capacity-and-plane-gravity-modifiers)
    const capRes = resolveCarryingCapacityWithGravityAndModifiers({
      baseLightMaxLb: 100,
      baseMediumMaxLb: 200,
      baseHeavyMaxLb: 300,
      planeGravityTag: 'gravity:light',
      statModifiers: [
        {
          targetStat: 'carrying_capacity_multiplier',
          bonusType: 'untyped',
          value: 2,
          sourceId: 'natural_heavyweight'
        }
      ]
    });
    expect(capRes.effectiveMultiplier).toBe(4);
    expect(capRes.heavyMaxLb).toBe(1200);

    // 5. Designated-Opponent Conditional Dodge AC (cartridge:designated-opponent-conditional-dodge-ac)
    const dodgeMods = [
      {
        targetStat: 'ac',
        bonusType: 'dodge' as const,
        value: 1,
        sourceId: 'feat:dodge',
        condition: { targetTagsAll: ['target:designated_opponent'] }
      }
    ];
    expect(resolveTypedModifiers(dodgeMods, { isDesignatedOpponent: false })).toBe(0);
    expect(resolveTypedModifiers(dodgeMods, { isDesignatedOpponent: true })).toBe(1);

    // 6. 7 Declarative Weapon Strike Riders
    const riderRes = evaluateDeclarativeWeaponStrikeRiders({
      riders: [
        {
          kind: 'crit_gated_save',
          id: 'stunning_crit',
          saveType: 'fort',
          dcBase: 10,
          dcHalfHd: true,
          dcAbility: 'str',
          conditionId: 'stunned',
          durationRounds: 1
        },
        {
          kind: 'delayed_secondary_save',
          id: 'venom_secondary',
          delayRounds: 2,
          saveType: 'fort',
          dc: 18,
          conditionId: 'paralyzed'
        },
        {
          kind: 'encounter_hit_milestone',
          id: 'three_hit_stagger',
          hitThreshold: 2,
          conditionId: 'staggered',
          durationRounds: 2
        },
        {
          kind: 'aligned_damage',
          id: 'holy_smite_rider',
          alignmentTag: 'good',
          requiredTargetTagsAny: ['alignment:evil'],
          damageDice: '2d6',
          damageType: 'positive'
        },
        {
          kind: 'per_weapon_extra_attack',
          id: 'lightning_mace',
          extraAttacks: 1,
          attackPenaltyAll: -2,
          requiredWeaponTagsAny: []
        },
        {
          kind: 'sustained_damage',
          id: 'acidic_burn',
          damageDice: '1d6',
          damageType: 'acid'
        },
        {
          kind: 'dr_penetration',
          id: 'silver_blessing',
          bypassTags: ['silver', 'good']
        }
      ],
      isCriticalConfirmed: true,
      attackerHd: 8,
      attackerAbilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 1, cha: 0 },
      defenderSaveMods: { fort: 2, ref: 1, will: 1 },
      defenderTags: ['alignment:evil'],
      weaponTags: ['weapon:mace'],
      priorHitsOnTarget: 1,
      currentRound: 1,
      forcedSaveRoll: 5
    });
    expect(riderRes.appliedConditions.map((c) => c.conditionId)).toContain('stunned');
    expect(riderRes.appliedConditions.map((c) => c.conditionId)).toContain('staggered');
    expect(riderRes.bonusAlignedDamage).toBeGreaterThanOrEqual(2);
    expect(riderRes.extraWeaponAttacksGranted).toBe(1);
    expect(riderRes.bypassDrTagsGranted).toEqual(['silver', 'good']);
    expect(riderRes.queuedDelayedSaves.length).toBe(1);
    expect(riderRes.queuedSustainedDamage.length).toBe(1);

    const ticked = tickDelayedSecondarySaveRiders(
      riderRes.queuedDelayedSaves,
      3,
      { fort: 2, ref: 1, will: 1 },
      4
    );
    expect(ticked.remainingQueuedSaves.length).toBe(0);
    expect(ticked.triggeredConditions[0]?.conditionId).toBe('paralyzed');

    // 7. Signed Breath Cooldown Deltas & Metabreath Shape Swap (cartridge:breath-cooldown-sign-adjustment, cartridge:metabreath-shape-swap)
    const metaBreathFeats = collectActorMetaBreathFeats(
      {
        ...getDnD35EntityData(state, actorId),
        feats: ['shape_breath', 'recover_breath']
      },
      {
        races: {},
        classes: {},
        feats: {
          shape_breath: {
            id: 'shape_breath',
            name: 'Shape Breath',
            sourceOrigin: 'non_srd',
            description: '',
            isFighterBonusFeat: false,
            hdTieredEffects: [],
            modifiers: [],
            mountModifiers: [],
            ruleOverrides: [],
            activatedAbilities: [],
            specialAttacks: [],
            weaponStrikeRiders: [],
            metaBreathProfile: {
              toggleId: 'shape_breath',
              name: 'Shape Breath',
              damageMultiplier: 1,
              extraCooldownRounds: 1,
              shapeOverride: 'cone'
            }
          },
          recover_breath: {
            id: 'recover_breath',
            name: 'Recover Breath',
            sourceOrigin: 'non_srd',
            description: '',
            isFighterBonusFeat: false,
            hdTieredEffects: [],
            modifiers: [],
            mountModifiers: [],
            ruleOverrides: [],
            activatedAbilities: [],
            specialAttacks: [],
            weaponStrikeRiders: [],
            metaBreathProfile: {
              toggleId: 'recover_breath',
              name: 'Recover Breath',
              damageMultiplier: 1,
              extraCooldownRounds: 0,
              cooldownDeltaRounds: -1
            }
          }
        },
        skills: {},
        spells: {}
      }
    );
    expect(
      metaBreathFeats.find((f) => f.id === 'shape_breath')?.metaBreathProfile?.shapeOverride
    ).toBe('cone');
    expect(
      metaBreathFeats.find((f) => f.id === 'recover_breath')?.metaBreathProfile?.cooldownDeltaRounds
    ).toBe(-1);

    // 8. Stunning Fist Use Economy (cartridge:stunning-fist-use-economy)
    const stunHit = resolveStunningFistStrike({
      currentUses: 3,
      attackerHd: 8,
      wisMod: 4,
      specialAbilityDcBonus: 0,
      attackHit: true,
      targetFortSaveMod: 2,
      targetTags: [],
      forcedSaveRoll: 10
    });
    expect(stunHit.remainingUses).toBe(2);
    expect(stunHit.saveDc).toBe(18);
    expect(stunHit.stunned).toBe(true);

    // 9. Break-Object Ability Check Action (cartridge:break-object-ability-check-action)
    const [s2, doorId] = createEntity(state);
    const doorStructural: StructuralComponent = {
      type: ComponentType.Structural,
      materialTag: 'wood',
      hardness: 5,
      hp: 10,
      maxHp: 20,
      breakDc: 15,
      isOpen: false,
      ruined: false
    };
    state = addComponent(s2, doorId, doorStructural);
    const breakRes = executeBreakObjectStandardAction(state, actorId, doorId, {
      forcedD20: 15
    });
    expect(breakRes.success).toBe(true);
    expect(getDnD35EntityData(breakRes.state, actorId).actionBudget?.standardRemaining).toBe(0);
  });
});
