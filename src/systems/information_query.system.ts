import { addComponent, getComponent, isPlayerEntity } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { getTileDefAt, isInMapBounds } from '../map/map_accessor.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import {
  ComponentType,
  type AttitudeComponent,
  type ClueComponent,
  type InventoryComponent,
  type ItemComponent,
  type KnowledgeItem,
  type MemoryComponent,
  type PortalComponent,
  type PositionComponent,
  type QuestLogComponent,
  type SchemeComponent,
  type TrapComponent
} from '../types/components.types.ts';
import {
  GameEventType,
  type InformationQueriedEvent,
  type InformationQueryFinding,
  type InformationQueryKind
} from '../types/events.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { assertNever } from '../utils/assert.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';

/** Standard grid cell scale in feet when translating `rangeFt` to tile radius. */
const DEFAULT_FEET_PER_TILE = 5;
/** Default scan radius (in feet) for proximity information queries when unspecified. */
const DEFAULT_QUERY_RANGE_FT = 60;
/** Default scan radius (in feet) for locate/route/survey queries when unspecified. */
const DEFAULT_LOCATE_RANGE_FT = 400;
/** Tile tags recognized as hidden/secret doors during `detect_hidden` queries. */
const SECRET_TILE_TAGS: ReadonlyArray<string> = ['secret', 'hidden', 'secret_door'];

/** Input request passed to `executeInformationQuery`. */
export interface InformationQueryRequest {
  readonly sourceId: string;
  readonly queryKind: InformationQueryKind;
  readonly rangeFt?: number | undefined;
  readonly targetEntityId?: EntityId | undefined;
  readonly targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
  readonly maxItems?: number | undefined;
  readonly revealTargetLore?: boolean | undefined;
}

/** Structured outcome returned by `executeInformationQuery`. */
export interface InformationQueryResult {
  readonly state: GameState;
  readonly findings: ReadonlyArray<InformationQueryFinding>;
  readonly event: InformationQueriedEvent;
}

function measureDistanceFt(
  a: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  b: { readonly x: number; readonly y: number; readonly z?: number | undefined }
): number {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  const dz = Math.abs((a.z ?? 0) - (b.z ?? 0));
  return Math.max(dx, dy, dz) * DEFAULT_FEET_PER_TILE;
}

function formatDirection(
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number }
): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const ns = dy < 0 ? 'north' : dy > 0 ? 'south' : '';
  const ew = dx < 0 ? 'west' : dx > 0 ? 'east' : '';
  if (ns && ew) return `${ns}-${ew}`;
  return ns || ew || 'here';
}

function recordKnowledgeFindings(
  state: GameState,
  actorId: EntityId,
  sourceId: string,
  queryKind: InformationQueryKind,
  findings: ReadonlyArray<InformationQueryFinding>
): GameState {
  if (findings.length === 0) return state;
  const existingMem = getComponent(state, actorId, ComponentType.Memory) as MemoryComponent | undefined;
  const baseMem: MemoryComponent = existingMem ?? {
    type: ComponentType.Memory,
    grudges: [],
    factionStandings: {},
    facts: [],
    knowledge: {}
  };
  const nextKnowledge: Record<string, KnowledgeItem> = { ...baseMem.knowledge };
  for (const finding of findings) {
    const key = `divination:${queryKind}:${sourceId}:${finding.id}`;
    nextKnowledge[key] = {
      id: key,
      type: finding.knowledgeType,
      description: finding.summary,
      tags: ['divination', `query:${queryKind}`, `source:${sourceId}`, ...finding.tags]
    };
  }
  return addComponent(state, actorId, {
    ...baseMem,
    knowledge: nextKnowledge
  });
}

function resolveIdentifyItems(
  state: GameState,
  actorId: EntityId,
  request: InformationQueryRequest
): { readonly state: GameState; readonly findings: ReadonlyArray<InformationQueryFinding> } {
  const holderId = request.targetEntityId ?? actorId;
  const inventory = getComponent(state, holderId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!inventory || inventory.items.length === 0) {
    return { state, findings: [] };
  }

  const nextIdentified = new Set<string>(state.identifiedItems);
  const findings: InformationQueryFinding[] = [];
  const limit = request.maxItems !== undefined && request.maxItems > 0 ? request.maxItems : Number.POSITIVE_INFINITY;

  for (const itemEntityId of inventory.items) {
    if (findings.length >= limit) break;
    const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp || nextIdentified.has(itemComp.itemId)) continue;
    nextIdentified.add(itemComp.itemId);
    const label = resolveEntityDisplayName(state, itemEntityId, itemComp.itemId);
    findings.push({
      id: `item:${itemComp.itemId}`,
      knowledgeType: 'weakness',
      summary: `Identified ${label}.`,
      tags: ['item_identified', `item:${itemComp.itemId}`],
      targetEntityId: itemEntityId
    });
  }

  const nextState: GameState = findings.length > 0 ? { ...state, identifiedItems: nextIdentified } : state;
  return { state: nextState, findings };
}

function resolveDetectHidden(
  state: GameState,
  actorId: EntityId,
  request: InformationQueryRequest
): { readonly state: GameState; readonly findings: ReadonlyArray<InformationQueryFinding> } {
  const origin =
    request.targetPos ?? (getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined);
  if (!origin) return { state, findings: [] };

  const rangeFt = request.rangeFt ?? DEFAULT_QUERY_RANGE_FT;
  const radiusTiles = Math.max(1, Math.floor(rangeFt / DEFAULT_FEET_PER_TILE));
  const originZ = origin.z ?? 0;
  let nextState = state;
  const findings: InformationQueryFinding[] = [];

  for (const eid of nextState.entities) {
    const trap = getComponent(nextState, eid, ComponentType.Trap) as TrapComponent | undefined;
    const pos = getComponent(nextState, eid, ComponentType.Position) as PositionComponent | undefined;
    if (!trap || !pos || trap.triggered) continue;
    const distFt = measureDistanceFt(origin, pos);
    if (distFt > rangeFt) continue;
    if (trap.detected !== true) {
      nextState = addComponent(nextState, eid, { ...trap, detected: true });
    }
    findings.push({
      id: `trap:${eid}`,
      knowledgeType: 'location',
      summary: `Detected hidden trap at (${pos.x}, ${pos.y}) — ${distFt} ft ${formatDirection(origin, pos)}.`,
      tags: ['hidden_trap'],
      targetEntityId: eid,
      position: { x: pos.x, y: pos.y, ...(pos.z !== undefined ? { z: pos.z } : {}) }
    });
  }

  for (let dy = -radiusTiles; dy <= radiusTiles; dy++) {
    for (let dx = -radiusTiles; dx <= radiusTiles; dx++) {
      const tx = origin.x + dx;
      const ty = origin.y + dy;
      if (!isInMapBounds(nextState.map, tx, ty, originZ)) continue;
      const tileDef = getTileDefAt(nextState, tx, ty, originZ);
      const tileTags = tileDef?.tags ?? [];
      if (!SECRET_TILE_TAGS.some((tag) => tileTags.includes(tag))) continue;
      findings.push({
        id: `tile:${tx},${ty},${originZ}`,
        knowledgeType: 'location',
        summary: `Detected concealed passage at (${tx}, ${ty}).`,
        tags: ['secret_door'],
        position: { x: tx, y: ty, z: originZ }
      });
    }
  }

  return { state: nextState, findings };
}

function resolveQuestOmen(state: GameState, actorId: EntityId): ReadonlyArray<InformationQueryFinding> {
  const findings: InformationQueryFinding[] = [];
  const questLog = getComponent(state, actorId, ComponentType.QuestLog) as QuestLogComponent | undefined;
  if (questLog) {
    for (const [questId, qState] of Object.entries(questLog.quests)) {
      if (qState.status !== 'active') continue;
      const questDef = state.campaign.quests[questId];
      const title = questDef?.title ?? questId;
      findings.push({
        id: `quest:${questId}`,
        knowledgeType: 'rumor',
        summary: `Active quest omen — ${title}.`,
        tags: ['quest_omen', `quest:${questId}`]
      });
    }
  }

  for (const eid of state.entities) {
    const clue = getComponent(state, eid, ComponentType.Clue) as ClueComponent | undefined;
    if (clue) {
      findings.push({
        id: `clue:${clue.clueId}`,
        knowledgeType: 'secret',
        summary: `Clue nearby: ${clue.text}`,
        tags: ['clue', `clue:${clue.clueId}`],
        targetEntityId: eid
      });
    }
    const scheme = getComponent(state, eid, ComponentType.Scheme) as SchemeComponent | undefined;
    if (scheme) {
      findings.push({
        id: `scheme:${scheme.recipeId}`,
        knowledgeType: 'secret',
        summary: `Active scheme (${scheme.recipeId}) is in phase ${scheme.currentPhase}.`,
        tags: ['scheme', `scheme:${scheme.recipeId}`],
        targetEntityId: eid
      });
    }
  }

  return findings;
}

function resolveSurfaceThoughts(
  state: GameState,
  actorId: EntityId,
  request: InformationQueryRequest
): ReadonlyArray<InformationQueryFinding> {
  const origin = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  const rangeFt = request.rangeFt ?? DEFAULT_QUERY_RANGE_FT;
  let subjectId = request.targetEntityId;

  if (subjectId === undefined && origin) {
    let bestDist = Number.POSITIVE_INFINITY;
    for (const eid of state.entities) {
      if (eid === actorId) continue;
      const pos = getComponent(state, eid, ComponentType.Position) as PositionComponent | undefined;
      const att = getComponent(state, eid, ComponentType.Attitude) as AttitudeComponent | undefined;
      if (!pos || !att) continue;
      const d = measureDistanceFt(origin, pos);
      if (d <= rangeFt && d < bestDist) {
        bestDist = d;
        subjectId = eid;
      }
    }
  }

  if (subjectId === undefined) return [];
  const findings: InformationQueryFinding[] = [];
  const name = resolveEntityDisplayName(state, subjectId, 'Creature');
  const att = getComponent(state, subjectId, ComponentType.Attitude) as AttitudeComponent | undefined;
  if (att) {
    findings.push({
      id: `attitude:${subjectId}`,
      knowledgeType: 'secret',
      summary: `${name}'s surface demeanor is ${att.attitude}.`,
      tags: ['surface_thoughts', `attitude:${att.attitude}`],
      targetEntityId: subjectId
    });
  }

  const secrets = state.socialSecrets ?? {};
  for (const [secretId, secret] of Object.entries(secrets)) {
    if (secret.subjectEntityId !== subjectId) continue;
    findings.push({
      id: `secret:${secretId}`,
      knowledgeType: 'secret',
      summary: `Surface thought reveals secret involving ${name}: ${secret.summary}.`,
      tags: ['social_secret', ...secret.deedTags],
      targetEntityId: subjectId
    });
  }

  return findings;
}

function resolveLocateOrSurvey(
  state: GameState,
  actorId: EntityId,
  request: InformationQueryRequest
): ReadonlyArray<InformationQueryFinding> {
  const origin = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!origin) return [];
  const rangeFt = request.rangeFt ?? DEFAULT_LOCATE_RANGE_FT;
  const findings: InformationQueryFinding[] = [];

  if (request.targetEntityId !== undefined && request.targetEntityId !== actorId) {
    const targetPos = getComponent(state, request.targetEntityId, ComponentType.Position) as
      PositionComponent | undefined;
    if (targetPos) {
      const distFt = measureDistanceFt(origin, targetPos);
      const name = resolveEntityDisplayName(state, request.targetEntityId, 'Target');
      findings.push({
        id: `target:${request.targetEntityId}`,
        knowledgeType: 'location',
        summary: `${name} lies ${distFt} ft ${formatDirection(origin, targetPos)} at (${targetPos.x}, ${targetPos.y}).`,
        tags: ['located_target'],
        targetEntityId: request.targetEntityId,
        position: { x: targetPos.x, y: targetPos.y, ...(targetPos.z !== undefined ? { z: targetPos.z } : {}) }
      });
    }
  }

  for (const eid of state.entities) {
    const pos = getComponent(state, eid, ComponentType.Position) as PositionComponent | undefined;
    if (!pos) continue;
    const distFt = measureDistanceFt(origin, pos);
    if (distFt > rangeFt) continue;

    if (request.queryKind === 'route_guidance' || request.queryKind === 'wilderness_survey') {
      const portal = getComponent(state, eid, ComponentType.Portal) as PortalComponent | undefined;
      if (portal) {
        findings.push({
          id: `portal:${eid}`,
          knowledgeType: 'location',
          summary: `Waypath to ${portal.targetAreaId} lies ${distFt} ft ${formatDirection(origin, pos)}.`,
          tags: ['route_exit', `area:${portal.targetAreaId}`],
          targetEntityId: eid,
          position: { x: pos.x, y: pos.y, ...(pos.z !== undefined ? { z: pos.z } : {}) }
        });
      }
    } else if (request.queryKind === 'locate_target' && request.targetEntityId === undefined) {
      const itemComp = getComponent(state, eid, ComponentType.Item) as ItemComponent | undefined;
      if (itemComp) {
        const label = resolveEntityDisplayName(state, eid, itemComp.itemId);
        findings.push({
          id: `item_loc:${eid}`,
          knowledgeType: 'location',
          summary: `${label} detected ${distFt} ft ${formatDirection(origin, pos)}.`,
          tags: ['located_item', `item:${itemComp.itemId}`],
          targetEntityId: eid,
          position: { x: pos.x, y: pos.y, ...(pos.z !== undefined ? { z: pos.z } : {}) }
        });
        if (findings.length >= 3) break;
      }
    } else if (request.queryKind === 'remote_perception' && eid !== actorId) {
      const name = resolveEntityDisplayName(state, eid, 'Entity');
      findings.push({
        id: `remote:${eid}`,
        knowledgeType: 'location',
        summary: `Remote sense perceives ${name} at (${pos.x}, ${pos.y}).`,
        tags: ['remote_perception'],
        targetEntityId: eid,
        position: { x: pos.x, y: pos.y, ...(pos.z !== undefined ? { z: pos.z } : {}) }
      });
      if (findings.length >= 5) break;
    }
  }

  return findings;
}

/**
 * Canonical Tier 1 Console SPOC for divination and investigative intelligence queries.
 * Resolves live Console state (items, traps/secret doors, quests/clues/schemes, attitudes/secrets,
 * portals/locations), invokes optional `RulesetContract.onInformationQuery` for cartridge-specific lore,
 * records discoveries into `MemoryComponent.knowledge`, and emits `GameEventType.InformationQueried`.
 *
 * @param state Current GameState.
 * @param actorId Actor initiating the query.
 * @param request Query descriptor (`sourceId`, `queryKind`, optional range/target/maxItems).
 * @returns Updated GameState, structured findings, and emitted event.
 */
export function executeInformationQuery(
  state: GameState,
  actorId: EntityId,
  request: InformationQueryRequest
): InformationQueryResult {
  let nextState = state;
  let resolvedTargetId = request.targetEntityId;
  if (resolvedTargetId === undefined && request.targetPos !== undefined) {
    const tx = request.targetPos.x;
    const ty = request.targetPos.y;
    const tz = request.targetPos.z ?? 0;
    for (const eid of nextState.entities) {
      if (eid === actorId) continue;
      const pos = getComponent(nextState, eid, ComponentType.Position) as PositionComponent | undefined;
      if (!pos || pos.x !== tx || pos.y !== ty || (pos.z ?? 0) !== tz) continue;
      if (getComponent(nextState, eid, ComponentType.Actor) !== undefined) {
        resolvedTargetId = eid;
        break;
      }
      if (resolvedTargetId === undefined) {
        resolvedTargetId = eid;
      }
    }
  }
  if (resolvedTargetId === undefined && request.queryKind === 'creature_lore') {
    const origin =
      (getComponent(nextState, actorId, ComponentType.Position) as PositionComponent | undefined) ?? request.targetPos;
    const maxRangeFt = request.rangeFt ?? DEFAULT_QUERY_RANGE_FT;
    let bestDistFt = Number.POSITIVE_INFINITY;
    for (const eid of nextState.entities) {
      if (eid === actorId) continue;
      if (getComponent(nextState, eid, ComponentType.Actor) === undefined) continue;
      const pos = getComponent(nextState, eid, ComponentType.Position) as PositionComponent | undefined;
      if (!pos || !origin) continue;
      const distFt = measureDistanceFt(origin, pos);
      if (distFt <= maxRangeFt && distFt < bestDistFt) {
        bestDistFt = distFt;
        resolvedTargetId = eid;
      }
    }
  }
  const effectiveRequest: InformationQueryRequest =
    resolvedTargetId !== undefined && resolvedTargetId !== request.targetEntityId
      ? { ...request, targetEntityId: resolvedTargetId }
      : request;
  const findings: InformationQueryFinding[] = [];

  switch (effectiveRequest.queryKind) {
    case 'identify_items': {
      const res = resolveIdentifyItems(nextState, actorId, effectiveRequest);
      nextState = res.state;
      findings.push(...res.findings);
      break;
    }
    case 'detect_hidden': {
      const res = resolveDetectHidden(nextState, actorId, effectiveRequest);
      nextState = res.state;
      findings.push(...res.findings);
      break;
    }
    case 'quest_omen': {
      findings.push(...resolveQuestOmen(nextState, actorId));
      break;
    }
    case 'surface_thoughts': {
      findings.push(...resolveSurfaceThoughts(nextState, actorId, effectiveRequest));
      break;
    }
    case 'creature_lore': {
      if (effectiveRequest.targetEntityId !== undefined) {
        const name = resolveEntityDisplayName(nextState, effectiveRequest.targetEntityId, 'Creature');
        findings.push({
          id: `lore_subject:${effectiveRequest.targetEntityId}`,
          knowledgeType: 'weakness',
          summary: `Divined lore concerning ${name}.`,
          tags: ['creature_lore'],
          targetEntityId: effectiveRequest.targetEntityId
        });
      }
      break;
    }
    case 'locate_target':
    case 'route_guidance':
    case 'wilderness_survey':
    case 'remote_perception': {
      findings.push(...resolveLocateOrSurvey(nextState, actorId, effectiveRequest));
      break;
    }
    default: {
      return assertNever(effectiveRequest.queryKind);
    }
  }

  const ruleset = getActiveRuleset(nextState);
  if (ruleset.onInformationQuery) {
    const extRes = ruleset.onInformationQuery(nextState, actorId, effectiveRequest);
    nextState = extRes.state;
    findings.push(...extRes.findings);
  }
  if (ruleset.interceptInformationQuery) {
    const intercepted = ruleset.interceptInformationQuery(nextState, actorId, effectiveRequest, findings);
    nextState = intercepted.state;
    findings.length = 0;
    findings.push(...intercepted.findings);
  }

  nextState = recordKnowledgeFindings(
    nextState,
    actorId,
    effectiveRequest.sourceId,
    effectiveRequest.queryKind,
    findings
  );

  const summary =
    findings.length > 0
      ? findings[0]!.summary + (findings.length > 1 ? ` (+${findings.length - 1} more)` : '')
      : `Your ${effectiveRequest.queryKind.replace(/_/g, ' ')} yields no new revelations.`;

  const event: InformationQueriedEvent = {
    type: GameEventType.InformationQueried,
    actorId,
    sourceId: effectiveRequest.sourceId,
    queryKind: effectiveRequest.queryKind,
    ...(effectiveRequest.targetEntityId !== undefined ? { targetEntityId: effectiveRequest.targetEntityId } : {}),
    areaId: nextState.currentAreaId,
    findingsCount: findings.length,
    summary
  };

  nextState = {
    ...nextState,
    events: [...nextState.events, event]
  };

  if (isPlayerEntity(nextState, actorId)) {
    nextState = addMessage(nextState, summary, MessageLogCategory.System);
  }

  return { state: nextState, findings, event };
}
