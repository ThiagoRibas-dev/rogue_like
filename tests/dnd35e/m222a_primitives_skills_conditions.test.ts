import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { initRNG } from '../../src/core/rng.ts';
import { applyCharacterCreationToPlayer, type CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { onDnD35eEntitySpawned } from '../../src/rulesets/dnd35e/cartridge/dnd35e_spawn_hydrator.ts';
import { processDnD35eDamage } from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { mitigateIncomingDamage } from '../../src/rulesets/dnd35e/combat/damage_vitality.ts';
import { resolveRetaliationRiders } from '../../src/rulesets/dnd35e/combat/retaliation_resolver.ts';
import { DND35E_LIVING_SKILL_VERB } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { DND35E_CP_PER_GP } from '../../src/rulesets/dnd35e/currency.ts';
import {
  collectRaceIncomingDamageMultipliers,
  resolveRaceAutomaticLanguages
} from '../../src/rulesets/dnd35e/races.ts';
import { getDnD35eValidVerbsForTarget, resolveDnD35eSkillVerb } from '../../src/rulesets/dnd35e/skill_verbs.ts';
import {
  resolveDecipherScriptCheck,
  resolveForgeryCheck,
  resolveGatherInformationCheck
} from '../../src/rulesets/dnd35e/skills/living_world_intel_skills.ts';
import {
  resolveProfessionWorkWeek,
  resolveSleightOfHandCheck,
  resolveSurvivalForageOrTrack
} from '../../src/rulesets/dnd35e/skills/living_world_field_skills.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import type { DnD35ConditionId } from '../../src/rulesets/dnd35e/types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { processAITurn } from '../../src/systems/ai.system.ts';
import { getActiveBountiesForActor } from '../../src/systems/crime.system.ts';
import { addEntityCurrency, getEntityCurrencyBalance } from '../../src/systems/currency.system.ts';
import { executeDowntimeActivity } from '../../src/systems/downtime_activity.system.ts';
import { applyStatusEffect } from '../../src/systems/status-effect.system.ts';
import { resolveActorConditionSemantics } from '../../src/systems/status/status_condition_semantics.ts';
import { processStatusEffectsTick } from '../../src/systems/status/status_tick.ts';
import {
  ComponentType,
  type FighterComponent,
  type HungerComponent,
  type HusbandryComponent,
  type LifeCycleComponent,
  type MemoryComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const NEW_M222A_CONDITION_IDS: ReadonlyArray<DnD35ConditionId> = [
  'ability_damaged',
  'ability_drained',
  'blown_away',
  'checked',
  'cowering',
  'dead',
  'disabled',
  'dying',
  'energy_drained',
  'incorporeal',
  'invisible',
  'knocked_down',
  'stable',
  'turned'
];

function createLivingWorldSkillHero(): { readonly state: GameState; readonly playerId: EntityId } {
  initRNG(22201);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  const sys = getDnD35SystemContent(campaign)!;
  const arena = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 24 });
  const draft: CharacterCreationDraft = {
    raceId: 'human',
    classId: 'rogue',
    alignment: 'NG',
    selectedAcfs: [],
    domains: [],
    abilityMethod: 'point_buy',
    pointBuyBudget: 28,
    baseAbilityScores: { str: 10, dex: 16, con: 12, int: 16, wis: 14, cha: 12 },
    skillRanks: {
      decipher_script: 4,
      forgery: 4,
      gather_information: 4,
      profession: 4,
      sleight_of_hand: 4,
      survival: 4,
      spot: 4
    },
    selectedFeats: ['alertness'],
    knownSpells: []
  };
  let state = applyCharacterCreationToPlayer(arena.state, arena.playerId, draft, sys);
  const currentAreaId = state.currentAreaId;
  state = {
    ...state,
    campaign: {
      ...state.campaign,
      lawProfiles: {
        ...state.campaign.lawProfiles,
        crypt_watch: {
          id: 'crypt_watch',
          name: 'Reliquary Watch',
          factionId: 'town',
          areaIds: [currentAreaId],
          guardTagsAny: ['role:guard'],
          bribeMultiplier: 0.65,
          bribeBaseDc: 15,
          jailTurnsPerFineUnit: 4,
          minJailTurns: 120,
          offenses: [
            {
              id: 'theft',
              label: 'Theft',
              deedTagsAny: ['act:theft', 'trespass'],
              targetTagsNone: [],
              baseFineUnits: 50,
              infamyDelta: 10,
              arrestable: true,
              confiscateStolen: true,
              allowFineSettlement: true,
              allowBribe: true
            }
          ]
        }
      }
    }
  };
  state = addComponent(state, arena.playerId, {
    type: ComponentType.Hunger,
    satiation: 20
  });
  state = addComponent(state, arena.playerId, {
    type: ComponentType.Memory,
    grudges: [],
    factionStandings: {},
    facts: [],
    knowledge: {}
  });
  state = addEntityCurrency(state, arena.playerId, 100 * DND35E_CP_PER_GP).state;
  return { state, playerId: arena.playerId };
}

describe('Wave 222A: Tier-1 Primitives, Living-World Skills, SRD Conditions & Race Hygiene', () => {
  test('1. executeDowntimeActivity aborts atomically on insufficient funds and commits time/gp/satiation/knowledge/crime when funded', () => {
    const { state, playerId } = createLivingWorldSkillHero();
    const initialTurn = state.globalTurn;
    const initialBalance = getEntityCurrencyBalance(state, playerId);

    const aborted = executeDowntimeActivity(state, {
      actorId: playerId,
      turnsElapsed: 600,
      currencyDeltaBaseUnits: -(initialBalance + 10 * DND35E_CP_PER_GP),
      satiationDelta: 50
    });
    expect(aborted.succeeded).toBe(false);
    expect(aborted.turnsAdvanced).toBe(0);
    expect(aborted.state.globalTurn).toBe(initialTurn);
    expect(getEntityCurrencyBalance(aborted.state, playerId)).toBe(initialBalance);

    const committed = executeDowntimeActivity(state, {
      actorId: playerId,
      turnsElapsed: 120,
      currencyDeltaBaseUnits: 15 * DND35E_CP_PER_GP,
      satiationDelta: 35,
      grantKnowledge: {
        id: 'vault_cipher',
        type: 'secret',
        description: 'North crypt key hidden under altar.',
        tags: ['crypt', 'secret']
      },
      crimeOffense: {
        offenderEntityId: playerId,
        deedTags: ['act:theft']
      },
      logMessage: 'Completed downtime espionage.'
    });
    expect(committed.succeeded).toBe(true);
    expect(committed.turnsAdvanced).toBe(120);
    expect(committed.state.globalTurn).toBeGreaterThanOrEqual(initialTurn + 120);
    expect(getEntityCurrencyBalance(committed.state, playerId)).toBe(initialBalance + 15 * DND35E_CP_PER_GP);
    const hunger = getComponent(committed.state, playerId, ComponentType.Hunger) as HungerComponent | undefined;
    expect(hunger?.satiation).toBeGreaterThan(20);
    const memory = getComponent(committed.state, playerId, ComponentType.Memory) as MemoryComponent | undefined;
    expect(memory?.knowledge['vault_cipher']?.type).toBe('secret');
    expect(committed.bountyRecorded).toBe(true);
    expect(getActiveBountiesForActor(committed.state, playerId).length).toBeGreaterThanOrEqual(1);
  });

  test('2a. Living-world skill SPOC (Decipher Script, Forgery, Gather Information, Sleight of Hand, Survival) works end-to-end', () => {
    const { state, playerId } = createLivingWorldSkillHero();

    const decipherOk = resolveDecipherScriptCheck(state, playerId, { complexity: 'standard', forcedD20: 19 });
    expect(decipherOk.dc).toBe(25);
    expect(decipherOk.success).toBe(true);
    expect(decipherOk.falseConclusion).toBe(false);
    expect(decipherOk.turnsElapsed).toBe(10);
    expect(decipherOk.state.globalTurn).toBeGreaterThanOrEqual(state.globalTurn + 10);

    const brokeState = addEntityCurrency(state, playerId, -getEntityCurrencyBalance(state, playerId)).state;
    const brokeGather = resolveGatherInformationCheck(brokeState, playerId, {
      tier: 'general',
      forcedD20: 20,
      forcedGpCost: 5
    });
    expect(brokeGather.success).toBe(false);
    expect(brokeGather.checkTotal).toBe(0);
    expect(brokeGather.gpSpent).toBe(0);
    expect(brokeGather.turnsElapsed).toBe(0);

    const decipherMishap = resolveDecipherScriptCheck(state, playerId, { complexity: 'exotic', forcedD20: 2 });
    expect(decipherMishap.dc).toBe(30);
    expect(decipherMishap.success).toBe(false);
    expect(decipherMishap.falseConclusion).toBe(true);

    const forgeryRes = resolveForgeryCheck(state, playerId, { examinerDc: 18, forcedD20: 16, forcedDurationD4: 2 });
    expect(forgeryRes.success).toBe(true);
    expect(forgeryRes.documentDc).toBe(forgeryRes.checkTotal);
    expect(forgeryRes.turnsElapsed).toBe(200);

    const gatherRes = resolveGatherInformationCheck(state, playerId, {
      tier: 'secret',
      forcedD20: 20,
      forcedHours: 2,
      forcedGpCost: 5,
      grantedKnowledge: {
        id: 'guild_contact',
        type: 'rumor',
        description: 'Fences meet behind the tannery at midnight.',
        tags: ['thieves_guild']
      }
    });
    expect(gatherRes.dc).toBe(25);
    expect(gatherRes.success).toBe(true);
    expect(gatherRes.gpSpent).toBe(5);
    expect((getComponent(gatherRes.state, playerId, ComponentType.Memory) as MemoryComponent).knowledge['guild_contact']).toBeDefined();

    const [goblinSpawnState, goblinId] = spawnEntity(state, 'goblin', 6, 5);
    const guardState = onDnD35eEntitySpawned(goblinSpawnState, goblinId);
    const cleanPalm = resolveSleightOfHandCheck(guardState, playerId, {
      observerId: goblinId,
      forcedD20: 19,
      forcedObserverD20: 2
    });
    expect(cleanPalm.success).toBe(true);
    expect(cleanPalm.spotted).toBe(false);

    const caughtPalm = resolveSleightOfHandCheck(guardState, playerId, {
      observerId: goblinId,
      forcedD20: 2,
      forcedObserverD20: 20
    });
    expect(caughtPalm.success).toBe(false);
    expect(caughtPalm.spotted).toBe(true);
    expect(getActiveBountiesForActor(caughtPalm.state, playerId).length).toBeGreaterThanOrEqual(1);

    const forageRes = resolveSurvivalForageOrTrack(state, playerId, {
      mode: 'forage',
      environment: 'barren',
      forcedD20: 18
    });
    expect(forageRes.dc).toBe(20);
    expect(forageRes.success).toBe(true);
    expect(forageRes.creaturesSustained).toBeGreaterThanOrEqual(1);
    expect((getComponent(forageRes.state, playerId, ComponentType.Hunger) as HungerComponent).satiation).toBeGreaterThan(20);
  });

  test('2b. Profession work-week SPOC advances week and awards floor(check / 2) gp', () => {
    const { state, playerId } = createLivingWorldSkillHero();
    const profRes = resolveProfessionWorkWeek(state, playerId, { takeMode: 'take10' });
    expect(profRes.success).toBe(true);
    expect(profRes.gpEarned).toBe(Math.floor(profRes.checkTotal / 2));
    expect(profRes.turnsElapsed).toBeGreaterThan(0);
  }, 15_000);

  test('2c. ApplyIntent skill_verbs dispatches all 6 living-world skill verbs', () => {
    const { state, playerId } = createLivingWorldSkillHero();
    const verbs = [
      DND35E_LIVING_SKILL_VERB.DecipherScript,
      DND35E_LIVING_SKILL_VERB.Forgery,
      DND35E_LIVING_SKILL_VERB.GatherInformation,
      DND35E_LIVING_SKILL_VERB.SleightOfHand,
      DND35E_LIVING_SKILL_VERB.SurvivalForage,
      DND35E_LIVING_SKILL_VERB.ProfessionWork
    ] as const;
    for (const verb of verbs) {
      const dispatched = resolveDnD35eSkillVerb(state, {
        type: IntentType.Apply,
        entityId: playerId,
        verb,
        target: { type: 'self' }
      });
      expect(dispatched).not.toBeNull();
    }
  }, 15_000);

  test('3. All 14 new SRD Condition JSONs load cleanly and new Console flags (causesForcedFlee, grantsInvisibility, cowering) project live semantics', () => {
    const { state, playerId } = createLivingWorldSkillHero();
    const sys = getDnD35SystemContent(state.campaign)!;
    for (const condId of NEW_M222A_CONDITION_IDS) {
      const def = sys.conditionEffects?.[condId];
      expect(def?.id).toBe(condId);
    }

    const withCowering = applyStatusEffect(state, playerId, 'cowering', 3, undefined, undefined, {
      linkedConditionId: 'cowering'
    });
    expect(resolveActorConditionSemantics(withCowering, playerId).blocksActions).toBe(true);

    const withForcedFlee = applyStatusEffect(state, playerId, 'forced_flee', 3, undefined, undefined, {
      linkedConditionId: 'forced_flee'
    });
    const fleeSem = resolveActorConditionSemantics(withForcedFlee, playerId);
    expect(fleeSem.causesForcedFlee).toBe(true);

    const withInvis = applyStatusEffect(state, playerId, 'invisible', 3, undefined, undefined, {
      linkedConditionId: 'invisible'
    });
    const invisSem = resolveActorConditionSemantics(withInvis, playerId);
    expect(invisSem.grantsInvisibility).toBe(true);
  });

  test('4. Generic incomingDamageMultipliers scale tag-matched damage both in mitigateIncomingDamage and live processDnD35eDamage', () => {
    const scaled = mitigateIncomingDamage({
      rawDamage: 25,
      damageType: 'fire',
      attackBypassTags: ['spell', 'fire', 'fireball'],
      incomingDamageMultipliers: [
        { effectTagsAny: ['fire'], multiplier: 1.5 },
        { effectTagsAny: ['cold'], multiplier: 0.5 }
      ]
    });
    expect(scaled.finalDamage).toBe(37);

    const halved = mitigateIncomingDamage({
      rawDamage: 1,
      damageType: 'cold',
      attackBypassTags: ['cold'],
      incomingDamageMultipliers: [{ effectTagsAny: ['cold'], multiplier: 0.5 }]
    });
    expect(halved.finalDamage).toBe(0);
    expect(halved.suppressSecondaryInjuryRiders).toBe(true);

    const merged = collectRaceIncomingDamageMultipliers(
      { incomingDamageMultipliers: [{ effectTagsAny: ['fire'], multiplier: 0.5 }] },
      ['cold'],
      {
        cold: {
          id: 'cold',
          name: 'Cold',
          immunities: ['cold'],
          vulnerabilities: ['fire'],
          incomingDamageMultipliers: [{ effectTagsAny: ['sonic'], multiplier: 1.5 }],
          grantedTags: ['subtype:cold']
        }
      }
    );
    expect(merged.length).toBe(2);

    const arena = buildOpenArenaState('dnd35e-crypt', { playerHp: 40 });
    const dndBefore = getDnD35EntityData(arena.state, arena.playerId);
    let state = setDnD35EntityData(arena.state, arena.playerId, {
      ...dndBefore,
      incomingDamageMultipliers: [{ effectTagsAny: ['acid'], multiplier: 2 }]
    });
    state = addComponent(state, arena.playerId, {
      type: ComponentType.Damage,
      instances: [{ amount: 7, sourceEntityId: arena.playerId, tags: ['acid', 'bypass:all'] }]
    });
    const afterDmg = processDnD35eDamage(state);
    const fighterAfter = getComponent(afterDmg, arena.playerId, ComponentType.Fighter) as FighterComponent;
    expect(fighterAfter.hp).toBe(26);
  });

  test('5. Race automaticLanguages guard omits Common on non-vocal animals and spawn hydrates stageTableId + defaultHusbandryProfile', () => {
    expect(
      resolveRaceAutomaticLanguages(
        { automaticLanguages: undefined },
        { hasIntelligenceScore: true, nonVocalEvenWhenIntelligent: true }
      )
    ).toEqual([]);
    expect(
      resolveRaceAutomaticLanguages(
        { automaticLanguages: ['sylvan'] },
        { hasIntelligenceScore: true, nonVocalEvenWhenIntelligent: true }
      )
    ).toEqual(['sylvan']);
    expect(
      resolveRaceAutomaticLanguages(
        { automaticLanguages: undefined },
        { hasIntelligenceScore: true, nonVocalEvenWhenIntelligent: false }
      )
    ).toEqual(['common']);

    const arena = buildOpenArenaState('dnd35e-crypt');
    const campaign = arena.state.campaign;
    const sys = getDnD35SystemContent(campaign)!;
    const patchedCampaign = {
      ...campaign,
      stageTables: {
        ...campaign.stageTables,
        test_ovine_stages: {
          id: 'test_ovine_stages',
          name: 'Test Ovine',
          stages: [
            {
              id: 'adult',
              label: 'Adult',
              minDays: 0,
              modifiers: [],
              ruleOverrides: [],
              grantedTags: []
            }
          ]
        }
      },
      entities: {
        ...campaign.entities,
        test_wool_ram: {
          id: 'test_wool_ram',
          name: 'Test Wool Ram',
          char: 's',
          color: '#ffffff',
          hp: 10,
          attack: 2,
          defense: 12,
          xpValue: 15,
          archetypeId: 'test_wool_ram_race',
          rulesetData: { creatureType: 'animal' }
        }
      },
      systemContent: {
        ...sys,
        races: {
          ...sys.races,
          test_wool_ram_race: {
            ...sys.races['human']!,
            id: 'test_wool_ram_race',
            name: 'Test Wool Ram',
            creatureType: 'animal',
            subtypes: [],
            size: 'medium',
            baseSpeedFt: 30,
            racialHitDice: 1,
            naturalArmorBonus: 0,
            favoredClassId: 'animal',
            incomingDamageMultipliers: [],
            automaticLanguages: [],
            bonusLanguages: [],
            stageTableId: 'test_ovine_stages',
            defaultHusbandryProfile: {
              speciesTag: 'sheep',
              feedTags: ['food:feed'],
              feedIntervalTurns: 300,
              forageConsumptionPerDay: 1,
              yields: [
                {
                  verb: 'shear',
                  itemId: 'wool',
                  intervalTurns: 400,
                  baseCount: 1,
                  requiresFed: true
                }
              ]
            },
            tags: ['animal'],
            description: 'Test lifecycle/husbandry livestock race.'
          }
        }
      }
    };

    const withPatchedCampaign: GameState = { ...arena.state, campaign: patchedCampaign as GameState['campaign'] };
    const [spawnedState, spawnedId] = spawnEntity(withPatchedCampaign, 'test_wool_ram', 7, 7);
    const hydrated = onDnD35eEntitySpawned(spawnedState, spawnedId);
    const lifecycle = getComponent(hydrated, spawnedId, ComponentType.LifeCycle) as
      | LifeCycleComponent
      | undefined;
    const husbandry = getComponent(hydrated, spawnedId, ComponentType.Husbandry) as
      | HusbandryComponent
      | undefined;
    expect(lifecycle?.stageTableId).toBe('test_ovine_stages');
    expect(husbandry?.speciesTag).toBe('sheep');
    expect(husbandry?.readyYieldByVerb['shear']).toBe(false);

    const campaignWithOverride = {
      ...patchedCampaign,
      entities: {
        ...patchedCampaign.entities,
        test_elder_ram: {
          ...patchedCampaign.entities.test_wool_ram,
          id: 'test_elder_ram',
          lifeCycle: {
            stageTableId: 'test_ovine_stages',
            initialStageId: 'adult',
            genderId: 'male'
          }
        }
      }
    };
    const [ovState, ovId] = spawnEntity(
      { ...arena.state, campaign: campaignWithOverride as GameState['campaign'] },
      'test_elder_ram',
      8,
      7
    );
    const ovLc = getComponent(ovState, ovId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
    expect(ovLc?.genderId).toBe('male');
  });

  test('6. Wave 222A audit remediations: AI forced_flee, invisibility sight break, retaliation multipliers, and living-world verb discovery', () => {
    const { state, playerId } = createLivingWorldSkillHero();
    const selfVerbs = getDnD35eValidVerbsForTarget(state, playerId, { type: 'self' });
    expect(selfVerbs).toContain(DND35E_LIVING_SKILL_VERB.DecipherScript);
    expect(selfVerbs).toContain(DND35E_LIVING_SKILL_VERB.ProfessionWork);
    expect(selfVerbs).toContain(DND35E_LIVING_SKILL_VERB.SurvivalForage);

    const [s1, goblinId] = spawnEntity(state, 'goblin', 6, 5);
    const entityVerbs = getDnD35eValidVerbsForTarget(s1, playerId, { type: 'entity', entityId: goblinId });
    expect(entityVerbs).toContain(DND35E_LIVING_SKILL_VERB.SleightOfHand);
    expect(entityVerbs).toContain(DND35E_LIVING_SKILL_VERB.Forgery);

    const goblinPosBefore = getComponent(s1, goblinId, ComponentType.Position) as PositionComponent;
    const fleeingState = applyStatusEffect(s1, goblinId, 'turned', 3);
    expect(resolveActorConditionSemantics(fleeingState, goblinId).causesForcedFlee).toBe(true);
    const aiRes = processAITurn(fleeingState, goblinId);
    expect(aiRes.intent?.type).toBe(IntentType.Move);
    if (aiRes.intent?.type === IntentType.Move) {
      expect(goblinPosBefore.x + aiRes.intent.dx).toBeGreaterThanOrEqual(goblinPosBefore.x);
    }

    let sightState = applyStatusEffect(s1, goblinId, 'watched_mark', 5, playerId, undefined, {
      sightAnchoredToEntityId: playerId,
      afterSightLostRounds: 1
    });
    sightState = applyStatusEffect(sightState, playerId, 'invisible', 5);
    expect(resolveActorConditionSemantics(sightState, playerId).grantsInvisibility).toBe(true);
    const tickedSight = processStatusEffectsTick(sightState, goblinId);
    const goblinStatuses = getComponent(tickedSight, goblinId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(goblinStatuses.activeEffects.some((e) => e.effectId === 'watched_mark')).toBe(false);

    const retRes = resolveRetaliationRiders({
      activeRiders: [
        {
          spellId: 'fire_shield',
          castId: 'cast_ret_1',
          casterLevel: 10,
          unit: {
            unitId: 'ret_fire',
            targetRole: 'caster',
            type: 'retaliation_rider',
            triggerCondition: 'melee_adjacent',
            dice: '10',
            damageType: 'fire',
            bypassesDr: true,
            maxUsesPerRound: 1
          }
        }
      ],
      defenderDoctrine: undefined,
      triggerType: 'melee',
      chebyshevDistanceTiles: 1,
      attackerName: 'Goblin',
      defenderName: 'Mage',
      attackerIncomingDamageMultipliers: [{ effectTagsAny: ['fire'], multiplier: 0.5 }],
      forcedDiceTotal: 10
    });
    expect(retRes.totalDamageToAttacker).toBe(5);
  });
});
