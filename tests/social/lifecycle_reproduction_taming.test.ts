/**
 * @file Authentic live-pipeline tests for Milestone 212:
 * - PHB Table 6-5 aging stage overlays, exact SRD Timeless Body floor-locking, natural old-age mortality,
 *   and True Dragon external RHD-tier exemption
 * - Classic ruleset effective-stat life-stage parity
 * - Top-level HouseholdRecord registry, exclusivity SPOC lookup, head death succession, and save v5 round-trip
 * - Cartridge-controlled reproduction, additive contraception (`fertility <= 0`), juvenile/mode gates,
 *   weighted crossbreeding (`dragon_red` + `human` -> `half_dragon_red` egg), and incubating egg hatching
 * - Unified taming pipeline: non-lethal capture snare, Druid Wild Empathy (with magical beast INT rules),
 *   food-taming, Handle Animal rearing delegation, and juvenile-to-adult domestication/feral reversion.
 */

import { describe, expect, test } from 'bun:test';
import {
  CAUSE_OF_DEATH_OLD_AGE,
  DEFAULT_AGING_DAYS_PER_YEAR,
  REARED_BEAST_INITIAL_BOND_STRENGTH,
  TAG_LIFECYCLE_CAPTURED,
  TAG_LIFECYCLE_JUVENILE
} from '../../src/constants/lifecycle.constants.ts';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { initRNG } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { processTier2LocalCadence } from '../../src/core/simulation_cadence.ts';
import { computeClassicEffectiveStats } from '../../src/rulesets/classic/classic_stats.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { getDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { processDeathSystem } from '../../src/systems/death.system.ts';
import { buildProceduralHubDialogueTree } from '../../src/systems/dialogue.system.ts';
import {
  collectActiveLifeStageEffects,
  createLifeCycleComponentForActor,
  resolveActorGenderId,
  syncActorLifeCycleToTurn
} from '../../src/systems/lifecycle/age_stage.system.ts';
import { deliverDueGestation } from '../../src/systems/lifecycle/gestation_egg.system.ts';
import {
  matchReproductionMatrixEntry,
  resolveReproductionAttempt
} from '../../src/systems/lifecycle/reproduction.system.ts';
import { applyAnalyticalActorCatchUp, applyColonyAreaCatchUp } from '../../src/systems/physics/chunk_catchup.ts';
import {
  evaluateActorBondExclusivityBreaches,
  evaluateActorInterpersonalEligibility
} from '../../src/systems/social/exclusivity.ts';
import {
  addHouseholdLivestock,
  addHouseholdMember,
  adjustHouseholdTreasury,
  createHousehold,
  getActorHousehold,
  getHouseholdById
} from '../../src/systems/social/household.system.ts';
import { executeSocialAction } from '../../src/systems/social/social_action_executor.ts';
import { applyStatusEffect } from '../../src/systems/status-effect.system.ts';
import { processTraps } from '../../src/systems/trigger/systemic.ts';
import { getTurnsPerDay } from '../../src/systems/world_clock.system.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FighterComponent,
  type IdentityComponent,
  type InventoryComponent,
  type LifeCycleComponent,
  type MemoryComponent,
  type SocialGraphComponent,
  type StatusEffectsComponent,
  type TagsComponent
} from '../../src/types/components.types.ts';
import type { GameState } from '../../src/types/game-state.types.ts';
import type { GenderDefinition, SpeciesCompatibilityRule } from '../../src/types/lifecycle.types.ts';
import { createLiveDnD35eActor, levelUpActorTo } from '../_helpers/dnd35e_live.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const DND35E_CAMPAIGN = loadCampaignFromDisk('dnd35e-crypt');
const CLASSIC_CAMPAIGN = loadCampaignFromDisk('default');

function buildDruidDraft(name: string): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: 'human',
    classId: 'druid',
    alignment: 'N',
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: { str: 14, dex: 12, con: 14, int: 12, wis: 16, cha: 14 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { handle_animal: 4, survival: 4, concentration: 4, knowledge_nature: 4 },
    selectedFeats: ['toughness', 'alertness'],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
}

function buildFighterDraft(name: string): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: 'human',
    classId: 'fighter',
    alignment: 'LN',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { climb: 4, jump: 4 },
    selectedFeats: ['power_attack', 'toughness', 'weapon_focus:longsword'],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
}

function advanceWorldAgeYears(state: GameState, targetAgeYears: number, birthTurn: number): GameState {
  const turnsPerDay = getTurnsPerDay(state);
  const targetTurn = Math.round(birthTurn + targetAgeYears * DEFAULT_AGING_DAYS_PER_YEAR * turnsPerDay);
  return { ...state, globalTurn: targetTurn };
}

describe('Milestone 212 — Life Cycle, Households, Reproduction & Taming', () => {
  test('1. D&D 3.5e PHB Aging, exact SRD Timeless Body floor-lock, natural mortality & Dragon exemption', () => {
    initRNG(21201);
    let state = buildGameState(DND35E_CAMPAIGN);
    const created = createLiveDnD35eActor(state, buildDruidDraft('Elder Rowan'), { isPlayer: true, x: 5, y: 5 });
    state = created.state;
    const druidId = created.entityId;

    // Creation automatically attaches human LifeCycleComponent at adult stage
    const initialLc = getComponent(state, druidId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
    expect(initialLc).toBeDefined();
    expect(initialLc!.stageTableId).toBe('human');
    expect(initialLc!.currentStageId).toBe('adult');
    expect((initialLc!.lifespanDays ?? 0) > 70 * DEFAULT_AGING_DAYS_PER_YEAR).toBe(true);

    const adultDag = evaluateDnD35eEntityDAG(state, druidId)!;
    const adultStr = adultDag.dagResult.effectiveAbilities.str.base!;
    const adultWis = adultDag.dagResult.effectiveAbilities.wis.base!;

    // Age into Middle Age (36 years) BEFORE reaching Druid level 15
    state = advanceWorldAgeYears(state, 36, initialLc!.birthTurn);
    state = syncActorLifeCycleToTurn(state, druidId, state.globalTurn);
    const middleLc = getComponent(state, druidId, ComponentType.LifeCycle) as LifeCycleComponent;
    expect(middleLc.currentStageId).toBe('middle');

    const middleDag = evaluateDnD35eEntityDAG(state, druidId)!;
    expect(middleDag.dagResult.effectiveAbilities.str.base).toBe(adultStr - 1);
    expect(middleDag.dagResult.effectiveAbilities.wis.base).toBe(adultWis + 1);
    expect(middleDag.statModifiers?.some((m) => (m.sourcePath ?? '').startsWith('lifecycle:stage/middle/'))).toBe(true);

    // Level Druid chronologically to 15 (unlocks Timeless Body: freeze_aging_penalties + immune_magical_aging)
    state = levelUpActorTo(state, druidId, 'druid', 15, {
      skillPointTarget: 'handle_animal',
      abilityIncreaseKey: 'wis'
    });
    const lvl15MiddleDag = evaluateDnD35eEntityDAG(state, druidId)!;
    expect(lvl15MiddleDag.ruleOverrides?.some((r) => r.ruleKey === 'freeze_aging_penalties' && r.value === true)).toBe(
      true
    );
    const lvl15MiddleStr = lvl15MiddleDag.dagResult.effectiveAbilities.str.base!;
    const lvl15MiddleWis = lvl15MiddleDag.dagResult.effectiveAbilities.wis.base!;

    // Sync while still Middle-Aged to stamp agingPenaltiesLockedAtStageId = 'middle'
    state = syncActorLifeCycleToTurn(state, druidId, state.globalTurn);
    const lockedLc = getComponent(state, druidId, ComponentType.LifeCycle) as LifeCycleComponent;
    expect(lockedLc.agingPenaltiesLockedAtStageId).toBe('middle');

    // Advance into Old (55 years) and Venerable (71 years): physical penalties stay locked at -1 while mental bonuses accrue!
    state = advanceWorldAgeYears(state, 55, lockedLc.birthTurn);
    state = applyAnalyticalActorCatchUp(state, [druidId]);
    const oldDag = evaluateDnD35eEntityDAG(state, druidId)!;
    expect(oldDag.dagResult.effectiveAbilities.str.base).toBe(lvl15MiddleStr); // Still -1, NOT -3!
    expect(oldDag.dagResult.effectiveAbilities.wis.base).toBe(lvl15MiddleWis + 1); // Mental bonus stepped from +1 -> +2!

    state = advanceWorldAgeYears(state, 71, lockedLc.birthTurn);
    state = applyAnalyticalActorCatchUp(state, [druidId]);
    const venDag = evaluateDnD35eEntityDAG(state, druidId)!;
    expect(venDag.dagResult.effectiveAbilities.str.base).toBe(lvl15MiddleStr); // Still -1, NOT -6!
    expect(venDag.dagResult.effectiveAbilities.wis.base).toBe(lvl15MiddleWis + 2); // Mental bonus stepped to +3!

    // Advance beyond natural lifespanDays: SRD Timeless Body still dies of old age when max age expires!
    const turnsPerDay = getTurnsPerDay(state);
    const pastDeathTurn = Math.round(lockedLc.birthTurn + (lockedLc.lifespanDays! + 5) * turnsPerDay);
    state = { ...state, globalTurn: pastDeathTurn };
    const deathState = syncActorLifeCycleToTurn(state, druidId, pastDeathTurn);
    const deathComp = getComponent(deathState, druidId, ComponentType.Death);
    expect(deathComp?.causeOfDeath).toBe(CAUSE_OF_DEATH_OLD_AGE);
    expect(deathState.messages.some((m) => m.text.includes('old age'))).toBe(true);

    // True Dragon external RHD-tier exemption: no humanoid aging frailty and no natural mortality
    const dragonDraft: CharacterCreationDraft = {
      characterName: 'Ignis Wyrm',
      raceId: 'dragon_red',
      classId: 'dragon',
      dragonAgeCategoryId: 'wyrmling',
      alignment: 'CE',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 14, dex: 10, con: 14, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { spot: 4, listen: 4 },
      selectedFeats: ['power_attack', 'toughness'],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    };
    let dragonState = buildGameState(DND35E_CAMPAIGN);
    const dragonCreated = createLiveDnD35eActor(dragonState, dragonDraft, { isPlayer: false, x: 8, y: 8 });
    dragonState = dragonCreated.state;
    const dragonId = dragonCreated.entityId;
    const dragonLc = getComponent(dragonState, dragonId, ComponentType.LifeCycle) as LifeCycleComponent;
    expect(dragonLc.stageTableId).toBe('dragon_external');
    expect(dragonLc.lifespanDays).toBeUndefined();

    const preDragonStr = evaluateDnD35eEntityDAG(dragonState, dragonId)!.dagResult.effectiveAbilities.str.base!;
    dragonState = advanceWorldAgeYears(dragonState, 150, dragonLc.birthTurn);
    dragonState = syncActorLifeCycleToTurn(dragonState, dragonId, dragonState.globalTurn);
    expect(getComponent(dragonState, dragonId, ComponentType.Death)).toBeUndefined();
    expect(evaluateDnD35eEntityDAG(dragonState, dragonId)!.dagResult.effectiveAbilities.str.base).toBe(preDragonStr);
    expect(collectActiveLifeStageEffects(dragonState, dragonId)?.statModifiers.length).toBe(0);
  });

  test('2. Classic Ruleset parity projects stage_tables.json stat modifiers dynamically', () => {
    initRNG(21202);
    let state = buildGameState(CLASSIC_CAMPAIGN);
    const [s1, farmerId] = spawnEntity(state, 'homestead_farmer', 4, 4);
    state = s1;

    const lc = createLifeCycleComponentForActor(state, 'human', { initialAgeYears: 20 });
    state = addComponent(state, farmerId, lc);
    const adultStats = computeClassicEffectiveStats(state, farmerId);

    state = advanceWorldAgeYears(state, 55, lc.birthTurn);
    state = applyAnalyticalActorCatchUp(state, [farmerId]);
    const oldStats = computeClassicEffectiveStats(state, farmerId);

    // default/stage_tables.json Old human: -2 attack, +2 defense, -10 speed
    expect(oldStats.attack).toBe(Math.max(0, adultStats.attack - 2));
    expect(oldStats.defense).toBe(adultStats.defense + 2);
    expect(oldStats.speed).toBe(Math.max(0, adultStats.speed - 10));
  });

  test('3. HouseholdRecord registry, exclusivity SPOC, head death succession & save v5 round-trip', () => {
    initRNG(21203);
    let state = buildGameState(CLASSIC_CAMPAIGN);
    const [s1, headId] = spawnEntity(state, 'homestead_farmer', 4, 4);
    const [s2, spouseId] = spawnEntity(s1, 'homestead_farmer', 5, 4);
    const [s3, cowId] = spawnEntity(s2, 'dairy_cow', 6, 4);
    state = s3;

    state = createHousehold(state, {
      id: 'house_oakvale',
      name: 'Oakvale Homestead',
      headEntityId: headId,
      memberEntityIds: [headId, spouseId],
      homeAreaId: state.currentAreaId,
      homeCoord: { x: 4, y: 4 },
      treasuryCopper: 500
    });
    state = addHouseholdLivestock(state, 'house_oakvale', cowId);
    state = adjustHouseholdTreasury(state, 'house_oakvale', 250);

    // Canonical HouseholdRecord lookup + Old-Brain Eviction in exclusivity.ts (within_household bond check)
    expect(getActorHousehold(state, headId)?.id).toBe('house_oakvale');
    expect(getActorHousehold(state, spouseId)?.id).toBe('house_oakvale');
    expect(getHouseholdById(state, 'house_oakvale')?.treasuryCopper).toBe(750);
    expect(getHouseholdById(state, 'house_oakvale')?.livestockEntityIds).toContain(cowId);
    // Verify exclusivity.ts resolves same household for head & spouse without breaches
    expect(evaluateActorBondExclusivityBreaches(state, headId, spouseId, 'romance')).toHaveLength(0);

    // Save v5 round-trip preserves households cleanly without orphan IDs
    const serialized = serializeGameState(state);
    const restored = deserializeGameState(serialized, state.campaign)!;
    expect(restored).not.toBeNull();
    expect(getHouseholdById(restored, 'house_oakvale')?.treasuryCopper).toBe(750);
    expect(getHouseholdById(restored, 'house_oakvale')?.memberEntityIds).toEqual([headId, spouseId]);
    expect(getHouseholdById(restored, 'house_oakvale')?.livestockEntityIds).toEqual([cowId]);

    // Permanent death of household head succeeds headEntityId to spouse and records formerHeadEntityId
    const withHeadDeath = addComponent(restored, headId, {
      type: ComponentType.Death,
      causeOfDeath: 'combat'
    });
    const postDeath = processDeathSystem(withHeadDeath);
    const hhAfter = getHouseholdById(postDeath, 'house_oakvale')!;
    expect(hhAfter.headEntityId).toBe(spouseId);
    expect(hhAfter.formerHeadEntityId).toBe(headId);
    expect(hhAfter.memberEntityIds).toEqual([spouseId]);
    expect(getActorHousehold(postDeath, spouseId)?.id).toBe('house_oakvale');
  });

  test('4. Reproduction, additive contraception, juvenile/mode gates, half-dragon egg & catch-up hatching', () => {
    initRNG(21204);
    let state = buildGameState(DND35E_CAMPAIGN);

    // Spawn Human mother + Red Dragon father via authentic live pipelines
    const motherCreated = createLiveDnD35eActor(state, buildFighterDraft('Lyra Vale'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    state = motherCreated.state;
    const motherId = motherCreated.entityId;
    const motherLcBase = getComponent(state, motherId, ComponentType.LifeCycle) as LifeCycleComponent;
    state = addComponent(state, motherId, { ...motherLcBase, genderId: 'female' });
    state = addComponent(state, motherId, {
      type: ComponentType.Memory,
      factionStandings: {},
      facts: [],
      grudges: [],
      facets: { bravery: 80, empathy: 70 },
      values: { duty: 40, ambition: 10 },
      stress: 0,
      thoughts: [],
      knowledge: {}
    } as MemoryComponent);

    const dragonDraft: CharacterCreationDraft = {
      characterName: 'Pyrax',
      raceId: 'dragon_red',
      classId: 'dragon',
      dragonAgeCategoryId: 'young_adult',
      alignment: 'CE',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 16, dex: 10, con: 14, int: 12, wis: 12, cha: 14 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { spot: 4, listen: 4 },
      selectedFeats: ['power_attack', 'toughness'],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    };
    const fatherCreated = createLiveDnD35eActor(state, dragonDraft, { isPlayer: false, x: 6, y: 5 });
    state = fatherCreated.state;
    const fatherId = fatherCreated.entityId;
    // Set dragon stage explicitly to young_adult (reproductive) and genderId: 'male'
    const dragonLc = createLifeCycleComponentForActor(state, 'dragon_external', {
      initialStageId: 'young_adult',
      genderId: 'male'
    });
    state = addComponent(state, fatherId, dragonLc);
    state = addComponent(state, fatherId, {
      type: ComponentType.Memory,
      factionStandings: {},
      facts: [],
      grudges: [],
      facets: { bravery: 40, empathy: 20 },
      values: { duty: -20, ambition: 50 },
      stress: 0,
      thoughts: [],
      knowledge: {}
    } as MemoryComponent);

    // Enroll mother in a household so hatched offspring joins automatically
    state = createHousehold(state, {
      id: 'house_vale',
      name: 'Vale Keep',
      headEntityId: motherId,
      memberEntityIds: [motherId],
      homeAreaId: state.currentAreaId,
      homeCoord: { x: 5, y: 5 }
    });
    state = addHouseholdMember(state, 'house_vale', fatherId);

    // (a) fertilityMode: 'off' blocks conception cleanly
    const offCampaignState: GameState = {
      ...state,
      campaign: {
        ...state.campaign,
        rules: {
          ...state.campaign.rules,
          lifeSim: { ...state.campaign.rules.lifeSim, fertilityMode: 'off' }
        }
      }
    };
    const offRes = resolveReproductionAttempt(offCampaignState, motherId, fatherId, { forceConception: true });
    expect(offRes.conceived).toBe(false);
    expect(offRes.blockedReason).toContain('disabled');

    // (b) Juvenile biological gate blocks romance/intimacy/reproduction
    const [sJuv, juvId] = spawnEntity(state, 'homestead_farmer', 7, 5);
    const juvState = addComponent(
      sJuv,
      juvId,
      createLifeCycleComponentForActor(sJuv, 'human', { initialStageId: 'juvenile' })
    );
    expect(evaluateActorInterpersonalEligibility(juvState, motherId, juvId, 'romance').allowed).toBe(false);
    expect(evaluateActorInterpersonalEligibility(juvState, motherId, juvId, 'reproduction').allowed).toBe(false);
    expect(resolveReproductionAttempt(juvState, motherId, juvId, { forceConception: true }).conceived).toBe(false);

    // (c) Additive contraception (`fertility: -200`) strictly guarantees 0% conception
    const contraceptedState = applyStatusEffect(state, motherId, 'contraception_active', 1000);
    const contraRes = resolveReproductionAttempt(contraceptedState, motherId, fatherId, {
      forceConception: true
    });
    expect(contraRes.conceived).toBe(false);
    expect(contraRes.blockedReason).toContain('fertility');

    // (d) Dragon + Human weighted crossbreeding produces an incubating `dragon_egg` with `half_dragon_red`
    const conceived = resolveReproductionAttempt(state, motherId, fatherId, { forceConception: true });
    expect(conceived.conceived).toBe(true);
    expect(conceived.birthMode).toBe('egg');
    expect(conceived.matchedRuleId).toBe('red_dragon_humanoid_hybrid');
    state = conceived.state;

    const motherLcAfterConception = getComponent(state, motherId, ComponentType.LifeCycle) as LifeCycleComponent;
    expect(motherLcAfterConception.gestation).toBeDefined();
    expect(motherLcAfterConception.gestation!.outcome.appliedTemplateIds).toContain('half_dragon_red');

    // Advance to dueTurn and deliver the carryable incubating egg
    const dueTurn = motherLcAfterConception.gestation!.dueTurn;
    state = { ...state, globalTurn: dueTurn + 1 };
    const delivery = deliverDueGestation(state, motherId, state.globalTurn);
    expect(delivery.delivered).toBe(true);
    expect(delivery.birthMode).toBe('egg');
    expect(delivery.spawnedEntityId).toBeDefined();
    state = delivery.state;

    const eggId = delivery.spawnedEntityId!;
    const eggItem = getComponent(state, eggId, ComponentType.Item);
    const eggLc = getComponent(state, eggId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
    expect(eggItem?.itemId).toBe('dragon_egg');
    expect(eggLc?.eggIncubation).toBeDefined();

    // Advance past hatchTurn via area catch-up (`applyColonyAreaCatchUp`): egg hatches into Half-Dragon child!
    const hatchTurn = eggLc!.eggIncubation!.hatchTurn;
    state = { ...state, globalTurn: hatchTurn + 1 };
    const beforeEntities = new Set(state.entities);
    state = applyColonyAreaCatchUp(state, state.currentAreaId, 500);

    // Egg entity was removed and replaced by newborn actor
    expect(state.entities.includes(eggId)).toBe(false);
    const hatchedIds = state.entities.filter(
      (id) => !beforeEntities.has(id) && getComponent(state, id, ComponentType.Actor) !== undefined
    );
    expect(hatchedIds.length).toBe(1);
    const childId = hatchedIds[0]!;

    // Verify D&D 3.5e `half_dragon_red` template applied via real `applyCreatureTemplate`
    const childDnd = getDnD35EntityData(state, childId);
    expect(childDnd.appliedTemplateIds).toContain('half_dragon_red');
    expect(childDnd.creatureType).toBe('dragon');

    // Verify blended parental facets/values, household membership, and reciprocal parent/child bonds
    const childMem = getComponent(state, childId, ComponentType.Memory) as MemoryComponent | undefined;
    expect(childMem?.facets?.['bravery']).toBeGreaterThanOrEqual(52);
    expect(childMem?.facets?.['bravery']).toBeLessThanOrEqual(68);
    expect(getActorHousehold(state, childId)?.id).toBe('house_vale');

    const childGraph = getComponent(state, childId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
    const motherGraph = getComponent(state, motherId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
    expect(childGraph?.edges[String(motherId)]?.bonds.some((b) => b.bondKind === 'parent')).toBe(true);
    expect(motherGraph?.edges[String(childId)]?.bonds.some((b) => b.bondKind === 'child')).toBe(true);

    // Newborn rolls a valid gender and inherits parental surname onto IdentityComponent
    const childGender = resolveActorGenderId(state, childId);
    expect(childGender === 'female' || childGender === 'male').toBe(true);
    const childIdentity = getComponent(state, childId, ComponentType.Identity) as IdentityComponent | undefined;
    expect(childIdentity?.name).toContain('Vale');
  });

  test('5. Unified Taming Pipeline: Capture Snare, Wild Empathy, Food-Taming, Handle Animal Rearing & Maturation', () => {
    initRNG(21205);
    let state = buildGameState(DND35E_CAMPAIGN);

    // Create Level-3 Druid (has Wild Empathy + Handle Animal ranks) and Level-1 Fighter (no Wild Empathy)
    const druidCreated = createLiveDnD35eActor(state, buildDruidDraft('Sylvia'), { isPlayer: true, x: 5, y: 5 });
    state = levelUpActorTo(druidCreated.state, druidCreated.entityId, 'druid', 3, {
      skillPointTarget: 'handle_animal'
    });
    const druidId = druidCreated.entityId;
    expect(getDnD35EntityData(state, druidId).scalingPools?.['wild_empathy_effective_level']).toBe(3);

    const fighterCreated = createLiveDnD35eActor(state, buildFighterDraft('Garrick'), {
      isPlayer: false,
      x: 4,
      y: 5
    });
    state = fighterCreated.state;
    const fighterId = fighterCreated.entityId;

    // Spawn wild wolf_pup & capture_snare on the same tile and trigger processTraps
    const [s1, pupId] = spawnEntity(state, 'wolf_pup', 6, 5);
    const [s2] = spawnEntity(s1, 'capture_snare', 6, 5);
    state = s2;

    const preSnareHp = (getComponent(state, pupId, ComponentType.Fighter) as FighterComponent).hp;
    state = processTraps(state, pupId, 6, 5);
    const postSnareHp = (getComponent(state, pupId, ComponentType.Fighter) as FighterComponent).hp;
    const pupStatuses = getComponent(state, pupId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
    const pupTags = getComponent(state, pupId, ComponentType.Tags) as TagsComponent | undefined;
    expect(postSnareHp).toBe(preSnareHp); // Non-lethal capture snare deals 0 damage!
    expect(
      pupStatuses?.activeEffects.some(
        (e) => e.effectId === 'snared' && e.grantedTags?.includes(TAG_LIFECYCLE_CAPTURED)
      )
    ).toBe(true);
    // Raw TagsComponent must NOT be permanently mutated with 'captured'
    expect(pupTags?.tags ?? []).not.toContain(TAG_LIFECYCLE_CAPTURED);
    expect(collectActiveLifeStageEffects(state, pupId)?.grantedTags).toContain(TAG_LIFECYCLE_JUVENILE);

    // Fighter without Wild Empathy is blocked from `wild_empathy`
    const fighterEmpathy = executeSocialAction(state, fighterId, pupId, 'wild_empathy');
    expect(fighterEmpathy.success).toBe(false);

    // Druid uses `wild_empathy` (try up to a few attempts for deterministic d20 roll success)
    let empathySucceeded = false;
    for (let i = 0; i < 6; i++) {
      const res = executeSocialAction(state, druidId, pupId, 'wild_empathy');
      state = res.state;
      if (res.success) {
        empathySucceeded = true;
        break;
      }
    }
    expect(empathySucceeded).toBe(true);
    const linkAfterEmpathy = getComponent(state, pupId, ComponentType.ControllerLink) as
      ControllerLinkComponent | undefined;
    expect(linkAfterEmpathy?.controllerEntityId).toBe(druidId);
    expect((linkAfterEmpathy?.bondStrength ?? 0) > 0).toBe(true);

    // Food-taming consumes food item from Druid's inventory and increases bondStrength
    const [sFood, rationId] = spawnItem(state, 'apple', 0, 0);
    state = sFood;
    const druidInv = getComponent(state, druidId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, druidId, { ...druidInv, items: [...druidInv.items, rationId] });
    const bondBeforeFeed = (getComponent(state, pupId, ComponentType.ControllerLink) as ControllerLinkComponent)
      .bondStrength ?? 0;

    const feedRes = executeSocialAction(state, druidId, pupId, 'feed_wild_beast', { giftItemEntityId: rationId });
    expect(feedRes.success).toBe(true);
    state = feedRes.state;
    const invAfterFeed = getComponent(state, druidId, ComponentType.Inventory) as InventoryComponent;
    expect(invAfterFeed.items).not.toContain(rationId);
    const bondAfterFeed = (getComponent(state, pupId, ComponentType.ControllerLink) as ControllerLinkComponent)
      .bondStrength ?? 0;
    expect(bondAfterFeed).toBeGreaterThan(bondBeforeFeed);

    // Handle Animal `rear_wild_beast` delegates to M211 `rearWildCreatureCheck` and stamps domesticated: true
    let rearSucceeded = false;
    for (let i = 0; i < 12; i++) {
      const res = executeSocialAction(state, druidId, pupId, 'rear_wild_beast');
      state = res.state;
      if (res.success) {
        rearSucceeded = true;
        break;
      }
    }
    expect(rearSucceeded).toBe(true);
    const linkAfterRear = getComponent(state, pupId, ComponentType.ControllerLink) as ControllerLinkComponent;
    expect(linkAfterRear.domesticated).toBe(true);
    expect(linkAfterRear.bondStrength).toBeGreaterThanOrEqual(REARED_BEAST_INITIAL_BOND_STRENGTH);
    expect((linkAfterRear.careNeedIds?.length ?? 0) > 0).toBe(true);

    // Juvenile-to-adult maturation: bonded pup stays domesticated; neglected pup reverts feral
    const [sNeg, neglectedPupId] = spawnEntity(state, 'wolf_pup', 7, 5);
    state = addComponent(sNeg, neglectedPupId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: druidId,
      role: 'companion',
      tags: ['wild'],
      bondStrength: 10,
      domesticated: false
    });

    const pupLc = getComponent(state, pupId, ComponentType.LifeCycle) as LifeCycleComponent;
    const turnsPerDay = getTurnsPerDay(state);
    state = { ...state, globalTurn: Math.round(pupLc.birthTurn + 200 * turnsPerDay) };

    state = applyAnalyticalActorCatchUp(state, [pupId, neglectedPupId]);

    expect((getComponent(state, pupId, ComponentType.LifeCycle) as LifeCycleComponent).currentStageId).toBe('adult');
    expect((getComponent(state, pupId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined)?.domesticated).toBe(
      true
    );
    expect((getComponent(state, neglectedPupId, ComponentType.LifeCycle) as LifeCycleComponent).currentStageId).toBe(
      'adult'
    );
    expect(getComponent(state, neglectedPupId, ComponentType.ControllerLink)).toBeUndefined();
  });

  test('6. Asymmetric Binary Cross & Strict Matrix Enforcement (not in matrix = no offspring)', () => {
    initRNG(21206);
    const asymmetricRule: SpeciesCompatibilityRule = {
      id: 'elf_human_asymmetric',
      speciesA: 'elf',
      speciesB: 'human',
      compatible: true,
      baseConceptionChance: 0.25,
      gestationDays: 270,
      gestationDaysMultiplier: 1,
      birthMode: 'live',
      outcomes: [],
      genderMatrix: [
        {
          id: 'male_elf_female_human',
          gendersA: ['male'],
          gendersB: ['female'],
          compatible: true,
          baseConceptionChance: 0.8,
          carrierSlot: 'B',
          outcomes: [
            {
              id: 'half_elf_human_raised',
              weight: 100,
              templateId: 'homestead_farmer',
              stageTableId: 'human',
              appliedTemplateIds: [],
              grantedTags: [],
              offspringGenderDistribution: [{ genderId: 'female', weight: 100 }]
            }
          ]
        },
        {
          id: 'female_elf_male_human',
          gendersA: ['female'],
          gendersB: ['male'],
          compatible: true,
          baseConceptionChance: 0.2,
          carrierSlot: 'A',
          outcomes: [
            {
              id: 'half_elf_elven_raised',
              weight: 100,
              templateId: 'homestead_farmer',
              stageTableId: 'elf',
              appliedTemplateIds: [],
              grantedTags: [],
              offspringGenderDistribution: [{ genderId: 'male', weight: 100 }]
            }
          ]
        }
      ]
    };

    const emptyMatrixRule: SpeciesCompatibilityRule = {
      id: 'elf_same_empty_matrix',
      speciesA: 'elf',
      speciesB: 'elf',
      compatible: true,
      baseConceptionChance: 0.5,
      gestationDays: 270,
      gestationDaysMultiplier: 1,
      birthMode: 'live',
      outcomes: [
        {
          id: 'elf_child',
          weight: 100,
          templateId: 'homestead_farmer',
          appliedTemplateIds: [],
          grantedTags: []
        }
      ],
      genderMatrix: []
    };

    let state = buildGameState({
      ...CLASSIC_CAMPAIGN,
      speciesCompatibility: {
        elf_human_asymmetric: asymmetricRule,
        elf_same_empty_matrix: emptyMatrixRule
      }
    });

    const [s1, maleElfId] = spawnEntity(state, 'homestead_farmer', 3, 3);
    const [s2, femaleHumanId] = spawnEntity(s1, 'homestead_farmer', 4, 3);
    const [s3, femaleElfId] = spawnEntity(s2, 'homestead_farmer', 5, 3);
    const [s4, maleHumanId] = spawnEntity(s3, 'homestead_farmer', 6, 3);
    state = s4;

    state = addComponent(
      state,
      maleElfId,
      createLifeCycleComponentForActor(state, 'human', { initialAgeYears: 25, genderId: 'male' })
    );
    state = addComponent(state, maleElfId, { type: ComponentType.Tags, tags: ['species:elf'] });

    state = addComponent(
      state,
      femaleHumanId,
      createLifeCycleComponentForActor(state, 'human', { initialAgeYears: 25, genderId: 'female' })
    );
    state = addComponent(state, femaleHumanId, { type: ComponentType.Tags, tags: ['species:human'] });

    state = addComponent(
      state,
      femaleElfId,
      createLifeCycleComponentForActor(state, 'human', { initialAgeYears: 25, genderId: 'female' })
    );
    state = addComponent(state, femaleElfId, { type: ComponentType.Tags, tags: ['species:elf'] });

    state = addComponent(
      state,
      maleHumanId,
      createLifeCycleComponentForActor(state, 'human', { initialAgeYears: 25, genderId: 'male' })
    );
    state = addComponent(state, maleHumanId, { type: ComponentType.Tags, tags: ['species:human'] });

    // (a) Direct order: male elf + female human -> matches 'male_elf_female_human' (80% chance, human carrier)
    const matchDirect = matchReproductionMatrixEntry(
      state,
      { entityId: maleElfId, speciesKey: 'elf', tags: ['species:elf'], genderId: 'male' },
      { entityId: femaleHumanId, speciesKey: 'human', tags: ['species:human'], genderId: 'female' }
    );
    expect(matchDirect?.matrixEntry.id).toBe('male_elf_female_human');
    expect(matchDirect?.matrixEntry.baseConceptionChance).toBe(0.8);
    expect(matchDirect?.matrixEntry.outcomes?.[0]?.stageTableId).toBe('human');

    // Reversed argument order (femaleHumanId, maleElfId) MUST resolve identical entry & bind femaleHumanId as carrier!
    const reversedRes = resolveReproductionAttempt(state, femaleHumanId, maleElfId, { forceConception: true });
    expect(reversedRes.conceived).toBe(true);
    expect(reversedRes.matchedMatrixEntryId).toBe('male_elf_female_human');
    expect(reversedRes.carrierEntityId).toBe(femaleHumanId);
    expect(reversedRes.carrierEntityIds).toEqual([femaleHumanId]);

    // (b) Opposite binary cross: female elf + male human -> matches 'female_elf_male_human' (20% chance, elf carrier)
    const oppRes = resolveReproductionAttempt(state, maleHumanId, femaleElfId, { forceConception: true });
    expect(oppRes.conceived).toBe(true);
    expect(oppRes.matchedMatrixEntryId).toBe('female_elf_male_human');
    expect(oppRes.carrierEntityId).toBe(femaleElfId);
    const elfCarrierLc = getComponent(oppRes.state, femaleElfId, ComponentType.LifeCycle) as LifeCycleComponent;
    expect(elfCarrierLc.gestation?.outcome.stageTableId).toBe('elf');

    // (c) Strict matrix enforcement: unlisted gender pairing (male elf + male human) -> NO offspring!
    const sameGenderRes = resolveReproductionAttempt(state, maleElfId, maleHumanId, { forceConception: true });
    expect(sameGenderRes.conceived).toBe(false);
    expect(sameGenderRes.blockedReason).toContain('matrix');

    // (d) Strict matrix enforcement: rule with empty genderMatrix (male elf + female elf) -> NO offspring!
    const emptyMatrixRes = resolveReproductionAttempt(state, maleElfId, femaleElfId, { forceConception: true });
    expect(emptyMatrixRes.conceived).toBe(false);
  });

  test('7. Configurable 5-Gender Fantasy Species Matrix (carrierSlot A/B/both/external, explicit block, gender tags)', () => {
    initRNG(21207);
    const fiveGenders: Record<string, GenderDefinition> = {
      alpha: {
        id: 'alpha',
        name: 'Alpha',
        reproductiveRoles: ['donor'],
        pronouns: { subject: 'xe', object: 'xem', possessive: 'xyr' }
      },
      beta: {
        id: 'beta',
        name: 'Beta',
        reproductiveRoles: ['carrier'],
        pronouns: { subject: 'ze', object: 'zir', possessive: 'zirs' }
      },
      gamma: {
        id: 'gamma',
        name: 'Gamma',
        reproductiveRoles: ['carrier', 'donor'],
        pronouns: { subject: 've', object: 'ver', possessive: 'vis' }
      },
      delta: {
        id: 'delta',
        name: 'Delta',
        reproductiveRoles: ['spawner'],
        pronouns: { subject: 'te', object: 'tem', possessive: 'ter' }
      },
      omega: {
        id: 'omega',
        name: 'Omega',
        reproductiveRoles: ['spawner'],
        pronouns: { subject: 'ne', object: 'nem', possessive: 'nir' }
      }
    };

    const pentaRule: SpeciesCompatibilityRule = {
      id: 'mycelid_pentagender',
      speciesA: 'mycelid',
      speciesB: 'mycelid',
      compatible: true,
      baseConceptionChance: 0.5,
      gestationDays: 30,
      gestationDaysMultiplier: 1,
      incubationDays: 10,
      birthMode: 'live',
      outcomes: [],
      genderMatrix: [
        {
          id: 'alpha_beta_live',
          gendersA: ['alpha'],
          gendersB: ['beta'],
          compatible: true,
          baseConceptionChance: 0.9,
          carrierSlot: 'B',
          birthMode: 'live',
          outcomes: [
            {
              id: 'mycelid_delta_child',
              weight: 100,
              templateId: 'homestead_farmer',
              stageTableId: 'human',
              appliedTemplateIds: [],
              grantedTags: [],
              offspringGenderDistribution: [{ genderId: 'delta', weight: 100 }]
            }
          ]
        },
        {
          id: 'alpha_gamma_dual_carrier',
          gendersA: ['alpha'],
          gendersB: ['gamma'],
          compatible: true,
          baseConceptionChance: 0.75,
          carrierSlot: 'both',
          birthMode: 'live',
          outcomes: [
            {
              id: 'mycelid_omega_child',
              weight: 100,
              templateId: 'homestead_farmer',
              stageTableId: 'human',
              appliedTemplateIds: [],
              grantedTags: [],
              offspringGenderDistribution: [{ genderId: 'omega', weight: 100 }]
            }
          ]
        },
        {
          id: 'delta_omega_external_egg',
          gendersA: ['delta'],
          gendersB: ['omega'],
          compatible: true,
          baseConceptionChance: 0.85,
          carrierSlot: 'external',
          birthMode: 'egg',
          eggItemId: 'fertilized_egg',
          incubationDays: 12,
          outcomes: [
            {
              id: 'mycelid_alpha_spore',
              weight: 100,
              templateId: 'homestead_farmer',
              stageTableId: 'human',
              appliedTemplateIds: [],
              grantedTags: [],
              offspringGenderDistribution: [{ genderId: 'alpha', weight: 100 }]
            }
          ]
        },
        {
          id: 'gamma_gamma_blocked',
          gendersA: ['gamma'],
          gendersB: ['gamma'],
          compatible: false
        }
      ]
    };

    let state = buildGameState({
      ...CLASSIC_CAMPAIGN,
      genders: fiveGenders,
      speciesCompatibility: {
        mycelid_pentagender: pentaRule
      }
    });

    const spawnMycelid = (s: GameState, genderId: string, x: number, y: number): [GameState, number] => {
      const [sNext, id] = spawnEntity(s, 'homestead_farmer', x, y);
      let out = addComponent(
        sNext,
        id,
        createLifeCycleComponentForActor(sNext, 'human', { initialAgeYears: 20, genderId })
      );
      out = addComponent(out, id, { type: ComponentType.Tags, tags: ['species:mycelid'] });
      return [out, id];
    };

    let alphaId = 0;
    let betaId = 0;
    let gamma1Id = 0;
    let gamma2Id = 0;
    let deltaId = 0;
    let omegaId = 0;
    [state, alphaId] = spawnMycelid(state, 'alpha', 3, 3);
    [state, betaId] = spawnMycelid(state, 'beta', 4, 3);
    [state, gamma1Id] = spawnMycelid(state, 'gamma', 5, 3);
    [state, gamma2Id] = spawnMycelid(state, 'gamma', 6, 3);
    [state, deltaId] = spawnMycelid(state, 'delta', 7, 3);
    [state, omegaId] = spawnMycelid(state, 'omega', 8, 3);

    // Custom gender projects `gender:<id>` tag via collectActiveLifeStageEffects
    expect(collectActiveLifeStageEffects(state, alphaId)?.grantedTags).toContain('gender:alpha');
    expect(collectActiveLifeStageEffects(state, deltaId)?.grantedTags).toContain('gender:delta');

    // (a) alpha + beta -> carrierSlot: 'B' (beta carries), newborn deterministically rolls gender 'delta'
    const abRes = resolveReproductionAttempt(state, alphaId, betaId, { forceConception: true });
    expect(abRes.conceived).toBe(true);
    expect(abRes.matchedMatrixEntryId).toBe('alpha_beta_live');
    expect(abRes.carrierEntityIds).toEqual([betaId]);
    const betaLc = getComponent(abRes.state, betaId, ComponentType.LifeCycle) as LifeCycleComponent;
    const deliveredAb = deliverDueGestation(
      { ...abRes.state, globalTurn: betaLc.gestation!.dueTurn + 1 },
      betaId,
      betaLc.gestation!.dueTurn + 1
    );
    expect(deliveredAb.delivered).toBe(true);
    expect(resolveActorGenderId(deliveredAb.state, deliveredAb.spawnedEntityId!)).toBe('delta');

    // (b) alpha + gamma -> carrierSlot: 'both' (BOTH alpha and gamma enter gestation!)
    const agRes = resolveReproductionAttempt(state, alphaId, gamma1Id, { forceConception: true });
    expect(agRes.conceived).toBe(true);
    expect(agRes.carrierEntityIds).toEqual([alphaId, gamma1Id]);
    expect((getComponent(agRes.state, alphaId, ComponentType.LifeCycle) as LifeCycleComponent).gestation).toBeDefined();
    expect(
      (getComponent(agRes.state, gamma1Id, ComponentType.LifeCycle) as LifeCycleComponent).gestation
    ).toBeDefined();

    // (c) delta + omega -> carrierSlot: 'external' (deposits incubating egg immediately with zero internal pregnancy!)
    const doRes = resolveReproductionAttempt(state, deltaId, omegaId, { forceConception: true });
    expect(doRes.conceived).toBe(true);
    expect(doRes.birthMode).toBe('egg');
    expect(doRes.carrierEntityIds).toBeUndefined();
    expect(doRes.spawnedEntityId).toBeDefined();
    expect(
      (getComponent(doRes.state, deltaId, ComponentType.LifeCycle) as LifeCycleComponent).gestation
    ).toBeUndefined();
    expect(
      (getComponent(doRes.state, omegaId, ComponentType.LifeCycle) as LifeCycleComponent).gestation
    ).toBeUndefined();
    const extEggLc = getComponent(doRes.state, doRes.spawnedEntityId!, ComponentType.LifeCycle) as LifeCycleComponent;
    expect(extEggLc.eggIncubation?.outcome.offspringGenderDistribution?.[0]?.genderId).toBe('alpha');

    // (d) gamma + gamma -> explicitly blocked (`compatible: false`)
    const ggRes = resolveReproductionAttempt(state, gamma1Id, gamma2Id, { forceConception: true });
    expect(ggRes.conceived).toBe(false);

    // (e) beta + omega -> unlisted in matrix -> strictly no offspring!
    const boRes = resolveReproductionAttempt(state, betaId, omegaId, { forceConception: true });
    expect(boRes.conceived).toBe(false);
  });

  test('8. Audit Fix Regressions: D&D 3.5e beast breeding, narrative_only, template validation, live cadence death, beast hub, DAG snare', () => {
    initRNG(21208);

    // --- Fix #1: D&D 3.5e beast + beast breeding succeeds while sentient + beast is blocked ---
    let dndState = buildGameState(DND35E_CAMPAIGN);
    const druidCreated = createLiveDnD35eActor(dndState, buildDruidDraft('Kaelen'), { isPlayer: true, x: 4, y: 4 });
    dndState = levelUpActorTo(druidCreated.state, druidCreated.entityId, 'druid', 2, {
      skillPointTarget: 'handle_animal'
    });
    const druidId = druidCreated.entityId;
    const druidLc = getComponent(dndState, druidId, ComponentType.LifeCycle) as LifeCycleComponent;
    dndState = addComponent(dndState, druidId, { ...druidLc, genderId: 'male' });

    const [sW1, wolfFemaleId] = spawnEntity(dndState, 'wolf_pup', 5, 4);
    const [sW2, wolfMaleId] = spawnEntity(sW1, 'wolf_pup', 6, 4);
    dndState = sW2;
    dndState = addComponent(
      dndState,
      wolfFemaleId,
      createLifeCycleComponentForActor(dndState, 'wolf', { initialStageId: 'adult', genderId: 'female' })
    );
    dndState = addComponent(
      dndState,
      wolfMaleId,
      createLifeCycleComponentForActor(dndState, 'wolf', { initialStageId: 'adult', genderId: 'male' })
    );

    expect(evaluateActorInterpersonalEligibility(dndState, wolfFemaleId, wolfMaleId, 'reproduction').allowed).toBe(
      true
    );
    expect(evaluateActorInterpersonalEligibility(dndState, druidId, wolfFemaleId, 'reproduction').allowed).toBe(false);
    const wolfConceived = resolveReproductionAttempt(dndState, wolfFemaleId, wolfMaleId, { forceConception: true });
    expect(wolfConceived.conceived).toBe(true);
    expect(wolfConceived.matchedRuleId).toBe('wolf_litter');
    expect(wolfConceived.carrierEntityId).toBe(wolfFemaleId);

    // --- Fix #8: fertilityMode 'narrative_only' disables automatic pregnancy but allows explicit narrative trigger ---
    const narrativeOnlyState: GameState = {
      ...dndState,
      campaign: {
        ...dndState.campaign,
        rules: {
          ...dndState.campaign.rules,
          lifeSim: { ...dndState.campaign.rules.lifeSim, fertilityMode: 'narrative_only' }
        }
      }
    };
    const autoAttempt = resolveReproductionAttempt(narrativeOnlyState, wolfFemaleId, wolfMaleId, {
      forceConception: true
    });
    expect(autoAttempt.conceived).toBe(false);
    expect(autoAttempt.blockedReason).toContain('narrative');

    const ritualAttempt = resolveReproductionAttempt(narrativeOnlyState, wolfFemaleId, wolfMaleId, {
      forceConception: true,
      allowNarrativeTrigger: true
    });
    expect(ritualAttempt.conceived).toBe(true);

    // --- Fix #4: deliverDueGestation preserves gestation if target template/egg is missing ---
    const brokenGestationLc = getComponent(wolfConceived.state, wolfFemaleId, ComponentType.LifeCycle) as
      LifeCycleComponent;
    const dueTurn = brokenGestationLc.gestation!.dueTurn;
    const brokenState = addComponent(wolfConceived.state, wolfFemaleId, {
      ...brokenGestationLc,
      gestation: {
        ...brokenGestationLc.gestation!,
        outcome: {
          ...brokenGestationLc.gestation!.outcome,
          templateId: 'nonexistent_ghost_template'
        }
      }
    });
    const failedDelivery = deliverDueGestation({ ...brokenState, globalTurn: dueTurn + 5 }, wolfFemaleId, dueTurn + 5);
    expect(failedDelivery.delivered).toBe(false);
    expect(
      (getComponent(failedDelivery.state, wolfFemaleId, ComponentType.LifeCycle) as LifeCycleComponent).gestation
    ).toBeDefined();

    // --- Fix #5: Missing LifeCycleComponent on carrier B uses parentB's species key (not parentA's) ---
    let classicState = buildGameState({
      ...CLASSIC_CAMPAIGN,
      speciesCompatibility: {
        ...CLASSIC_CAMPAIGN.speciesCompatibility,
        test_cross: {
          id: 'test_cross',
          speciesA: 'elf',
          speciesB: 'human',
          compatible: true,
          baseConceptionChance: 0.5,
          gestationDays: 100,
          gestationDaysMultiplier: 1,
          birthMode: 'live',
          outcomes: [],
          genderMatrix: [
            {
              id: 'male_elf_female_human',
              gendersA: ['male'],
              gendersB: ['female'],
              compatible: true,
              carrierSlot: 'B',
              outcomes: [
                {
                  id: 'test_cross_child',
                  weight: 100,
                  templateId: 'homestead_farmer',
                  appliedTemplateIds: [],
                  grantedTags: []
                }
              ]
            }
          ]
        }
      }
    });
    const [sc1, pA] = spawnEntity(classicState, 'homestead_farmer', 3, 3);
    const [sc2, pB] = spawnEntity(sc1, 'homestead_farmer', 4, 3);
    classicState = addComponent(
      sc2,
      pA,
      createLifeCycleComponentForActor(sc2, 'human', { initialAgeYears: 20, genderId: 'male' })
    );
    classicState = addComponent(classicState, pA, { type: ComponentType.Tags, tags: ['species:elf'] });
    // pB intentionally has NO LifeCycleComponent, only gender + species tags
    classicState = addComponent(classicState, pB, { type: ComponentType.Tags, tags: ['species:human', 'gender:female'] });
    const missingLcRes = resolveReproductionAttempt(classicState, pA, pB, { forceConception: true });
    expect(missingLcRes.conceived).toBe(true);
    const createdCarrierLc = getComponent(missingLcRes.state, pB, ComponentType.LifeCycle) as LifeCycleComponent;
    expect(createdCarrierLc.stageTableId).toBe('human');

    // --- Fix #6: Non-verbal beast dialogue hub surfaces feed_wild_beast, wild_empathy (Druid only), rear_wild_beast ---
    const [sPupHub, wildPupId] = spawnEntity(dndState, 'wolf_pup', 5, 5);
    const [sSnareHub] = spawnEntity(sPupHub, 'capture_snare', 5, 5);
    let hubState = processTraps(sSnareHub, wildPupId, 5, 5);
    const [sAppleD, druidAppleId] = spawnItem(hubState, 'apple', 0, 0);
    hubState = sAppleD;
    const druidHubInv = getComponent(hubState, druidId, ComponentType.Inventory) as InventoryComponent;
    hubState = addComponent(hubState, druidId, { ...druidHubInv, items: [...druidHubInv.items, druidAppleId] });
    const druidHub = buildProceduralHubDialogueTree(hubState, wildPupId);
    const druidHubOptionIds = druidHub.nodes[druidHub.startNodeId]?.options.map((o) => o.id) ?? [];
    expect(druidHubOptionIds).toContain('hub_beast_feed');
    expect(druidHubOptionIds).toContain('hub_beast_wild_empathy');
    expect(druidHubOptionIds).toContain('hub_beast_rear');

    // Fighter without Wild Empathy sees hub_beast_feed (when carrying food) but does NOT see hub_beast_wild_empathy
    const fighterCreated = createLiveDnD35eActor(buildGameState(DND35E_CAMPAIGN), buildFighterDraft('Bram'), {
      isPlayer: true,
      x: 4,
      y: 5
    });
    const [sF1, fPupId] = spawnEntity(fighterCreated.state, 'wolf_pup', 5, 5);
    const [sF2, fighterAppleId] = spawnItem(sF1, 'apple', 0, 0);
    const fighterInv = getComponent(sF2, fighterCreated.entityId, ComponentType.Inventory) as InventoryComponent;
    const sF3 = addComponent(sF2, fighterCreated.entityId, {
      ...fighterInv,
      items: [...fighterInv.items, fighterAppleId]
    });
    const fighterHub = buildProceduralHubDialogueTree(sF3, fPupId);
    const fighterHubOptionIds = fighterHub.nodes[fighterHub.startNodeId]?.options.map((o) => o.id) ?? [];
    expect(fighterHubOptionIds).toContain('hub_beast_feed');
    expect(fighterHubOptionIds).not.toContain('hub_beast_wild_empathy');

    // --- Fix #3: Capture snare matches D&D 3.5e DAG type:animal even when raw TagsComponent has NO 'animal' tag ---
    const wolfDagDraft: CharacterCreationDraft = {
      characterName: 'Grey Wolf',
      raceId: 'wolf',
      classId: 'animal',
      alignment: 'N',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 11, dex: 11, con: 11, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { spot: 2, listen: 2 },
      selectedFeats: ['alertness'],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    };
    const dagWolfCreated = createLiveDnD35eActor(hubState, wolfDagDraft, { isPlayer: false, x: 8, y: 8 });
    const dagAnimalId = dagWolfCreated.entityId;
    // Strip raw TagsComponent so ONLY D&D 3.5e creatureType ('animal') provides type:animal via DAG effective tags!
    const sDag2 = addComponent(dagWolfCreated.state, dagAnimalId, { type: ComponentType.Tags, tags: [] });
    const [sDag3] = spawnEntity(sDag2, 'capture_snare', 8, 8);
    const afterDagSnare = processTraps(sDag3, dagAnimalId, 8, 8);
    const dagStatuses = getComponent(afterDagSnare, dagAnimalId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    expect(dagStatuses?.activeEffects.some((e) => e.effectId === 'snared')).toBe(true);

    // --- Fix #2: Live turn cadence triggers natural old-age death + immediate processDeathSystem + clean player grammar ---
    let cadenceState = buildGameState(CLASSIC_CAMPAIGN);
    const [c1, elderHeadId] = spawnEntity(cadenceState, 'homestead_farmer', 4, 4);
    const [c2, heirId] = spawnEntity(c1, 'homestead_farmer', 5, 4);
    cadenceState = addComponent(c2, elderHeadId, { type: ComponentType.Player });
    const elderLc = createLifeCycleComponentForActor(cadenceState, 'human', { initialAgeYears: 80 });
    cadenceState = addComponent(cadenceState, elderHeadId, { ...elderLc, lifespanDays: 80 * DEFAULT_AGING_DAYS_PER_YEAR });
    cadenceState = createHousehold(cadenceState, {
      id: 'house_cadence',
      name: 'Cadence Manor',
      headEntityId: elderHeadId,
      memberEntityIds: [elderHeadId, heirId],
      homeAreaId: cadenceState.currentAreaId,
      homeCoord: { x: 4, y: 4 }
    });
    const turnsPerDay = getTurnsPerDay(cadenceState);
    cadenceState = {
      ...cadenceState,
      globalTurn: Math.round(elderLc.birthTurn + (80 * DEFAULT_AGING_DAYS_PER_YEAR + 10) * turnsPerDay)
    };
    const afterCadence = processTier2LocalCadence(cadenceState, true);
    expect(getHouseholdById(afterCadence, 'house_cadence')?.headEntityId).toBe(heirId);
    expect(afterCadence.messages.some((m) => m.text === 'Game Over! You have passed away of old age.')).toBe(true);
  });
});
