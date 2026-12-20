import { TAG_PREFIX_BLOODLINE, TAG_PREFIX_HERITAGE, TAG_PREFIX_SPECIES } from '../../constants/lifecycle.constants.ts';
import { getComponent } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import {
  ComponentType,
  type LifeCycleComponent,
  type RulesetDataComponent,
  type TagsComponent,
  type TemplateComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { BloodRelativeDetail, GenealogyRecord } from '../../types/lifecycle.types.ts';

function readEntityRaceId(state: Readonly<GameState>, entityId: EntityId): string | undefined {
  const rulesetComp = getComponent(state, entityId, ComponentType.RulesetData) as RulesetDataComponent | undefined;
  const raceRaw = rulesetComp?.payload?.['raceId'];
  if (typeof raceRaw === 'string' && raceRaw.length > 0) {
    return raceRaw;
  }
  const tplComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  const tplRaceRaw = tplComp ? state.campaign.entities[tplComp.templateId]?.rulesetData?.['raceId'] : undefined;
  return typeof tplRaceRaw === 'string' && tplRaceRaw.length > 0 ? tplRaceRaw : undefined;
}

function readEntitySpeciesKeyFallback(state: Readonly<GameState>, entityId: EntityId): string {
  const tags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const speciesTag = tags.find((t) => t.startsWith(TAG_PREFIX_SPECIES));
  if (speciesTag) return speciesTag.slice(TAG_PREFIX_SPECIES.length);
  const lc = getComponent(state, entityId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
  if (lc?.stageTableId) return lc.stageTableId;
  const tplComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  if (tplComp) {
    const tpl = state.campaign.entities[tplComp.templateId];
    if (tpl?.lifeCycle?.speciesTag) return tpl.lifeCycle.speciesTag;
    if (tpl?.husbandryProfile?.speciesTag) return tpl.husbandryProfile.speciesTag;
  }
  return readEntityRaceId(state, entityId) ?? 'unknown';
}

/**
 * Extracts deterministic heritable `bloodline:*`, `heritage:*`, and `species:*` markers from an actor's
 * live/projected tags plus any extra outcome tags.
 */
export function extractActorBloodlineTags(
  state: Readonly<GameState>,
  entityId: EntityId,
  extraTags?: ReadonlyArray<string>
): ReadonlyArray<string> {
  const rawTags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const projected = getActiveRuleset(state as GameState).resolveActorEffectiveTags?.(state, entityId) ?? [];
  const combined = [...rawTags, ...projected, ...(extraTags ?? [])];
  const filtered = new Set<string>();
  for (const tag of combined) {
    if (
      tag.startsWith(TAG_PREFIX_BLOODLINE) ||
      tag.startsWith(TAG_PREFIX_HERITAGE) ||
      tag.startsWith(TAG_PREFIX_SPECIES)
    ) {
      filtered.add(tag);
    }
  }
  return [...filtered].sort();
}

/**
 * Ensures `entityId` has an immutable {@link GenealogyRecord} in `state.genealogy`, lazily creating a Gen-0
 * founder entry (`parentIds: []`) from live ECS components or `deceasedActors` if absent.
 */
export function ensureGenealogyFounder(
  state: GameState,
  entityId: EntityId,
  fallback?: {
    readonly speciesKey?: string | undefined;
    readonly raceId?: string | undefined;
    readonly displayName?: string | undefined;
    readonly bloodlineTags?: ReadonlyArray<string> | undefined;
    readonly birthTurn?: number | undefined;
  }
): GameState {
  const key = String(entityId);
  if (state.genealogy?.[key] !== undefined) {
    return state;
  }

  const archived = state.deceasedActors?.[key];
  const lc = getComponent(state, entityId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
  const birthTurn = fallback?.birthTurn ?? lc?.birthTurn ?? archived?.diedAtTurn ?? state.globalTurn ?? 0;
  const speciesKey = fallback?.speciesKey ?? readEntitySpeciesKeyFallback(state, entityId);
  const raceId = fallback?.raceId ?? readEntityRaceId(state, entityId);
  const extracted = extractActorBloodlineTags(state, entityId, fallback?.bloodlineTags);
  const bloodlineTags = extracted.length > 0 ? extracted : [`${TAG_PREFIX_SPECIES}${speciesKey}`];
  const resolvedName = resolveEntityDisplayName(state, entityId, fallback?.displayName ?? '');

  const record: GenealogyRecord = {
    entityId,
    parentIds: [],
    birthTurn,
    speciesKey,
    ...(raceId !== undefined ? { raceId } : {}),
    bloodlineTags,
    ...(resolvedName.length > 0 ? { displayName: resolvedName } : {})
  };

  return {
    ...state,
    genealogy: {
      ...(state.genealogy ?? {}),
      [key]: record
    }
  };
}

/**
 * Records a newborn or newly hatched actor into the immutable `GameState.genealogy` DAG inside
 * `finalizeNewbornOffspring`, lazily registering Gen-0 founder records for any unrecorded parent
 * so full lineages survive death, area unloading, and severed social bonds.
 */
export function recordGenealogyBirth(
  state: GameState,
  offspringId: EntityId,
  parentIds: ReadonlyArray<EntityId>,
  meta: {
    readonly birthTurn: number;
    readonly speciesKey: string;
    readonly raceId?: string | undefined;
    readonly extraBloodlineTags?: ReadonlyArray<string> | undefined;
    readonly parentFallbackSnapshots?:
      | ReadonlyArray<{
          readonly entityId: EntityId;
          readonly speciesKey: string;
          readonly raceId?: string | undefined;
          readonly displayName?: string | undefined;
          readonly bloodlineTags: ReadonlyArray<string>;
        }>
      | undefined;
  }
): GameState {
  let nextState = state;
  const uniqueParentIds = [...new Set(parentIds.filter((pid) => pid !== offspringId))];

  for (const parentId of uniqueParentIds) {
    const snap = meta.parentFallbackSnapshots?.find((p) => p.entityId === parentId);
    nextState = ensureGenealogyFounder(
      nextState,
      parentId,
      snap
        ? {
            speciesKey: snap.speciesKey,
            ...(snap.raceId !== undefined ? { raceId: snap.raceId } : {}),
            ...(snap.displayName !== undefined ? { displayName: snap.displayName } : {}),
            bloodlineTags: snap.bloodlineTags
          }
        : undefined
    );
  }

  const inheritedLineageTags = new Set<string>(
    extractActorBloodlineTags(nextState, offspringId, meta.extraBloodlineTags)
  );
  inheritedLineageTags.add(`${TAG_PREFIX_SPECIES}${meta.speciesKey}`);
  for (const parentId of uniqueParentIds) {
    const parentRec = nextState.genealogy?.[String(parentId)];
    if (!parentRec) continue;
    for (const pTag of parentRec.bloodlineTags) {
      if (pTag.startsWith(TAG_PREFIX_BLOODLINE) || pTag.startsWith(TAG_PREFIX_HERITAGE)) {
        inheritedLineageTags.add(pTag);
      }
    }
  }

  const raceId = meta.raceId ?? readEntityRaceId(nextState, offspringId);
  const displayName = resolveEntityDisplayName(nextState, offspringId, '');

  const record: GenealogyRecord = {
    entityId: offspringId,
    parentIds: uniqueParentIds,
    birthTurn: meta.birthTurn,
    speciesKey: meta.speciesKey,
    ...(raceId !== undefined ? { raceId } : {}),
    bloodlineTags: [...inheritedLineageTags].sort(),
    ...(displayName.length > 0 ? { displayName } : {})
  };

  return {
    ...nextState,
    genealogy: {
      ...(nextState.genealogy ?? {}),
      [String(offspringId)]: record
    }
  };
}

/** Looks up the immutable {@link GenealogyRecord} for `entityId`, if present. */
export function getGenealogyRecord(state: Readonly<GameState>, entityId: EntityId): GenealogyRecord | undefined {
  return state.genealogy?.[String(entityId)];
}

/**
 * Cycle-safe BFS returning all biological ancestors (parents, grandparents, ...) of `entityId`,
 * ordered nearest-generation first, up to optional `maxGenerations`. Never includes `entityId`.
 */
export function getAncestors(
  state: Readonly<GameState>,
  entityId: EntityId,
  maxGenerations?: number
): ReadonlyArray<EntityId> {
  const graph = state.genealogy;
  if (!graph) return [];
  if (maxGenerations !== undefined && maxGenerations <= 0) return [];

  const visited = new Set<EntityId>([entityId]);
  const result: EntityId[] = [];
  const queue: Array<{ readonly id: EntityId; readonly depth: number }> = [{ id: entityId, depth: 0 }];
  let cursor = 0;

  while (cursor < queue.length) {
    const current = queue[cursor++]!;
    if (maxGenerations !== undefined && current.depth >= maxGenerations) continue;
    const rec = graph[String(current.id)];
    if (!rec) continue;
    for (const parentId of rec.parentIds) {
      if (visited.has(parentId)) continue;
      visited.add(parentId);
      result.push(parentId);
      queue.push({ id: parentId, depth: current.depth + 1 });
    }
  }

  return result;
}

function buildChildrenIndex(graph: Readonly<Record<string, GenealogyRecord>>): Map<EntityId, EntityId[]> {
  const childrenByParent = new Map<EntityId, EntityId[]>();
  for (const rec of Object.values(graph)) {
    for (const parentId of rec.parentIds) {
      let children = childrenByParent.get(parentId);
      if (!children) {
        children = [];
        childrenByParent.set(parentId, children);
      }
      children.push(rec.entityId);
    }
  }
  return childrenByParent;
}

/**
 * Cycle-safe BFS returning all biological descendants (children, grandchildren, ...) of `entityId`,
 * ordered nearest-generation first, up to optional `maxGenerations`. Never includes `entityId`.
 */
export function getDescendants(
  state: Readonly<GameState>,
  entityId: EntityId,
  maxGenerations?: number
): ReadonlyArray<EntityId> {
  const graph = state.genealogy;
  if (!graph) return [];
  if (maxGenerations !== undefined && maxGenerations <= 0) return [];

  const childrenByParent = buildChildrenIndex(graph);
  const visited = new Set<EntityId>([entityId]);
  const result: EntityId[] = [];
  const queue: Array<{ readonly id: EntityId; readonly depth: number }> = [{ id: entityId, depth: 0 }];
  let cursor = 0;

  while (cursor < queue.length) {
    const current = queue[cursor++]!;
    if (maxGenerations !== undefined && current.depth >= maxGenerations) continue;
    const children = childrenByParent.get(current.id);
    if (!children) continue;
    for (const childId of children) {
      if (visited.has(childId)) continue;
      visited.add(childId);
      result.push(childId);
      queue.push({ id: childId, depth: current.depth + 1 });
    }
  }

  return result;
}

/**
 * Computes all biological blood relatives of `entityId` with minimal `(upwardSteps, downwardSteps, degree)` distances
 * via cycle-safe up-then-down (shared common ancestor / LCA) BFS.
 * - Includes direct ancestors, direct descendants, and collateral kin sharing at least one biological ancestor
 *   (siblings, aunts/uncles, nieces/nephews, cousins). Never traverses downward-then-upward across unrelated mates or in-laws.
 * - When `maxGenerations` is specified: caps both `upwardSteps <= maxGenerations` and `downwardSteps <= maxGenerations`.
 * Always cycle-safe and excludes `entityId`.
 */
export function getBloodRelativeDetails(
  state: Readonly<GameState>,
  entityId: EntityId,
  maxGenerations?: number
): ReadonlyArray<BloodRelativeDetail> {
  const graph = state.genealogy;
  if (!graph) return [];
  if (maxGenerations !== undefined && maxGenerations <= 0) return [];

  const childrenByParent = buildChildrenIndex(graph);

  // Collect ancestor depths (unbounded or <= maxGenerations), then BFS downward from self and each ancestor
  const ancestorDepths = new Map<EntityId, number>([[entityId, 0]]);
  const ancQueue: Array<{ readonly id: EntityId; readonly depth: number }> = [{ id: entityId, depth: 0 }];
  let aCursor = 0;
  while (aCursor < ancQueue.length) {
    const current = ancQueue[aCursor++]!;
    if (maxGenerations !== undefined && current.depth >= maxGenerations) continue;
    const rec = graph[String(current.id)];
    if (!rec) continue;
    for (const parentId of rec.parentIds) {
      if (ancestorDepths.has(parentId)) continue;
      ancestorDepths.set(parentId, current.depth + 1);
      ancQueue.push({ id: parentId, depth: current.depth + 1 });
    }
  }

  const best = new Map<EntityId, BloodRelativeDetail>();
  const recordDetail = (id: EntityId, up: number, down: number): void => {
    if (id === entityId) return;
    const degree = up + down;
    const prev = best.get(id);
    if (!prev || degree < prev.degree || (degree === prev.degree && up < prev.upwardSteps)) {
      best.set(id, { entityId: id, upwardSteps: up, downwardSteps: down, degree });
    }
  };

  for (const [ancId, upSteps] of ancestorDepths.entries()) {
    if (upSteps > 0) {
      recordDetail(ancId, upSteps, 0);
    }
    const downVisited = new Set<EntityId>([ancId]);
    const descQueue: Array<{ readonly id: EntityId; readonly down: number }> = [{ id: ancId, down: 0 }];
    let dCursor = 0;
    while (dCursor < descQueue.length) {
      const current = descQueue[dCursor++]!;
      if (maxGenerations !== undefined && current.down >= maxGenerations) continue;
      const children = childrenByParent.get(current.id);
      if (!children) continue;
      for (const childId of children) {
        if (downVisited.has(childId)) continue;
        downVisited.add(childId);
        const nextDown = current.down + 1;
        recordDetail(childId, upSteps, nextDown);
        descQueue.push({ id: childId, down: nextDown });
      }
    }
  }

  return [...best.values()].sort((a, b) => a.degree - b.degree || a.entityId - b.entityId);
}

/**
 * Pure BFS bloodline query returning all biological relatives (ancestors, descendants, siblings, cousins)
 * of `entityId`, optionally capped at `maxGenerations`. Cycle-safe and excludes `entityId`.
 */
export function getBloodRelatives(
  state: Readonly<GameState>,
  entityId: EntityId,
  maxGenerations?: number
): ReadonlyArray<EntityId> {
  return getBloodRelativeDetails(state, entityId, maxGenerations).map((d) => d.entityId);
}

/**
 * Collects every `EntityId` referenced in `genealogy` (node and parent IDs) for `save.ts:computeSafeNextEntityId`.
 */
export function collectGenealogyEntityIds(
  genealogy: Readonly<Record<string, GenealogyRecord>> | undefined,
  onId: (id: EntityId) => void
): void {
  if (!genealogy) return;
  for (const rec of Object.values(genealogy)) {
    onId(rec.entityId);
    for (const parentId of rec.parentIds) {
      onId(parentId);
    }
  }
}
