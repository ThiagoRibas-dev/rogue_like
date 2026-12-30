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
import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { forEachWorldEntity, mapAllWorldEntityComponents } from '../../core/ecs/ecs_world_traversal.ts';
import {
  type ActorDeathDisposition,
  type AttitudeTier,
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
  type TemporaryAttitudeShiftRecord,
  type TemplateComponent
} from '../../types/components.types.ts';
import type { DeceasedActorArchiveRecord, EntityId, GameState } from '../../types/game-state.types.ts';
import { getRuleset } from '../../rulesets/registry.ts';
import { getTurnsPerDay as computeTurnsPerDayFromScale } from '../../utils/duration.ts';

function getSocialTurnsPerDay(state: Readonly<GameState>): number {
  const scale =
    state.campaign?.rules?.worldClock ?? getRuleset(state.campaign?.manifest?.rulesetId).getDefaultWorldClockConfig?.();
  return Math.max(1, computeTurnsPerDayFromScale(scale));
}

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

/** Incoming social edge record returned by `getIncomingSocialEdges`. */
export interface IncomingSocialEdgeRecord {
  readonly sourceEntityId: EntityId;
  readonly edge: DirectedSocialEdge;
}

const incomingSocialEdgeCache = new WeakMap<object, ReadonlyMap<EntityId, ReadonlyArray<IncomingSocialEdgeRecord>>>();

function buildIncomingSocialEdgeIndex(
  state: Readonly<GameState>
): ReadonlyMap<EntityId, ReadonlyArray<IncomingSocialEdgeRecord>> {
  const index = new Map<EntityId, IncomingSocialEdgeRecord[]>();
  const seenSources = new Set<EntityId>();
  forEachWorldEntity(state, (sourceEntityId, comps) => {
    if (seenSources.has(sourceEntityId)) return;
    seenSources.add(sourceEntityId);
    const graph = comps[ComponentType.SocialGraph] as SocialGraphComponent | undefined;
    if (!graph) return;
    for (const edge of Object.values(graph.edges)) {
      let bucket = index.get(edge.targetEntityId);
      if (!bucket) {
        bucket = [];
        index.set(edge.targetEntityId, bucket);
      }
      bucket.push({ sourceEntityId, edge });
    }
  });
  return index;
}

/**
 * Returns all directed social edges pointing toward `targetId`, indexed cleanly per immutable `GameState` snapshot.
 *
 * @param state Current readonly GameState.
 * @param targetId Target actor EntityId whose incoming edges are queried.
 * @returns Readonly array of `{ sourceEntityId, edge }` records.
 */
export function getIncomingSocialEdges(
  state: Readonly<GameState>,
  targetId: EntityId
): ReadonlyArray<IncomingSocialEdgeRecord> {
  let cached = incomingSocialEdgeCache.get(state);
  if (!cached) {
    cached = buildIncomingSocialEdgeIndex(state);
    incomingSocialEdgeCache.set(state, cached);
  }
  return cached.get(targetId) ?? [];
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
  const turnsPerDay = getSocialTurnsPerDay(state);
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
 * Removes all `BondSlotRecord`s from `observerId` toward `targetId` whose merged `roleTags`
 * (per-slot `bond.roleTags` plus `bondTypes[bond.bondKind]?.roleTags`) match any tag in `roleTagsAny`.
 *
 * @param state Current immutable GameState.
 * @param observerId Observer EntityId.
 * @param targetId Target EntityId.
 * @param roleTagsAny Role tags identifying the bond family to sever (e.g. `'bond:romantic'`).
 * @param bondTypes Optional resolved bond type registry (`resolveBondTypes(state.campaign)`).
 * @returns Updated GameState.
 */
export function removeSocialBondsByRoleTags(
  state: GameState,
  observerId: EntityId,
  targetId: EntityId,
  roleTagsAny: ReadonlyArray<string>,
  bondTypes?: Readonly<Record<string, { readonly roleTags?: ReadonlyArray<string> | undefined }>>
): GameState {
  if (roleTagsAny.length === 0) return state;
  const graph = getComponent(state, observerId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
  const edge = graph?.edges[String(targetId)];
  if (!graph || !edge || edge.bonds.length === 0) return state;

  const targetTagSet = new Set<string>(roleTagsAny);
  const registry = bondTypes ?? state.campaign?.bondTypes ?? {};
  const filtered = edge.bonds.filter((bond) => {
    const defTags = registry[bond.bondKind]?.roleTags ?? [];
    const slotTags = bond.roleTags ?? [];
    return !defTags.some((t) => targetTagSet.has(t)) && !slotTags.some((t) => targetTagSet.has(t));
  });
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

function updateSocialEdgesAcrossWorld(
  state: GameState,
  targetId: EntityId,
  updater: (edge: DirectedSocialEdge) => DirectedSocialEdge | undefined
): GameState {
  const targetKey = String(targetId);
  let nextState = mapAllWorldEntityComponents(state, (_entityId, comps) => {
    const res = updateSocialEdgesTargetingEntityInRecord(comps, targetKey, updater);
    return res.changed ? res.next : undefined;
  });

  if (nextState.deceasedActors) {
    let deceasedChanged = false;
    const updatedDeceased: Record<string, DeceasedActorArchiveRecord> = { ...nextState.deceasedActors };
    for (const [archKey, archRec] of Object.entries(nextState.deceasedActors)) {
      const res = updateSocialEdgesTargetingEntityInRecord(archRec.archivedComponents, targetKey, updater);
      if (res.changed) {
        deceasedChanged = true;
        updatedDeceased[archKey] = { ...archRec, archivedComponents: res.next };
      }
    }
    if (deceasedChanged) {
      nextState = {
        ...nextState,
        deceasedActors: updatedDeceased
      };
    }
  }

  return nextState;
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

/**
 * Checks whether any actor across active, dormant area, persistent, evicted streaming chunk,
 * or archived deceased entities holds a `SocialGraphComponent` edge pointing to `targetId`.
 *
 * @param state Current readonly GameState.
 * @param targetId Target EntityId to search for.
 * @returns True if at least one actor references `targetId` in their social graph.
 */
export function hasAnySocialGraphReferenceTo(state: Readonly<GameState>, targetId: EntityId): boolean {
  if (getIncomingSocialEdges(state, targetId).length > 0) {
    return true;
  }
  if (state.deceasedActors) {
    const targetKey = String(targetId);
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

/**
 * Evaluates the latest active two-phase temporary attitude shift on `edge` at `currentTurn` (`Gap 35`).
 */
export function evaluateActiveTemporaryAttitudeShift(
  edge: DirectedSocialEdge | undefined,
  currentTurn: number
): { readonly attitude: AttitudeTier; readonly label: string } | undefined {
  const shifts = edge?.temporaryAttitudeShifts;
  if (!shifts || shifts.length === 0) return undefined;
  for (let i = shifts.length - 1; i >= 0; i--) {
    const shift = shifts[i]!;
    if (currentTurn >= shift.appliedTurn && currentTurn < shift.expiresAtTurn) {
      return { attitude: shift.shiftedAttitude, label: shift.label };
    }
    if (
      shift.postExpiryAttitude !== undefined &&
      shift.postExpiryExpiresAtTurn !== undefined &&
      currentTurn >= shift.expiresAtTurn &&
      currentTurn < shift.postExpiryExpiresAtTurn
    ) {
      return { attitude: shift.postExpiryAttitude, label: shift.label };
    }
  }
  return undefined;
}

/**
 * Appends or replaces a timestamped two-phase `TemporaryAttitudeShiftRecord` on `observerId -> targetId` (`Gap 35`).
 */
export function addTemporaryAttitudeShift(
  state: GameState,
  observerId: EntityId,
  targetId: EntityId,
  shift: TemporaryAttitudeShiftRecord
): GameState {
  if (observerId === targetId) return state;
  const currentTurn = state.globalTurn ?? 0;
  const graph =
    (getComponent(state, observerId, ComponentType.SocialGraph) as SocialGraphComponent | undefined) ??
    createDefaultSocialGraphComponent();
  const edge = getOrCreateSocialEdge(graph, targetId, currentTurn);
  const filtered = (edge.temporaryAttitudeShifts ?? []).filter((s) => s.shiftId !== shift.shiftId);
  return writeSocialEdge(state, observerId, graph, {
    ...edge,
    lastInteractionTurn: currentTurn,
    temporaryAttitudeShifts: [...filtered, shift]
  });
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

    const activeShifts = (edge.temporaryAttitudeShifts ?? []).filter(
      (s) => (s.postExpiryExpiresAtTurn ?? s.expiresAtTurn) > currentTurn
    );
    if (activeShifts.length !== (edge.temporaryAttitudeShifts?.length ?? 0)) {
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
      !edge.targetMemorial &&
      activeShifts.length === 0
    ) {
      changed = true;
      continue;
    }

    let nextEdge: DirectedSocialEdge =
      activeMods.length !== edge.opinionModifiers.length ? { ...edge, opinionModifiers: activeMods } : edge;
    if (activeShifts.length !== (nextEdge.temporaryAttitudeShifts?.length ?? 0)) {
      const { temporaryAttitudeShifts: _droppedShifts, ...restEdge } = nextEdge;
      nextEdge = activeShifts.length > 0 ? { ...restEdge, temporaryAttitudeShifts: activeShifts } : restEdge;
    }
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
  const turnsPerDay = getSocialTurnsPerDay(state);
  const maxRelations = state.campaign.rules.social?.maxTrackedRelations ?? MAX_TRACKED_RELATIONS_PER_ACTOR;
  const archivedDeceasedIds = new Set<EntityId>(Object.values(state.deceasedActors ?? {}).map((rec) => rec.entityId));
  return mapAllWorldEntityComponents(state, (_entityId, comps) => {
    const res = pruneSocialGraphFromComponents(
      comps,
      reachableEntityIds,
      currentTurn,
      turnsPerDay,
      maxRelations,
      archivedDeceasedIds
    );
    return res.changed ? res.next : undefined;
  });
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
