/**
 * @file Shared Tier 1 Console Event Propagation SPOC (`M254e.2`, fixes `B10`).
 * Unifies area connectivity, template formatting, event metadata extraction, NPC eligibility,
 * full-delivery checks, and delay countdowns across `gossip.system.ts`, `knowledge.system.ts`,
 * and `knowledge_sim_helpers.ts`.
 */

import { DEFAULT_KNOWLEDGE_PROPAGATION_DELAY } from '../constants/knowledge.constants.ts';
import { getComponent } from '../core/ecs/ecs_core.ts';
import type { CampaignData } from '../types/campaign.types.ts';
import {
  ComponentType,
  type Component,
  type FactionComponent,
  type TagsComponent,
  type TemplateComponent
} from '../types/components.types.ts';
import {
  GameEventType,
  type AreaRespawnedEvent,
  type DeedWitnessedEvent,
  type EntityDiedEvent,
  type GameEvent,
  type RivalryResolvedEvent,
  type RivalryScheduledEvent,
  type SchemeAdvancedEvent
} from '../types/events.types.ts';
import type { GameState } from '../types/game-state.types.ts';

/** Extracted `{eventId}` placeholder and source `areaId` for a `GameEvent`. */
export interface EventPropagationMetadata {
  readonly eventId: string;
  readonly sourceAreaId: string;
}

/** Custom event metadata extractor callback registered for open campaign/ruleset event types. */
export type EventPropagationMetadataExtractor = (
  event: GameEvent,
  state: Readonly<GameState>
) => EventPropagationMetadata;

/** Minimal rule shape required for NPC propagation eligibility checks. */
export interface PropagationEligibilityRule {
  readonly requireAreaProximity?: boolean | undefined;
  readonly eligibleFactions?: ReadonlyArray<string> | undefined;
  readonly eligibleTags?: ReadonlyArray<string> | undefined;
}

const EVENT_PROPAGATION_EXTRACTORS = new Map<string, EventPropagationMetadataExtractor>([
  [
    GameEventType.EntityDied,
    (event, state) => {
      const dieEvent = event as EntityDiedEvent;
      const template = getComponent(state, dieEvent.victimId, ComponentType.Template) as TemplateComponent | undefined;
      return {
        eventId: template?.templateId ?? dieEvent.victimId.toString(),
        sourceAreaId: state.currentAreaId
      };
    }
  ],
  [
    GameEventType.SchemeAdvanced,
    (event, state) => {
      const advEvent = event as SchemeAdvancedEvent;
      return {
        eventId: `${advEvent.schemeId}_${advEvent.newPhase}`,
        sourceAreaId: advEvent.targetAreaId ?? state.currentAreaId
      };
    }
  ],
  [
    GameEventType.RivalryScheduled,
    (event, state) => {
      const scheduledEvent = event as RivalryScheduledEvent;
      return {
        eventId: scheduledEvent.rivalryId,
        sourceAreaId: state.currentAreaId
      };
    }
  ],
  [
    GameEventType.RivalryResolved,
    (event, state) => {
      const resolvedEvent = event as RivalryResolvedEvent;
      return {
        eventId: resolvedEvent.rivalryId,
        sourceAreaId: state.currentAreaId
      };
    }
  ],
  [
    GameEventType.AreaRespawned,
    (event) => {
      const respawnEvent = event as AreaRespawnedEvent;
      return {
        eventId: respawnEvent.areaId,
        sourceAreaId: respawnEvent.areaId
      };
    }
  ],
  [
    GameEventType.DeedWitnessed,
    (event) => {
      const deedEvent = event as DeedWitnessedEvent;
      return {
        eventId: deedEvent.secretId ?? `${deedEvent.actorId}_${deedEvent.deedTags[0] ?? 'deed'}`,
        sourceAreaId: deedEvent.areaId
      };
    }
  ]
]);

/**
 * Registers a custom event propagation metadata extractor keyed by `eventType`.
 *
 * @param eventType GameEvent type discriminator.
 * @param extractor Metadata extractor callback.
 */
export function registerEventPropagationExtractor(
  eventType: string,
  extractor: EventPropagationMetadataExtractor
): void {
  EVENT_PROPAGATION_EXTRACTORS.set(eventType, extractor);
}

/**
 * Extracts canonical `{eventId}` placeholder and source `areaId` for any `GameEvent`.
 *
 * @param event Emitted `GameEvent`.
 * @param state Readonly `GameState`.
 * @returns Normalized `{ eventId, sourceAreaId }`.
 */
export function extractEventPropagationMetadata(
  event: GameEvent,
  state: Readonly<GameState>
): EventPropagationMetadata {
  const extractor = EVENT_PROPAGATION_EXTRACTORS.get(event.type);
  if (extractor) {
    return extractor(event, state);
  }
  return {
    eventId: 'generic_event',
    sourceAreaId: state.currentAreaId
  };
}

/**
 * Checks whether two areas are identical or bidirectionally connected in a campaign's `areas` registry.
 *
 * @param areas Campaign areas dictionary.
 * @param areaA First area ID.
 * @param areaB Second area ID.
 * @returns True if identical or directly connected in either direction.
 */
export function areCampaignAreasConnected(
  areas: Readonly<CampaignData['areas']>,
  areaA: string,
  areaB: string
): boolean {
  if (areaA === areaB) return true;
  const defA = areas[areaA];
  if (defA?.connections) {
    for (const conn of defA.connections) {
      if (conn.targetAreaId === areaB) return true;
    }
  }
  const defB = areas[areaB];
  if (defB?.connections) {
    for (const conn of defB.connections) {
      if (conn.targetAreaId === areaA) return true;
    }
  }
  return false;
}

/**
 * Checks whether two areas are identical or bidirectionally connected in `state.campaign.areas`.
 */
export function areAreasConnected(state: Readonly<GameState>, areaA: string, areaB: string): boolean {
  return areCampaignAreasConnected(state.campaign.areas, areaA, areaB);
}

/**
 * Formats propagation text templates by substituting `{eventId}`.
 *
 * @param template Template string containing `{eventId}`.
 * @param eventId Resolved event identifier.
 * @returns Formatted string.
 */
export function formatPropagationTemplate(template: string, eventId: string): string {
  return template.replace(/{eventId}/g, eventId);
}

/**
 * Resolves the effective propagation delay for a rule, falling back to `DEFAULT_KNOWLEDGE_PROPAGATION_DELAY`.
 */
export function resolvePropagationDelay(delay: number | undefined): number {
  return delay !== undefined ? delay : DEFAULT_KNOWLEDGE_PROPAGATION_DELAY;
}

/**
 * Checks whether an NPC's components satisfy a rumor or knowledge propagation rule's area, faction, and tag filters.
 *
 * @param state Readonly `GameState`.
 * @param components NPC ECS component map.
 * @param rule Eligibility rule (`requireAreaProximity`, `eligibleFactions`, `eligibleTags`).
 * @param sourceAreaId Originating event area ID.
 * @param npcAreaId NPC's current area ID.
 * @returns True if the NPC is eligible to receive the propagated entry.
 */
export function isPropagationNpcEligible(
  state: Readonly<GameState>,
  components: Readonly<Record<string, Component>>,
  rule: PropagationEligibilityRule,
  sourceAreaId: string,
  npcAreaId: string
): boolean {
  if (!components[ComponentType.Memory]) return false;

  if (rule.requireAreaProximity && !areAreasConnected(state, sourceAreaId, npcAreaId)) {
    return false;
  }

  if (rule.eligibleFactions && rule.eligibleFactions.length > 0) {
    const faction = components[ComponentType.Faction] as FactionComponent | undefined;
    if (!faction || !rule.eligibleFactions.includes(faction.factionId)) return false;
  }

  if (rule.eligibleTags && rule.eligibleTags.length > 0) {
    const tagsComp = components[ComponentType.Tags] as TagsComponent | undefined;
    if (!tagsComp) return false;
    if (!rule.eligibleTags.every((tag) => tagsComp.tags.includes(tag))) return false;
  }

  return true;
}

/**
 * Checks whether a pending propagation item has been delivered to every campaign area containing `Memory` NPCs.
 *
 * @param state Readonly `GameState`.
 * @param deliveredAreas Area IDs already marked delivered.
 * @returns True when no undelivered area with `Memory` actors remains.
 */
export function isPropagationItemFullyDelivered(
  state: Readonly<GameState>,
  deliveredAreas: ReadonlyArray<string>
): boolean {
  const campaignAreaIds = Object.keys(state.campaign.areas);
  return campaignAreaIds.every((areaId) => {
    if (deliveredAreas.includes(areaId)) return true;

    if (areaId === state.currentAreaId) {
      for (const entityId of state.entities) {
        if (state.components.get(entityId)?.[ComponentType.Memory]) {
          return false;
        }
      }
      return true;
    }

    const areaData = state.areas.get(areaId);
    if (!areaData) return true;

    for (const entityId of areaData.entities) {
      if (areaData.components.get(entityId)?.[ComponentType.Memory]) {
        return false;
      }
    }
    return true;
  });
}

/**
 * Decrements `remainingDelay` by `1` (clamped at `0`) across pending propagation queue items.
 */
export function tickPendingPropagationDelays<T extends { readonly remainingDelay: number }>(
  items: ReadonlyArray<T>
): T[] {
  return items.map((item) => {
    if (item.remainingDelay > 0) {
      return {
        ...item,
        remainingDelay: item.remainingDelay - 1
      };
    }
    return item;
  });
}
