import { CURRENT_ARCHIVE_SCHEMA_VERSION, MIN_SUPPORTED_ARCHIVE_SCHEMA_VERSION } from '../constants/save.constants.ts';
import {
  ARCHIVABLE_ACTOR_TAGS,
  DEFAULT_RESURRECTION_HP_RATIO,
  MAX_ARCHIVED_DECEASED_ACTORS,
  SOCIAL_AXIS_EPSILON
} from '../constants/social.constants.ts';
import { getComponent, removeEntity } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { updateSpatialIndex } from '../core/ecs/ecs_spatial.ts';
import { addActor } from '../core/scheduler.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import {
  type AIComponent,
  type ActorComponent,
  type Component,
  ComponentType,
  type EquipmentComponent,
  type FactionComponent,
  type FighterComponent,
  type InventoryComponent,
  type MemoryComponent,
  type PositionComponent,
  type SocialGraphComponent,
  type TagsComponent,
  type TemplateComponent
} from '../types/components.types.ts';
import type { AreaData, DeceasedActorArchiveRecord, EntityId, GameState } from '../types/game-state.types.ts';
import type { ActorDeathDispositionResult } from '../types/ruleset.types.ts';
import {
  clearSocialTargetMemorial,
  collectSocialGraphEntityIds,
  evaluateOpinionModifierValue,
  hasAnySocialGraphReferenceTo
} from './social/social_graph.system.ts';
import { getTurnsPerDay } from './world_clock.system.ts';

/** Context captured when archiving a dying actor into `GameState.deceasedActors`. */
export interface ArchiveDeceasedActorContext {
  readonly deathAreaId: string;
  readonly deathPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
  readonly killerEntityId?: EntityId | undefined;
  readonly causeOfDeath?: string | undefined;
  readonly corpseEntityId?: EntityId | undefined;
}

/** Options controlling how `restoreDeceasedActorToWorld` re-hydrates a resurrected actor. */
export interface RestoreDeceasedActorOptions {
  readonly restoredHp?: number | undefined;
  readonly restoredHpRatio?: number | undefined;
  readonly bypassResurrectableCheck?: boolean | undefined;
  readonly removeCorpse?: boolean | undefined;
}

/** Structured result returned by `restoreDeceasedActorToWorld`. */
export interface RestoreDeceasedActorResult {
  readonly state: GameState;
  readonly restored: boolean;
  readonly reason?: string | undefined;
}

const DEFAULT_MORTAL_DEATH_DISPOSITION: ActorDeathDispositionResult = {
  disposition: 'mortal_death',
  resurrectable: true,
  spawnsCorpse: true
};

/** Archival disposition applied to each ECS component type when building a deceased actor snapshot. */
export type ComponentArchivePolicyAction = 'archive' | 'omit_transient' | 'strip_transient';

/**
 * Compile-time exhaustive policy mapping every `ComponentType` to its archival disposition
 * (`archive` full component, `omit_transient` world/tile-bound transient data, or `strip_transient` prune subfields).
 */
export const COMPONENT_ARCHIVE_POLICY = {
  [ComponentType.Position]: 'omit_transient',
  [ComponentType.Renderable]: 'archive',
  [ComponentType.Coating]: 'archive',
  [ComponentType.Player]: 'archive',
  [ComponentType.Actor]: 'archive',
  [ComponentType.Interactable]: 'archive',
  [ComponentType.GodMode]: 'archive',
  [ComponentType.Fighter]: 'archive',
  [ComponentType.AI]: 'strip_transient',
  [ComponentType.Item]: 'archive',
  [ComponentType.Inventory]: 'strip_transient',
  [ComponentType.Equipment]: 'strip_transient',
  [ComponentType.StatusEffects]: 'omit_transient',
  [ComponentType.Faction]: 'archive',
  [ComponentType.Hunger]: 'archive',
  [ComponentType.Trap]: 'archive',
  [ComponentType.Tags]: 'archive',
  [ComponentType.Traits]: 'archive',
  [ComponentType.Portal]: 'archive',
  [ComponentType.EdgeTransition]: 'archive',
  [ComponentType.Persistent]: 'archive',
  [ComponentType.Memory]: 'strip_transient',
  [ComponentType.QuestLog]: 'archive',
  [ComponentType.Template]: 'archive',
  [ComponentType.Damage]: 'omit_transient',
  [ComponentType.Death]: 'omit_transient',
  [ComponentType.Scheme]: 'archive',
  [ComponentType.Agreement]: 'archive',
  [ComponentType.Clue]: 'archive',
  [ComponentType.Lock]: 'archive',
  [ComponentType.Field]: 'omit_transient',
  [ComponentType.Dialogue]: 'archive',
  [ComponentType.Attitude]: 'archive',
  [ComponentType.Identity]: 'archive',
  [ComponentType.Chronicle]: 'archive',
  [ComponentType.Shop]: 'omit_transient',
  [ComponentType.Services]: 'archive',
  [ComponentType.Nemesis]: 'archive',
  [ComponentType.InteractionScore]: 'archive',
  [ComponentType.DirectorBudget]: 'archive',
  [ComponentType.RulesetData]: 'archive',
  [ComponentType.PropertyOverlay]: 'archive',
  [ComponentType.ControllerLink]: 'archive',
  [ComponentType.ResourcePool]: 'archive',
  [ComponentType.TacticalDoctrine]: 'archive',
  [ComponentType.Crossing]: 'archive',
  [ComponentType.Breath]: 'archive',
  [ComponentType.LightEmitter]: 'archive',
  [ComponentType.Structural]: 'archive',
  [ComponentType.Corpse]: 'omit_transient',
  [ComponentType.Religion]: 'archive',
  [ComponentType.IdentityMask]: 'archive',
  [ComponentType.Needs]: 'archive',
  [ComponentType.LaborProfile]: 'archive',
  [ComponentType.TacticalDeck]: 'archive',
  [ComponentType.DelayedDamageBuffer]: 'archive',
  [ComponentType.PointAllocation]: 'archive',
  [ComponentType.InvariantTrack]: 'archive',
  [ComponentType.Preferences]: 'archive',
  [ComponentType.Schedule]: 'archive',
  [ComponentType.SocialGraph]: 'strip_transient',
  [ComponentType.Husbandry]: 'archive',
  [ComponentType.LifeCycle]: 'archive',
  [ComponentType.Ambition]: 'archive',
  [ComponentType.ItemLegacy]: 'archive',
  [ComponentType.CohortOrigin]: 'archive',
  [ComponentType.Wound]: 'archive'
} as const satisfies Readonly<Record<ComponentType, ComponentArchivePolicyAction>>;

/**
 * Resolves the canonical death disposition, afterlife routing, corpse-spawning, and resurrection eligibility
 * for `victimId` by delegating to `RulesetContract.resolveActorDeathDisposition?` (defaulting to mortal death).
 *
 * @param state Current readonly GameState.
 * @param victimId Dying actor EntityId.
 * @param killerId Optional killer EntityId.
 * @param causeOfDeath Optional cause-of-death label.
 * @returns Resolved `ActorDeathDispositionResult`.
 */
export function resolveActorDeathDisposition(
  state: Readonly<GameState>,
  victimId: EntityId,
  killerId?: EntityId,
  causeOfDeath?: string
): ActorDeathDispositionResult {
  const ruleset = getActiveRuleset(state as GameState);
  if (ruleset.resolveActorDeathDisposition) {
    return ruleset.resolveActorDeathDisposition(state, victimId, killerId, causeOfDeath);
  }
  return DEFAULT_MORTAL_DEATH_DISPOSITION;
}

/**
 * Determines whether `victimId` should be archived into `GameState.deceasedActors` upon death.
 * Archives any actor that is notable, bonded, unique, controlled, religious, or explicitly requested
 * by the Cartridge/campaign, while avoiding save bloat from unnamed disposable trash mobs.
 *
 * @param state Current readonly GameState.
 * @param victimId Dying actor EntityId.
 * @param dispositionResult Resolved death disposition from `resolveActorDeathDisposition`.
 * @returns True if a stripped snapshot should be stored in `GameState.deceasedActors`.
 */
export function shouldArchiveDeceasedActor(
  state: Readonly<GameState>,
  victimId: EntityId,
  dispositionResult: Readonly<ActorDeathDispositionResult>
): boolean {
  if (dispositionResult.shouldArchive === false) return false;
  if (dispositionResult.shouldArchive === true) return true;
  if (state.campaign.rules.social?.archiveAllDeceasedActors === true) return true;

  if (
    getComponent(state, victimId, ComponentType.Identity) !== undefined ||
    getComponent(state, victimId, ComponentType.Chronicle) !== undefined ||
    getComponent(state, victimId, ComponentType.Nemesis) !== undefined ||
    getComponent(state, victimId, ComponentType.ControllerLink) !== undefined ||
    getComponent(state, victimId, ComponentType.Player) !== undefined ||
    getComponent(state, victimId, ComponentType.Religion) !== undefined
  ) {
    return true;
  }

  const tags = (getComponent(state, victimId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  if (tags.some((t) => ARCHIVABLE_ACTOR_TAGS.includes(t))) {
    return true;
  }

  return hasAnySocialGraphReferenceTo(state, victimId);
}

function sanitizeArchivedComponentRecord(
  comps: Readonly<Record<string, Component>>,
  currentTurn: number,
  turnsPerDay: number
): Readonly<Record<string, Component>> {
  const stripped: Record<string, Component> = {};
  const policyMap: Readonly<Record<string, ComponentArchivePolicyAction>> = COMPONENT_ARCHIVE_POLICY;
  for (const [key, comp] of Object.entries(comps)) {
    const policy = policyMap[key] ?? 'archive';
    if (policy === 'omit_transient') continue;
    if (policy !== 'strip_transient') {
      stripped[key] = comp;
      continue;
    }

    if (key === ComponentType.Inventory) {
      const inv = comp as InventoryComponent;
      stripped[key] = { ...inv, items: [] };
      continue;
    }

    if (key === ComponentType.Equipment) {
      const equip = comp as EquipmentComponent;
      stripped[key] = {
        ...equip,
        slots: equip.slots.map((slot) => (slot.equippedItem !== null ? { ...slot, equippedItem: null } : slot))
      };
      continue;
    }

    if (key === ComponentType.AI) {
      const ai = comp as AIComponent;
      if (ai.lastUtilitySnapshot !== undefined) {
        const { lastUtilitySnapshot: _ignored, ...restAi } = ai;
        stripped[key] = restAi;
      } else {
        stripped[key] = ai;
      }
      continue;
    }

    if (key === ComponentType.Memory) {
      const mem = comp as MemoryComponent;
      const filteredThoughts = mem.thoughts?.filter(
        (t) => t.expiresAtTurn === undefined || t.expiresAtTurn > currentTurn
      );
      stripped[key] = {
        ...mem,
        ...(filteredThoughts !== undefined ? { thoughts: filteredThoughts } : {})
      };
      continue;
    }

    if (key === ComponentType.SocialGraph) {
      const graph = comp as SocialGraphComponent;
      const cleanedEdges: Record<string, (typeof graph.edges)[string]> = {};
      for (const [edgeKey, edge] of Object.entries(graph.edges)) {
        const activeMods = edge.opinionModifiers.filter(
          (m) => Math.abs(evaluateOpinionModifierValue(m, currentTurn, turnsPerDay)) >= SOCIAL_AXIS_EPSILON
        );
        cleanedEdges[edgeKey] =
          activeMods.length !== edge.opinionModifiers.length ? { ...edge, opinionModifiers: activeMods } : edge;
      }
      stripped[key] = {
        ...graph,
        edges: cleanedEdges
      };
      continue;
    }

    stripped[key] = comp;
  }
  return stripped;
}

/**
 * Builds a lean, resurrection-ready stripped component snapshot for `victimId`, preserving full identity,
 * RulesetData (classes, feats, level history, spells, skills), Fighter stats, Memory, Preferences, SocialGraph,
 * Religion, and body slots while stripping world-bound transient fields and already-dropped item references.
 *
 * @param state Current readonly GameState.
 * @param victimId Dying actor EntityId.
 * @returns Stripped component record suitable for persistence in `GameState.deceasedActors`.
 */
export function buildStrippedDeceasedSnapshot(
  state: Readonly<GameState>,
  victimId: EntityId
): Readonly<Record<string, Component>> {
  const comps = state.components.get(victimId);
  if (!comps) return {};
  return sanitizeArchivedComponentRecord(comps, state.globalTurn ?? 0, getTurnsPerDay(state));
}

/**
 * Archives a single normalized `DeceasedActorArchiveRecord` for `victimId` into `state.deceasedActors`.
 * Must be invoked BEFORE `removeEntity(state, victimId)` deletes the entity's live components.
 *
 * @param state Current immutable GameState.
 * @param victimId Dying actor EntityId.
 * @param dispositionResult Resolved death/afterlife disposition.
 * @param context Death area, position, killer, cause, and optional corpse EntityId.
 * @returns Updated GameState.
 */
export function archiveDeceasedActor(
  state: GameState,
  victimId: EntityId,
  dispositionResult: Readonly<ActorDeathDispositionResult>,
  context: Readonly<ArchiveDeceasedActorContext>
): GameState {
  const displayName = resolveEntityDisplayName(state, victimId, `Entity #${victimId}`);
  const templateId = (getComponent(state, victimId, ComponentType.Template) as TemplateComponent | undefined)
    ?.templateId;
  const factionId = (getComponent(state, victimId, ComponentType.Faction) as FactionComponent | undefined)?.factionId;
  const archivedComponents = buildStrippedDeceasedSnapshot(state, victimId);

  const record: DeceasedActorArchiveRecord = {
    archiveSchemaVersion: CURRENT_ARCHIVE_SCHEMA_VERSION,
    entityId: victimId,
    displayName,
    ...(templateId !== undefined ? { templateId } : {}),
    ...(factionId !== undefined ? { factionId } : {}),
    diedAtTurn: state.globalTurn ?? 0,
    deathAreaId: context.deathAreaId,
    ...(context.deathPos !== undefined ? { deathPos: context.deathPos } : {}),
    ...(context.killerEntityId !== undefined ? { killerEntityId: context.killerEntityId } : {}),
    ...(context.causeOfDeath !== undefined ? { causeOfDeath: context.causeOfDeath } : {}),
    disposition: dispositionResult.disposition,
    ...(dispositionResult.afterlifeDestinationId !== undefined
      ? { afterlifeDestinationId: dispositionResult.afterlifeDestinationId }
      : {}),
    resurrectable: dispositionResult.resurrectable,
    ...(context.corpseEntityId !== undefined ? { corpseEntityId: context.corpseEntityId } : {}),
    archivedComponents
  };

  return {
    ...state,
    deceasedActors: {
      ...(state.deceasedActors ?? {}),
      [String(victimId)]: record
    }
  };
}

/**
 * Reads an archived deceased actor record by its original `EntityId`.
 *
 * @param state Current readonly GameState.
 * @param entityId Original EntityId of the deceased actor.
 * @returns The `DeceasedActorArchiveRecord`, or `undefined`.
 */
export function getDeceasedActorRecord(
  state: Readonly<GameState>,
  entityId: EntityId
): DeceasedActorArchiveRecord | undefined {
  return state.deceasedActors?.[String(entityId)];
}

/**
 * Restores an archived deceased actor back into the active world on its **exact original `EntityId`**
 * (preserving every living relative's `SocialGraphComponent` edges, bonds, and history automatically),
 * clears `targetMemorial` across surviving actors' social graphs, places the actor at `targetPos`,
 * restores HP, and re-registers the actor in the turn scheduler.
 *
 * @param state Current immutable GameState.
 * @param entityId Original EntityId in `state.deceasedActors`.
 * @param targetPos Destination tile coordinates in the current area.
 * @param options Optional HP override, corpse removal flag, or True Resurrection / Wish bypass.
 * @returns `{ state, restored, reason? }`.
 */
export function restoreDeceasedActorToWorld(
  state: GameState,
  entityId: EntityId,
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  options?: Readonly<RestoreDeceasedActorOptions>
): RestoreDeceasedActorResult {
  const key = String(entityId);
  const record = state.deceasedActors?.[key];
  if (!record) {
    return { state, restored: false, reason: `No archived deceased actor record found for Entity #${entityId}.` };
  }
  if (state.entities.includes(entityId) || state.components.has(entityId)) {
    return { state, restored: false, reason: `${record.displayName} is already alive in the active area.` };
  }
  const archiveVersion =
    typeof record.archiveSchemaVersion === 'number' && Number.isFinite(record.archiveSchemaVersion)
      ? record.archiveSchemaVersion
      : 0;
  if (archiveVersion < MIN_SUPPORTED_ARCHIVE_SCHEMA_VERSION || archiveVersion > CURRENT_ARCHIVE_SCHEMA_VERSION) {
    return {
      state,
      restored: false,
      reason: `Incompatible deceased archive schema version v${archiveVersion} for ${record.displayName}; expected v${CURRENT_ARCHIVE_SCHEMA_VERSION}.`
    };
  }
  if (!record.resurrectable && options?.bypassResurrectableCheck !== true) {
    return {
      state,
      restored: false,
      reason: `${record.displayName} cannot be restored (${record.disposition}).`
    };
  }

  const archivedFighter = record.archivedComponents[ComponentType.Fighter] as FighterComponent | undefined;
  if (
    archivedFighter !== undefined &&
    (!Number.isFinite(archivedFighter.maxHp) || archivedFighter.maxHp <= 0 || !Number.isFinite(archivedFighter.hp))
  ) {
    return {
      state,
      restored: false,
      reason: `Cannot restore ${record.displayName}: Fighter component has invalid HP bounds.`
    };
  }

  const restoredComps: Record<string, Component> = { ...record.archivedComponents };
  delete restoredComps[ComponentType.StatusEffects];
  const posComp: PositionComponent = {
    type: ComponentType.Position,
    x: targetPos.x,
    y: targetPos.y,
    ...(targetPos.z !== undefined ? { z: targetPos.z } : {})
  };
  restoredComps[ComponentType.Position] = posComp;

  const fighter = restoredComps[ComponentType.Fighter] as FighterComponent | undefined;
  if (fighter) {
    const ratio = options?.restoredHpRatio ?? DEFAULT_RESURRECTION_HP_RATIO;
    const computedHp =
      options?.restoredHp !== undefined ? options.restoredHp : Math.max(1, Math.floor(fighter.maxHp * ratio));
    restoredComps[ComponentType.Fighter] = {
      ...fighter,
      hp: Math.max(1, Math.min(fighter.maxHp, computedHp))
    };
  }

  const nextComponents = new Map(state.components);
  nextComponents.set(entityId, restoredComps);

  const nextDeceased: Record<string, DeceasedActorArchiveRecord> = { ...(state.deceasedActors ?? {}) };
  delete nextDeceased[key];
  const hasRemainingDeceased = Object.keys(nextDeceased).length > 0;

  const { deceasedActors: _prevDeceased, ...baseStateWithoutDeceased } = state;
  let nextState: GameState = {
    ...baseStateWithoutDeceased,
    entities: [...state.entities, entityId],
    components: nextComponents,
    ...(hasRemainingDeceased ? { deceasedActors: nextDeceased } : {})
  };

  if (options?.removeCorpse === true && record.corpseEntityId !== undefined) {
    const corpseId = record.corpseEntityId;
    if (nextState.entities.includes(corpseId) || nextState.components.has(corpseId)) {
      nextState = removeEntity(nextState, corpseId);
    } else if (record.deathAreaId && nextState.areas.has(record.deathAreaId)) {
      const dormantArea = nextState.areas.get(record.deathAreaId);
      if (dormantArea && (dormantArea.entities.includes(corpseId) || dormantArea.components.has(corpseId))) {
        const nextAreaComps = new Map(dormantArea.components);
        nextAreaComps.delete(corpseId);
        const nextAreas = new Map<string, AreaData>(nextState.areas);
        nextAreas.set(record.deathAreaId, {
          ...dormantArea,
          entities: dormantArea.entities.filter((id) => id !== corpseId),
          components: nextAreaComps
        });
        nextState = { ...nextState, areas: nextAreas };
      }
    }
  }

  const activeRuleset = getActiveRuleset(nextState);
  if (activeRuleset.onActorResurrected) {
    nextState = activeRuleset.onActorResurrected(nextState, entityId);
  }

  nextState = clearSocialTargetMemorial(nextState, entityId);
  nextState = updateSpatialIndex(nextState);

  const actorComp = nextState.components.get(entityId)?.[ComponentType.Actor] as ActorComponent | undefined;
  if (actorComp) {
    addActor(entityId, true);
  }

  return { state: nextState, restored: true };
}

function isProtectedArchivedRecord(state: Readonly<GameState>, record: Readonly<DeceasedActorArchiveRecord>): boolean {
  if (hasAnySocialGraphReferenceTo(state, record.entityId)) return true;
  const tags = (record.archivedComponents[ComponentType.Tags] as TagsComponent | undefined)?.tags ?? [];
  if (tags.some((t) => ARCHIVABLE_ACTOR_TAGS.includes(t))) return true;
  if (
    record.archivedComponents[ComponentType.Player] !== undefined ||
    record.archivedComponents[ComponentType.ControllerLink] !== undefined ||
    record.archivedComponents[ComponentType.Nemesis] !== undefined
  ) {
    return true;
  }
  return false;
}

/**
 * Strips expired thoughts/modifiers inside `GameState.deceasedActors` and enforces `MAX_ARCHIVED_DECEASED_ACTORS`
 * during save serialization without evicting records referenced by living social graphs or tagged unique/notable.
 *
 * @param state Current immutable GameState.
 * @returns Pruned GameState (or original reference when unchanged).
 */
export function pruneDeceasedArchiveOnSave(state: GameState): GameState {
  if (!state.deceasedActors) return state;
  const entries = Object.entries(state.deceasedActors);
  if (entries.length === 0) return state;

  const currentTurn = state.globalTurn ?? 0;
  const turnsPerDay = getTurnsPerDay(state);

  let keptEntries = entries;
  if (entries.length > MAX_ARCHIVED_DECEASED_ACTORS) {
    const protectedEntries = entries.filter(([, rec]) => isProtectedArchivedRecord(state, rec));
    const evictableEntries = entries
      .filter(([, rec]) => !isProtectedArchivedRecord(state, rec))
      .sort(([, a], [, b]) => b.diedAtTurn - a.diedAtTurn);
    const budget = Math.max(0, MAX_ARCHIVED_DECEASED_ACTORS - protectedEntries.length);
    keptEntries = [...protectedEntries, ...evictableEntries.slice(0, budget)];
  }

  const nextDeceased: Record<string, DeceasedActorArchiveRecord> = {};
  for (const [key, rec] of keptEntries) {
    nextDeceased[key] = {
      ...rec,
      archivedComponents: sanitizeArchivedComponentRecord(rec.archivedComponents, currentTurn, turnsPerDay)
    };
  }

  return {
    ...state,
    deceasedActors: nextDeceased
  };
}

/**
 * Feeds every EntityId held inside `deceasedActors` (`entityId`, `killerEntityId`, `corpseEntityId`,
 * and archived `SocialGraph` references) into `computeSafeNextEntityId` so dead IDs are never recycled.
 *
 * @param deceasedActors Optional archived deceased actors map.
 * @param pushRef Collector callback invoked for each referenced EntityId.
 */
export function collectDeceasedArchiveEntityIds(
  deceasedActors: Readonly<Record<string, DeceasedActorArchiveRecord>> | undefined,
  pushRef: (id: EntityId | undefined) => void
): void {
  if (!deceasedActors) return;
  for (const rec of Object.values(deceasedActors)) {
    pushRef(rec.entityId);
    pushRef(rec.killerEntityId);
    pushRef(rec.corpseEntityId);
    collectSocialGraphEntityIds(rec.archivedComponents, pushRef);
  }
}
