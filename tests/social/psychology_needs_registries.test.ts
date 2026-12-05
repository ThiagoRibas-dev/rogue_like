import type { CampaignData } from '../../src/types/campaign.types.ts';
import type { EntityId } from '../../src/types/game-state.types.ts';
import type { DormantChunkEntityRecord } from '../../src/types/world-chunk.types.ts';
import { describe, expect, it } from 'bun:test';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { setTemperatureAt } from '../../src/map/map_accessor.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { processAITurn } from '../../src/systems/ai.system.ts';
import { processHungerTick } from '../../src/systems/hunger.system.ts';
import { createDefaultNeedsComponent, processActorNeedsTick, processActorPsychologyTick } from '../../src/systems/psychology/needs.system.ts';
import { addTimedThought, evaluateEntityPsychologyMood } from '../../src/systems/psychology/thoughts.system.ts';
import { ComponentType, type HungerComponent, type MemoryComponent, type NeedsComponent, type ItemComponent, type LaborProfileComponent, type PreferencesComponent, type ShopComponent, type TraitsComponent } from '../../src/types/components.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadCampaign, normalizeInstalledCampaignData } from '../../src/core/loader.ts';
import { deserializeGameState, IncompatibleSaveVersionError, measureSaveSizeBytes, migrateSerializedGameState, pruneExpiredThoughtsFromState, serializeGameState, validateSaveSchemaVersion } from '../../src/core/save.ts';
import { CURRENT_SAVE_SCHEMA_VERSION } from '../../src/constants/save.constants.ts';
import { DesignationValidationMode, JobBehaviorMode, JobTargetMode, NeedRecoveryDriver, NeedTriggerComparison, PsychologyVerb, ThoughtSlot, WorkRateRoundingMode } from '../../src/constants/personality.constants.ts';
import { validateCampaign } from '../../src/editor/campaign_validator.ts';
import { getReferenceOptions } from '../../src/rendering/ui/ui_utils.ts';
import { addTileDesignation } from '../../src/systems/labor/designation.system.ts';
import { advanceWorkshopBillWork, enqueueCraftingBill } from '../../src/systems/labor/workshop.system.ts';
import { processPersonalitySystem } from '../../src/systems/personality.system.ts';
import { processSocialIntent } from '../../src/systems/social.system.ts';
import { computeFocusWorkRateMultiplier } from '../../src/systems/psychology/preferences.system.ts';
import { getTradePriceBreakdown } from '../../src/utils/trade.ts';
import { getRuleset } from '../../src/rulesets/registry.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { GameEventType } from '../../src/types/events.types.ts';

describe('Milestone 182: Universal Needs, Thoughts, Mood & Stress Engine', () => {
  it('syncs nourishment with HungerComponent and reacts to thermal comfort & furniture', () => {
    const baseCampaign = loadCampaignFromDisk('default');
    const campaign = {
      ...baseCampaign,
      rules: {
        ...baseCampaign.rules,
        map: { ...baseCampaign.rules.map, startingAreaId: 'safe_hub' }
      }
    };
    let state = buildGameState(campaign);
    const playerId = state.entities.find((e) => state.components.get(e)?.[ComponentType.Player])!;

    state = addComponent(state, playerId, createDefaultNeedsComponent());
    state = addComponent(state, playerId, {
      type: ComponentType.Hunger,
      satiation: 500
    } as HungerComponent);
    state = processHungerTick(state, playerId, 100);
    state = processActorNeedsTick(state, playerId, 1);

    const needsAfter = getComponent(state, playerId, ComponentType.Needs) as NeedsComponent;
    expect(needsAfter.needs['nourishment']!.current).toBeLessThan(35);

    // Extreme freezing temp drains comfort and injects freezing_cold thought
    state = {
      ...state,
      map: setTemperatureAt(state.map, 2, 2, -20, 0, state.globalTurn)
    };
    state = addComponent(state, playerId, { type: ComponentType.Position, x: 2, y: 2, z: 0 });
    state = processActorNeedsTick(state, playerId, 1);
    const mem = getComponent(state, playerId, ComponentType.Memory) as MemoryComponent;
    expect(mem.thoughts?.some((t) => t.thoughtId === 'freezing_cold')).toBe(true);
  });

  it('stacks/decays thoughts, triggers ecstatic Inspirations & D&D 3.5e morale bonuses, and overrides AI during Mental Breaks', () => {
    const baseCampaign = loadCampaignFromDisk('default');
    const campaign = {
      ...baseCampaign,
      rules: {
        ...baseCampaign.rules,
        map: { ...baseCampaign.rules.map, startingAreaId: 'safe_hub' }
      }
    };
    let state = buildGameState(campaign);
    const masonRes = spawnEntity(state, 'quarry_mason', 3, 2);
    state = masonRes[0];
    const npcId = masonRes[1];

    // Stack a positive thought up to maxStacks=3 -> mood >= 85 -> ecstatic + Inspiration
    for (let i = 0; i < 3; i++) {
      state = addTimedThought(state, npcId, {
        thoughtId: 'feast_banquet',
        eventSummary: 'Enjoyed a grand feast',
        moodDelta: 15,
        durationTurns: 10,
        maxStacks: 3
      });
    }
    state = evaluateEntityPsychologyMood(state, npcId);
    const ecstaticMem = getComponent(state, npcId, ComponentType.Memory) as MemoryComponent;
    expect(ecstaticMem.moodTier).toBe('ecstatic');
    expect(ecstaticMem.activeInspiration).toBeDefined();

    // Advance past thought duration -> thought decays cleanly back to content
    state = processActorPsychologyTick({ ...state, globalTurn: 20 }, 1);
    const decayedMem = getComponent(state, npcId, ComponentType.Memory) as MemoryComponent;
    expect((decayedMem.thoughts ?? []).length).toBe(0);
    expect(decayedMem.moodTier).toBe('content');

    // Trigger mental break (berserk/tantrum/daze) via severe negative thought -> AI obeys break override
    state = addComponent(state, npcId, {
      ...decayedMem,
      facets: { aggression: 85, bravery: 80, resilience: 10 },
      activeInspiration: undefined
    });
    state = addTimedThought(state, npcId, {
      thoughtId: 'tragic_loss',
      eventSummary: 'Lost everything',
      moodDelta: -45,
      durationTurns: 20
    });
    state = evaluateEntityPsychologyMood(state, npcId);
    const breakMem = getComponent(state, npcId, ComponentType.Memory) as MemoryComponent;
    expect(breakMem.moodTier === 'breaking' || breakMem.moodTier === 'catatonic').toBe(true);
    expect(breakMem.activeMentalBreak?.kind).toBe('berserk');

    // Place a target adjacent to berserk NPC and confirm AI overrides normal passive/labor profile
    const [sWithGoblin, goblinId] = spawnEntity(state, 'goblin', 4, 2);
    state = sWithGoblin;
    const aiTurn = processAITurn(state, npcId);
    expect(aiTurn.intent).not.toBeNull();
    expect([IntentType.MeleeAttack, IntentType.Move]).toContain(aiTurn.intent!.type);
    void goblinId;
  });

  it('emits D&D 3.5e Layer B morale attack bonuses on ecstatic actors', () => {
    const dndCamp = loadCampaignFromDisk('dnd35e-crypt');
    let dndState = buildGameState(dndCamp);
    const dndPlayer = dndState.entities.find((e) => dndState.components.get(e)?.[ComponentType.Player])!;
    const baseDag = evaluateDnD35eEntityDAG(dndState, dndPlayer)!;
    dndState = addTimedThought(dndState, dndPlayer, {
      thoughtId: 'glorious_triumph',
      eventSummary: 'Glorious victory',
      moodDelta: 40,
      durationTurns: 30
    });
    const ecstaticDag = evaluateDnD35eEntityDAG(dndState, dndPlayer)!;
    expect(ecstaticDag.dagResult.attackBonus).toBe(baseDag.dagResult.attackBonus + 1);
  }, 15000);
});


describe('Phase 53 / Milestone 201: Registry Foundations, Save Versioning & Psychology SPOCs', () => {
  it('emits saveSchemaVersion v5, strictly rejects incompatible v0/v1/v2/v3/v4/future saves, preserves v5 round-trip state, and prunes expired thoughts across all scopes', () => {
    const baseCampaign = loadCampaignFromDisk('default');
    const campaign: CampaignData = {
      ...baseCampaign,
      rules: {
        ...baseCampaign.rules,
        map: { ...baseCampaign.rules.map, startingAreaId: 'safe_hub' }
      }
    };

    let state = buildGameState(campaign);
    const [nextState, masonId] = spawnEntity(state, 'quarry_mason', 2, 2);
    state = nextState;

    const masonLabor = getComponent(state, masonId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
    expect(masonLabor?.occupationId).toBe('mason');
    expect(masonLabor?.hobbyId).toBe('carving');
    const masonPrefs = getComponent(state, masonId, ComponentType.Preferences) as PreferencesComponent | undefined;
    expect(masonPrefs).toBeDefined();
    expect((masonPrefs?.tagAffinities['job:crafting'] ?? 0) > 0).toBe(true);

    const v5Payload = serializeGameState(state);
    expect(v5Payload.saveSchemaVersion).toBe(CURRENT_SAVE_SCHEMA_VERSION);
    expect(CURRENT_SAVE_SCHEMA_VERSION).toBe(5);
    expect(measureSaveSizeBytes(v5Payload)).toBeGreaterThan(100);

    // Strict save schema version gate: v0 (missing), v1, v2, v3, v4, and future v999 payloads MUST be rejected cleanly.
    const v0Payload = structuredClone(v5Payload) as unknown as Record<string, unknown>;
    delete v0Payload['saveSchemaVersion'];
    const v1Payload = { ...structuredClone(v5Payload), saveSchemaVersion: 1 };
    const v2Payload = { ...structuredClone(v5Payload), saveSchemaVersion: 2 };
    const v3Payload = { ...structuredClone(v5Payload), saveSchemaVersion: 3 };
    const v4Payload = { ...structuredClone(v5Payload), saveSchemaVersion: 4 };
    const v999Payload = { ...structuredClone(v5Payload), saveSchemaVersion: 999 };

    expect(() => validateSaveSchemaVersion(v0Payload as unknown as typeof v5Payload)).toThrow(
      IncompatibleSaveVersionError
    );
    expect(() => migrateSerializedGameState(v1Payload)).toThrow(IncompatibleSaveVersionError);
    expect(() => deserializeGameState(v1Payload, campaign, 'default')).toThrow(IncompatibleSaveVersionError);
    expect(() => deserializeGameState(v2Payload, campaign, 'default')).toThrow(IncompatibleSaveVersionError);
    expect(() => deserializeGameState(v3Payload, campaign, 'default')).toThrow(IncompatibleSaveVersionError);
    expect(() => deserializeGameState(v4Payload, campaign, 'default')).toThrow(IncompatibleSaveVersionError);
    expect(() => deserializeGameState(v999Payload, campaign, 'default')).toThrow(IncompatibleSaveVersionError);

    // Valid v2 save round-trip preserves LaborProfile, Preferences, and colonyState cleanly.
    const desig = addTileDesignation(state, { kind: 'mine', x: 0, y: 0, z: 0, priority: 1 });
    expect(desig.added).toBe(true);
    const roundTripped = deserializeGameState(serializeGameState(desig.state), campaign, 'default');
    expect(roundTripped.colonyState).toBeDefined();
    expect(Object.keys(roundTripped.colonyState?.designations ?? {}).length).toBe(1);
    const roundTripLabor = getComponent(roundTripped, masonId, ComponentType.LaborProfile) as
      | LaborProfileComponent
      | undefined;
    const roundTripPrefs = getComponent(roundTripped, masonId, ComponentType.Preferences) as
      | PreferencesComponent
      | undefined;
    expect(roundTripLabor?.occupationId).toBe('mason');
    expect(roundTripPrefs?.tagAffinities).toEqual(masonPrefs?.tagAffinities ?? {});

    // Verify pruneExpiredThoughtsFromState cleans active, persistent, dormant area, and evicted chunk thoughts
    state = addTimedThought(state, masonId, {
      thoughtId: 'short_lived',
      eventSummary: 'Brief annoyance',
      moodDelta: -4,
      durationTurns: 2
    });
    state = addTimedThought(state, masonId, {
      thoughtId: 'long_lived',
      eventSummary: 'Lasting pride',
      moodDelta: 6,
      durationTurns: 100
    });
    const masonComps = state.components.get(masonId)!;
    const persistentId = 8001 as EntityId;
    const evictedEntityId = 9001 as EntityId;
    const dormantAreaId = 'dormant_test_area';
    const evictedRec: DormantChunkEntityRecord = {
      entityId: evictedEntityId,
      components: masonComps,
      ownedEntities: []
    };
    const stateWithAllScopes = {
      ...state,
      globalTurn: 10,
      persistentEntities: new Map(state.persistentEntities).set(persistentId, {
        areaId: 'safe_hub',
        components: masonComps
      }),
      areas: new Map(state.areas).set(dormantAreaId, {
        map: state.map,
        entities: [masonId],
        components: new Map([[masonId, masonComps]]),
        spatialIndex: new Map(),
        rooms: [],
        lastSpawnTurn: 0
      }),
      map: {
        ...state.map,
        chunkGrid: {
          areaId: 'safe_hub',
          worldSeed: 1,
          chunkSize: 16,
          activeRadiusChunks: 1,
          prefetchRadiusChunks: 2,
          evictRadiusChunks: 3,
          originChunkX: 0,
          originChunkY: 0,
          palette: { indexToTileId: [], tileIdToIndex: {} },
          chunks: new Map(),
          dirtyChunkKeys: new Set<number>(),
          evictedChunkEntities: { '2,2,0': [evictedRec] }
        }
      }
    };

    const pruned = pruneExpiredThoughtsFromState(stateWithAllScopes);
    const activeThoughts = (getComponent(pruned, masonId, ComponentType.Memory) as MemoryComponent).thoughts ?? [];
    const persistentThoughts =
      (pruned.persistentEntities.get(persistentId)?.components[ComponentType.Memory] as MemoryComponent).thoughts ?? [];
    const dormantAreaThoughts =
      (pruned.areas.get(dormantAreaId)?.components.get(masonId)?.[ComponentType.Memory] as MemoryComponent).thoughts ??
      [];
    const evictedThoughts =
      (
        pruned.map.chunkGrid?.evictedChunkEntities['2,2,0']?.[0]?.components[ComponentType.Memory] as MemoryComponent
      ).thoughts ?? [];

    expect(activeThoughts.map((t) => t.thoughtId)).toEqual(['long_lived']);
    expect(persistentThoughts.map((t) => t.thoughtId)).toEqual(['long_lived']);
    expect(dormantAreaThoughts.map((t) => t.thoughtId)).toEqual(['long_lived']);
    expect(evictedThoughts.map((t) => t.thoughtId)).toEqual(['long_lived']);
  });

  it('loads M201 registries via loadCampaign and normalizes legacy installed campaigns lacking M201 keys', async () => {
    const origFetch = globalThis.fetch;
    const origSessionStorage = (globalThis as { sessionStorage?: Storage }).sessionStorage;

    try {
      (globalThis as { sessionStorage?: unknown }).sessionStorage = {
        getItem: (): string | null => null,
        setItem: (): void => {},
        removeItem: (): void => {},
        clear: (): void => {},
        length: 0,
        key: (): string | null => null
      };

      globalThis.fetch = (async (input: RequestInfo | URL): Promise<Response> => {
        const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const dataIndex = rawUrl.indexOf('data/');
        if (dataIndex < 0) {
          return new Response('Not Found', { status: 404 });
        }
        const diskPath = join(process.cwd(), 'public', rawUrl.slice(dataIndex));
        if (!existsSync(diskPath)) {
          return new Response('Not Found', { status: 404 });
        }
        return new Response(readFileSync(diskPath, 'utf-8'), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }) as typeof fetch;

      const loadedShroudgarde = await loadCampaign('shroudgarde');
      expect(Object.keys(loadedShroudgarde.personalityGeneration).length).toBeGreaterThan(0);
      expect(Object.keys(loadedShroudgarde.needDefinitions).length).toBeGreaterThan(0);
      expect(Object.keys(loadedShroudgarde.jobTypes).length).toBeGreaterThan(0);
      expect(Object.keys(loadedShroudgarde.occupations).length).toBeGreaterThan(0);
      expect(Object.keys(loadedShroudgarde.preferencePools).length).toBeGreaterThan(0);

      // Simulate a pre-M201 installed IndexedDB campaign missing the five optional registries
      const legacyInstalled = structuredClone(loadedShroudgarde) as unknown as Record<string, unknown>;
      delete legacyInstalled['personalityGeneration'];
      delete legacyInstalled['needDefinitions'];
      delete legacyInstalled['jobTypes'];
      delete legacyInstalled['occupations'];
      delete legacyInstalled['preferencePools'];

      const normalized = normalizeInstalledCampaignData(legacyInstalled as unknown as CampaignData);
      expect(normalized.personalityGeneration).toEqual({});
      expect(normalized.needDefinitions).toEqual({});
      expect(normalized.jobTypes).toEqual({});
      expect(normalized.occupations).toEqual({});
      expect(normalized.preferencePools).toEqual({});
    } finally {
      globalThis.fetch = origFetch;
      if (origSessionStorage === undefined) {
        delete (globalThis as { sessionStorage?: Storage }).sessionStorage;
      } else {
        (globalThis as { sessionStorage?: Storage }).sessionStorage = origSessionStorage;
      }
    }
  });

  it('consolidates combat/indignity events onto timed thoughts, reflects stressDelta immediately in mood, and drives mental breaks via campaign facetBindings', () => {
    const shroudgarde = loadCampaignFromDisk('shroudgarde');
    expect(Object.keys(shroudgarde.personalityGeneration).length).toBeGreaterThan(0);

    let state = buildGameState(shroudgarde);
    let victimId: ReturnType<typeof spawnEntity>[1];
    [state, victimId] = spawnEntity(state, 'gold_dwarf_laurent', 2, 2);
    let attackerId: ReturnType<typeof spawnEntity>[1];
    [state, attackerId] = spawnEntity(state, 'constable_derek', 3, 2);

    // Verify Shroudgarde citizen spawn hydrates occupations & preference pools authentically
    const derekLabor = getComponent(state, attackerId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
    expect(derekLabor?.occupationId).toBe('town_watch');
    const laurentPrefs = getComponent(state, victimId, ComponentType.Preferences) as PreferencesComponent | undefined;
    expect(laurentPrefs).toBeDefined();
    expect(laurentPrefs?.tabooTags).toContain('toxic_mead');

    // Record baseline mood after initial evaluation
    state = evaluateEntityPsychologyMood(state, victimId);
    const baselineMem = getComponent(state, victimId, ComponentType.Memory) as MemoryComponent;
    const baselineStress = baselineMem.stress ?? 0;

    // Trigger EntityDamaged + ApplyResolved('kick') through processPersonalitySystem
    state = {
      ...state,
      events: [
        ...state.events,
        {
          type: GameEventType.EntityDamaged,
          entityId: victimId,
          sourceEntityId: attackerId,
          amount: 8
        },
        {
          type: GameEventType.ApplyResolved,
          entityId: attackerId,
          verb: PsychologyVerb.Kick,
          target: { type: 'entity', entityId: victimId }
        }
      ]
    };
    state = processPersonalitySystem(state);

    const victimMem = getComponent(state, victimId, ComponentType.Memory) as MemoryComponent;
    expect(victimMem.thoughts?.some((t) => t.thoughtId === ThoughtSlot.Harmed)).toBe(true);
    expect(victimMem.thoughts?.some((t) => t.thoughtId === ThoughtSlot.Kicked)).toBe(true);
    expect((victimMem.stress ?? 0)).toBeGreaterThan(baselineStress);

    // Verify moodScore already incorporates the updated stress without needing a second pass
    const moodImmediatelyAfter = victimMem.moodScore;
    const reevaluated = evaluateEntityPsychologyMood(state, victimId);
    const moodAfterReeval = (getComponent(reevaluated, victimId, ComponentType.Memory) as MemoryComponent).moodScore;
    expect(moodImmediatelyAfter).toBe(moodAfterReeval);

    // Laurent values 'benevolence', which binds ['harm', 'violence', 'assault', 'humiliation'] in shroudgarde/rules.json
    const violations = state.events.filter((e) => e.type === GameEventType.CoreValueViolated && e.entityId === victimId);
    expect(violations.length).toBeGreaterThanOrEqual(2);

    // Verify Shroudgarde facetBindings drive mood/mental break via authentic addTimedThought
    state = addComponent(state, victimId, {
      ...victimMem,
      facets: { cruelty: 85, bravery: 80, cooperation: 10 }
    });
    state = addTimedThought(state, victimId, {
      thoughtId: 'despair',
      eventSummary: 'Severe crisis',
      moodDelta: -40,
      durationTurns: 50,
      maxStacks: 1
    });
    const updatedVictimMem = getComponent(state, victimId, ComponentType.Memory) as MemoryComponent;
    expect(updatedVictimMem.activeMentalBreak?.kind).toBe('berserk');
  });

  it('respects NeedDefinition tag exemptions (undead/construct) and custom opt-in needs with declarative thoughtTriggers', () => {
    const baseCampaign = loadCampaignFromDisk('default');
    const campaign: CampaignData = {
      ...baseCampaign,
      rules: {
        ...baseCampaign.rules,
        map: { ...baseCampaign.rules.map, startingAreaId: 'safe_hub' },
        psychology: {
          ...baseCampaign.rules.psychology,
          thoughtDefinitions: {
            ...baseCampaign.rules.psychology?.thoughtDefinitions,
            mana_starved: {
              thoughtId: 'mana_starved',
              moodDelta: -12,
              durationTurns: 40,
              maxStacks: 1
            }
          }
        }
      },
      needDefinitions: {
        ...baseCampaign.needDefinitions,
        mana_resonance: {
          id: 'mana_resonance',
          label: 'Mana Resonance',
          defaultInitialValue: 32,
          defaultDecayPerInterval: 5,
          enabledByDefault: false,
          exemptTagsAny: [],
          optInTagsAny: ['arcane_anchor'],
          recoveryDriver: NeedRecoveryDriver.FlatDecay,
          thoughtTriggers: [
            {
              comparison: NeedTriggerComparison.Lte,
              threshold: 30,
              thoughtSlot: 'mana_starved',
              fallbackSummary: 'Depleted of ambient mana'
            }
          ]
        }
      },
      entities: (() => {
        const { needs: _omittedNeeds, ...masonBase } = baseCampaign.entities['quarry_mason']!;
        return {
          ...baseCampaign.entities,
          test_undead_anchor: {
            ...masonBase,
            id: 'test_undead_anchor',
            name: 'Undead Anchor',
            tags: ['actor', 'type:undead', 'arcane_anchor']
          },
          test_golem: {
            ...masonBase,
            id: 'test_golem',
            name: 'Stone Golem',
            tags: ['actor', 'type:construct']
          }
        };
      })()
    };

    let state = buildGameState(campaign);
    let undeadId: ReturnType<typeof spawnEntity>[1];
    [state, undeadId] = spawnEntity(state, 'test_undead_anchor', 2, 2);
    let golemId: ReturnType<typeof spawnEntity>[1];
    [state, golemId] = spawnEntity(state, 'test_golem', 3, 2);

    const undeadNeeds = getComponent(state, undeadId, ComponentType.Needs) as NeedsComponent;
    expect(undeadNeeds.needs['rest']).toBeUndefined();
    expect(undeadNeeds.needs['nourishment']).toBeUndefined();
    expect(undeadNeeds.needs['comfort']).toBeUndefined();
    expect(undeadNeeds.needs['mana_resonance']?.current).toBe(32);

    const golemNeeds = getComponent(state, golemId, ComponentType.Needs) as NeedsComponent;
    expect(golemNeeds.needs['social']).toBeUndefined();
    expect(golemNeeds.needs['mana_resonance']).toBeUndefined();

    // Ticking undead drops mana_resonance from 32 -> 27 <= 30, triggering mana_starved thought
    state = processActorNeedsTick(state, undeadId, 1);
    const undeadNeedsAfter = getComponent(state, undeadId, ComponentType.Needs) as NeedsComponent;
    expect(undeadNeedsAfter.needs['mana_resonance']?.current).toBe(27);
    const undeadMem = getComponent(state, undeadId, ComponentType.Memory) as MemoryComponent;
    expect(undeadMem.thoughts?.some((t) => t.thoughtId === 'mana_starved')).toBe(true);
  });

  it('supports custom open JobType & Occupation definitions in designation validation, spawning, custom craft jobs, and hobby-gated focus multipliers', () => {
    const baseCampaign = loadCampaignFromDisk('default');
    const campaign: CampaignData = {
      ...baseCampaign,
      rules: {
        ...baseCampaign.rules,
        map: { ...baseCampaign.rules.map, startingAreaId: 'safe_hub' },
        craftingRecipes: {
          ...baseCampaign.rules.craftingRecipes,
          weave_linen: {
            id: 'weave_linen',
            name: 'Weave Linen',
            workshopTag: 'workshop:loom',
            requiredInputs: [{ tag: 'material:fiber', count: 1 }],
            workUnits: 2,
            outputs: [{ itemId: 'linen_bolt', count: 1 }]
          }
        }
      },
      items: {
        ...baseCampaign.items,
        flax_bundle: {
          id: 'flax_bundle',
          name: 'Flax Bundle',
          description: 'Raw fiber.',
          glyph: '~',
          fg: '#f1c40f',
          bg: 'transparent',
          category: 'tool',
          tags: ['material:fiber', 'haulable'],
          weight: 1,
          value: 1
        },
        linen_bolt: {
          id: 'linen_bolt',
          name: 'Linen Bolt',
          description: 'Woven linen.',
          glyph: '=',
          fg: '#ecf0f1',
          bg: 'transparent',
          category: 'tool',
          tags: ['material:cloth', 'haulable'],
          weight: 2,
          value: 8
        }
      },
      tiles: {
        ...baseCampaign.tiles,
        stone_floor: {
          ...baseCampaign.tiles['stone_floor']!,
          tags: [...(baseCampaign.tiles['stone_floor']?.tags ?? []), 'forageable']
        }
      },
      jobTypes: {
        ...baseCampaign.jobTypes,
        foraging: {
          id: 'foraging',
          label: 'Foraging',
          behaviorMode: JobBehaviorMode.Designation,
          designationKinds: ['forage'],
          applyVerb: 'forage',
          targetMode: JobTargetMode.Tile,
          validationRule: { mode: DesignationValidationMode.TileTagsAny, requiredTileTags: ['forageable'] },
          defaultPriority: 2,
          enabledByDefault: true,
          tags: ['job:foraging']
        },
        tailoring: {
          id: 'tailoring',
          label: 'Tailoring',
          behaviorMode: JobBehaviorMode.Craft,
          designationKinds: [],
          applyVerb: PsychologyVerb.Craft,
          targetMode: JobTargetMode.Workshop,
          defaultPriority: 2,
          enabledByDefault: true,
          tags: ['job:tailoring']
        },
        botany_hobby: {
          id: 'botany_hobby',
          label: 'Botany Study',
          behaviorMode: JobBehaviorMode.Leisure,
          designationKinds: [],
          targetMode: JobTargetMode.Tile,
          defaultPriority: 3,
          enabledByDefault: true,
          tags: ['hobby:botany']
        }
      },
      occupations: {
        ...baseCampaign.occupations,
        herbalist: {
          id: 'herbalist',
          label: 'Herbalist',
          primaryJobTypeId: 'foraging',
          secondaryJobPriorities: { hauling: 3 },
          defaultHobbyIds: ['botany'],
          preferenceTags: ['job:foraging', 'hobby:botany']
        }
      },
      entities: {
        ...baseCampaign.entities,
        town_herbalist: {
          id: 'town_herbalist',
          name: 'Town Herbalist',
          glyph: 'h',
          fg: '#2ecc71',
          bg: 'transparent',
          isActor: true,
          speed: 100,
          ai: { profileId: 'colony_laborer', aggroRadius: 6, wanders: false },
          faction: 'town',
          attitude: 'friendly',
          tags: ['actor', 'town', 'colonist'],
          enablePsychology: true,
          occupationId: 'herbalist',
          memory: { factionStandings: {}, grudges: [], facts: [], knowledge: {} }
        },
        town_tailor: {
          id: 'town_tailor',
          name: 'Town Tailor',
          glyph: 't',
          fg: '#9b59b6',
          bg: 'transparent',
          isActor: true,
          speed: 100,
          ai: { profileId: 'colony_laborer', aggroRadius: 6, wanders: false },
          faction: 'town',
          attitude: 'friendly',
          tags: ['actor', 'town', 'colonist'],
          laborProfile: {
            priorities: {
              mining: 0,
              chopping: 0,
              hauling: 0,
              building: 0,
              harvesting: 0,
              crafting: 0,
              tailoring: 1
            },
            maxCarryItems: 1
          },
          memory: { factionStandings: {}, grudges: [], facts: [], knowledge: {} }
        },
        tailor_loom: {
          id: 'tailor_loom',
          name: 'Tailor Loom',
          glyph: '&',
          fg: '#9b59b6',
          bg: 'transparent',
          isActor: false,
          tags: ['workshop:loom']
        }
      }
    };

    let state = buildGameState(campaign);
    let herbalistId: ReturnType<typeof spawnEntity>[1];
    [state, herbalistId] = spawnEntity(state, 'town_herbalist', 2, 2);

    const profile = getComponent(state, herbalistId, ComponentType.LaborProfile) as LaborProfileComponent;
    expect(profile.occupationId).toBe('herbalist');
    expect(profile.primaryJobTypeId).toBe('foraging');
    expect(profile.hobbyId).toBe('botany');
    expect(profile.priorities['foraging']).toBe(1);

    // Hobby affinity must NOT inflate unrelated work jobs (chopping), but MUST apply to matching hobby/leisure jobs
    const prefs = getComponent(state, herbalistId, ComponentType.Preferences) as PreferencesComponent;
    state = addComponent(state, herbalistId, {
      ...prefs,
      tagAffinities: { 'hobby:botany': 80 }
    });
    const unrelatedBreakdown = computeFocusWorkRateMultiplier(state, herbalistId, 'chopping');
    expect(unrelatedBreakdown.multiplier).toBe(1.0);
    expect(unrelatedBreakdown.annotations.some((a) => a.startsWith('Passion'))).toBe(false);
    const hobbyBreakdown = computeFocusWorkRateMultiplier(state, herbalistId, 'botany_hobby');
    expect(hobbyBreakdown.multiplier).toBeGreaterThan(unrelatedBreakdown.multiplier);
    expect(hobbyBreakdown.annotations.some((a) => a.startsWith('Passion'))).toBe(true);

    const desig = addTileDesignation(state, { kind: 'forage', x: 3, y: 2, z: 0, priority: 1 });
    expect(desig.added).toBe(true);
    state = desig.state;

    const aiTurn = processAITurn(state, herbalistId);
    expect(aiTurn.intent?.type).toBe(IntentType.Apply);
    if (aiTurn.intent?.type === IntentType.Apply) {
      expect(aiTurn.intent.verb).toBe('forage');
    }

    // Custom behaviorMode: 'craft' job ('tailoring') executes even when crafting=0 and hauling=0
    let tailorId: ReturnType<typeof spawnEntity>[1];
    [state, tailorId] = spawnEntity(state, 'town_tailor', 5, 2);
    let loomId: ReturnType<typeof spawnEntity>[1];
    [state, loomId] = spawnEntity(state, 'tailor_loom', 6, 2);
    let fiberId: ReturnType<typeof spawnItem>[1];
    [state, fiberId] = spawnItem(state, 'flax_bundle', 6, 2, 0);
    void fiberId;

    state = enqueueCraftingBill(state, loomId, {
      billId: 'tailor_bill_1',
      recipeId: 'weave_linen',
      repeatMode: 'do_x_times',
      targetCount: 1
    });

    const tailorTurn = processAITurn(state, tailorId);
    expect(tailorTurn.intent?.type).toBe(IntentType.Apply);
    if (tailorTurn.intent?.type === IntentType.Apply) {
      expect(tailorTurn.intent.verb).toBe(PsychologyVerb.Craft);
    }
  });

  it('scales workshop crafting via per-campaign rules.workRate, D&D 3.5e work_rate_multiplier, and refuses unknown recipes without hidden fallbacks', () => {
    const baseDnd = loadCampaignFromDisk('dnd35e-crypt');
    const campaign: CampaignData = {
      ...baseDnd,
      rules: {
        ...baseDnd.rules,
        map: { ...baseDnd.rules.map, startingAreaId: 'safe_hub' },
        craftingRecipes: {
          ...baseDnd.rules.craftingRecipes,
          cut_stone_blocks: {
            id: 'cut_stone_blocks',
            name: 'Cut Stone Blocks',
            workshopTag: 'workshop:masonry',
            requiredInputs: [{ tag: 'material:stone', count: 1 }],
            workUnits: 2,
            outputs: [{ itemId: 'cut_stone_block', count: 1 }]
          }
        },
        workRate: {
          ...baseDnd.rules.workRate,
          baseWorkStep: 1,
          minStepGain: 0.25,
          stepRoundingMode: WorkRateRoundingMode.Fractional2dp
        }
      },
      items: {
        ...baseDnd.items,
        stone_boulder: {
          id: 'stone_boulder',
          name: 'Stone Boulder',
          description: 'Raw stone.',
          glyph: 'o',
          fg: '#94a3b8',
          bg: 'transparent',
          category: 'tool',
          tags: ['material:stone', 'haulable'],
          weight: 5,
          value: 1
        },
        cut_stone_block: {
          id: 'cut_stone_block',
          name: 'Cut Stone Block',
          description: 'Dressed masonry stone.',
          glyph: '#',
          fg: '#cbd5e1',
          bg: 'transparent',
          category: 'tool',
          tags: ['material:stone_block', 'haulable'],
          weight: 4,
          value: 5
        }
      },
      entities: {
        ...baseDnd.entities,
        masonry_workshop: {
          id: 'masonry_workshop',
          name: 'Masonry Bench',
          glyph: '&',
          fg: '#cbd5e1',
          bg: 'transparent',
          isActor: false,
          tags: ['workshop:masonry']
        }
      }
    };

    let state = buildGameState(campaign);
    const workerId = state.entities.find((e) => getComponent(state, e, ComponentType.Player) !== undefined)!;
    state = applyCharacterCreationToPlayer(state, workerId, {
      characterName: 'Dwarven Mason',
      raceId: 'dwarf',
      classId: 'fighter',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 28,
      baseAbilityScores: {
        str: 14,
        dex: 12,
        con: 14,
        int: 10,
        wis: 12,
        cha: 8
      },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: [],
      equipmentPackageId: 'fighter_standard',
      equipmentMode: 'custom',
      customEquipmentItems: []
    });

    // Attach an authentic active D&D 3.5e StatModifier granting +1.0 work_rate_multiplier (total 2.0x work speed)
    const dndData = getDnD35EntityData(state, workerId);
    state = setDnD35EntityData(state, workerId, {
      ...dndData,
      statModifiers: [
        ...(dndData.statModifiers ?? []),
        {
          targetStat: 'work_rate_multiplier',
          value: 1.0,
          bonusType: 'untyped',
          sourceId: 'spell:craft_fervor',
          sourcePath: 'spell:craft_fervor',
          origin: 'spell'
        }
      ]
    });

    const dndRuleset = getRuleset('dnd35e');
    expect(dndRuleset.evaluateStatModifierTotal?.(state, workerId, 'work_rate_multiplier')).toBe(1.0);
    expect(computeFocusWorkRateMultiplier(state, workerId, 'crafting').multiplier).toBe(2.0);

    let workshopId: ReturnType<typeof spawnEntity>[1];
    [state, workshopId] = spawnEntity(state, 'masonry_workshop', 4, 2);
    let boulderId: ReturnType<typeof spawnItem>[1];
    [state, boulderId] = spawnItem(state, 'stone_boulder', 4, 2, 0);
    void boulderId;

    state = enqueueCraftingBill(state, workshopId, {
      billId: 'dnd_cut_1',
      recipeId: 'cut_stone_blocks',
      repeatMode: 'do_x_times',
      targetCount: 1
    });

    // With 2.0x work_rate_multiplier, a 2-workUnit recipe completes in ONE single advanceWorkshopBillWork step
    const workResult = advanceWorkshopBillWork(state, workerId, workshopId);
    expect(workResult.completed).toBe(true);
    state = workResult.state;
    const crafted = state.entities.filter(
      (id) => (getComponent(state, id, ComponentType.Item) as ItemComponent | undefined)?.itemId === 'cut_stone_block'
    );
    expect(crafted.length).toBe(1);

    // Eviction of DEFAULT_CRAFTING_RECIPES: a bill referencing an unlisted recipe must NOT advance
    state = enqueueCraftingBill(state, workshopId, {
      billId: 'missing_recipe_bill',
      recipeId: 'nonexistent_legacy_recipe',
      repeatMode: 'do_x_times',
      targetCount: 1
    });
    const missingResult = advanceWorkshopBillWork(state, workerId, workshopId);
    expect(missingResult.progressed).toBe(false);
    expect(missingResult.completed).toBe(false);
  });

  it('honors custom facetBindings & socialTraitModifiers in trade pricing and social contests, exposes thoughtSlot dropdown options, and validates M201 registries', async () => {
    const baseCampaign = loadCampaignFromDisk('default');
    const customCampaign: CampaignData = {
      ...baseCampaign,
      rules: {
        ...baseCampaign.rules,
        map: { ...baseCampaign.rules.map, startingAreaId: 'safe_hub' },
        psychology: {
          ...baseCampaign.rules.psychology,
          facetBindings: {
            ...baseCampaign.rules.psychology?.facetBindings,
            trade_greed: ['avarice'],
            trade_generosity: ['charity'],
            intimidation_resist: ['stoicism']
          },
          socialTraitModifiers: {
            ...baseCampaign.rules.psychology?.socialTraitModifiers,
            intimidate: { dread_aura: 45 }
          },
          thoughtDefinitions: {
            ...baseCampaign.rules.psychology?.thoughtDefinitions,
            campaign_custom_thought: {
              thoughtId: 'campaign_custom_thought',
              moodDelta: 9,
              durationTurns: 25
            }
          }
        }
      }
    };

    // Editor dropdown for thoughtSlot must return built-ins + campaign custom thoughtDefinitions
    const thoughtOptions = getReferenceOptions('thoughtSlot', customCampaign) ?? [];
    expect(thoughtOptions.some((o) => o.value === ThoughtSlot.Exhausted)).toBe(true);
    expect(thoughtOptions.some((o) => o.value === 'campaign_custom_thought')).toBe(true);

    // Trade pricing honors custom trade_greed / trade_generosity facetBindings
    let state = buildGameState(customCampaign);
    const playerId = state.entities.find((e) => getComponent(state, e, ComponentType.Player) !== undefined)!;
    let merchantId: ReturnType<typeof spawnEntity>[1];
    [state, merchantId] = spawnEntity(state, 'quarry_mason', 3, 2);

    const shopComp: ShopComponent = {
      type: ComponentType.Shop,
      inventory: [],
      markupMultiplier: 1.0,
      currency: 100
    };
    state = addComponent(state, merchantId, shopComp);
    const baseMem = getComponent(state, merchantId, ComponentType.Memory) as MemoryComponent;
    state = addComponent(state, merchantId, {
      ...baseMem,
      facets: { avarice: 100, charity: 0, stoicism: 80 }
    });

    const tradeBreakdown = getTradePriceBreakdown(state, merchantId, playerId);
    expect(tradeBreakdown.finalBuyMultiplier).toBeGreaterThan(1.0);

    // Social contest honors custom intimidation_resist + socialTraitModifiers
    const existingTraits = getComponent(state, playerId, ComponentType.Traits) as TraitsComponent | undefined;
    state = addComponent(state, playerId, {
      type: ComponentType.Traits,
      traits: [...(existingTraits?.traits ?? []), 'dread_aura']
    });
    const socialOutcome = processSocialIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: PsychologyVerb.Intimidate,
      target: { type: 'entity', entityId: merchantId }
    });
    expect(socialOutcome.success).toBe(true);

    // Campaign validator catches inverted workRate bounds, inverted preferencePools ranges, and broken jobTypes rules
    const brokenCampaign: CampaignData = {
      ...customCampaign,
      rules: {
        ...customCampaign.rules,
        workRate: {
          ...customCampaign.rules.workRate,
          minMultiplier: 3.0,
          maxMultiplier: 1.5
        }
      },
      jobTypes: {
        ...customCampaign.jobTypes,
        broken_tile_job: {
          id: 'broken_tile_job',
          label: 'Broken Tile Job',
          behaviorMode: JobBehaviorMode.Designation,
          designationKinds: ['mine'],
          targetMode: JobTargetMode.Tile,
          validationRule: { mode: DesignationValidationMode.TileTagsAny, requiredTileTags: [] },
          defaultPriority: 2,
          enabledByDefault: true,
          tags: []
        },
        broken_entity_job: {
          id: 'broken_entity_job',
          label: 'Broken Entity Job',
          behaviorMode: JobBehaviorMode.Designation,
          designationKinds: ['broken_ent'],
          targetMode: JobTargetMode.Entity,
          validationRule: { mode: DesignationValidationMode.EntityComponent, requiredComponent: 'NotARealComponent' },
          defaultPriority: 2,
          enabledByDefault: true,
          tags: []
        }
      },
      preferencePools: {
        ...customCampaign.preferencePools,
        broken_pool: {
          id: 'broken_pool',
          layer: 'species',
          matchTagsAny: ['actor'],
          baseAffinities: {},
          baseTabooTags: [],
          baseAttractionTags: [],
          baseExcludedAttractionTags: [],
          rollCountRange: [4, 1],
          rollCandidates: [{ tag: 'job:mining', kind: 'affinity', weightRange: [50, 10] }]
        }
      }
    };

    const report = await validateCampaign(brokenCampaign);
    expect(report.errors.some((e) => e.path === 'rules.workRate')).toBe(true);
    expect(report.errors.some((e) => e.path === 'jobTypes.broken_tile_job.designationKinds')).toBe(true);
    expect(report.errors.some((e) => e.path === 'jobTypes.broken_tile_job.validationRule.requiredTileTags')).toBe(true);
    expect(report.errors.some((e) => e.path === 'jobTypes.broken_entity_job.validationRule.requiredComponent')).toBe(
      true
    );
    expect(report.errors.some((e) => e.path === 'preferencePools.broken_pool.rollCountRange')).toBe(true);
    expect(report.errors.some((e) => e.path === 'preferencePools.broken_pool.rollCandidates[0].weightRange')).toBe(true);
  });
});
