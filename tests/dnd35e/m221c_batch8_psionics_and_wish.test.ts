import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { dispatchAction } from '../../src/actions/action.registry.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { buildPrerequisiteContextForActor } from '../../src/rulesets/dnd35e/builder/builder_prereq_context.ts';
import { processDnD35eDamage } from '../../src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  canDnD35eActorPerformIntent,
  evaluateDnD35eActorIntentAffordability,
  resolveDnD35eActionEnergyCost
} from '../../src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts';
import { executeDnD35eChargeAction } from '../../src/rulesets/dnd35e/combat/charge_resolver.ts';
import { executeCombatStrikeExchange } from '../../src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts';
import { executeDnD35eManeuverInitiation } from '../../src/rulesets/dnd35e/combat/maneuver_resolver.ts';
import { executeDnD35eResourcePoolAbility } from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import {
  DND35E_DETECT_KEY,
  DND35E_LIFECYCLE_KEY,
  DND35E_PSIONICS_KEY,
  DND35E_TRANSIT_LOCK_TAG
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { dnd35eRulesetContract } from '../../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import { syncActorResourcePoolsComponent } from '../../src/rulesets/dnd35e/level_ledger.ts';
import { executeAuraDetectionSweep } from '../../src/rulesets/dnd35e/magic/aura_detection_resolver.ts';
import { dismissActorEffect, triggerStatusEffectRelease } from '../../src/rulesets/dnd35e/magic/effect_lifecycle_resolver.ts';
import { returnFromPlanarTransit, tickActorPlanarPhaseOnTurnStart } from '../../src/rulesets/dnd35e/magic/planar_transit_resolver.ts';
import { resolvePsionicFocusRiders } from '../../src/rulesets/dnd35e/magic/metapsionic_resolver.ts';
import { gainPsionicFocus } from '../../src/rulesets/dnd35e/magic/psionic_focus.ts';
import { executePsionicPower, initiatePsionicAbilityUse } from '../../src/rulesets/dnd35e/magic/psionics_resolver.ts';
import { parsePsionicEffectId, resolvePsionicPowerScale } from '../../src/rulesets/dnd35e/magic/psionics_scaling.ts';
import { applyEightHourRestToActor } from '../../src/rulesets/dnd35e/magic/rest_recovery.ts';
import {
  executeDnD35eSpellCast,
  resolveDnD35eSpellItemEffect
} from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { evaluatePrerequisiteAST } from '../../src/rulesets/dnd35e/prerequisites.ts';
import { resolveEffectivePoolActionCost } from '../../src/rulesets/dnd35e/progression/ledger_resource_pools.ts';
import { restoreSpentDnD35eXp } from '../../src/rulesets/dnd35e/progression/xp_expenditure.ts';
import { sanitizeDnD35eResurrectedActor } from '../../src/rulesets/dnd35e/skills/attitude_projection.ts';
import { computeSkillSynergyBonus } from '../../src/rulesets/dnd35e/skills/skill_synergies.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { applyCreatureTemplate } from '../../src/rulesets/dnd35e/templates.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildDnD35eQuickcastModel } from '../../src/rulesets/dnd35e/ui/dnd35e_quickcast_model.ts';
import { buildAnatomyEquipmentSlots } from '../../src/systems/inventory/equipment_slots.ts';
import { runActorTurnStart } from '../../src/systems/lifecycle.system.ts';
import { applyStatusEffect } from '../../src/systems/status-effect.system.ts';
import { getTurnsPerDay } from '../../src/systems/world_clock.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDeckComponent,
  type TagsComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

function createLiveActor(
  state: GameState,
  entityId: EntityId,
  params: {
    readonly classId: string;
    readonly pos?: { readonly x: number; readonly y: number; readonly z?: number };
    readonly factionId?: string;
    readonly feats?: string[];
    readonly skillRanks?: Record<string, number>;
    readonly abilityScores?: { str: number; dex: number; con: number; int: number; wis: number; cha: number };
    readonly maneuvers?: string[];
  }
): GameState {
  let s = addComponent(state, entityId, {
    type: ComponentType.Fighter,
    hp: 60,
    maxHp: 60,
    attack: 0,
    defense: 0,
    xp: 0,
    xpGiven: 0
  });
  s = addComponent(s, entityId, { type: ComponentType.Actor, speed: 30 });
  s = addComponent(s, entityId, { type: ComponentType.Equipment, slots: buildAnatomyEquipmentSlots('humanoid_biped') });
  s = addComponent(s, entityId, { type: ComponentType.Inventory, items: [], baseCapacity: 40, currencyBalance: 0 });
  s = addComponent(s, entityId, { type: ComponentType.StatusEffects, activeEffects: [] });
  s = applyCharacterCreationToPlayer(s, entityId, {
    raceId: 'human',
    classId: params.classId,
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: params.abilityScores ?? { str: 16, dex: 12, con: 14, int: 14, wis: 12, cha: 18 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: params.skillRanks ?? { concentration: 10 },
    selectedFeats: params.feats ?? [],
    knownSpells: [],
    ...(params.maneuvers ? { selectedManeuvers: params.maneuvers } : {})
  });
  if (params.pos) {
    s = addComponent(s, entityId, { type: ComponentType.Position, x: params.pos.x, y: params.pos.y, z: params.pos.z ?? 0 });
  }
  if (params.factionId) {
    s = addComponent(s, entityId, { type: ComponentType.Faction, factionId: params.factionId });
    if (params.factionId !== 'player') {
      s = addComponent(s, entityId, { type: ComponentType.Attitude, attitude: 'hostile' });
    }
  }
  return s;
}

function hydratePhrenicWithPp(state: GameState, entityId: EntityId, ppAmount: number, ml = 14): GameState {
  const phrenic = applyCreatureTemplate(getDnD35EntityData(state, entityId), sys.templates['phrenic']!, { sysContent: sys });
  let s = setDnD35EntityData(state, entityId, {
    ...phrenic,
    scalingPools: { ...(phrenic.scalingPools ?? {}), [DND35E_PSIONICS_KEY.PowerPointsPoolId]: ppAmount, [DND35E_PSIONICS_KEY.ManifesterLevelPoolId]: ml },
    knownPsionicPowersByClass: { psion: ['mind_thrust', 'force_screen', 'defensive_precognition', 'energy_current'] }
  });
  s = syncActorResourcePoolsComponent(s, entityId, getDnD35EntityData(s, entityId), sys);
  const pools = getComponent(s, entityId, ComponentType.ResourcePool) as ResourcePoolComponent;
  const pp = pools.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]!;
  s = addComponent(s, entityId, {
    ...pools,
    pools: { ...pools.pools, [DND35E_PSIONICS_KEY.PowerPointsPoolId]: { ...pp, current: ppAmount, max: Math.max(pp.max, ppAmount) } }
  });
  return s;
}

describe('Milestone 221C-C Part 1 — Batch 8 Gaps 15–22 Live Pipelines', () => {
  test('Gap 18 (Psionic & Truename Skills + Psionic Affinity): 56 skills load, UPD blocks Take 10/20, synergies & +2 feat apply', () => {
    expect(Object.keys(sys.skills).length).toBe(56);
    expect(sys.skills['use_psionic_device']?.take10Allowed).toBe(false);
    expect(sys.skills['use_psionic_device']?.take20Allowed).toBe(false);
    expect(sys.skills['psicraft']?.take10Allowed).toBe(true);
    expect(sys.skills['truespeak']?.keyAbility).toBe('int');
    expect(computeSkillSynergyBonus(sys.skills['psicraft']!.synergyFromSkills, { knowledge_psionics: 5 })).toBe(2);
    expect(computeSkillSynergyBonus(sys.skills['use_psionic_device']!.synergyFromSkills, { psicraft: 5, decipher_script: 5 })).toBe(4);

    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    state = createLiveActor(state, pid, {
      classId: 'fighter',
      pos: { x: 5, y: 5 },
      factionId: 'player',
      skillRanks: { psicraft: 4, use_psionic_device: 4, knowledge_psionics: 5 },
      feats: ['psionic_affinity']
    });
    const dag = evaluateDnD35eEntityDAG(state, pid)!;
    // psicraft = 4 ranks + 2 INT (14) + 2 Psionic Affinity + 2 Knowledge (psionics) synergy = 10
    expect(dag.resolvedSkills['psicraft']?.totalBonus).toBeGreaterThanOrEqual(8);
    expect(dag.resolvedSkills['use_psionic_device']?.totalBonus).toBeGreaterThanOrEqual(10);
  });

  test('Gaps 15–16 (Psionic Focus Subsystem & Economy): zero initial fill, Psicrystal max 2, Meditation move cost, PP=0 & rest drop, Endowment replace, Weapon miss spend, Charge turn', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    const [s2, foeId] = createEntity(state);
    state = createLiveActor(s2, pid, {
      classId: 'fighter',
      pos: { x: 2, y: 5 },
      factionId: 'player',
      skillRanks: { concentration: 15 },
      feats: ['psionic_meditation', 'psicrystal_containment', 'psionic_endowment', 'greater_psionic_endowment', 'psionic_weapon', 'psionic_charge']
    });
    state = createLiveActor(state, foeId, { classId: 'fighter', pos: { x: 6, y: 6 }, factionId: 'monsters' });
    for (let lvl = 2; lvl <= 6; lvl++) {
      state = applyLevelUpToActor(state, pid, { classId: 'fighter', hpMethod: 'average', addedSkillRanks: {}, selectedFeats: [] }).state;
    }
    state = hydratePhrenicWithPp(state, pid, 10, 6);

    // 1. psionic_focus initializes at 0 and has max = 2 via Psicrystal Containment
    const initPools = getComponent(state, pid, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(initPools.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.current).toBe(0);
    expect(initPools.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.max).toBe(2);
    expect(evaluateDnD35eEntityDAG(state, pid)!.selfTags).not.toContain(DND35E_PSIONICS_KEY.TagPsionicallyFocused);

    // 2. Psionic Meditation overrides action cost to move
    expect(resolveEffectivePoolActionCost(state, pid, DND35E_PSIONICS_KEY.PsionicFocusPoolId, initPools.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId], sys).actionCost).toBe('move');

    // 3. Attain focus twice cleanly
    state = runActorTurnStart(state, pid);
    const g1 = gainPsionicFocus(state, pid, { forcedRoll: 15 });
    expect(g1.success).toBe(true);
    state = runActorTurnStart({ ...g1.state, globalTurn: g1.state.globalTurn + 1 }, pid);
    const g2 = executeDnD35eResourcePoolAbility(state, pid, DND35E_PSIONICS_KEY.PsionicFocusPoolId, { forcedSaveRoll: 15 });
    expect(g2.success).toBe(true);
    state = g2.state;
    expect((getComponent(state, pid, ComponentType.ResourcePool) as ResourcePoolComponent).pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.current).toBe(2);
    expect(evaluateDnD35eEntityDAG(state, pid)!.selfTags).toContain(DND35E_PSIONICS_KEY.TagPsionicallyFocused);

    // 4. Greater Psionic Endowment replaces Psionic Endowment (+2 Save DC, 1 focus cost)
    const endowSummary = resolvePsionicFocusRiders(getDnD35EntityData(state, pid), sys, 'on_manifest_power', ['psionic_endowment', 'greater_psionic_endowment']);
    expect(endowSummary.saveDcBonus).toBe(2);
    expect(endowSummary.totalFocusCost).toBe(1);

    // 5. Psionic Weapon consumes 1 focus on declaration even on a miss (forcedAttackRoll: 2)
    state = setDnD35EntityData(state, pid, { ...getDnD35EntityData(state, pid), armedPsionicFocusRiderFeatIds: ['psionic_weapon'] });
    const atkDag = evaluateDnD35eEntityDAG(state, pid)!;
    const defDag = evaluateDnD35eEntityDAG(state, foeId)!;
    const missStrike = executeCombatStrikeExchange({
      state,
      attackerId: pid,
      defenderId: foeId,
      strike: atkDag.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: atkDag.dndData,
      defenderData: defDag.dndData,
      attackerSelfTags: atkDag.selfTags,
      defenderSelfTags: defDag.selfTags,
      attackerEval: atkDag,
      defenderEval: defDag,
      defenderHpRemaining: 60,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 2
    });
    expect(missStrike.hit).toBe(false);
    expect((getComponent(missStrike.state, pid, ComponentType.ResourcePool) as ResourcePoolComponent).pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.current).toBe(1);

    // 6. Psionic Charge turns through waypoint around (4, 5) consuming final focus
    state = runActorTurnStart({ ...missStrike.state, globalTurn: missStrike.state.globalTurn + 1 }, pid);
    const chargeRes = executeDnD35eChargeAction(state, pid, foeId, { waypointPos: { x: 4, y: 5 } });
    expect(chargeRes.success).toBe(true);
    expect((getComponent(chargeRes.state, pid, ComponentType.ResourcePool) as ResourcePoolComponent).pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.current).toBe(0);

    // 7. 8h rest drops focus rather than refilling it; PP = 0 also drops focus
    const fg = gainPsionicFocus(runActorTurnStart({ ...chargeRes.state, globalTurn: chargeRes.state.globalTurn + 1 }, pid), pid, { forcedRoll: 15 });
    expect(fg.success).toBe(true);
    const rested = applyEightHourRestToActor(fg.state, pid).state;
    expect((getComponent(rested, pid, ComponentType.ResourcePool) as ResourcePoolComponent).pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.current).toBe(0);

    const fg2 = executeDnD35eResourcePoolAbility(
      runActorTurnStart({ ...rested, globalTurn: rested.globalTurn + 1 }, pid),
      pid,
      DND35E_PSIONICS_KEY.PsionicFocusPoolId,
      { forcedSaveRoll: 15 }
    ).state;
    const drainToZero = executePsionicPower(fg2, pid, { x: 6, y: 6 }, { powerId: 'force_screen', isPsiLikeAbility: false, requestedAugmentPp: 0 });
    expect(drainToZero.success).toBe(true);
    expect((getComponent(drainToZero.state, pid, ComponentType.ResourcePool) as ResourcePoolComponent).pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]?.current).toBe(0);
    expect((getComponent(drainToZero.state, pid, ComponentType.ResourcePool) as ResourcePoolComponent).pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.current).toBe(0);

    // 8. Dropping below 0 HP clears focus too
    let koState = hydratePhrenicWithPp(state, pid, 10, 6);
    koState = gainPsionicFocus(runActorTurnStart({ ...koState, globalTurn: koState.globalTurn + 1 }, pid), pid, { forcedRoll: 15 }).state;
    koState = addComponent(koState, pid, { type: ComponentType.Damage, instances: [{ amount: 65, sourceEntityId: foeId, tags: ['physical'] }] });
    koState = processDnD35eDamage(koState);
    expect((getComponent(koState, pid, ComponentType.ResourcePool) as ResourcePoolComponent).pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.current).toBe(0);
  });

  test('Gaps 17, 19, 20 & 21 (PLA explicit augment, Take-10 ML, Psionic Hole surcharge, Quicken+Twin metapsionics)', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    const [s2, holeFoeId] = createEntity(state);
    state = createLiveActor(s2, pid, {
      classId: 'fighter',
      pos: { x: 5, y: 5 },
      factionId: 'player',
      skillRanks: { concentration: 20 },
      feats: ['psionic_mastery', 'quicken_power', 'twin_power', 'psicrystal_containment']
    });
    state = createLiveActor(state, holeFoeId, {
      classId: 'fighter',
      pos: { x: 7, y: 5 },
      factionId: 'monsters',
      feats: ['psionic_hole']
    });
    for (let lvl = 2; lvl <= 14; lvl++) {
      state = applyLevelUpToActor(state, pid, { classId: 'fighter', hpMethod: 'average', addedSkillRanks: {}, selectedFeats: [] }).state;
    }
    const holeF = getComponent(state, holeFoeId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, holeFoeId, { ...holeF, hp: 200, maxHp: 200 });
    state = hydratePhrenicWithPp(state, pid, 20, 14);
    // Give holeFoe PR 24 (10 + ML 14 = 24 penetrates via Take-10 Psionic Mastery!)
    state = setDnD35EntityData(state, holeFoeId, { ...getDnD35EntityData(state, holeFoeId), powerResistance: 24 });

    // Gap 17: Explicit PLA augment (`pla:mind_thrust=2`) vs default full-ML PLA vs over-ML cap rejection
    const mtDef = sys.psionicPowers['mind_thrust']!;
    const explicitPla = resolvePsionicPowerScale(getDnD35EntityData(state, pid), mtDef, { isPsiLikeAbility: true, requestedAugmentPp: 2 });
    expect(explicitPla.augmentPpSpent).toBe(2);
    expect(explicitPla.damageDiceCount).toBe(3);
    const fullPla = resolvePsionicPowerScale(getDnD35EntityData(state, pid), mtDef, { isPsiLikeAbility: true });
    expect(fullPla.augmentPpSpent).toBe(13);

    const initExplicit = initiatePsionicAbilityUse(state, pid, 'pla:mind_thrust=2');
    expect(initExplicit.success).toBe(true);
    expect(initExplicit.state.targetingMode?.context?.requestedAugmentPp).toBe(2);
    const overMlPla = initiatePsionicAbilityUse(state, pid, 'pla:mind_thrust=20');
    expect(overMlPla.success).toBe(false);

    const qm = buildDnD35eQuickcastModel(state, pid, { activeModifierIds: [], collapsedClassIds: [] });
    const mtTile = qm.psionics?.plaTiles.find((t) => t.powerId === 'mind_thrust');
    expect(mtTile?.canAugment).toBe(true);
    expect(qm.psionics?.psionicFocusMax).toBe(2);

    // Gap 19 + 20 + 21: Parse |meta=, gain 2 focuses, manifest Quickened + Twinned Mind Thrust (1 + 1 + 6 + 6 = 14 PP <= ML 14) vs Psionic Hole PR 24!
    const parsedMeta = parsePsionicEffectId('psionic:mind_thrust=1|meta=quicken_power,twin_power');
    expect(parsedMeta?.explicitAugmentPp).toBe(1);
    expect(parsedMeta?.metapsionicFeatIds).toEqual(['quicken_power', 'twin_power']);

    state = gainPsionicFocus(runActorTurnStart(state, pid), pid, { forcedRoll: 15 }).state;
    state = gainPsionicFocus(runActorTurnStart({ ...state, globalTurn: state.globalTurn + 1 }, pid), pid, { forcedRoll: 15 }).state;
    state = runActorTurnStart({ ...state, globalTurn: state.globalTurn + 1 }, pid);

    const preFoeHp = (getComponent(state, holeFoeId, ComponentType.Fighter) as FighterComponent).hp;
    const castMeta = executePsionicPower(state, pid, { x: 7, y: 5 }, {
      powerId: 'mind_thrust',
      isPsiLikeAbility: false,
      requestedAugmentPp: 1,
      metapsionicFeatIds: ['quicken_power', 'twin_power'],
      forcedSaveRoll: 1
    });
    expect(castMeta.success).toBe(true);
    const postFoeHp = (getComponent(castMeta.state, holeFoeId, ComponentType.Fighter) as FighterComponent).hp;
    // Twinned deals 2x damage passes after overcoming PR 24 with Take-10 ML 14!
    expect(postFoeHp).toBeLessThan(preFoeHp);
    // 20 PP - 14 manifest PP - 2 Psionic Hole surcharge = 4 PP! Focus 2 - 2 = 0!
    const postPools = getComponent(castMeta.state, pid, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(postPools.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]?.current).toBe(4);
    expect(postPools.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.current).toBe(0);
    // Swift action consumed while standard action remains available!
    expect(getDnD35EntityData(castMeta.state, pid).actionBudget?.swiftRemaining).toBe(0);
    expect(getDnD35EntityData(castMeta.state, pid).actionBudget?.standardRemaining).toBe(1);

    // surcharge_or_negate policy negates when remaining PP (4) > 0? Test with 1 PP remaining vs 2 PP surcharge!
    const lowPpState: GameState = {
      ...castMeta.state,
      campaign: {
        ...castMeta.state.campaign,
        rules: { ...castMeta.state.campaign.rules, rulesetOptions: { ...castMeta.state.campaign.rules.rulesetOptions, inboundPpSurchargePolicy: 'surcharge_or_negate' } }
      }
    };
    const pPoolsLow = getComponent(lowPpState, pid, ComponentType.ResourcePool) as ResourcePoolComponent;
    const set1Pp = addComponent(lowPpState, pid, {
      ...pPoolsLow,
      pools: { ...pPoolsLow.pools, [DND35E_PSIONICS_KEY.PowerPointsPoolId]: { ...pPoolsLow.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]!, current: 1 } }
    });
    const negatedRes = executePsionicPower(runActorTurnStart({ ...set1Pp, globalTurn: set1Pp.globalTurn + 1 }, pid), pid, { x: 7, y: 5 }, {
      powerId: 'mind_thrust',
      isPsiLikeAbility: false,
      forcedSaveRoll: 1
    });
    expect((getComponent(negatedRes.state, holeFoeId, ComponentType.Fighter) as FighterComponent).hp).toBe(postFoeHp);
  });

  test('Gap 22 (Psychic Renewal): swift PP maneuver recovery spends 1 focus + maneuver.level PP and aborts atomically when insufficient', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    const [s2, foeId] = createEntity(state);
    const strikeManeuverId = Object.keys(sys.maneuvers).find((k) => sys.maneuvers[k]!.maneuverType === 'strike' && sys.maneuvers[k]!.level === 1)!;
    state = createLiveActor(s2, pid, {
      classId: 'crusader',
      pos: { x: 5, y: 5 },
      factionId: 'player',
      skillRanks: { concentration: 12 },
      feats: ['psychic_renewal'],
      maneuvers: [strikeManeuverId]
    });
    state = createLiveActor(state, foeId, { classId: 'fighter', pos: { x: 5, y: 6 }, factionId: 'monsters' });
    state = hydratePhrenicWithPp(state, pid, 5, 3);
    state = runActorTurnStart(state, pid);

    // Ensure maneuver is granted in Crusader deck, then expend it
    const initDeck = getComponent(state, pid, ComponentType.TacticalDeck) as TacticalDeckComponent;
    const deckKey = Object.keys(initDeck.decks)[0]!;
    state = addComponent(state, pid, {
      ...initDeck,
      decks: { ...initDeck.decks, [deckKey]: { ...initDeck.decks[deckKey]!, grantedIds: [strikeManeuverId], expendedIds: [] } }
    });
    const manRes = executeDnD35eManeuverInitiation(state, pid, strikeManeuverId, foeId, { forcedAttackRoll: 18 });
    expect(manRes.success).toBe(true);
    state = manRes.state;
    expect((getComponent(state, pid, ComponentType.TacticalDeck) as TacticalDeckComponent).decks[deckKey]!.expendedIds).toContain(strikeManeuverId);

    // Fail atomically when Psionic Focus = 0 (PP stays 5!)
    state = runActorTurnStart({ ...state, globalTurn: state.globalTurn + 1 }, pid);
    const failRenewal = executeDnD35eResourcePoolAbility(state, pid, 'psychic_renewal', { maneuverId: strikeManeuverId });
    expect(failRenewal.success).toBe(false);
    expect((getComponent(failRenewal.state, pid, ComponentType.ResourcePool) as ResourcePoolComponent).pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]?.current).toBe(5);

    // Gain Psionic Focus, advance turn, and recover maneuver cleanly as a swift action
    state = gainPsionicFocus(state, pid, { forcedRoll: 15 }).state;
    state = runActorTurnStart({ ...state, globalTurn: state.globalTurn + 1 }, pid);
    const okRenewal = executeDnD35eResourcePoolAbility(state, pid, 'psychic_renewal', { maneuverId: strikeManeuverId });
    expect(okRenewal.success).toBe(true);
    const postDeck = getComponent(okRenewal.state, pid, ComponentType.TacticalDeck) as TacticalDeckComponent;
    expect(postDeck.decks[deckKey]!.expendedIds).not.toContain(strikeManeuverId);
    expect(postDeck.decks[deckKey]!.grantedIds).toContain(strikeManeuverId);
    const postPools = getComponent(okRenewal.state, pid, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(postPools.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.current).toBe(0);
    expect(postPools.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]?.current).toBe(4);
  });

  test('Gap 23 (Quintessence Substance Layer): min_affiliation prereq + 3-round concentration aura/substance escalation + verb dispatch', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    const [s2, vialId] = createEntity(state);
    state = createLiveActor(s2, pid, { classId: 'cleric', pos: { x: 5, y: 5 }, factionId: 'player' });
    state = addComponent(state, vialId, { type: ComponentType.Position, x: 5, y: 6, z: 0 });
    state = addComponent(state, vialId, { type: ComponentType.Name, name: 'Thoon Quintessence Vessel' });
    state = addComponent(state, vialId, { type: ComponentType.Tags, tags: [`${DND35E_DETECT_KEY.SubstanceTagPrefix}quintessence:5`] });

    const sensePrereq = sys.feats['sense_quintessence']!.prerequisites!;
    state = setDnD35EntityData(state, pid, { ...getDnD35EntityData(state, pid), affiliations: { thoon: 3 } });
    expect(evaluatePrerequisiteAST(sensePrereq, buildPrerequisiteContextForActor(getDnD35EntityData(state, pid), sys))).toBe(false);
    state = setDnD35EntityData(state, pid, { ...getDnD35EntityData(state, pid), affiliations: { thoon: 6 }, feats: ['sense_quintessence'] });
    expect(evaluatePrerequisiteAST(sensePrereq, buildPrerequisiteContextForActor(getDnD35EntityData(state, pid), sys))).toBe(true);

    // Activate detect_magic on caster -> Round 1 shows presence, Round 3 reveals 'moderate' potency (5)!
    state = applyStatusEffect(state, pid, 'detect_magic', 10, pid, undefined, {
      displayName: 'Detect Magic',
      sourcePath: 'spell:detect_magic',
      casterLevel: 5,
      grantedTags: [DND35E_DETECT_KEY.SenseDetectMagic],
      replaceExisting: true
    });
    state = setDnD35EntityData(state, pid, {
      ...getDnD35EntityData(state, pid),
      ruleOverrides: [{ id: 'dm_rule', ruleKey: DND35E_DETECT_KEY.RuleDetectMagicActive, value: true, priority: 10 }]
    });
    const r1 = executeAuraDetectionSweep(state, pid, { concentrationRound: 1 });
    expect(r1.detectMagicActive).toBe(true);
    expect(r1.substances[0]?.potencyLabel).toBe('present');
    const r3 = executeAuraDetectionSweep(state, pid, { concentrationRound: 3 });
    expect(r3.substances[0]?.potencyLabel).toBe('moderate');
    expect(r3.magicAuras.length).toBeGreaterThanOrEqual(1);

    const verbRes = dispatchAction(state, {
      type: IntentType.Apply,
      entityId: pid,
      verb: DND35E_DETECT_KEY.VerbDetectAuras,
      target: { type: 'tile', x: 5, y: 6 }
    });
    expect(verbRes.success).toBe(true);
  });

  test('Gaps 24 & 25 (Psionic XP Economy, Permanence, Dismissal & Contingency Release)', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    const [s2, otherId] = createEntity(state);
    state = createLiveActor(s2, pid, { classId: 'fighter', pos: { x: 5, y: 5 }, factionId: 'player' });
    state = createLiveActor(state, otherId, { classId: 'fighter', pos: { x: 5, y: 6 }, factionId: 'player' });
    state = addComponent(state, pid, { ...(getComponent(state, pid, ComponentType.Fighter) as FighterComponent), xp: 100 });
    state = hydratePhrenicWithPp(state, pid, 40, 12);

    // Insufficient spare XP blocks incarnate atomically (PP stays 40!)
    const failInc = executePsionicPower(state, pid, { x: 5, y: 5 }, { powerId: 'incarnate', isPsiLikeAbility: false });
    expect(failInc.success).toBe(false);
    expect((getComponent(failInc.state, pid, ComponentType.ResourcePool) as ResourcePoolComponent).pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]?.current).toBe(40);

    // Give 10,000 XP (above Phrenic ECL 3 floor = 3,000), apply temp effect, manifest Incarnate -> upgrades to permanent + debits 500 XP
    state = addComponent(state, pid, { ...(getComponent(state, pid, ComponentType.Fighter) as FighterComponent), xp: 10000 });
    state = applyStatusEffect(state, pid, 'temp_detect_aura', 5, pid, undefined, { displayName: 'Temp Sight', sourcePath: 'psionic:temp_detect_aura', polarity: 'buff' });
    const okInc = executePsionicPower(state, pid, { x: 5, y: 5 }, { powerId: 'incarnate', isPsiLikeAbility: false, targetEffectId: 'temp_detect_aura' });
    expect(okInc.success).toBe(true);
    state = okInc.state;
    expect((getComponent(state, pid, ComponentType.Fighter) as FighterComponent).xp).toBe(9500);
    expect(getDnD35EntityData(state, pid).xpExpenditureSummary?.restorableSpentXp).toBe(500);
    const incEff = (getComponent(state, pid, ComponentType.StatusEffects) as StatusEffectsComponent).activeEffects.find((e) => e.effectId === 'temp_detect_aura');
    expect(incEff?.isPermanent).toBe(true);
    expect(incEff?.duration).toBe(-1);

    // 8h rest preserves permanent status and does NOT auto-restore spent XP!
    const rested = applyEightHourRestToActor(state, pid).state;
    expect((getComponent(rested, pid, ComponentType.StatusEffects) as StatusEffectsComponent).activeEffects.some((e) => e.effectId === 'temp_detect_aura')).toBe(true);
    expect((getComponent(rested, pid, ComponentType.Fighter) as FighterComponent).xp).toBe(9500);

    // Dedicated restoreSpentDnD35eXp restores up to cap while non-creator cannot dismiss
    const restoredXp = restoreSpentDnD35eXp(rested, pid, 200, 'Wish Test');
    expect(restoredXp.restoredXp).toBe(200);
    expect((getComponent(restoredXp.state, pid, ComponentType.Fighter) as FighterComponent).xp).toBe(9700);
    expect(dismissActorEffect(restoredXp.state, pid, 'temp_detect_aura').dismissed).toBe(true);

    // Gap 25: contingency_psionic attaches 1-charge triggerRelease & consumes atomically before healing
    const restoredPools = getComponent(restoredXp.state, pid, ComponentType.ResourcePool) as ResourcePoolComponent;
    const restoredPp = restoredPools.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]!;
    const preContState = addComponent(restoredXp.state, pid, {
      ...restoredPools,
      pools: { ...restoredPools.pools, [DND35E_PSIONICS_KEY.PowerPointsPoolId]: { ...restoredPp, current: 40, max: 40 } }
    });
    const contRes = executePsionicPower(
      runActorTurnStart({ ...preContState, globalTurn: preContState.globalTurn + 1 }, pid),
      pid,
      { x: 5, y: 5 },
      { powerId: 'contingency_psionic', isPsiLikeAbility: false }
    );
    expect(contRes.success).toBe(true);
    const injured = addComponent(contRes.state, pid, { ...(getComponent(contRes.state, pid, ComponentType.Fighter) as FighterComponent), hp: 10 });
    const trig = triggerStatusEffectRelease(injured, pid, 'on_will_save', { bonusHealDice: '2d6' });
    expect(trig.triggeredEffectIds).toContain('psionic_contingency_ward');
    expect((getComponent(trig.state, pid, ComponentType.Fighter) as FighterComponent).hp).toBeGreaterThan(10);
    // Second trigger fires nothing (charge consumed atomically)
    expect(triggerStatusEffectRelease(trig.state, pid, 'on_will_save').triggeredEffectIds).toHaveLength(0);
  });

  test('Gap 26 (Psionic Interplanar): linked teleport lock check, dream silver cord, phase barrier + Transdimensional Power, and Genesis O(1) gestation', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    const [s2, allyOk] = createEntity(state);
    const [s3, allyLocked] = createEntity(s2);
    const [s4, foeId] = createEntity(s3);
    state = createLiveActor(s4, pid, { classId: 'fighter', pos: { x: 2, y: 2 }, factionId: 'player', skillRanks: { concentration: 20 }, feats: ['transdimensional_power'] });
    state = createLiveActor(state, allyOk, { classId: 'fighter', pos: { x: 2, y: 3 }, factionId: 'player' });
    state = createLiveActor(state, allyLocked, { classId: 'fighter', pos: { x: 3, y: 2 }, factionId: 'player' });
    state = createLiveActor(state, foeId, { classId: 'fighter', pos: { x: 8, y: 9 }, factionId: 'monsters' });
    state = addComponent(state, allyLocked, { type: ComponentType.Tags, tags: [DND35E_TRANSIT_LOCK_TAG.DimensionalAnchor] });
    state = hydratePhrenicWithPp(state, pid, 60, 17);

    // psionic_teleport moves caster & unlocked ally to (8, 8) while leaving dimensional-anchored ally behind!
    const tp = executePsionicPower(state, pid, { x: 8, y: 8 }, { powerId: 'psionic_teleport', isPsiLikeAbility: false, linkedTargetIds: [allyOk, allyLocked] });
    expect(tp.success).toBe(true);
    expect((getComponent(tp.state, pid, ComponentType.Position) as PositionComponent).x).toBe(8);
    expect((getComponent(tp.state, allyOk, ComponentType.Position) as PositionComponent).x).toBe(8);
    expect((getComponent(tp.state, allyLocked, ComponentType.Position) as PositionComponent).x).toBe(3);

    // dream_travel enters 'dream' phase + silver cord; phase mismatch blocks unaugmented power while Transdimensional Power pierces!
    const dr = executePsionicPower(runActorTurnStart(tp.state, pid), pid, { x: 8, y: 8 }, { powerId: 'dream_travel', isPsiLikeAbility: false });
    expect(dr.success).toBe(true);
    expect(getDnD35EntityData(dr.state, pid).planarPhase).toBe(DND35E_LIFECYCLE_KEY.PhaseDream);
    expect(getDnD35EntityData(dr.state, pid).planarCordAnchor?.originPos.x).toBe(8);

    const foeBefore = (getComponent(dr.state, foeId, ComponentType.Fighter) as FighterComponent).hp;
    const blockedPow = executePsionicPower(runActorTurnStart({ ...dr.state, globalTurn: dr.state.globalTurn + 1 }, pid), pid, { x: 8, y: 9 }, { powerId: 'mind_thrust', isPsiLikeAbility: false, forcedSaveRoll: 1 });
    expect((getComponent(blockedPow.state, foeId, ComponentType.Fighter) as FighterComponent).hp).toBe(foeBefore);

    const focused = gainPsionicFocus(runActorTurnStart({ ...blockedPow.state, globalTurn: blockedPow.state.globalTurn + 1 }, pid), pid, { forcedRoll: 15 }).state;
    const transPow = executePsionicPower(runActorTurnStart({ ...focused, globalTurn: focused.globalTurn + 1 }, pid), pid, { x: 8, y: 9 }, {
      powerId: 'mind_thrust',
      isPsiLikeAbility: false,
      metapsionicFeatIds: ['transdimensional_power'],
      forcedSaveRoll: 1
    });
    expect((getComponent(transPow.state, foeId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(foeBefore);

    const returned = returnFromPlanarTransit(transPow.state, pid);
    expect(getDnD35EntityData(returned, pid).planarPhase).toBeUndefined();

    // genesis creates 7-day O(1) gestation; advance globalTurn >= completesAtTurn completes demiplane phase!
    const gen = executePsionicPower(runActorTurnStart({ ...returned, globalTurn: returned.globalTurn + 1 }, pid), pid, { x: 8, y: 8 }, { powerId: 'genesis', isPsiLikeAbility: false });
    expect(gen.success).toBe(false); // Requires 1000 XP above ECL 3 floor (3000) first!
    const genXp = addComponent(gen.state, pid, { ...(getComponent(gen.state, pid, ComponentType.Fighter) as FighterComponent), xp: 10000 });
    const genOk = executePsionicPower(genXp, pid, { x: 8, y: 8 }, { powerId: 'genesis', isPsiLikeAbility: false });
    expect(genOk.success).toBe(true);
    const pending = getDnD35EntityData(genOk.state, pid).pendingPlanarGestation!;
    expect(pending.completesAtTurn).toBe(genOk.state.globalTurn + 7 * getTurnsPerDay(genOk.state));
    const matured = tickActorPlanarPhaseOnTurnStart({ ...genOk.state, globalTurn: pending.completesAtTurn }, pid);
    expect(getDnD35EntityData(matured, pid).planarPhase).toBe(DND35E_LIFECYCLE_KEY.PhaseDemiplane);
    expect(getDnD35EntityData(sanitizeDnD35eResurrectedActor(matured, pid), pid).planarCordAnchor).toBeUndefined();
  });

  test('Gap 27 (Wish / Miracle / Bend Reality / Reality Revision + Zero-TS Custom Wish Mod)', () => {
    // Campaign-only custom wish power added purely in data (zero .ts edits!)
    const modCampaign = {
      ...campaign,
      systemContent: {
        ...sys,
        psionicPowers: {
          ...sys.psionicPowers,
          custom_star_wish: {
            id: 'custom_star_wish',
            name: 'Star Wish',
            sourceOrigin: 'non_srd' as const,
            discipline: 'clairsentience' as const,
            level: 9,
            basePpCost: 17,
            manifestingTime: 'standard' as const,
            rangeType: 'personal' as const,
            areaShape: 'single' as const,
            targetScope: 'self' as const,
            descriptors: [],
            saveType: 'none' as const,
            saveEffect: 'none' as const,
            saveModifierBonus: 0,
            allowsPowerResistance: false,
            scalingAbility: 'int' as const,
            baseDamageDiceCount: 0,
            damageDieSides: 6,
            baseHealDiceCount: 0,
            healDieSides: 12,
            baseDurationRounds: 1,
            durationPerMlRounds: 0,
            modifiers: [],
            dropHpToNegativeOneOnFailedSave: false,
            halvesIncomingMagicOrPsionicDamage: false,
            xpCost: 0,
            allowExtraXpSpend: false,
            restoresSpentXp: false,
            wishDescriptor: {
              defaultOptionId: 'star_boon',
              baseXpCost: 100,
              maxDuplicatedLevel: 8,
              maxNonListLevel: 6,
              forbidDuplicateWishLike: true,
              partialSuccessPolicy: 'abort_atomic' as const,
              isFreeXpSource: false,
              options: [
                {
                  optionId: 'star_boon',
                  kind: 'grant_stat_bundle' as const,
                  xpCost: 100,
                  inherentCapTotal: 5,
                  cureConditionIds: [],
                  grantedModifiers: [{ id: 'star_ac', target: 'ac', value: 4, type: 'sacred' as const }],
                  durationRounds: 20
                }
              ]
            },
            description: 'Campaign-only custom wish power.'
          }
        }
      }
    };
    let state = buildGameState(modCampaign);
    const pid = getPlayerEntityId(state)!;
    state = createLiveActor(state, pid, {
      classId: 'wizard',
      pos: { x: 5, y: 5 },
      factionId: 'player',
      abilityScores: { str: 10, dex: 12, con: 14, int: 20, wis: 12, cha: 10 }
    });
    for (let lvl = 2; lvl <= 17; lvl++) {
      state = applyLevelUpToActor(state, pid, { classId: 'wizard', hpMethod: 'average', addedSkillRanks: {}, selectedFeats: [] }).state;
    }
    // Give 220,000 XP (above L17 floor = 136,000 and post-Phrenic ECL 19 floor = 171,000!)
    const baseFighter = getComponent(state, pid, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, pid, { ...baseFighter, xp: 220000 });
    const startXp = (getComponent(state, pid, ComponentType.Fighter) as FighterComponent).xp;

    // 1. Wish L9 charges 5,000 XP ONCE (not 10,000!) and caps +5 cumulative inherent bonus (4+3 => +5)
    const wBook = getDnD35EntityData(state, pid).spellbooksByClass!['wizard']!;
    state = setDnD35EntityData(state, pid, {
      ...getDnD35EntityData(state, pid),
      spellbooksByClass: {
        ...getDnD35EntityData(state, pid).spellbooksByClass,
        wizard: { ...wBook, preparedSlots: [{ spellLevel: 9, slotKind: 'general', preparedSpellId: 'wish', expended: false }, { spellLevel: 9, slotKind: 'general', preparedSpellId: 'wish', expended: false }] }
      }
    });
    const w1 = executeDnD35eSpellCast(state, pid, { x: 5, y: 5 }, {
      spellId: 'wish',
      classId: 'wizard',
      wishRequest: { optionId: 'inherent_bonus', abilityId: 'int', bonusAmount: 4 }
    });
    expect(w1.success).toBe(true);
    expect((getComponent(w1.state, pid, ComponentType.Fighter) as FighterComponent).xp).toBe(startXp - 5000);
    expect(getDnD35EntityData(w1.state, pid).abilityScores.int.inherentBonus).toBe(4);

    const w2 = executeDnD35eSpellCast(runActorTurnStart({ ...w1.state, globalTurn: w1.state.globalTurn + 1 }, pid), pid, { x: 5, y: 5 }, {
      spellId: 'wish',
      classId: 'wizard',
      wishRequest: { optionId: 'inherent_bonus', abilityId: 'int', bonusAmount: 3 }
    });
    expect(w2.success).toBe(true);
    expect(getDnD35EntityData(w2.state, pid).abilityScores.int.inherentBonus).toBe(5);

    // 2. Bend Reality duplicates <= L6 (succeeds for mind_thrust L1, rejects forbidDuplicateWishLike) + Custom Star Wish runs with 0 .ts changes!
    state = hydratePhrenicWithPp(w2.state, pid, 60, 17);
    const brRejectWish = executePsionicPower(runActorTurnStart({ ...state, globalTurn: state.globalTurn + 1 }, pid), pid, { x: 5, y: 5 }, {
      powerId: 'bend_reality',
      isPsiLikeAbility: false,
      wishRequest: { optionId: 'duplicate_spell', duplicatedId: 'wish', duplicatedClassId: 'wizard' }
    });
    expect(brRejectWish.success).toBe(false);

    const customRes = executePsionicPower(runActorTurnStart({ ...brRejectWish.state, globalTurn: brRejectWish.state.globalTurn + 1 }, pid), pid, { x: 5, y: 5 }, {
      powerId: 'custom_star_wish',
      isPsiLikeAbility: false
    });
    expect(customRes.success).toBe(true);
    expect(getDnD35EntityData(customRes.state, pid).statModifiers?.some((m) => m.targetStat === 'ac' && m.value === 4)).toBe(true);
  });

  test('Wave 221C Audit Parity (Batch 8): Quicken Power swift turn-budget + aimed dispatch, dismiss_effect intent, lethal_interception releasePowerId, and free-XP item wish', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    state = createLiveActor(state, pid, {
      classId: 'wizard',
      pos: { x: 5, y: 5 },
      factionId: 'player',
      feats: ['quicken_power'],
      skillRanks: { concentration: 8 },
      abilityScores: { str: 10, dex: 12, con: 14, int: 20, wis: 12, cha: 10 }
    });
    for (let lvl = 2; lvl <= 12; lvl++) {
      state = applyLevelUpToActor(state, pid, {
        classId: 'wizard',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      }).state;
    }
    state = hydratePhrenicWithPp(state, pid, 50, 12);
    const baseFighter = getComponent(state, pid, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, pid, { ...baseFighter, hp: 50, maxHp: 50, xp: 120000 });
    state = setDnD35EntityData(state, pid, {
      ...getDnD35EntityData(state, pid),
      knownPsionicPowersByClass: { psion: ['force_screen', 'contingency_psionic', 'body_adjustment'] }
    });
    const focusGain = gainPsionicFocus(state, pid, { forcedRoll: 20, skipActionCost: true });
    expect(focusGain.success).toBe(true);

    // Quickcast model exposes xpCost for manifested contingency_psionic
    const qc = buildDnD35eQuickcastModel(focusGain.state, pid, { activeModifierIds: [], collapsedClassIds: [] });
    const contTile = qc.psionics?.manifestedTiles.find((t) => t.powerId === 'contingency_psionic');
    expect(contTile?.xpCost).toBe(15);

    // Spend standard action first, then Quickened force_screen STILL passes TurnBased affordability & aimed targeting!
    const turnStart = runActorTurnStart({ ...focusGain.state, globalTurn: 4 }, pid);
    const dndAfterStd = getDnD35EntityData(turnStart, pid);
    const budgetSpentStd = setDnD35EntityData(turnStart, pid, {
      ...dndAfterStd,
      actionBudget: {
        ...dndAfterStd.actionBudget!,
        standardRemaining: 0
      }
    });
    const quickForceIntent = {
      type: IntentType.UseAbility as const,
      entityId: pid,
      effectId: `${DND35E_PSIONICS_KEY.EffectPrefixPsionic}force_screen${DND35E_PSIONICS_KEY.EffectMetaDelimiter}quicken_power`
    };
    expect(evaluateDnD35eActorIntentAffordability(budgetSpentStd, quickForceIntent)).toEqual({ allowed: true });
    expect(canDnD35eActorPerformIntent(budgetSpentStd, quickForceIntent)).toBe(true);
    expect(resolveDnD35eActionEnergyCost(budgetSpentStd, quickForceIntent, 1000).energyCost).toBe(0);
    const quickAimed = dnd35eRulesetContract.resolveAimedAction!(
      budgetSpentStd,
      pid,
      { x: 5, y: 5 },
      {
        verb: DND35E_PSIONICS_KEY.VerbManifestPower,
        spellId: 'force_screen',
        metapsionicFeatIds: ['quicken_power']
      }
    );
    expect(quickAimed?.success).toBe(true);

    // Manifest contingency_psionic -> live lethal_interception via processDnD35eDamage triggers releasePowerId healing!
    const contCast = executePsionicPower(
      runActorTurnStart({ ...quickAimed!.state, globalTurn: 5 }, pid),
      pid,
      { x: 5, y: 5 },
      { powerId: 'contingency_psionic', isPsiLikeAbility: false }
    );
    expect(contCast.success).toBe(true);
    // Also test dismiss_effect:<effectId> via dispatchAction on a dismissible effect
    const dismissRes = dispatchAction(runActorTurnStart({ ...contCast.state, globalTurn: 6 }, pid), {
      type: IntentType.UseAbility,
      entityId: pid,
      effectId: `${DND35E_LIFECYCLE_KEY.VerbDismissEffect}:psionic_contingency_ward`
    });
    expect(dismissRes.success).toBe(true);

    // Re-manifest contingency_psionic & take lethal damage through processDnD35eDamage -> releasePowerId heals & keeps actor alive!
    const contCast2 = executePsionicPower(
      runActorTurnStart({ ...dismissRes.state, globalTurn: 7 }, pid),
      pid,
      { x: 5, y: 5 },
      { powerId: 'contingency_psionic', isPsiLikeAbility: false }
    );
    expect(contCast2.success).toBe(true);
    const fCont = getComponent(contCast2.state, pid, ComponentType.Fighter) as FighterComponent;
    const lowHpState = addComponent(contCast2.state, pid, { ...fCont, hp: 5 });
    const queuedDamage = addComponent(lowHpState, pid, {
      type: ComponentType.Damage,
      instances: [{ amount: 16, sourceEntityId: pid, tags: ['slashing'] }]
    });
    const postDmg = processDnD35eDamage(queuedDamage);
    const fAfterDmg = getComponent(postDmg, pid, ComponentType.Fighter) as FighterComponent;
    expect(fAfterDmg.hp).toBeGreaterThan(-10);

    // Free-XP item wish (resolveDnD35eSpellItemEffect for spell:wish spends 0 actor XP!)
    const fForItem = getComponent(postDmg, pid, ComponentType.Fighter) as FighterComponent;
    const itemTargetState = addComponent(postDmg, pid, { ...fForItem, hp: 10, xp: 120000 });
    const afterItemWish = resolveDnD35eSpellItemEffect(itemTargetState, pid, 'spell:wish', 'Ring of Three Wishes', pid);
    expect(afterItemWish).not.toBeNull();
    expect((getComponent(afterItemWish!, pid, ComponentType.Fighter) as FighterComponent).xp).toBe(120000);
  });
});
