import {
  COHORT_DEFAULT_LIFESPAN_DAYS,
  COHORT_MATERIALIZE_SAFETY_MULTIPLIER,
  COHORT_RESIDENT_DEFAULT_CAP_PER_SITE,
  COHORT_RESTORED_BOND_STRENGTH,
  COHORT_RESTORED_OPINION_LABEL,
  COHORT_RESTORED_OPINION_MODIFIER_ID,
  COHORT_SPAWN_SEARCH_RADIUS,
  DemotionBlockReason,
  MAX_DEMOTED_DELTAS_PER_SITE
} from '../../constants/macro_world.constants.ts';
import { TAG_SOLID } from '../../constants/personality.constants.ts';
import { addComponent, getComponent, removeEntity } from '../../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../../core/ecs/ecs_spatial.ts';
import { spawnEntity } from '../../core/ecs/ecs_spawner.ts';
import { rng } from '../../core/rng.ts';
import { removeActor } from '../../core/scheduler.ts';
import { getTileDefAt, isInMapBounds } from '../../map/map_accessor.ts';
import { createMacroRng } from '../../map/worldgen_continent.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import type { VoxelCoord } from '../../types/colony.types.ts';
import {
  type ChronicleComponent,
  type CohortOriginComponent,
  ComponentType,
  type MemoryComponent,
  type ScheduleComponent,
  type StructuralComponent,
  type TagsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type {
  DemotedIndividualDelta,
  MacroSiteRecord,
  MacroWorldState,
  UrbanPopulationCohort
} from '../../types/macro_world.types.ts';
import { releaseAllWorkerReservations } from '../labor/job_blackboard.ts';
import { buildInitialLaborProfile } from '../labor/job_registry.ts';
import { pruneDeadActorFromColonyRoles } from '../labor/settlement.system.ts';
import {
  createLifeCycleComponentForActor,
  getAgingDaysPerYear,
  resolveLifeStageTable,
  rollLifespanDaysForTable,
  syncActorLifeCycleToTurn
} from '../lifecycle/age_stage.system.ts';
import { syncActorNeedsToTurn } from '../psychology/needs.system.ts';
import { generateActorPreferences } from '../psychology/preferences.system.ts';
import { bindActorSchedulePlaces, resolveActiveScheduleBlock } from '../schedule.system.ts';
import { addOpinionModifier, addOrUpdateSocialBond } from '../social/social_graph.system.ts';
import { getTurnsPerDay } from '../world_clock.system.ts';
import {
  buildDemotedDeltaForActor,
  collectActorEffectiveTags,
  collectUnpositionedOwnedItemIds,
  computeActorSignificanceScore,
  evaluateCohortDemotionEligibility,
  mergeDemotedDeltasWithLruCap,
  parseCohortKeyParts,
  updateSiteRecordInState,
  withCleanDemotedDeltas
} from './cohort_demotion_helpers.ts';
import {
  computeAnchoredInitialAgeDays,
  computeCohortSeedHash,
  isReachableSocialTargetEntity,
  pickDeterministicGenderId,
  resolveCohortTemplateId,
  selectNextMemberIndex,
  synthesizeDeterministicIdentity,
  synthesizeDeterministicMemory
} from './cohort_identity_synth.ts';
import {
  resolveStageSummary,
  selectSettlementCategoryForPopulation,
  summarizeCohortsPopulation
} from './macro_demographics.ts';
import {
  buildMacroSimContextWithRuleset,
  resolveMergedSettlementCategoriesForCampaign
} from './settlement_registry.ts';

/** Result of evaluating whether an active promoted cohort NPC may be safely demoted back into Ring 2. */
export interface DemotionEligibilityResult {
  readonly eligible: boolean;
  readonly blockReason?: DemotionBlockReason | undefined;
  readonly significanceScore: number;
}

/** Result of promoting a single deterministic resident from a Ring-2 settlement cohort into Ring 1 ECS. */
export interface PromoteCohortResult {
  readonly state: GameState;
  readonly entityId?: EntityId | undefined;
  readonly memberIndex?: number | undefined;
  readonly restoredFromDelta: boolean;
}

/** Result of demoting an active promoted cohort resident back into Ring 2 background population. */
export interface DemoteCohortResult {
  readonly state: GameState;
  readonly demoted: boolean;
  readonly blockReason?: DemotionBlockReason | undefined;
  readonly storedDelta?: DemotedIndividualDelta | undefined;
}

/** Result of idempotently materializing resident cohort actors for a waking settlement site. */
export interface MaterializeCohortResidentsResult {
  readonly state: GameState;
  readonly promotedEntityIds: ReadonlyArray<EntityId>;
}

/**
 * Computes a deterministic non-zero 32-bit seed hash for a `(cohortId, memberIndex)` pair
 * so each individual in a Ring-2 cohort receives a stable, reproducible procedural identity.
 */
export function hashCohortSeed(cohortId: string, memberIndex: number): number {
  return computeCohortSeedHash(cohortId, memberIndex);
}

/**
 * Evaluates whether an active promoted cohort NPC may be safely demoted back to its Ring-2 settlement cohort,
 * blocking demotion for player-linked, persistent, companion, nemesis, household, quest, or bonded NPCs.
 */
export function evaluateDemotionEligibility(state: Readonly<GameState>, entityId: EntityId): DemotionEligibilityResult {
  return evaluateCohortDemotionEligibility(state, entityId);
}

/**
 * Declaratively resolves the best `EntityTemplate` ID for promoting a resident from `cohort`
 * without hardcoding content IDs in engine code.
 */
export function resolveTemplateForCohort(
  campaign: Readonly<CampaignData>,
  site: Readonly<MacroSiteRecord>,
  cohort: Readonly<UrbanPopulationCohort>
): string | undefined {
  return resolveCohortTemplateId(campaign, site, cohort);
}

/**
 * Deterministically promotes a single resident from a Ring-2 `UrbanPopulationCohort` into a full Ring-1 ECS actor,
 * preserving global `ROT.RNG` isolation and restoring any stored `DemotedIndividualDelta` scars/memories.
 */
export function promoteCohortMemberToEntity(
  state: GameState,
  siteId: string,
  cohortId: string,
  spawnCoord: Readonly<VoxelCoord>,
  requestedIndex?: number
): PromoteCohortResult {
  const macro = state.macroWorld;
  const site = macro?.sites[siteId];
  const cohort = site?.cohorts?.find((c) => c.id === cohortId);
  if (!macro || !site || !cohort || cohort.count <= 0) {
    return { state, restoredFromDelta: false };
  }

  const siteDeltas = site.demotedDeltas ?? [];
  const storedDelta =
    requestedIndex !== undefined
      ? siteDeltas.find((d) => d.cohortId === cohortId && d.memberIndex === requestedIndex)
      : undefined;

  if (requestedIndex !== undefined && cohort.promotedIndices.includes(requestedIndex)) {
    return { state, restoredFromDelta: false };
  }

  const templateId = resolveTemplateForCohort(state.campaign, site, cohort);
  const template = templateId !== undefined ? state.campaign.entities[templateId] : undefined;
  if (!templateId || !template) {
    return { state, restoredFromDelta: false };
  }

  const memberIndex = requestedIndex ?? selectNextMemberIndex(cohort, siteDeltas);
  const seedHash = hashCohortSeed(cohortId, memberIndex);
  const cohortRng = createMacroRng(macro.worldSeed, seedHash);

  let nextState = state;
  let entityId: EntityId;
  const prevRngState = rng.getState();
  try {
    const spawned = spawnEntity(
      nextState,
      templateId,
      spawnCoord.x,
      spawnCoord.y,
      undefined,
      undefined,
      spawnCoord.z ?? 0
    );
    nextState = spawned[0];
    entityId = spawned[1];
  } finally {
    rng.setState(prevRngState);
  }

  nextState = addComponent(
    nextState,
    entityId,
    synthesizeDeterministicIdentity(nextState.campaign, template, cohortRng, storedDelta)
  );

  if (getComponent(nextState, entityId, ComponentType.Faction) === undefined && site.factionId.length > 0) {
    nextState = addComponent(nextState, entityId, {
      type: ComponentType.Faction,
      factionId: site.factionId
    });
  }

  const actorTags = collectActorEffectiveTags(nextState, entityId);
  const prefs = generateActorPreferences(nextState.campaign, {
    templateId,
    tags: actorTags,
    factionId: site.factionId,
    occupationId: cohort.occupationId,
    ...(template.preferencePoolId !== undefined ? { preferencePoolId: template.preferencePoolId } : {}),
    seed: `${macro.worldSeed}:${cohortId}:${memberIndex}`,
    ...(template.preferences !== undefined ? { explicitPreferences: template.preferences } : {})
  });
  nextState = addComponent(nextState, entityId, prefs);

  const existingMem = getComponent(nextState, entityId, ComponentType.Memory) as MemoryComponent | undefined;
  nextState = addComponent(nextState, entityId, synthesizeDeterministicMemory(nextState, existingMem, cohortRng));

  // Turn-0-anchored LifeCycle (invariant birthTurn across re-promotions at different turns)
  const turnsPerDay = Math.max(1, getTurnsPerDay(nextState));
  const daysPerYear = getAgingDaysPerYear(nextState);
  const stageTable = resolveLifeStageTable(nextState, cohort.speciesId);
  const initialAgeDays = computeAnchoredInitialAgeDays(nextState, cohort.speciesId, cohort.stageId, cohortRng);
  const birthTurn = Math.round(-initialAgeDays * turnsPerDay);
  const genderId = pickDeterministicGenderId(nextState, stageTable?.genderDistribution, cohortRng);
  const lifespanDays =
    stageTable !== undefined
      ? (rollLifespanDaysForTable(stageTable, daysPerYear, seedHash) ?? COHORT_DEFAULT_LIFESPAN_DAYS)
      : COHORT_DEFAULT_LIFESPAN_DAYS;

  nextState = addComponent(
    nextState,
    entityId,
    createLifeCycleComponentForActor(nextState, cohort.speciesId, {
      birthTurn,
      initialStageId: cohort.stageId,
      genderId,
      lifespanDaysOverride: lifespanDays
    })
  );

  const laborProfile = buildInitialLaborProfile(nextState.campaign, {
    ...template,
    occupationId: cohort.occupationId
  });
  if (laborProfile) {
    nextState = addComponent(nextState, entityId, laborProfile);
  }

  // Schedule hydration: cohort occupation schedule takes precedence over generic template schedule
  const occupationDef = nextState.campaign.occupations[cohort.occupationId];
  const resolvedScheduleTemplateId = occupationDef?.defaultScheduleTemplateId ?? template.scheduleId;
  const existingSchedule = getComponent(nextState, entityId, ComponentType.Schedule) as ScheduleComponent | undefined;
  if (
    resolvedScheduleTemplateId !== undefined &&
    (!existingSchedule || existingSchedule.templateId !== resolvedScheduleTemplateId)
  ) {
    nextState = addComponent(nextState, entityId, {
      type: ComponentType.Schedule,
      templateId: resolvedScheduleTemplateId,
      boundPlaces: existingSchedule?.boundPlaces ?? {}
    });
  }
  nextState = bindActorSchedulePlaces(nextState, entityId, spawnCoord);

  if (storedDelta) {
    if (storedDelta.scars.length > 0) {
      const existingChronicle = getComponent(nextState, entityId, ComponentType.Chronicle) as
        ChronicleComponent | undefined;
      const mergedScars = Array.from(new Set([...(existingChronicle?.scars ?? []), ...storedDelta.scars]));
      nextState = addComponent(nextState, entityId, {
        type: ComponentType.Chronicle,
        pis: existingChronicle?.pis ?? 0,
        scars: mergedScars,
        coreMemories: existingChronicle?.coreMemories ?? [],
        eventExcerpts: existingChronicle?.eventExcerpts ?? []
      });
    }

    for (const edge of storedDelta.notableEdges) {
      if (!isReachableSocialTargetEntity(nextState, edge.targetEntityId)) continue;
      if (edge.opinionDelta !== 0) {
        nextState = addOpinionModifier(nextState, entityId, edge.targetEntityId, {
          modifierId: COHORT_RESTORED_OPINION_MODIFIER_ID,
          label: COHORT_RESTORED_OPINION_LABEL,
          value: edge.opinionDelta
        });
      }
      for (const bondKind of edge.bonds) {
        nextState = addOrUpdateSocialBond(nextState, entityId, edge.targetEntityId, {
          bondKind,
          strength: COHORT_RESTORED_BOND_STRENGTH
        });
      }
    }
  }

  const originComp: CohortOriginComponent = {
    type: ComponentType.CohortOrigin,
    siteId,
    cohortId,
    memberIndex,
    significanceScore: storedDelta?.significanceScore ?? computeActorSignificanceScore(nextState, entityId)
  };
  nextState = addComponent(nextState, entityId, originComp);

  const currentTurn = nextState.globalTurn ?? 0;
  nextState = syncActorLifeCycleToTurn(nextState, entityId, currentTurn);
  const activeSchedule = getComponent(nextState, entityId, ComponentType.Schedule) as ScheduleComponent | undefined;
  if (activeSchedule) {
    const activeBlock = resolveActiveScheduleBlock(nextState, activeSchedule);
    if (activeBlock) {
      nextState = addComponent(nextState, entityId, {
        ...activeSchedule,
        currentActivityId: activeBlock.activityId,
        ...(activeBlock.label !== undefined ? { currentBlockLabel: activeBlock.label } : {}),
        lastScheduleSyncTurn: currentTurn
      });
    }
    nextState = syncActorNeedsToTurn(nextState, entityId, currentTurn, { offscreenSchedule: activeSchedule });
  } else {
    nextState = syncActorNeedsToTurn(nextState, entityId, currentTurn);
  }

  const nextCohorts = (site.cohorts ?? []).map((entry) => {
    if (entry.id !== cohortId) return entry;
    return {
      ...entry,
      count: Math.max(0, entry.count - 1),
      promotedIndices: [...entry.promotedIndices, memberIndex].sort((a, b) => a - b)
    };
  });

  const nextDeltas = storedDelta
    ? siteDeltas.filter((d) => !(d.cohortId === cohortId && d.memberIndex === memberIndex))
    : siteDeltas;

  const simContext = buildMacroSimContextWithRuleset(nextState.campaign);
  const { totalPopulation, adultPopulation } = summarizeCohortsPopulation(nextCohorts, simContext);
  const nextSite = withCleanDemotedDeltas(
    {
      ...site,
      cohorts: nextCohorts,
      population: totalPopulation,
      adultPopulation
    },
    nextDeltas
  );

  nextState = updateSiteRecordInState(nextState, nextSite);
  return {
    state: nextState,
    entityId,
    memberIndex,
    restoredFromDelta: storedDelta !== undefined
  };
}

/**
 * Demotes an eligible active promoted cohort NPC back into its Ring-2 settlement cohort,
 * recording a compact LRU-capped {@link DemotedIndividualDelta}, restoring `cohort.count`,
 * and stripping the entity + unpositioned owned items cleanly without leaving orphan components.
 */
export function demoteEntityToCohort(state: GameState, entityId: EntityId): DemoteCohortResult {
  const eligibility = evaluateDemotionEligibility(state, entityId);
  if (!eligibility.eligible) {
    return {
      state,
      demoted: false,
      ...(eligibility.blockReason !== undefined ? { blockReason: eligibility.blockReason } : {})
    };
  }

  const origin = getComponent(state, entityId, ComponentType.CohortOrigin) as CohortOriginComponent | undefined;
  const site = origin ? state.macroWorld?.sites[origin.siteId] : undefined;
  if (!origin || !site) {
    return {
      state,
      demoted: false,
      blockReason: DemotionBlockReason.MissingCohortOrigin
    };
  }

  const delta = buildDemotedDeltaForActor(state, entityId, origin, eligibility.significanceScore);
  const nextDeltas = mergeDemotedDeltasWithLruCap(site.demotedDeltas, delta);

  const existingCohorts = site.cohorts ?? [];
  let foundCohort = false;
  const updatedCohorts: UrbanPopulationCohort[] = existingCohorts.map((entry) => {
    if (entry.id !== origin.cohortId) return entry;
    foundCohort = true;
    return {
      ...entry,
      count: entry.count + 1,
      promotedIndices: entry.promotedIndices.filter((idx) => idx !== origin.memberIndex)
    };
  });
  if (!foundCohort) {
    const parts = parseCohortKeyParts(origin.cohortId);
    updatedCohorts.push({
      id: origin.cohortId,
      speciesId: parts.speciesId,
      stageId: parts.stageId,
      occupationId: parts.occupationId,
      count: 1,
      promotedIndices: []
    });
  }

  const simContext = buildMacroSimContextWithRuleset(state.campaign);
  const { totalPopulation, adultPopulation } = summarizeCohortsPopulation(updatedCohorts, simContext);
  const nextSite = withCleanDemotedDeltas(
    {
      ...site,
      cohorts: updatedCohorts,
      population: totalPopulation,
      adultPopulation
    },
    nextDeltas
  );

  let nextState = updateSiteRecordInState(state, nextSite);

  const unpositionedItems = collectUnpositionedOwnedItemIds(nextState, entityId);
  nextState = releaseAllWorkerReservations(nextState, entityId);
  nextState = pruneDeadActorFromColonyRoles(nextState, entityId);
  for (const itemId of unpositionedItems) {
    nextState = removeEntity(nextState, itemId);
    removeActor(itemId);
  }
  nextState = removeEntity(nextState, entityId);
  removeActor(entityId);

  return {
    state: nextState,
    demoted: true,
    ...(delta !== undefined ? { storedDelta: delta } : {})
  };
}

/**
 * Batch-evaluates candidate entity IDs (typically on chunk eviction or finite area departure),
 * demoting eligible low-significance cohort residents back to Ring 2 while leaving protected NPCs intact.
 */
export function demoteEligibleCohortEntities(
  state: GameState,
  candidateIds: ReadonlyArray<EntityId>
): {
  readonly state: GameState;
  readonly demotedIds: ReadonlyArray<EntityId>;
  readonly skippedIds: ReadonlyArray<EntityId>;
} {
  let nextState = state;
  const demotedIds: EntityId[] = [];
  const skippedIds: EntityId[] = [];

  for (const entityId of candidateIds) {
    if (!nextState.components.has(entityId)) continue;
    const res = demoteEntityToCohort(nextState, entityId);
    nextState = res.state;
    if (res.demoted) {
      demotedIds.push(entityId);
    } else {
      skippedIds.push(entityId);
    }
  }

  return { state: nextState, demotedIds, skippedIds };
}

/**
 * Permanently reconciles the death of a promoted cohort NPC inside `processDeathSystem`:
 * removes `memberIndex` from `cohort.promotedIndices` **without** incrementing `cohort.count`,
 * clears any stale `demotedDeltas` entry, and refreshes `population`, `adultPopulation`, and `settlementCategoryId`.
 */
export function recordCohortMemberDeath(state: GameState, entityId: EntityId): GameState {
  const origin = getComponent(state, entityId, ComponentType.CohortOrigin) as CohortOriginComponent | undefined;
  if (!origin || !state.macroWorld) return state;

  const site = state.macroWorld.sites[origin.siteId];
  if (!site) return state;

  const existingCohorts = site.cohorts ?? [];
  const nextCohorts = existingCohorts
    .map((entry) =>
      entry.id === origin.cohortId
        ? {
            ...entry,
            promotedIndices: entry.promotedIndices.filter((idx) => idx !== origin.memberIndex)
          }
        : entry
    )
    .filter((entry) => entry.count > 0 || entry.promotedIndices.length > 0);

  const nextDeltas = (site.demotedDeltas ?? []).filter(
    (d) => !(d.cohortId === origin.cohortId && d.memberIndex === origin.memberIndex)
  );

  const simContext = buildMacroSimContextWithRuleset(state.campaign);
  const { totalPopulation, adultPopulation } = summarizeCohortsPopulation(nextCohorts, simContext);
  const categories = resolveMergedSettlementCategoriesForCampaign(state.campaign);
  const nextCategory = selectSettlementCategoryForPopulation(
    categories,
    adultPopulation,
    site.archetype,
    site.settlementCategoryId ?? state.campaign.rules.macroWorld?.defaultSettlementCategoryId
  );

  const nextSite = withCleanDemotedDeltas(
    {
      ...site,
      cohorts: nextCohorts,
      population: totalPopulation,
      adultPopulation,
      ...(nextCategory !== undefined ? { settlementCategoryId: nextCategory.id } : {})
    },
    nextDeltas
  );

  return updateSiteRecordInState(state, nextSite);
}

function isWalkableOpenResidentTile(state: Readonly<GameState>, x: number, y: number, z: number): boolean {
  if (!isInMapBounds(state.map, x, y, z)) return false;
  const tileDef = getTileDefAt(state, x, y, z);
  if (!tileDef || tileDef.walkable === false) return false;

  const occupants = getEntitiesAtPosition(state, x, y, z);
  for (const occId of occupants) {
    if (getComponent(state, occId, ComponentType.Actor) !== undefined) return false;
    const tags = getComponent(state, occId, ComponentType.Tags) as TagsComponent | undefined;
    if (tags?.tags.includes(TAG_SOLID)) return false;
    const structural = getComponent(state, occId, ComponentType.Structural) as StructuralComponent | undefined;
    if (structural && structural.isDoor === true && structural.isOpen !== true && structural.ruined !== true) {
      return false;
    }
  }
  return true;
}

function findAvailableResidentSpawnCoord(
  state: Readonly<GameState>,
  anchor: Readonly<VoxelCoord>,
  radius: number
): VoxelCoord | undefined {
  const z = anchor.z ?? 0;
  for (let r = 0; r <= radius; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = anchor.x + dx;
        const y = anchor.y + dy;
        if (isWalkableOpenResidentTile(state, x, y, z)) {
          return { x, y, z };
        }
      }
    }
  }
  return undefined;
}

function countActiveSiteCohortResidents(state: Readonly<GameState>, siteId: string): number {
  let count = 0;
  for (const entityId of state.entities) {
    const origin = getComponent(state, entityId, ComponentType.CohortOrigin) as CohortOriginComponent | undefined;
    if (origin?.siteId === siteId) {
      count += 1;
    }
  }
  return count;
}

/**
 * Idempotently materializes up to `maxResidents` active cohort residents for a waking settlement site,
 * prioritizing previously demoted memorable locals (`site.demotedDeltas`) before promoting fresh adult cohort members.
 */
export function materializeSiteCohortResidents(
  state: GameState,
  siteId: string,
  anchorCoord: Readonly<VoxelCoord>,
  maxResidents: number = COHORT_RESIDENT_DEFAULT_CAP_PER_SITE
): MaterializeCohortResidentsResult {
  const site = state.macroWorld?.sites[siteId];
  if (!site || !site.cohorts || site.cohorts.length === 0) {
    return { state, promotedEntityIds: [] };
  }

  const activeCount = countActiveSiteCohortResidents(state, siteId);
  let needed = Math.max(0, Math.floor(maxResidents) - activeCount);
  if (needed <= 0) {
    return { state, promotedEntityIds: [] };
  }

  let nextState = state;
  const promotedEntityIds: EntityId[] = [];

  const rankedDeltas = [...(site.demotedDeltas ?? [])].sort(
    (a, b) =>
      b.significanceScore - a.significanceScore ||
      b.lastDemotedTurn - a.lastDemotedTurn ||
      a.cohortId.localeCompare(b.cohortId) ||
      a.memberIndex - b.memberIndex
  );

  for (const delta of rankedDeltas) {
    if (needed <= 0) break;
    const latestSite = nextState.macroWorld?.sites[siteId];
    const matchingCohort = latestSite?.cohorts?.find((c) => c.id === delta.cohortId);
    if (!matchingCohort || matchingCohort.count <= 0 || matchingCohort.promotedIndices.includes(delta.memberIndex)) {
      continue;
    }

    const coord = findAvailableResidentSpawnCoord(nextState, anchorCoord, COHORT_SPAWN_SEARCH_RADIUS);
    if (!coord) break;

    const promoted = promoteCohortMemberToEntity(nextState, siteId, delta.cohortId, coord, delta.memberIndex);
    nextState = promoted.state;
    if (promoted.entityId !== undefined) {
      promotedEntityIds.push(promoted.entityId);
      needed -= 1;
    }
  }

  if (needed > 0) {
    const simContext = buildMacroSimContextWithRuleset(nextState.campaign);
    let safety = needed * COHORT_MATERIALIZE_SAFETY_MULTIPLIER;
    let cursor = 0;

    while (needed > 0 && safety > 0) {
      safety -= 1;
      const latestSite = nextState.macroWorld?.sites[siteId];
      const candidates = (latestSite?.cohorts ?? []).filter((c) => {
        if (c.count <= 0) return false;
        const summary = resolveStageSummary(simContext, c.speciesId);
        const stageMeta = summary.stages.find((s) => s.stageId === c.stageId);
        return !stageMeta?.isJuvenile;
      });
      if (candidates.length === 0) break;

      const sortedCandidates = [...candidates].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
      const chosenCohort = sortedCandidates[cursor % sortedCandidates.length]!;
      cursor += 1;

      const coord = findAvailableResidentSpawnCoord(nextState, anchorCoord, COHORT_SPAWN_SEARCH_RADIUS);
      if (!coord) break;

      const promoted = promoteCohortMemberToEntity(nextState, siteId, chosenCohort.id, coord);
      nextState = promoted.state;
      if (promoted.entityId !== undefined) {
        promotedEntityIds.push(promoted.entityId);
        needed -= 1;
      } else {
        break;
      }
    }
  }

  return { state: nextState, promotedEntityIds };
}

/**
 * Save-hygiene SPOC invoked by `pruneOrphanEntities`: removes stale `DemotedNotableEdge` targets
 * that are neither reachable nor archived as deceased, prunes deltas whose cohort is exhausted,
 * and enforces `MAX_DEMOTED_DELTAS_PER_SITE`.
 */
export function pruneDemotedDeltasOnSave(state: GameState, reachableEntityIds: ReadonlySet<EntityId>): GameState {
  const macro = state.macroWorld;
  if (!macro) return state;

  const deceased = state.deceasedActors ?? {};
  let changed = false;
  const nextSites: Record<string, MacroSiteRecord> = {};

  for (const [siteId, site] of Object.entries(macro.sites)) {
    const deltas = site.demotedDeltas;
    if (!deltas || deltas.length === 0) {
      nextSites[siteId] = site;
      continue;
    }

    const cohortsById = new Map((site.cohorts ?? []).map((c) => [c.id, c]));
    const sanitizedDeltas = deltas
      .filter((delta) => {
        const cohort = cohortsById.get(delta.cohortId);
        return cohort !== undefined && cohort.count > 0 && !cohort.promotedIndices.includes(delta.memberIndex);
      })
      .map((delta) => {
        const nextEdges = delta.notableEdges.filter(
          (edge) => reachableEntityIds.has(edge.targetEntityId) || deceased[String(edge.targetEntityId)] !== undefined
        );
        if (nextEdges.length !== delta.notableEdges.length) {
          changed = true;
          return { ...delta, notableEdges: nextEdges };
        }
        return delta;
      })
      .slice(0, MAX_DEMOTED_DELTAS_PER_SITE);

    if (sanitizedDeltas.length !== deltas.length) {
      changed = true;
    }

    nextSites[siteId] = withCleanDemotedDeltas(site, sanitizedDeltas);
  }

  if (!changed) return state;
  return {
    ...state,
    macroWorld: {
      ...macro,
      sites: nextSites
    }
  };
}

/**
 * Collects all `EntityId` references retained inside `MacroSiteRecord.demotedDeltas[].notableEdges`
 * so `computeSafeNextEntityId` on deserialization never reuses a referenced target ID.
 */
export function collectDemotedDeltaEntityIds(
  macroWorld: Readonly<MacroWorldState> | undefined,
  recordId: (id: EntityId) => void
): void {
  if (!macroWorld) return;
  for (const site of Object.values(macroWorld.sites)) {
    if (!site.demotedDeltas) continue;
    for (const delta of site.demotedDeltas) {
      for (const edge of delta.notableEdges) {
        recordId(edge.targetEntityId);
      }
    }
  }
}
