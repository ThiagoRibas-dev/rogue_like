import { BROKEN_LOYALTY_THRESHOLD } from '../../constants/command_authority.constants.ts';
import { RelationshipAxisKey } from '../../constants/personality.constants.ts';
import {
  BED_QUALITY_BONUS_SLOPE,
  DEFAULT_SETTLEMENT_ROLES,
  MAX_BED_QUALITY_MULTIPLIER,
  MIN_BED_QUALITY_MULTIPLIER,
  TAG_FURNITURE_BED,
  TAG_FURNITURE_GUEST_BED,
  TAG_FURNITURE_QUALITY_PREFIX,
  TAG_PLACE_GUEST_ROOM
} from '../../constants/settlement.constants.ts';
import { PLACE_TAG_HOME } from '../../constants/schedule.constants.ts';
import { addComponent, getComponent, getPlayerEntityId, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { getRuleset } from '../../rulesets/registry.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import type { SettlementRoleDefinition } from '../../types/campaign/vocabularies.ts';
import type { PastureZone, SettlementSiteState } from '../../types/colony.types.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type ItemComponent,
  type LaborProfileComponent,
  type PositionComponent,
  type ScheduleComponent,
  type TagsComponent,
  type TemplateComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { resolveControllerLinkRoleProfile } from '../../utils/companion_profiles.ts';
import type { MacroSiteRecord } from '../../types/macro_world.types.ts';
import { resolveMergedVocabulary } from '../../utils/vocabulary_registry.ts';
import { resolveActorCommandAuthorityProfile } from '../companion_commands.system.ts';
import { addEntityCurrency } from '../currency.system.ts';
import { reportActorActionBlocked } from '../feedback.system.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { getActorHousehold } from '../social/household.system.ts';
import { getDirectedSocialEdge } from '../social/social_graph.system.ts';
import { getTurnsPerDay } from '../world_clock.system.ts';
import { isHostile } from '../../utils/faction.ts';
import { ensureColonyState } from './job_blackboard.ts';
import { resolveJobTypes, resolveOccupation } from './job_registry.ts';
import { resolveSettlementPolicies } from './settlement_policy.system.ts';

function isGameStateLike(value: Readonly<GameState> | Readonly<CampaignData>): value is Readonly<GameState> {
  return 'campaign' in value && 'entities' in value;
}

/**
 * Resolves the merged settlement civic role vocabulary (`DEFAULT_SETTLEMENT_ROLES < cartridge < campaign.settlementRoles`).
 */
export function resolveSettlementRoles(
  stateOrCampaign: Readonly<GameState> | Readonly<CampaignData>
): Readonly<Record<string, SettlementRoleDefinition>> {
  const campaign = isGameStateLike(stateOrCampaign) ? stateOrCampaign.campaign : stateOrCampaign;
  const ruleset = getRuleset(campaign.manifest.rulesetId);
  const cartridgeRoles = ruleset.getSettlementRoleDefinitions?.(campaign);
  return resolveMergedVocabulary(DEFAULT_SETTLEMENT_ROLES, cartridgeRoles, campaign.settlementRoles);
}

/**
 * Returns the assigned entity IDs for `role` on a settlement record, falling back to legacy
 * `assignedShopkeeperIds` / `assignedInnkeeperIds` arrays when `assignedRoles` is unpopulated.
 */
export function getSettlementAssignedRoleEntityIds(
  settlement: SettlementSiteState | undefined,
  role: string
): ReadonlyArray<EntityId> {
  if (!settlement) return [];
  const fromMap = settlement.assignedRoles?.[role];
  if (fromMap !== undefined) return fromMap;
  if (role === 'shopkeeper') return settlement.assignedShopkeeperIds;
  if (role === 'innkeeper') return settlement.assignedInnkeeperIds;
  return [];
}

/**
 * Returns the active `SettlementSiteState` for `areaId`, if founded or bound.
 */
export function resolveAreaSettlement(
  state: Readonly<GameState>,
  areaId: string = state.currentAreaId
): SettlementSiteState | undefined {
  return state.colonyState?.settlements[areaId];
}

/**
 * Resolves an actor's primary settlement (for ending predicates and legacy chronicles):
 * explicit `areaId` → household `homeAreaId` → owned settlement (`ownerEntityId === actorId`)
 * → `state.currentAreaId` only when unowned or owned by `actorId`.
 * Never falls back to an unrelated NPC-owned settlement.
 */
export function resolveActorPrimarySettlement(
  state: Readonly<GameState>,
  actorId?: EntityId,
  explicitAreaId?: string
): SettlementSiteState | undefined {
  if (explicitAreaId !== undefined) {
    return resolveAreaSettlement(state, explicitAreaId);
  }
  const settlements = state.colonyState?.settlements;
  if (!settlements) return undefined;

  if (actorId !== undefined) {
    const household =
      getActorHousehold(state, actorId) ??
      Object.values(state.households ?? {}).find((h) => h.formerHeadEntityId === actorId);
    if (household?.homeAreaId) {
      const home = settlements[household.homeAreaId];
      if (home && (home.ownerEntityId === undefined || home.ownerEntityId === actorId)) {
        return home;
      }
    }

    const owned = Object.values(settlements).find((s) => s.ownerEntityId === actorId);
    if (owned) return owned;

    const current = settlements[state.currentAreaId];
    if (current && (current.ownerEntityId === undefined || current.ownerEntityId === actorId)) {
      return current;
    }
    return undefined;
  }

  return settlements[state.currentAreaId];
}

/**
 * Mirrors lightweight Ring-2 governance metadata (`ownerEntityId`, `rank`, `activePolicies`, `name`)
 * bidirectionally between `SettlementSiteState` and `state.macroWorld.sites` when `macroWorld` is enabled.
 * Keeps Ring-2 payloads lean by omitting micro plot/pasture/stockpile arrays.
 */
export function syncSettlementWithMacroSite(state: GameState, areaId: string = state.currentAreaId): GameState {
  const settlement = state.colonyState?.settlements[areaId];
  if (!settlement || !state.macroWorld) return state;

  let siteId = settlement.siteId;
  let existingSite = siteId !== undefined ? state.macroWorld.sites[siteId] : undefined;
  if (!existingSite) {
    existingSite = Object.values(state.macroWorld.sites).find((s) => s.boundAreaId === areaId);
    siteId = existingSite?.id;
  }

  const assignedStaffIds = new Set<EntityId>([
    ...settlement.assignedShopkeeperIds,
    ...settlement.assignedInnkeeperIds,
    ...Object.values(settlement.assignedRoles ?? {}).flat()
  ]);

  const nextSiteId = siteId ?? `homestead_${areaId}`;
  const currentSite: MacroSiteRecord = existingSite
    ? {
        ...existingSite,
        name: settlement.name,
        boundAreaId: areaId,
        ...(settlement.ownerEntityId !== undefined ? { ownerEntityId: settlement.ownerEntityId } : {}),
        rank: settlement.rank,
        activePolicies: [...settlement.activePolicies]
      }
    : {
        id: nextSiteId,
        name: settlement.name,
        archetype: 'homestead',
        status: 'intact',
        x: Math.floor(state.macroWorld.continent.width / 2),
        y: Math.floor(state.macroWorld.continent.height / 2),
        chunkX: 0,
        chunkY: 0,
        factionId: settlement.ownerFactionId ?? 'player',
        population: Math.max(1, assignedStaffIds.size + 1),
        prosperity: Math.max(10, settlement.rank * 20),
        foodStock: 50,
        garrison: 0,
        isCapital: false,
        foundedYear: Math.max(1, state.macroWorld.legends.simulatedYears),
        connectedSiteIds: [],
        residentFigureIds: [],
        artifactIds: [],
        boundAreaId: areaId,
        ...(settlement.ownerEntityId !== undefined ? { ownerEntityId: settlement.ownerEntityId } : {}),
        rank: settlement.rank,
        activePolicies: [...settlement.activePolicies]
      };

  const colony = ensureColonyState(state);
  const nextSettlement: SettlementSiteState =
    settlement.siteId === nextSiteId ? settlement : { ...settlement, siteId: nextSiteId };

  return {
    ...state,
    colonyState: {
      ...colony,
      settlements: {
        ...colony.settlements,
        [areaId]: nextSettlement
      }
    },
    macroWorld: {
      ...state.macroWorld,
      sites: {
        ...state.macroWorld.sites,
        [nextSiteId]: currentSite
      }
    }
  };
}

/**
 * Founds a new player homestead or binds an existing area settlement to `ColonySimulationState.settlements[areaId]`,
 * automatically bridging with `MacroSiteRecord` if `state.macroWorld` is active.
 */
export function foundOrBindAreaSettlement(
  state: GameState,
  input: {
    readonly areaId?: string | undefined;
    readonly name?: string | undefined;
    readonly ownerEntityId?: EntityId | undefined;
    readonly ownerFactionId?: string | undefined;
    readonly taxJurisdictionId?: string | undefined;
    readonly hearthstoneEntityId?: EntityId | undefined;
    readonly initialRank?: number | undefined;
    readonly initialPolicies?: ReadonlyArray<string> | undefined;
  } = {}
): { readonly state: GameState; readonly settlement: SettlementSiteState } {
  const areaId = input.areaId ?? state.currentAreaId;
  const colony = ensureColonyState(state);
  const existing = colony.settlements[areaId];
  const areaDef = state.campaign.areas[areaId];
  const currentTurn = state.globalTurn ?? 0;
  const turnsPerDay = getTurnsPerDay(state);
  const currentDay = Math.floor(currentTurn / turnsPerDay);

  const macroBoundSite = state.macroWorld
    ? Object.values(state.macroWorld.sites).find((s) => s.boundAreaId === areaId)
    : undefined;

  const areaLawProfileId = Object.values(state.campaign.lawProfiles).find((lp) => lp.areaIds.includes(areaId))?.id;
  const ownerEntityId = input.ownerEntityId ?? existing?.ownerEntityId ?? getPlayerEntityId(state);
  const ownerFactionId = input.ownerFactionId ?? existing?.ownerFactionId ?? macroBoundSite?.factionId;
  const taxJurisdictionId = input.taxJurisdictionId ?? existing?.taxJurisdictionId ?? areaLawProfileId;
  const hearthstoneEntityId = input.hearthstoneEntityId ?? existing?.hearthstoneEntityId;
  const siteId = existing?.siteId ?? macroBoundSite?.id;
  const name = input.name ?? existing?.name ?? macroBoundSite?.name ?? areaDef?.name ?? `Homestead (${areaId})`;

  const settlement: SettlementSiteState = {
    areaId,
    ...(siteId !== undefined ? { siteId } : {}),
    name,
    ...(ownerEntityId !== undefined ? { ownerEntityId } : {}),
    ...(ownerFactionId !== undefined ? { ownerFactionId } : {}),
    ...(taxJurisdictionId !== undefined ? { taxJurisdictionId } : {}),
    ...(hearthstoneEntityId !== undefined ? { hearthstoneEntityId } : {}),
    rank: Math.max(1, input.initialRank ?? existing?.rank ?? macroBoundSite?.rank ?? 1),
    rankProgress: existing?.rankProgress ?? 0,
    activePolicies: input.initialPolicies ?? existing?.activePolicies ?? macroBoundSite?.activePolicies ?? [],
    ...(existing?.shippingStockpileId !== undefined ? { shippingStockpileId: existing.shippingStockpileId } : {}),
    assignedShopkeeperIds: existing?.assignedShopkeeperIds ?? [],
    assignedInnkeeperIds: existing?.assignedInnkeeperIds ?? [],
    ...(existing?.assignedRoles !== undefined ? { assignedRoles: existing.assignedRoles } : {}),
    treasuryBaseUnits: existing?.treasuryBaseUnits ?? 0,
    unpaidTaxBaseUnits: existing?.unpaidTaxBaseUnits ?? 0,
    missedTaxCycles: existing?.missedTaxCycles ?? 0,
    lastEconomyCatchUpTurn: existing?.lastEconomyCatchUpTurn ?? currentTurn,
    lastTaxCycleDay: existing?.lastTaxCycleDay ?? currentDay
  };

  let nextState: GameState = {
    ...state,
    colonyState: {
      ...colony,
      settlements: {
        ...colony.settlements,
        [areaId]: settlement
      }
    }
  };
  nextState = syncSettlementWithMacroSite(nextState, areaId);
  return {
    state: nextState,
    settlement: nextState.colonyState!.settlements[areaId]!
  };
}

/**
 * Updates a settlement's state via a pure transform and mirrors governance changes to `MacroSiteRecord`.
 */
export function updateAreaSettlement(
  state: GameState,
  areaId: string,
  updater: (settlement: SettlementSiteState) => SettlementSiteState
): GameState {
  const bound = foundOrBindAreaSettlement(state, { areaId });
  const updated = updater(bound.settlement);
  const colony = ensureColonyState(bound.state);
  const nextState: GameState = {
    ...bound.state,
    colonyState: {
      ...colony,
      settlements: {
        ...colony.settlements,
        [areaId]: updated
      }
    }
  };
  return syncSettlementWithMacroSite(nextState, areaId);
}

/**
 * Toggles a declarative Hearthstone policy (`policies.json`) on or off for `areaId`.
 */
export function toggleSettlementPolicy(
  state: GameState,
  policyId: string,
  areaId: string = state.currentAreaId
): { readonly state: GameState; readonly enabled: boolean } {
  const policies = resolveSettlementPolicies(state.campaign);
  const policyDef = policies[policyId];
  if (!policyDef) {
    const playerId = getPlayerEntityId(state);
    const msg = `Unknown settlement policy "${policyId}".`;
    return {
      state:
        playerId !== undefined
          ? reportActorActionBlocked(state, playerId, {
              headText: 'Unknown Policy',
              logMessage: msg,
              logCategory: MessageLogCategory.System
            })
          : addMessage(state, msg, MessageLogCategory.System),
      enabled: false
    };
  }

  const bound = foundOrBindAreaSettlement(state, { areaId });
  const currentlyActive = bound.settlement.activePolicies.includes(policyId);
  if (!currentlyActive && bound.settlement.rank < policyDef.minSettlementRank) {
    const playerId = getPlayerEntityId(bound.state);
    const msg = `${policyDef.name} requires Settlement Rank ${policyDef.minSettlementRank}.`;
    return {
      state:
        playerId !== undefined
          ? reportActorActionBlocked(bound.state, playerId, {
              headText: `Rank ${policyDef.minSettlementRank} Req`,
              logMessage: msg,
              logCategory: MessageLogCategory.System
            })
          : addMessage(bound.state, msg, MessageLogCategory.System),
      enabled: false
    };
  }

  const nextPolicies = currentlyActive
    ? bound.settlement.activePolicies.filter((id) => id !== policyId)
    : [...bound.settlement.activePolicies, policyId];

  let nextState = updateAreaSettlement(bound.state, areaId, (s) => ({
    ...s,
    activePolicies: nextPolicies
  }));
  nextState = addMessage(
    nextState,
    `${policyDef.name} ${currentlyActive ? 'disabled' : 'enacted'} for ${bound.settlement.name}.`,
    MessageLogCategory.System
  );
  return { state: nextState, enabled: !currentlyActive };
}

/**
 * Assigns or unassigns an actor to a declarative settlement civic role (`campaign.settlementRoles` / `DEFAULT_SETTLEMENT_ROLES`) for `areaId`.
 * When `assign === true`, enforces `canAssignBroadWorkRole` (`work >= 'broad_delegation'`)
 * for controlled/resident actors (and rejects hostile, dead, or broken-loyalty actors).
 */
export function assignSettlementRole(
  state: GameState,
  role: string,
  actorEntityId: EntityId,
  assign: boolean = true,
  areaId: string = state.currentAreaId,
  leaderId?: EntityId
): GameState {
  if (assign) {
    const resolvedLeaderId =
      leaderId ?? resolveAreaSettlement(state, areaId)?.ownerEntityId ?? getPlayerEntityId(state);
    if (resolvedLeaderId !== undefined && actorEntityId !== resolvedLeaderId) {
      const link = getComponent(state, actorEntityId, ComponentType.ControllerLink) as
        ControllerLinkComponent | undefined;
      const labor = getComponent(state, actorEntityId, ComponentType.LaborProfile);
      const actorTags =
        (getComponent(state, actorEntityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
      const isControlledOrResident =
        (link !== undefined && link.controllerEntityId === resolvedLeaderId) ||
        labor !== undefined ||
        resolveControllerLinkRoleProfile(link?.role).isSettlementResidentRole ||
        actorTags.some((t) => t === 'role:resident' || t === 'resident');
      const isDeadOrHostile =
        getComponent(state, actorEntityId, ComponentType.Death) !== undefined ||
        isHostile(state, actorEntityId, resolvedLeaderId);
      const edge = getDirectedSocialEdge(state, actorEntityId, resolvedLeaderId);
      const hasBrokenLoyalty =
        edge !== undefined && (edge.axes[RelationshipAxisKey.Loyalty] ?? 0) <= BROKEN_LOYALTY_THRESHOLD;
      const authority = resolveActorCommandAuthorityProfile(state, resolvedLeaderId, actorEntityId);
      const actorName = resolveEntityDisplayName(state, actorEntityId, `Resident #${actorEntityId}`);

      if (isDeadOrHostile || hasBrokenLoyalty || (isControlledOrResident && !authority.canAssignBroadWorkRole)) {
        const msg = `Cannot assign ${actorName} as ${role} (${isControlledOrResident ? `work authority tier: ${authority.domains['work'] ?? 'none'}` : 'hostile, deceased, or broken loyalty'}).`;
        return isPlayerEntity(state, resolvedLeaderId)
          ? reportActorActionBlocked(state, resolvedLeaderId, {
              headText: 'Role Denied',
              logMessage: msg,
              logCategory: MessageLogCategory.System
            })
          : addMessage(state, msg, MessageLogCategory.System);
      }
    }
  }

  const nextState = updateAreaSettlement(state, areaId, (s) => {
    const prevRoles = s.assignedRoles ?? {
      shopkeeper: s.assignedShopkeeperIds,
      innkeeper: s.assignedInnkeeperIds
    };
    const currentRoleIds =
      prevRoles[role] ??
      (role === 'shopkeeper' ? s.assignedShopkeeperIds : role === 'innkeeper' ? s.assignedInnkeeperIds : []);
    const nextList = assign
      ? currentRoleIds.includes(actorEntityId)
        ? currentRoleIds
        : [...currentRoleIds, actorEntityId]
      : currentRoleIds.filter((id) => id !== actorEntityId);
    const nextAssignedRoles: Record<string, ReadonlyArray<EntityId>> = {
      ...prevRoles,
      [role]: nextList
    };
    return {
      ...s,
      assignedRoles: nextAssignedRoles,
      ...(role === 'shopkeeper' ? { assignedShopkeeperIds: nextList } : {}),
      ...(role === 'innkeeper' ? { assignedInnkeeperIds: nextList } : {})
    };
  });
  return addMessage(
    nextState,
    `${assign ? 'Assigned' : 'Unassigned'} resident #${actorEntityId} as ${role}.`,
    MessageLogCategory.System
  );
}

/**
 * Advances a settlement's Hearthstone rank by `delta` (clamped >= 1) and syncs with `MacroSiteRecord`.
 */
export function setSettlementRank(state: GameState, rank: number, areaId: string = state.currentAreaId): GameState {
  const safeRank = Math.max(1, Math.floor(rank));
  return updateAreaSettlement(state, areaId, (s) => ({
    ...s,
    rank: safeRank
  }));
}

/**
 * Transfers all accumulated `treasuryBaseUnits` from `areaId` into `recipientEntityId`'s currency pouch.
 */
export function claimSettlementTreasury(
  state: GameState,
  recipientEntityId: EntityId,
  areaId: string = state.currentAreaId
): { readonly state: GameState; readonly claimedUnits: number } {
  const settlement = resolveAreaSettlement(state, areaId);
  if (!settlement || settlement.treasuryBaseUnits <= 0) {
    return { state, claimedUnits: 0 };
  }
  const claimedUnits = settlement.treasuryBaseUnits;
  let nextState = updateAreaSettlement(state, areaId, (s) => ({
    ...s,
    treasuryBaseUnits: 0
  }));
  nextState = addEntityCurrency(nextState, recipientEntityId, claimedUnits).state;
  nextState = addMessage(
    nextState,
    `Claimed ${claimedUnits} base currency units from ${settlement.name}'s treasury.`,
    MessageLogCategory.System
  );
  return { state: nextState, claimedUnits };
}

/**
 * Resolves the declarative numeric furniture quality of an entity (bed, workstation, or decor) from
 * `EntityTemplate.furnitureQuality`, `ItemDefinition.furnitureQuality`, or a `furniture:quality_<n>` tag.
 * Defaults to `1.0` when unspecified.
 */
export function resolveBedQualityAtEntity(state: Readonly<GameState>, entityId: EntityId): number {
  const templateComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  if (templateComp) {
    const tpl = state.campaign.entities[templateComp.templateId];
    if (tpl?.furnitureQuality !== undefined && tpl.furnitureQuality > 0) {
      return tpl.furnitureQuality;
    }
  }

  const itemComp = getComponent(state, entityId, ComponentType.Item) as ItemComponent | undefined;
  if (itemComp) {
    const itemDef = state.campaign.items[itemComp.itemId];
    if (itemDef?.furnitureQuality !== undefined && itemDef.furnitureQuality > 0) {
      return itemDef.furnitureQuality;
    }
  }

  const tagsComp = getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined;
  for (const tag of tagsComp?.tags ?? []) {
    if (tag.startsWith(TAG_FURNITURE_QUALITY_PREFIX)) {
      const parsed = Number.parseFloat(tag.slice(TAG_FURNITURE_QUALITY_PREFIX.length));
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }

  return 1.0;
}

/**
 * Canonical bed-quality output multiplier SPOC for a resident actor.
 * Returns a neutral `1.0` when the actor has no bound bed or a standard `1.0`-quality bed
 * (preserving 0-regression parity for existing M203/M204 labor tests), scaling smoothly via
 * `1 + (quality - 1) * BED_QUALITY_BONUS_SLOPE` clamped to `[MIN_BED_QUALITY_MULTIPLIER, MAX_BED_QUALITY_MULTIPLIER]`.
 */
export function resolveActorBedQualityMultiplier(state: Readonly<GameState>, actorId: EntityId): number {
  const schedule = getComponent(state, actorId, ComponentType.Schedule) as ScheduleComponent | undefined;
  const homeAnchor = schedule?.boundPlaces[PLACE_TAG_HOME];
  let bedEntityId = homeAnchor?.entityId;

  if (bedEntityId === undefined && homeAnchor !== undefined && homeAnchor.areaId === state.currentAreaId) {
    for (const candidateId of state.entities) {
      const pos = getComponent(state, candidateId, ComponentType.Position) as PositionComponent | undefined;
      if (!pos || pos.x !== homeAnchor.x || pos.y !== homeAnchor.y || (pos.z ?? 0) !== homeAnchor.z) continue;
      const tags = (getComponent(state, candidateId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
      if (tags.includes(TAG_FURNITURE_BED)) {
        bedEntityId = candidateId;
        break;
      }
    }
  }

  if (bedEntityId === undefined) return 1.0;
  const quality = resolveBedQualityAtEntity(state, bedEntityId);
  if (quality === 1.0) return 1.0;

  const raw = 1.0 + (quality - 1.0) * BED_QUALITY_BONUS_SLOPE;
  return Math.max(MIN_BED_QUALITY_MULTIPLIER, Math.min(MAX_BED_QUALITY_MULTIPLIER, raw));
}

/**
 * Enumerates all guest/available bed entities in the active area for Innkeeper lodging revenue.
 * Counts entities tagged `furniture:bed` that are NOT claimed as an assigned resident's `place:home` bed
 * (or tagged `place:guest_room`).
 */
export function collectAreaGuestBeds(
  state: Readonly<GameState>
): ReadonlyArray<{ readonly entityId: EntityId; readonly quality: number }> {
  const claimedHomeBedIds = new Set<EntityId>();
  for (const eid of state.entities) {
    const schedule = getComponent(state, eid, ComponentType.Schedule) as ScheduleComponent | undefined;
    const homeBed = schedule?.boundPlaces[PLACE_TAG_HOME]?.entityId;
    if (homeBed !== undefined) claimedHomeBedIds.add(homeBed);
  }

  const guestBeds: Array<{ readonly entityId: EntityId; readonly quality: number }> = [];
  for (const eid of state.entities) {
    const tags = (getComponent(state, eid, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    if (!tags.includes(TAG_FURNITURE_BED)) continue;
    const isExplicitGuest = tags.includes(TAG_PLACE_GUEST_ROOM) || tags.includes(TAG_FURNITURE_GUEST_BED);
    if (isExplicitGuest || !claimedHomeBedIds.has(eid)) {
      guestBeds.push({ entityId: eid, quality: resolveBedQualityAtEntity(state, eid) });
    }
  }
  return guestBeds;
}

/**
 * Removes a deceased or destroyed actor from all settlement delegated staff rosters
 * (`assignedShopkeeperIds`, `assignedInnkeeperIds`) and pasture livestock rosters (`assignedEntityIds`).
 * Invoked from `death.system.ts` so dead entities never accrue passive income or graze pastures.
 */
export function pruneDeadActorFromColonyRoles(state: GameState, deadEntityId: EntityId): GameState {
  const colony = state.colonyState;
  if (!colony) return state;

  let changed = false;
  let nextSettlements: Record<string, SettlementSiteState> | undefined;
  for (const [areaId, settlement] of Object.entries(colony.settlements)) {
    const hasShopkeeper = settlement.assignedShopkeeperIds.includes(deadEntityId);
    const hasInnkeeper = settlement.assignedInnkeeperIds.includes(deadEntityId);
    let hasRoleInMap = false;
    const nextRoleMap: Record<string, ReadonlyArray<EntityId>> = {};
    if (settlement.assignedRoles) {
      for (const [roleKey, roleIds] of Object.entries(settlement.assignedRoles)) {
        if (roleIds.includes(deadEntityId)) {
          hasRoleInMap = true;
          nextRoleMap[roleKey] = roleIds.filter((id) => id !== deadEntityId);
        } else {
          nextRoleMap[roleKey] = roleIds;
        }
      }
    }
    if (!hasShopkeeper && !hasInnkeeper && !hasRoleInMap) continue;
    changed = true;
    if (!nextSettlements) nextSettlements = { ...colony.settlements };
    nextSettlements[areaId] = {
      ...settlement,
      assignedShopkeeperIds: hasShopkeeper
        ? settlement.assignedShopkeeperIds.filter((id) => id !== deadEntityId)
        : settlement.assignedShopkeeperIds,
      assignedInnkeeperIds: hasInnkeeper
        ? settlement.assignedInnkeeperIds.filter((id) => id !== deadEntityId)
        : settlement.assignedInnkeeperIds,
      ...(settlement.assignedRoles !== undefined ? { assignedRoles: nextRoleMap } : {})
    };
  }

  let nextPastures: Record<string, PastureZone> | undefined;
  for (const [pastureId, pasture] of Object.entries(colony.pastures)) {
    if (!pasture.assignedEntityIds.includes(deadEntityId)) continue;
    changed = true;
    if (!nextPastures) nextPastures = { ...colony.pastures };
    nextPastures[pastureId] = {
      ...pasture,
      assignedEntityIds: pasture.assignedEntityIds.filter((id) => id !== deadEntityId)
    };
  }

  if (!changed) return state;
  return {
    ...state,
    colonyState: {
      ...colony,
      ...(nextSettlements !== undefined ? { settlements: nextSettlements } : {}),
      ...(nextPastures !== undefined ? { pastures: nextPastures } : {})
    }
  };
}

/** Highest priority assigned to a resident's primary occupation job type (`1`). */
const PRIMARY_OCCUPATION_JOB_PRIORITY = 1;
/** Maximum allowed autonomous job priority rank (`9`). */
const MAX_JOB_PRIORITY_RANK = 9;

/** Summary of a settlement bed entity (`furniture:bed`) available for resident home binding or innkeeper lodging. */
export interface SettlementBedDescriptor {
  readonly entityId: EntityId;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly quality: number;
  readonly isGuestBed: boolean;
  readonly claimedByEntityId?: EntityId | undefined;
}

/**
 * Enumerates all living non-player settlement residents and companions in the active area
 * (entities with a `ControllerLinkComponent` excluding `'livestock'`, or a `LaborProfileComponent`).
 */
export function collectAreaSettlementResidents(
  state: Readonly<GameState>,
  _areaId: string = state.currentAreaId
): ReadonlyArray<EntityId> {
  const playerId = getPlayerEntityId(state as GameState);
  const residents: EntityId[] = [];
  for (const eid of state.entities) {
    if (eid === playerId) continue;
    if (getComponent(state as GameState, eid, ComponentType.Death) !== undefined) continue;
    if (getComponent(state as GameState, eid, ComponentType.Actor) === undefined) continue;
    const link = getComponent(state as GameState, eid, ComponentType.ControllerLink) as
      ControllerLinkComponent | undefined;
    if (!resolveControllerLinkRoleProfile(link?.role).eligibleForSettlementRoster) continue;
    const hasLabor = getComponent(state as GameState, eid, ComponentType.LaborProfile) !== undefined;
    if (link !== undefined || hasLabor) {
      residents.push(eid);
    }
  }
  return residents;
}

/**
 * Lists all bed entities (`furniture:bed`) in the active area with their coordinates, quality,
 * guest-room status, and which resident currently claims each bed as `place:home`.
 */
export function listAreaAvailableBeds(
  state: Readonly<GameState>,
  _areaId: string = state.currentAreaId
): ReadonlyArray<SettlementBedDescriptor> {
  const claimedByBedId = new Map<EntityId, EntityId>();
  for (const eid of state.entities) {
    const schedule = getComponent(state as GameState, eid, ComponentType.Schedule) as ScheduleComponent | undefined;
    const homeBed = schedule?.boundPlaces[PLACE_TAG_HOME]?.entityId;
    if (homeBed !== undefined) {
      claimedByBedId.set(homeBed, eid);
    }
  }

  const beds: SettlementBedDescriptor[] = [];
  for (const eid of state.entities) {
    const tags = (getComponent(state as GameState, eid, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    if (!tags.includes(TAG_FURNITURE_BED)) continue;
    const pos = getComponent(state as GameState, eid, ComponentType.Position) as PositionComponent | undefined;
    const isGuestBed = tags.includes(TAG_PLACE_GUEST_ROOM) || tags.includes(TAG_FURNITURE_GUEST_BED);
    const claimedByEntityId = claimedByBedId.get(eid);
    beds.push({
      entityId: eid,
      name: resolveEntityDisplayName(state as GameState, eid, `Bed #${eid}`),
      x: pos?.x ?? 0,
      y: pos?.y ?? 0,
      z: pos?.z ?? 0,
      quality: resolveBedQualityAtEntity(state, eid),
      isGuestBed,
      ...(claimedByEntityId !== undefined ? { claimedByEntityId } : {})
    });
  }
  return beds;
}

/**
 * Assigns a campaign `OccupationDefinition` to `residentId` after verifying that `leaderId`
 * holds at least `canAssignOccupationAndPriorities` (`work >= 'schedule_and_policy'`) authority.
 */
export function assignResidentOccupation(
  state: GameState,
  leaderId: EntityId,
  residentId: EntityId,
  occupationId: string | undefined
): { readonly state: GameState; readonly success: boolean } {
  const authority = resolveActorCommandAuthorityProfile(state, leaderId, residentId);
  const residentName = resolveEntityDisplayName(state, residentId, 'Resident');
  if (!authority.canAssignOccupationAndPriorities) {
    const msg = `Cannot assign an occupation to ${residentName} (work authority tier: ${authority.domains.work}).`;
    return {
      state: isPlayerEntity(state, leaderId)
        ? reportActorActionBlocked(state, leaderId, {
            headText: 'Order Refused',
            logMessage: msg,
            logCategory: MessageLogCategory.System
          })
        : addMessage(state, msg, MessageLogCategory.System),
      success: false
    };
  }

  const prevLabor = getComponent(state, residentId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
  const jobTypes = resolveJobTypes(state.campaign);
  const nextPriorities: Record<string, number> = { ...(prevLabor?.priorities ?? {}) };
  if (Object.keys(nextPriorities).length === 0) {
    for (const [id, jt] of Object.entries(jobTypes)) {
      if (jt.enabledByDefault) nextPriorities[id] = jt.defaultPriority;
    }
  }

  const occupation = resolveOccupation(state.campaign, occupationId);
  if (occupation) {
    nextPriorities[occupation.primaryJobTypeId] = PRIMARY_OCCUPATION_JOB_PRIORITY;
    for (const [jobId, prio] of Object.entries(occupation.secondaryJobPriorities)) {
      nextPriorities[jobId] = prio;
    }
  }

  const hobbyId = prevLabor?.hobbyId ?? occupation?.defaultHobbyIds[0];
  const nextLabor: LaborProfileComponent = {
    type: ComponentType.LaborProfile,
    priorities: nextPriorities,
    ...(occupation !== undefined ? { occupationId: occupation.id, primaryJobTypeId: occupation.primaryJobTypeId } : {}),
    ...(hobbyId !== undefined ? { hobbyId } : {}),
    ...(prevLabor?.activeJob !== undefined ? { activeJob: prevLabor.activeJob } : {})
  };
  let nextState = addComponent(state, residentId, nextLabor);
  nextState = addMessage(
    nextState,
    `Assigned occupation '${occupation?.label ?? 'Unassigned'}' to ${residentName}.`,
    MessageLogCategory.System
  );
  return { state: nextState, success: true };
}

/**
 * Assigns a campaign `HobbyDefinition` to `residentId` after verifying that `leaderId`
 * holds `canAssignHobbyAndBed` (`schedule >= 'schedule_and_policy'`) authority.
 */
export function assignResidentHobby(
  state: GameState,
  leaderId: EntityId,
  residentId: EntityId,
  hobbyId: string | undefined
): { readonly state: GameState; readonly success: boolean } {
  const authority = resolveActorCommandAuthorityProfile(state, leaderId, residentId);
  const residentName = resolveEntityDisplayName(state, residentId, 'Resident');
  if (!authority.canAssignHobbyAndBed) {
    const msg = `Cannot assign a hobby to ${residentName} (schedule authority tier: ${authority.domains.schedule}).`;
    return {
      state: isPlayerEntity(state, leaderId)
        ? reportActorActionBlocked(state, leaderId, {
            headText: 'Order Refused',
            logMessage: msg,
            logCategory: MessageLogCategory.System
          })
        : addMessage(state, msg, MessageLogCategory.System),
      success: false
    };
  }

  const prevLabor = getComponent(state, residentId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
  const { hobbyId: _oldHobby, ...restLabor } = prevLabor ?? {
    type: ComponentType.LaborProfile,
    priorities: {}
  };
  const nextLabor: LaborProfileComponent = {
    ...restLabor,
    ...(hobbyId !== undefined && hobbyId.length > 0 ? { hobbyId } : {})
  };
  let nextState = addComponent(state, residentId, nextLabor);
  const hobbyName = (hobbyId ? state.campaign.jobTypes[hobbyId]?.label : undefined) ?? hobbyId ?? 'None';
  nextState = addMessage(nextState, `Assigned hobby '${hobbyName}' to ${residentName}.`, MessageLogCategory.System);
  return { state: nextState, success: true };
}

/**
 * Updates a resident's priority (`0` = disabled, `1..9` = priority rank) for `jobTypeId`
 * after verifying `canAssignOccupationAndPriorities` (`work >= 'schedule_and_policy'`).
 */
export function updateResidentJobPriority(
  state: GameState,
  leaderId: EntityId,
  residentId: EntityId,
  jobTypeId: string,
  priority: number
): { readonly state: GameState; readonly success: boolean } {
  const authority = resolveActorCommandAuthorityProfile(state, leaderId, residentId);
  const residentName = resolveEntityDisplayName(state, residentId, 'Resident');
  if (!authority.canAssignOccupationAndPriorities) {
    return {
      state: addMessage(
        state,
        `Cannot adjust job priorities for ${residentName} (work authority tier: ${authority.domains.work}).`,
        MessageLogCategory.System
      ),
      success: false
    };
  }

  const prevLabor = getComponent(state, residentId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
  const clamped = Math.max(0, Math.min(MAX_JOB_PRIORITY_RANK, Math.floor(priority)));
  const nextPriorities: Record<string, number> = { ...(prevLabor?.priorities ?? {}) };
  if (clamped <= 0) {
    delete nextPriorities[jobTypeId];
  } else {
    nextPriorities[jobTypeId] = clamped;
  }

  const nextLabor: LaborProfileComponent = {
    ...(prevLabor ?? { type: ComponentType.LaborProfile, priorities: {} }),
    priorities: nextPriorities
  };
  return {
    state: addComponent(state, residentId, nextLabor),
    success: true
  };
}

/**
 * Binds or unbinds a bed entity (`furniture:bed`) as `residentId`'s exclusive `place:home` anchor
 * in `ScheduleComponent.boundPlaces['place:home']` (automatically unclaiming it from any previous resident),
 * gated by `canAssignHobbyAndBed` (`schedule >= 'schedule_and_policy'`).
 */
export function bindResidentHomeBed(
  state: GameState,
  leaderId: EntityId,
  residentId: EntityId,
  bedEntityId: EntityId | null,
  areaId: string = state.currentAreaId
): { readonly state: GameState; readonly success: boolean } {
  const authority = resolveActorCommandAuthorityProfile(state, leaderId, residentId);
  const residentName = resolveEntityDisplayName(state, residentId, 'Resident');
  if (!authority.canAssignHobbyAndBed) {
    return {
      state: addMessage(
        state,
        `Cannot assign a home bed to ${residentName} (schedule authority tier: ${authority.domains.schedule}).`,
        MessageLogCategory.System
      ),
      success: false
    };
  }

  let nextState = state;
  if (bedEntityId !== null) {
    const tags = (getComponent(nextState, bedEntityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    if (!tags.includes(TAG_FURNITURE_BED)) {
      return {
        state: addMessage(nextState, `Entity #${bedEntityId} is not a valid bed.`, MessageLogCategory.System),
        success: false
      };
    }

    // Exclusively unclaim this bed from any other actor first
    for (const eid of nextState.entities) {
      if (eid === residentId) continue;
      const otherSched = getComponent(nextState, eid, ComponentType.Schedule) as ScheduleComponent | undefined;
      if (otherSched?.boundPlaces[PLACE_TAG_HOME]?.entityId === bedEntityId) {
        const { [PLACE_TAG_HOME]: _removed, ...restPlaces } = otherSched.boundPlaces;
        nextState = addComponent(nextState, eid, {
          ...otherSched,
          boundPlaces: restPlaces
        });
      }
    }
  }

  const prevSchedule = getComponent(nextState, residentId, ComponentType.Schedule) as ScheduleComponent | undefined;
  if (bedEntityId === null) {
    if (!prevSchedule) return { state: nextState, success: true };
    const { [PLACE_TAG_HOME]: _removed, ...restPlaces } = prevSchedule.boundPlaces;
    nextState = addComponent(nextState, residentId, {
      ...prevSchedule,
      boundPlaces: restPlaces
    });
    nextState = addMessage(nextState, `Unassigned home bed for ${residentName}.`, MessageLogCategory.System);
    return { state: nextState, success: true };
  }

  const bedPos = getComponent(nextState, bedEntityId, ComponentType.Position) as PositionComponent | undefined;
  const nextSchedule: ScheduleComponent = {
    ...(prevSchedule ?? { type: ComponentType.Schedule, boundPlaces: {} }),
    boundPlaces: {
      ...(prevSchedule?.boundPlaces ?? {}),
      [PLACE_TAG_HOME]: {
        areaId,
        x: bedPos?.x ?? 0,
        y: bedPos?.y ?? 0,
        z: bedPos?.z ?? 0,
        entityId: bedEntityId
      }
    }
  };
  nextState = addComponent(nextState, residentId, nextSchedule);
  const bedQuality = resolveBedQualityAtEntity(nextState, bedEntityId);
  nextState = addMessage(
    nextState,
    `Bound Bed #${bedEntityId} (Quality ${bedQuality.toFixed(1)}x) as ${residentName}'s home bed.`,
    MessageLogCategory.System
  );
  return { state: nextState, success: true };
}
