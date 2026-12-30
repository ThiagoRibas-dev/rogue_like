import {
  DEFAULT_DESIGNATION_PRIORITY,
  DesignationValidationMode,
  EFFECT_TYPE_SATIATE,
  JobBehaviorMode,
  JobTargetMode,
  MAX_NEED_VALUE,
  NEED_CRITICAL_THRESHOLD,
  NeedRecoveryDriver,
  PsychologyVerb,
  TAG_EDIBLE
} from '../constants/personality.constants.ts';
import { addComponent, getComponent } from '../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../core/ecs/ecs_spatial.ts';
import { resolveConstructionBlueprint } from '../systems/construction.system.ts';
import { formatDesignationKey, getActiveDesignationsForArea } from '../systems/labor/designation.system.ts';
import { resolveJobType, resolveJobTypeForDesignation, resolveJobTypes } from '../systems/labor/job_registry.ts';
import {
  entityResourceKey,
  isResourceReservedByOther,
  releaseReservation,
  tileResourceKey,
  tryAcquireReservation,
  workshopResourceKey
} from '../systems/labor/job_blackboard.ts';
import { findUnstockedHaulItems } from '../systems/labor/stockpile.system.ts';
import { collectShopStockItemIds, resolveNextRunnableBill } from '../systems/labor/workshop.system.ts';
import { resolveNeedDefinitions } from '../systems/psychology/needs.system.ts';
import type { LaborIngredient } from '../types/campaign/meta.ts';
import {
  ComponentType,
  type ActiveLaborJobState,
  type InventoryComponent,
  type ItemComponent,
  type LaborProfileComponent,
  type NeedsComponent,
  type PositionComponent,
  type TagsComponent
} from '../types/components.types.ts';
import type { LaborKind, VoxelCoord } from '../types/colony.types.ts';
import type { AIBehaviorFn } from '../types/ai.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { IntentType } from '../types/intents/intent.enum.ts';
import type { Intent } from '../types/intents/intent.union.ts';
import { computeHpaStepForActor } from './pathfinding_hpa.ts';

const PRIORITY_SCORE_BASE = 5;
const PRIORITY_SCORE_MULTIPLIER = 100;
const DEFAULT_LABOR_PRIORITY = DEFAULT_DESIGNATION_PRIORITY;
const DESIGNATION_PRIORITY_WEIGHT = 5;
const WORKSHOP_INPUT_HAUL_BONUS = 15;
const BUILD_INPUT_HAUL_BONUS = 10;
const PREFERRED_WORKPLACE_BONUS = 40;
const PREFERRED_JOB_TYPE_BONUS = 60;
const PREFERRED_PLACE_MATCH_RADIUS = 3;
const DEFAULT_LABOR_SEARCH_RADIUS = 24;
const VERTICAL_Z_DISTANCE_WEIGHT = 2;
const MAX_BUILD_LOCAL_RADIUS = 1;

/** Optional scoping preferences when scheduled `routine` delegates to colony labor. */
export interface LaborSelectionOptions {
  readonly preferredTargetCoord?: VoxelCoord | undefined;
  readonly preferredJobTypeId?: string | undefined;
}

function computeDist3D(a: VoxelCoord, b: VoxelCoord): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z) * VERTICAL_Z_DISTANCE_WEIGHT;
}

function resolveMoveStepToward(
  state: Readonly<GameState>,
  entityId: EntityId,
  from: VoxelCoord,
  goal: VoxelCoord,
  stopAdjacent: boolean
): Intent | null {
  const step = computeHpaStepForActor(state, entityId, from, goal, {
    stopAdjacent,
    avoidSteppingOnGoal: false,
    checkActorOccupancy: true
  });
  if (!step) return null;

  return {
    type: IntentType.Move,
    entityId,
    dx: step.dx,
    dy: step.dy,
    ...(step.dz !== undefined && step.dz !== 0 ? { dz: step.dz } : {})
  };
}

function findCarriedItemIndex(state: Readonly<GameState>, entityId: EntityId, targetItemEntityId: EntityId): number {
  const inv = getComponent(state, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!inv) return -1;
  return inv.items.indexOf(targetItemEntityId);
}

/**
 * Finds the first edible or satiate-effect item entity ID currently carried in `entityId`'s inventory.
 */
export function findEdibleInventoryItemId(state: Readonly<GameState>, entityId: EntityId): EntityId | undefined {
  const inv = getComponent(state, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!inv) return undefined;
  for (const itemId of inv.items) {
    const item = getComponent(state, itemId, ComponentType.Item) as ItemComponent | undefined;
    const def = item ? state.campaign.items[item.itemId] : undefined;
    const tags = (getComponent(state, itemId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    const effectType = def?.consumable?.effectId ? state.campaign.effects[def.consumable.effectId]?.type : undefined;
    if (def?.tags?.includes(TAG_EDIBLE) || tags.includes(TAG_EDIBLE) || effectType === EFFECT_TYPE_SATIATE) {
      return itemId;
    }
  }
  return undefined;
}

function itemMatchesBuildReq(state: Readonly<GameState>, itemEntityId: EntityId, req: LaborIngredient): boolean {
  const item = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!item) return false;
  if (req.itemId && item.itemId === req.itemId) return true;
  if (!req.tag) return false;
  const tags = (getComponent(state, itemEntityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  if (tags.includes(req.tag)) return true;
  return state.campaign.items[item.itemId]?.tags?.includes(req.tag) === true;
}

function findMissingBuildMaterialRemote(
  state: Readonly<GameState>,
  workerEntityId: EntityId,
  buildCoord: VoxelCoord,
  blueprintId: string | undefined
):
  | { readonly status: 'ready' }
  | { readonly status: 'haul'; readonly itemEntityId: EntityId; readonly sourceCoord: VoxelCoord }
  | { readonly status: 'missing' } {
  if (!blueprintId) return { status: 'ready' };
  const bp = resolveConstructionBlueprint(state, blueprintId);
  if (!bp || bp.requiredInputs.length === 0) return { status: 'ready' };

  const inv = getComponent(state, workerEntityId, ComponentType.Inventory) as InventoryComponent | undefined;
  const usedIds = new Set<EntityId>();
  let missingReq: LaborIngredient | undefined;

  for (const req of bp.requiredInputs) {
    let have = 0;
    for (const invItemId of inv?.items ?? []) {
      if (have >= req.count) break;
      if (usedIds.has(invItemId)) continue;
      if (itemMatchesBuildReq(state, invItemId, req)) {
        usedIds.add(invItemId);
        have += 1;
      }
    }
    if (have < req.count) {
      for (let dy = -MAX_BUILD_LOCAL_RADIUS; dy <= MAX_BUILD_LOCAL_RADIUS && have < req.count; dy++) {
        for (let dx = -MAX_BUILD_LOCAL_RADIUS; dx <= MAX_BUILD_LOCAL_RADIUS && have < req.count; dx++) {
          for (const gid of getEntitiesAtPosition(state, buildCoord.x + dx, buildCoord.y + dy, buildCoord.z)) {
            if (have >= req.count) break;
            if (usedIds.has(gid)) continue;
            if (itemMatchesBuildReq(state, gid, req)) {
              usedIds.add(gid);
              have += 1;
            }
          }
        }
      }
    }
    if (have < req.count && !missingReq) {
      missingReq = req;
    }
  }

  if (!missingReq) return { status: 'ready' };

  const shopStockIds = collectShopStockItemIds(state);
  for (const eid of state.entities) {
    if (shopStockIds.has(eid)) continue;
    const pos = getComponent(state, eid, ComponentType.Position) as PositionComponent | undefined;
    if (!pos) continue;
    const z = pos.z ?? 0;
    if (isResourceReservedByOther(state, entityResourceKey(eid), workerEntityId)) continue;
    if (itemMatchesBuildReq(state, eid, missingReq)) {
      return { status: 'haul', itemEntityId: eid, sourceCoord: { x: pos.x, y: pos.y, z } };
    }
  }

  return { status: 'missing' };
}

interface CandidateLaborJob {
  readonly score: number;
  readonly job: ActiveLaborJobState;
  readonly resourceKeys: ReadonlyArray<string>;
}

function getWorkerPriority(profile: LaborProfileComponent | undefined, kind: LaborKind): number {
  if (!profile) return DEFAULT_LABOR_PRIORITY;
  return profile.priorities[kind] ?? 0;
}

function resolveHighestPriorityJobByMode(
  state: Readonly<GameState>,
  profile: LaborProfileComponent | undefined,
  mode: JobBehaviorMode
): { readonly jobId: LaborKind | undefined; readonly priority: number } {
  const allJobs = Object.values(resolveJobTypes(state.campaign))
    .filter((j) => j.behaviorMode === mode)
    .sort((a, b) => a.id.localeCompare(b.id));
  let bestJobId: LaborKind | undefined;
  let bestPrio = 0;
  for (const job of allJobs) {
    const prio = getWorkerPriority(profile, job.id);
    if (prio > bestPrio || (bestJobId === undefined && prio > 0)) {
      bestPrio = prio;
      bestJobId = job.id;
    }
  }
  return { jobId: bestJobId ?? allJobs[0]?.id, priority: bestPrio };
}

function buildCandidateJobs(
  state: Readonly<GameState>,
  entityId: EntityId,
  from: VoxelCoord,
  searchRadius: number,
  options?: LaborSelectionOptions
): ReadonlyArray<CandidateLaborJob> {
  const profile = getComponent(state, entityId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
  const areaId = state.currentAreaId;
  const candidates: CandidateLaborJob[] = [];

  const haulJob = resolveHighestPriorityJobByMode(state, profile, JobBehaviorMode.Haul);
  const haulJobKind: LaborKind = haulJob.jobId ?? JobBehaviorMode.Haul;
  const haulPrio = haulJob.priority;
  const bestCraftJob = resolveHighestPriorityJobByMode(state, profile, JobBehaviorMode.Craft);

  // 1. Spatial tile designations routed through declarative JobTypeDefinition registry
  for (const d of getActiveDesignationsForArea(state, areaId)) {
    const jobDef = resolveJobTypeForDesignation(state.campaign, d.kind);
    const laborKind: LaborKind = jobDef?.id ?? haulJobKind;
    const prio = getWorkerPriority(profile, laborKind);
    const isBuildCheck =
      jobDef?.validationRule?.mode === DesignationValidationMode.BlueprintNonSolid || d.blueprintId !== undefined;
    if (prio <= 0 && !(isBuildCheck && haulPrio > 0)) continue;

    const targetCoord: VoxelCoord = { x: d.x, y: d.y, z: d.z };
    const tileKey = tileResourceKey(areaId, d.x, d.y, d.z);
    if (isResourceReservedByOther(state, tileKey, entityId)) continue;

    if (isBuildCheck) {
      const matCheck = findMissingBuildMaterialRemote(state, entityId, targetCoord, d.blueprintId);
      if (matCheck.status === 'haul') {
        if (haulPrio > 0) {
          const dist = computeDist3D(from, matCheck.sourceCoord);
          if (dist <= searchRadius) {
            const itemKey = entityResourceKey(matCheck.itemEntityId);
            if (!isResourceReservedByOther(state, itemKey, entityId)) {
              candidates.push({
                score:
                  (PRIORITY_SCORE_BASE - haulPrio) * PRIORITY_SCORE_MULTIPLIER -
                  dist -
                  d.priority * DESIGNATION_PRIORITY_WEIGHT +
                  BUILD_INPUT_HAUL_BONUS,
                resourceKeys: [itemKey],
                job: {
                  jobId: `haul_build:${d.id}:${matCheck.itemEntityId}`,
                  kind: haulJobKind,
                  phase: 'fetch_item',
                  targetCoord: matCheck.sourceCoord,
                  carriedItemEntityId: matCheck.itemEntityId,
                  destinationCoord: targetCoord,
                  reservedResourceKeys: [itemKey]
                }
              });
            }
          }
        }
        continue;
      }
      if (matCheck.status === 'missing') continue;
    }

    if (prio <= 0) continue;
    const dist = computeDist3D(from, targetCoord);
    if (dist > searchRadius) continue;

    candidates.push({
      score: (PRIORITY_SCORE_BASE - prio) * PRIORITY_SCORE_MULTIPLIER - dist - d.priority * DESIGNATION_PRIORITY_WEIGHT,
      resourceKeys: [tileKey],
      job: {
        jobId: `desig:${d.id}`,
        kind: laborKind,
        phase: 'move_to_target',
        targetCoord,
        ...(d.targetEntityId !== undefined ? { targetEntityId: d.targetEntityId } : {}),
        ...(d.blueprintId !== undefined ? { blueprintId: d.blueprintId } : {}),
        reservedResourceKeys: [tileKey]
      }
    });
  }

  // 2. Workshop crafting DAG bills & input hauling (open across all JobBehaviorMode.Craft job types)
  if (state.colonyState && (bestCraftJob.priority > 0 || haulPrio > 0)) {
    for (const ws of Object.values(state.colonyState.workshops)) {
      if (ws.areaId !== areaId) continue;
      const wsKey = workshopResourceKey(ws.workshopEntityId);
      if (isResourceReservedByOther(state, wsKey, entityId)) continue;
      const resolution = resolveNextRunnableBill(state, ws.workshopEntityId, entityId);
      if (!resolution) continue;

      const skillCraftDef = resolution.recipe.skillId
        ? resolveJobType(state.campaign, resolution.recipe.skillId)
        : undefined;
      const craftJobKind: LaborKind =
        skillCraftDef?.behaviorMode === JobBehaviorMode.Craft
          ? skillCraftDef.id
          : (bestCraftJob.jobId ?? JobBehaviorMode.Craft);
      const effectiveCraftPrio =
        skillCraftDef?.behaviorMode === JobBehaviorMode.Craft
          ? Math.max(getWorkerPriority(profile, skillCraftDef.id), bestCraftJob.priority)
          : bestCraftJob.priority;

      if (resolution.mode === 'craft' && effectiveCraftPrio > 0) {
        const dist = computeDist3D(from, resolution.workshopCoord);
        if (dist <= searchRadius) {
          candidates.push({
            score: (PRIORITY_SCORE_BASE - effectiveCraftPrio) * PRIORITY_SCORE_MULTIPLIER - dist,
            resourceKeys: [wsKey],
            job: {
              jobId: `craft:${ws.workshopEntityId}:${resolution.bill.billId}`,
              kind: craftJobKind,
              phase: 'move_to_target',
              targetCoord: resolution.workshopCoord,
              targetEntityId: ws.workshopEntityId,
              workshopEntityId: ws.workshopEntityId,
              billId: resolution.bill.billId,
              reservedResourceKeys: [wsKey]
            }
          });
        }
      } else if (resolution.mode === 'haul_input' && haulPrio > 0) {
        const dist = computeDist3D(from, resolution.sourceCoord);
        if (dist <= searchRadius) {
          const itemKey = entityResourceKey(resolution.sourceItemEntityId);
          if (!isResourceReservedByOther(state, itemKey, entityId)) {
            candidates.push({
              score: (PRIORITY_SCORE_BASE - haulPrio) * PRIORITY_SCORE_MULTIPLIER - dist + WORKSHOP_INPUT_HAUL_BONUS,
              resourceKeys: [itemKey],
              job: {
                jobId: `haul_in:${resolution.sourceItemEntityId}`,
                kind: haulJobKind,
                phase: 'fetch_item',
                targetCoord: resolution.sourceCoord,
                carriedItemEntityId: resolution.sourceItemEntityId,
                destinationCoord: resolution.workshopCoord,
                reservedResourceKeys: [itemKey]
              }
            });
          }
        }
      }
    }
  }

  // 3. General stockpile hauling
  if (haulPrio > 0) {
    for (const h of findUnstockedHaulItems(state, entityId)) {
      const dist = computeDist3D(from, h.sourceCoord);
      if (dist > searchRadius) continue;
      const itemKey = entityResourceKey(h.itemEntityId);
      const cellKey = tileResourceKey(areaId, h.targetCoord.x, h.targetCoord.y, h.targetCoord.z);
      if (isResourceReservedByOther(state, itemKey, entityId) || isResourceReservedByOther(state, cellKey, entityId)) {
        continue;
      }
      candidates.push({
        score: (PRIORITY_SCORE_BASE - haulPrio) * PRIORITY_SCORE_MULTIPLIER - dist,
        resourceKeys: [itemKey, cellKey],
        job: {
          jobId: `haul:${h.itemEntityId}`,
          kind: haulJobKind,
          phase: 'fetch_item',
          targetCoord: h.sourceCoord,
          carriedItemEntityId: h.itemEntityId,
          destinationCoord: h.targetCoord,
          reservedResourceKeys: [itemKey, cellKey]
        }
      });
    }
  }

  if (options?.preferredTargetCoord || options?.preferredJobTypeId) {
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i]!;
      let bonus = 0;
      if (options.preferredJobTypeId && cand.job.kind === options.preferredJobTypeId) {
        bonus += PREFERRED_JOB_TYPE_BONUS;
      }
      if (
        options.preferredTargetCoord &&
        computeDist3D(cand.job.targetCoord, options.preferredTargetCoord) <= PREFERRED_PLACE_MATCH_RADIUS
      ) {
        bonus += PREFERRED_WORKPLACE_BONUS;
      }
      if (bonus > 0) {
        candidates[i] = { ...cand, score: cand.score + bonus };
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

function produceIntentForJob(
  state: GameState,
  entityId: EntityId,
  from: VoxelCoord,
  job: ActiveLaborJobState
): { readonly state: GameState; readonly intent: Intent | null; readonly clearJob: boolean } {
  const jobDef = resolveJobType(state.campaign, job.kind);
  const behaviorMode =
    jobDef?.behaviorMode ??
    (job.carriedItemEntityId !== undefined
      ? JobBehaviorMode.Haul
      : job.workshopEntityId !== undefined
        ? JobBehaviorMode.Craft
        : JobBehaviorMode.Designation);

  if (
    behaviorMode === JobBehaviorMode.Haul &&
    job.carriedItemEntityId !== undefined &&
    job.destinationCoord !== undefined
  ) {
    const carriedIdx = findCarriedItemIndex(state, entityId, job.carriedItemEntityId);
    if (carriedIdx >= 0) {
      const dropAdjacent = job.jobId.startsWith('haul_build:') || job.jobId.startsWith('haul_in:');
      const atDropSpot = dropAdjacent
        ? Math.max(Math.abs(from.x - job.destinationCoord.x), Math.abs(from.y - job.destinationCoord.y)) <= 1 &&
          from.z === job.destinationCoord.z
        : from.x === job.destinationCoord.x && from.y === job.destinationCoord.y && from.z === job.destinationCoord.z;
      if (atDropSpot) {
        return {
          state,
          intent: { type: IntentType.Drop, entityId, itemIndex: carriedIdx },
          clearJob: true
        };
      }
      const move = resolveMoveStepToward(state, entityId, from, job.destinationCoord, dropAdjacent);
      return { state, intent: move, clearJob: move === null };
    }

    const itemPos = getComponent(state, job.carriedItemEntityId, ComponentType.Position) as
      PositionComponent | undefined;
    if (!itemPos) {
      return { state, intent: null, clearJob: true };
    }
    const itemCoord: VoxelCoord = { x: itemPos.x, y: itemPos.y, z: itemPos.z ?? 0 };
    if (from.x === itemCoord.x && from.y === itemCoord.y && from.z === itemCoord.z) {
      return {
        state,
        intent: { type: IntentType.PickUp, entityId, itemEntityId: job.carriedItemEntityId },
        clearJob: false
      };
    }
    const move = resolveMoveStepToward(state, entityId, from, itemCoord, false);
    return { state, intent: move, clearJob: move === null };
  }

  if (behaviorMode === JobBehaviorMode.Craft && job.workshopEntityId !== undefined) {
    const dist = Math.max(Math.abs(from.x - job.targetCoord.x), Math.abs(from.y - job.targetCoord.y));
    if (dist <= 1 && from.z === job.targetCoord.z) {
      return {
        state,
        intent: {
          type: IntentType.Apply,
          entityId,
          verb: jobDef?.applyVerb ?? PsychologyVerb.Craft,
          target: { type: 'entity', entityId: job.workshopEntityId }
        },
        clearJob: false
      };
    }
    const move = resolveMoveStepToward(state, entityId, from, job.targetCoord, true);
    return { state, intent: move, clearJob: move === null };
  }

  const dist = Math.max(Math.abs(from.x - job.targetCoord.x), Math.abs(from.y - job.targetCoord.y));
  if (dist <= 1 && from.z === job.targetCoord.z) {
    const desigKey = formatDesignationKey(state.currentAreaId, job.targetCoord.x, job.targetCoord.y, job.targetCoord.z);
    const desig = state.colonyState?.designations[desigKey];
    const isMultiVerbDesignation = (jobDef?.designationKinds.length ?? 0) > 1 && desig !== undefined;
    const verb = isMultiVerbDesignation ? desig.kind : (jobDef?.applyVerb ?? job.kind);
    const targetEntityId = job.targetEntityId;
    const isEntityTarget = jobDef?.targetMode === JobTargetMode.Entity && targetEntityId !== undefined;
    const target = isEntityTarget
      ? ({ type: 'entity', entityId: targetEntityId } as const)
      : ({ type: 'tile', x: job.targetCoord.x, y: job.targetCoord.y, z: job.targetCoord.z } as const);
    return {
      state,
      intent: { type: IntentType.Apply, entityId, verb, target },
      clearJob: true
    };
  }

  const move = resolveMoveStepToward(state, entityId, from, job.targetCoord, true);
  return { state, intent: move, clearJob: move === null };
}

function hasCriticalHungerNeed(state: Readonly<GameState>, needs: NeedsComponent | undefined): boolean {
  if (!needs) return false;
  const needDefs = resolveNeedDefinitions(state.campaign);
  for (const [needId, meter] of Object.entries(needs.needs)) {
    if (needDefs[needId]?.recoveryDriver === NeedRecoveryDriver.HungerSync) {
      if ((meter.current ?? MAX_NEED_VALUE) <= NEED_CRITICAL_THRESHOLD) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Evaluates and commits an autonomous colony labor step (with atomic blackboard reservation tracking)
 * for `entityId`, emitting a standard `Move`, `PickUp`, `Drop`, or `Apply` intent.
 */
export function selectAndReserveLaborAction(
  state: GameState,
  entityId: EntityId,
  searchRadius: number = DEFAULT_LABOR_SEARCH_RADIUS,
  options?: LaborSelectionOptions
): { readonly state: GameState; readonly intent: Intent | null } {
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) return { state, intent: null };
  const from: VoxelCoord = { x: pos.x, y: pos.y, z: pos.z ?? 0 };

  // Emergency self-care if any HungerSync need meter is critically low and actor carries food
  const needs = getComponent(state, entityId, ComponentType.Needs) as NeedsComponent | undefined;
  if (hasCriticalHungerNeed(state, needs)) {
    const foodId = findEdibleInventoryItemId(state, entityId);
    if (foodId !== undefined) {
      return {
        state,
        intent: {
          type: IntentType.Apply,
          entityId,
          verb: PsychologyVerb.Eat,
          target: { type: 'item', itemEntityId: foodId }
        }
      };
    }
  }

  let nextState = state;
  const profile = getComponent(nextState, entityId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
  let activeJob = profile?.activeJob;

  if (activeJob) {
    const activeJobMode = resolveJobType(nextState.campaign, activeJob.kind)?.behaviorMode;
    if (activeJob.workshopEntityId !== undefined && activeJobMode === JobBehaviorMode.Craft) {
      const billReady = resolveNextRunnableBill(nextState, activeJob.workshopEntityId, entityId);
      if (!billReady || billReady.mode !== 'craft') {
        nextState = releaseReservation(nextState, activeJob.reservedResourceKeys, entityId);
        activeJob = undefined;
      }
    } else if (activeJob.jobId.startsWith('desig:')) {
      const dKey = formatDesignationKey(
        nextState.currentAreaId,
        activeJob.targetCoord.x,
        activeJob.targetCoord.y,
        activeJob.targetCoord.z
      );
      if (!nextState.colonyState?.designations[dKey]) {
        nextState = releaseReservation(nextState, activeJob.reservedResourceKeys, entityId);
        activeJob = undefined;
      }
    }
    if (!activeJob && profile?.activeJob) {
      const { activeJob: _cleared, ...restProfile } = profile;
      nextState = addComponent(nextState, entityId, restProfile);
    }
  }

  if (activeJob) {
    const exec = produceIntentForJob(nextState, entityId, from, activeJob);
    nextState = exec.state;
    if (exec.clearJob) {
      nextState = releaseReservation(nextState, activeJob.reservedResourceKeys, entityId);
      const latestProfile = getComponent(nextState, entityId, ComponentType.LaborProfile) as
        LaborProfileComponent | undefined;
      if (latestProfile?.activeJob) {
        const { activeJob: _cleared, ...restProfile } = latestProfile;
        nextState = addComponent(nextState, entityId, restProfile);
      }
    }
    if (exec.intent !== null) {
      return { state: nextState, intent: exec.intent };
    }
    activeJob = undefined;
  }

  const candidates = buildCandidateJobs(nextState, entityId, from, searchRadius, options);
  for (const chosen of candidates) {
    const acq = tryAcquireReservation(nextState, chosen.resourceKeys, chosen.job.jobId, entityId);
    if (!acq.acquired) continue;

    const reservedState = acq.state;
    const exec = produceIntentForJob(reservedState, entityId, from, chosen.job);
    if (exec.intent === null) {
      nextState = releaseReservation(reservedState, chosen.resourceKeys, entityId);
      continue;
    }

    nextState = exec.state;
    if (exec.clearJob) {
      nextState = releaseReservation(nextState, chosen.resourceKeys, entityId);
      const latestProfile = getComponent(nextState, entityId, ComponentType.LaborProfile) as
        LaborProfileComponent | undefined;
      if (latestProfile?.activeJob) {
        const { activeJob: _cleared, ...restProfile } = latestProfile;
        nextState = addComponent(nextState, entityId, restProfile);
      }
    } else if (profile) {
      const latestProfile = getComponent(nextState, entityId, ComponentType.LaborProfile) as
        LaborProfileComponent | undefined;
      if (latestProfile) {
        nextState = addComponent(nextState, entityId, { ...latestProfile, activeJob: chosen.job });
      }
    }
    return { state: nextState, intent: exec.intent };
  }

  return { state: nextState, intent: null };
}

/**
 * Pure, zero-mutation SPOC query checking whether `entityId` currently has either an active labor job
 * or at least one claimable colony job (designation, runnable workshop bill, or haul task) within `searchRadius`.
 * Consumed by `UtilityConsiderationKind.HasAvailableJob` in `ai.system.ts`.
 */
export function hasAvailableLaborJobForActor(
  state: Readonly<GameState>,
  entityId: EntityId,
  searchRadius: number = DEFAULT_LABOR_SEARCH_RADIUS
): boolean {
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) return false;

  const profile = getComponent(state, entityId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
  if (profile?.activeJob) {
    const activeJob = profile.activeJob;
    const activeJobMode = resolveJobType(state.campaign, activeJob.kind)?.behaviorMode;
    if (activeJob.workshopEntityId !== undefined && activeJobMode === JobBehaviorMode.Craft) {
      const billReady = resolveNextRunnableBill(state, activeJob.workshopEntityId, entityId);
      if (billReady && billReady.mode === 'craft') return true;
    } else if (activeJob.jobId.startsWith('desig:')) {
      const dKey = formatDesignationKey(
        state.currentAreaId,
        activeJob.targetCoord.x,
        activeJob.targetCoord.y,
        activeJob.targetCoord.z
      );
      if (state.colonyState?.designations[dKey]) return true;
    } else {
      return true;
    }
  }

  const from: VoxelCoord = { x: pos.x, y: pos.y, z: pos.z ?? 0 };
  return buildCandidateJobs(state, entityId, from, searchRadius).length > 0;
}

/**
 * Stateful {@link AIBehaviorFn} registered in `BEHAVIOR_REGISTRY['labor']`.
 * Selects the next labor step for an autonomous colonist/NPC while preserving reservation state.
 */
export const laborBehavior: AIBehaviorFn = (
  state: GameState,
  entityId: EntityId,
  params: Readonly<Record<string, unknown>>
) => {
  const searchRadius =
    typeof params['searchRadius'] === 'number' ? params['searchRadius'] : DEFAULT_LABOR_SEARCH_RADIUS;
  return selectAndReserveLaborAction(state, entityId, searchRadius);
};
