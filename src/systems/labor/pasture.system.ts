import {
  DEFAULT_MANUAL_BREED_SEARCH_RADIUS,
  DEFAULT_PASTURE_BREEDING_INTERVAL_DAYS,
  MAX_PASTURE_CATCHUP_BREEDING_PASSES
} from '../../constants/lifecycle.constants.ts';
import {
  DEFAULT_PASTURE_FORAGE_LEVEL,
  FALLBACK_LIVESTOCK_UNIT_PRICE,
  MIN_GRAZING_FORAGE_LEVEL,
  PASTURE_DAILY_FORAGE_REGEN
} from '../../constants/settlement.constants.ts';
import { addComponent, getComponent, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { spawnItem } from '../../core/ecs/ecs_item_promoter.ts';
import { isInMapBounds } from '../../map/map_accessor.ts';
import type { HusbandryProfile, HusbandryYieldVerb } from '../../types/campaign/settlement.ts';
import type { PastureZone, VoxelCoord } from '../../types/colony.types.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FighterComponent,
  type HusbandryComponent,
  type InventoryComponent,
  type ItemComponent,
  type LifeCycleComponent,
  type PositionComponent,
  type TagsComponent,
  type TemplateComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { resolveControllerLinkRoleProfile } from '../../utils/companion_profiles.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import { updateControllerLink } from '../companion_commands.system.ts';
import { resolveCurrencyConfig, resolveItemBaseValueInBaseUnits } from '../currency.system.ts';
import { collectActiveLifeStageEffects, resolveActorGenderId } from '../lifecycle/age_stage.system.ts';
import {
  matchReproductionMatrixEntry,
  type ReproductionAttemptResult,
  resolveActorSpeciesKey,
  resolveReproductionAttempt
} from '../lifecycle/reproduction.system.ts';
import { reportActorActionBlocked } from '../feedback.system.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { processQuestEvent } from '../quest.system.ts';
import { evaluateActorInterpersonalEligibility } from '../social/exclusivity.ts';
import { getTurnsPerDay, readWorldClock } from '../world_clock.system.ts';
import { addTileDesignation, completeDesignationAt } from './designation.system.ts';
import { destroyItemEntity } from './farming.system.ts';
import { ensureColonyState } from './job_blackboard.ts';
import { foundOrBindAreaSettlement, updateAreaSettlement } from './settlement.system.ts';
import { resolveEffectiveSettlementPolicyProfile } from './settlement_policy.system.ts';
import { collectStockpileItemEntities, findStockpilesByRole } from './stockpile.system.ts';

import type { HusbandryVerbDefinition } from '../../types/campaign/vocabularies.ts';

/** Canonical livestock husbandry verbs dispatched via `apply.system.ts`. */
export type HusbandryVerb = 'feed' | 'breed' | HusbandryYieldVerb | string;

/** Set of all built-in livestock husbandry verbs. */
export const HUSBANDRY_VERBS: ReadonlySet<string> = new Set<string>(['feed', 'milk', 'shear', 'collect_egg', 'breed']);

/** Builds a fresh `HusbandryComponent` from a declarative `HusbandryProfile` at `spawnTurn`. */
export function createHusbandryComponentFromProfile(profile: HusbandryProfile, spawnTurn: number): HusbandryComponent {
  const lastYieldTurnByVerb: Record<string, number> = {};
  const readyYieldByVerb: Record<string, boolean> = {};
  for (const y of profile.yields) {
    lastYieldTurnByVerb[y.verb] = spawnTurn;
    readyYieldByVerb[y.verb] = false;
  }
  return {
    type: ComponentType.Husbandry,
    speciesTag: profile.speciesTag,
    lastFedTurn: spawnTurn,
    isFed: true,
    quality: 1.0,
    lastYieldTurnByVerb,
    readyYieldByVerb,
    lastUpdatedTurn: spawnTurn
  };
}

/** Result of executing a husbandry verb (`feed`, `milk`, `shear`, `collect_egg`) on a livestock Actor. */
export interface HusbandryVerbResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly producedItemIds: ReadonlyArray<EntityId>;
}

/** Result of $O(1)$ analytical pasture & livestock catch-up for an area. */
export interface PastureCatchUpResult {
  readonly state: GameState;
  readonly animalsUpdated: number;
  readonly surplusTreasuryUnits: number;
}

/**
 * Resolves an actor's declarative `HusbandryProfile` from `HusbandryComponent.customProfile`
 * (for dynamically blended hybrid livestock), then `EntityTemplate`, falling back to
 * `RulesetContract.resolveActorHusbandryProfile` for race-hydrated actors.
 */
export function resolveActorHusbandryProfile(
  state: Readonly<GameState>,
  entityId: EntityId
): HusbandryProfile | undefined {
  const husbandry = getComponent(state, entityId, ComponentType.Husbandry) as HusbandryComponent | undefined;
  if (husbandry?.customProfile) return husbandry.customProfile;
  const tplComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  const templateProfile = tplComp ? state.campaign.entities[tplComp.templateId]?.husbandryProfile : undefined;
  if (templateProfile) return templateProfile;
  return getActiveRuleset(state as GameState).resolveActorHusbandryProfile?.(state, entityId);
}

/**
 * Collects live Layer-A semantic tags for husbandry predicate evaluation across
 * ECS tags, `HusbandryComponent.speciesTag`, `HusbandryProfile.speciesTag`,
 * active life-stage `grantedTags`, and ruleset-projected effective tags.
 */
function collectActorHusbandryTags(
  state: Readonly<GameState>,
  entityId: EntityId,
  husbandry?: HusbandryComponent,
  profile?: HusbandryProfile
): ReadonlySet<string> {
  const tags = new Set<string>(
    (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? []
  );
  if (husbandry?.speciesTag) tags.add(husbandry.speciesTag);
  if (profile?.speciesTag) tags.add(profile.speciesTag);
  const stageProj = collectActiveLifeStageEffects(state, entityId);
  if (stageProj) {
    for (const t of stageProj.grantedTags) tags.add(t);
  }
  const rulesetTags = getActiveRuleset(state as GameState).resolveActorEffectiveTags?.(state, entityId);
  if (rulesetTags) {
    for (const t of rulesetTags) tags.add(t);
  }
  return tags;
}

/** Evaluates declarative `requiredSelfTagsAll` and `requiredSelfTagsNone` predicates against live actor tags. */
function matchesHusbandryTagPredicates(
  actorTags: ReadonlySet<string>,
  requiredAll?: ReadonlyArray<string>,
  requiredNone?: ReadonlyArray<string>
): boolean {
  if (requiredAll && requiredAll.some((t) => !actorTags.has(t))) return false;
  if (requiredNone && requiredNone.some((t) => actorTags.has(t))) return false;
  return true;
}

/** Registers or updates a `PastureZone` inside `ColonySimulationState.pastures`. */
export function createPastureZone(
  state: GameState,
  input: {
    readonly id: string;
    readonly name: string;
    readonly cells: ReadonlyArray<VoxelCoord>;
    readonly carryingCapacity?: number | undefined;
    readonly speciesTags?: ReadonlyArray<string> | undefined;
    readonly initialForageLevel?: number | undefined;
  }
): GameState {
  const colony = ensureColonyState(state);
  const validCells = input.cells.filter((c) => isInMapBounds(state.map, c.x, c.y, c.z));
  const capacity = Math.max(1, input.carryingCapacity ?? Math.max(1, Math.floor(validCells.length / 2)));
  const existing = colony.pastures[input.id];
  const zone: PastureZone = {
    id: input.id,
    areaId: state.currentAreaId,
    name: input.name,
    cells: validCells,
    carryingCapacity: capacity,
    speciesTags: input.speciesTags ?? [],
    forageLevel: input.initialForageLevel ?? existing?.forageLevel ?? DEFAULT_PASTURE_FORAGE_LEVEL,
    assignedEntityIds: existing?.assignedEntityIds ?? [],
    lastUpdatedTurn: state.globalTurn ?? 0,
    lastBreedingAttemptDay: existing?.lastBreedingAttemptDay ?? readWorldClock(state).day
  };
  return {
    ...state,
    colonyState: {
      ...colony,
      pastures: {
        ...colony.pastures,
        [zone.id]: zone
      }
    }
  };
}

/**
 * Links a standard Actor (`Rule #18`) as controlled livestock (`ControllerLinkComponent.role = 'livestock'`)
 * and optionally assigns it to a `PastureZone`.
 */
export function assignLivestockToPasture(
  state: GameState,
  animalEntityId: EntityId,
  controllerEntityId: EntityId,
  pastureId: string
): { readonly state: GameState; readonly assigned: boolean } {
  const colony = ensureColonyState(state);
  const pasture = colony.pastures[pastureId];
  if (!pasture) return { state, assigned: false };

  const husbandry = getComponent(state, animalEntityId, ComponentType.Husbandry) as HusbandryComponent | undefined;
  const profile = resolveActorHusbandryProfile(state, animalEntityId);
  const speciesTag = husbandry?.speciesTag ?? profile?.speciesTag;

  const actorTags = (getComponent(state, animalEntityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const candidateTags = speciesTag !== undefined ? [speciesTag, ...actorTags] : actorTags;

  if (pasture.speciesTags.length > 0 && !pasture.speciesTags.some((t) => candidateTags.includes(t))) {
    return { state, assigned: false };
  }

  const alreadyAssigned = pasture.assignedEntityIds.includes(animalEntityId);
  if (!alreadyAssigned && pasture.assignedEntityIds.length >= pasture.carryingCapacity) {
    return { state, assigned: false };
  }

  const existingLink = getComponent(state, animalEntityId, ComponentType.ControllerLink) as
    ControllerLinkComponent | undefined;
  const livestockProfile = resolveControllerLinkRoleProfile('livestock');
  let nextState = updateControllerLink(state, animalEntityId, {
    controllerEntityId,
    tags: existingLink?.tags ?? livestockProfile.defaultTags,
    role: 'livestock',
    assignedZoneId: pastureId,
    stance: livestockProfile.defaultStance,
    followsAcrossAreas: livestockProfile.defaultFollowsAcrossAreas
  });

  if (husbandry) {
    nextState = addComponent(nextState, animalEntityId, {
      ...husbandry,
      pastureId
    });
  }

  if (!alreadyAssigned) {
    const latestColony = ensureColonyState(nextState);
    nextState = {
      ...nextState,
      colonyState: {
        ...latestColony,
        pastures: {
          ...latestColony.pastures,
          [pastureId]: {
            ...pasture,
            assignedEntityIds: [...pasture.assignedEntityIds, animalEntityId]
          }
        }
      }
    };
  }

  return { state: nextState, assigned: true };
}

function itemMatchesFeedTags(
  state: Readonly<GameState>,
  itemEntityId: EntityId,
  feedTags: ReadonlyArray<string>
): boolean {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  const itemDef = itemComp ? state.campaign.items[itemComp.itemId] : undefined;
  const tagsComp = getComponent(state, itemEntityId, ComponentType.Tags) as TagsComponent | undefined;
  const allTags = new Set<string>([...(itemDef?.tags ?? []), ...(tagsComp?.tags ?? [])]);
  return feedTags.length === 0 || feedTags.some((t) => allTags.has(t));
}

function tryConsumeFeedFromActorInventory(
  state: GameState,
  actorId: EntityId,
  feedTags: ReadonlyArray<string>,
  preferredToolId?: EntityId
): { readonly state: GameState; readonly consumed: boolean } {
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!inv) return { state, consumed: false };
  let idx = -1;
  if (preferredToolId !== undefined) {
    const prefIdx = inv.items.indexOf(preferredToolId);
    if (prefIdx >= 0 && itemMatchesFeedTags(state, preferredToolId, feedTags)) {
      idx = prefIdx;
    }
  }
  if (idx < 0) {
    idx = inv.items.findIndex((itemEntId) => itemMatchesFeedTags(state, itemEntId, feedTags));
  }
  if (idx < 0) return { state, consumed: false };
  const consumedId = inv.items[idx]!;
  let nextState = addComponent(state, actorId, {
    ...inv,
    items: inv.items.filter((_, i) => i !== idx)
  });
  nextState = destroyItemEntity(nextState, consumedId);
  return { state: nextState, consumed: true };
}

function tryConsumeFeedFromTrough(
  state: GameState,
  areaId: string,
  feedTags: ReadonlyArray<string>
): { readonly state: GameState; readonly consumed: boolean } {
  const troughs = findStockpilesByRole(state, 'feed_trough', areaId);
  for (const trough of troughs) {
    for (const itemEntityId of collectStockpileItemEntities(state, trough)) {
      if (itemMatchesFeedTags(state, itemEntityId, feedTags)) {
        return { state: destroyItemEntity(state, itemEntityId), consumed: true };
      }
    }
  }
  return { state, consumed: false };
}

function actorHasToolWithTag(
  state: Readonly<GameState>,
  actorId: EntityId,
  requiredTag: string,
  toolEntityId?: EntityId
): boolean {
  const hasToolTag = (itemEntId: EntityId): boolean => {
    const tags = (getComponent(state, itemEntId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    if (tags.includes(requiredTag)) return true;
    const ic = getComponent(state, itemEntId, ComponentType.Item) as ItemComponent | undefined;
    const defTags = ic ? state.campaign.items[ic.itemId]?.tags : undefined;
    return defTags?.includes(requiredTag) === true;
  };
  if (toolEntityId !== undefined && hasToolTag(toolEntityId)) return true;
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  return inv?.items.some((id) => hasToolTag(id)) === true;
}

function isCustomHusbandryVerbApplicable(
  state: Readonly<GameState>,
  actorId: EntityId,
  animalEntityId: EntityId,
  husbandry: HusbandryComponent,
  profile: HusbandryProfile,
  verbDef: HusbandryVerbDefinition,
  toolEntityId?: EntityId
): boolean {
  if (verbDef.requiresFed === true && !husbandry.isFed) return false;
  const needsTags =
    (verbDef.speciesTags !== undefined && verbDef.speciesTags.length > 0) ||
    (verbDef.requiredSelfTagsAll !== undefined && verbDef.requiredSelfTagsAll.length > 0) ||
    (verbDef.requiredSelfTagsNone !== undefined && verbDef.requiredSelfTagsNone.length > 0);
  if (needsTags) {
    const candidateTags = collectActorHusbandryTags(state, animalEntityId, husbandry, profile);
    if (verbDef.speciesTags && verbDef.speciesTags.length > 0) {
      if (!verbDef.speciesTags.some((t) => candidateTags.has(t))) {
        return false;
      }
    }
    if (!matchesHusbandryTagPredicates(candidateTags, verbDef.requiredSelfTagsAll, verbDef.requiredSelfTagsNone)) {
      return false;
    }
  }
  if (
    verbDef.requiredToolTag !== undefined &&
    !actorHasToolWithTag(state, actorId, verbDef.requiredToolTag, toolEntityId)
  ) {
    return false;
  }
  const turn = state.globalTurn ?? 0;
  const cooldown = verbDef.cooldownTurns ?? verbDef.intervalTurns ?? 0;
  const lastTurn = husbandry.lastYieldTurnByVerb[verbDef.id];
  if (
    cooldown > 0 &&
    lastTurn !== undefined &&
    turn - lastTurn < cooldown &&
    husbandry.readyYieldByVerb[verbDef.id] !== true
  ) {
    return false;
  }
  return true;
}

function isActorEligibleForPastureBreeding(state: Readonly<GameState>, entityId: EntityId): boolean {
  if (getComponent(state, entityId, ComponentType.Death) !== undefined) return false;
  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (fighter !== undefined && fighter.hp <= 0) return false;
  const stage = collectActiveLifeStageEffects(state, entityId);
  if (stage?.canReproduce === false) return false;
  const lc = getComponent(state, entityId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
  return lc?.gestation === undefined;
}

function buildMatrixDescriptorForActor(
  state: Readonly<GameState>,
  entityId: EntityId
): {
  readonly entityId: EntityId;
  readonly speciesKey: string;
  readonly tags: ReadonlyArray<string>;
  readonly genderId?: string | undefined;
} {
  const husbandry = getComponent(state, entityId, ComponentType.Husbandry) as HusbandryComponent | undefined;
  const profile = resolveActorHusbandryProfile(state, entityId);
  const tags = [...collectActorHusbandryTags(state, entityId, husbandry, profile)];
  const speciesKey = resolveActorSpeciesKey(state, entityId);
  const genderId = resolveActorGenderId(state, entityId);
  return {
    entityId,
    speciesKey,
    tags,
    ...(genderId !== undefined ? { genderId } : {})
  };
}

function isCompatiblePasturePair(state: Readonly<GameState>, animalAId: EntityId, animalBId: EntityId): boolean {
  if (animalAId === animalBId) return false;
  if (!isActorEligibleForPastureBreeding(state, animalAId) || !isActorEligibleForPastureBreeding(state, animalBId)) {
    return false;
  }

  const ruleset = getActiveRuleset(state as GameState);
  const rulesetParams = ruleset.resolveReproductionParams?.(state, animalAId, animalBId, {
    bypassOntologyGate: true
  });
  const baseDescA = buildMatrixDescriptorForActor(state, animalAId);
  const baseDescB = buildMatrixDescriptorForActor(state, animalBId);
  const descA = {
    ...baseDescA,
    speciesKey: rulesetParams?.speciesKeyA ?? baseDescA.speciesKey,
    tags: rulesetParams?.tagsA ? [...new Set([...baseDescA.tags, ...rulesetParams.tagsA])] : baseDescA.tags
  };
  const descB = {
    ...baseDescB,
    speciesKey: rulesetParams?.speciesKeyB ?? baseDescB.speciesKey,
    tags: rulesetParams?.tagsB ? [...new Set([...baseDescB.tags, ...rulesetParams.tagsB])] : baseDescB.tags
  };

  const matched = matchReproductionMatrixEntry(state, descA, descB);
  if (!matched || !matched.rule.compatible || !matched.matrixEntry.compatible) {
    return false;
  }
  const allowOntologyBypass = matched.rule.bypassOntologyGate === true;
  if (!allowOntologyBypass) {
    const strictParams = ruleset.resolveReproductionParams?.(state, animalAId, animalBId, {
      bypassOntologyGate: false
    });
    if (strictParams?.blockedReason !== undefined) {
      return false;
    }
  }
  const eligibility = evaluateActorInterpersonalEligibility(state, animalAId, animalBId, 'reproduction', {
    bypassOntologyGate: allowOntologyBypass
  });
  return eligibility.allowed;
}

/**
 * Resolves the closest living, non-gestating, reproductively compatible mate for `animalEntityId`
 * inside its assigned `PastureZone` (or within `DEFAULT_MANUAL_BREED_SEARCH_RADIUS` tiles when unassigned),
 * honoring Layer 1–3 compatibility overrides and `explicitPartnerId` when supplied.
 */
export function findCompatiblePastureMate(
  state: Readonly<GameState>,
  animalEntityId: EntityId,
  explicitPartnerId?: EntityId
): EntityId | undefined {
  const fertilityMode = state.campaign?.rules?.lifeSim?.fertilityMode ?? 'biological_simulation';
  if (fertilityMode === 'off') return undefined;
  if (!isActorEligibleForPastureBreeding(state, animalEntityId)) return undefined;

  if (explicitPartnerId !== undefined) {
    return isCompatiblePasturePair(state, animalEntityId, explicitPartnerId) ? explicitPartnerId : undefined;
  }

  const pos = getComponent(state, animalEntityId, ComponentType.Position) as PositionComponent | undefined;
  const link = getComponent(state, animalEntityId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  const husbandry = getComponent(state, animalEntityId, ComponentType.Husbandry) as HusbandryComponent | undefined;
  const pastureId = link?.assignedZoneId ?? husbandry?.pastureId;
  const pasture = pastureId !== undefined ? state.colonyState?.pastures[pastureId] : undefined;

  let candidateIds: ReadonlyArray<EntityId>;
  if (pasture && pasture.areaId === state.currentAreaId) {
    candidateIds = pasture.assignedEntityIds.filter((id) => id !== animalEntityId && state.entities.includes(id));
  } else if (pos) {
    const posZ = pos.z ?? 0;
    candidateIds = state.entities.filter((id) => {
      if (id === animalEntityId) return false;
      const otherPos = getComponent(state, id, ComponentType.Position) as PositionComponent | undefined;
      if (!otherPos || (otherPos.z ?? 0) !== posZ) return false;
      return Math.max(Math.abs(otherPos.x - pos.x), Math.abs(otherPos.y - pos.y)) <= DEFAULT_MANUAL_BREED_SEARCH_RADIUS;
    });
  } else {
    return undefined;
  }

  let bestMateId: EntityId | undefined;
  let bestDist = Infinity;

  for (const candId of candidateIds) {
    if (!isCompatiblePasturePair(state, animalEntityId, candId)) continue;
    const candPos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
    const dist =
      pos && candPos ? Math.max(Math.abs(candPos.x - pos.x), Math.abs(candPos.y - pos.y)) : Number.MAX_SAFE_INTEGER;
    if (dist < bestDist || (dist === bestDist && (bestMateId === undefined || candId < bestMateId))) {
      bestDist = dist;
      bestMateId = candId;
    }
  }

  return bestMateId;
}

/**
 * Projects contextually valid husbandry verbs (`feed`, `milk`, `shear`, `collect_egg`, `breed`,
 * custom `husbandryProfile.yields`, and declarative `campaign.husbandryVerbs`) for a living livestock
 * Actor so the UI action menu (`getValidVerbsForTarget`) exposes care/harvest/breeding options cleanly.
 */
export function getValidHusbandryVerbsForEntity(
  state: Readonly<GameState>,
  actorId: EntityId,
  animalEntityId: EntityId,
  toolEntityId?: EntityId
): ReadonlyArray<HusbandryVerb> {
  if (getComponent(state, animalEntityId, ComponentType.Death) !== undefined) return [];
  const husbandry = getComponent(state, animalEntityId, ComponentType.Husbandry) as HusbandryComponent | undefined;
  const profile = resolveActorHusbandryProfile(state, animalEntityId);
  if (!husbandry || !profile) return [];

  const verbs: HusbandryVerb[] = [];
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  const hasActorFeed =
    (toolEntityId !== undefined && itemMatchesFeedTags(state, toolEntityId, profile.feedTags)) ||
    (inv?.items.some((id) => itemMatchesFeedTags(state, id, profile.feedTags)) ?? false);
  const hasTroughFeed = findStockpilesByRole(state, 'feed_trough', state.currentAreaId).some((zone) =>
    collectStockpileItemEntities(state, zone).some((id) => itemMatchesFeedTags(state, id, profile.feedTags))
  );
  if (hasActorFeed || hasTroughFeed) {
    verbs.push('feed');
  }

  const turn = state.globalTurn ?? 0;
  const actorTags = collectActorHusbandryTags(state, animalEntityId, husbandry, profile);
  for (const yieldDef of profile.yields) {
    if (!matchesHusbandryTagPredicates(actorTags, yieldDef.requiredSelfTagsAll, yieldDef.requiredSelfTagsNone)) {
      continue;
    }
    const elapsed = turn - (husbandry.lastYieldTurnByVerb[yieldDef.verb] ?? 0);
    const isReady = husbandry.readyYieldByVerb[yieldDef.verb] === true || elapsed >= yieldDef.intervalTurns;
    if (isReady && (!yieldDef.requiresFed || husbandry.isFed)) {
      verbs.push(yieldDef.verb);
    }
  }

  if (findCompatiblePastureMate(state, animalEntityId) !== undefined) {
    verbs.push('breed');
  }

  for (const verbDef of Object.values(state.campaign.husbandryVerbs ?? {})) {
    if (verbs.includes(verbDef.id)) continue;
    if (isCustomHusbandryVerbApplicable(state, actorId, animalEntityId, husbandry, profile, verbDef, toolEntityId)) {
      verbs.push(verbDef.id);
    }
  }

  return verbs;
}

/**
 * Executes a manual or autonomous rancher husbandry verb (`feed`, `milk`, `shear`, `collect_egg`, `breed`,
 * custom `husbandryProfile.yields`, or declarative `campaign.husbandryVerbs`) against a live livestock Actor (`Rule #18`).
 */
export function executeHusbandryVerb(
  state: GameState,
  actorId: EntityId,
  verb: HusbandryVerb,
  animalEntityId: EntityId,
  toolEntityId?: EntityId,
  partnerEntityId?: EntityId
): HusbandryVerbResult {
  if (getComponent(state, animalEntityId, ComponentType.Death) !== undefined) {
    return { state, success: false, producedItemIds: [] };
  }
  const husbandry = getComponent(state, animalEntityId, ComponentType.Husbandry) as HusbandryComponent | undefined;
  const profile = resolveActorHusbandryProfile(state, animalEntityId);
  if (!husbandry || !profile) {
    return { state, success: false, producedItemIds: [] };
  }

  const pos = getComponent(state, animalEntityId, ComponentType.Position) as PositionComponent | undefined;
  const turn = state.globalTurn ?? 0;

  if (verb === 'breed') {
    const mateId = findCompatiblePastureMate(state, animalEntityId, partnerEntityId);
    if (mateId === undefined) {
      const msg = 'No compatible breeding mate available in pasture or nearby.';
      return {
        state: isPlayerEntity(state, actorId)
          ? reportActorActionBlocked(state, actorId, {
              headText: 'No Mate',
              logMessage: msg,
              logCategory: MessageLogCategory.System
            })
          : addMessage(state, msg, MessageLogCategory.System),
        success: false,
        producedItemIds: []
      };
    }

    const reproRes: ReproductionAttemptResult = resolveReproductionAttempt(state, animalEntityId, mateId);
    if (!reproRes.conceived) {
      const reason = reproRes.blockedReason ?? 'The breeding pairing did not result in conception.';
      return {
        state: isPlayerEntity(reproRes.state, actorId)
          ? reportActorActionBlocked(reproRes.state, actorId, {
              headText: 'No Conception',
              logMessage: reason,
              logCategory: MessageLogCategory.System
            })
          : addMessage(reproRes.state, reason, MessageLogCategory.System),
        success: false,
        producedItemIds: []
      };
    }

    let nextState = reproRes.state;
    if (pos) {
      nextState = completeDesignationAt(nextState, state.currentAreaId, pos.x, pos.y, pos.z ?? 0);
    }
    nextState = processQuestEvent(nextState, 'work_shift', 'farmhand', 1);
    const nameA = resolveEntityDisplayName(nextState, animalEntityId, 'Livestock');
    const nameB = resolveEntityDisplayName(nextState, mateId, 'Mate');
    nextState = addMessage(
      nextState,
      `Arranged breeding between ${nameA} and ${nameB} succeeded.`,
      MessageLogCategory.System
    );
    return { state: nextState, success: true, producedItemIds: [] };
  }

  if (verb === 'feed' || state.campaign.husbandryVerbs?.[verb]?.effectHandler === 'feed') {
    let feedRes = tryConsumeFeedFromActorInventory(state, actorId, profile.feedTags, toolEntityId);
    if (!feedRes.consumed) {
      feedRes = tryConsumeFeedFromTrough(state, state.currentAreaId, profile.feedTags);
    }
    if (!feedRes.consumed) {
      const msg = 'No suitable livestock feed available in pack or feed troughs.';
      return {
        state: isPlayerEntity(state, actorId)
          ? reportActorActionBlocked(state, actorId, {
              headText: 'No Feed',
              logMessage: msg,
              logCategory: MessageLogCategory.System
            })
          : addMessage(state, msg, MessageLogCategory.System),
        success: false,
        producedItemIds: []
      };
    }
    let nextState = feedRes.state;
    nextState = addComponent(nextState, animalEntityId, {
      ...husbandry,
      isFed: true,
      lastFedTurn: turn,
      lastUpdatedTurn: turn
    });
    if (pos) {
      nextState = completeDesignationAt(nextState, state.currentAreaId, pos.x, pos.y, pos.z ?? 0);
    }
    nextState = processQuestEvent(nextState, 'work_shift', 'farmhand', 1);
    return { state: nextState, success: true, producedItemIds: [] };
  }

  const customVerbDef = state.campaign.husbandryVerbs?.[verb];
  if (customVerbDef && customVerbDef.effectHandler === 'care_action') {
    if (
      !isCustomHusbandryVerbApplicable(state, actorId, animalEntityId, husbandry, profile, customVerbDef, toolEntityId)
    ) {
      return { state, success: false, producedItemIds: [] };
    }
    const nextQuality = Number(Math.max(0.1, husbandry.quality + (customVerbDef.qualityDelta ?? 0)).toFixed(2));
    let nextState = addComponent(state, animalEntityId, {
      ...husbandry,
      quality: nextQuality,
      lastYieldTurnByVerb: {
        ...husbandry.lastYieldTurnByVerb,
        [verb]: turn
      },
      lastUpdatedTurn: turn
    });
    if (pos) {
      nextState = completeDesignationAt(nextState, state.currentAreaId, pos.x, pos.y, pos.z ?? 0);
    }
    nextState = processQuestEvent(nextState, 'work_shift', 'farmhand', 1);
    if (customVerbDef.logMessage) {
      nextState = addMessage(nextState, customVerbDef.logMessage, MessageLogCategory.System);
    }
    return { state: nextState, success: true, producedItemIds: [] };
  }

  const yieldDef =
    profile.yields.find((y) => y.verb === verb) ??
    (customVerbDef && customVerbDef.effectHandler === 'harvest_yield' && customVerbDef.yieldItemId
      ? {
          verb: customVerbDef.id,
          itemId: customVerbDef.yieldItemId,
          intervalTurns: customVerbDef.intervalTurns ?? customVerbDef.cooldownTurns ?? 100,
          baseCount: customVerbDef.yieldCount ?? 1,
          requiresFed: customVerbDef.requiresFed ?? false,
          ...(customVerbDef.requiredSelfTagsAll !== undefined
            ? { requiredSelfTagsAll: customVerbDef.requiredSelfTagsAll }
            : {}),
          ...(customVerbDef.requiredSelfTagsNone !== undefined
            ? { requiredSelfTagsNone: customVerbDef.requiredSelfTagsNone }
            : {})
        }
      : undefined);
  if (!yieldDef) return { state, success: false, producedItemIds: [] };

  const actorTags = collectActorHusbandryTags(state, animalEntityId, husbandry, profile);
  if (!matchesHusbandryTagPredicates(actorTags, yieldDef.requiredSelfTagsAll, yieldDef.requiredSelfTagsNone)) {
    return { state, success: false, producedItemIds: [] };
  }

  const elapsed = turn - (husbandry.lastYieldTurnByVerb[verb] ?? 0);
  const isReady = husbandry.readyYieldByVerb[verb] === true || elapsed >= yieldDef.intervalTurns;
  if (!isReady) {
    return {
      state: isPlayerEntity(state, actorId)
        ? reportActorActionBlocked(state, actorId, {
            headText: 'Not Ready',
            logMessage: 'The animal has no ready yield to gather yet.',
            logCategory: MessageLogCategory.System
          })
        : state,
      success: false,
      producedItemIds: []
    };
  }
  if (yieldDef.requiresFed && !husbandry.isFed) {
    return {
      state: isPlayerEntity(state, actorId)
        ? reportActorActionBlocked(state, actorId, {
            headText: 'Hungry',
            logMessage: 'The animal must be fed before it will yield.',
            logCategory: MessageLogCategory.System
          })
        : state,
      success: false,
      producedItemIds: []
    };
  }

  const policy = resolveEffectiveSettlementPolicyProfile(state, state.currentAreaId);
  const count = Math.max(1, Math.round(yieldDef.baseCount * husbandry.quality * policy.livestockYieldMultiplier));
  let nextState = state;
  const producedItemIds: EntityId[] = [];
  const spawnX = pos?.x ?? 0;
  const spawnY = pos?.y ?? 0;
  const spawnZ = pos?.z ?? 0;

  for (let i = 0; i < count; i++) {
    if (nextState.campaign.items[yieldDef.itemId]) {
      let itemId: EntityId;
      [nextState, itemId] = spawnItem(nextState, yieldDef.itemId, spawnX, spawnY, spawnZ);
      producedItemIds.push(itemId);
    }
  }

  nextState = addComponent(nextState, animalEntityId, {
    ...husbandry,
    lastYieldTurnByVerb: {
      ...husbandry.lastYieldTurnByVerb,
      [verb]: turn
    },
    readyYieldByVerb: {
      ...husbandry.readyYieldByVerb,
      [verb]: false
    },
    lastUpdatedTurn: turn
  });
  if (pos) {
    nextState = completeDesignationAt(nextState, state.currentAreaId, pos.x, pos.y, pos.z ?? 0);
  }
  nextState = processQuestEvent(nextState, 'gather', yieldDef.itemId, count);
  nextState = processQuestEvent(nextState, 'work_shift', 'harvest', count);
  nextState = addMessage(
    nextState,
    `Collected ${count}x ${nextState.campaign.items[yieldDef.itemId]?.name ?? yieldDef.itemId} (${verb}).`,
    MessageLogCategory.System
  );
  return { state: nextState, success: true, producedItemIds };
}

/**
 * $O(1)$-per-animal analytical pasture forage and livestock husbandry catch-up using strict monotonic watermarks.
 * Advances live animals to their active ready-to-yield state and abstracts any background multi-cycle surplus
 * yields directly into `SettlementSiteState.treasuryBaseUnits` (zero floor entity-spam).
 */
export function applyPastureHusbandryCatchUp(
  state: GameState,
  areaId: string = state.currentAreaId
): PastureCatchUpResult {
  const colony = state.colonyState;
  if (!colony) return { state, animalsUpdated: 0, surplusTreasuryUnits: 0 };

  const currentTurn = state.globalTurn ?? 0;
  const turnsPerDay = getTurnsPerDay(state);
  const policy = resolveEffectiveSettlementPolicyProfile(state, areaId);

  let nextState = state;
  let nextPastures: Record<string, PastureZone> | undefined;
  let animalsUpdated = 0;
  let surplusTreasuryUnits = 0;

  // 1. Update pasture forage regeneration vs grazing load (snapshot prior lastUpdatedTurn for Step 3 legacy fallback)
  const priorLastUpdatedTurnByPasture = new Map<string, number>();
  for (const [pastureId, pasture] of Object.entries(colony.pastures)) {
    if (pasture.areaId !== areaId) continue;
    priorLastUpdatedTurnByPasture.set(pastureId, pasture.lastUpdatedTurn);
    const deltaTurns = currentTurn - pasture.lastUpdatedTurn;
    if (deltaTurns <= 0) continue;
    const deltaDays = deltaTurns / turnsPerDay;

    const livingAssigned = pasture.assignedEntityIds.filter(
      (id) =>
        getComponent(nextState, id, ComponentType.Death) === undefined &&
        (areaId !== nextState.currentAreaId || nextState.entities.includes(id))
    );
    let dailyConsumption = 0;
    for (const animalId of livingAssigned) {
      const profile = resolveActorHusbandryProfile(nextState, animalId);
      dailyConsumption += profile?.forageConsumptionPerDay ?? 1;
    }
    const overCapFactor =
      livingAssigned.length > pasture.carryingCapacity
        ? livingAssigned.length / Math.max(1, pasture.carryingCapacity)
        : 1;
    const netForageDelta = deltaDays * (PASTURE_DAILY_FORAGE_REGEN - dailyConsumption * overCapFactor);
    const nextForage = Math.max(
      0,
      Math.min(DEFAULT_PASTURE_FORAGE_LEVEL, Number((pasture.forageLevel + netForageDelta).toFixed(2)))
    );

    if (!nextPastures) nextPastures = { ...colony.pastures };
    nextPastures[pastureId] = {
      ...pasture,
      assignedEntityIds: livingAssigned,
      forageLevel: nextForage,
      lastUpdatedTurn: currentTurn
    };
  }

  if (nextPastures) {
    nextState = {
      ...nextState,
      colonyState: {
        ...ensureColonyState(nextState),
        pastures: nextPastures
      }
    };
  }

  if (areaId !== nextState.currentAreaId) {
    return { state: nextState, animalsUpdated: 0, surplusTreasuryUnits: 0 };
  }

  // 2. Catch up every active living livestock actor in the area
  for (const animalId of nextState.entities) {
    if (getComponent(nextState, animalId, ComponentType.Death) !== undefined) continue;
    const husbandry = getComponent(nextState, animalId, ComponentType.Husbandry) as HusbandryComponent | undefined;
    if (!husbandry) continue;
    const deltaTurns = currentTurn - husbandry.lastUpdatedTurn;
    if (deltaTurns <= 0) continue;

    const profile = resolveActorHusbandryProfile(nextState, animalId);
    if (!profile) continue;

    const pasture = husbandry.pastureId ? nextState.colonyState?.pastures[husbandry.pastureId] : undefined;
    let isFed = husbandry.isFed;
    let lastFedTurn = husbandry.lastFedTurn;

    if (currentTurn - lastFedTurn >= profile.feedIntervalTurns) {
      if (pasture && pasture.forageLevel >= MIN_GRAZING_FORAGE_LEVEL) {
        isFed = true;
        lastFedTurn = currentTurn;
      } else {
        const troughRes = tryConsumeFeedFromTrough(nextState, areaId, profile.feedTags);
        nextState = troughRes.state;
        if (troughRes.consumed) {
          isFed = true;
          lastFedTurn = currentTurn;
        } else {
          isFed = false;
        }
      }
    }

    const nextLastYield: Record<string, number> = { ...husbandry.lastYieldTurnByVerb };
    const nextReady: Record<string, boolean> = { ...husbandry.readyYieldByVerb };
    const actorTags = collectActorHusbandryTags(nextState, animalId, husbandry, profile);

    for (const yieldDef of profile.yields) {
      if (!matchesHusbandryTagPredicates(actorTags, yieldDef.requiredSelfTagsAll, yieldDef.requiredSelfTagsNone)) {
        nextReady[yieldDef.verb] = false;
        continue;
      }
      if (yieldDef.requiresFed && !isFed) continue;
      const lastYieldTurn = nextLastYield[yieldDef.verb] ?? husbandry.lastUpdatedTurn;
      const elapsedForYield = currentTurn - lastYieldTurn;
      if (elapsedForYield < yieldDef.intervalTurns) continue;

      const cyclesEarned = Math.floor(elapsedForYield / yieldDef.intervalTurns);
      if (cyclesEarned >= 1) {
        // Leave 1 ready physical yield on the live animal; abstract any background surplus cycles to treasury
        nextReady[yieldDef.verb] = true;
        const surplusCycles = policy.autoShipping ? cyclesEarned : Math.max(0, cyclesEarned - 1);
        if (surplusCycles > 0) {
          const itemDef = nextState.campaign.items[yieldDef.itemId];
          const unitPrice = itemDef
            ? Math.max(1, resolveItemBaseValueInBaseUnits(itemDef, resolveCurrencyConfig(nextState)))
            : FALLBACK_LIVESTOCK_UNIT_PRICE;
          const perCycleCount = Math.max(
            1,
            Math.round(yieldDef.baseCount * husbandry.quality * policy.livestockYieldMultiplier)
          );
          surplusTreasuryUnits += surplusCycles * perCycleCount * unitPrice;
          if (policy.autoShipping) {
            nextReady[yieldDef.verb] = false;
          }
        }
        nextLastYield[yieldDef.verb] = currentTurn - (elapsedForYield % yieldDef.intervalTurns);
      }
    }

    nextState = addComponent(nextState, animalId, {
      ...husbandry,
      isFed,
      lastFedTurn,
      lastYieldTurnByVerb: nextLastYield,
      readyYieldByVerb: nextReady,
      lastUpdatedTurn: currentTurn
    });
    animalsUpdated += 1;
  }

  // 3. Bounded, idempotent, carrying-capacity-capped autonomous pasture breeding catch-up
  const fertilityMode = nextState.campaign?.rules?.lifeSim?.fertilityMode ?? 'biological_simulation';
  const currentDay = readWorldClock(nextState).day;
  const pasturesAfterFeed = nextState.colonyState?.pastures ?? {};
  let breedingPasturePatches: Record<string, PastureZone> | undefined;

  for (const [pastureId, pasture] of Object.entries(pasturesAfterFeed)) {
    if (pasture.areaId !== areaId) continue;
    const priorTurn = priorLastUpdatedTurnByPasture.get(pastureId) ?? pasture.lastUpdatedTurn;
    const fallbackDay = readWorldClock({ ...nextState, globalTurn: priorTurn }).day;
    const lastBreedingDay = pasture.lastBreedingAttemptDay ?? fallbackDay;
    const daysElapsed = currentDay - lastBreedingDay;
    if (daysElapsed < DEFAULT_PASTURE_BREEDING_INTERVAL_DAYS) continue;

    if (fertilityMode === 'biological_simulation') {
      const livingAssigned = pasture.assignedEntityIds.filter(
        (id) =>
          nextState.entities.includes(id) &&
          getComponent(nextState, id, ComponentType.Death) === undefined &&
          ((getComponent(nextState, id, ComponentType.Fighter) as FighterComponent | undefined)?.hp ?? 1) > 0
      );
      let pendingGestations = livingAssigned.filter((id) => {
        const lc = getComponent(nextState, id, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
        return lc?.gestation !== undefined;
      }).length;

      const maxPasses = Math.min(daysElapsed, MAX_PASTURE_CATCHUP_BREEDING_PASSES);
      for (let pass = 0; pass < maxPasses; pass++) {
        if (livingAssigned.length + pendingGestations >= pasture.carryingCapacity) break;

        let attemptedInPass = false;
        const usedInPass = new Set<EntityId>();
        for (let i = 0; i < livingAssigned.length; i++) {
          if (livingAssigned.length + pendingGestations >= pasture.carryingCapacity) break;
          const animalA = livingAssigned[i]!;
          if (usedInPass.has(animalA)) continue;
          const husbA = getComponent(nextState, animalA, ComponentType.Husbandry) as HusbandryComponent | undefined;
          if (husbA && !husbA.isFed) continue;
          if (!isActorEligibleForPastureBreeding(nextState, animalA)) continue;

          for (let j = i + 1; j < livingAssigned.length; j++) {
            const animalB = livingAssigned[j]!;
            if (usedInPass.has(animalB)) continue;
            const husbB = getComponent(nextState, animalB, ComponentType.Husbandry) as HusbandryComponent | undefined;
            if (husbB && !husbB.isFed) continue;
            if (!isCompatiblePasturePair(nextState, animalA, animalB)) continue;

            attemptedInPass = true;
            const reproRes = resolveReproductionAttempt(nextState, animalA, animalB);
            if (reproRes.conceived) {
              nextState = reproRes.state;
              usedInPass.add(animalA);
              usedInPass.add(animalB);
              const conceivedCount =
                reproRes.carrierEntityIds !== undefined && reproRes.carrierEntityIds.length > 0
                  ? reproRes.carrierEntityIds.length
                  : 1;
              pendingGestations += conceivedCount;
              break;
            }
          }
        }
        if (!attemptedInPass) break;
      }
    }

    const latestPasture = nextState.colonyState?.pastures[pastureId] ?? pasture;
    if (!breedingPasturePatches) breedingPasturePatches = { ...(nextState.colonyState?.pastures ?? {}) };
    breedingPasturePatches[pastureId] = {
      ...latestPasture,
      lastBreedingAttemptDay: currentDay
    };
  }

  if (breedingPasturePatches) {
    nextState = {
      ...nextState,
      colonyState: {
        ...ensureColonyState(nextState),
        pastures: breedingPasturePatches
      }
    };
  }

  if (surplusTreasuryUnits > 0) {
    const bound = foundOrBindAreaSettlement(nextState, { areaId });
    nextState = updateAreaSettlement(bound.state, areaId, (s) => ({
      ...s,
      treasuryBaseUnits: s.treasuryBaseUnits + surplusTreasuryUnits
    }));
  }

  return { state: nextState, animalsUpdated, surplusTreasuryUnits };
}

/**
 * Emits colony blackboard designations (`feed`, `milk`, `shear`, `collect_egg`) targeting livestock Actors
 * needing care or ready for harvest in `areaId`.
 */
export function emitPastureCareDesignations(state: GameState, areaId: string = state.currentAreaId): GameState {
  if (areaId !== state.currentAreaId) return state;
  let nextState = state;
  for (const animalId of nextState.entities) {
    if (getComponent(nextState, animalId, ComponentType.Death) !== undefined) continue;
    const husbandry = getComponent(nextState, animalId, ComponentType.Husbandry) as HusbandryComponent | undefined;
    if (!husbandry) continue;
    const pos = getComponent(nextState, animalId, ComponentType.Position) as PositionComponent | undefined;
    if (!pos) continue;

    if (!husbandry.isFed) {
      nextState = addTileDesignation(nextState, {
        kind: 'feed',
        x: pos.x,
        y: pos.y,
        z: pos.z ?? 0,
        targetEntityId: animalId
      }).state;
      continue;
    }

    for (const [verb, isReady] of Object.entries(husbandry.readyYieldByVerb)) {
      if (!isReady) continue;
      nextState = addTileDesignation(nextState, {
        kind: verb,
        x: pos.x,
        y: pos.y,
        z: pos.z ?? 0,
        targetEntityId: animalId
      }).state;
      break;
    }
  }
  return nextState;
}
