import type { GameState, EntityId } from '../../types/game-state.types.ts';
import { UIMode } from '../../types/game-state.types.ts';
import type { GameEvent } from '../../types/events.types.ts';
import { GameEventType } from '../../types/events.types.ts';
import type { ConsequenceAction } from '../../types/trigger.types.ts';
import { ComponentType } from '../../types/components.types.ts';
import type { MemoryComponent, FactionComponent } from '../../types/components.types.ts';
import type { ApplyIntentTarget } from '../../types/intents/interaction.intents.ts';
import { getComponent, addComponent, getPlayerEntityId } from '../../core/ecs/ecs_core.ts';
import { rng } from '../../core/rng.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import { resolveDialogueTree, startDialogue } from '../dialogue.system.ts';
import {
  getActiveBountiesForActor,
  getEffectiveActorBountiesForGuard,
  inspectActorForContraband,
  resolveGuardBountySettlement,
  resolveJurisdictionLawProfile
} from '../crime.system.ts';
import { addEntityCurrency, formatCurrency, resolveCurrencyConfig, toBaseUnits } from '../currency.system.ts';
import { assignSettlementRole, claimSettlementTreasury, toggleSettlementPolicy } from '../labor/settlement.system.ts';
import { addMessage, executeSay, MessageLogCategory } from '../message.system.ts';
import { executeCivicShiftOrPerformance } from '../procedural-quest.system.ts';
import { transferKnowledge } from '../knowledge.system.ts';
import {
  assignCompanionCommandTarget,
  beginCompanionTargetSelection,
  isPlayerControlledCompanion,
  setCompanionStance
} from '../companion_commands.system.ts';
import { reconcileGrudgeIfForgiven } from '../social/opinion_calculator.ts';
import { composeProceduralDialogueLine } from '../social/procedural_dialogue.ts';
import { executeSocialAction } from '../social/social_action_executor.ts';
import { adjustDirectedSocialAxis, getDirectedSocialAxes } from '../social/social_graph.system.ts';
import { evaluateWitnessedDeed } from '../reputation.system.ts';
import { performClergyAtonementRite } from '../religion/clergy_rites.ts';
import {
  answerDeceasedCorpseQuestion,
  resolveDeceasedResurrectionNegotiation
} from '../social/deceased_soul_dialogue.ts';

const D20_MIN_ROLL = 1;
const D20_MAX_ROLL = 20;

function getTargetMemory(
  state: GameState,
  consequence: { readonly _npcEntityId?: EntityId | undefined; readonly entityId?: EntityId | undefined }
): { readonly ownerId: EntityId; readonly memory: MemoryComponent } | null {
  const ownerId = consequence._npcEntityId ?? consequence.entityId;
  if (ownerId === undefined) return null;
  const memory = getComponent(state, ownerId, ComponentType.Memory) as MemoryComponent | undefined;
  return memory ? { ownerId, memory } : null;
}

function resolveConsequenceTargetEntityId(event: GameEvent, targetId?: string): EntityId | undefined {
  if (targetId === 'event.entityId' && 'entityId' in event) {
    return (event as unknown as { entityId: EntityId }).entityId;
  }
  if (targetId) return parseInt(targetId, 10) as EntityId;
  if (event.type === GameEventType.ReactionResolved) {
    const targetPayload = (event as unknown as { target?: ApplyIntentTarget }).target;
    if (targetPayload?.type === 'entity') return targetPayload.entityId;
  }
  return undefined;
}

/**
 * Consequence appliers specific to NPCs, social interactions, and memory.
 */
export const socialConsequences = {
  modify_standing: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'modify_standing' }>
  ): GameState => {
    const { amount, factionId } = consequence;
    if (!factionId || !amount) return state;
    const target = getTargetMemory(state, consequence);
    if (!target) return state;
    const newStanding = (target.memory.factionStandings[factionId] ?? 0) + amount;
    return addComponent(state, target.ownerId, {
      ...target.memory,
      factionStandings: { ...target.memory.factionStandings, [factionId]: newStanding }
    });
  },

  set_fact: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'set_fact' }>
  ): GameState => {
    const target = getTargetMemory(state, consequence);
    if (!target || target.memory.facts.includes(consequence.target)) return state;
    return addComponent(state, target.ownerId, {
      ...target.memory,
      facts: [...target.memory.facts, consequence.target]
    });
  },

  change_faction: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'change_faction' }>
  ): GameState => {
    const eId = resolveConsequenceTargetEntityId(event, consequence.targetId);
    if (eId === undefined || Number.isNaN(eId)) return state;
    const faction = getComponent(state, eId, ComponentType.Faction) as FactionComponent | undefined;
    return faction ? addComponent(state, eId, { ...faction, factionId: consequence.factionId }) : state;
  },

  record_interaction: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'record_interaction' }>
  ): GameState => {
    const target = getTargetMemory(state, consequence);
    if (!target) return state;
    const { ownerId, memory } = target;
    const kind = consequence.interactionType;
    return addComponent(state, ownerId, {
      ...memory,
      timesTalked: kind === 'talk' ? (memory.timesTalked ?? 0) + 1 : memory.timesTalked,
      timesTraded: kind === 'trade' ? (memory.timesTraded ?? 0) + 1 : memory.timesTraded,
      timesIntimidated: kind === 'intimidate' ? (memory.timesIntimidated ?? 0) + 1 : memory.timesIntimidated,
      timesHelped: kind === 'help' ? (memory.timesHelped ?? 0) + 1 : memory.timesHelped,
      timesBetrayed: kind === 'betray' ? (memory.timesBetrayed ?? 0) + 1 : memory.timesBetrayed
    });
  },

  set_patience: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'set_patience' }>
  ): GameState => {
    const target = getTargetMemory(state, consequence);
    return target
      ? addComponent(state, target.ownerId, { ...target.memory, patienceThreshold: consequence.value })
      : state;
  },

  modify_knowledge: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'modify_knowledge' }>
  ): GameState => {
    const target = getTargetMemory(state, consequence);
    if (!target) return state;
    const nextKnowledge = { ...(target.memory.knowledge ?? {}) };
    if (consequence.action === 'add' && consequence.knowledgeType && consequence.description) {
      nextKnowledge[consequence.knowledgeId] = {
        id: consequence.knowledgeId,
        type: consequence.knowledgeType,
        description: consequence.description,
        tags: consequence.tags ?? []
      };
    } else if (consequence.action === 'remove') {
      delete nextKnowledge[consequence.knowledgeId];
    }
    return addComponent(state, target.ownerId, { ...target.memory, knowledge: nextKnowledge });
  },

  set_social_state: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'set_social_state' }>
  ): GameState => {
    const target = getTargetMemory(state, consequence);
    if (!target) return state;
    const { ownerId, memory } = target;
    return addComponent(state, ownerId, {
      ...memory,
      annoyedDuration: consequence.state === 'annoyed' ? consequence.duration : memory.annoyedDuration,
      gratefulDuration: consequence.state === 'grateful' ? consequence.duration : memory.gratefulDuration
    });
  },

  transfer_knowledge: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'transfer_knowledge' }>
  ): GameState => {
    const npcId = consequence._npcEntityId ?? consequence.entityId;
    const playerId = consequence._playerEntityId;
    if (npcId === undefined || playerId === undefined) return state;
    const npcMemory = getComponent(state, npcId, ComponentType.Memory) as MemoryComponent | undefined;
    const item = npcMemory?.knowledge?.[consequence.knowledgeId];
    if (!item) return state;

    let nextState = transferKnowledge(state, npcId, playerId, consequence.knowledgeId);
    if (!consequence.addToInvestigationBoard) return nextState;

    const clueText = `${item.type}: ${item.description}`;
    const playerMemory = getComponent(nextState, playerId, ComponentType.Memory) as MemoryComponent | undefined;
    if (playerMemory && !playerMemory.knowledge?.[clueText]) {
      const nextKnowledge = {
        ...(playerMemory.knowledge ?? {}),
        [clueText]: { id: item.id, type: item.type, description: item.description, tags: item.tags }
      };
      nextState = addComponent(nextState, playerId, { ...playerMemory, knowledge: nextKnowledge });
    }
    return nextState;
  },

  modify_relationship_axis: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'modify_relationship_axis' }>,
    apply: (state: GameState, event: GameEvent, consequence: ConsequenceAction) => GameState
  ): GameState => {
    const eId = consequence._npcEntityId ?? resolveConsequenceTargetEntityId(event, consequence.targetId);
    if (eId === undefined || Number.isNaN(eId)) return state;
    const subjectId = consequence._playerEntityId ?? consequence.entityId ?? getPlayerEntityId(state);
    if (subjectId === undefined) return state;

    let nextState = adjustDirectedSocialAxis(state, eId, subjectId, consequence.axis, consequence.amount);
    if (consequence.amount > 0) {
      nextState = reconcileGrudgeIfForgiven(nextState, eId, subjectId);
    }

    const newValue = getDirectedSocialAxes(nextState, eId, subjectId)[consequence.axis] ?? 0;

    for (const threshold of nextState.campaign.relationshipThresholds ?? []) {
      if (threshold.axis !== consequence.axis) continue;
      const met =
        (threshold.operator === '>=' && newValue >= threshold.value) ||
        (threshold.operator === '<=' && newValue <= threshold.value) ||
        (threshold.operator === '==' && newValue === threshold.value);
      if (met) {
        nextState = apply(nextState, event, {
          ...threshold.consequence,
          _npcEntityId: eId,
          _playerEntityId: subjectId,
          targetId: eId.toString()
        } as ConsequenceAction);
      }
    }
    return nextState;
  },

  force_say: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'force_say' }>
  ): GameState => {
    const eId = resolveConsequenceTargetEntityId(event, consequence.targetId);
    if (eId === undefined || Number.isNaN(eId)) return state;
    const sayResult = executeSay(state, eId, consequence.message);
    return { ...sayResult.state, events: [...sayResult.state.events, sayResult.event] };
  },

  set_companion_stance: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'set_companion_stance' }>
  ): GameState => {
    const parsedTargetId =
      consequence.targetId !== undefined ? (parseInt(consequence.targetId, 10) as EntityId) : undefined;
    const companionId =
      parsedTargetId !== undefined && !Number.isNaN(parsedTargetId)
        ? parsedTargetId
        : (consequence._npcEntityId ?? consequence.entityId);
    return companionId !== undefined ? setCompanionStance(state, companionId, consequence.stance) : state;
  },

  order_companion_target: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'order_companion_target' }>
  ): GameState => {
    const controllerId = consequence._playerEntityId ?? getPlayerEntityId(state);
    if (controllerId === undefined) return state;

    const parsedId = consequence.targetId !== undefined ? (parseInt(consequence.targetId, 10) as EntityId) : undefined;
    if (parsedId !== undefined && !Number.isNaN(parsedId)) {
      if (isPlayerControlledCompanion(state, controllerId, parsedId)) {
        return beginCompanionTargetSelection(state, controllerId, parsedId);
      }
      return assignCompanionCommandTarget(state, controllerId, parsedId).state;
    }

    const npcId = consequence._npcEntityId;
    const specificId =
      npcId !== undefined && isPlayerControlledCompanion(state, controllerId, npcId) ? npcId : undefined;
    return beginCompanionTargetSelection(state, controllerId, specificId);
  },

  modify_currency: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'modify_currency' }>
  ): GameState => {
    const resolvedTarget =
      consequence.targetId !== undefined
        ? resolveConsequenceTargetEntityId(event, consequence.targetId)
        : (consequence._playerEntityId ?? getPlayerEntityId(state));
    if (resolvedTarget === undefined || Number.isNaN(resolvedTarget)) return state;

    const cfg = resolveCurrencyConfig(state);
    const denomId = consequence.denominationId ?? cfg.defaultValueDenominationId ?? cfg.baseUnitId;
    const deltaUnits = toBaseUnits(consequence.amount, denomId, cfg);
    const result = addEntityCurrency(state, resolvedTarget, deltaUnits);
    if (!result.success) return state;

    const absFormatted = formatCurrency(Math.abs(deltaUnits), cfg);
    return addMessage(
      result.state,
      deltaUnits >= 0 ? `Received ${absFormatted}.` : `Paid ${absFormatted}.`,
      MessageLogCategory.System
    );
  },

  set_attitude: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'set_attitude' }>
  ): GameState => {
    const npcId =
      consequence._npcEntityId ?? resolveConsequenceTargetEntityId(event, consequence.targetId) ?? consequence.entityId;
    if (npcId === undefined || Number.isNaN(npcId)) return state;
    return addComponent(state, npcId, {
      type: ComponentType.Attitude,
      attitude: consequence.attitude
    });
  },

  modify_session_markup: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'modify_session_markup' }>
  ): GameState => {
    const npcId =
      consequence._npcEntityId ?? resolveConsequenceTargetEntityId(event, consequence.targetId) ?? consequence.entityId;
    if (npcId === undefined || Number.isNaN(npcId)) return state;
    const memory = getComponent(state, npcId, ComponentType.Memory) as MemoryComponent | undefined;
    if (!memory) return state;
    const current = memory.sessionMarkupModifier ?? 0;
    const nextMod = Math.max(-0.5, Math.min(1.0, current + consequence.delta));
    return addComponent(state, npcId, {
      ...memory,
      sessionMarkupModifier: nextMod
    });
  },

  skill_check: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'skill_check' }>,
    apply: (state: GameState, event: GameEvent, consequence: ConsequenceAction) => GameState
  ): GameState => {
    const actorId = consequence._playerEntityId ?? consequence.entityId ?? getPlayerEntityId(state);
    if (actorId === undefined) return state;

    const rulesetResult = getActiveRuleset(state).evaluateDialogueSkillCheck?.(
      state,
      actorId,
      consequence._npcEntityId,
      consequence.skillId,
      consequence.dc
    );
    const checkResult =
      rulesetResult ??
      (() => {
        const roll = rng.getUniformInt(D20_MIN_ROLL, D20_MAX_ROLL);
        const total = roll;
        const success = total >= consequence.dc;
        const breakdown = `[${consequence.skillId}: d20(${roll}) = ${total} vs DC ${consequence.dc} -> ${success ? 'SUCCESS' : 'FAILURE'}]`;
        return {
          state: addMessage(state, breakdown, MessageLogCategory.System),
          success,
          rollTotal: total,
          dc: consequence.dc,
          margin: total - consequence.dc,
          breakdown
        };
      })();

    let nextState = checkResult.state;
    const branchList = checkResult.success ? consequence.successConsequences : consequence.failureConsequences;
    if (branchList && branchList.length > 0) {
      for (const nested of branchList) {
        const evalNested = {
          ...nested,
          ...(consequence._npcEntityId !== undefined ? { _npcEntityId: consequence._npcEntityId } : {}),
          _playerEntityId: actorId
        } as unknown as ConsequenceAction;
        nextState = apply(nextState, event, evalNested);
      }
    }

    const nextNodeId = checkResult.success ? consequence.onSuccessNodeId : consequence.onFailureNodeId;
    if (nextNodeId !== undefined && nextState.activeDialogue) {
      const tree = resolveDialogueTree(
        nextState,
        nextState.activeDialogue.treeId,
        nextState.activeDialogue.npcEntityId
      );
      const targetNode = tree?.nodes[nextNodeId];
      nextState = {
        ...nextState,
        activeDialogue: {
          ...nextState.activeDialogue,
          currentNodeId: nextNodeId,
          textOverride: targetNode ? `${checkResult.breakdown}\n\n${targetNode.text}` : checkResult.breakdown
        }
      };
    }

    return nextState;
  },

  execute_social_action: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'execute_social_action' }>
  ): GameState => {
    const initiatorId = consequence._playerEntityId ?? consequence.entityId ?? getPlayerEntityId(state);
    const targetId =
      consequence._npcEntityId ??
      resolveConsequenceTargetEntityId(event, consequence.targetId) ??
      state.activeDialogue?.npcEntityId;
    if (initiatorId === undefined || targetId === undefined || Number.isNaN(targetId)) {
      return state;
    }
    const res = executeSocialAction(state, initiatorId, targetId, consequence.actionId, {
      ...(consequence.giftItemId !== undefined
        ? { giftItemEntityId: consequence.giftItemId as EntityId, giftItemId: consequence.giftItemId }
        : {}),
      ...(consequence.secretId !== undefined ? { secretId: consequence.secretId } : {}),
      ...(consequence.useHookId !== undefined ? { useHookId: consequence.useHookId } : {})
    });
    return res.state;
  },

  evaluate_deed: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'evaluate_deed' }>
  ): GameState => {
    const actorId = consequence._playerEntityId ?? consequence.entityId ?? getPlayerEntityId(state);
    if (actorId === undefined) return state;

    const targetEntityId =
      consequence.targetId !== undefined
        ? resolveConsequenceTargetEntityId(event, consequence.targetId)
        : consequence._npcEntityId;

    return evaluateWitnessedDeed(state, {
      actorId,
      ...(targetEntityId !== undefined && !Number.isNaN(targetEntityId) ? { targetEntityId } : {}),
      deedTags: consequence.deedTags,
      severity: consequence.severity,
      polarity: consequence.polarity ?? 'negative',
      requireLoSWitnesses: consequence.requireLoSWitnesses,
      ...(consequence.createSecretIfUnexposed !== undefined
        ? { createSecretIfUnexposed: consequence.createSecretIfUnexposed }
        : {}),
      ...(consequence.summary !== undefined ? { secretSummary: consequence.summary } : {})
    }).state;
  },

  resolve_bounty: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'resolve_bounty' }>
  ): GameState => {
    const actorId = consequence._playerEntityId ?? consequence.entityId ?? getPlayerEntityId(state);
    const guardId = consequence._npcEntityId ?? state.activeDialogue?.npcEntityId;
    if (actorId === undefined || guardId === undefined) return state;

    const jurisdictionId =
      consequence.jurisdictionId ??
      getEffectiveActorBountiesForGuard(state, actorId, guardId)[0]?.jurisdictionId ??
      getActiveBountiesForActor(state, actorId)[0]?.jurisdictionId;
    if (!jurisdictionId) return state;

    const res = resolveGuardBountySettlement(state, actorId, guardId, jurisdictionId, consequence.mode);
    const nextState = res.state;
    if (!nextState.activeDialogue) return nextState;

    if (res.turnedHostile) {
      return {
        ...nextState,
        uiMode: UIMode.Game,
        activeDialogue: undefined
      };
    }

    if (res.success) {
      const category =
        consequence.mode === 'pay_fine'
          ? 'guard_bounty_settled_fine'
          : consequence.mode === 'bribe'
            ? 'guard_bounty_settled_bribe'
            : 'guard_bounty_settled_jail';
      const reply = composeProceduralDialogueLine(nextState, guardId, actorId, category);
      const tree = resolveDialogueTree(nextState, nextState.activeDialogue.treeId, guardId);
      const returnNodeId = tree?.startNodeId ?? nextState.activeDialogue.currentNodeId;
      return {
        ...nextState,
        activeDialogue: {
          ...nextState.activeDialogue,
          currentNodeId: returnNodeId,
          textOverride: reply.text
        }
      };
    }

    if (consequence.mode === 'bribe' && res.reason !== 'Insufficient funds to offer a bribe.') {
      const reply = composeProceduralDialogueLine(nextState, guardId, actorId, 'guard_bounty_bribe_rejected');
      return {
        ...nextState,
        activeDialogue: {
          ...nextState.activeDialogue,
          textOverride: reply.text
        }
      };
    }

    return {
      ...nextState,
      activeDialogue: {
        ...nextState.activeDialogue,
        ...(res.reason ? { textOverride: res.reason } : {})
      }
    };
  },

  inspect_contraband: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'inspect_contraband' }>
  ): GameState => {
    const actorId = consequence._playerEntityId ?? getPlayerEntityId(state);
    const inspectorId = consequence._npcEntityId ?? state.activeDialogue?.npcEntityId;
    if (actorId === undefined) return state;

    const lawProfile = consequence.jurisdictionId
      ? state.campaign.lawProfiles[consequence.jurisdictionId]
      : resolveJurisdictionLawProfile(state, undefined, state.currentAreaId);
    const res = inspectActorForContraband(state, actorId, inspectorId, lawProfile, {
      confiscate: consequence.confiscate,
      allowConcealmentCheck: consequence.allowConcealmentCheck
    });
    const nextState = res.state;
    if (!nextState.activeDialogue) return nextState;

    const targetNodeId = res.foundCount > 0 ? consequence.onCaughtNodeId : consequence.onCleanNodeId;
    const dialogueTree = nextState.campaign.dialogues[nextState.activeDialogue.treeId];
    const resolvedNodeId =
      targetNodeId !== undefined && dialogueTree?.nodes[targetNodeId] !== undefined
        ? targetNodeId
        : nextState.activeDialogue.currentNodeId;

    const textOverride =
      res.foundCount > 0
        ? `Contraband detected! ${res.confiscatedCount > 0 ? `${res.confiscatedCount} item(s) seized and fined.` : 'A warrant has been logged.'}`
        : res.evadedBySkillCheck
          ? 'Your sleight of hand keeps the contraband out of sight. Move along.'
          : 'Your packs appear clean. Move along.';
    return {
      ...nextState,
      activeDialogue: {
        ...nextState.activeDialogue,
        currentNodeId: resolvedNodeId,
        ...(resolvedNodeId === nextState.activeDialogue.currentNodeId ? { textOverride } : {})
      }
    };
  },

  perform_atonement: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'perform_atonement' }>
  ): GameState => {
    const penitentId =
      (consequence.targetId !== undefined
        ? resolveConsequenceTargetEntityId(event, consequence.targetId)
        : undefined) ??
      consequence._playerEntityId ??
      consequence.entityId ??
      getPlayerEntityId(state);
    const clergyId = consequence._npcEntityId ?? state.activeDialogue?.npcEntityId;
    if (penitentId === undefined || clergyId === undefined) {
      return state;
    }

    const res = performClergyAtonementRite(state, clergyId, penitentId);
    const nextState = res.state;
    if (!nextState.activeDialogue) {
      return nextState;
    }

    const tree = resolveDialogueTree(nextState, nextState.activeDialogue.treeId, clergyId);
    const returnNodeId = res.success
      ? (tree?.startNodeId ?? nextState.activeDialogue.currentNodeId)
      : nextState.activeDialogue.currentNodeId;
    return {
      ...nextState,
      activeDialogue: {
        ...nextState.activeDialogue,
        currentNodeId: returnNodeId,
        textOverride: res.message
      }
    };
  },

  open_dialogue: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'open_dialogue' }>
  ): GameState => {
    const targetId =
      (consequence.targetId !== undefined
        ? resolveConsequenceTargetEntityId(event, consequence.targetId)
        : undefined) ??
      consequence._npcEntityId ??
      state.activeDialogue?.npcEntityId ??
      consequence.entityId ??
      getPlayerEntityId(state);
    if (targetId === undefined) return state;
    return startDialogue(state, targetId, consequence.dialogueId).state;
  },

  toggle_settlement_policy: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'toggle_settlement_policy' }>
  ): GameState => {
    const areaId = consequence.areaId ?? state.currentAreaId;
    return toggleSettlementPolicy(state, consequence.policyId, areaId).state;
  },

  assign_settlement_role: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'assign_settlement_role' }>
  ): GameState => {
    const areaId = consequence.areaId ?? state.currentAreaId;
    return assignSettlementRole(
      state,
      consequence.role,
      consequence.actorEntityId as EntityId,
      consequence.assign ?? true,
      areaId
    );
  },

  claim_settlement_treasury: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'claim_settlement_treasury' }>
  ): GameState => {
    const recipientId = consequence._playerEntityId ?? consequence.entityId ?? getPlayerEntityId(state);
    if (recipientId === undefined) return state;
    const areaId = consequence.areaId ?? state.currentAreaId;
    return claimSettlementTreasury(state, recipientId, areaId).state;
  },

  complete_civic_shift: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'complete_civic_shift' }>
  ): GameState => {
    const actorId = consequence._playerEntityId ?? consequence.entityId ?? getPlayerEntityId(state);
    if (actorId === undefined) return state;
    const res = executeCivicShiftOrPerformance(state, actorId, consequence.questId);
    if (!res.state.activeDialogue) return res.state;
    return {
      ...res.state,
      activeDialogue: {
        ...res.state.activeDialogue,
        textOverride: res.message
      }
    };
  },

  open_ui_modal: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'open_ui_modal' }>
  ): GameState => {
    const modeByModal: Readonly<Record<typeof consequence.modalMode, UIMode>> = {
      homestead: UIMode.Homestead,
      factions: UIMode.Factions,
      ledger: UIMode.Ledger,
      quests: UIMode.Quests
    };
    const { activeDialogue: _closed, ...rest } = state;
    return {
      ...rest,
      uiMode: modeByModal[consequence.modalMode]
    };
  },

  ask_deceased_corpse_question: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'ask_deceased_corpse_question' }>
  ): GameState => answerDeceasedCorpseQuestion(state, consequence.questionId),

  negotiate_deceased_resurrection: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'negotiate_deceased_resurrection' }>
  ): GameState => resolveDeceasedResurrectionNegotiation(state, consequence.approach)
} satisfies Partial<
  Record<
    ConsequenceAction['type'],
    (
      state: GameState,
      event: GameEvent,
      consequence: never,
      apply: (state: GameState, event: GameEvent, consequence: ConsequenceAction) => GameState
    ) => GameState
  >
>;
