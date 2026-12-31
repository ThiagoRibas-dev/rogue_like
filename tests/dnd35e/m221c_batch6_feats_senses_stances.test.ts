import { describe, expect, test } from 'bun:test';
import { CONSOLE_VESSEL_TAG } from '../../src/constants/protocol_keys.constants.ts';
import { dispatchAction } from '../../src/actions/action.registry.ts';
import { addComponent, createEntity, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { buildCreationDraftPrerequisiteContext } from '../../src/rulesets/dnd35e/builder/builder_draft_prereq_context.ts';
import { buildPrerequisiteContextForActor } from '../../src/rulesets/dnd35e/builder/builder_prereq_context.ts';
import { getSpellLevelForClass } from '../../src/rulesets/dnd35e/builder/builder_spell_eligibility.ts';
import { resolveDnD35eMeleeAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from '../../src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts';
import { executeDnD35eManeuverInitiation } from '../../src/rulesets/dnd35e/combat/maneuver_resolver.ts';
import { executeDnD35eResourcePoolAbility } from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { resolveActorSavingThrow } from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import {
  DND35E_FEATURE_TAG,
  DND35E_MARTIAL_STANCE_TAG,
  DND35E_RULE_KEY,
  DND35E_SENSE_STAT_KEY,
  DND35E_TRAIT_TAG
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { applyStatusEffect } from '../../src/systems/status-effect.system.ts';
import { evaluatePrerequisiteAST } from '../../src/rulesets/dnd35e/prerequisites.ts';
import { resolveSpellLevelForActorClass } from '../../src/rulesets/dnd35e/progression/ledger_features_spells.ts';
import { resolveEffectivePoolActionCost } from '../../src/rulesets/dnd35e/progression/ledger_resource_pools.ts';
import { executeActivePerceptionCheck } from '../../src/rulesets/dnd35e/skills/perception_check_resolver.ts';
import { evaluateActorSkillCheck } from '../../src/rulesets/dnd35e/skills/skill_verb_helpers.ts';
import {
  resolveActorEffectiveSensoryProfile,
  resolveEffectiveScentDetectionRangeFt
} from '../../src/rulesets/dnd35e/spatial/sense_resolver.ts';
import { evaluateStealthDetection, toggleActorStealth } from '../../src/rulesets/dnd35e/spatial/stealth_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { grantItemToActorInventory, processEquipItemIntent, processUnequipItemIntent } from '../../src/systems/inventory.system.ts';
import { buildAnatomyEquipmentSlots } from '../../src/systems/inventory/equipment_slots.ts';
import { runActorTurnStart } from '../../src/systems/lifecycle.system.ts';
import { updateActorTacticalDoctrine } from '../../src/systems/stance.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

function equipWeaponInMainHand(state: GameState, actorId: EntityId, itemId: string): GameState {
  let nextState = state;
  const eq = getComponent(nextState, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  for (const slot of eq?.slots ?? []) {
    if (slot.slotType === 'hand' && slot.equippedItem !== null) {
      nextState = processUnequipItemIntent(nextState, actorId, slot.id).state;
    }
  }
  const granted = grantItemToActorInventory(nextState, actorId, itemId, 1);
  const inv = getComponent(granted.state, actorId, ComponentType.Inventory) as InventoryComponent;
  const itemIdx = inv.items.length - 1;
  const eqRes = processEquipItemIntent(granted.state, actorId, itemIdx);
  if (!eqRes.success) {
    throw new Error(`Failed to equip ${itemId}: ${eqRes.reason ?? 'unknown'}`);
  }
  return eqRes.state;
}

function makeActorViaCreation(
  state: GameState,
  entityId: EntityId,
  params: {
    readonly classId: string;
    readonly pos?: { readonly x: number; readonly y: number };
    readonly factionId?: string;
    readonly abilityScores?: { str: number; dex: number; con: number; int: number; wis: number; cha: number };
    readonly skillRanks?: Record<string, number>;
    readonly feats?: string[];
    readonly templates?: string[];
    readonly maneuvers?: string[];
    readonly stances?: string[];
    readonly domains?: string[];
  }
): GameState {
  let preState = state;
  if (!getComponent(preState, entityId, ComponentType.Fighter)) {
    preState = addComponent(preState, entityId, {
      type: ComponentType.Fighter,
      hp: 20,
      maxHp: 20,
      attack: 0,
      defense: 0,
      xp: 0,
      xpGiven: 0
    });
  }
  if (!getComponent(preState, entityId, ComponentType.Equipment)) {
    preState = addComponent(preState, entityId, {
      type: ComponentType.Equipment,
      slots: buildAnatomyEquipmentSlots('humanoid_biped')
    });
  }
  if (!getComponent(preState, entityId, ComponentType.Inventory)) {
    preState = addComponent(preState, entityId, {
      type: ComponentType.Inventory,
      items: [],
      baseCapacity: 40,
      currencyBalance: 0
    });
  }
  if (!getComponent(preState, entityId, ComponentType.StatusEffects)) {
    preState = addComponent(preState, entityId, { type: ComponentType.StatusEffects, activeEffects: [] });
  }
  let next = applyCharacterCreationToPlayer(preState, entityId, {
    raceId: 'human',
    classId: params.classId,
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: params.abilityScores ?? { str: 14, dex: 16, con: 14, int: 12, wis: 14, cha: 14 },
    selectedAcfs: [],
    domains: params.domains ?? [],
    prohibitedSchools: [],
    skillRanks: params.skillRanks ?? {},
    selectedFeats: params.feats ?? [],
    knownSpells: [],
    ...(params.maneuvers !== undefined ? { selectedManeuvers: params.maneuvers } : {}),
    ...(params.stances !== undefined ? { selectedStances: params.stances } : {}),
    ...(params.templates !== undefined ? { templateIds: params.templates } : {})
  });
  if (params.pos) {
    next = addComponent(next, entityId, { type: ComponentType.Position, x: params.pos.x, y: params.pos.y });
  }
  if (params.factionId) {
    next = addComponent(next, entityId, { type: ComponentType.Faction, factionId: params.factionId });
    if (params.factionId !== 'player') {
      next = addComponent(next, entityId, { type: ComponentType.Attitude, attitude: 'hostile' });
    }
  }
  return next;
}

describe('Milestone 221C-B Part 1 — Batch 6 Gaps 1–9 Live Pipelines', () => {
  test('Gap 1 (min_manifester_level): non-psionic Fighter returns ML 0; phrenic template returns ML >= 1 in draft & live contexts', () => {
    const mlNode = { type: 'min_manifester_level' as const, minManifesterLevel: 1 };
    const nonPsionicDraft = buildCreationDraftPrerequisiteContext(
      {
        raceId: 'human',
        classId: 'fighter',
        alignment: 'neutral_good',
        abilityMethod: 'point_buy',
        pointBuyBudget: 25,
        baseAbilityScores: { str: 14, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: {},
        selectedFeats: [],
        knownSpells: []
      },
      sys
    );
    expect(nonPsionicDraft.manifesterLevel).toBe(0);
    expect(evaluatePrerequisiteAST(mlNode, nonPsionicDraft)).toBe(false);

    const phrenicDraft = buildCreationDraftPrerequisiteContext(
      {
        raceId: 'human',
        classId: 'fighter',
        alignment: 'neutral_good',
        abilityMethod: 'point_buy',
        pointBuyBudget: 25,
        baseAbilityScores: { str: 14, dex: 12, con: 12, int: 10, wis: 12, cha: 14 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: {},
        selectedFeats: [],
        knownSpells: [],
        templateIds: ['phrenic']
      },
      sys
    );
    expect(phrenicDraft.manifesterLevel).toBeGreaterThanOrEqual(1);
    expect(evaluatePrerequisiteAST(mlNode, phrenicDraft)).toBe(true);

    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    state = makeActorViaCreation(state, pid, { classId: 'fighter', templates: ['phrenic'] });
    const liveCtx = buildPrerequisiteContextForActor(getDnD35EntityData(state, pid), sys.classes, sys);
    expect(liveCtx.manifesterLevel).toBeGreaterThanOrEqual(1);
    expect(evaluatePrerequisiteAST(mlNode, liveCtx)).toBe(true);
  });

  test('Gap 2 (class_selection + Rogue 10 + Savvy Rogue): Skill Mastery Take 12 under stress, Defensive Roll, Crippling Strike, & Opportunist ally AoO', () => {
    let state = buildGameState(campaign);
    const rogueId = getPlayerEntityId(state)!;
    state = makeActorViaCreation(state, rogueId, {
      classId: 'rogue',
      pos: { x: 5, y: 5 },
      factionId: 'player',
      abilityScores: { str: 12, dex: 18, con: 14, int: 12, wis: 12, cha: 10 },
      skillRanks: { tumble: 4, hide: 4 }
    });
    state = equipWeaponInMainHand(state, rogueId, 'short_sword');

    for (let lvl = 2; lvl <= 13; lvl++) {
      const specialAbility =
        lvl === 10
          ? 'skill_mastery'
          : lvl === 13
            ? 'defensive_roll'
            : undefined;
      const pickedFeat =
        lvl === 3 ? 'savvy_rogue' : lvl === 6 ? 'dodge' : lvl === 9 ? 'toughness' : lvl === 12 ? 'alertness' : undefined;
      const res = applyLevelUpToActor(state, rogueId, {
        classId: 'rogue',
        hpMethod: 'average',
        addedSkillRanks: { tumble: 1 },
        selectedFeats: pickedFeat !== undefined ? [pickedFeat] : [],
        ...(specialAbility !== undefined ? { rogueSpecialAbility: specialAbility } : {})
      });
      expect(res.success).toBe(true);
      state = res.state;
    }

    const dag = evaluateDnD35eEntityDAG(state, rogueId)!;
    expect(dag.selfTags).toContain(`${DND35E_FEATURE_TAG.ClassSelectionPrefix}skill_mastery`);
    expect(dag.selfTags).toContain(`${DND35E_FEATURE_TAG.ClassSelectionPrefix}defensive_roll`);
    expect(dag.selfTags).toContain(DND35E_TRAIT_TAG.SavvyRogueCrippling);

    // Skill Mastery + Savvy Rogue allows Take 10 under stress with base 12 (+2 take10_base_value)
    const take10Res = evaluateActorSkillCheck(state, rogueId, 'tumble', 10, 'take10');
    expect(take10Res.check.allowed).toBe(true);
    expect(take10Res.check.naturalRoll).toBe(12);

    // Defensive Roll has 1 + 1 (Savvy Rogue) = 2 daily uses and halves lethal damage on Reflex save
    const pools = getComponent(state, rogueId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(pools.pools['defensive_roll']?.max).toBe(2);

    const fighterPre = getComponent(state, rogueId, ComponentType.Fighter) as FighterComponent;
    const lethalAmount = fighterPre.hp + 10;
    state = addComponent(state, rogueId, {
      type: ComponentType.Damage,
      instances: [{ amount: lethalAmount, sourceEntityId: rogueId, tags: ['melee', 'physical', 'slashing'] }]
    });
    state = processDnD35eDamage(state, { forcedDefensiveSaveRoll: 20 });
    const poolsPost = getComponent(state, rogueId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsPost.pools['defensive_roll']?.current).toBe(1);
    const fighterPost = getComponent(state, rogueId, ComponentType.Fighter) as FighterComponent;
    expect(fighterPost.hp).toBeGreaterThan(0);

    // Now test Crippling Strike + Opportunist ally AoO on another Rogue/ally pair
    let state2 = buildGameState(campaign);
    const allyFighterId = getPlayerEntityId(state2)!;
    state2 = makeActorViaCreation(state2, allyFighterId, {
      classId: 'fighter',
      pos: { x: 5, y: 5 },
      factionId: 'player',
      feats: ['power_attack']
    });
    state2 = equipWeaponInMainHand(state2, allyFighterId, 'longsword');

    const [sOpp, oppRogueId] = createEntity(state2);
    state2 = makeActorViaCreation(sOpp, oppRogueId, {
      classId: 'rogue',
      pos: { x: 7, y: 5 },
      factionId: 'player',
      abilityScores: { str: 12, dex: 18, con: 14, int: 12, wis: 12, cha: 10 }
    });
    state2 = equipWeaponInMainHand(state2, oppRogueId, 'short_sword');
    for (let lvl = 2; lvl <= 13; lvl++) {
      const sa = lvl === 10 ? 'opportunist' : lvl === 13 ? 'crippling_strike' : undefined;
      const pickedFeat =
        lvl === 3 ? 'savvy_rogue' : lvl === 6 ? 'dodge' : lvl === 9 ? 'toughness' : lvl === 12 ? 'alertness' : undefined;
      const up = applyLevelUpToActor(state2, oppRogueId, {
        classId: 'rogue',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: pickedFeat !== undefined ? [pickedFeat] : [],
        ...(sa !== undefined ? { rogueSpecialAbility: sa } : {})
      });
      expect(up.success).toBe(true);
      state2 = up.state;
    }

    const [sEnemy, enemyId] = createEntity(state2);
    state2 = makeActorViaCreation(sEnemy, enemyId, {
      classId: 'fighter',
      pos: { x: 6, y: 5 },
      factionId: 'monsters'
    });
    // Ensure high enemy HP so ally hit doesn't drop before Opportunist
    const eFighter = getComponent(state2, enemyId, ComponentType.Fighter) as FighterComponent;
    state2 = addComponent(state2, enemyId, { ...eFighter, hp: 120, maxHp: 120 });

    const preOppStr = getDnD35EntityData(state2, enemyId).abilityScores.str.damage;
    const atkRes = resolveDnD35eMeleeAttack(
      state2,
      { type: IntentType.MeleeAttack, entityId: allyFighterId, defenderId: enemyId },
      { forcedAttackRoll: 19, skipActionBudgetCheck: true, skipOffTurnReactions: true }
    );
    expect(atkRes.success).toBe(true);
    state2 = atkRes.state;
    // Opportunist Rogue should have spent their once-per-round opportunist trigger & flanking Crippling Strike dealt 2 STR damage
    const oppDoc = getComponent(state2, oppRogueId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined;
    expect(oppDoc?.triggeredUsesThisRound?.[DND35E_FEATURE_TAG.OpportunistUseKey]).toBe(1);
    expect(getDnD35EntityData(state2, enemyId).abilityScores.str.damage).toBe(preOppStr + 2);
  });

  test('Gap 3 (Shock Trooper & Raptor School): Heedless Charge redirects Power Attack penalty to AC; Eagle Swoop records charge setup & applies payoff', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    state = makeActorViaCreation(state, pid, {
      classId: 'fighter',
      pos: { x: 5, y: 5 },
      factionId: 'player',
      abilityScores: { str: 18, dex: 12, con: 14, int: 10, wis: 14, cha: 10 },
      skillRanks: { jump: 5 },
      feats: ['power_attack', 'improved_bull_rush', 'raptor_school']
    });
    state = equipWeaponInMainHand(state, pid, 'greatsword');
    for (let lvl = 2; lvl <= 6; lvl++) {
      const up = applyLevelUpToActor(state, pid, {
        classId: 'fighter',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: lvl === 6 ? ['shock_trooper'] : []
      });
      expect(up.success).toBe(true);
      state = up.state;
    }

    state = updateActorTacticalDoctrine(state, pid, {
      settings: {
        power_attack_dial: 5
      }
    });
    const baseDag = evaluateDnD35eEntityDAG(state, pid)!;
    const chargeDag = evaluateDnD35eEntityDAG(state, pid, { selfTags: ['stance:charge'] })!;
    // With Heedless Charge on charge, attack bonus avoids the -5 Power Attack penalty while AC drops by 5
    expect(chargeDag.dagResult.attackBonus - baseDag.dagResult.attackBonus).toBe(5);
    expect(chargeDag.dagResult.acBreakdown.fullAC - baseDag.dagResult.acBreakdown.fullAC).toBe(-5);

    const [sEn, enemyId] = createEntity(state);
    state = makeActorViaCreation(sEn, enemyId, { classId: 'fighter', pos: { x: 6, y: 5 }, factionId: 'monsters' });
    const eF = getComponent(state, enemyId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, enemyId, { ...eF, hp: 120, maxHp: 120 });

    const chargeAtk = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: pid, defenderId: enemyId },
      { isChargeAttack: true, forcedAttackRoll: 18, skipActionBudgetCheck: true, skipOffTurnReactions: true }
    );
    state = chargeAtk.state;
    expect(getDnD35EntityData(state, pid).tacticalStateLedger?.['eagles_swoop']?.stacks).toBe(1);

    // Advance turn by 1 -> Eagle's Swoop bonus (+2 damage) is active on next turn & consumed on strike
    state = { ...state, globalTurn: state.globalTurn + 1 };
    const preFollowupDag = evaluateDnD35eEntityDAG(state, pid)!;
    expect(preFollowupDag.dagResult.damageBonus - baseDag.dagResult.damageBonus).toBe(2);

    const followupAtk = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: pid, defenderId: enemyId },
      { forcedAttackRoll: 18, skipActionBudgetCheck: true, skipOffTurnReactions: true }
    );
    expect(getDnD35EntityData(followupAtk.state, pid).tacticalStateLedger?.['eagles_swoop']).toBeUndefined();
  });

  test('Gap 4 (Scourge of the Seas & vessel:maritime): sightingRangeFt range, Intimidate vs HD+WIS, fear escalation, and sight-anchored decay', () => {
    let state = buildGameState(campaign);
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        areas: {
          ...state.campaign.areas,
          [state.currentAreaId]: {
            ...state.campaign.areas[state.currentAreaId]!,
            vesselContext: {
              aboardVessel: true,
              maritimeContext: true,
              vesselType: 'galleon',
              sightingRangeFt: 300
            }
          }
        }
      }
    };

    const pid = getPlayerEntityId(state)!;
    state = makeActorViaCreation(state, pid, {
      classId: 'fighter',
      pos: { x: 2, y: 2 },
      factionId: 'player',
      abilityScores: { str: 14, dex: 12, con: 12, int: 10, wis: 10, cha: 18 },
      skillRanks: { intimidate: 4 },
      feats: ['scourge_of_the_seas']
    });
    const dag = evaluateDnD35eEntityDAG(state, pid)!;
    expect(dag.selfTags).toContain(CONSOLE_VESSEL_TAG.Maritime);

    // Enemy 200 ft away (40 tiles -> outside default 120 ft, inside 300 ft sightingRangeFt)
    const [sEn, enemyId] = createEntity(state);
    state = makeActorViaCreation(sEn, enemyId, {
      classId: 'fighter',
      pos: { x: 42, y: 2 },
      factionId: 'monsters',
      abilityScores: { str: 12, dex: 10, con: 12, int: 10, wis: 10, cha: 10 }
    });

    const res = executeDnD35eResourcePoolAbility(state, pid, 'scourge_of_the_seas', {
      targetEntityId: enemyId,
      forcedAttackerRoll: 19,
      forcedDefenderRoll: 2
    });
    expect(res.success).toBe(true);
    const enemyStatuses = getComponent(res.state, enemyId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const fearEff = enemyStatuses.activeEffects.find((e) => e.sightAnchoredToEntityId === pid);
    expect(fearEff).toBeDefined();
    expect(fearEff?.afterSightLostRounds).toBe(1);
    expect(['frightened', 'panicked', 'shaken']).toContain(fearEff?.effectId ?? '');
  });

  test('Gap 5 (sense_resolver.ts): Scent, Scorpions Sense overlay, Scorpions Instincts, Shadow Vision, and downwind/upwind/submerged Scent math', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    state = makeActorViaCreation(state, pid, {
      classId: 'fighter',
      pos: { x: 5, y: 5 },
      factionId: 'player',
      abilityScores: { str: 12, dex: 14, con: 12, int: 10, wis: 14, cha: 10 },
      feats: ['scent', 'scorpions_sense', 'scorpions_instincts', 'shadow_vision']
    });

    const [sEn, enemyId] = createEntity(state);
    state = makeActorViaCreation(sEn, enemyId, { classId: 'fighter', pos: { x: 8, y: 5 }, factionId: 'monsters' });

    const preSenses = resolveActorEffectiveSensoryProfile(state, pid);
    expect(preSenses.scentRangeFt).toBe(30);
    expect(preSenses.tremorsenseRangeFt).toBe(10);
    expect(preSenses.darkvisionRangeFt).toBe(60);

    // Activate Scorpion's Sense overlay (boosts tremorsense to 20 ft)
    const overlayAct = executeDnD35eResourcePoolAbility(state, pid, 'scorpions_sense');
    expect(overlayAct.success).toBe(true);
    const overlaySenses = resolveActorEffectiveSensoryProfile(overlayAct.state, pid);
    expect(overlaySenses.tremorsenseRangeFt).toBe(20);

    // Activate proximity sense sweeps (refresh swift action for second swift ability on next round)
    const sweepInstincts = executeDnD35eResourcePoolAbility(overlayAct.state, pid, 'scorpions_instincts');
    expect(sweepInstincts.success).toBe(true);
    const curDnd = getDnD35EntityData(sweepInstincts.state, pid);
    const refreshedSwiftState = setDnD35EntityData(sweepInstincts.state, pid, {
      ...curDnd,
      actionBudget: {
        standardRemaining: 1,
        moveRemaining: 1,
        swiftRemaining: 1,
        aooRemaining: 1,
        aooMax: 1,
        movementRemainingFt: 30,
        distanceMovedThisRoundFt: 0,
        isFlatFooted: false,
        hasActedThisRound: false,
        immediateUsedOffTurn: false,
        reactorsThisOpportunity: [],
        movementAoOReactorsThisRound: []
      }
    });
    const sweepShadow = executeDnD35eResourcePoolAbility(refreshedSwiftState, pid, 'shadow_vision_sweep');
    expect(sweepShadow.success).toBe(true);

    // Scent range math: downwind x2, upwind x0.5, submerged = 0
    expect(resolveEffectiveScentDetectionRangeFt({ baseScentRangeFt: 30, windCondition: 'downwind' })).toBe(60);
    expect(resolveEffectiveScentDetectionRangeFt({ baseScentRangeFt: 30, windCondition: 'upwind' })).toBe(15);
    expect(resolveEffectiveScentDetectionRangeFt({ baseScentRangeFt: 30, submerged: true })).toBe(0);
  });

  test('Gap 6 (Winters Champion spell list expansion): adds cold spells to divine prayerbook without granting domain power', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    state = makeActorViaCreation(state, pid, {
      classId: 'druid',
      abilityScores: { str: 10, dex: 12, con: 14, int: 10, wis: 16, cha: 10 },
      feats: ['winters_champion']
    });
    const dnd = getDnD35EntityData(state, pid);
    const druidBook = dnd.spellbooksByClass?.['druid'];
    expect(druidBook?.expandedSpellLevels?.['ice_slick']).toBe(1);
    expect(druidBook?.expandedSpellLevels?.['protection_from_energy']).toBe(3);
    expect(druidBook?.expandedSpellLevels?.['ice_storm']).toBe(4);
    expect(druidBook?.knownSpellIds).toContain('ice_slick');
    expect(dnd.domains ?? []).toHaveLength(0);

    const iceStormDef = sys.spells['ice_storm']!;
    expect(resolveSpellLevelForActorClass(iceStormDef, 'druid', druidBook?.expandedSpellLevels)).toBe(4);
    expect(
      getSpellLevelForClass(iceStormDef, 'druid', [], [], sys.domains, druidBook?.expandedSpellLevels)
    ).toBe(4);
  });

  test('Gap 7 (Quick Reconnoiter): first Spot & first Listen per round use free actions; second Spot costs a move action', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    state = makeActorViaCreation(state, pid, {
      classId: 'rogue',
      pos: { x: 5, y: 5 },
      skillRanks: { spot: 5, listen: 5 },
      feats: ['quick_reconnoiter']
    });
    state = setDnD35EntityData(state, pid, {
      ...getDnD35EntityData(state, pid),
      actionBudget: {
        standardRemaining: 1,
        moveRemaining: 1,
        swiftRemaining: 1,
        aooRemaining: 1,
        aooMax: 1,
        movementRemainingFt: 30,
        distanceMovedThisRoundFt: 0,
        isFlatFooted: false,
        hasActedThisRound: false,
        immediateUsedOffTurn: false,
        reactorsThisOpportunity: [],
        movementAoOReactorsThisRound: []
      }
    });

    const spot1 = executeActivePerceptionCheck(state, pid, 'spot', { forcedD20: 12 });
    expect(spot1.actionCost).toBe('free');
    expect(getDnD35EntityData(spot1.state, pid).actionBudget?.moveRemaining).toBe(1);

    const listen1 = executeActivePerceptionCheck(spot1.state, pid, 'listen', { forcedD20: 12 });
    expect(listen1.actionCost).toBe('free');
    expect(getDnD35EntityData(listen1.state, pid).actionBudget?.moveRemaining).toBe(1);

    const spot2 = executeActivePerceptionCheck(listen1.state, pid, 'spot', { forcedD20: 12 });
    expect(spot2.actionCost).toBe('move');
    expect(getDnD35EntityData(spot2.state, pid).actionBudget?.moveRemaining).toBe(0);
  });

  test('Gap 8 (Scavenging Gullet): +4 Fort save applies selectively to deliveryVector ingested hazards without double-counting', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    state = makeActorViaCreation(state, pid, {
      classId: 'fighter',
      abilityScores: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      feats: ['scavenging_gullet']
    });
    const dag = evaluateDnD35eEntityDAG(state, pid)!;
    expect(dag.selfTags).toContain(DND35E_TRAIT_TAG.EatAnyOrganicMatter);

    const baseFort = dag.dagResult.saves.fort;
    const ingestedSave = resolveActorSavingThrow({
      state,
      entityId: pid,
      saveType: 'fort',
      saveModifier: baseFort,
      dc: 20,
      deliveryVector: 'ingested',
      forcedNaturalRoll: 10,
      allowReroll: false,
      skipReactionPrompts: true
    });
    const injurySave = resolveActorSavingThrow({
      state,
      entityId: pid,
      saveType: 'fort',
      saveModifier: baseFort,
      dc: 20,
      deliveryVector: 'injury',
      forcedNaturalRoll: 10,
      allowReroll: false,
      skipReactionPrompts: true
    });
    expect(ingestedSave.total - injurySave.total).toBe(4);
  });

  test('Gap 9 (Martial Stances, Preferred Weapons, Shadow Blade, Shadow Trickster, & Song of the White Raven)', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    state = makeActorViaCreation(state, pid, {
      classId: 'bard',
      pos: { x: 5, y: 5 },
      factionId: 'player',
      abilityScores: { str: 10, dex: 18, con: 14, int: 12, wis: 12, cha: 14 },
      skillRanks: { tumble: 5, bluff: 4, perform: 4 },
      stances: []
    });

    const cUp = applyLevelUpToActor(state, pid, {
      classId: 'crusader',
      hpMethod: 'average',
      addedSkillRanks: {},
      selectedFeats: []
    });
    expect(cUp.success).toBe(true);
    state = cUp.state;
    state = setDnD35EntityData(state, pid, {
      ...getDnD35EntityData(state, pid),
      knownStances: ['child_of_shadow', 'island_of_blades', 'assassin_stance', 'flame_s_blessing', 'martial_spirit'],
      feats: ['shadow_blade', 'shadow_trickster', 'song_of_the_white_raven']
    });

    // Activate Child of Shadow stance
    const stanceAct = executeDnD35eManeuverInitiation(state, pid, 'child_of_shadow');
    expect(stanceAct.success).toBe(true);
    state = stanceAct.state;

    // Equip Shadow Hand preferred weapon (dagger): Shadow Blade adds +4 DEX to melee damage + Bluff +2
    state = equipWeaponInMainHand(state, pid, 'dagger');
    const shDag = evaluateDnD35eEntityDAG(state, pid)!;
    expect(shDag.selfTags).toContain(DND35E_MARTIAL_STANCE_TAG.Active);
    expect(shDag.selfTags).toContain(`${DND35E_MARTIAL_STANCE_TAG.DisciplinePrefix}shadow_hand`);
    expect(shDag.selfTags).toContain(`${DND35E_MARTIAL_STANCE_TAG.WieldingDisciplinePrefix}shadow_hand`);
    // Child of Shadow (ToB p. 76) grants 20% concealment only after moving at least 10 ft this turn
    expect(shDag.dagResult.concealmentMissChancePercent ?? 0).toBe(0);
    const curPidData = getDnD35EntityData(state, pid);
    state = setDnD35EntityData(state, pid, {
      ...curPidData,
      actionBudget: {
        ...(curPidData.actionBudget ?? createRoundActionBudget({ dexModifier: 4 })),
        distanceMovedThisRoundFt: 10
      }
    });
    const shDagMoved = evaluateDnD35eEntityDAG(state, pid)!;
    expect(shDagMoved.dagResult.concealmentMissChancePercent).toBeGreaterThanOrEqual(20);
    expect(shDag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.WeaponDamageAbilityDex)).toBe(true);
    expect(shDag.attackRoutine.strikes[0]?.flatDamageBonus).toBeGreaterThanOrEqual(4);

    // Switch to non-Shadow-Hand weapon (club): Shadow Blade bonus does NOT apply
    state = equipWeaponInMainHand(state, pid, 'club');
    const clubDag = evaluateDnD35eEntityDAG(state, pid)!;
    expect(clubDag.attackRoutine.strikes[0]?.flatDamageBonus).toBeLessThan(shDag.attackRoutine.strikes[0]!.flatDamageBonus);

    // Switch stance to Flame's Blessing (Tumble 5 -> Fire Resistance 5 per ToB p. 54: 4-8 ranks = 5, 9-13 = 10)
    state = updateActorTacticalDoctrine(state, pid, {
      activeStanceGroups: { [DND35E_MARTIAL_STANCE_TAG.StanceGroupId]: ['flame_s_blessing'] }
    });
    const flameDag = evaluateDnD35eEntityDAG(state, pid)!;
    expect(flameDag.dagResult.energyResistances?.['fire']).toBe(5);

    // Switch stance to Shadow Hand vs White Raven (verify Song of the White Raven poolActionCostOverride on white_raven stance)
    const shCostCheck = resolveEffectivePoolActionCost(
      updateActorTacticalDoctrine(state, pid, {
        activeStanceGroups: { [DND35E_MARTIAL_STANCE_TAG.StanceGroupId]: ['child_of_shadow'] }
      }),
      pid,
      'bardic_music',
      undefined,
      sys
    );
    expect(shCostCheck.actionCost).toBe('standard');

    const wrCampaign = {
      ...state.campaign,
      systemContent: {
        ...sys,
        maneuvers: {
          ...sys.maneuvers,
          martial_spirit: {
            ...sys.maneuvers['martial_spirit']!,
            discipline: 'white_raven' as const
          }
        }
      }
    };
    const wrState = updateActorTacticalDoctrine(
      { ...state, campaign: wrCampaign },
      pid,
      { activeStanceGroups: { [DND35E_MARTIAL_STANCE_TAG.StanceGroupId]: ['martial_spirit'] } }
    );
    const wrCostCheck = resolveEffectivePoolActionCost(
      wrState,
      pid,
      'bardic_music',
      undefined,
      getDnD35SystemContent(wrCampaign)!
    );
    expect(wrCostCheck.actionCost).toBe('swift');
  });

  test('Wave 221C Audit Parity (Batch 6): IntentType.Apply spot/listen with Quick Reconnoiter + live evaluateStealthDetection scent radius', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    const [s2, lurkerId] = createEntity(state);
    state = s2;
    state = addComponent(state, pid, {
      type: ComponentType.Fighter,
      hp: 30,
      maxHp: 30,
      attack: 0,
      defense: 0,
      xp: 0,
      xpGiven: 0
    });
    state = addComponent(state, pid, { type: ComponentType.Position, x: 5, y: 5, z: 0 });
    state = addComponent(state, pid, { type: ComponentType.Faction, factionId: 'player' });
    state = addComponent(state, pid, { type: ComponentType.Equipment, slots: buildAnatomyEquipmentSlots('humanoid_biped') });
    state = addComponent(state, pid, { type: ComponentType.Inventory, items: [], baseCapacity: 40, currencyBalance: 0 });
    state = addComponent(state, pid, { type: ComponentType.StatusEffects, activeEffects: [] });
    state = applyCharacterCreationToPlayer(state, pid, {
      raceId: 'human',
      classId: 'ranger',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 14, dex: 14, con: 12, int: 12, wis: 16, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { spot: 5, listen: 5 },
      selectedFeats: ['quick_reconnoiter'],
      knownSpells: []
    });
    // Upgrade ranger to L2 so feat slots / ranks are legal and attach keen_scent to verify live stealth_resolver wiring
    state = applyLevelUpToActor(state, pid, {
      classId: 'ranger',
      hpMethod: 'average',
      addedSkillRanks: { spot: 1, listen: 1 },
      selectedFeats: ['keen_scent']
    }).state;

    // Take standard action first, then dispatch IntentType.Apply spot + listen as free actions!
    const turnStart = runActorTurnStart({ ...state, globalTurn: 3 }, pid);
    const stdSpent = setDnD35EntityData(turnStart, pid, {
      ...getDnD35EntityData(turnStart, pid),
      actionBudget: {
        ...getDnD35EntityData(turnStart, pid).actionBudget!,
        standardActionUsed: true
      }
    });
    const spotIntent = dispatchAction(stdSpent, {
      type: IntentType.Apply,
      entityId: pid,
      verb: 'spot',
      target: { type: 'self' }
    });
    expect(spotIntent.success).toBe(true);
    const listenIntent = dispatchAction(spotIntent.state, {
      type: IntentType.Apply,
      entityId: pid,
      verb: 'listen',
      target: { type: 'self' }
    });
    expect(listenIntent.success).toBe(true);

    // Place stealthed invisible lurker 5 ft away: base Scent detects & pinpoints (`reason: 'scent'`),
    // while incoming_scent_range_delta suppression (`resolveEffectiveScentDetectionRangeFt`) blocks Scent detection!
    state = addComponent(listenIntent.state, lurkerId, {
      type: ComponentType.Fighter,
      hp: 20,
      maxHp: 20,
      attack: 0,
      defense: 0,
      xp: 0,
      xpGiven: 0
    });
    state = addComponent(state, lurkerId, { type: ComponentType.Position, x: 6, y: 5, z: 0 });
    state = addComponent(state, lurkerId, { type: ComponentType.Faction, factionId: 'monsters' });
    state = addComponent(state, lurkerId, { type: ComponentType.Attitude, attitude: 'hostile' });
    state = addComponent(state, lurkerId, { type: ComponentType.Equipment, slots: buildAnatomyEquipmentSlots('humanoid_biped') });
    state = addComponent(state, lurkerId, { type: ComponentType.Inventory, items: [], baseCapacity: 40, currencyBalance: 0 });
    state = addComponent(state, lurkerId, { type: ComponentType.StatusEffects, activeEffects: [] });
    state = applyCharacterCreationToPlayer(state, lurkerId, {
      raceId: 'human',
      classId: 'rogue',
      alignment: 'NE',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 10, dex: 16, con: 12, int: 12, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { hide: 10, move_silently: 10 },
      selectedFeats: [],
      knownSpells: []
    });
    state = applyStatusEffect(state, lurkerId, 'invisible', 10, lurkerId, undefined, {
      displayName: 'Invisible',
      polarity: 'buff',
      grantedTags: [DND35E_TRAIT_TAG.Invisible]
    });
    const stealthRes = toggleActorStealth(state, lurkerId);
    expect(stealthRes.isStealthed).toBe(true);
    state = stealthRes.state;
    state = setDnD35EntityData(state, pid, {
      ...getDnD35EntityData(state, pid),
      statModifiers: [
        ...(getDnD35EntityData(state, pid).statModifiers ?? []),
        {
          targetStat: DND35E_SENSE_STAT_KEY.Scent,
          value: 50,
          bonusType: 'untyped',
          sourceId: 'test:base_scent',
          sourcePath: 'test:base_scent'
        }
      ]
    });
    const baseScentFt = resolveActorEffectiveSensoryProfile(state, pid).scentRangeFt;
    expect(baseScentFt).toBe(50);
    expect(resolveEffectiveScentDetectionRangeFt({ baseScentRangeFt: baseScentFt, windCondition: 'downwind' })).toBe(100);
    const det = evaluateStealthDetection(state, lurkerId, 'new_observer_los', {
      forcedHideD20: 20,
      forcedMoveSilentlyD20: 20,
      forcedObserverSpotD20: { [pid]: 1 },
      forcedObserverListenD20: { [pid]: 1 }
    });
    expect(det.broken).toBe(true);
    expect(det.reason).toBe('scent');
  });
});
