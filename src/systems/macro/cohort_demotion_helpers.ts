import {
  COHORT_DEFAULT_ADULT_OCCUPATION_ID,
  COHORT_DEFAULT_SPECIES_ID,
  COHORT_SIGNIFICANCE_EDGE_WEIGHT,
  COHORT_SIGNIFICANCE_OPINION_DIVISOR,
  COHORT_SIGNIFICANCE_SCAR_WEIGHT,
  DEMOTED_DELTA_MAX_NOTABLE_EDGES,
  DemotionBlockReason,
  FallbackCohortStageId,
  MAX_DEMOTED_DELTAS_PER_SITE
} from '../../constants/macro_world.constants.ts';
import { getComponent, getPlayerEntityId, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import {
  type ChronicleComponent,
  type CohortOriginComponent,
  ComponentType,
  type EquipmentComponent,
  type IdentityComponent,
  type InventoryComponent,
  type QuestLogComponent,
  type ShopComponent,
  type SocialGraphComponent,
  type TagsComponent,
  type TemplateComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { DemotedIndividualDelta, DemotedNotableEdge, MacroSiteRecord } from '../../types/macro_world.types.ts';
import { getActorHousehold } from '../social/household.system.ts';
import { evaluateOpinionModifierValue, getSocialBonds } from '../social/social_graph.system.ts';
import { getTurnsPerDay } from '../world_clock.system.ts';

const COHORT_QUEST_ACTOR_OBJECTIVE_TYPES: ReadonlySet<string> = new Set([
  'kill',
  'talk',
  'interact',
  'deliver',
  'escort'
]);

/**
 * Collects deduplicated effective semantic tags from both `TagsComponent` and `EntityTemplate.tags`.
 */
export function collectActorEffectiveTags(state: Readonly<GameState>, entityId: EntityId): ReadonlyArray<string> {
  const tagsComp = getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined;
  const tplComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  const tplTags = tplComp ? (state.campaign.entities[tplComp.templateId]?.tags ?? []) : [];
  return [...new Set([...(tagsComp?.tags ?? []), ...tplTags])];
}

/**
 * Computes an integer snapshot of net opinion (`opinionModifiers` + `axes`) on a directed social edge.
 */
export function computeEdgeOpinionSnapshot(
  edge: SocialGraphComponent['edges'][string],
  currentTurn: number,
  turnsPerDay: number
): number {
  let total = 0;
  for (const mod of edge.opinionModifiers) {
    total += evaluateOpinionModifierValue(mod, currentTurn, turnsPerDay);
  }
  for (const axisVal of Object.values(edge.axes)) {
    total += axisVal;
  }
  return Math.round(total);
}

/**
 * Computes a promoted cohort actor's significance score from historical scars and notable social interactions.
 */
export function computeActorSignificanceScore(state: Readonly<GameState>, entityId: EntityId): number {
  const chronicle = getComponent(state, entityId, ComponentType.Chronicle) as ChronicleComponent | undefined;
  const scarPoints = (chronicle?.scars.length ?? 0) * COHORT_SIGNIFICANCE_SCAR_WEIGHT;

  const social = getComponent(state, entityId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
  if (!social) return scarPoints;

  const currentTurn = state.globalTurn ?? 0;
  const turnsPerDay = Math.max(1, getTurnsPerDay(state));
  let socialPoints = 0;
  for (const edge of Object.values(social.edges)) {
    const opinionMag = Math.abs(computeEdgeOpinionSnapshot(edge, currentTurn, turnsPerDay));
    const hasNotableInteraction = edge.bonds.length > 0 || opinionMag > 0;
    if (!hasNotableInteraction) continue;
    socialPoints +=
      Math.max(1, edge.bonds.length) * COHORT_SIGNIFICANCE_EDGE_WEIGHT +
      Math.floor(opinionMag / COHORT_SIGNIFICANCE_OPINION_DIVISOR);
  }

  return scarPoints + socialPoints;
}

function isActorActiveQuestParticipant(state: Readonly<GameState>, entityId: EntityId, playerId: EntityId): boolean {
  const questLog = getComponent(state, playerId, ComponentType.QuestLog) as QuestLogComponent | undefined;
  if (!questLog) return false;

  const tplId = (getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined)?.templateId;
  const entityIdStr = String(entityId);
  const actorTags = new Set(collectActorEffectiveTags(state, entityId));

  for (const [questId, questState] of Object.entries(questLog.quests)) {
    if (questState.status !== 'active') continue;
    const questDef = state.campaign.quests[questId] ?? state.dynamicQuests?.[questId];
    if (questDef) {
      for (const obj of questDef.objectives) {
        if (obj.targetId === entityIdStr) return true;
        if (!COHORT_QUEST_ACTOR_OBJECTIVE_TYPES.has(obj.type)) continue;
        if (tplId !== undefined && obj.targetId === tplId) return true;
        if (actorTags.has(obj.targetId)) return true;
      }
    }
    const triggers = questLog.activeTriggers?.[questId];
    if (triggers) {
      for (const trigger of triggers) {
        if (trigger === entityIdStr || (tplId !== undefined && trigger === tplId)) {
          return true;
        }
      }
    }
  }

  return false;
}

/**
 * Evaluates all 6 Significance Gate protection categories before allowing a cohort resident to be demoted.
 */
export function evaluateCohortDemotionEligibility(
  state: Readonly<GameState>,
  entityId: EntityId
): {
  readonly eligible: boolean;
  readonly blockReason?: DemotionBlockReason | undefined;
  readonly significanceScore: number;
} {
  const significanceScore = computeActorSignificanceScore(state, entityId);
  const origin = getComponent(state, entityId, ComponentType.CohortOrigin) as CohortOriginComponent | undefined;
  if (!origin) {
    return { eligible: false, blockReason: DemotionBlockReason.MissingCohortOrigin, significanceScore };
  }
  if (isPlayerEntity(state, entityId)) {
    return { eligible: false, blockReason: DemotionBlockReason.Player, significanceScore };
  }
  if (getComponent(state, entityId, ComponentType.Persistent) !== undefined) {
    return { eligible: false, blockReason: DemotionBlockReason.Persistent, significanceScore };
  }
  if (getComponent(state, entityId, ComponentType.ControllerLink) !== undefined) {
    return { eligible: false, blockReason: DemotionBlockReason.ControlledCompanion, significanceScore };
  }
  if (getComponent(state, entityId, ComponentType.Nemesis) !== undefined) {
    return { eligible: false, blockReason: DemotionBlockReason.Nemesis, significanceScore };
  }

  const playerId = getPlayerEntityId(state);
  if (playerId !== undefined) {
    const playerHousehold = getActorHousehold(state, playerId);
    if (
      playerHousehold !== undefined &&
      (playerHousehold.headEntityId === entityId ||
        playerHousehold.designatedHeirEntityId === entityId ||
        playerHousehold.memberEntityIds.includes(entityId) ||
        playerHousehold.livestockEntityIds.includes(entityId))
    ) {
      return { eligible: false, blockReason: DemotionBlockReason.PlayerHousehold, significanceScore };
    }

    if (isActorActiveQuestParticipant(state, entityId, playerId)) {
      return { eligible: false, blockReason: DemotionBlockReason.QuestParticipant, significanceScore };
    }

    if (getSocialBonds(state, entityId, playerId).length > 0 || getSocialBonds(state, playerId, entityId).length > 0) {
      return { eligible: false, blockReason: DemotionBlockReason.PlayerBonded, significanceScore };
    }
  }

  return { eligible: true, significanceScore };
}

/**
 * Builds a compact {@link DemotedIndividualDelta} capturing name/title, scars, and top notable social edges.
 */
export function buildDemotedDeltaForActor(
  state: Readonly<GameState>,
  entityId: EntityId,
  origin: Readonly<CohortOriginComponent>,
  significanceScore: number
): DemotedIndividualDelta | undefined {
  const identity = getComponent(state, entityId, ComponentType.Identity) as IdentityComponent | undefined;
  const chronicle = getComponent(state, entityId, ComponentType.Chronicle) as ChronicleComponent | undefined;
  const social = getComponent(state, entityId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;

  const currentTurn = state.globalTurn ?? 0;
  const turnsPerDay = Math.max(1, getTurnsPerDay(state));
  const notableEdges: DemotedNotableEdge[] = [];
  if (social) {
    for (const edge of Object.values(social.edges)) {
      const opinionDelta = computeEdgeOpinionSnapshot(edge, currentTurn, turnsPerDay);
      const bonds = edge.bonds.map((b) => b.bondKind);
      if (opinionDelta === 0 && bonds.length === 0) continue;
      notableEdges.push({
        targetEntityId: edge.targetEntityId,
        opinionDelta,
        bonds
      });
    }
  }
  notableEdges.sort(
    (a, b) =>
      b.bonds.length * COHORT_SIGNIFICANCE_EDGE_WEIGHT +
        Math.abs(b.opinionDelta) -
        (a.bonds.length * COHORT_SIGNIFICANCE_EDGE_WEIGHT + Math.abs(a.opinionDelta)) ||
      a.targetEntityId - b.targetEntityId
  );
  const boundedEdges = notableEdges.slice(0, DEMOTED_DELTA_MAX_NOTABLE_EDGES);

  const scars = chronicle?.scars ?? [];
  const resolvedName = identity?.name ?? resolveEntityDisplayName(state, entityId, '');
  if (resolvedName.length === 0 && scars.length === 0 && boundedEdges.length === 0) {
    return undefined;
  }

  return {
    cohortId: origin.cohortId,
    memberIndex: origin.memberIndex,
    name: resolvedName,
    ...(identity?.title !== undefined ? { title: identity.title } : {}),
    scars: [...scars],
    notableEdges: boundedEdges,
    significanceScore,
    lastDemotedTurn: currentTurn
  };
}

/**
 * Merges a newly demoted delta into `existing`, ranked by `(significanceScore DESC, lastDemotedTurn DESC)`
 * and capped at `MAX_DEMOTED_DELTAS_PER_SITE` (`32`).
 */
export function mergeDemotedDeltasWithLruCap(
  existing: ReadonlyArray<DemotedIndividualDelta> | undefined,
  incoming: DemotedIndividualDelta | undefined
): ReadonlyArray<DemotedIndividualDelta> {
  const list = existing ? [...existing] : [];
  const filtered = incoming
    ? list.filter((d) => !(d.cohortId === incoming.cohortId && d.memberIndex === incoming.memberIndex))
    : list;
  if (incoming) filtered.push(incoming);

  filtered.sort(
    (a, b) =>
      b.significanceScore - a.significanceScore ||
      b.lastDemotedTurn - a.lastDemotedTurn ||
      a.cohortId.localeCompare(b.cohortId) ||
      a.memberIndex - b.memberIndex
  );
  return filtered.slice(0, MAX_DEMOTED_DELTAS_PER_SITE);
}

/**
 * Collects all unpositioned item `EntityId`s owned by `entityId` across inventory, equipment slots, and shop stock.
 */
export function collectUnpositionedOwnedItemIds(
  state: Readonly<GameState>,
  entityId: EntityId
): ReadonlyArray<EntityId> {
  const itemIds = new Set<EntityId>();
  const maybeAdd = (id: EntityId | undefined): void => {
    if (id === undefined || id === entityId) return;
    if (getComponent(state, id, ComponentType.Position) !== undefined) return;
    itemIds.add(id);
  };

  const inv = getComponent(state, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (inv) {
    for (const id of inv.items) maybeAdd(id);
  }

  const eq = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (eq) {
    for (const slot of eq.slots) {
      maybeAdd(slot.equippedItem ?? undefined);
    }
  }

  const shop = getComponent(state, entityId, ComponentType.Shop) as ShopComponent | undefined;
  if (shop) {
    for (const id of shop.inventory) maybeAdd(id);
  }

  return Array.from(itemIds);
}

/**
 * Parses a canonical `"speciesId:stageId:occupationId"` cohort ID into its three parts with safe defaults.
 */
export function parseCohortKeyParts(cohortId: string): {
  readonly speciesId: string;
  readonly stageId: string;
  readonly occupationId: string;
} {
  const parts = cohortId.split(':');
  return {
    speciesId: parts[0] && parts[0].length > 0 ? parts[0] : COHORT_DEFAULT_SPECIES_ID,
    stageId: parts[1] && parts[1].length > 0 ? parts[1] : FallbackCohortStageId.Adult,
    occupationId: parts[2] && parts[2].length > 0 ? parts[2] : COHORT_DEFAULT_ADULT_OCCUPATION_ID
  };
}

/**
 * Returns a copy of `site` with `demotedDeltas` set when non-empty and omitted when empty (`exactOptionalPropertyTypes`).
 */
export function withCleanDemotedDeltas(
  site: MacroSiteRecord,
  deltas: ReadonlyArray<DemotedIndividualDelta>
): MacroSiteRecord {
  const { demotedDeltas: _prev, ...rest } = site;
  return deltas.length > 0 ? { ...rest, demotedDeltas: deltas } : rest;
}

/**
 * Immutably updates `nextSite` inside `state.macroWorld.sites`.
 */
export function updateSiteRecordInState(state: GameState, nextSite: MacroSiteRecord): GameState {
  if (!state.macroWorld) return state;
  return {
    ...state,
    macroWorld: {
      ...state.macroWorld,
      sites: {
        ...state.macroWorld.sites,
        [nextSite.id]: nextSite
      }
    }
  };
}
