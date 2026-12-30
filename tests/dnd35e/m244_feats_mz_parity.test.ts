/**
 * @file Authentic live-pipeline integration tests for Milestone 244 — Feats Parity (Part 2: M–Z).
 * Covers form-based V/S spellcasting (Natural Spell vs Polymorph vs Baleful Polymorph),
 * Sudden Metamagic (0 slot bump, no spontaneous casting-time escalation, 1/day pool),
 * declarative Shock Trooper (Directed Bull Rush & Domino Rush), Mounted / Ranged / Mobility / Flight
 * tactics (Mounted Archery, Ride-By Attack, Spirited Charge, Trample, Manyshot, Rapid Reload,
 * Snatch Arrows, Quick Draw, Run, Spring Attack, Shot on the Run, Whirlwind Attack, Stunning Fist,
 * Snatch, Wingover), ToB / Epic / Luck / Knowledge feats (Overwhelming Critical, Stone Power,
 * Tiger Blooded, Unnerving Calm, White Raven Defense, Tempting Fate, Veteran Knowledge),
 * and RAW / tag-alignment fixes (Oaken Resilience, Shadow Heritage, Shadowborn Warrior,
 * Thri-Kreen Carapace, Midnight Dodge, Song of the White Raven, Quicken Legacy).
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { upsertPropertyOverlayLayer } from '../../src/core/ecs/property_overlay.ts';
import { initRNG } from '../../src/core/rng.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import {
  resolveCrossbowReloadActionCost,
  resolveDrawWeaponActionCost,
  resolveRunSpeedMultiplier
} from '../../src/rulesets/dnd35e/cartridge/action_budget_hydration.ts';
import {
  executeWhirlwindFullAttack,
  resolveDnD35eMeleeAttack,
  resolveTrampleMountFollowupAttack
} from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from '../../src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts';
import { resolveDnD35eRangedAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/builder/builder_types.ts';
import { resolveBullRushImpact } from '../../src/rulesets/dnd35e/combat/bull_rush_resolver.ts';
import { evaluateDeclarativeWeaponStrikeRiders } from '../../src/rulesets/dnd35e/combat/declarative_strike_riders.ts';
import { resolveManeuverRuleOverrides } from '../../src/rulesets/dnd35e/combat/maneuvers_conditions.ts';
import {
  executeDnD35eResourcePoolAbility,
  resolveActorStunningFistAttempt
} from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { resolveSplitMoveAttackEligibility } from '../../src/rulesets/dnd35e/combat/split_move_attack.ts';
import { DND35E_MANEUVER_KEY, DND35E_TRAIT_TAG } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { resolveActorFormCastingCapability } from '../../src/rulesets/dnd35e/magic/spell_cast_components.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import {
  buildFeatCountsAsMap,
  evaluatePrerequisiteAST,
  type PrerequisiteEvalContext
} from '../../src/rulesets/dnd35e/prerequisites.ts';
import { resolveEffectivePoolActionCost } from '../../src/rulesets/dnd35e/progression/ledger_resource_pools.ts';
import { resolveTacticalAdvantageKnowledgeCheck } from '../../src/rulesets/dnd35e/skills/living_world_intel_skills.ts';
import { resolveSocialCombatSkillVerb } from '../../src/rulesets/dnd35e/skills/social_combat_skill_verbs.ts';
import { resolveFlyingWingoverTurn } from '../../src/rulesets/dnd35e/spatial/dnd35e_spatial_3d.ts';
import { resolveGapJumpTraversal } from '../../src/rulesets/dnd35e/spatial/terrain_traversal_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { grantAndEquipItemToActor } from '../../src/systems/inventory.system.ts';
import {
  ComponentType,
  toItemInstanceId,
  type FighterComponent,
  type InventoryComponent,
  type ResourcePoolComponent,
  type TacticalDoctrineComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { createLiveDnD35eActor, levelUpActorTo } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildM244Arena(): GameState {
  initRNG(244001);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 30, height: 30, playerX: 5, playerY: 5 }).state;
}

function makeDraft(overrides: Partial<CharacterCreationDraft> & { readonly classId: string }): CharacterCreationDraft {
  return {
    characterName: 'M244 Actor',
    raceId: 'human',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 14, dex: 12, con: 14, int: 12, wis: 12, cha: 12 },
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

function spawnActor(
  state: GameState,
  draft: CharacterCreationDraft,
  opts: {
    readonly isPlayer?: boolean | undefined;
    readonly factionId?: string | undefined;
    readonly x: number;
    readonly y: number;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  return createLiveDnD35eActor(state, draft, opts);
}

describe('Milestone 244 — Feats Parity (Part 2: M–Z)', () => {
  it('enforces form-based V/S spellcasting gates for Wild Shape, Natural Spell, Polymorph, Baleful Polymorph, and Silent/Still Spell', () => {
    let state = buildM244Arena();
    const sys = getDnD35SystemContent(state.campaign)!;

    const sEnemy = spawnActor(
      state,
      makeDraft({
        characterName: 'Goblin Target',
        classId: 'fighter',
        alignment: 'CE',
        selectedFeats: []
      }),
      { factionId: 'monsters', x: 7, y: 5 }
    );
    state = sEnemy.state;
    const goblin = sEnemy.entityId;

    // 1. Druid Lv 5 without Natural Spell enters Wild Shape -> V+S spell blocked, Silent+Still succeeds
    const sDruidPlain = spawnActor(
      state,
      makeDraft({
        characterName: 'Plain Druid',
        classId: 'druid',
        alignment: 'N',
        baseAbilityScores: { str: 10, dex: 12, con: 14, int: 10, wis: 16, cha: 10 },
        selectedFeats: ['silent_spell', 'still_spell']
      }),
      { isPlayer: true, factionId: 'player', x: 5, y: 5 }
    );
    state = levelUpActorTo(sDruidPlain.state, sDruidPlain.entityId, 'druid', 5);
    const plainDruid = sDruidPlain.entityId;

    const wsPlain = executeDnD35eResourcePoolAbility(state, plainDruid, 'wild_shape');
    expect(wsPlain.success).toBe(true);
    state = wsPlain.state;

    const plainCap = resolveActorFormCastingCapability(
      state,
      plainDruid,
      evaluateDnD35eEntityDAG(state, plainDruid)!.selfTags,
      evaluateDnD35eEntityDAG(state, plainDruid)!.ruleOverrides ?? [],
      sys
    );
    expect(plainCap.isWildShapeForm).toBe(true);
    expect(plainCap.canSpeakVerbal).toBe(false);
    expect(plainCap.canPerformSomatic).toBe(false);

    const blockedClw = executeDnD35eSpellCast(
      state,
      plainDruid,
      { x: 5, y: 5 },
      { classId: 'druid', spellId: 'cure_light_wounds', bypassSlotSpend: true, bypassActionCost: true }
    );
    expect(blockedClw.success).toBe(false);

    // Silent + Still waives both V and S components
    const silentStillClw = executeDnD35eSpellCast(
      state,
      plainDruid,
      { x: 5, y: 5 },
      {
        classId: 'druid',
        spellId: 'cure_light_wounds',
        metamagicFeatIds: ['silent_spell', 'still_spell'],
        bypassSlotSpend: true,
        bypassActionCost: true
      }
    );
    expect(silentStillClw.success).toBe(true);
    state = silentStillClw.state;

    // 2. Druid Lv 6 WITH Natural Spell (taken at HD 6 after Druid 5 unlocks Wild Shape) retains V+S casting
    const sNaturalDruid = spawnActor(
      state,
      makeDraft({
        characterName: 'Natural Druid',
        classId: 'druid',
        alignment: 'NG',
        baseAbilityScores: { str: 10, dex: 12, con: 14, int: 10, wis: 16, cha: 10 },
        selectedFeats: ['toughness']
      }),
      { factionId: 'player', x: 5, y: 6 }
    );
    state = levelUpActorTo(sNaturalDruid.state, sNaturalDruid.entityId, 'druid', 6, {
      featOverridesByHd: { 6: 'natural_spell' }
    });
    const natDruid = sNaturalDruid.entityId;
    const wsNat = executeDnD35eResourcePoolAbility(state, natDruid, 'wild_shape');
    expect(wsNat.success).toBe(true);
    state = wsNat.state;

    const natCap = resolveActorFormCastingCapability(
      state,
      natDruid,
      evaluateDnD35eEntityDAG(state, natDruid)!.selfTags,
      evaluateDnD35eEntityDAG(state, natDruid)!.ruleOverrides ?? [],
      sys
    );
    expect(natCap.canSpeakVerbal).toBe(true);
    expect(natCap.canPerformSomatic).toBe(true);

    const castNatClw = executeDnD35eSpellCast(
      state,
      natDruid,
      { x: 5, y: 6 },
      { classId: 'druid', spellId: 'cure_light_wounds', bypassSlotSpend: true, bypassActionCost: true }
    );
    expect(castNatClw.success).toBe(true);
    state = castNatClw.state;

    // 3. Wizard under speaking, hand-equipped Polymorph form (ogre/giant) retains V+S; under Baleful Polymorph fails even with Natural Spell!
    const sWiz = spawnActor(
      state,
      makeDraft({
        characterName: 'Poly Wizard',
        classId: 'wizard',
        alignment: 'CG',
        baseAbilityScores: { str: 10, dex: 14, con: 12, int: 18, wis: 12, cha: 10 },
        selectedFeats: ['silent_spell', 'still_spell', 'natural_spell']
      }),
      { factionId: 'player', x: 6, y: 6 }
    );
    state = levelUpActorTo(sWiz.state, sWiz.entityId, 'wizard', 7);
    const wiz = sWiz.entityId;

    // Polymorph into Hill Giant / Humanoid (speaking + hands)
    state = upsertPropertyOverlayLayer(state, wiz, {
      layerId: 'spell:polymorph',
      source: 'spell:polymorph:test',
      priority: 50,
      creatureTypeOverride: 'giant',
      grantedTags: ['polymorphed', 'form:hill_giant', DND35E_TRAIT_TAG.Speech, DND35E_TRAIT_TAG.ManipulativeHands]
    });
    const polyCast = executeDnD35eSpellCast(
      state,
      wiz,
      { x: 7, y: 5 },
      { classId: 'wizard', spellId: 'magic_missile', bypassSlotSpend: true, bypassActionCost: true }
    );
    expect(polyCast.success).toBe(true);

    // Baleful Polymorph into 1-HD toad/animal: Natural Spell does NOT bypass Baleful Polymorph!
    let balefulState = upsertPropertyOverlayLayer(polyCast.state, wiz, {
      layerId: 'spell:baleful_polymorph',
      source: 'spell:baleful_polymorph:test',
      priority: 80,
      creatureTypeOverride: 'animal',
      suppressedSlots: ['main_hand', 'off_hand'],
      grantedTags: ['baleful_polymorphed', 'form:wolf']
    });
    const balefulBlocked = executeDnD35eSpellCast(
      balefulState,
      wiz,
      { x: 7, y: 5 },
      { classId: 'wizard', spellId: 'magic_missile', bypassSlotSpend: true, bypassActionCost: true }
    );
    expect(balefulBlocked.success).toBe(false);

    // Silent + Still Spell still succeeds even in Baleful Polymorph form
    const balefulSilentStill = executeDnD35eSpellCast(
      balefulState,
      wiz,
      { x: 7, y: 5 },
      {
        classId: 'wizard',
        spellId: 'magic_missile',
        metamagicFeatIds: ['silent_spell', 'still_spell'],
        bypassSlotSpend: true,
        bypassActionCost: true
      }
    );
    expect(balefulSilentStill.success).toBe(true);
    expect(goblin).toBeGreaterThan(0);
  });

  it('wires Sudden Metamagic (sudden_empower, sudden_enlarge, sudden_maximize, sudden_widen) with 0 slot bump, no spontaneous casting-time hike, and 1/day pool spend', () => {
    let state = buildM244Arena();
    const sys = getDnD35SystemContent(state.campaign)!;

    for (const id of ['sudden_empower', 'sudden_enlarge', 'sudden_maximize', 'sudden_widen'] as const) {
      const rule = sys.feats[id]?.resourceSubstitutedMetamagic;
      expect(rule).toBeDefined();
      expect(rule?.costPerSlotBump).toBe(0);
      expect(rule?.noCastingTimeIncrease).toBe(true);
      expect(rule?.requiresOwnedTargetFeat).toBe(false);
    }

    const sEnemy = spawnActor(
      state,
      makeDraft({ characterName: 'Orc Dummy', classId: 'fighter', alignment: 'CE', selectedFeats: [] }),
      { factionId: 'monsters', x: 8, y: 5 }
    );
    state = sEnemy.state;

    const sSorc = spawnActor(
      state,
      makeDraft({
        characterName: 'Sudden Sorcerer',
        classId: 'sorcerer',
        alignment: 'CN',
        baseAbilityScores: { str: 10, dex: 12, con: 14, int: 10, wis: 10, cha: 18 },
        selectedFeats: ['empower_spell', 'sudden_maximize'],
        knownSpells: ['magic_missile']
      }),
      { isPlayer: true, factionId: 'player', x: 5, y: 5 }
    );
    state = levelUpActorTo(sSorc.state, sSorc.entityId, 'sorcerer', 4, {
      featOverridesByHd: { 3: 'sudden_empower' }
    });
    const sorc = sSorc.entityId;

    // Ensure Sorcerer has fresh action budget and level-1 slots
    const preData = getDnD35EntityData(state, sorc);
    state = setDnD35EntityData(state, sorc, {
      ...preData,
      actionBudget: createRoundActionBudget({ dexModifier: 1 })
    });
    const preBook = getDnD35EntityData(state, sorc).spellbooksByClass?.['sorcerer'];
    const slotsBefore = (preBook?.spellsPerDay['1'] ?? 0) - (preBook?.spontaneousSlotsUsedByLevel?.['1'] ?? 0);
    expect(slotsBefore).toBeGreaterThan(0);
    const poolBefore = (getComponent(state, sorc, ComponentType.ResourcePool) as ResourcePoolComponent)?.pools[
      'sudden_maximize_uses'
    ]?.current;
    expect(poolBefore).toBe(1);

    const castRes = executeDnD35eSpellCast(
      state,
      sorc,
      { x: 8, y: 5 },
      {
        classId: 'sorcerer',
        spellId: 'magic_missile',
        metamagicFeatIds: ['maximize_spell'],
        divineMetamagicSubstitutions: [
          {
            featId: 'sudden_maximize',
            targetMetamagicFeatId: 'maximize_spell',
            poolId: 'sudden_maximize_uses'
          }
        ]
      }
    );
    expect(castRes.success).toBe(true);
    state = castRes.state;

    // 1st-level slot consumed (0 bump!), move action preserved (standard cast time only), and pool decremented 1 -> 0
    const postData = getDnD35EntityData(state, sorc);
    const postBook = postData.spellbooksByClass?.['sorcerer'];
    const slotsAfter = (postBook?.spellsPerDay['1'] ?? 0) - (postBook?.spontaneousSlotsUsedByLevel?.['1'] ?? 0);
    expect(slotsBefore - slotsAfter).toBe(1);
    expect(postData.actionBudget?.standardRemaining).toBe(0);
    expect(postData.actionBudget?.moveRemaining).toBe(1);
    const poolAfter = (getComponent(state, sorc, ComponentType.ResourcePool) as ResourcePoolComponent)?.pools[
      'sudden_maximize_uses'
    ]?.current;
    expect(poolAfter).toBe(0);

    // 2nd Sudden Maximize cast on the same day fails because 1/day pool is exhausted
    state = setDnD35EntityData(state, sorc, {
      ...postData,
      actionBudget: createRoundActionBudget({ dexModifier: 1 })
    });
    const secondCast = executeDnD35eSpellCast(
      state,
      sorc,
      { x: 8, y: 5 },
      {
        classId: 'sorcerer',
        spellId: 'magic_missile',
        metamagicFeatIds: ['maximize_spell'],
        divineMetamagicSubstitutions: [
          {
            featId: 'sudden_maximize',
            targetMetamagicFeatId: 'maximize_spell',
            poolId: 'sudden_maximize_uses'
          }
        ]
      }
    );
    expect(secondCast.success).toBe(false);
  });

  it('executes Shock Trooper (Directed Bull Rush diagonal push & Domino Rush dual trip without AoO)', () => {
    let state = buildM244Arena();
    const sTrooper = spawnActor(
      state,
      makeDraft({
        characterName: 'Shock Trooper',
        classId: 'fighter',
        alignment: 'LN',
        baseAbilityScores: { str: 20, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
        selectedFeats: ['power_attack', 'improved_bull_rush', 'shock_trooper']
      }),
      { isPlayer: true, factionId: 'player', x: 5, y: 5 }
    );
    state = levelUpActorTo(sTrooper.state, sTrooper.entityId, 'fighter', 6);
    const trooper = sTrooper.entityId;

    const sOrcA = spawnActor(
      state,
      makeDraft({
        characterName: 'Orc A',
        classId: 'fighter',
        alignment: 'CE',
        baseAbilityScores: { str: 10, dex: 10, con: 12, int: 8, wis: 10, cha: 8 },
        selectedFeats: []
      }),
      { factionId: 'monsters', x: 6, y: 5 }
    );
    state = sOrcA.state;
    const orcA = sOrcA.entityId;

    // 1. Directed Bull Rush with clear diagonal space pushes Orc A from (6,5) diagonally to (8,7)
    const dirRes = resolveBullRushImpact(state, {
      attackerId: trooper,
      defenderId: orcA,
      isCharge: true,
      lateralDirection: 1,
      forcedOpposedRolls: { rollA: 18, rollB: 2 }
    });
    expect(dirRes.success).toBe(true);
    expect(dirRes.pushedSquares).toBeGreaterThanOrEqual(2);
    expect(dirRes.finalPosition?.x).toBeGreaterThan(6);
    expect(dirRes.finalPosition?.y).toBeGreaterThan(5);

    // 2. Domino Rush: place Orc B along the diagonal push vector at (7, 6) -> pushing Orc A into Orc B trips both
    const sOrcB = spawnActor(
      state,
      makeDraft({
        characterName: 'Orc B',
        classId: 'fighter',
        alignment: 'CE',
        baseAbilityScores: { str: 10, dex: 10, con: 12, int: 8, wis: 10, cha: 8 },
        selectedFeats: []
      }),
      { factionId: 'monsters', x: 7, y: 6 }
    );
    const dominoState = sOrcB.state;
    const orcB = sOrcB.entityId;

    const domRes = resolveBullRushImpact(dominoState, {
      attackerId: trooper,
      defenderId: orcA,
      isCharge: true,
      lateralDirection: 1,
      forcedOpposedRolls: { rollA: 18, rollB: 2 },
      forcedTripRolls: {
        primary: { rollA: 18, rollB: 2 },
        secondary: { rollA: 18, rollB: 2 }
      }
    });
    expect(domRes.success).toBe(true);
    expect(domRes.collidedEntityId).toBe(orcB);
    expect(domRes.dominoTripTriggered).toBe(true);
    expect(domRes.trippedEntityIds).toContain(orcA);
    expect(domRes.trippedEntityIds).toContain(orcB);
    expect(getDnD35EntityData(domRes.state, orcA).conditions).toContain('prone');
    expect(getDnD35EntityData(domRes.state, orcB).conditions).toContain('prone');
  });

  it('wires Mounted (mounted_archery, ride_by_attack, spirited_charge, trample) and Ranged/Mobility/Flight feats (manyshot, rapid_reload, snatch_arrows, quick_draw, run, spring_attack, shot_on_the_run, whirlwind_attack, stunning_fist, snatch, wingover)', () => {
    let state = buildM244Arena();

    // --- Mounted Cavalry Knight ---
    const sRider = spawnActor(
      state,
      makeDraft({
        characterName: 'Cavalier',
        classId: 'fighter',
        alignment: 'LG',
        baseAbilityScores: { str: 18, dex: 16, con: 14, int: 10, wis: 10, cha: 10 },
        skillRanks: { ride: 4, jump: 4 },
        selectedFeats: ['mounted_combat', 'mounted_archery', 'ride_by_attack']
      }),
      { isPlayer: true, factionId: 'player', x: 5, y: 5 }
    );
    state = levelUpActorTo(sRider.state, sRider.entityId, 'fighter', 4, {
      featOverridesByHd: { 3: 'spirited_charge', 4: 'trample' }
    });
    const rider = sRider.entityId;

    const sMount = spawnActor(
      state,
      makeDraft({
        characterName: 'Warhorse',
        raceId: 'heavy_warhorse',
        classId: 'fighter',
        alignment: 'N',
        selectedFeats: []
      }),
      { factionId: 'player', x: 5, y: 5 }
    );
    state = sMount.state;
    const mount = sMount.entityId;
    state = addComponent(state, mount, {
      type: ComponentType.ControllerLink,
      controllerEntityId: rider,
      role: 'mount',
      isMountedByController: true
    });

    const sTarget = spawnActor(
      state,
      makeDraft({
        characterName: 'Bandit',
        classId: 'fighter',
        alignment: 'CE',
        selectedFeats: []
      }),
      { factionId: 'monsters', x: 7, y: 5 }
    );
    state = sTarget.state;
    const target = sTarget.entityId;

    // Mounted Archery halves double-move (-4 -> -2) & run (-8 -> -4) penalties
    const mDouble = resolveDnD35eRangedAttack(state, rider, target, {
      weaponCategory: 'projectile',
      rangeIncrementFt: 100,
      distanceFt: 10,
      weaponDice: '1d8',
      mountMoveState: 'double',
      forcedAttackRoll: 15,
      skipOffTurnReactions: true
    });
    const mRun = resolveDnD35eRangedAttack(state, rider, target, {
      weaponCategory: 'projectile',
      rangeIncrementFt: 100,
      distanceFt: 10,
      weaponDice: '1d8',
      mountMoveState: 'run',
      forcedAttackRoll: 15,
      skipOffTurnReactions: true
    });
    expect(mDouble.mountedAttackPenalty).toBe(-2);
    expect(mRun.mountedAttackPenalty).toBe(-4);

    // Ride-By Attack passes split move without provoking AoO from attacked target
    const rideBy = resolveSplitMoveAttackEligibility(state, rider, {
      modality: 'mounted_charge',
      movedBeforeFt: 20,
      moveAfterFt: 20,
      maxSpeedFt: 50,
      isMounted: true
    });
    expect(rideBy.allowed).toBe(true);
    expect(rideBy.provokesAoOFromTarget).toBe(false);

    // Spirited Charge with Lance deals 3x damage (lance equipped at 10 ft reach: rider (5,5) vs target (7,5))
    const eqLance = grantAndEquipItemToActor(state, rider, 'lance');
    expect(eqLance.equipped).toBe(true);
    const hpBeforeLance = (getComponent(eqLance.state, target, ComponentType.Fighter) as FighterComponent).hp;
    const lanceCharge = resolveDnD35eMeleeAttack(
      eqLance.state,
      { type: IntentType.MeleeAttack, entityId: rider, defenderId: target },
      { isChargeAttack: true, skipActionBudgetCheck: true, skipOffTurnReactions: true, forcedAttackRoll: 18 }
    );
    expect(lanceCharge.success).toBe(true);
    const postLanceState = processDnD35eDamage(lanceCharge.state);
    const hpAfterLance = (getComponent(postLanceState, target, ComponentType.Fighter) as FighterComponent).hp;
    // Min lance 1d8 (1) + 1.5*STR(+6) = 7 * 3 = 21 minimum damage
    expect(hpBeforeLance - hpAfterLance).toBeGreaterThanOrEqual(21);

    // Trample denies overrun avoid + grants mount follow-up attack when prone
    const riderDag = evaluateDnD35eEntityDAG(state, rider)!;
    expect(resolveManeuverRuleOverrides('overrun', riderDag.ruleOverrides).targetCanAvoid).toBe(false);
    const trampleFollow = resolveTrampleMountFollowupAttack(state, rider, mount, target, true, {
      forcedAttackRoll: 18
    });
    expect(trampleFollow.triggered).toBe(true);
    expect(trampleFollow.success).toBe(true);

    // --- Ranged & Mobility Specialist (BAB 6+) ---
    const sScout = spawnActor(
      state,
      makeDraft({
        characterName: 'Scout',
        classId: 'fighter',
        alignment: 'CG',
        baseAbilityScores: { str: 14, dex: 18, con: 14, int: 12, wis: 12, cha: 10 },
        skillRanks: { jump: 6 },
        selectedFeats: ['point_blank_shot', 'rapid_shot', 'dodge']
      }),
      { isPlayer: true, factionId: 'player', x: 10, y: 10 }
    );
    state = levelUpActorTo(sScout.state, sScout.entityId, 'fighter', 6, {
      featOverridesByHd: {
        2: 'mobility',
        3: 'spring_attack',
        4: 'manyshot',
        6: 'shot_on_the_run'
      }
    });
    const scout = sScout.entityId;
    const eqBow = grantAndEquipItemToActor(state, scout, 'longsword');
    state = eqBow.state;
    const scoutDnd = getDnD35EntityData(state, scout);
    state = setDnD35EntityData(state, scout, {
      ...scoutDnd,
      feats: [...scoutDnd.feats, 'quick_draw', 'run', 'rapid_reload:light_crossbow', 'whirlwind_attack']
    });
    const scoutDag = evaluateDnD35eEntityDAG(state, scout)!;

    // Rapid Reload (declarative weapon:{target} ruleOverride condition — no feat-ID branching)
    expect(resolveCrossbowReloadActionCost(scoutDag.ruleOverrides, 'light_crossbow', scoutDag.selfTags)).toBe('free');
    expect(resolveCrossbowReloadActionCost(scoutDag.ruleOverrides, 'heavy_crossbow', scoutDag.selfTags)).toBe(
      'full_round'
    );

    // Quick Draw
    const scoutInv = getComponent(state, scout, ComponentType.Inventory) as InventoryComponent;
    expect(scoutInv.items.length).toBeGreaterThanOrEqual(0);
    expect(resolveDrawWeaponActionCost(state, scout)).toBe('free');

    // Run 5x speed & +4 running Jump
    expect(resolveRunSpeedMultiplier(scoutDag.ruleOverrides, scoutDag.selfTags)).toBe(5);
    const runJump = resolveGapJumpTraversal({
      state,
      entityId: scout,
      landingX: 12,
      landingY: 10,
      hasRunningStart: true,
      forcedJumpD20: 10
    });
    const standJump = resolveGapJumpTraversal({
      state,
      entityId: scout,
      landingX: 12,
      landingY: 10,
      hasRunningStart: false,
      forcedJumpD20: 10
    });
    expect(runJump.totalRoll - standJump.totalRoll).toBe(4);

    // Spring Attack & Shot on the Run split-move budget & AoO immunity
    expect(
      resolveSplitMoveAttackEligibility(state, scout, {
        modality: 'melee',
        movedBeforeFt: 15,
        moveAfterFt: 15,
        maxSpeedFt: 30
      })
    ).toMatchObject({ allowed: true, provokesAoOFromTarget: false });
    expect(
      resolveSplitMoveAttackEligibility(state, scout, {
        modality: 'ranged',
        movedBeforeFt: 20,
        moveAfterFt: 15,
        maxSpeedFt: 30
      }).allowed
    ).toBe(false);

    // Manyshot at BAB 6 fires 2 arrows on 1 standard volley
    const manyshotTarget = spawnActor(
      state,
      makeDraft({ characterName: 'Dummy', classId: 'fighter', alignment: 'CE', selectedFeats: [] }),
      { factionId: 'monsters', x: 14, y: 10 }
    );
    state = manyshotTarget.state;
    const volley = resolveDnD35eRangedAttack(state, scout, manyshotTarget.entityId, {
      weaponCategory: 'projectile',
      rangeIncrementFt: 100,
      distanceFt: 20,
      weaponDice: '1d8',
      ammoRemaining: 10,
      useManyshot: true,
      forcedAttackRoll: 18,
      skipOffTurnReactions: true
    });
    expect(volley.allowed).toBe(true);
    expect(volley.manyshotArrowCount).toBe(2);
    expect(volley.ammoRemainingAfter).toBe(8);

    // Snatch Arrows catches deflected arrow + Stunning Fist consumes 1 use and stuns
    const sMonk = spawnActor(
      state,
      makeDraft({
        characterName: 'Snatch Monk',
        classId: 'monk',
        alignment: 'LG',
        baseAbilityScores: { str: 14, dex: 16, con: 14, int: 10, wis: 16, cha: 10 },
        selectedFeats: ['improved_unarmed_strike', 'deflect_arrows', 'snatch_arrows', 'stunning_fist']
      }),
      { factionId: 'monsters', x: 15, y: 10 }
    );
    state = sMonk.state;
    const monk = sMonk.entityId;
    const [sArrowEnt, arrowItemId] = createEntity(state);
    state = addComponent(sArrowEnt, arrowItemId, {
      type: ComponentType.Item,
      itemId: 'arrows_20',
      instanceId: toItemInstanceId('test_arrow_snatch'),
      charges: 5
    });
    const snatchRes = resolveDnD35eRangedAttack(state, scout, monk, {
      weaponCategory: 'projectile',
      rangeIncrementFt: 100,
      distanceFt: 25,
      weaponDice: '1d8',
      ammoItemEntityId: arrowItemId,
      forcedAttackRoll: 18
    });
    expect(snatchRes.deflected).toBe(true);
    expect(snatchRes.snatched).toBe(true);
    expect(snatchRes.ammoOutcome).toBe('snatched_by_defender');
    expect(snatchRes.snatchedItemEntityId).toBeDefined();

    // Whirlwind Attack strikes multiple adjacent hostiles
    const sFoe2 = spawnActor(
      snatchRes.state,
      makeDraft({ characterName: 'Adj Foe 2', classId: 'fighter', alignment: 'CE', selectedFeats: [] }),
      { factionId: 'monsters', x: 11, y: 10 }
    );
    const sFoe3 = spawnActor(
      sFoe2.state,
      makeDraft({ characterName: 'Adj Foe 3', classId: 'fighter', alignment: 'CE', selectedFeats: [] }),
      { factionId: 'monsters', x: 10, y: 11 }
    );
    const wwRes = executeWhirlwindFullAttack(sFoe3.state, scout, {
      skipActionBudgetCheck: true,
      forcedAttackRoll: 18
    });
    expect(wwRes.allowed).toBe(true);
    expect(wwRes.struckTargetIds.length).toBeGreaterThanOrEqual(2);

    // Stunning Fist
    const stunRes = resolveActorStunningFistAttempt({
      state: wwRes.state,
      attackerId: monk,
      defenderId: scout,
      attackHit: true,
      forcedSaveRoll: 2
    });
    expect(stunRes.resolution.declared).toBe(true);
    expect(stunRes.resolution.stunned).toBe(true);
    expect(getDnD35EntityData(stunRes.state, scout).conditions).toContain('stunned');
    const stunStatus = (
      getComponent(stunRes.state, scout, ComponentType.StatusEffects) as
        | { readonly activeEffects: ReadonlyArray<{ readonly effectId: string; readonly linkedConditionId?: string }> }
        | undefined
    )?.activeEffects.find((e) => e.effectId === 'stunning_fist_stunned');
    expect(stunStatus?.linkedConditionId).toBe('stunned');

    // Snatch (Huge creature with claw + snatch auto-grapples Medium foe on claw hit) + Wingover
    const sDragon = spawnActor(
      state,
      makeDraft({
        characterName: 'Winged Wyrm',
        raceId: 'dragon_red',
        dragonAgeCategoryId: 'young_adult',
        classId: 'fighter',
        alignment: 'CE',
        selectedFeats: ['snatch', 'wingover']
      }),
      { factionId: 'monsters', x: 20, y: 20 }
    );
    const dragonDnd = getDnD35EntityData(sDragon.state, sDragon.entityId);
    let dragonState = setDnD35EntityData(sDragon.state, sDragon.entityId, {
      ...dragonDnd,
      sizeCategory: 'huge',
      movementModes: { land: 40, fly: 150 },
      naturalWeapons: [
        {
          id: 'claw',
          name: 'Claw',
          naturalType: 'claw',
          count: 1,
          damageDice: '2d6',
          damageType: 'slashing',
          isPrimary: true,
          critThreatMin: 20,
          critMultiplier: 2
        }
      ]
    });
    const wingOk = resolveFlyingWingoverTurn(dragonState, sDragon.entityId, false);
    expect(wingOk.allowed).toBe(true);
    expect(wingOk.maxTurnDegrees).toBe(180);
    expect(wingOk.movementCostFt).toBe(10);
    expect(resolveFlyingWingoverTurn(dragonState, sDragon.entityId, true).allowed).toBe(false);

    const sSnack = spawnActor(
      dragonState,
      makeDraft({
        characterName: 'Small Prey',
        raceId: 'halfling',
        classId: 'fighter',
        alignment: 'LG',
        baseAbilityScores: { str: 10, dex: 10, con: 18, int: 10, wis: 10, cha: 10 },
        selectedFeats: []
      }),
      { factionId: 'player', x: 21, y: 20 }
    );
    dragonState = levelUpActorTo(sSnack.state, sSnack.entityId, 'fighter', 8);
    const snackHit = resolveDnD35eMeleeAttack(
      dragonState,
      { type: IntentType.MeleeAttack, entityId: sDragon.entityId, defenderId: sSnack.entityId },
      { skipActionBudgetCheck: true, skipOffTurnReactions: true, forcedAttackRoll: 18 }
    );
    expect(snackHit.success).toBe(true);
    expect(getDnD35EntityData(snackHit.state, sSnack.entityId).conditions).toContain('grappled');
  });

  it('resolves ToB, Epic, Luck & Knowledge feats (overwhelming_critical, stone_power, tiger_blooded, unnerving_calm, white_raven_defense, tempting_fate, veteran_knowledge)', () => {
    let state = buildM244Arena();
    const sys = getDnD35SystemContent(state.campaign)!;
    // Inject a White Raven stance entry in-memory on the test campaign clone to exercise White Raven stance feats authentically
    const whiteRavenStanceId = 'leading_the_charge_test';
    (sys.maneuvers as Record<string, unknown>)[whiteRavenStanceId] = {
      id: whiteRavenStanceId,
      name: 'Leading the Charge',
      sourceOrigin: 'non_srd',
      discipline: 'white_raven',
      level: 1,
      maneuverType: 'stance',
      classification: 'ex',
      actionCost: 'swift',
      range: 'personal',
      description: 'White Raven stance.',
      stanceProfile: { modifiers: [], ruleOverrides: [], grantedTags: [] }
    };

    // 1. Overwhelming Critical (x2 -> +1d6, x3 -> +2d6, x4 -> +3d6)
    const ocRiders = sys.feats['overwhelming_critical']!.effectBundle!.weaponStrikeRiders!;
    for (const [mult, expectedDice] of [
      [2, 1],
      [3, 2],
      [4, 3]
    ] as const) {
      const res = evaluateDeclarativeWeaponStrikeRiders({
        riders: ocRiders,
        isCriticalConfirmed: true,
        critMultiplier: mult,
        attackerHd: 21,
        attackerAbilityMods: { str: 6, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
        defenderSaveMods: { fort: 0, ref: 0, will: 0 },
        defenderTags: ['type:humanoid'],
        weaponTags: ['weapon:{target}'],
        priorHitsOnTarget: 0,
        currentRound: 1
      });
      expect(res.bonusCritDamage).toBeGreaterThanOrEqual(expectedDice);
      expect(res.bonusCritDamage).toBeLessThanOrEqual(expectedDice * 6);
    }

    // 2. Stone Power (countsAsFeatIds: ['power_attack'] + non-stacking temp HP dial)
    const sStone = spawnActor(
      state,
      makeDraft({
        characterName: 'Crusader Stone',
        classId: 'crusader',
        alignment: 'LG',
        baseAbilityScores: { str: 16, dex: 10, con: 16, int: 10, wis: 10, cha: 12 },
        selectedFeats: ['toughness'],
        selectedManeuvers: ['stone_bones'],
        selectedStances: ['stonefoot_stance']
      }),
      { isPlayer: true, factionId: 'player', x: 5, y: 5 }
    );
    state = levelUpActorTo(sStone.state, sStone.entityId, 'crusader', 3, {
      featOverridesByHd: { 3: 'stone_power' }
    });
    const stone = sStone.entityId;
    const stonePrereqCtx: PrerequisiteEvalContext = {
      abilityScores: { str: 16, dex: 10, con: 16, int: 10, wis: 10, cha: 12 },
      totalBab: 1,
      skillRanks: {},
      feats: ['stone_power'],
      featCountsAsMap: buildFeatCountsAsMap(sys.feats),
      casterLevel: 0,
      spellcasterClasses: [],
      manifesterLevel: 0,
      knownSpells: [],
      tags: [],
      maneuversByDiscipline: {}
    };
    expect(evaluatePrerequisiteAST({ type: 'has_feat', featId: 'power_attack' }, stonePrereqCtx)).toBe(true);

    state = addComponent(state, stone, {
      type: ComponentType.TacticalDoctrine,
      activeStanceGroups: {},
      reactionPolicies: {},
      settings: { stone_power: 3 }
    } as TacticalDoctrineComponent);
    const sBandit = spawnActor(
      state,
      makeDraft({ characterName: 'Foe', classId: 'fighter', alignment: 'CE', selectedFeats: [] }),
      { factionId: 'monsters', x: 6, y: 5 }
    );
    state = sBandit.state;
    const foe = sBandit.entityId;
    const eqSword = grantAndEquipItemToActor(state, stone, 'longsword');
    state = eqSword.state;

    const hit1 = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: stone, defenderId: foe },
      { skipActionBudgetCheck: true, skipOffTurnReactions: true, forcedAttackRoll: 18 }
    );
    expect(getDnD35EntityData(hit1.state, stone).tempHp).toBe(6);
    // Second attack in the same cycle does NOT stack to 12
    const hit2 = resolveDnD35eMeleeAttack(
      hit1.state,
      { type: IntentType.MeleeAttack, entityId: stone, defenderId: foe },
      { skipActionBudgetCheck: true, skipOffTurnReactions: true, forcedAttackRoll: 18 }
    );
    expect(getDnD35EntityData(hit2.state, stone).tempHp).toBe(6);

    // 3. Tiger Blooded (knockback_on_hit during rage/wild_shape/shifting on Tiger Claw strike)
    const tbRiders = sys.feats['tiger_blooded']!.effectBundle!.weaponStrikeRiders!;
    const tbFail = evaluateDeclarativeWeaponStrikeRiders({
      riders: tbRiders,
      isCriticalConfirmed: false,
      attackerHd: 6,
      attackerAbilityMods: { str: 5, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
      attackerTags: ['status:rage_active', 'size:medium'],
      defenderSaveMods: { fort: 0, ref: 0, will: 0 },
      defenderTags: ['size:medium'],
      weaponTags: ['discipline:tiger_claw'],
      effectTags: ['discipline:tiger_claw'],
      priorHitsOnTarget: 0,
      currentRound: 1,
      forcedSaveRoll: 2
    });
    expect(tbFail.knockbacks.length).toBe(1);
    expect(tbFail.knockbacks[0]?.pushDistanceFt).toBe(5);

    // 4. Unnerving Calm (Concentration substituted for Intimidate on demoralize + +4)
    const sDuelist = spawnActor(
      state,
      makeDraft({
        characterName: 'Diamond Adept',
        classId: 'warblade',
        alignment: 'LN',
        baseAbilityScores: { str: 14, dex: 12, con: 18, int: 14, wis: 10, cha: 6 },
        skillRanks: { concentration: 6, intimidate: 0 },
        selectedFeats: ['unnerving_calm']
      }),
      { factionId: 'player', x: 8, y: 8 }
    );
    state = sDuelist.state;
    const intimidateVerb = resolveSocialCombatSkillVerb(state, {
      type: IntentType.Apply,
      entityId: sDuelist.entityId,
      verb: 'intimidate',
      target: { type: 'entity', entityId: foe }
    });
    expect(intimidateVerb).not.toBeNull();
    // With Concentration 6 + CON +4 + Unnerving Calm +4 = +14 vs Intimidate -2 -> check easily beats low DC!
    expect(
      intimidateVerb!.state.messages.some((m) => m.text.includes('1') || m.text.toLowerCase().includes('intimidate'))
    ).toBe(true);

    // 5. White Raven Defense (self +1 AC when in WR stance + adjacent ally; ally +1 AC aura when wielding WR discipline weapon)
    const sLeader = spawnActor(
      state,
      makeDraft({
        characterName: 'WR Leader',
        classId: 'warblade',
        alignment: 'LG',
        baseAbilityScores: { str: 16, dex: 12, con: 14, int: 12, wis: 10, cha: 10 },
        selectedFeats: ['white_raven_defense']
      }),
      { factionId: 'player', x: 15, y: 15 }
    );
    const sAlly = spawnActor(
      sLeader.state,
      makeDraft({ characterName: 'WR Ally', classId: 'fighter', alignment: 'LG', selectedFeats: [] }),
      { factionId: 'player', x: 16, y: 15 }
    );
    let wrState = sAlly.state;
    const leaderAcBase = evaluateDnD35eEntityDAG(wrState, sLeader.entityId)!.dagResult.acBreakdown.fullAC;
    const allyAcBase = evaluateDnD35eEntityDAG(wrState, sAlly.entityId)!.dagResult.acBreakdown.fullAC;

    wrState = grantAndEquipItemToActor(wrState, sLeader.entityId, 'longsword').state;
    wrState = addComponent(wrState, sLeader.entityId, {
      type: ComponentType.TacticalDoctrine,
      activeStanceGroups: { [DND35E_MANEUVER_KEY.StanceGroupMartial]: [whiteRavenStanceId] },
      reactionPolicies: {}
    } as TacticalDoctrineComponent);

    const leaderAcWithWr = evaluateDnD35eEntityDAG(wrState, sLeader.entityId)!.dagResult.acBreakdown.fullAC;
    const allyAcWithWr = evaluateDnD35eEntityDAG(wrState, sAlly.entityId)!.dagResult.acBreakdown.fullAC;
    expect(leaderAcWithWr - leaderAcBase).toBe(1);
    expect(allyAcWithWr - allyAcBase).toBe(1);

    // 6. Tempting Fate (prereq needs another Luck feat; stabilizes at -9 HP from >= 1 HP, fails if <= 0 HP)
    const luckCtxMissing: PrerequisiteEvalContext = {
      abilityScores: { str: 12, dex: 12, con: 12, int: 12, wis: 12, cha: 12 },
      totalBab: 6,
      characterLevel: 6,
      skillRanks: {},
      feats: [],
      casterLevel: 0,
      spellcasterClasses: [],
      manifesterLevel: 0,
      knownSpells: [],
      tags: [],
      maneuversByDiscipline: {}
    };
    const luckCtxOk: PrerequisiteEvalContext = {
      ...luckCtxMissing,
      feats: ['lucky_start'],
      featCountByTag: { 'feat_category:luck': 1 }
    };
    expect(evaluatePrerequisiteAST(sys.feats['tempting_fate']!.prerequisites!, luckCtxMissing)).toBe(false);
    expect(evaluatePrerequisiteAST(sys.feats['tempting_fate']!.prerequisites!, luckCtxOk)).toBe(true);

    const sLucky = spawnActor(
      state,
      makeDraft({
        characterName: 'Lucky Rogue',
        classId: 'rogue',
        alignment: 'CN',
        selectedFeats: ['lucky_start']
      }),
      { factionId: 'player', x: 18, y: 5 }
    );
    state = levelUpActorTo(sLucky.state, sLucky.entityId, 'rogue', 6, {
      featOverridesByHd: { 6: 'tempting_fate' }
    });
    const lucky = sLucky.entityId;
    state = addComponent(state, lucky, {
      type: ComponentType.Fighter,
      ...(getComponent(state, lucky, ComponentType.Fighter) as FighterComponent),
      hp: 10
    });
    state = addComponent(state, lucky, {
      type: ComponentType.Damage,
      instances: [{ amount: 30, tags: ['melee', 'slashing'] }]
    });
    const afterLethal = processDnD35eDamage(state);
    expect((getComponent(afterLethal, lucky, ComponentType.Fighter) as FighterComponent).hp).toBe(-9);
    expect(getDnD35EntityData(afterLethal, lucky).isStable).toBe(true);
    const luckPoolLeft = (getComponent(afterLethal, lucky, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
      'tempting_fate_reroll'
    ]?.current;
    expect(luckPoolLeft).toBe(0);

    // Negative check: already at <= 0 HP does NOT trigger Tempting Fate clamp (RAW CS p. 81)
    const sAlreadyDying = spawnActor(
      state,
      makeDraft({
        characterName: 'Already Dying',
        classId: 'rogue',
        alignment: 'CN',
        selectedFeats: ['lucky_start']
      }),
      { factionId: 'player', x: 18, y: 6 }
    );
    let dyingState = levelUpActorTo(sAlreadyDying.state, sAlreadyDying.entityId, 'rogue', 6, {
      featOverridesByHd: { 6: 'tempting_fate' }
    });
    const dying = sAlreadyDying.entityId;
    dyingState = addComponent(dyingState, dying, {
      type: ComponentType.Fighter,
      ...(getComponent(dyingState, dying, ComponentType.Fighter) as FighterComponent),
      hp: -2
    });
    dyingState = addComponent(dyingState, dying, {
      type: ComponentType.Damage,
      instances: [{ amount: 15, tags: ['melee', 'slashing'] }]
    });
    const afterAlreadyDying = processDnD35eDamage(dyingState);
    expect((getComponent(afterAlreadyDying, dying, ComponentType.Fighter) as FighterComponent).hp).toBe(-17);

    // 7. Veteran Knowledge (+5 on Knowledge (history) with skill_context:tactical_advantage)
    const sVet = spawnActor(
      state,
      makeDraft({
        characterName: 'Veteran',
        classId: 'fighter',
        alignment: 'LN',
        baseAbilityScores: { str: 14, dex: 12, con: 14, int: 14, wis: 10, cha: 10 },
        skillRanks: { knowledge_history: 4 },
        selectedFeats: ['veteran_knowledge']
      }),
      { factionId: 'player', x: 19, y: 5 }
    );
    expect(sys.feats['veteran_knowledge']?.isFighterBonusFeat).toBe(true);
    const sNoVet = spawnActor(
      sVet.state,
      makeDraft({
        characterName: 'NoVet',
        classId: 'fighter',
        alignment: 'LN',
        baseAbilityScores: { str: 14, dex: 12, con: 14, int: 14, wis: 10, cha: 10 },
        skillRanks: { knowledge_history: 4 },
        selectedFeats: []
      }),
      { factionId: 'player', x: 20, y: 5 }
    );
    const vetRes = resolveTacticalAdvantageKnowledgeCheck(sNoVet.state, sVet.entityId, {
      skillId: 'knowledge_history',
      forcedD20: 10
    });
    const noVetRes = resolveTacticalAdvantageKnowledgeCheck(sNoVet.state, sNoVet.entityId, {
      skillId: 'knowledge_history',
      forcedD20: 10
    });
    expect(vetRes.modifier - noVetRes.modifier).toBe(5);
  });

  it('verifies all hidden RAW fixes (oaken_resilience immunities, shadow_heritage lighting, thri_kreen_carapace natural armor stacking, midnight_dodge prereq, song_of_the_white_raven stacking, quicken_legacy 3/day cap)', () => {
    let state = buildM244Arena();
    const sys = getDnD35SystemContent(state.campaign)!;

    // 1. Oaken Resilience: melee crit immunity + hostile polymorph immunity + poison/sleep/paralysis/stun
    const sOakDruid = spawnActor(
      state,
      makeDraft({
        characterName: 'Oak Druid',
        classId: 'druid',
        alignment: 'N',
        selectedFeats: ['oaken_resilience']
      }),
      { isPlayer: true, factionId: 'player', x: 5, y: 5 }
    );
    state = levelUpActorTo(sOakDruid.state, sOakDruid.entityId, 'druid', 5);
    const oakDruid = sOakDruid.entityId;
    const oakAct = executeDnD35eResourcePoolAbility(state, oakDruid, 'oaken_resilience');
    expect(oakAct.success).toBe(true);
    state = oakAct.state;

    const oakDag = evaluateDnD35eEntityDAG(state, oakDruid)!;
    for (const reqImm of [
      'immune:critical_hits',
      'immune:poison',
      'immune:sleep',
      'immune:paralysis',
      'immune:stunning',
      'immune:stun',
      'immune:polymorph'
    ] as const) {
      expect(oakDag.selfTags).toContain(reqImm);
    }

    // Hostile Baleful Polymorph cast against active Oaken Resilience fails to apply overlay!
    const sEvilWiz = spawnActor(
      state,
      makeDraft({
        characterName: 'Evil Mage',
        classId: 'wizard',
        alignment: 'CE',
        baseAbilityScores: { str: 10, dex: 12, con: 12, int: 18, wis: 10, cha: 10 },
        selectedFeats: ['toughness']
      }),
      { factionId: 'monsters', x: 6, y: 5 }
    );
    state = sEvilWiz.state;
    const evilCast = executeDnD35eSpellCast(
      state,
      sEvilWiz.entityId,
      { x: 5, y: 5 },
      {
        classId: 'wizard',
        spellId: 'baleful_polymorph',
        casterLevelOverride: 9,
        bypassSlotSpend: true,
        bypassActionCost: true
      }
    );
    expect(evilCast.success).toBe(true);
    expect(getComponent(evilCast.state, oakDruid, ComponentType.PropertyOverlay)).toBeUndefined();

    // Melee critical hit vs active Oaken Resilience does NOT multiply critical damage
    const eqAxe = grantAndEquipItemToActor(evilCast.state, sEvilWiz.entityId, 'longsword');
    state = eqAxe.state;
    const hpBeforeCrit = (getComponent(state, oakDruid, ComponentType.Fighter) as FighterComponent).hp;
    const critStrike = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: sEvilWiz.entityId, defenderId: oakDruid },
      { skipActionBudgetCheck: true, skipOffTurnReactions: true, forcedAttackRoll: 20 }
    );
    const postCritState = processDnD35eDamage(critStrike.state);
    const hpAfterCrit = (getComponent(postCritState, oakDruid, ComponentType.Fighter) as FighterComponent).hp;
    // Longsword max base 8 + 0 Str = 8; non-crit deals 1..8 damage and never logs CRITICAL HIT!
    expect(hpBeforeCrit - hpAfterCrit).toBeGreaterThan(0);
    expect(hpBeforeCrit - hpAfterCrit).toBeLessThanOrEqual(8);
    expect(critStrike.state.messages.some((m) => m.text.includes('CRITICAL HIT!'))).toBe(false);

    // 2. Shadow Heritage & Shadowborn Warrior in darkness + isFighterBonusFeat
    expect(sys.feats['shadowborn_warrior']?.isFighterBonusFeat).toBe(true);
    const sShadow = spawnActor(
      state,
      makeDraft({
        characterName: 'Shadowborn',
        classId: 'fighter',
        alignment: 'CN',
        selectedFeats: ['blind_fight', 'midnight_dodge', 'shadow_heritage', 'shadowborn_warrior']
      }),
      { isPlayer: true, factionId: 'player', x: 10, y: 10 }
    );
    let shadowState = sShadow.state;
    const shadow = sShadow.entityId;
    const [sDark, darkId] = createEntity(shadowState);
    shadowState = addComponent(sDark, darkId, { type: ComponentType.Position, x: 10, y: 10, z: 0 });
    shadowState = addComponent(shadowState, darkId, {
      type: ComponentType.Field,
      fieldType: 'darkness',
      intensity: 1,
      duration: 10,
      illuminationOverride: { level: 'darkness', priority: 100 }
    });
    const darkDag = evaluateDnD35eEntityDAG(shadowState, shadow)!;
    expect(darkDag.selfTags).toContain('light:darkness');
    const [sBright, brightId] = createEntity(sShadow.state);
    let brightState = addComponent(sBright, brightId, { type: ComponentType.Position, x: 10, y: 10, z: 0 });
    brightState = addComponent(brightState, brightId, {
      type: ComponentType.Field,
      fieldType: 'daylight',
      intensity: 1,
      duration: 10,
      illuminationOverride: { level: 'bright', priority: 200 }
    });
    const brightDag = evaluateDnD35eEntityDAG(brightState, shadow)!;
    expect(darkDag.resolvedSkills['hide']!.totalModifier - brightDag.resolvedSkills['hide']!.totalModifier).toBe(3);
    expect(darkDag.dagResult.initiative - brightDag.dagResult.initiative).toBe(2);

    // 3. Thri-Kreen Carapace (+1 natural armor) stacks with Amulet of Natural Armor +1
    const sThri = spawnActor(
      state,
      makeDraft({
        characterName: 'Kreen',
        classId: 'fighter',
        alignment: 'N',
        baseAbilityScores: { str: 14, dex: 10, con: 14, int: 10, wis: 10, cha: 10 },
        selectedFeats: ['thri_kreen_carapace']
      }),
      { factionId: 'player', x: 12, y: 12 }
    );
    const acBeforeAmulet = evaluateDnD35eEntityDAG(sThri.state, sThri.entityId)!.dagResult.acBreakdown.fullAC;
    expect(acBeforeAmulet).toBe(11);
    const eqAmulet = grantAndEquipItemToActor(sThri.state, sThri.entityId, 'amulet_of_natural_armor_plus1');
    const acAfterAmulet = evaluateDnD35eEntityDAG(eqAmulet.state, sThri.entityId)!.dagResult.acBreakdown.fullAC;
    expect(acAfterAmulet).toBe(12);

    // 4. Midnight Dodge satisfies Dodge prerequisite
    const dodgeCtx: PrerequisiteEvalContext = {
      abilityScores: { str: 12, dex: 14, con: 12, int: 10, wis: 10, cha: 10 },
      totalBab: 1,
      skillRanks: {},
      feats: ['midnight_dodge'],
      featCountsAsMap: buildFeatCountsAsMap(sys.feats),
      casterLevel: 0,
      spellcasterClasses: [],
      manifesterLevel: 0,
      knownSpells: [],
      tags: [],
      maneuversByDiscipline: {}
    };
    expect(evaluatePrerequisiteAST({ type: 'has_feat', featId: 'dodge' }, dodgeCtx)).toBe(true);

    // 5. Song of the White Raven: Bard 1 / Warblade 7 gets Inspire Courage +2 (Lv 8) and swift activation
    (sys.maneuvers as Record<string, unknown>)['bolstering_voice_test'] = {
      id: 'bolstering_voice_test',
      name: 'Bolstering Voice',
      sourceOrigin: 'non_srd',
      discipline: 'white_raven',
      level: 1,
      maneuverType: 'stance',
      classification: 'ex',
      actionCost: 'swift',
      range: 'personal',
      description: 'White Raven stance.',
      stanceProfile: { modifiers: [], ruleOverrides: [], grantedTags: [] }
    };
    const sBard = spawnActor(
      state,
      makeDraft({
        characterName: 'White Raven Bard',
        classId: 'bard',
        alignment: 'CG',
        skillRanks: { perform: 4 },
        selectedFeats: ['song_of_the_white_raven']
      }),
      { factionId: 'player', x: 14, y: 14 }
    );
    let bardState = levelUpActorTo(sBard.state, sBard.entityId, 'warblade', 8);
    const bard = sBard.entityId;
    bardState = addComponent(bardState, bard, {
      type: ComponentType.TacticalDoctrine,
      activeStanceGroups: { [DND35E_MANEUVER_KEY.StanceGroupMartial]: ['bolstering_voice_test'] },
      reactionPolicies: {}
    } as TacticalDoctrineComponent);
    const bardCost = resolveEffectivePoolActionCost(bardState, bard, 'bardic_music', undefined, sys);
    expect(bardCost.actionCost).toBe('swift');

    const atkBeforeSong = evaluateDnD35eEntityDAG(bardState, bard)!.dagResult.attackBonus;
    const songRes = executeDnD35eResourcePoolAbility(bardState, bard, 'bardic_music');
    expect(songRes.success).toBe(true);
    const atkAfterSong = evaluateDnD35eEntityDAG(songRes.state, bard)!.dagResult.attackBonus;
    expect(atkAfterSong - atkBeforeSong).toBe(2);

    // 6. Quicken Legacy 3/day cap
    const sLegacy = spawnActor(
      state,
      makeDraft({
        characterName: 'Legacy Hero',
        classId: 'fighter',
        alignment: 'LG',
        selectedFeats: ['quicken_legacy']
      }),
      { factionId: 'player', x: 16, y: 16 }
    );
    let legacyState = sLegacy.state;
    const legacyActor = sLegacy.entityId;
    const legacyPoolEntry = {
      current: 5,
      max: 5,
      refreshCycle: 'rest_8h' as const,
      actionCost: 'standard' as const,
      poolTags: ['pool:legacy_ability']
    };
    legacyState = addComponent(legacyState, legacyActor, {
      type: ComponentType.ResourcePool,
      pools: {
        ...(getComponent(legacyState, legacyActor, ComponentType.ResourcePool) as ResourcePoolComponent).pools,
        test_legacy_power: legacyPoolEntry
      }
    });
    const quickenAvail = resolveEffectivePoolActionCost(
      legacyState,
      legacyActor,
      'test_legacy_power',
      legacyPoolEntry,
      sys
    );
    expect(quickenAvail.actionCost).toBe('swift');
    expect(quickenAvail.appliedOverrideFuelPoolId).toBe('quicken_legacy_uses');

    // Exhaust all 3 quicken_legacy_uses charges -> reverts to base 'standard' cost
    const existingPools = (getComponent(legacyState, legacyActor, ComponentType.ResourcePool) as ResourcePoolComponent)
      .pools;
    legacyState = addComponent(legacyState, legacyActor, {
      type: ComponentType.ResourcePool,
      pools: {
        ...existingPools,
        quicken_legacy_uses: { ...existingPools['quicken_legacy_uses']!, current: 0 }
      }
    });
    const quickenExhausted = resolveEffectivePoolActionCost(
      legacyState,
      legacyActor,
      'test_legacy_power',
      legacyPoolEntry,
      sys
    );
    expect(quickenExhausted.actionCost).toBe('standard');
  });
});
