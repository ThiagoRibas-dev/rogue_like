import { getComponent, queryEntities } from '../../core/ecs/ecs_core.ts';
import { spawnItem } from '../../core/ecs/ecs_item_promoter.ts';
import { spawnEntity } from '../../core/ecs/ecs_spawner.ts';
import { rng } from '../../core/rng.ts';
import { runEncounterDirector } from '../../map/encounter_director.ts';
import { resolveAreaEnvironmentProfile, resolveAreaRestPressure } from '../world_clock.system.ts';
import type { AreaDefinition } from '../../types/campaign.types.ts';
import type { RoomBounds } from '../../types/encounter.types.ts';
import { GameEventType } from '../../types/events.types.ts';
import {
  ComponentType,
  type Component,
  type DirectorBudgetComponent,
  type PositionComponent,
  type TagsComponent,
  type AgreementComponent,
  type FighterComponent,
  type TemplateComponent
} from '../../types/components.types.ts';
import {
  type AreaData,
  type EntityId,
  type GameMap,
  type GameState,
  type PersistentEntityRecord
} from '../../types/game-state.types.ts';
import { findRandomWalkableCoord } from '../../map/map_accessor.ts';

/**
 * Collects unfulfilled minion Agreements targeting the specified area across both active and persistent entities.
 */
export function collectReservedTokensForArea(
  state: GameState,
  targetAreaId: string
): Array<{ templateId: string; minionId: EntityId }> {
  const reservedTokens: Array<{ templateId: string; minionId: EntityId }> = [];
  for (const [entityId, comps] of state.components.entries()) {
    const agreement = comps[ComponentType.Agreement] as AgreementComponent | undefined;
    if (agreement && agreement.targetAreaId === targetAreaId && !agreement.isFulfilled) {
      const template = comps[ComponentType.Template] as TemplateComponent | undefined;
      if (template) {
        reservedTokens.push({ templateId: template.templateId, minionId: entityId });
      }
    }
  }
  for (const [entityId, record] of state.persistentEntities.entries()) {
    const agreement = record.components[ComponentType.Agreement] as AgreementComponent | undefined;
    if (agreement && agreement.targetAreaId === targetAreaId && !agreement.isFulfilled) {
      const template = record.components[ComponentType.Template] as TemplateComponent | undefined;
      if (template) {
        reservedTokens.push({ templateId: template.templateId, minionId: entityId });
      }
    }
  }
  return reservedTokens;
}

/**
 * Builds the Encounter Director context for a target area (player level, area mutations, reserved tokens).
 */
export function buildAreaDirectorContext(
  state: GameState,
  targetAreaId: string,
  includeReservedTokens: boolean
): {
  playerLevel: number;
  tokenPool: Set<string>;
  areaMutation: { addedTags: ReadonlyArray<string>; budgetModifier: number } | undefined;
  reservedTokens: Array<{ templateId: string; minionId: EntityId }>;
} {
  const players = queryEntities(state, [ComponentType.Player, ComponentType.Fighter]);
  const playerLevel =
    players[0] !== undefined
      ? (getComponent(state, players[0], ComponentType.Fighter) as FighterComponent | undefined)?.level || 1
      : 1;

  let areaMutation: { addedTags: ReadonlyArray<string>; budgetModifier: number } | undefined = undefined;
  const envProfile = resolveAreaEnvironmentProfile(state, targetAreaId);
  const envAndTimeTags = [`time:${envProfile.clock.phaseId}`, `env:${envProfile.environmentType}`];
  const areaEntId = state.areaEntityIds[targetAreaId];
  if (areaEntId) {
    const tagsComp = getComponent(state, areaEntId, ComponentType.Tags) as TagsComponent | undefined;
    const budgetComp = getComponent(state, areaEntId, ComponentType.DirectorBudget) as
      DirectorBudgetComponent | undefined;
    areaMutation = {
      addedTags: Array.from(new Set([...(tagsComp?.tags ?? []), ...envAndTimeTags])),
      budgetModifier: budgetComp ? budgetComp.budgetModifier : 0
    };
  } else {
    areaMutation = {
      addedTags: envAndTimeTags,
      budgetModifier: 0
    };
  }

  return {
    playerLevel,
    tokenPool: new Set<string>(),
    areaMutation,
    reservedTokens: includeReservedTokens ? collectReservedTokensForArea(state, targetAreaId) : []
  };
}

/**
 * Applies the wake-phase reinforcement pass (placing unfulfilled Agreement minions) and checks respawn timers.
 */
export function wakeSavedAreaFloor(
  state: GameState,
  targetAreaId: string,
  targetMap: GameMap,
  targetRooms: ReadonlyArray<RoomBounds>,
  initialEntities: ReadonlyArray<EntityId>,
  initialComponents: Map<EntityId, Readonly<Record<string, Component>>>,
  nextPersistentEntities: Map<EntityId, PersistentEntityRecord>,
  initialLastSpawnTurn: number,
  nextAreas?: ReadonlyMap<string, AreaData>
): {
  state: GameState;
  nextEntities: ReadonlyArray<EntityId>;
  nextComponents: Map<EntityId, Readonly<Record<string, Component>>>;
  targetLastSpawnTurn: number;
} {
  let nextState = state;
  let nextEntities = [...initialEntities];
  let nextComponents = new Map(initialComponents);
  let targetLastSpawnTurn = initialLastSpawnTurn;

  const reservedTokens = collectReservedTokensForArea(nextState, targetAreaId);
  if (reservedTokens.length > 0) {
    const occupiedCoords = new Set<string>();
    for (const id of nextEntities) {
      const pos = nextComponents.get(id)?.[ComponentType.Position] as PositionComponent | undefined;
      if (pos) {
        occupiedCoords.add(`${pos.x},${pos.y}`);
      }
    }

    for (const token of reservedTokens) {
      const tempStateForSampling: GameState = { ...nextState, map: targetMap };
      for (let attempt = 0; attempt < 100; attempt++) {
        const sampled = findRandomWalkableCoord(tempStateForSampling, () => rng.getUniform(), 1);
        if (sampled && !occupiedCoords.has(`${sampled.x},${sampled.y}`)) {
          const rx = sampled.x;
          const ry = sampled.y;
          const minionComps =
            nextState.components.get(token.minionId) || nextState.persistentEntities.get(token.minionId)?.components;
          if (minionComps) {
            const updatedAgreement: AgreementComponent = {
              ...(minionComps[ComponentType.Agreement] as AgreementComponent),
              isFulfilled: true
            };

            const finalComps = {
              ...minionComps,
              [ComponentType.Position]: { type: ComponentType.Position, x: rx, y: ry } as PositionComponent,
              [ComponentType.Agreement]: updatedAgreement
            };

            if (!nextEntities.includes(token.minionId)) {
              nextEntities = [...nextEntities, token.minionId];
            }
            nextComponents.set(token.minionId, finalComps);
            occupiedCoords.add(`${rx},${ry}`);
            nextPersistentEntities.delete(token.minionId);
            break;
          }
        }
      }
    }
  }

  // Check Respawn Timer with elapsed-cycle CR budget escalation
  const areaDef = nextState.campaign.areas[targetAreaId];
  const effectiveWakeRespawnTimer = areaDef?.respawnTimerTurns
    ? computeEffectiveRespawnTimerTurns(nextState, targetAreaId, areaDef.respawnTimerTurns)
    : undefined;
  if (
    areaDef &&
    effectiveWakeRespawnTimer !== undefined &&
    nextState.globalTurn - targetLastSpawnTurn >= effectiveWakeRespawnTimer
  ) {
    const existingEntities = Array.from(nextComponents.entries())
      .map(([_id, comps]) => {
        const template = comps[ComponentType.Template] as TemplateComponent | undefined;
        const pos = comps[ComponentType.Position] as PositionComponent | undefined;
        return template && pos ? { templateId: template.templateId, x: pos.x, y: pos.y } : null;
      })
      .filter((e): e is { templateId: string; x: number; y: number } => e !== null);

    const directorContext = buildAreaDirectorContextWithEscalation(
      nextState,
      targetAreaId,
      false,
      areaDef,
      targetLastSpawnTurn
    );
    const directorResult = runEncounterDirector(
      nextState.campaign,
      areaDef,
      targetMap,
      targetRooms,
      existingEntities,
      directorContext
    );

    if (directorResult.newEntities.length > 0) {
      let tempState: GameState = {
        ...nextState,
        entities: nextEntities,
        components: nextComponents,
        map: targetMap,
        areas: nextAreas ?? nextState.areas,
        persistentEntities: nextPersistentEntities
      };

      for (const ent of directorResult.newEntities) {
        if (nextState.campaign.items[ent.templateId]) {
          [tempState] = spawnItem(tempState, ent.templateId, ent.x, ent.y);
        } else if (nextState.campaign.entities[ent.templateId]) {
          [tempState] = spawnEntity(tempState, ent.templateId, ent.x, ent.y, ent.dynamicTraits);
        } else {
          console.warn(`Director placed template ${ent.templateId} not found in registries.`);
        }
      }

      nextEntities = [...tempState.entities];
      nextComponents = tempState.components as Map<EntityId, Readonly<Record<string, Component>>>;

      nextState = {
        ...nextState,
        nextEntityId: tempState.nextEntityId,
        nextItemInstanceId: tempState.nextItemInstanceId,
        events: [
          ...nextState.events,
          {
            type: GameEventType.AreaRespawned,
            areaId: targetAreaId,
            newEntitiesSpawned: directorResult.newEntities.length
          }
        ]
      };
    }

    targetLastSpawnTurn = nextState.globalTurn;
  }

  return {
    state: nextState,
    nextEntities,
    nextComponents,
    targetLastSpawnTurn
  };
}

function computeEffectiveRespawnTimerTurns(
  state: GameState,
  areaId: string,
  baseTimerTurns: number
): number | undefined {
  const mult = resolveAreaRestPressure(state, areaId).respawnRateMultiplier;
  if (mult <= 0) return undefined;
  return Math.max(1, Math.round(baseTimerTurns / mult));
}

/**
 * Computes Director context enriched with elapsed-cycle respawn budget escalation so areas
 * spawn stronger or more numerous enemies after long stretches of elapsed world time.
 */
function buildAreaDirectorContextWithEscalation(
  state: GameState,
  targetAreaId: string,
  includeReservedTokens: boolean,
  areaDef: AreaDefinition,
  lastSpawnTurn: number
): ReturnType<typeof buildAreaDirectorContext> {
  const base = buildAreaDirectorContext(state, targetAreaId, includeReservedTokens);
  if (!areaDef.respawnTimerTurns || areaDef.respawnTimerTurns <= 0) return base;
  const effectiveTimer = computeEffectiveRespawnTimerTurns(state, targetAreaId, areaDef.respawnTimerTurns);
  if (effectiveTimer === undefined || effectiveTimer <= 0) return base;

  const elapsedTurns = Math.max(0, state.globalTurn - lastSpawnTurn);
  const elapsedCycles = Math.floor(elapsedTurns / effectiveTimer);
  const extraCycles = Math.max(0, elapsedCycles - 1);
  const perCycle = areaDef.respawnEscalationPerCycle ?? 0;
  if (extraCycles <= 0 || perCycle <= 0) return base;

  const rawEscalation = extraCycles * perCycle;
  const bonusBudget =
    areaDef.maxRespawnEscalation !== undefined ? Math.min(areaDef.maxRespawnEscalation, rawEscalation) : rawEscalation;

  return {
    ...base,
    areaMutation: {
      addedTags: base.areaMutation?.addedTags ?? [],
      budgetModifier: (base.areaMutation?.budgetModifier ?? 0) + bonusBudget
    }
  };
}

/**
 * Evaluates and triggers lazy Encounter Director respawn on the currently active area
 * after bulk world time advancement (such as resting or waiting) if `respawnTimerTurns` elapsed.
 */
export function triggerActiveAreaRespawnIfDue(state: GameState): {
  readonly state: GameState;
  readonly spawnedCount: number;
} {
  const areaDef = state.campaign.areas[state.currentAreaId];
  if (!areaDef?.respawnTimerTurns || areaDef.tags?.includes('safe')) {
    return { state, spawnedCount: 0 };
  }
  const effectiveTimer = computeEffectiveRespawnTimerTurns(state, state.currentAreaId, areaDef.respawnTimerTurns);
  if (effectiveTimer === undefined) {
    return { state, spawnedCount: 0 };
  }
  const elapsed = state.globalTurn - (state.lastSpawnTurn ?? 0);
  if (elapsed < effectiveTimer) {
    return { state, spawnedCount: 0 };
  }

  const existingEntities = Array.from(state.components.entries())
    .map(([_id, comps]) => {
      const template = comps[ComponentType.Template] as TemplateComponent | undefined;
      const pos = comps[ComponentType.Position] as PositionComponent | undefined;
      return template && pos ? { templateId: template.templateId, x: pos.x, y: pos.y } : null;
    })
    .filter((e): e is { templateId: string; x: number; y: number } => e !== null);

  const directorContext = buildAreaDirectorContextWithEscalation(
    state,
    state.currentAreaId,
    false,
    areaDef,
    state.lastSpawnTurn ?? 0
  );
  const directorResult = runEncounterDirector(
    state.campaign,
    areaDef,
    state.map,
    state.activeRooms ?? [],
    existingEntities,
    directorContext
  );

  let nextState = { ...state, lastSpawnTurn: state.globalTurn };
  let spawnedCount = 0;

  for (const ent of directorResult.newEntities) {
    if (nextState.campaign.items[ent.templateId]) {
      [nextState] = spawnItem(nextState, ent.templateId, ent.x, ent.y);
      spawnedCount++;
    } else if (nextState.campaign.entities[ent.templateId]) {
      [nextState] = spawnEntity(nextState, ent.templateId, ent.x, ent.y, ent.dynamicTraits);
      spawnedCount++;
    }
  }

  return { state: nextState, spawnedCount };
}

/** Per-group spawn budget telemetry produced by {@link evaluateSpawnDensityBudget} (`M219`). */
export interface SpawnGroupBudgetEvaluation {
  readonly groupId: string;
  readonly currentCount: number;
  readonly maxBudget: number;
  readonly deficit: number;
  readonly excess: number;
}

/** Area-wide spawn population and chunk-density budget summary (`M219`). */
export interface SpawnDensityBudgetReport {
  readonly areaId: string;
  readonly totalActiveNonPlayerActors: number;
  readonly activeChunkCount: number;
  readonly globalDensityCeiling: number;
  readonly remainingGlobalCapacity: number;
  readonly groups: Readonly<Record<string, SpawnGroupBudgetEvaluation>>;
  readonly rebalanceRequired: boolean;
}

const DEFAULT_SPAWN_REBALANCE_MIN_RATIO = 0.5;
const DEFAULT_CHUNK_EDGE_TILES = 16;

function resolveActiveChunkCount(state: Readonly<GameState>): number {
  const chunkGrid = state.map.chunkGrid;
  if (chunkGrid) {
    return Math.max(1, chunkGrid.chunks.size);
  }
  const chunksX = Math.max(1, Math.ceil(state.map.width / DEFAULT_CHUNK_EDGE_TILES));
  const chunksY = Math.max(1, Math.ceil(state.map.height / DEFAULT_CHUNK_EDGE_TILES));
  return chunksX * chunksY;
}

function resolveEntitySpawnGroup(state: Readonly<GameState>, entityId: EntityId): string | undefined {
  const templateComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  const templateId = templateComp?.templateId;
  if (templateId) {
    const groupBudgets = state.campaign.rules.spawning.groupBudgets;
    if (groupBudgets && groupBudgets[templateId] !== undefined) {
      return templateId;
    }
    const tpl = state.campaign.entities[templateId];
    if (tpl?.faction && groupBudgets && groupBudgets[tpl.faction] !== undefined) {
      return tpl.faction;
    }
    if (tpl?.tags) {
      for (const tag of tpl.tags) {
        if (groupBudgets && groupBudgets[tag] !== undefined) {
          return tag;
        }
      }
    }
    return templateId;
  }
  return undefined;
}

/**
 * Evaluates active area population against declarative `campaign.rules.spawning` group budgets,
 * per-chunk density ceilings, and attrition replenishment thresholds.
 */
export function evaluateSpawnDensityBudget(
  state: Readonly<GameState>,
  areaIdOverride?: string
): SpawnDensityBudgetReport {
  const areaId = areaIdOverride ?? state.currentAreaId;
  const spawning = state.campaign.rules.spawning;
  const groupBudgets = spawning.groupBudgets ?? {};
  const activeChunkCount = resolveActiveChunkCount(state);
  const densityPerChunk = spawning.densityCeilingPerChunk ?? Math.max(1, spawning.maxMonstersPerRoom * 2);
  const globalDensityCeiling = activeChunkCount * densityPerChunk;

  const countsByGroup: Record<string, number> = {};
  let totalActiveNonPlayerActors = 0;

  for (const entityId of state.entities) {
    if (getComponent(state, entityId, ComponentType.Player) !== undefined) continue;
    const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!fighter || fighter.hp <= 0) continue;
    totalActiveNonPlayerActors += 1;

    const groupId = resolveEntitySpawnGroup(state, entityId);
    if (groupId) {
      countsByGroup[groupId] = (countsByGroup[groupId] ?? 0) + 1;
    }
  }

  const groups: Record<string, SpawnGroupBudgetEvaluation> = {};
  let anyDeficit = false;
  const minRatio = spawning.rebalanceMinPopulationRatio ?? DEFAULT_SPAWN_REBALANCE_MIN_RATIO;

  for (const [groupId, maxBudget] of Object.entries(groupBudgets)) {
    const currentCount = countsByGroup[groupId] ?? 0;
    const targetFloor = Math.ceil(maxBudget * minRatio);
    const deficit = Math.max(0, targetFloor - currentCount);
    const excess = Math.max(0, currentCount - maxBudget);
    if (deficit > 0) anyDeficit = true;
    groups[groupId] = {
      groupId,
      currentCount,
      maxBudget,
      deficit,
      excess
    };
  }

  const remainingGlobalCapacity = Math.max(0, globalDensityCeiling - totalActiveNonPlayerActors);
  const rebalanceRequired =
    (spawning.rebalanceOnAttrition ?? false) &&
    remainingGlobalCapacity > 0 &&
    (anyDeficit ||
      (Object.keys(groupBudgets).length === 0 &&
        totalActiveNonPlayerActors < Math.ceil(globalDensityCeiling * minRatio)));

  return {
    areaId,
    totalActiveNonPlayerActors,
    activeChunkCount,
    globalDensityCeiling,
    remainingGlobalCapacity,
    groups,
    rebalanceRequired
  };
}

/**
 * Deterministically replenishes depleted spawn groups in the active area up to their configured
 * `groupBudgets` and `densityCeilingPerChunk` caps when attrition triggers rebalancing.
 */
export function rebalanceAreaSpawnPopulation(
  state: GameState,
  areaIdOverride?: string
): {
  readonly state: GameState;
  readonly spawnedEntityIds: ReadonlyArray<EntityId>;
  readonly report: SpawnDensityBudgetReport;
} {
  const areaId = areaIdOverride ?? state.currentAreaId;
  const initialReport = evaluateSpawnDensityBudget(state, areaId);
  if (!initialReport.rebalanceRequired || initialReport.remainingGlobalCapacity <= 0) {
    return { state, spawnedEntityIds: [], report: initialReport };
  }

  let nextState = state;
  const spawnedEntityIds: EntityId[] = [];
  let remainingCapacity = initialReport.remainingGlobalCapacity;

  const occupied = new Set<string>();
  for (const id of nextState.entities) {
    const pos = getComponent(nextState, id, ComponentType.Position) as PositionComponent | undefined;
    if (pos) occupied.add(`${pos.x},${pos.y}`);
  }

  const findTemplateForGroup = (groupId: string): string | undefined => {
    if (nextState.campaign.entities[groupId]) return groupId;
    for (const [tplId, tpl] of Object.entries(nextState.campaign.entities)) {
      if (tpl.faction === groupId || tpl.tags?.includes(groupId)) {
        return tplId;
      }
    }
    return undefined;
  };

  for (const group of Object.values(initialReport.groups)) {
    if (remainingCapacity <= 0 || group.deficit <= 0) continue;
    const templateId = findTemplateForGroup(group.groupId);
    if (!templateId) continue;

    const toSpawn = Math.min(group.deficit, remainingCapacity);
    for (let i = 0; i < toSpawn; i++) {
      let placed = false;
      for (let attempt = 0; attempt < 40; attempt++) {
        const sampled = findRandomWalkableCoord(nextState, () => rng.getUniform(), 1);
        if (!sampled || occupied.has(`${sampled.x},${sampled.y}`)) continue;
        const [updatedState, spawnedId] = spawnEntity(nextState, templateId, sampled.x, sampled.y);
        nextState = updatedState;
        spawnedEntityIds.push(spawnedId);
        occupied.add(`${sampled.x},${sampled.y}`);
        remainingCapacity -= 1;
        placed = true;
        break;
      }
      if (!placed) break;
    }
  }

  return {
    state: nextState,
    spawnedEntityIds,
    report: evaluateSpawnDensityBudget(nextState, areaId)
  };
}
