import { INVESTIGATION_STALL_THRESHOLD } from '../constants/investigation.constants.ts';
import { DEED_TAG } from '../constants/social.constants.ts';
import { addComponent, getComponent, isPlayerEntity } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { ComponentType, type KnowledgeItem, type MemoryComponent } from '../types/components.types.ts';
import {
  GameEventType,
  type AgreementExposedEvent,
  type ClueDiscoveredEvent,
  type GameEvent,
  type InvestigationCustomEvent,
  type SchemeMutatedAreaEvent
} from '../types/events.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { recordSecret } from './social/secrets_hooks.system.ts';

const SCHEME_CLUE_SECRET_SEVERITY = 70;

/** Extracted investigative lead produced by a registered or declarative event extractor. */
export interface InvestigationEventExtraction {
  readonly knowledgeKey?: string | undefined;
  readonly knowledgeItem?: KnowledgeItem | undefined;
  readonly implicateEntityIds?: ReadonlyArray<EntityId> | undefined;
  readonly exposedAgreementPair?: { readonly minionId: EntityId; readonly mastermindId: EntityId } | undefined;
  readonly message?: string | undefined;
  readonly recordSecretSeverity?: number | undefined;
}

/** Custom event-to-investigation extractor callback registered via {@link registerInvestigationEventExtractor}. */
export type InvestigationEventExtractor = (
  state: Readonly<GameState>,
  event: GameEvent
) => InvestigationEventExtraction | undefined;

const customInvestigationExtractors = new Map<string, Set<InvestigationEventExtractor>>();

/**
 * Registers an extensible event-to-investigation extractor for any `eventType` (built-in or custom)
 * without modifying `investigation.system.ts`. Returns an unregister callback.
 *
 * @param eventType Event `type` discriminator string.
 * @param extractor Extractor function returning investigative evidence or `undefined`.
 * @returns Cleanup function removing the extractor.
 */
export function registerInvestigationEventExtractor(
  eventType: string,
  extractor: InvestigationEventExtractor
): () => void {
  let set = customInvestigationExtractors.get(eventType);
  if (!set) {
    set = new Set<InvestigationEventExtractor>();
    customInvestigationExtractors.set(eventType, set);
  }
  set.add(extractor);
  return () => {
    set?.delete(extractor);
    if (set && set.size === 0) {
      customInvestigationExtractors.delete(eventType);
    }
  };
}

function readEventEntityField(event: GameEvent, fieldName: string): EntityId | undefined {
  const raw = (event as unknown as Readonly<Record<string, unknown>>)[fieldName];
  return typeof raw === 'number' && Number.isInteger(raw) ? (raw as EntityId) : undefined;
}

function formatInvestigationTemplate(template: string, event: GameEvent): string {
  const raw = event as unknown as Readonly<Record<string, unknown>>;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, key: string) => {
    const val = raw[key];
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      return String(val);
    }
    return '';
  });
}

/**
 * Processes investigation-related events across built-in investigative events (`ClueDiscovered`,
 * `SchemeMutatedArea`, `AgreementExposed`, `InvestigationRecorded`), dynamically registered
 * `registerInvestigationEventExtractor` hooks, and declarative `campaign.investigationRules`.
 */
export function processInvestigationEvents(state: GameState): GameState {
  let nextState = state;
  let investigationUpdated = false;

  const newKnownActors = new Set(nextState.investigation.knownActors);
  const newExposedAgreements = [...nextState.investigation.exposedAgreements];

  let newLastClueTurn = nextState.investigation.lastClueTurn ?? state.globalTurn;
  let newLastStallTriggerTurn = nextState.investigation.lastStallTriggerTurn;

  // Find player to update their MemoryComponent
  let playerId: EntityId | undefined;
  let playerMemory: MemoryComponent | undefined;
  for (const entityId of state.entities) {
    if (isPlayerEntity(state, entityId)) {
      playerId = entityId;
      playerMemory = getComponent(state, entityId, ComponentType.Memory) as MemoryComponent | undefined;
      break;
    }
  }

  const nextKnowledge = playerMemory?.knowledge ? { ...playerMemory.knowledge } : {};
  let knowledgeUpdated = false;

  const applyExtraction = (extraction: InvestigationEventExtraction): void => {
    if (extraction.knowledgeKey && extraction.knowledgeItem && !nextKnowledge[extraction.knowledgeKey]) {
      nextKnowledge[extraction.knowledgeKey] = extraction.knowledgeItem;
      knowledgeUpdated = true;
      investigationUpdated = true;
      newLastClueTurn = state.globalTurn;
      if (extraction.message) {
        nextState = addMessage(nextState, extraction.message, MessageLogCategory.System);
      }
    }
    if (
      extraction.exposedAgreementPair &&
      !newExposedAgreements.some(
        (pair) =>
          pair.minionId === extraction.exposedAgreementPair!.minionId &&
          pair.mastermindId === extraction.exposedAgreementPair!.mastermindId
      )
    ) {
      newExposedAgreements.push(extraction.exposedAgreementPair);
      investigationUpdated = true;
      newLastClueTurn = state.globalTurn;
    }
    for (const suspectId of extraction.implicateEntityIds ?? []) {
      if (!newKnownActors.has(suspectId)) {
        newKnownActors.add(suspectId);
        investigationUpdated = true;
        nextState = addMessage(
          nextState,
          `A new suspect has been added to your investigation board!`,
          MessageLogCategory.System
        );
      }
      if (extraction.recordSecretSeverity !== undefined && extraction.recordSecretSeverity > 0) {
        const suspectName = resolveEntityDisplayName(nextState, suspectId, 'the conspirator');
        const knowers: EntityId[] = [suspectId];
        if (playerId !== undefined) knowers.push(playerId);
        nextState = recordSecret(nextState, {
          subjectEntityId: suspectId,
          category: 'scheme',
          deedTags: [DEED_TAG.Conspiracy],
          severity: extraction.recordSecretSeverity,
          summary: `${suspectName} is implicated (${extraction.knowledgeKey ?? 'evidence'}).`,
          areaId: nextState.currentAreaId,
          knowerEntityIds: knowers
        }).state;
      }
    }
  };

  const declarativeRules = Object.values(state.campaign?.investigationRules ?? {});

  for (const event of state.events) {
    if (event.type === GameEventType.ClueDiscovered) {
      const clueEvent = event as ClueDiscoveredEvent;
      applyExtraction({
        knowledgeKey: clueEvent.clueId,
        knowledgeItem: {
          id: clueEvent.clueId,
          type: 'secret',
          description: `Clue: ${clueEvent.clueId}`,
          tags: []
        },
        ...(clueEvent.implicatesEntityId !== undefined
          ? {
              implicateEntityIds: [clueEvent.implicatesEntityId],
              recordSecretSeverity: SCHEME_CLUE_SECRET_SEVERITY
            }
          : {}),
        message: `Clue added to your investigation board!`
      });
    } else if (event.type === GameEventType.SchemeMutatedArea) {
      const mutateEvent = event as SchemeMutatedAreaEvent;
      const clueText = `Rumor: ${mutateEvent.areaId} is now ${mutateEvent.tagsAdded.join(', ')} (Fortification rating +${mutateEvent.budgetModifier})`;
      applyExtraction({
        knowledgeKey: clueText,
        knowledgeItem: {
          id: mutateEvent.areaId,
          type: 'rumor',
          description: clueText,
          tags: mutateEvent.tagsAdded
        },
        message: `Rumor added to board: ${mutateEvent.areaId} has changed!`
      });
    } else if (event.type === GameEventType.AgreementExposed) {
      const agreementEvent = event as AgreementExposedEvent;
      const key = `agreement:${agreementEvent.agreementId}`;
      applyExtraction({
        knowledgeKey: key,
        knowledgeItem: {
          id: agreementEvent.agreementId,
          type: 'secret',
          description: `Exposed agreement: ${agreementEvent.agreementId}`,
          tags: ['agreement']
        },
        ...(agreementEvent.partyEntityIds.length >= 2
          ? {
              exposedAgreementPair: {
                minionId: agreementEvent.partyEntityIds[0]!,
                mastermindId: agreementEvent.partyEntityIds[1]!
              }
            }
          : {}),
        implicateEntityIds: agreementEvent.partyEntityIds,
        message: `Agreement exposed: ${agreementEvent.agreementId}!`
      });
    } else if (event.type === GameEventType.InvestigationRecorded) {
      const customEvent = event as InvestigationCustomEvent;
      const key = `lead:${customEvent.ruleId}:${customEvent.sourceEventType}`;
      applyExtraction({
        knowledgeKey: key,
        knowledgeItem: {
          id: customEvent.ruleId,
          type: 'secret',
          description: customEvent.summary ?? `Lead recorded (${customEvent.ruleId})`,
          tags: [customEvent.sourceEventType]
        },
        ...(customEvent.subjectEntityId !== undefined ? { implicateEntityIds: [customEvent.subjectEntityId] } : {}),
        message: customEvent.summary ?? `New lead added to your investigation board!`
      });
    }

    // Registered custom extractors for this event type
    const registeredSet = customInvestigationExtractors.get(event.type);
    if (registeredSet) {
      for (const extractor of registeredSet) {
        const extracted = extractor(nextState, event);
        if (extracted) {
          applyExtraction(extracted);
        }
      }
    }

    // Declarative campaign.investigationRules matching this event type
    for (const rule of declarativeRules) {
      if (rule.eventType !== event.type) continue;
      const key =
        (rule.knowledgeIdTemplate ? formatInvestigationTemplate(rule.knowledgeIdTemplate, event) : '') || rule.id;
      const description = rule.descriptionTemplate
        ? formatInvestigationTemplate(rule.descriptionTemplate, event)
        : `${rule.summaryPrefix} ${rule.eventType}`;
      const implicatedId = rule.implicateField ? readEventEntityField(event, rule.implicateField) : undefined;
      applyExtraction({
        knowledgeKey: key,
        knowledgeItem: {
          id: key,
          type: rule.knowledgeType,
          description,
          tags: rule.tags ?? []
        },
        ...(implicatedId !== undefined ? { implicateEntityIds: [implicatedId] } : {}),
        ...(rule.recordSecret === true
          ? { recordSecretSeverity: rule.secretSeverity ?? SCHEME_CLUE_SECRET_SEVERITY }
          : {}),
        message: `Investigation updated: ${description}`
      });
    }
  }

  if (knowledgeUpdated && playerId !== undefined && playerMemory) {
    nextState = addComponent(nextState, playerId, {
      ...playerMemory,
      knowledge: nextKnowledge
    });
  }

  // Stall Detector Logic
  const turnsSinceLastClue = state.globalTurn - newLastClueTurn;
  const turnsSinceLastStallEvent =
    newLastStallTriggerTurn !== undefined ? state.globalTurn - newLastStallTriggerTurn : Infinity;

  if (
    turnsSinceLastClue >= INVESTIGATION_STALL_THRESHOLD &&
    turnsSinceLastStallEvent >= INVESTIGATION_STALL_THRESHOLD
  ) {
    nextState = {
      ...nextState,
      events: [
        ...nextState.events,
        {
          type: GameEventType.InvestigationStalled,
          turnsStalled: turnsSinceLastClue
        }
      ]
    };
    newLastStallTriggerTurn = state.globalTurn;
    investigationUpdated = true;
  }

  if (investigationUpdated) {
    nextState = {
      ...nextState,
      investigation: {
        knownActors: Array.from(newKnownActors),
        exposedAgreements: newExposedAgreements,
        lastClueTurn: newLastClueTurn,
        lastStallTriggerTurn: newLastStallTriggerTurn
      }
    };
  }

  return nextState;
}
