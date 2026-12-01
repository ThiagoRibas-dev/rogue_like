import {
  MAX_TRACKED_RELATIONS_PER_ACTOR,
  SOCIAL_AXIS_EPSILON,
  SOCIAL_AXIS_MAX,
  SOCIAL_AXIS_MIN,
  SOCIAL_BOND_STRENGTH_MAX,
  SOCIAL_BOND_STRENGTH_MIN,
  SOCIAL_MEMORIAL_SIGNIFICANT_AXIS_THRESHOLD,
  SOCIAL_MEMORIAL_SIGNIFICANT_MODIFIER_THRESHOLD
} from '../../constants/social.constants.ts';
import { addComponent, getComponent, resolveEntityDisplayName } from '../../core/ecs.ts';
import {
  type ActorDeathDisposition,
  type BondSlotRecord,
  type Component,
  ComponentType,
  type DeceasedSocialTargetRecord,
  type DirectedSocialEdge,
  type DiscoveredSocialInsightRecord,
  type FactionComponent,
  type MemoryComponent,
  type OpinionModifierEntry,
  type SocialGraphComponent,
  type SocialInsightDiscoverySource,
  type TemplateComponent
} from '../../types/components.types.ts';
import type {
  AreaData,
  DeceasedActorArchiveRecord,
  EntityId,
  GameState,
  PersistentEntityRecord
} from '../../types/game-state.types.ts';
import type { ChunkedWorldGrid, DormantChunkEntityRecord } from '../../types/world-chunk.types.ts';
import { getTurnsPerDay } from '../world_clock.system.ts';

/**
 * Computes the effective bilateral standing between an observer entity (e.g., merchant or NPC)
 * and a target actor, combining Layer 2 actor-to-faction reputation (`actorMemory.factionStandings[observerFaction]`)
 * with any Layer 3 personal standing override (`observerMemory.factionStandings[actorFaction]`).
 *
 * @param state The current readonly GameState.
 * @param observerId Observer EntityId (merchant, speaker, or faction representative).
 * @param actorId Target actor EntityId whose reputation is evaluated.
 * @returns Combined integer standing score.
 */
export function getEffectiveStandingBetween(
  state: Readonly<GameState>,
  observerId: EntityId,
  actorId: EntityId
): number {
  const observerFaction = (getComponent(state, observerId, ComponentType.Faction) as FactionComponent | undefined)
    ?.factionId;
  const actorFaction = (getComponent(state, actorId, ComponentType.Faction) as FactionComponent | undefined)?.factionId;

  const actorMemory = getComponent(state, actorId, ComponentType.Memory) as MemoryComponent | undefined;
  const observerMemory = getComponent(state, observerId, ComponentType.Memory) as MemoryComponent | undefined;

  const actorReputationWithObserverFaction = observerFaction
    ? (actorMemory?.factionStandings?.[observerFaction] ?? 0)
    : 0;
  const observerPersonalStanding = actorFaction ? (observerMemory?.factionStandings?.[actorFaction] ?? 0) : 0;

  return actorReputationWithObserverFaction + observerPersonalStanding;
}

/** Input payload for adding or stacking a timed, decaying `OpinionModifierEntry` on a directed edge. */
export interface OpinionModifierInput {
  readonly modifierId: string;
  readonly label: string;
  readonly value: number;
  readonly durationTurns?: number | undefined;
  readonly decayPerDay?: number | undefined;
  readonly maxStacks?: number | undefined;
  readonly sourceTags?: ReadonlyArray<string> | undefined;
}

/** Input payload for adding or updating a typed relationship bond slot on a directed edge. */
export interface SocialBondInput {
  readonly bondKind: string;
  readonly strength: number;
  readonly roleTags?: ReadonlyArray<string> | undefined;
  readonly exclusivityScope?: string | undefined;
}

/** Patch payload for updating URR-style conversation patience, action cooldowns, and encounter momentum on a directed edge. */
export interface DirectedSocialEdgeConversationPatch {
  readonly currentPatience?: number | undefined;
  readonly lastPatienceUpdatedHour?: number | undefined;
  readonly patienceExhaustedUntilHour?: number | undefined;
  readonly clearPatienceExhaustedUntilHour?: boolean | undefined;
  readonly actionCooldownsUntilHour?: Readonly<Record<string, number>> | undefined;
  readonly encounterPositiveMomentum?: number | undefined;
  readonly interactionKind?: string | undefined;
}

/** Context stamped onto `DirectedSocialEdge.targetMemorial` when a target actor dies. */
export interface SocialTargetDeathContext {
  readonly killerId?: EntityId | undefined;
  readonly causeOfDeath?: string | undefined;
  readonly disposition?: ActorDeathDisposition | undefined;
  readonly afterlifeDestinationId?: string | undefined;
}

/** Incremental patch merged into `SocialGraphComponent.discoveredInsights[String(subjectId)]`. */
export interface DiscoveredSocialInsightPatch {
  readonly knownImpression?: boolean | undefined;
  readonly knownMotives?: boolean | undefined;
  readonly discoveredThirdPartyTargetIds?: ReadonlyArray<EntityId> | undefined;
  readonly source: SocialInsightDiscoverySource;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Creates a clean empty `SocialGraphComponent` with zero allocated edges.
 *
 * @returns Empty `SocialGraphComponent`.
 */
export function createDefaultSocialGraphComponent(): SocialGraphComponent {
  return {
    type: ComponentType.SocialGraph,
    edges: {}
  };
}

/**
 * Returns the sparse directed social edge from `observerId` toward `targetId`, if one exists.
 *
 * @param state Current readonly GameState.
 * @param observerId Actor owning the `SocialGraphComponent`.
 * @param targetId Target actor EntityId.
 * @returns The `DirectedSocialEdge`, or `undefined` if no interaction or bond has been recorded.
 */
export function getDirectedSocialEdge(
  state: Readonly<GameState>,
  observerId: EntityId,
  targetId: EntityId
): DirectedSocialEdge | undefined {
  const graph = getComponent(state, observerId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
  return graph?.edges[String(targetId)];
}

/**
 * Returns the directed relationship axis dictionary (`loyalty`, `fear`, `respect`, `debt`, `resentment`,
 * `affection`, `attraction`, plus open campaign axes) from `observerId` toward `targetId`.
 *
 * @param state Current readonly GameState.
 * @param observerId Actor owning the social edge.
 * @param targetId Target actor EntityId.
 * @returns Readonly axis map (empty object when no edge exists).
 */
export function getDirectedSocialAxes(
  state: Readonly<GameState>,
  observerId: EntityId,
  targetId: EntityId
): Readonly<Record<string, number>> {
  return getDirectedSocialEdge(state, observerId, targetId)?.axes ?? {};
}

/**
 * Evaluates the current effective numeric value of a single `OpinionModifierEntry` at `currentTurn`,
 * applying stack multiplication, hard expiry, and linear daily decay toward zero without flipping sign.
 *
 * @param modifier The timed opinion modifier entry.
 * @param currentTurn Current `GameState.globalTurn`.
 * @param turnsPerDay Turns per in-world day (`getTurnsPerDay(state)`).
 * @returns Current signed opinion value (rounded to 2 decimal places, or `0` if expired/decayed).
 */
export function evaluateOpinionModifierValue(
  modifier: Readonly<OpinionModifierEntry>,
  currentTurn: number,
  turnsPerDay: number
): number {
  if (modifier.expiresAtTurn !== undefined && currentTurn >= modifier.expiresAtTurn) {
    return 0;
  }
  const baseValue = modifier.value * Math.max(1, modifier.stackCount);
  if (Math.abs(baseValue) < SOCIAL_AXIS_EPSILON) {
    return 0;
  }
  if (modifier.decayPerDay === undefined || modifier.decayPerDay <= 0) {
    return baseValue;
  }
  const safeTurnsPerDay = Math.max(1, turnsPerDay);
  const elapsedDays = Math.max(0, currentTurn - modifier.appliedTurn) / safeTurnsPerDay;
  const remainingMagnitude = Math.max(0, Math.abs(baseValue) - modifier.decayPerDay * elapsedDays);
  if (remainingMagnitude < SOCIAL_AXIS_EPSILON) {
    return 0;
  }
  return (Math.sign(baseValue) * Math.round(remainingMagnitude * 100)) / 100;
}

function getOrCreateSocialEdge(
  graph: SocialGraphComponent,
  targetId: EntityId,
  currentTurn: number
): DirectedSocialEdge {
  const existing = graph.edges[String(targetId)];
  if (existing) return existing;
  return {
    targetEntityId: targetId,
    axes: {},
    opinionModifiers: [],
    bonds: [],
    lastInteractionTurn: currentTurn
  };
}

function writeSocialEdge(
  state: GameState,
  observerId: EntityId,
  graph: SocialGraphComponent,
  edge: DirectedSocialEdge
): GameState {
  const nextGraph: SocialGraphComponent = {
    ...graph,
    edges: {
      ...graph.edges,
      [String(edge.targetEntityId)]: edge
    }
  };
  return addComponent(state, observerId, nextGraph);
}

/**
 * Purely adjusts a directed relationship axis (`observerId -> targetId`) by `delta`, clamping to `[-100, 100]`,
 * and lazily creating the observer's `SocialGraphComponent` and edge if absent.
 *
 * @param state Current immutable GameState.
 * @param observerId Actor whose directed axis is updated.
 * @param targetId Target actor EntityId.
 * @param axis Axis key (canonical `RelationshipAxisKey` or open campaign axis such as `'obedience'`).
 * @param delta Signed numeric adjustment.
 * @param interactionKind Optional interaction counter key incremented alongside the axis change.
 * @returns Updated GameState.
 */
export function adjustDirectedSocialAxis(
  state: GameState,
  observerId: EntityId,
  targetId: EntityId,
  axis: string,
  delta: number,
  interactionKind?: string
): GameState {
  if (observerId === targetId) return state;
  if (delta === 0 && interactionKind === undefined) return state;

  const currentTurn = state.globalTurn ?? 0;
  const graph =
    (getComponent(state, observerId, ComponentType.SocialGraph) as SocialGraphComponent | undefined) ??
    createDefaultSocialGraphComponent();
  const edge = getOrCreateSocialEdge(graph, targetId, currentTurn);
  const currentVal = edge.axes[axis] ?? 0;
  const nextVal = clampNumber(currentVal + delta, SOCIAL_AXIS_MIN, SOCIAL_AXIS_MAX);

  const nextInteractionCounts: Readonly<Record<string, number>> | undefined =
    interactionKind !== undefined
      ? {
          ...(edge.interactionCounts ?? {}),
          [interactionKind]: (edge.interactionCounts?.[interactionKind] ?? 0) + 1
        }
      : edge.interactionCounts;

  const updatedEdge: DirectedSocialEdge = {
    ...edge,
    axes: {
      ...edge.axes,
      [axis]: nextVal
    },
    lastInteractionTurn: currentTurn,
    ...(nextInteractionCounts !== undefined ? { interactionCounts: nextInteractionCounts } : {})
  };

  return writeSocialEdge(state, observerId, graph, updatedEdge);
}

/**
 * Adds or stacks a timed, linearly decaying `OpinionModifierEntry` on the directed edge `observerId -> targetId`.
 * Expired/zero-decayed entries on that edge are opportunistically pruned on write.
 *
 * @param state Current immutable GameState.
 * @param observerId Actor receiving the opinion impression.
 * @param targetId Target actor EntityId.
 * @param input Modifier specification.
 * @returns Updated GameState.
 */
export function addOpinionModifier(
  state: GameState,
  observerId: EntityId,
  targetId: EntityId,
  input: Readonly<OpinionModifierInput>
): GameState {
  if (observerId === targetId) return state;

  const currentTurn = state.globalTurn ?? 0;
  const turnsPerDay = getTurnsPerDay(state);
  const graph =
    (getComponent(state, observerId, ComponentType.SocialGraph) as SocialGraphComponent | undefined) ??
    createDefaultSocialGraphComponent();
  const edge = getOrCreateSocialEdge(graph, targetId, currentTurn);

  const activeModifiers = edge.opinionModifiers.filter(
    (mod) => Math.abs(evaluateOpinionModifierValue(mod, currentTurn, turnsPerDay)) >= SOCIAL_AXIS_EPSILON
  );
  const maxStacks = Math.max(1, input.maxStacks ?? 1);
  const expiresAtTurn = input.durationTurns !== undefined ? currentTurn + Math.max(1, input.durationTurns) : undefined;

  const existingIdx = activeModifiers.findIndex((m) => m.modifierId === input.modifierId);
  let nextModifiers: OpinionModifierEntry[];
  if (existingIdx >= 0) {
    const existing = activeModifiers[existingIdx]!;
    const merged: OpinionModifierEntry = {
      modifierId: input.modifierId,
      label: input.label,
      value: input.value,
      appliedTurn: currentTurn,
      ...(expiresAtTurn !== undefined ? { expiresAtTurn } : {}),
      ...(input.decayPerDay !== undefined ? { decayPerDay: input.decayPerDay } : {}),
      stackCount: Math.min(maxStacks, existing.stackCount + 1),
      maxStacks,
      ...(input.sourceTags !== undefined ? { sourceTags: [...input.sourceTags] } : {})
    };
    nextModifiers = activeModifiers.map((m, idx) => (idx === existingIdx ? merged : m));
  } else {
    const created: OpinionModifierEntry = {
      modifierId: input.modifierId,
      label: input.label,
      value: input.value,
      appliedTurn: currentTurn,
      ...(expiresAtTurn !== undefined ? { expiresAtTurn } : {}),
      ...(input.decayPerDay !== undefined ? { decayPerDay: input.decayPerDay } : {}),
      stackCount: 1,
      maxStacks,
      ...(input.sourceTags !== undefined ? { sourceTags: [...input.sourceTags] } : {})
    };
    nextModifiers = [...activeModifiers, created];
  }

  const updatedEdge: DirectedSocialEdge = {
    ...edge,
    opinionModifiers: nextModifiers,
    lastInteractionTurn: currentTurn
  };

  return writeSocialEdge(state, observerId, graph, updatedEdge);
}

/**
 * Removes a specific `OpinionModifierEntry` by `modifierId` from the directed edge `observerId -> targetId`.
 *
 * @param state Current immutable GameState.
 * @param observerId Actor owning the edge.
 * @param targetId Target actor EntityId.
 * @param modifierId Modifier ID to remove.
 * @returns Updated GameState.
 */
export function removeOpinionModifier(
  state: GameState,
  observerId: EntityId,
  targetId: EntityId,
  modifierId: string
): GameState {
  const graph = getComponent(state, observerId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
  const edge = graph?.edges[String(targetId)];
  if (!graph || !edge) return state;

  const filtered = edge.opinionModifiers.filter((m) => m.modifierId !== modifierId);
  if (filtered.length === edge.opinionModifiers.length) return state;

  return writeSocialEdge(state, observerId, graph, {
    ...edge,
    opinionModifiers: filtered
  });
}

/**
 * Adds or updates a typed `BondSlotRecord` on the directed edge `observerId -> targetId`.
 *
 * @param state Current immutable GameState.
 * @param observerId Actor owning the bond.
 * @param targetId Target actor EntityId.
 * @param bond Bond kind, clamped strength (`0..100`), and optional declarative `roleTags`.
 * @returns Updated GameState.
 */
export function addOrUpdateSocialBond(
  state: GameState,
  observerId: EntityId,
  targetId: EntityId,
  bond: Readonly<SocialBondInput>
): GameState {
  if (observerId === targetId) return state;

  const currentTurn = state.globalTurn ?? 0;
  const graph =
    (getComponent(state, observerId, ComponentType.SocialGraph) as SocialGraphComponent | undefined) ??
    createDefaultSocialGraphComponent();
  const edge = getOrCreateSocialEdge(graph, targetId, currentTurn);
  const clampedStrength = clampNumber(bond.strength, SOCIAL_BOND_STRENGTH_MIN, SOCIAL_BOND_STRENGTH_MAX);

  const existingIdx = edge.bonds.findIndex((b) => b.bondKind === bond.bondKind);
  let nextBonds: BondSlotRecord[];
  if (existingIdx >= 0) {
    const existing = edge.bonds[existingIdx]!;
    const mergedTags = bond.roleTags !== undefined ? [...bond.roleTags] : existing.roleTags;
    const mergedScope = bond.exclusivityScope !== undefined ? bond.exclusivityScope : existing.exclusivityScope;
    const updated: BondSlotRecord = {
      bondKind: bond.bondKind,
      strength: clampedStrength,
      establishedTurn: existing.establishedTurn,
      ...(mergedTags !== undefined ? { roleTags: mergedTags } : {}),
      ...(mergedScope !== undefined ? { exclusivityScope: mergedScope } : {})
    };
    nextBonds = edge.bonds.map((b, idx) => (idx === existingIdx ? updated : b));
  } else {
    const created: BondSlotRecord = {
      bondKind: bond.bondKind,
      strength: clampedStrength,
      establishedTurn: currentTurn,
      ...(bond.roleTags !== undefined ? { roleTags: [...bond.roleTags] } : {}),
      ...(bond.exclusivityScope !== undefined ? { exclusivityScope: bond.exclusivityScope } : {})
    };
    nextBonds = [...edge.bonds, created];
  }

  return writeSocialEdge(state, observerId, graph, {
    ...edge,
    bonds: nextBonds,
    lastInteractionTurn: currentTurn
  });
}

/**
 * Purely updates URR-style conversation patience, per-action cooldowns, and AwSW-style encounter momentum
 * on the directed edge `observerId -> targetId`.
 *
 * @param state Current immutable GameState.
 * @param observerId Actor owning the directed edge (typically the NPC being spoken to).
 * @param targetId Target actor EntityId (typically the initiator).
 * @param patch Conversation patience, cooldown, and momentum fields to update.
 * @returns Updated GameState.
 */
export function updateDirectedSocialEdgeConversationState(
  state: GameState,
  observerId: EntityId,
  targetId: EntityId,
  patch: Readonly<DirectedSocialEdgeConversationPatch>
): GameState {
  if (observerId === targetId) return state;

  const currentTurn = state.globalTurn ?? 0;
  const graph =
    (getComponent(state, observerId, ComponentType.SocialGraph) as SocialGraphComponent | undefined) ??
    createDefaultSocialGraphComponent();
  const edge = getOrCreateSocialEdge(graph, targetId, currentTurn);

  const nextInteractionCounts: Readonly<Record<string, number>> | undefined =
    patch.interactionKind !== undefined
      ? {
          ...(edge.interactionCounts ?? {}),
          [patch.interactionKind]: (edge.interactionCounts?.[patch.interactionKind] ?? 0) + 1
        }
      : edge.interactionCounts;

  const nextPatience = patch.currentPatience !== undefined ? patch.currentPatience : edge.currentPatience;
  const nextPatienceHour =
    patch.lastPatienceUpdatedHour !== undefined ? patch.lastPatienceUpdatedHour : edge.lastPatienceUpdatedHour;
  const nextExhaustedUntil = patch.clearPatienceExhaustedUntilHour
    ? undefined
    : patch.patienceExhaustedUntilHour !== undefined
      ? patch.patienceExhaustedUntilHour
      : edge.patienceExhaustedUntilHour;
  const nextCooldowns =
    patch.actionCooldownsUntilHour !== undefined ? patch.actionCooldownsUntilHour : edge.actionCooldownsUntilHour;
  const nextMomentum =
    patch.encounterPositiveMomentum !== undefined ? patch.encounterPositiveMomentum : edge.encounterPositiveMomentum;

  const {
    patienceExhaustedUntilHour: _oldExhausted,
    currentPatience: _oldPatience,
    lastPatienceUpdatedHour: _oldPatienceHour,
    actionCooldownsUntilHour: _oldCooldowns,
    encounterPositiveMomentum: _oldMomentum,
    ...restEdge
  } = edge;

  const updatedEdge: DirectedSocialEdge = {
    ...restEdge,
    lastInteractionTurn: currentTurn,
    ...(nextInteractionCounts !== undefined ? { interactionCounts: nextInteractionCounts } : {}),
    ...(nextPatience !== undefined ? { currentPatience: nextPatience } : {}),
    ...(nextPatienceHour !== undefined ? { lastPatienceUpdatedHour: nextPatienceHour } : {}),
    ...(nextExhaustedUntil !== undefined ? { patienceExhaustedUntilHour: nextExhaustedUntil } : {}),
    ...(nextCooldowns !== undefined ? { actionCooldownsUntilHour: nextCooldowns } : {}),
    ...(nextMomentum !== undefined ? { encounterPositiveMomentum: nextMomentum } : {})
  };

  return writeSocialEdge(state, observerId, graph, updatedEdge);
}

/**
 * Removes a named `bondKind` from the directed edge `observerId -> targetId`.
 *
 * @param state Current immutable GameState.
 * @param observerId Actor owning the edge.
 * @param targetId Target actor EntityId.
 * @param bondKind Bond kind identifier to remove.
 * @returns Updated GameState.
 */
export function removeSocialBond(
  state: GameState,
  observerId: EntityId,
  targetId: EntityId,
  bondKind: string
): GameState {
  const graph = getComponent(state, observerId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
  const edge = graph?.edges[String(targetId)];
  if (!graph || !edge) return state;

  const filtered = edge.bonds.filter((b) => b.bondKind !== bondKind);
  if (filtered.length === edge.bonds.length) return state;

  return writeSocialEdge(state, observerId, graph, {
    ...edge,
    bonds: filtered
  });
}

/**
 * Returns all active `BondSlotRecord`s from `observerId` toward `targetId`.
 *
 * @param state Current readonly GameState.
 * @param observerId Observer EntityId.
 * @param targetId Target EntityId.
 * @returns Readonly array of bonds.
 */
export function getSocialBonds(
  state: Readonly<GameState>,
  observerId: EntityId,
  targetId: EntityId
): ReadonlyArray<BondSlotRecord> {
  return getDirectedSocialEdge(state, observerId, targetId)?.bonds ?? [];
}

function updateSocialEdgesTargetingEntityInRecord(
  comps: Readonly<Record<string, Component>>,
  targetKey: string,
  updater: (edge: DirectedSocialEdge) => DirectedSocialEdge | undefined
): { readonly next: Readonly<Record<string, Component>>; readonly changed: boolean } {
  const graph = comps[ComponentType.SocialGraph] as SocialGraphComponent | undefined;
  const existing = graph?.edges[targetKey];
  if (!graph || !existing) return { next: comps, changed: false };

  const updated = updater(existing);
  if (updated === existing) return { next: comps, changed: false };

  const nextEdges: Record<string, DirectedSocialEdge> = { ...graph.edges };
  if (updated === undefined) {
    delete nextEdges[targetKey];
  } else {
    nextEdges[targetKey] = updated;
  }

  return {
    next: {
      ...comps,
      [ComponentType.SocialGraph]: {
        ...graph,
        edges: nextEdges
      }
    },
    changed: true
  };
}

function updateSocialEdgesInChunkGrid(
  grid: ChunkedWorldGrid | undefined,
  targetKey: string,
  updater: (edge: DirectedSocialEdge) => DirectedSocialEdge | undefined
): { readonly next: ChunkedWorldGrid | undefined; readonly changed: boolean } {
  if (!grid) return { next: undefined, changed: false };
  let changed = false;
  const nextEvicted: Record<string, ReadonlyArray<DormantChunkEntityRecord>> = {};
  for (const [chunkKey, list] of Object.entries(grid.evictedChunkEntities)) {
    nextEvicted[chunkKey] = list.map((rec) => {
      const rootRes = updateSocialEdgesTargetingEntityInRecord(rec.components, targetKey, updater);
      let childChanged = false;
      const nextOwned = rec.ownedEntities.map((child) => {
        const cRes = updateSocialEdgesTargetingEntityInRecord(child.components, targetKey, updater);
        if (cRes.changed) childChanged = true;
        return cRes.changed ? { ...child, components: cRes.next } : child;
      });
      if (rootRes.changed || childChanged) {
        changed = true;
        return { ...rec, components: rootRes.next, ownedEntities: nextOwned };
      }
      return rec;
    });
  }
  return changed
    ? { next: { ...grid, evictedChunkEntities: nextEvicted }, changed: true }
    : { next: grid, changed: false };
}

function updateSocialEdgesAcrossWorld(
  state: GameState,
  targetId: EntityId,
  updater: (edge: DirectedSocialEdge) => DirectedSocialEdge | undefined
): GameState {
  const targetKey = String(targetId);
  let modified = false;

  let activeChanged = false;
  const nextComponents = new Map(state.components);
  for (const [eId, comps] of state.components.entries()) {
    const res = updateSocialEdgesTargetingEntityInRecord(comps, targetKey, updater);
    if (res.changed) {
      activeChanged = true;
      modified = true;
      nextComponents.set(eId, res.next);
    }
  }

  const rootGridRes = updateSocialEdgesInChunkGrid(state.map.chunkGrid, targetKey, updater);
  if (rootGridRes.changed) modified = true;

  let areasChanged = false;
  const nextAreas = new Map<string, AreaData>(state.areas);
  for (const [areaId, area] of state.areas.entries()) {
    let areaCompChanged = false;
    const nextAreaComps = new Map(area.components);
    for (const [eId, comps] of area.components.entries()) {
      const res = updateSocialEdgesTargetingEntityInRecord(comps, targetKey, updater);
      if (res.changed) {
        areaCompChanged = true;
        areasChanged = true;
        modified = true;
        nextAreaComps.set(eId, res.next);
      }
    }
    const areaGridRes = updateSocialEdgesInChunkGrid(area.map.chunkGrid, targetKey, updater);
    if (areaCompChanged || areaGridRes.changed) {
      areasChanged = true;
      modified = true;
      nextAreas.set(areaId, {
        ...area,
        components: areaCompChanged ? nextAreaComps : area.components,
        map: areaGridRes.changed && areaGridRes.next ? { ...area.map, chunkGrid: areaGridRes.next } : area.map
      });
    }
  }

  let persistentChanged = false;
  const nextPersistent = new Map<EntityId, PersistentEntityRecord>(state.persistentEntities);
  for (const [eId, record] of state.persistentEntities.entries()) {
    const res = updateSocialEdgesTargetingEntityInRecord(record.components, targetKey, updater);
    if (res.changed) {
      persistentChanged = true;
      modified = true;
      nextPersistent.set(eId, { ...record, components: res.next });
    }
  }

  let deceasedChanged = false;
  let nextDeceased: Record<string, DeceasedActorArchiveRecord> | undefined;
  if (state.deceasedActors) {
    const updatedDeceased: Record<string, DeceasedActorArchiveRecord> = { ...state.deceasedActors };
    for (const [archKey, archRec] of Object.entries(state.deceasedActors)) {
      const res = updateSocialEdgesTargetingEntityInRecord(archRec.archivedComponents, targetKey, updater);
      if (res.changed) {
        deceasedChanged = true;
        modified = true;
        updatedDeceased[archKey] = { ...archRec, archivedComponents: res.next };
      }
    }
    if (deceasedChanged) {
      nextDeceased = updatedDeceased;
    }
  }

  if (!modified) return state;

  return {
    ...state,
    components: activeChanged ? nextComponents : state.components,
    map: rootGridRes.changed && rootGridRes.next ? { ...state.map, chunkGrid: rootGridRes.next } : state.map,
    areas: areasChanged ? nextAreas : state.areas,
    persistentEntities: persistentChanged ? nextPersistent : state.persistentEntities,
    ...(deceasedChanged && nextDeceased !== undefined ? { deceasedActors: nextDeceased } : {})
  };
}

/**
 * Stamps a lean `DeceasedSocialTargetRecord` memorial onto every `DirectedSocialEdge` across the world
 * pointing to `victimId`, preserving kinship, identity, killer, and afterlife disposition before entity removal.
 *
 * @param state Current immutable GameState (must be called BEFORE `removeEntity(state, victimId)`).
 * @param victimId Dying actor EntityId.
 * @param context Optional killer, cause of death, and Cartridge death disposition metadata.
 * @returns Updated GameState.
 */
export function recordSocialTargetDeath(
  state: GameState,
  victimId: EntityId,
  context?: Readonly<SocialTargetDeathContext>
): GameState {
  const displayName = resolveEntityDisplayName(state, victimId, `Entity #${victimId}`);
  const templateId = (getComponent(state, victimId, ComponentType.Template) as TemplateComponent | undefined)
    ?.templateId;
  const factionId = (getComponent(state, victimId, ComponentType.Faction) as FactionComponent | undefined)?.factionId;

  const memorial: DeceasedSocialTargetRecord = {
    displayName,
    ...(templateId !== undefined ? { templateId } : {}),
    ...(factionId !== undefined ? { factionId } : {}),
    diedAtTurn: state.globalTurn ?? 0,
    ...(context?.killerId !== undefined ? { killerEntityId: context.killerId } : {}),
    ...(context?.causeOfDeath !== undefined ? { causeOfDeath: context.causeOfDeath } : {}),
    ...(context?.disposition !== undefined ? { disposition: context.disposition } : {}),
    ...(context?.afterlifeDestinationId !== undefined ? { afterlifeDestinationId: context.afterlifeDestinationId } : {})
  };

  return updateSocialEdgesAcrossWorld(state, victimId, (edge) => ({
    ...edge,
    targetMemorial: memorial
  }));
}

/**
 * Clears `targetMemorial` on every `DirectedSocialEdge` across the world referencing `restoredEntityId`
 * when a deceased actor is restored to life (`restoreDeceasedActorToWorld`).
 *
 * @param state Current immutable GameState.
 * @param restoredEntityId Resurrected actor EntityId.
 * @returns Updated GameState.
 */
export function clearSocialTargetMemorial(state: GameState, restoredEntityId: EntityId): GameState {
  return updateSocialEdgesAcrossWorld(state, restoredEntityId, (edge) => {
    if (edge.targetMemorial === undefined) return edge;
    const { targetMemorial: _cleared, ...rest } = edge;
    return rest;
  });
}

function componentsReferenceSocialTarget(comps: Readonly<Record<string, Component>>, targetKey: string): boolean {
  const graph = comps[ComponentType.SocialGraph] as SocialGraphComponent | undefined;
  return graph?.edges[targetKey] !== undefined;
}

function chunkGridReferencesSocialTarget(grid: ChunkedWorldGrid | undefined, targetKey: string): boolean {
  if (!grid) return false;
  for (const list of Object.values(grid.evictedChunkEntities)) {
    for (const rec of list) {
      if (componentsReferenceSocialTarget(rec.components, targetKey)) return true;
      for (const child of rec.ownedEntities) {
        if (componentsReferenceSocialTarget(child.components, targetKey)) return true;
      }
    }
  }
  return false;
}

/**
 * Checks whether any actor across active, dormant area, persistent, evicted streaming chunk,
 * or archived deceased entities holds a `SocialGraphComponent` edge pointing to `targetId`.
 *
 * @param state Current readonly GameState.
 * @param targetId Target EntityId to search for.
 * @returns True if at least one actor references `targetId` in their social graph.
 */
export function hasAnySocialGraphReferenceTo(state: Readonly<GameState>, targetId: EntityId): boolean {
  const targetKey = String(targetId);
  for (const comps of state.components.values()) {
    if (componentsReferenceSocialTarget(comps, targetKey)) return true;
  }
  if (chunkGridReferencesSocialTarget(state.map.chunkGrid, targetKey)) return true;
  for (const area of state.areas.values()) {
    for (const comps of area.components.values()) {
      if (componentsReferenceSocialTarget(comps, targetKey)) return true;
    }
    if (chunkGridReferencesSocialTarget(area.map.chunkGrid, targetKey)) return true;
  }
  for (const record of state.persistentEntities.values()) {
    if (componentsReferenceSocialTarget(record.components, targetKey)) return true;
  }
  if (state.deceasedActors) {
    for (const archRec of Object.values(state.deceasedActors)) {
      if (archRec.entityId === targetId) continue;
      if (componentsReferenceSocialTarget(archRec.archivedComponents, targetKey)) return true;
    }
  }
  return false;
}

/**
 * Persists a discovered social insight (e.g., from dialogue investigation, rumor, or skill check) on `observerId`
 * about `subjectId` inside `SocialGraphComponent.discoveredInsights`.
 *
 * @param state Current immutable GameState.
 * @param observerId Actor gaining the insight (typically the player).
 * @param subjectId Subject actor EntityId.
 * @param patch Discovery flags and third-party target IDs unlocked.
 * @returns Updated GameState.
 */
export function recordDiscoveredSocialInsight(
  state: GameState,
  observerId: EntityId,
  subjectId: EntityId,
  patch: Readonly<DiscoveredSocialInsightPatch>
): GameState {
  if (observerId === subjectId) return state;

  const currentTurn = state.globalTurn ?? 0;
  const graph =
    (getComponent(state, observerId, ComponentType.SocialGraph) as SocialGraphComponent | undefined) ??
    createDefaultSocialGraphComponent();
  const key = String(subjectId);
  const existing = graph.discoveredInsights?.[key];

  const mergedThirdParties = new Set<EntityId>(existing?.discoveredThirdPartyTargetIds ?? []);
  if (patch.discoveredThirdPartyTargetIds) {
    for (const id of patch.discoveredThirdPartyTargetIds) {
      mergedThirdParties.add(id);
    }
  }

  const nextRecord: DiscoveredSocialInsightRecord = {
    subjectEntityId: subjectId,
    knownImpression: Boolean(existing?.knownImpression || patch.knownImpression),
    knownMotives: Boolean(existing?.knownMotives || patch.knownMotives),
    discoveredThirdPartyTargetIds: Array.from(mergedThirdParties),
    discoveredAtTurn: currentTurn,
    source: patch.source
  };

  const nextGraph: SocialGraphComponent = {
    ...graph,
    discoveredInsights: {
      ...(graph.discoveredInsights ?? {}),
      [key]: nextRecord
    }
  };
  return addComponent(state, observerId, nextGraph);
}

/**
 * Reads any persisted social insight record `observerId` has discovered about `subjectId`.
 *
 * @param state Current readonly GameState.
 * @param observerId Observer EntityId.
 * @param subjectId Subject EntityId.
 * @returns Persisted `DiscoveredSocialInsightRecord`, or `undefined`.
 */
export function getDiscoveredSocialInsight(
  state: Readonly<GameState>,
  observerId: EntityId,
  subjectId: EntityId
): DiscoveredSocialInsightRecord | undefined {
  const graph = getComponent(state, observerId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
  return graph?.discoveredInsights?.[String(subjectId)];
}

function isProtectedEdge(edge: DirectedSocialEdge): boolean {
  return edge.bonds.length > 0 || edge.targetMemorial !== undefined;
}

function hasNonZeroAxis(axes: Readonly<Record<string, number>>): boolean {
  for (const val of Object.values(axes)) {
    if (Math.abs(val) >= SOCIAL_AXIS_EPSILON) return true;
  }
  return false;
}

function shouldKeepUnreachableEdge(
  edge: DirectedSocialEdge,
  activeModifiers: ReadonlyArray<OpinionModifierEntry>,
  currentTurn: number,
  turnsPerDay: number
): boolean {
  if (edge.bonds.length > 0) return true;
  if (!edge.targetMemorial) return false;

  for (const val of Object.values(edge.axes)) {
    if (Math.abs(val) >= SOCIAL_MEMORIAL_SIGNIFICANT_AXIS_THRESHOLD) return true;
  }

  let modSum = 0;
  for (const mod of activeModifiers) {
    modSum += evaluateOpinionModifierValue(mod, currentTurn, turnsPerDay);
  }
  return Math.abs(modSum) >= SOCIAL_MEMORIAL_SIGNIFICANT_MODIFIER_THRESHOLD;
}

/**
 * Purely prunes expired modifiers, empty neutral edges, insignificant unreachable dead edges,
 * stale `discoveredInsights` entries targeting pruned entities, and casual edges exceeding `maxRelations`
 * from a single entity's component record. Bonded and significant memorial edges are preserved across save/load.
 */
export function pruneSocialGraphFromComponents(
  comps: Readonly<Record<string, Component>>,
  reachableEntityIds: ReadonlySet<EntityId>,
  currentTurn: number,
  turnsPerDay: number,
  maxRelations: number,
  archivedDeceasedIds?: ReadonlySet<EntityId>
): { readonly next: Readonly<Record<string, Component>>; readonly changed: boolean } {
  const graph = comps[ComponentType.SocialGraph] as SocialGraphComponent | undefined;
  if (!graph) return { next: comps, changed: false };

  let changed = false;
  const keptEdges: Array<[string, DirectedSocialEdge]> = [];

  for (const [key, edge] of Object.entries(graph.edges)) {
    const activeMods = edge.opinionModifiers.filter(
      (mod) => Math.abs(evaluateOpinionModifierValue(mod, currentTurn, turnsPerDay)) >= SOCIAL_AXIS_EPSILON
    );
    if (activeMods.length !== edge.opinionModifiers.length) {
      changed = true;
    }

    const isReachable = reachableEntityIds.has(edge.targetEntityId);
    if (!isReachable) {
      if (!shouldKeepUnreachableEdge(edge, activeMods, currentTurn, turnsPerDay)) {
        changed = true;
        continue;
      }
    } else if (
      !hasNonZeroAxis(edge.axes) &&
      activeMods.length === 0 &&
      edge.bonds.length === 0 &&
      !edge.targetMemorial
    ) {
      changed = true;
      continue;
    }

    const nextEdge: DirectedSocialEdge =
      activeMods.length !== edge.opinionModifiers.length ? { ...edge, opinionModifiers: activeMods } : edge;
    keptEdges.push([key, nextEdge]);
  }

  let finalEdges = keptEdges;
  if (keptEdges.length > maxRelations) {
    const protectedList = keptEdges.filter(([, e]) => isProtectedEdge(e));
    const casualList = keptEdges
      .filter(([, e]) => !isProtectedEdge(e))
      .sort(([, a], [, b]) => b.lastInteractionTurn - a.lastInteractionTurn);
    const casualBudget = Math.max(0, maxRelations - protectedList.length);
    const trimmedCasual = casualList.slice(0, casualBudget);
    if (trimmedCasual.length < casualList.length) {
      changed = true;
    }
    finalEdges = [...protectedList, ...trimmedCasual];
  }

  const isTargetPreserved = (id: EntityId): boolean =>
    reachableEntityIds.has(id) || (archivedDeceasedIds?.has(id) ?? false);

  let nextInsights: Record<string, DiscoveredSocialInsightRecord> | undefined = graph.discoveredInsights;
  if (graph.discoveredInsights) {
    let insightsChanged = false;
    const prunedInsights: Record<string, DiscoveredSocialInsightRecord> = {};
    for (const [key, rec] of Object.entries(graph.discoveredInsights)) {
      if (!isTargetPreserved(rec.subjectEntityId)) {
        insightsChanged = true;
        continue;
      }
      const keptThirdPartyIds = rec.discoveredThirdPartyTargetIds.filter((id) => isTargetPreserved(id));
      if (keptThirdPartyIds.length !== rec.discoveredThirdPartyTargetIds.length) {
        insightsChanged = true;
        prunedInsights[key] = { ...rec, discoveredThirdPartyTargetIds: keptThirdPartyIds };
      } else {
        prunedInsights[key] = rec;
      }
    }
    if (insightsChanged) {
      changed = true;
      nextInsights = Object.keys(prunedInsights).length > 0 ? prunedInsights : undefined;
    }
  }

  if (!changed) return { next: comps, changed: false };

  const nextEdgeRecord: Record<string, DirectedSocialEdge> = {};
  for (const [key, edge] of finalEdges) {
    nextEdgeRecord[key] = edge;
  }

  const nextGraph: SocialGraphComponent = {
    type: ComponentType.SocialGraph,
    edges: nextEdgeRecord,
    ...(nextInsights !== undefined ? { discoveredInsights: nextInsights } : {})
  };

  return {
    next: {
      ...comps,
      [ComponentType.SocialGraph]: nextGraph
    },
    changed: true
  };
}

function pruneSocialGraphInComponentMap(
  components: ReadonlyMap<EntityId, Readonly<Record<string, Component>>>,
  reachableEntityIds: ReadonlySet<EntityId>,
  currentTurn: number,
  turnsPerDay: number,
  maxRelations: number,
  archivedDeceasedIds: ReadonlySet<EntityId>
): { readonly next: Map<EntityId, Readonly<Record<string, Component>>>; readonly changed: boolean } {
  let changed = false;
  const next = new Map(components);
  for (const [entityId, comps] of next.entries()) {
    const res = pruneSocialGraphFromComponents(
      comps,
      reachableEntityIds,
      currentTurn,
      turnsPerDay,
      maxRelations,
      archivedDeceasedIds
    );
    if (res.changed) {
      changed = true;
      next.set(entityId, res.next);
    }
  }
  return { next, changed };
}

function pruneSocialGraphInChunkGrid(
  grid: ChunkedWorldGrid | undefined,
  reachableEntityIds: ReadonlySet<EntityId>,
  currentTurn: number,
  turnsPerDay: number,
  maxRelations: number,
  archivedDeceasedIds: ReadonlySet<EntityId>
): { readonly next: ChunkedWorldGrid | undefined; readonly changed: boolean } {
  if (!grid) return { next: undefined, changed: false };
  let changed = false;
  const nextEvicted: Record<string, ReadonlyArray<DormantChunkEntityRecord>> = {};
  for (const [chunkKey, list] of Object.entries(grid.evictedChunkEntities)) {
    nextEvicted[chunkKey] = list.map((rec) => {
      const rootRes = pruneSocialGraphFromComponents(
        rec.components,
        reachableEntityIds,
        currentTurn,
        turnsPerDay,
        maxRelations,
        archivedDeceasedIds
      );
      let childChanged = false;
      const nextOwned = rec.ownedEntities.map((child) => {
        const cRes = pruneSocialGraphFromComponents(
          child.components,
          reachableEntityIds,
          currentTurn,
          turnsPerDay,
          maxRelations,
          archivedDeceasedIds
        );
        if (cRes.changed) childChanged = true;
        return cRes.changed ? { ...child, components: cRes.next } : child;
      });
      if (rootRes.changed || childChanged) {
        changed = true;
        return { ...rec, components: rootRes.next, ownedEntities: nextOwned };
      }
      return rec;
    });
  }
  return changed
    ? { next: { ...grid, evictedChunkEntities: nextEvicted }, changed: true }
    : { next: grid, changed: false };
}

/**
 * Prunes expired modifiers, neutral edges, stale `discoveredInsights`, and unbonded insignificant dead edges
 * from every `SocialGraphComponent` across active, dormant area, persistent, and evicted streaming chunk entities
 * during save serialization.
 *
 * @param state Current immutable GameState.
 * @param reachableEntityIds Set of all reachable living entity IDs computed by `pruneOrphanEntities`.
 * @returns Pruned GameState (or original state reference if nothing changed).
 */
export function pruneSocialGraphOnSave(state: GameState, reachableEntityIds: ReadonlySet<EntityId>): GameState {
  const currentTurn = state.globalTurn ?? 0;
  const turnsPerDay = getTurnsPerDay(state);
  const maxRelations = state.campaign.rules.social?.maxTrackedRelations ?? MAX_TRACKED_RELATIONS_PER_ACTOR;
  const archivedDeceasedIds = new Set<EntityId>(Object.values(state.deceasedActors ?? {}).map((rec) => rec.entityId));
  let modified = false;

  const activeRes = pruneSocialGraphInComponentMap(
    state.components,
    reachableEntityIds,
    currentTurn,
    turnsPerDay,
    maxRelations,
    archivedDeceasedIds
  );
  if (activeRes.changed) modified = true;

  const rootGridRes = pruneSocialGraphInChunkGrid(
    state.map.chunkGrid,
    reachableEntityIds,
    currentTurn,
    turnsPerDay,
    maxRelations,
    archivedDeceasedIds
  );
  if (rootGridRes.changed) modified = true;

  let areasChanged = false;
  const nextAreas = new Map<string, AreaData>(state.areas);
  for (const [areaId, area] of state.areas.entries()) {
    const areaCompsRes = pruneSocialGraphInComponentMap(
      area.components,
      reachableEntityIds,
      currentTurn,
      turnsPerDay,
      maxRelations,
      archivedDeceasedIds
    );
    const areaGridRes = pruneSocialGraphInChunkGrid(
      area.map.chunkGrid,
      reachableEntityIds,
      currentTurn,
      turnsPerDay,
      maxRelations,
      archivedDeceasedIds
    );
    if (areaCompsRes.changed || areaGridRes.changed) {
      areasChanged = true;
      modified = true;
      nextAreas.set(areaId, {
        ...area,
        components: areaCompsRes.changed ? areaCompsRes.next : area.components,
        map: areaGridRes.changed && areaGridRes.next ? { ...area.map, chunkGrid: areaGridRes.next } : area.map
      });
    }
  }

  let persistentChanged = false;
  const nextPersistent = new Map<EntityId, PersistentEntityRecord>(state.persistentEntities);
  for (const [entityId, record] of state.persistentEntities.entries()) {
    const recRes = pruneSocialGraphFromComponents(
      record.components,
      reachableEntityIds,
      currentTurn,
      turnsPerDay,
      maxRelations,
      archivedDeceasedIds
    );
    if (recRes.changed) {
      persistentChanged = true;
      modified = true;
      nextPersistent.set(entityId, { ...record, components: recRes.next });
    }
  }

  if (!modified) return state;

  return {
    ...state,
    components: activeRes.changed ? activeRes.next : state.components,
    map: rootGridRes.changed && rootGridRes.next ? { ...state.map, chunkGrid: rootGridRes.next } : state.map,
    areas: areasChanged ? nextAreas : state.areas,
    persistentEntities: persistentChanged ? nextPersistent : state.persistentEntities
  };
}

/**
 * Emits all `EntityId`s referenced by a `SocialGraphComponent` (edges, memorial killers, discovered insights)
 * into `computeSafeNextEntityId` so preserved deceased IDs are never recycled onto newly spawned entities.
 *
 * @param comps Entity component map.
 * @param pushRef Collector callback invoked for each referenced EntityId.
 */
export function collectSocialGraphEntityIds(
  comps: Readonly<Record<string, unknown>> | undefined,
  pushRef: (id: EntityId | undefined) => void
): void {
  if (!comps) return;
  const graph = comps[ComponentType.SocialGraph] as SocialGraphComponent | undefined;
  if (!graph) return;

  for (const edge of Object.values(graph.edges)) {
    pushRef(edge.targetEntityId);
    pushRef(edge.targetMemorial?.killerEntityId);
  }
  if (graph.discoveredInsights) {
    for (const rec of Object.values(graph.discoveredInsights)) {
      pushRef(rec.subjectEntityId);
      for (const thirdId of rec.discoveredThirdPartyTargetIds) {
        pushRef(thirdId);
      }
    }
  }
}
