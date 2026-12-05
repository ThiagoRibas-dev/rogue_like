import { describe, expect, test } from 'bun:test';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import {
  CAMPAIGN_FEATURE_LABELS,
  CAMPAIGN_FEATURE_ORDER,
  DemotionBlockReason,
  MAX_DEMOTED_DELTAS_PER_SITE
} from '../../src/constants/macro_world.constants.ts';
import { MAX_SAVE_SIZE_BYTES } from '../../src/constants/save.constants.ts';
import { addComponent, getComponent, getPlayerEntityId, removeComponent } from '../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { PresentationDomain } from '../../src/core/presentation_queue.ts';
import { initRNG, rng } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { validateCampaign } from '../../src/editor/campaign_validator.ts';
import { uiStore } from '../../src/rendering/ui/core/ui_store.ts';
import { CampaignSelectModal } from '../../src/rendering/ui/menus/CampaignSelectModal.tsx';
import { processDeathSystem } from '../../src/systems/death.system.ts';
import { generateLegendsWorldSync, seedGameStateFromLegends } from '../../src/systems/macro/legends_simulator.ts';
import { summarizeCohortsPopulation } from '../../src/systems/macro/macro_demographics.ts';
import {
  advanceMacroWorldTicks,
  applyMacroTickBatchToGameState
} from '../../src/systems/macro/macro_world.system.ts';
import {
  demoteEntityToCohort,
  evaluateDemotionEligibility,
  materializeSiteCohortResidents,
  promoteCohortMemberToEntity
} from '../../src/systems/macro/population_bridge.ts';
import { buildLegendsInputWithRuleset, buildMacroSimContextWithRuleset } from '../../src/systems/macro/settlement_registry.ts';
import { processChangeAreaIntent } from '../../src/systems/map.system.ts';
import { updateStreamingWorldWindow } from '../../src/systems/map/chunk_streaming.ts';
import { createHousehold } from '../../src/systems/social/household.system.ts';
import { addOpinionModifier, addOrUpdateSocialBond } from '../../src/systems/social/social_graph.system.ts';
import { advanceWorldTimeBulk } from '../../src/systems/world_time_skip.ts';
import { GameEventType } from '../../src/types/events.types.ts';
import {
  ComponentType,
  type ChronicleComponent,
  type CohortOriginComponent,
  type IdentityComponent,
  type InventoryComponent,
  type LaborProfileComponent,
  type LifeCycleComponent,
  type PreferencesComponent,
  type QuestLogComponent,
  type ScheduleComponent,
  type SocialGraphComponent,
  type TemplateComponent
} from '../../src/types/components.types.ts';
import { type EntityId, type GameState, UIMode } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function startLiveShroudgardeWorld(seed: number): {
  readonly state: GameState;
  readonly playerId: EntityId;
  readonly siteId: string;
} {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('shroudgarde');
  const bootCampaign = {
    ...campaign,
    rules: {
      ...campaign.rules,
      map: { ...campaign.rules.map, startingAreaId: 'shroudgarde_gate' }
    }
  };
  const base = buildGameState(bootCampaign, seed);
  const legendsInput = buildLegendsInputWithRuleset(campaign, seed);
  const macro = generateLegendsWorldSync({
    ...legendsInput,
    width: 24,
    height: 24,
    historyYears: 40,
    siteCount: 8
  });
  let state = seedGameStateFromLegends(base, macro);
  const siteId = campaign.rules.macroWorld?.areaSiteBindings?.['shroudgarde_courtyard'] ?? 'site_1';
  const playerId = getPlayerEntityId(state)!;
  const enterRes = processChangeAreaIntent(state, {
    type: IntentType.ChangeArea,
    entityId: playerId,
    targetAreaId: 'shroudgarde_courtyard',
    targetX: 10,
    targetY: 8
  });
  expect(enterRes.success).toBe(true);
  state = enterRes.state;
  return { state, playerId, siteId };
}

function findFirstAdultCohortId(state: Readonly<GameState>, siteId: string): string {
  const site = state.macroWorld?.sites[siteId];
  expect(site).toBeDefined();
  const adultCohort = site!.cohorts?.find((c) => c.count > 0 && c.stageId !== 'juvenile' && c.stageId !== 'child');
  expect(adultCohort).toBeDefined();
  return adultCohort!.id;
}

describe('Phase 59 Milestone 215: Population Bridge (Ring-2 ↔ Ring-3) & Shroudgarde Classic Showcase', () => {
  test('Promote -> mutate scars/social -> Area Demote -> Time Skip -> Re-Promote preserves identity, birthTurn, scars, memories, and isolates global RNG', () => {
    const { state: initialState, playerId, siteId } = startLiveShroudgardeWorld(21501);
    const cohortId = findFirstAdultCohortId(initialState, siteId);
    const initialCount = initialState.macroWorld!.sites[siteId]!.cohorts!.find((c) => c.id === cohortId)!.count;

    // 1. Global ROT.RNG isolation during deterministic promotion
    const rngBefore = rng.getState();
    const promoted = promoteCohortMemberToEntity(initialState, siteId, cohortId, { x: 7, y: 8, z: 0 });
    const rngAfter = rng.getState();
    expect(rngAfter).toEqual(rngBefore);
    expect(promoted.entityId).toBeDefined();
    expect(promoted.memberIndex).toBeDefined();
    expect(promoted.restoredFromDelta).toBe(false);

    let state = promoted.state;
    const residentId = promoted.entityId!;
    const memberIndex = promoted.memberIndex!;

    const origIdentity = getComponent(state, residentId, ComponentType.Identity) as IdentityComponent;
    const origPrefs = getComponent(state, residentId, ComponentType.Preferences) as PreferencesComponent;
    const origLife = getComponent(state, residentId, ComponentType.LifeCycle) as LifeCycleComponent;
    const origSched = getComponent(state, residentId, ComponentType.Schedule) as ScheduleComponent | undefined;
    const origLabor = getComponent(state, residentId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
    const origOrigin = getComponent(state, residentId, ComponentType.CohortOrigin) as CohortOriginComponent;

    expect(origIdentity.name.length).toBeGreaterThan(0);
    expect(origPrefs).toBeDefined();
    expect(origLife.birthTurn).toBeLessThanOrEqual(0);
    expect(origSched).toBeDefined();
    expect(origLabor).toBeDefined();
    expect(origOrigin.siteId).toBe(siteId);
    expect(origOrigin.cohortId).toBe(cohortId);
    expect(origOrigin.memberIndex).toBe(memberIndex);

    // Count decremented by 1 and memberIndex recorded in promotedIndices
    const postPromoteCohort = state.macroWorld!.sites[siteId]!.cohorts!.find((c) => c.id === cohortId)!;
    expect(postPromoteCohort.count).toBe(initialCount - 1);
    expect(postPromoteCohort.promotedIndices).toContain(memberIndex);

    // 2. Mutate resident with a lasting scar and a non-bonded social acquaintance opinion toward Constable Derek
    const constableId = state.entities.find(
      (eid) => (getComponent(state, eid, ComponentType.Template) as TemplateComponent | undefined)?.templateId === 'constable_derek'
    );
    expect(constableId).toBeDefined();

    state = addComponent(state, residentId, {
      type: ComponentType.Chronicle,
      pis: 12,
      scars: ['frostbitten_cheek'],
      coreMemories: [],
      eventExcerpts: []
    });
    state = addOpinionModifier(state, residentId, constableId!, {
      modifierId: 'shared_watch_lantern',
      label: 'Shared watch lantern',
      value: 14
    });

    // 3. Depart shroudgarde_courtyard -> shroudgarde_gate via live processChangeAreaIntent (triggers automatic demotion)
    const leaveRes = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: 'shroudgarde_gate',
      targetX: 10,
      targetY: 2
    });
    expect(leaveRes.success).toBe(true);
    let awayState = leaveRes.state;

    // Resident must have been demoted out of active ECS and captured in site.demotedDeltas
    expect(awayState.components.has(residentId)).toBe(false);
    const savedCourtyard = awayState.areas.get('shroudgarde_courtyard');
    expect(savedCourtyard?.entities.includes(residentId)).toBe(false);

    const awaySite = awayState.macroWorld!.sites[siteId]!;
    const awayCohort = awaySite.cohorts!.find((c) => c.id === cohortId)!;
    const initialCohortEntry = initialState.macroWorld!.sites[siteId]!.cohorts!.find((c) => c.id === cohortId)!;
    const initialCohortTotal = initialCohortEntry.count + initialCohortEntry.promotedIndices.length;
    expect(awayCohort.count + awayCohort.promotedIndices.length).toBe(initialCohortTotal);
    expect(awayCohort.promotedIndices).not.toContain(memberIndex);
    const savedDelta = awaySite.demotedDeltas?.find((d) => d.cohortId === cohortId && d.memberIndex === memberIndex);
    expect(savedDelta).toBeDefined();
    expect(savedDelta!.name).toBe(origIdentity.name);
    expect(savedDelta!.scars).toContain('frostbitten_cheek');
    expect(savedDelta!.notableEdges.some((e) => e.targetEntityId === constableId && e.opinionDelta === 14)).toBe(true);

    // 4. Advance world time by 200 turns while away, then return to shroudgarde_courtyard via live processChangeAreaIntent
    awayState = advanceWorldTimeBulk(awayState, 200, playerId).state;
    const returnRes = processChangeAreaIntent(awayState, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: 'shroudgarde_courtyard',
      targetX: 10,
      targetY: 8
    });
    expect(returnRes.success).toBe(true);
    const returnedState = returnRes.state;

    // Resident must be prioritized back from demotedDeltas by materializeSiteCohortResidents with exact invariant fields
    const repromotedId = returnedState.entities.find((eid) => {
      const origin = getComponent(returnedState, eid, ComponentType.CohortOrigin) as CohortOriginComponent | undefined;
      return origin?.siteId === siteId && origin.cohortId === cohortId && origin.memberIndex === memberIndex;
    });
    expect(repromotedId).toBeDefined();

    const restoredIdentity = getComponent(returnedState, repromotedId!, ComponentType.Identity) as IdentityComponent;
    const restoredPrefs = getComponent(returnedState, repromotedId!, ComponentType.Preferences) as PreferencesComponent;
    const restoredLife = getComponent(returnedState, repromotedId!, ComponentType.LifeCycle) as LifeCycleComponent;
    const restoredChronicle = getComponent(returnedState, repromotedId!, ComponentType.Chronicle) as ChronicleComponent;
    const restoredSocial = getComponent(returnedState, repromotedId!, ComponentType.SocialGraph) as SocialGraphComponent;

    expect(restoredIdentity.name).toBe(origIdentity.name);
    expect(restoredPrefs.likes).toEqual(origPrefs.likes);
    expect(restoredPrefs.dislikes).toEqual(origPrefs.dislikes);
    // Turn-0 anchor invariant: birthTurn does not shift when re-promoted 200 turns later
    expect(restoredLife.birthTurn).toBe(origLife.birthTurn);
    expect(restoredChronicle.scars).toContain('frostbitten_cheek');
    expect(restoredSocial.edges[String(constableId!)]?.opinionModifiers.some((m) => m.value === 14)).toBe(true);

    // Active re-promoted resident is no longer sitting in site.demotedDeltas
    const returnedDeltas = returnedState.macroWorld!.sites[siteId]!.demotedDeltas ?? [];
    expect(returnedDeltas.some((d) => d.cohortId === cohortId && d.memberIndex === memberIndex)).toBe(false);
  });

  test('Significance Gate blocks demotion across all 6 protected categories and preserves protected EntityIds across area departure', () => {
    const { state: initialState, playerId, siteId } = startLiveShroudgardeWorld(21502);
    const cohortId = findFirstAdultCohortId(initialState, siteId);

    const coords = [
      { x: 2, y: 7, z: 0 },
      { x: 3, y: 7, z: 0 },
      { x: 7, y: 7, z: 0 },
      { x: 8, y: 7, z: 0 },
      { x: 9, y: 7, z: 0 },
      { x: 11, y: 7, z: 0 }
    ];

    let state = initialState;
    const promotedIds: EntityId[] = [];
    for (const coord of coords) {
      const res = promoteCohortMemberToEntity(state, siteId, cohortId, coord);
      expect(res.entityId).toBeDefined();
      state = res.state;
      promotedIds.push(res.entityId!);
    }

    const [bondedId, householdId, companionId, persistentId, nemesisId, questId] = promotedIds as [
      EntityId,
      EntityId,
      EntityId,
      EntityId,
      EntityId,
      EntityId
    ];

    // 1. PlayerBonded
    state = addOrUpdateSocialBond(state, bondedId, playerId, {
      bondKind: 'friend',
      strength: 70
    });
    expect(evaluateDemotionEligibility(state, bondedId)).toMatchObject({
      eligible: false,
      blockReason: DemotionBlockReason.PlayerBonded
    });

    // 2. PlayerHousehold
    state = createHousehold(state, {
      id: 'hh_player_shroudgarde',
      name: 'Shroudgarde Hearth',
      headEntityId: playerId,
      memberEntityIds: [householdId],
      homeAreaId: 'shroudgarde_courtyard',
      homeCoord: { x: 8, y: 6 }
    });
    expect(evaluateDemotionEligibility(state, householdId)).toMatchObject({
      eligible: false,
      blockReason: DemotionBlockReason.PlayerHousehold
    });

    // 3. ControlledCompanion
    state = addComponent(state, companionId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: playerId,
      role: 'companion',
      stance: 'assist',
      followMode: 'follow',
      canOpenDoors: true,
      maxRangeFromController: 12,
      friendlyFireStrikes: 0
    });
    expect(evaluateDemotionEligibility(state, companionId)).toMatchObject({
      eligible: false,
      blockReason: DemotionBlockReason.ControlledCompanion
    });

    // 4. Persistent
    state = addComponent(state, persistentId, {
      type: ComponentType.Persistent
    });
    expect(evaluateDemotionEligibility(state, persistentId)).toMatchObject({
      eligible: false,
      blockReason: DemotionBlockReason.Persistent
    });

    // 5. Nemesis
    state = addComponent(state, nemesisId, {
      type: ComponentType.Nemesis,
      rank: 'captain',
      powerLevel: 4,
      title: 'the Unyielding',
      traits: [],
      killCount: 0,
      fleeCount: 0,
      encounterCount: 1,
      memoryOfPlayer: [],
      isAlive: true
    });
    expect(evaluateDemotionEligibility(state, nemesisId)).toMatchObject({
      eligible: false,
      blockReason: DemotionBlockReason.Nemesis
    });

    // 6. QuestParticipant
    const existingQuestLog = (getComponent(state, playerId, ComponentType.QuestLog) as QuestLogComponent | undefined) ?? {
      type: ComponentType.QuestLog,
      quests: {}
    };
    state = {
      ...state,
      dynamicQuests: {
        ...(state.dynamicQuests ?? {}),
        escort_border_resident: {
          id: 'escort_border_resident',
          title: 'Escort Border Resident',
          description: 'Speak with the witness in Shroudgarde.',
          objectives: [
            {
              id: 'talk_witness',
              type: 'talk',
              targetId: String(questId),
              description: 'Speak with the witness',
              required: 1
            }
          ]
        }
      }
    };
    state = addComponent(state, playerId, {
      ...existingQuestLog,
      quests: {
        ...existingQuestLog.quests,
        escort_border_resident: {
          questId: 'escort_border_resident',
          status: 'active',
          progress: { talk_witness: 0 }
        }
      }
    });
    expect(evaluateDemotionEligibility(state, questId)).toMatchObject({
      eligible: false,
      blockReason: DemotionBlockReason.QuestParticipant
    });

    // Leave courtyard -> gate: NONE of the 6 protected actors may be demoted into site.demotedDeltas
    const protectedKeys = new Set(
      promotedIds.map((id) => {
        const origin = getComponent(state, id, ComponentType.CohortOrigin) as CohortOriginComponent;
        return `${origin.cohortId}:${origin.memberIndex}`;
      })
    );
    const leaveRes = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: 'shroudgarde_gate',
      targetX: 10,
      targetY: 2
    });
    expect(leaveRes.success).toBe(true);
    const awayState = leaveRes.state;
    const savedAreaEntities = new Set(awayState.areas.get('shroudgarde_courtyard')?.entities ?? []);

    for (const protectedId of promotedIds) {
      const preserved =
        awayState.components.has(protectedId) ||
        awayState.persistentEntities.has(protectedId) ||
        savedAreaEntities.has(protectedId);
      expect(preserved).toBe(true);
    }
    const demotedDeltas = awayState.macroWorld!.sites[siteId]!.demotedDeltas ?? [];
    for (const delta of demotedDeltas) {
      expect(protectedKeys.has(`${delta.cohortId}:${delta.memberIndex}`)).toBe(false);
    }
  });

  test('Permanent death hook reconciles Ring-2 cohort promotedIndices without restoring count and purges stale deltas', () => {
    const { state: initialState, siteId } = startLiveShroudgardeWorld(21503);
    const cohortId = findFirstAdultCohortId(initialState, siteId);
    const initialSite = initialState.macroWorld!.sites[siteId]!;
    const initialTotalPop = initialSite.population;
    const initialCohortCount = initialSite.cohorts!.find((c) => c.id === cohortId)!.count;

    const promoted = promoteCohortMemberToEntity(initialState, siteId, cohortId, { x: 7, y: 8, z: 0 });
    expect(promoted.entityId).toBeDefined();
    const victimId = promoted.entityId!;
    const victimIndex = promoted.memberIndex!;

    // Inject a stale demotedDelta with same key to assert purge on permanent death
    let state = promoted.state;
    const currentSite = state.macroWorld!.sites[siteId]!;
    state = {
      ...state,
      macroWorld: {
        ...state.macroWorld!,
        sites: {
          ...state.macroWorld!.sites,
          [siteId]: {
            ...currentSite,
            demotedDeltas: [
              {
                cohortId,
                memberIndex: victimIndex,
                name: 'Stale Entry',
                scars: [],
                notableEdges: [],
                significanceScore: 1,
                lastDemotedTurn: 0
              }
            ]
          }
        }
      }
    };

    // Trigger real processDeathSystem
    state = addComponent(state, victimId, {
      type: ComponentType.Death,
      causeOfDeath: 'raider blade'
    });
    state = processDeathSystem(state);

    const postSite = state.macroWorld!.sites[siteId]!;
    const postCohort = postSite.cohorts!.find((c) => c.id === cohortId)!;
    const simContext = buildMacroSimContextWithRuleset(state.campaign);
    const recomputed = summarizeCohortsPopulation(postSite.cohorts ?? [], simContext);

    expect(state.components.has(victimId)).toBe(false);
    expect(postCohort.promotedIndices).not.toContain(victimIndex);
    // Count stays decremented (permanent death does NOT recycle actor into cohort.count)
    expect(postCohort.count).toBe(initialCohortCount - 1);
    expect(postSite.population).toBe(initialTotalPop - 1);
    expect(postSite.population).toBe(recomputed.totalPopulation);
    expect(postSite.adultPopulation).toBe(recomputed.adultPopulation);
    expect(postSite.demotedDeltas ?? []).toEqual([]);
  });

  test('Demoted delta cache enforces 32-entry LRU cap, strips unpositioned owned items with zero orphans, and fits comfortably under save budget', () => {
    const { state: initialState, siteId } = startLiveShroudgardeWorld(21504);
    const cohortId = findFirstAdultCohortId(initialState, siteId);

    let state = initialState;
    const totalToCycle = MAX_DEMOTED_DELTAS_PER_SITE + 6;
    const spawnedItemIds: EntityId[] = [];
    const highSigIndices: number[] = [];

    for (let i = 0; i < totalToCycle; i++) {
      const promoted = promoteCohortMemberToEntity(state, siteId, cohortId, { x: 7, y: 8, z: 0 });
      expect(promoted.entityId).toBeDefined();
      state = promoted.state;
      const eid = promoted.entityId!;
      const memberIndex = promoted.memberIndex!;

      // Give first 4 residents heavy scars so they MUST survive LRU eviction
      if (i < 4) {
        highSigIndices.push(memberIndex);
        state = addComponent(state, eid, {
          type: ComponentType.Chronicle,
          pis: 50,
          scars: ['scar_a', 'scar_b', 'scar_c', 'scar_d'],
          coreMemories: [],
          eventExcerpts: []
        });
      }

      // Give every resident an unpositioned owned item in inventory to verify clean orphan-free cleanup
      let itemId: EntityId;
      [state, itemId] = spawnItem(state, 'wheat_seed', 0, 0);
      state = removeComponent(state, itemId, ComponentType.Position);
      spawnedItemIds.push(itemId);
      const existingInv = (getComponent(state, eid, ComponentType.Inventory) as InventoryComponent | undefined) ?? {
        type: ComponentType.Inventory,
        items: [],
        maxCapacity: 6
      };
      state = addComponent(state, eid, {
        ...existingInv,
        items: [...existingInv.items, itemId]
      });

      const demoted = demoteEntityToCohort(state, eid);
      expect(demoted.demoted).toBe(true);
      state = demoted.state;
      expect(state.components.has(eid)).toBe(false);
    }

    // 1. Zero orphan items left behind in ECS
    for (const itemId of spawnedItemIds) {
      expect(state.components.has(itemId)).toBe(false);
    }

    // 2. Hard LRU cap of 32 preserved & high-significance residents retained
    const deltas = state.macroWorld!.sites[siteId]!.demotedDeltas ?? [];
    expect(deltas.length).toBe(MAX_DEMOTED_DELTAS_PER_SITE);
    for (const highIdx of highSigIndices) {
      expect(deltas.some((d) => d.memberIndex === highIdx)).toBe(true);
    }

    // 3. Serialize / deserialize round-trip preserves demotedDeltas and stays well below MAX_SAVE_SIZE_BYTES
    const payload = serializeGameState(state);
    const byteSize = new TextEncoder().encode(JSON.stringify(payload)).length;
    expect(byteSize).toBeLessThan(MAX_SAVE_SIZE_BYTES);

    const reloaded = deserializeGameState(payload);
    expect(reloaded.macroWorld?.sites[siteId]?.demotedDeltas).toEqual(deltas);
  });

  test('Shroudgarde Classic showcase validates cleanly (0 errors, 0 warnings), boots full life-sim systems, and projects CampaignSelectModal capability badges', async () => {
    const shroudgarde = loadCampaignFromDisk('shroudgarde');
    const defaultCampaign = loadCampaignFromDisk('default');

    // 1. Validator parity: 0 errors & 0 warnings on shroudgarde, 0 errors on default
    const shroudReport = await validateCampaign(shroudgarde);
    expect(shroudReport.errors).toEqual([]);
    expect(shroudReport.warnings).toEqual([]);

    const defaultReport = await validateCampaign(defaultCampaign);
    expect(defaultReport.errors).toEqual([]);

    // 2. Data registries populated for Classic life-sim showcase
    expect(shroudgarde.manifest.features).toEqual({
      lifeSim: true,
      schedules: true,
      ecology: true
    });
    expect(Object.keys(shroudgarde.crops)).toEqual(expect.arrayContaining(['wheat', 'turnip']));
    expect(Object.keys(shroudgarde.policies)).toEqual(
      expect.arrayContaining(['open_markets', 'delegated_harvests', 'civic_militia_levy'])
    );
    expect(Object.keys(shroudgarde.bondTypes)).toEqual(expect.arrayContaining(['friend', 'romance', 'spouse', 'rival', 'kin']));
    expect(Object.keys(shroudgarde.socialActions)).toEqual(
      expect.arrayContaining(['friendly_chat', 'give_gift', 'court_compliment', 'propose_partnership', 'trade_gossip'])
    );
    expect(shroudgarde.settlementCategories?.['small_town']).toBeDefined();
    expect(shroudgarde.demographicProfiles?.['shroudgarde_borderfolk']).toBeDefined();

    // 3. Live gameplay boot: hearthstone, notice board, pasture livestock, wild ecology, and cohort materialization
    const { state: liveState, siteId } = startLiveShroudgardeWorld(21505);
    const liveTemplateIds = new Set(
      liveState.entities
        .map((eid) => (getComponent(liveState, eid, ComponentType.Template) as TemplateComponent | undefined)?.templateId)
        .filter((id): id is string => id !== undefined)
    );
    expect(liveTemplateIds.has('homestead_hearthstone')).toBe(true);
    expect(liveTemplateIds.has('civic_notice_board')).toBe(true);
    expect(liveTemplateIds.has('pasture_sheep')).toBe(true);
    expect(liveTemplateIds.has('dairy_cow')).toBe(true);
    expect((liveState.macroWorld?.wildPopulations ?? []).length).toBeGreaterThan(0);

    // Entering shroudgarde_courtyard already materialized active cohort residents automatically via site_materializer
    const autoMaterializedResidents = liveState.entities.filter((eid) => {
      const origin = getComponent(liveState, eid, ComponentType.CohortOrigin) as CohortOriginComponent | undefined;
      return origin?.siteId === siteId;
    });
    expect(autoMaterializedResidents.length).toBeGreaterThan(0);
    for (const eid of autoMaterializedResidents) {
      const tplId = (getComponent(liveState, eid, ComponentType.Template) as TemplateComponent | undefined)?.templateId;
      expect(tplId === 'border_farmer' || tplId === 'border_watch').toBe(true);
      expect(getComponent(liveState, eid, ComponentType.Persistent)).toBeUndefined();
    }
    // Re-invoking materializeSiteCohortResidents at or below the active count is strictly idempotent
    const matIdempotent = materializeSiteCohortResidents(
      liveState,
      siteId,
      { x: 10, y: 6, z: 0 },
      autoMaterializedResidents.length
    );
    expect(matIdempotent.promotedEntityIds.length).toBe(0);

    // 4. CampaignSelectModal projects Life-Sim, Schedules, and Ecology capability badges declaratively
    uiStore.reset();
    try {
      uiStore.updateMenuSelection({
        selectedRulesetId: 'classic',
        selectedCampaignId: 'shroudgarde',
        availableCampaigns: [
          {
            id: shroudgarde.manifest.id,
            name: shroudgarde.manifest.name,
            description: shroudgarde.manifest.description,
            version: shroudgarde.manifest.version,
            mapSize: '80x50',
            startingAreaId: shroudgarde.rules.map.startingAreaId,
            source: 'builtin',
            author: shroudgarde.manifest.author,
            rulesetId: 'classic',
            features: shroudgarde.manifest.features
          }
        ]
      });
      uiStore.syncFromPresenter({ ...liveState, uiMode: UIMode.CampaignSelect }, false, new Set([PresentationDomain.Modals]));
      const html = renderToString(h(CampaignSelectModal, null));
      for (const flag of CAMPAIGN_FEATURE_ORDER) {
        expect(html).toContain(CAMPAIGN_FEATURE_LABELS[flag]);
      }
    } finally {
      uiStore.reset();
    }
  }, 20000);

  test('Streaming overworld chunk eviction demotes cohort residents and chunk re-wake re-promotes them with SiteMaterialized event', () => {
    initRNG(21506);
    const defaultCampaign = loadCampaignFromDisk('default');
    const base = buildGameState(defaultCampaign, 21506);
    const legendsInput = buildLegendsInputWithRuleset(defaultCampaign, 21506);
    const macro = generateLegendsWorldSync({
      ...legendsInput,
      width: 24,
      height: 24,
      historyYears: 30,
      siteCount: 6
    });
    let state = seedGameStateFromLegends(base, macro);
    const playerId = getPlayerEntityId(state)!;

    // Enter streaming overworld (endless_frontier) centered on site_1's chunk
    const targetSite = Object.values(state.macroWorld!.sites).find((s) => (s.cohorts?.length ?? 0) > 0)!;
    expect(targetSite).toBeDefined();
    const chunkSize = defaultCampaign.areas['endless_frontier']?.streamingConfig?.chunkSize ?? 16;
    const siteWx = targetSite.chunkX * chunkSize + Math.floor(chunkSize / 2);
    const siteWy = targetSite.chunkY * chunkSize + Math.floor(chunkSize / 2);

    const enterStreaming = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: 'endless_frontier',
      targetX: siteWx,
      targetY: siteWy
    });
    expect(enterStreaming.success).toBe(true);
    state = updateStreamingWorldWindow(enterStreaming.state, siteWx, siteWy, { enablePrefetch: false });

    const activeResidents = state.entities.filter((eid) => {
      const origin = getComponent(state, eid, ComponentType.CohortOrigin) as CohortOriginComponent | undefined;
      return origin?.siteId === targetSite.id;
    });
    expect(activeResidents.length).toBeGreaterThan(0);

    const trackedId = activeResidents[0]!;
    const trackedOrigin = getComponent(state, trackedId, ComponentType.CohortOrigin) as CohortOriginComponent;
    const trackedIdentity = getComponent(state, trackedId, ComponentType.Identity) as IdentityComponent;
    state = addComponent(state, trackedId, {
      type: ComponentType.Chronicle,
      pis: 25,
      scars: ['frontier_frostbite'],
      coreMemories: [],
      eventExcerpts: []
    });

    // Slide streaming window far beyond evictRadiusChunks so targetSite's chunk evicts and residents demote
    const farWx = siteWx + chunkSize * 12;
    const farWy = siteWy + chunkSize * 12;
    const evictedState = updateStreamingWorldWindow(state, farWx, farWy, { enablePrefetch: false });
    expect(evictedState.components.has(trackedId)).toBe(false);

    const evictedSite = evictedState.macroWorld!.sites[targetSite.id]!;
    const storedDelta = evictedSite.demotedDeltas?.find(
      (d) => d.cohortId === trackedOrigin.cohortId && d.memberIndex === trackedOrigin.memberIndex
    );
    expect(storedDelta).toBeDefined();
    expect(storedDelta!.name).toBe(trackedIdentity.name);
    expect(storedDelta!.scars).toContain('frontier_frostbite');

    // Slide streaming window back to siteWx, siteWy -> resident re-promotes from demotedDeltas & emits SiteMaterialized
    const clearedEventsState: GameState = { ...evictedState, events: [] };
    const rewokenState = updateStreamingWorldWindow(clearedEventsState, siteWx, siteWy, { enablePrefetch: false });
    const repromotedId = rewokenState.entities.find((eid) => {
      const origin = getComponent(rewokenState, eid, ComponentType.CohortOrigin) as CohortOriginComponent | undefined;
      return (
        origin?.siteId === targetSite.id &&
        origin.cohortId === trackedOrigin.cohortId &&
        origin.memberIndex === trackedOrigin.memberIndex
      );
    });
    expect(repromotedId).toBeDefined();
    const restoredIdentity = getComponent(rewokenState, repromotedId!, ComponentType.Identity) as IdentityComponent;
    const restoredChronicle = getComponent(rewokenState, repromotedId!, ComponentType.Chronicle) as ChronicleComponent;
    expect(restoredIdentity.name).toBe(trackedIdentity.name);
    expect(restoredChronicle.scars).toContain('frontier_frostbite');
    expect(
      rewokenState.events.some((evt) => evt.type === GameEventType.SiteMaterialized && evt.siteId === targetSite.id)
    ).toBe(true);
  });

  test('Occupation schedule takes precedence over template schedule, zero-count cohort blocks delta inflation, and Ring-2 worker merge preserves main-thread deltas', () => {
    const { state: initialState, siteId } = startLiveShroudgardeWorld(21507);
    const site = initialState.macroWorld!.sites[siteId]!;

    // 1. tavern_keeper cohort uses border_farmer template (villager_daily) but must receive occupation schedule (innkeeper_daily)
    const tavernCohort = site.cohorts!.find((c) => c.occupationId === 'tavern_keeper' && c.count > 0);
    expect(tavernCohort).toBeDefined();
    const promotedKeeper = promoteCohortMemberToEntity(initialState, siteId, tavernCohort!.id, { x: 7, y: 8, z: 0 });
    expect(promotedKeeper.entityId).toBeDefined();
    const keeperSched = getComponent(
      promotedKeeper.state,
      promotedKeeper.entityId!,
      ComponentType.Schedule
    ) as ScheduleComponent | undefined;
    expect(keeperSched?.templateId).toBe('innkeeper_daily');

    // 2. Zero-count cohort guard: demote resident, then zero out cohort.count and verify re-promotion is refused without inflating population
    const demotedKeeper = demoteEntityToCohort(promotedKeeper.state, promotedKeeper.entityId!);
    expect(demotedKeeper.demoted).toBe(true);
    let zeroCountState = demotedKeeper.state;
    const zeroedSite = zeroCountState.macroWorld!.sites[siteId]!;
    const zeroedCohorts = zeroedSite.cohorts!.map((c) => (c.id === tavernCohort!.id ? { ...c, count: 0 } : c));
    const simCtx = buildMacroSimContextWithRuleset(zeroCountState.campaign);
    const zeroedSummary = summarizeCohortsPopulation(zeroedCohorts, simCtx);
    zeroCountState = {
      ...zeroCountState,
      macroWorld: {
        ...zeroCountState.macroWorld!,
        sites: {
          ...zeroCountState.macroWorld!.sites,
          [siteId]: {
            ...zeroedSite,
            cohorts: zeroedCohorts,
            population: zeroedSummary.totalPopulation,
            adultPopulation: zeroedSummary.adultPopulation
          }
        }
      }
    };
    const blockedRepromote = promoteCohortMemberToEntity(
      zeroCountState,
      siteId,
      tavernCohort!.id,
      { x: 7, y: 8, z: 0 },
      promotedKeeper.memberIndex
    );
    expect(blockedRepromote.entityId).toBeUndefined();
    expect(blockedRepromote.state.macroWorld!.sites[siteId]!.population).toBe(zeroedSummary.totalPopulation);

    // 3. Save pruning strips dangling edge targets & exhausted cohort deltas while preserving deceased/inactive-area targets and high-water EntityId
    const highEntityId = 750000 as EntityId;
    const danglingEntityId = 888888 as EntityId;
    let saveTestState: GameState = {
      ...demotedKeeper.state,
      nextEntityId: highEntityId
    };
    const [spawnedDeceasedState, realTargetId] = spawnEntity(
      saveTestState,
      'constable_derek',
      6,
      8,
      undefined,
      undefined,
      0
    );
    expect(realTargetId).toBe(highEntityId);
    saveTestState = addComponent(spawnedDeceasedState, realTargetId, {
      type: ComponentType.Identity,
      name: 'Fallen Watchman',
      mannerisms: []
    });
    saveTestState = addComponent(saveTestState, realTargetId, {
      type: ComponentType.Death,
      causeOfDeath: 'marsh ambush'
    });
    saveTestState = processDeathSystem(saveTestState);
    expect(saveTestState.deceasedActors?.[String(highEntityId)]).toBeDefined();

    saveTestState = {
      ...saveTestState,
      nextEntityId: 500,
      macroWorld: {
        ...saveTestState.macroWorld!,
        sites: {
          ...saveTestState.macroWorld!.sites,
          [siteId]: {
            ...saveTestState.macroWorld!.sites[siteId]!,
            demotedDeltas: [
              {
                cohortId: tavernCohort!.id,
                memberIndex: promotedKeeper.memberIndex!,
                name: 'Bertram II',
                scars: ['ale_burn'],
                notableEdges: [
                  { targetEntityId: highEntityId, opinionDelta: 20, bonds: ['friend'] },
                  { targetEntityId: danglingEntityId, opinionDelta: -15, bonds: [] }
                ],
                significanceScore: 25,
                lastDemotedTurn: 5
              }
            ]
          }
        }
      }
    };
    const serialized = serializeGameState(saveTestState);
    const savedSiteDeltas = serialized.macroWorld?.sites[siteId]?.demotedDeltas ?? [];
    expect(savedSiteDeltas.length).toBe(1);
    expect(savedSiteDeltas[0]!.notableEdges.map((e) => e.targetEntityId)).toEqual([highEntityId]);
    const deserialized = deserializeGameState(serialized);
    expect(deserialized.nextEntityId).toBeGreaterThan(highEntityId);

    // 4. Ring-2 worker merge reconciliation preserves main-thread demotedDeltas and promotedIndices
    const workerBatch = advanceMacroWorldTicks(
      demotedKeeper.state.macroWorld!,
      demotedKeeper.state.macroWorld!.currentTick + 1,
      simCtx
    );
    // Simulate a fresh promotion on the main thread while workerBatch was in flight
    const farmerCohortId = findFirstAdultCohortId(demotedKeeper.state, siteId);
    const mainThreadPromoted = promoteCohortMemberToEntity(demotedKeeper.state, siteId, farmerCohortId, {
      x: 6,
      y: 8,
      z: 0
    });
    expect(mainThreadPromoted.entityId).toBeDefined();

    const mergedState = applyMacroTickBatchToGameState(mainThreadPromoted.state, workerBatch);
    const mergedSite = mergedState.macroWorld!.sites[siteId]!;
    expect(
      mergedSite.demotedDeltas?.some(
        (d) => d.cohortId === tavernCohort!.id && d.memberIndex === promotedKeeper.memberIndex
      )
    ).toBe(true);
    const mergedFarmerCohort = mergedSite.cohorts!.find((c) => c.id === farmerCohortId)!;
    expect(mergedFarmerCohort.promotedIndices).toContain(mainThreadPromoted.memberIndex!);
  });
});

