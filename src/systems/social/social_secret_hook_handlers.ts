/**
 * @file Self-contained polymorphic secret & hook action handlers for Tier 1 social actions (`M254e.1`).
 * Split from `social_action_handlers.ts` to keep each handler module focused and under the line-length guideline.
 */

import { ThoughtSlot } from '../../constants/personality.constants.ts';
import {
  DEED_OPINION_DECAY_PER_DAY,
  DEED_OPINION_DURATION_TURNS,
  DEED_TAG,
  HOOK_STRONG_CALL_IN_MARKUP_DELTA,
  HOOK_WEAK_CALL_IN_MARKUP_DELTA,
  OPINION_MOD_SECRET_EXPOSED_ID,
  OPINION_MOD_SECRET_EXPOSED_VALUE
} from '../../constants/social.constants.ts';
import { addComponent, getComponent, removeComponent } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import {
  type AgreementComponent,
  ComponentType,
  type FactionComponent,
  type MemoryComponent
} from '../../types/components.types.ts';
import { GameEventType, type ClueDiscoveredEvent, type GameEvent } from '../../types/events.types.ts';
import type { EntityId, GameState, HookRecord, SecretRecord } from '../../types/game-state.types.ts';
import type { SocialSecretHookAction } from '../../utils/social_action_profiles.ts';
import { clampSessionMarkup } from '../../utils/trade.ts';
import { linkAliasBountiesToTrueActor } from '../crime.system.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { addTimedThought, resolveConfiguredThought } from '../psychology/thoughts.system.ts';
import { evaluateWitnessedDeed } from '../reputation.system.ts';
import {
  addSecretKnower,
  consumeHook,
  grantHook,
  markSecretExposed,
  recordSecret,
  resolveHookStrengthForSecret
} from './secrets_hooks.system.ts';
import { formatDiegeticLeverageOptionLabel, SECRET_CATEGORY_HANDLERS } from './social_action_handlers.ts';
import { addOpinionModifier } from './social_graph.system.ts';

const SCHEME_CONFESSION_SECRET_SEVERITY = 80;

/** Execution context for `SecretHookActionHandler.execute`. */
export interface SecretHookExecuteContext {
  readonly state: GameState;
  readonly initiatorId: EntityId;
  readonly targetId: EntityId;
  readonly actionSucceeded: boolean;
  readonly chosenSecret?: SecretRecord | undefined;
  readonly chosenHook?: HookRecord | undefined;
}

/** Outcome returned by `SecretHookActionHandler.execute`. */
export interface SecretHookExecuteResult {
  readonly state: GameState;
  readonly extraEvents: ReadonlyArray<GameEvent>;
  readonly specialReplyNote: string;
}

/** Self-contained strategy unit for secret & hook social actions. */
export interface SecretHookActionHandler {
  readonly allowsInlineHookBoost: boolean;
  readonly formatHubOptionLabel: (defaultName: string, topHook: HookRecord | undefined) => string;
  readonly execute: (ctx: SecretHookExecuteContext) => SecretHookExecuteResult;
}

/** Exhaustive polymorphic registry keyed by `SocialSecretHookAction`. */
export const SECRET_HOOK_ACTION_HANDLERS: Readonly<Record<SocialSecretHookAction, SecretHookActionHandler>> = {
  confront_secret: {
    allowsInlineHookBoost: true,
    formatHubOptionLabel: (defaultName) => defaultName,
    execute: ({ state, initiatorId, targetId, actionSucceeded, chosenSecret }) => {
      if (!actionSucceeded || !chosenSecret) {
        return { state, extraEvents: [], specialReplyNote: '' };
      }
      const strength = resolveHookStrengthForSecret(chosenSecret.severity);
      const granted = grantHook(state, {
        holderEntityId: initiatorId,
        targetEntityId: targetId,
        strength,
        origin: 'blackmail',
        sourceSecretId: chosenSecret.secretId,
        label: `Blackmail: ${chosenSecret.summary}`,
        applyRelationalAxes: true
      });
      return { state: granted.state, extraEvents: [], specialReplyNote: '' };
    }
  },
  expose_secret: {
    allowsInlineHookBoost: true,
    formatHubOptionLabel: (defaultName) => defaultName,
    execute: ({ state, initiatorId, targetId, chosenSecret }) => {
      if (!chosenSecret) {
        return { state, extraEvents: [], specialReplyNote: '' };
      }
      let nextState = markSecretExposed(state, chosenSecret.secretId, initiatorId).state;
      if (chosenSecret.linkedAliasId) {
        nextState = linkAliasBountiesToTrueActor(nextState, chosenSecret.linkedAliasId, targetId);
      }
      const initiatorName = resolveEntityDisplayName(nextState, initiatorId, 'someone');
      nextState = addOpinionModifier(nextState, targetId, initiatorId, {
        modifierId: OPINION_MOD_SECRET_EXPOSED_ID,
        label: 'Exposed my secret',
        value: OPINION_MOD_SECRET_EXPOSED_VALUE,
        decayPerDay: DEED_OPINION_DECAY_PER_DAY,
        durationTurns: DEED_OPINION_DURATION_TURNS,
        maxStacks: 2,
        sourceTags: ['secret_exposed']
      });
      const exposedThought = resolveConfiguredThought(
        nextState.campaign,
        ThoughtSlot.SecretExposed,
        `${initiatorName} publicly exposed my secret`,
        { relatedEntityId: initiatorId }
      );
      nextState = addTimedThought(nextState, targetId, exposedThought);

      const accompliceFaction =
        chosenSecret.accompliceEntityId !== undefined
          ? (
              getComponent(nextState, chosenSecret.accompliceEntityId, ComponentType.Faction) as
                FactionComponent | undefined
            )?.factionId
          : undefined;
      const subjectFaction = (getComponent(nextState, targetId, ComponentType.Faction) as FactionComponent | undefined)
        ?.factionId;
      const categoryHandler = SECRET_CATEGORY_HANDLERS[chosenSecret.category];
      const scandalTargetFaction = categoryHandler.resolveScandalTargetFaction(subjectFaction, accompliceFaction);

      nextState = evaluateWitnessedDeed(nextState, {
        actorId: targetId,
        ...(chosenSecret.accompliceEntityId !== undefined ? { targetEntityId: chosenSecret.accompliceEntityId } : {}),
        ...(scandalTargetFaction !== undefined ? { targetFactionId: scandalTargetFaction } : {}),
        deedTags: chosenSecret.deedTags,
        severity: chosenSecret.severity,
        polarity: 'negative',
        requireLoSWitnesses: true,
        excludeTargetFromWitnesses: categoryHandler.excludeTargetFromWitnesses,
        skipInternalDeedChecks: true,
        skipStandingPenalty: false,
        skipWitnessCrimeGrudge: true,
        createSecretIfUnexposed: false
      }).state;

      nextState = categoryHandler.applyPostExposeFallout(nextState, {
        initiatorId,
        targetId,
        chosenSecret
      });

      return { state: nextState, extraEvents: [], specialReplyNote: '' };
    }
  },
  call_in_hook: {
    allowsInlineHookBoost: false,
    formatHubOptionLabel: (defaultName, topHook) =>
      topHook !== undefined ? formatDiegeticLeverageOptionLabel(topHook.origin) : defaultName,
    execute: ({ state, initiatorId, targetId, chosenHook }) => {
      if (!chosenHook) {
        return { state, extraEvents: [], specialReplyNote: '' };
      }
      let nextState = consumeHook(state, chosenHook.hookId).state;
      const extraEvents: GameEvent[] = [];
      let specialReplyNote = '';

      // Consumer A: Scheme Minion Confession (`AgreementComponent`)
      const agreement = getComponent(nextState, targetId, ComponentType.Agreement) as AgreementComponent | undefined;
      if (agreement) {
        nextState = removeComponent(nextState, targetId, ComponentType.Agreement);
        const alreadyExposed = nextState.investigation.exposedAgreements.some(
          (entry) => entry.minionId === targetId && entry.mastermindId === agreement.mastermindId
        );
        const nextKnownActors = nextState.investigation.knownActors.includes(agreement.mastermindId)
          ? nextState.investigation.knownActors
          : [...nextState.investigation.knownActors, agreement.mastermindId];
        nextState = {
          ...nextState,
          investigation: {
            ...nextState.investigation,
            knownActors: nextKnownActors,
            exposedAgreements: alreadyExposed
              ? nextState.investigation.exposedAgreements
              : [
                  ...nextState.investigation.exposedAgreements,
                  { minionId: targetId, mastermindId: agreement.mastermindId }
                ]
          }
        };
        const mastermindName = resolveEntityDisplayName(nextState, agreement.mastermindId, 'their mastermind');
        const minionName = resolveEntityDisplayName(nextState, targetId, 'They');
        nextState = recordSecret(nextState, {
          subjectEntityId: agreement.mastermindId,
          accompliceEntityId: targetId,
          category: 'scheme',
          deedTags: [DEED_TAG.Conspiracy],
          severity: SCHEME_CONFESSION_SECRET_SEVERITY,
          summary: `${minionName} confessed to conspiring with ${mastermindName}.`,
          areaId: nextState.currentAreaId,
          knowerEntityIds: [initiatorId, targetId, agreement.mastermindId]
        }).state;
        const clueEvent: ClueDiscoveredEvent = {
          type: GameEventType.ClueDiscovered,
          clueId: `confession_${agreement.agreementId}`,
          sourceEntityId: targetId,
          implicatesEntityId: agreement.mastermindId
        };
        extraEvents.push(clueEvent);
        nextState = {
          ...nextState,
          events: [...nextState.events, clueEvent]
        };
        specialReplyNote = `${minionName} breaks under your leverage and confesses their secret pact with ${mastermindName}!`;
        nextState = addMessage(nextState, specialReplyNote, MessageLogCategory.System);
      }

      // Consumer B: Merchant Discount, Annoyance Reset & Secret Rumor Extraction
      const npcMemory = getComponent(nextState, targetId, ComponentType.Memory) as MemoryComponent | undefined;
      if (npcMemory) {
        const markupDelta =
          chosenHook.strength === 'strong' ? HOOK_STRONG_CALL_IN_MARKUP_DELTA : HOOK_WEAK_CALL_IN_MARKUP_DELTA;
        const currentMod = npcMemory.sessionMarkupModifier ?? 0;
        nextState = addComponent(nextState, targetId, {
          ...npcMemory,
          sessionMarkupModifier: clampSessionMarkup(Math.min(currentMod, currentMod + markupDelta)),
          annoyedDuration: 0
        });

        const secretRumor = (npcMemory.rumorPool ?? []).find((r) => {
          if (!r.secretId) return false;
          const sec = nextState.socialSecrets?.[r.secretId];
          return sec !== undefined && !sec.exposed && !sec.knowerEntityIds.includes(initiatorId);
        });
        if (secretRumor && secretRumor.secretId) {
          nextState = addSecretKnower(nextState, secretRumor.secretId, initiatorId).state;
          const initMem = getComponent(nextState, initiatorId, ComponentType.Memory) as MemoryComponent | undefined;
          if (initMem && !initMem.knowledge[secretRumor.id]) {
            nextState = addComponent(nextState, initiatorId, {
              ...initMem,
              knowledge: {
                ...initMem.knowledge,
                [secretRumor.id]: {
                  id: secretRumor.id,
                  type: 'rumor',
                  description: secretRumor.text,
                  tags: [...(secretRumor.deedTags ?? [])]
                }
              }
            });
          }
        }
      }

      return { state: nextState, extraEvents, specialReplyNote };
    }
  }
};
