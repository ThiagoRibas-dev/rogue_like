/**
 * @file Authentic live-pipeline tests for Wave 222D (Task 222.4):
 * - All 37 new + 19 repaired SRD/livestock races, riding_dog, badger, and 10 familiars
 * - Monster advancement via `advanceMonsterByHitDice`
 * - Rat Swarm live mechanics: slashing/piercing 0.5x vs bludgeoning 1.0x vs area/splash 1.5x,
 *   crit immunity, single-target spell immunity, `autoHit: true` swarm attack, Distraction + Filth Fever
 * - Race-hydrated livestock husbandry, `lifecycle:adult` + `gender:female` tag gating across
 *   `getValidHusbandryVerbsForEntity`, `executeHusbandryVerb`, and `applyPastureHusbandryCatchUp`,
 *   and clade-tag `resolveReproductionAttempt` (`ovine_lamb`, `caprine_kid`, `porcine_litter`, `horse_foal`)
 * - Corpus monster statblock quality classification (6/6 -> complete, sparse -> stub)
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { initRNG } from '../../src/core/rng.ts';
import { buildArtifactIndex, findArtifactMatches } from '../../scripts/audit-dnd35e-corpus/registry_index.ts';
import { extractDomainEntries, readDomainSourceDocuments } from '../../scripts/audit-dnd35e-corpus/source_inventory.ts';
import { getDnD35Archetype, hydrateArchetypeData } from '../../src/rulesets/dnd35e/archetype_resolver.ts';
import {
  processDnD35eDamage,
  resolveDnD35eMeleeAttack,
  resolveDnD35eRangedAttack
} from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveNaturalWeaponOnHitRiders } from '../../src/rulesets/dnd35e/combat/combat_exchange_phases.ts';
import { mitigateIncomingDamage } from '../../src/rulesets/dnd35e/combat/damage_vitality.ts';
import { DND35E_DELIVERY_TAG, DND35E_RULE_KEY } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { advanceMonsterByHitDice } from '../../src/rulesets/dnd35e/creature_advancement.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { getDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import {
  applyPastureHusbandryCatchUp,
  createHusbandryComponentFromProfile,
  executeHusbandryVerb,
  getValidHusbandryVerbsForEntity,
  resolveActorHusbandryProfile
} from '../../src/systems/labor/pasture.system.ts';
import { createLifeCycleComponentForActor } from '../../src/systems/lifecycle/age_stage.system.ts';
import { resolveReproductionAttempt } from '../../src/systems/lifecycle/reproduction.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type HusbandryComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { createLiveDnD35eActor, levelUpActorTo } from '../_helpers/dnd35e_live.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const NEW_WAVE_222D_RACES: readonly string[] = [
  'cow',
  'bison',
  'sheep',
  'goat',
  'pig',
  'chicken',
  'mule',
  'donkey',
  'light_horse',
  'heavy_horse',
  'light_warhorse',
  'heavy_warhorse',
  'pony',
  'war_pony',
  'camel',
  'rat_swarm',
  'brown_bear',
  'boar',
  'dire_boar',
  'wolverine',
  'giant_eagle',
  'constrictor_snake',
  'monstrous_scorpion',
  'ankheg',
  'bulette',
  'griffon',
  'wyvern',
  'lizardfolk',
  'troglodyte',
  'ogre_mage',
  'vampire_spawn',
  'mohrg',
  'nightwalker',
  'dretch',
  'lantern_archon',
  'bearded_devil',
  'vrock'
];

const NON_VOCAL_OR_MINDLESS_RACES: readonly string[] = [
  'basilisk',
  'black_bear',
  'clay_golem',
  'dire_bear',
  'dire_rat',
  'dire_wolf',
  'flesh_golem',
  'gelatinous_cube',
  'giant_centipede',
  'giant_fire_beetle',
  'giant_spider',
  'iron_golem',
  'owlbear',
  'rust_monster',
  'skeleton',
  'stirge',
  'stone_golem',
  'wolf',
  'zombie',
  'riding_dog',
  'badger',
  'bat',
  'cat',
  'eagle',
  'hawk',
  'owl',
  'rat',
  'raven',
  'toad',
  'viper',
  'weasel'
];

function buildDnDState(seed = 22240): GameState {
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildGameState(campaign, seed);
}

function buildDefaultState(seed = 22241): GameState {
  const campaign = loadCampaignFromDisk('default');
  return buildGameState(campaign, seed);
}

describe('Wave 222D (Task 222.4): SRD Bestiary, Domestic Livestock, Mounts, Swarm & Corpus Backfill', () => {
  it('hydrates all 37 new races, 19 repaired non-vocal races, riding_dog, badger, and 10 familiars cleanly', () => {
    const sys = getDnD35SystemContent(loadCampaignFromDisk('dnd35e-crypt'))!;

    for (const raceId of NEW_WAVE_222D_RACES) {
      const race = sys.races[raceId];
      expect(race).toBeDefined();
      const archetype = getDnD35Archetype(sys, raceId);
      expect(archetype).toBeDefined();
      const hydrated = hydrateArchetypeData(archetype!, undefined, sys);
      expect(hydrated.tracks.length).toBeGreaterThanOrEqual(1);
      expect(hydrated.naturalArmorBonus).toBeGreaterThanOrEqual(0);
    }

    for (const raceId of NON_VOCAL_OR_MINDLESS_RACES) {
      const race = sys.races[raceId];
      expect(race).toBeDefined();
      const langs = race!.automaticLanguages ?? [];
      expect(langs).not.toContain('common');
      expect(langs).not.toContain('Common');
    }

    const wolf = sys.races['wolf']!;
    expect(wolf.baseLandSpeedFt).toBe(50);
    expect(wolf.senses?.lowLightVision).toBe(true);
    expect(wolf.senses?.scentRangeFt).toBeGreaterThanOrEqual(30);

    const ridingDog = sys.races['riding_dog']!;
    expect(ridingDog.baseLandSpeedFt).toBe(40);
    expect(ridingDog.cr).toBe(1);
    expect(ridingDog.abilityAdjustments).toEqual({ str: 4, dex: 4, con: 4, int: -8, wis: 2, cha: -4 });

    const badger = sys.races['badger']!;
    expect(badger.cr).toBe(0.5);
    expect(badger.movementModes?.burrow).toBe(10);

    const cube = sys.races['gelatinous_cube']!;
    expect(cube.baseLandSpeedFt).toBe(15);
    expect(cube.senses?.blindsightRangeFt).toBe(60);
  });

  it('advances newly authored monsters via advanceMonsterByHitDice', () => {
    const sys = getDnD35SystemContent(loadCampaignFromDisk('dnd35e-crypt'))!;
    const cases: readonly { readonly id: string; readonly targetHd: number }[] = [
      { id: 'brown_bear', targetHd: 9 },
      { id: 'boar', targetHd: 5 },
      { id: 'bulette', targetHd: 12 },
      { id: 'wyvern', targetHd: 10 },
      { id: 'monstrous_scorpion', targetHd: 3 },
      { id: 'mohrg', targetHd: 18 }
    ];

    for (const c of cases) {
      const base = getDnD35Archetype(sys, c.id)!;
      const baseHd = base.tracks.reduce((sum, t) => sum + t.levels, 0);
      expect(c.targetHd).toBeGreaterThan(baseHd);
      const advanced = advanceMonsterByHitDice(base, c.targetHd, sys);
      const advancedHd = advanced.tracks.reduce((sum, t) => sum + t.levels, 0);
      expect(advancedHd).toBe(c.targetHd);
      expect(advanced.cr ?? 0).toBeGreaterThanOrEqual(base.cr ?? 0);
    }
  });

  it('enforces full rat_swarm mechanics: weapon halving, area 1.5x, crit immunity, single-target spell block, live melee autoHit, ranged piercing vs bludgeoning, and timed Distraction + Filth Fever', () => {
    initRNG(22242);
    let state = buildDnDState(22242);
    const sys = getDnD35SystemContent(state.campaign)!;

    const swarmArchetype = getDnD35Archetype(sys, 'rat_swarm')!;
    expect(swarmArchetype.subtypes).toContain('swarm');
    const swarmData = hydrateArchetypeData(swarmArchetype, undefined, sys);

    const swarmId = 'test_rat_swarm' as EntityId;
    state = { ...state, entities: [...state.entities, swarmId] };
    state = addComponent(state, swarmId, {
      type: ComponentType.Identity,
      id: swarmId,
      name: 'Rat Swarm',
      char: 'r',
      color: '#a3a3a3',
      description: 'Seething mass of rats.'
    });
    state = addComponent(state, swarmId, { type: ComponentType.Position, x: 5, y: 5 });
    state = addComponent(state, swarmId, {
      type: ComponentType.Fighter,
      hp: 40,
      maxHp: 40,
      attack: 3,
      defense: 14,
      damage: 4,
      xpValue: 0
    });
    state = addComponent(state, swarmId, {
      type: ComponentType.RulesetData,
      rulesetId: 'dnd35e',
      payload: swarmData as unknown as Record<string, unknown>
    });
    state = addComponent(state, swarmId, {
      type: ComponentType.Tags,
      tags: ['type:animal', 'subtype:swarm']
    });
    state = addComponent(state, swarmId, {
      type: ComponentType.StatusEffects,
      activeEffects: []
    } satisfies StatusEffectsComponent);

    const swarmDag = evaluateDnD35eEntityDAG(state, swarmId)!;
    expect(swarmDag.dndData.immunities).toContain('critical_hits');
    const singleTargetOverrides = (swarmDag.ruleOverrides ?? []).filter(
      (ov) => ov.ruleKey === DND35E_RULE_KEY.ImmuneToSingleTargetSpells && ov.value === true
    );
    expect(singleTargetOverrides.length).toBe(1);

    // Weapon & Area/Splash multipliers read directly from hydrated swarm DAG
    const slashHit = mitigateIncomingDamage({
      rawDamage: 10,
      damageType: 'slashing',
      attackBypassTags: [],
      incomingDamageMultipliers: swarmDag.dndData.incomingDamageMultipliers
    });
    expect(slashHit.finalDamage).toBe(5);

    const pierceHit = mitigateIncomingDamage({
      rawDamage: 10,
      damageType: 'piercing',
      attackBypassTags: [],
      incomingDamageMultipliers: swarmDag.dndData.incomingDamageMultipliers
    });
    expect(pierceHit.finalDamage).toBe(5);

    const bludgeonHit = mitigateIncomingDamage({
      rawDamage: 10,
      damageType: 'bludgeoning',
      attackBypassTags: [],
      incomingDamageMultipliers: swarmDag.dndData.incomingDamageMultipliers
    });
    expect(bludgeonHit.finalDamage).toBe(10);

    const areaHit = mitigateIncomingDamage({
      rawDamage: 10,
      damageType: 'fire',
      attackBypassTags: [DND35E_DELIVERY_TAG.Area],
      incomingDamageMultipliers: swarmDag.dndData.incomingDamageMultipliers
    });
    expect(areaHit.finalDamage).toBe(15);

    const splashHit = mitigateIncomingDamage({
      rawDamage: 10,
      damageType: 'acid',
      attackBypassTags: ['splash'],
      incomingDamageMultipliers: swarmDag.dndData.incomingDamageMultipliers
    });
    expect(splashHit.finalDamage).toBe(15);

    // Build live victim/caster for melee autoHit, ranged damageType, rider, and spell checks
    const victimRes = createLiveDnD35eActor(state, {
      characterName: 'Weak Victim',
      raceId: 'human',
      classId: 'wizard',
      alignment: 'N',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 8, dex: 10, con: 8, int: 14, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['toughness', 'alertness'],
      knownSpells: ['magic_missile', 'fireball'],
      equipmentMode: 'custom',
      customEquipmentItems: []
    });
    state = victimRes.state;
    const victimId = victimRes.entityId;
    state = addComponent(state, victimId, { type: ComponentType.Position, x: 4, y: 5 });

    // Live ranged pipeline: STR 8 (-1) projectile deals 9 raw -> piercing halved (4) vs bludgeoning full (9)
    const hpBeforePiercing = (getComponent(state, swarmId, ComponentType.Fighter) as FighterComponent).hp;
    const arrowRes = resolveDnD35eRangedAttack(state, victimId, swarmId, {
      distanceFt: 15,
      rangeIncrementFt: 60,
      weaponCategory: 'projectile',
      weaponDice: '10',
      damageType: 'piercing',
      forcedAttackRoll: 19,
      forceSingleShot: true
    });
    expect(arrowRes.hit).toBe(true);
    const arrowApplied = processDnD35eDamage(arrowRes.state, swarmId);
    const hpAfterPiercing = (getComponent(arrowApplied, swarmId, ComponentType.Fighter) as FighterComponent).hp;
    expect(hpBeforePiercing - hpAfterPiercing).toBe(4);

    const slingRes = resolveDnD35eRangedAttack(arrowApplied, victimId, swarmId, {
      distanceFt: 15,
      rangeIncrementFt: 50,
      weaponCategory: 'projectile',
      weaponDice: '10',
      damageType: 'bludgeoning',
      forcedAttackRoll: 19,
      forceSingleShot: true
    });
    expect(slingRes.hit).toBe(true);
    const slingApplied = processDnD35eDamage(slingRes.state, swarmId);
    const hpAfterBludgeoning = (getComponent(slingApplied, swarmId, ComponentType.Fighter) as FighterComponent).hp;
    expect(hpAfterPiercing - hpAfterBludgeoning).toBe(9);
    state = slingApplied;

    // Live melee pipeline: rat_swarm autoHit hits even on forcedAttackRoll: 1 against ultra-high AC
    const boostedVictim = getDnD35EntityData(state, victimId);
    let meleeState = addComponent(state, victimId, {
      type: ComponentType.RulesetData,
      rulesetId: 'dnd35e',
      payload: { ...boostedVictim, naturalArmorBonus: 35 } as unknown as Record<string, unknown>
    });
    const victimHpBeforeSwarm = (getComponent(meleeState, victimId, ComponentType.Fighter) as FighterComponent).hp;
    const swarmMelee = resolveDnD35eMeleeAttack(
      meleeState,
      { type: IntentType.MeleeAttack, entityId: swarmId, defenderId: victimId },
      { skipActionBudgetCheck: true, forceSingleStrike: true, forcedAttackRoll: 1 }
    );
    expect(swarmMelee.success).toBe(true);
    meleeState = processDnD35eDamage(swarmMelee.state, victimId);
    const victimHpAfterSwarm = (getComponent(meleeState, victimId, ComponentType.Fighter) as FighterComponent).hp;
    expect(victimHpAfterSwarm).toBeLessThan(victimHpBeforeSwarm);

    // Distraction (non-disease, timed 1 round via linkedConditionId) + Filth Fever riders
    // Disease-immune victim resists Filth Fever but STILL fails Distraction and becomes nauseated for 1 round
    const swarmNat = swarmData.naturalWeapons?.find((w) => w.id === 'swarm');
    expect(swarmNat?.autoHit).toBe(true);
    expect(swarmNat?.riders?.length ?? 0).toBeGreaterThanOrEqual(2);

    const baseVictimData = getDnD35EntityData(state, victimId);
    let diseaseImmuneState = addComponent(state, victimId, {
      type: ComponentType.RulesetData,
      rulesetId: 'dnd35e',
      payload: { ...baseVictimData, immunities: ['disease'] } as unknown as Record<string, unknown>
    });
    const immuneDag = evaluateDnD35eEntityDAG(diseaseImmuneState, victimId)!;
    diseaseImmuneState = resolveNaturalWeaponOnHitRiders({
      state: diseaseImmuneState,
      defenderId: victimId,
      onHitRiders: swarmNat!.riders!,
      rawPhysicalDamage: 4,
      weaponDamageType: 'piercing',
      bypassTags: ['piercing'],
      attackerData: swarmDag.dndData,
      defenderData: immuneDag.dndData,
      attackerSelfTags: swarmDag.selfTags,
      attackerEval: swarmDag,
      defenderEval: immuneDag,
      forcedRiderSaveRoll: 1
    });
    const immuneDataAfter = getDnD35EntityData(diseaseImmuneState, victimId);
    expect(immuneDataAfter.conditions).toContain('nauseated');
    const immuneStatuses = getComponent(diseaseImmuneState, victimId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    expect(immuneStatuses?.activeEffects.some((e) => e.progressionState?.payloadId === 'filth_fever') ?? false).toBe(
      false
    );
    const distractionStatus = immuneStatuses?.activeEffects.find((e) => e.linkedConditionId === 'nauseated');
    expect(distractionStatus).toBeDefined();
    expect(distractionStatus?.duration).toBe(1);

    // Non-immune victim catches both Distraction (nauseated) and Filth Fever (incubating progressionState)
    const victimDag = evaluateDnD35eEntityDAG(state, victimId)!;
    state = resolveNaturalWeaponOnHitRiders({
      state,
      defenderId: victimId,
      onHitRiders: swarmNat!.riders!,
      rawPhysicalDamage: 4,
      weaponDamageType: 'piercing',
      bypassTags: ['piercing'],
      attackerData: swarmDag.dndData,
      defenderData: victimDag.dndData,
      attackerSelfTags: swarmDag.selfTags,
      attackerEval: swarmDag,
      defenderEval: victimDag,
      forcedRiderSaveRoll: 1
    });
    const victimDataAfter = getDnD35EntityData(state, victimId);
    expect(victimDataAfter.conditions).toContain('nauseated');
    const victimStatuses = getComponent(state, victimId, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    const filthEffect = victimStatuses?.activeEffects.find((e) => e.progressionState?.payloadId === 'filth_fever');
    expect(filthEffect).toBeDefined();
    expect(filthEffect?.progressionState?.stage).toBe('incubating');

    // Clear swarm-inflicted conditions on caster before verifying spell interactions
    state = addComponent(state, victimId, {
      type: ComponentType.RulesetData,
      rulesetId: 'dnd35e',
      payload: { ...getDnD35EntityData(state, victimId), conditions: [] } as unknown as Record<string, unknown>
    });

    // Single-target spell (magic_missile) blocked by ImmuneToSingleTargetSpells
    state = levelUpActorTo(state, victimId, 'wizard', 5);
    const casterId = victimId;
    const hpBeforeMm = (getComponent(state, swarmId, ComponentType.Fighter) as FighterComponent).hp;
    const mmRes = executeDnD35eSpellCast(
      state,
      casterId,
      { x: 5, y: 5 },
      { classId: 'wizard', spellId: 'magic_missile', spellLevel: 1, bypassSlotSpend: true, casterLevelOverride: 5 }
    );
    expect(mmRes.success).toBe(true);
    expect(mmRes.state.messages.some((m) => m.text.toLowerCase().includes('immune to single-target spells'))).toBe(
      true
    );
    const hpAfterMm = (getComponent(mmRes.state, swarmId, ComponentType.Fighter) as FighterComponent).hp;
    expect(hpAfterMm).toBe(hpBeforeMm);

    // Area spell (fireball) affects swarm
    const hpBeforeFb = (getComponent(mmRes.state, swarmId, ComponentType.Fighter) as FighterComponent).hp;
    const fbRes = executeDnD35eSpellCast(
      mmRes.state,
      casterId,
      { x: 5, y: 5 },
      { classId: 'wizard', spellId: 'fireball', spellLevel: 3, bypassSlotSpend: true, casterLevelOverride: 5 }
    );
    expect(fbRes.success).toBe(true);
    const hpAfterFb = (getComponent(fbRes.state, swarmId, ComponentType.Fighter) as FighterComponent).hp;
    expect(hpAfterFb).toBeLessThan(hpBeforeFb);
  });

  it('gates livestock milking/shearing/egg yields by lifecycle:adult and gender:female, exercises cartridge husbandry fallback, and resolves all clade breeding rules including horse_foal', () => {
    let state = buildDefaultState(22243);
    const playerId = state.entities.find((id) => getComponent(state, id, ComponentType.Player) !== undefined)!;

    const [s1, adultCow] = spawnEntity(state, 'dairy_cow', 3, 3);
    const [s2, bull] = spawnEntity(s1, 'dairy_cow', 4, 3);
    const [s3, calf] = spawnEntity(s2, 'dairy_cow', 5, 3);
    const [s4, sheep] = spawnEntity(s3, 'wool_sheep', 6, 3);
    const [s5, chicken] = spawnEntity(s4, 'barn_chicken', 7, 3);
    const [s6, goat] = spawnEntity(s5, 'farm_goat', 8, 3);
    const [s7, pig] = spawnEntity(s6, 'farm_pig', 9, 3);
    const [s8, ram] = spawnEntity(s7, 'wool_sheep', 10, 3);
    const [s9, billy] = spawnEntity(s8, 'farm_goat', 11, 3);
    const [s10, boar] = spawnEntity(s9, 'farm_pig', 12, 3);
    state = s10;

    // Assign deterministic gender & life stage
    const makeLife = (tableId: string, genderId: string, initialAgeDays: number) =>
      createLifeCycleComponentForActor(state, tableId, {
        genderId,
        initialAgeDays
      });

    state = addComponent(state, adultCow, makeLife('bovine', 'female', 400));
    state = addComponent(state, bull, makeLife('bovine', 'male', 400));
    state = addComponent(state, calf, makeLife('bovine', 'female', 1));
    state = addComponent(state, sheep, makeLife('ovine', 'female', 400));
    state = addComponent(state, ram, makeLife('ovine', 'male', 400));
    state = addComponent(state, goat, makeLife('caprine', 'female', 400));
    state = addComponent(state, billy, makeLife('caprine', 'male', 400));
    state = addComponent(state, pig, makeLife('porcine', 'female', 400));
    state = addComponent(state, boar, makeLife('porcine', 'male', 400));
    state = addComponent(state, chicken, makeLife('poultry', 'female', 400));

    // Advance clock past yield intervals & run catch-up
    const futureTurn = 10000;
    state = { ...state, globalTurn: futureTurn };
    state = applyPastureHusbandryCatchUp(state, state.currentAreaId).state;

    // Adult female cow & goat are milkable; bull & calf are blocked everywhere
    expect(getValidHusbandryVerbsForEntity(state, playerId, adultCow)).toContain('milk');
    expect(getValidHusbandryVerbsForEntity(state, playerId, goat)).toContain('milk');
    expect(getValidHusbandryVerbsForEntity(state, playerId, bull)).not.toContain('milk');
    expect(getValidHusbandryVerbsForEntity(state, playerId, calf)).not.toContain('milk');

    const bullHusb = getComponent(state, bull, ComponentType.Husbandry) as HusbandryComponent;
    const calfHusb = getComponent(state, calf, ComponentType.Husbandry) as HusbandryComponent;
    expect(bullHusb.readyYieldByVerb['milk']).toBe(false);
    expect(calfHusb.readyYieldByVerb['milk']).toBe(false);

    expect(executeHusbandryVerb(state, playerId, 'milk', bull).success).toBe(false);
    expect(executeHusbandryVerb(state, playerId, 'milk', calf).success).toBe(false);
    expect(executeHusbandryVerb(state, playerId, 'milk', adultCow).success).toBe(true);
    expect(executeHusbandryVerb(state, playerId, 'shear', sheep).success).toBe(true);
    expect(executeHusbandryVerb(state, playerId, 'collect_egg', chicken).success).toBe(true);

    // Exercise RulesetContract.resolveActorHusbandryProfile cartridge fallback on a template-less race-hydrated cow
    let dndState = buildDnDState(22244);
    const dndPlayerId = dndState.entities.find((id) => getComponent(dndState, id, ComponentType.Player) !== undefined)!;
    const sys = getDnD35SystemContent(dndState.campaign)!;
    const raceCowId = 'race_hydrated_cow' as EntityId;
    dndState = { ...dndState, entities: [...dndState.entities, raceCowId] };
    dndState = addComponent(dndState, raceCowId, {
      type: ComponentType.Identity,
      id: raceCowId,
      name: 'Wild Dairy Cow',
      char: 'c',
      color: '#fff',
      description: 'Race-hydrated cow with no template husbandryProfile.'
    });
    dndState = addComponent(dndState, raceCowId, {
      type: ComponentType.RulesetData,
      rulesetId: 'dnd35e',
      payload: hydrateArchetypeData(getDnD35Archetype(sys, 'cow')!, undefined, sys) as unknown as Record<
        string,
        unknown
      >
    });
    const fallbackProfile = resolveActorHusbandryProfile(dndState, raceCowId);
    expect(fallbackProfile).toBeDefined();
    expect(fallbackProfile?.speciesTag).toBe('species:bovine');
    dndState = addComponent(dndState, raceCowId, createHusbandryComponentFromProfile(fallbackProfile!, 0));
    dndState = addComponent(
      dndState,
      raceCowId,
      createLifeCycleComponentForActor(dndState, 'bovine', { genderId: 'female', initialAgeDays: 400 })
    );
    dndState = { ...dndState, globalTurn: 5000 };
    expect(getValidHusbandryVerbsForEntity(dndState, dndPlayerId, raceCowId)).toContain('milk');

    // Verify all 4 new clade-tag breeding rules resolve via live resolveReproductionAttempt WITHOUT manual species tags
    const rules = Object.values(sys.speciesCompatibility ?? {});
    expect(rules.some((r) => r.id === 'ovine_lamb')).toBe(true);
    expect(rules.some((r) => r.id === 'caprine_kid')).toBe(true);
    expect(rules.some((r) => r.id === 'porcine_litter')).toBe(true);
    expect(rules.some((r) => r.id === 'horse_foal')).toBe(true);
    expect(sys.speciesCompatibility?.['horse_foal']?.outcomes[0]?.templateId).toBe('farm_horse');

    const breedingPairs: readonly { readonly raceId: string; readonly stageTableId: string; readonly label: string }[] =
      [
        { raceId: 'sheep', stageTableId: 'ovine', label: 'ovine_lamb' },
        { raceId: 'goat', stageTableId: 'caprine', label: 'caprine_kid' },
        { raceId: 'pig', stageTableId: 'porcine', label: 'porcine_litter' },
        { raceId: 'light_horse', stageTableId: 'horse', label: 'horse_foal' }
      ];

    for (const pair of breedingPairs) {
      const maleId = `${pair.label}_male` as EntityId;
      const femaleId = `${pair.label}_female` as EntityId;
      let repState: GameState = {
        ...dndState,
        entities: [...dndState.entities, maleId, femaleId]
      };
      for (const [id, genderId] of [
        [maleId, 'male'],
        [femaleId, 'female']
      ] as const) {
        repState = addComponent(repState, id, {
          type: ComponentType.Identity,
          id,
          name: id,
          char: 'a',
          color: '#fff',
          description: id
        });
        repState = addComponent(
          repState,
          id,
          createLifeCycleComponentForActor(repState, pair.stageTableId, { genderId, initialAgeDays: 400 })
        );
        repState = addComponent(repState, id, {
          type: ComponentType.Fighter,
          hp: 10,
          maxHp: 10,
          attack: 1,
          defense: 10,
          damage: 1,
          xpValue: 0
        });
        repState = addComponent(repState, id, {
          type: ComponentType.RulesetData,
          rulesetId: 'dnd35e',
          payload: hydrateArchetypeData(getDnD35Archetype(sys, pair.raceId)!, undefined, sys) as unknown as Record<
            string,
            unknown
          >
        });
      }
      initRNG(22245);
      const attempt = resolveReproductionAttempt(repState, maleId, femaleId, { forceSuccess: true });
      expect(attempt.outcome).not.toBe('incompatible');
    }
  });

  it('classifies all 85 backfilled Wave 222D monster corpus files as complete, links 85/85 to races, and leaves unbackfilled stubs as stub', () => {
    const { documents } = readDomainSourceDocuments('monsters');
    const entries = extractDomainEntries('monsters', documents);
    const byPath = new Map(entries.map((entry) => [entry.sourcePath, entry]));
    const artifactIndex = buildArtifactIndex();

    const completeEntries = entries.filter((e) => e.sourceQuality === 'complete');
    expect(completeEntries.length).toBeGreaterThanOrEqual(85);
    const unmatchedComplete = completeEntries.filter(
      (e) => findArtifactMatches('monsters', e.title, artifactIndex).length === 0
    );
    expect(unmatchedComplete).toEqual([]);

    expect(byPath.get('docs/dnd35e/corpus/compendium/monsters/cr_16/Donkey.md')?.sourceQuality).toBe('complete');
    expect(byPath.get('docs/dnd35e/corpus/compendium/monsters/cr_25/Pony.md')?.sourceQuality).toBe('complete');
    expect(byPath.get('docs/dnd35e/corpus/compendium/monsters/cr_2/SWARM RAT.md')?.sourceQuality).toBe('complete');
    expect(byPath.get('docs/dnd35e/corpus/compendium/monsters/cr_1/Light Horse.md')?.sourceQuality).toBe('complete');
    expect(byPath.get('docs/dnd35e/corpus/compendium/monsters/cr_4/Brown Bear.md')?.sourceQuality).toBe('complete');
    expect(byPath.get('docs/dnd35e/corpus/compendium/monsters/cr_1/Drow.md')?.sourceQuality).toBe('complete');
    expect(byPath.get('docs/dnd35e/corpus/compendium/monsters/cr_1/Monstrous Scorpion.md')?.sourceQuality).toBe(
      'complete'
    );

    // Confirm at least one untouched legacy monster stays classified as 'stub'
    const untouched = entries.find((e) => e.sourcePath.endsWith('/ASTRAL KRAKEN.md'));
    expect(untouched?.sourceQuality).toBe('stub');
  });
});
