import { TAG_CAPABILITY_WILD_EMPATHY, TAG_LIFECYCLE_CAPTURED } from '../constants/lifecycle.constants.ts';
import { HEARTHSTONE_HUB_DIALOGUE_ID, NOTICE_BOARD_HUB_DIALOGUE_ID } from '../constants/settlement.constants.ts';
import {
  DECEASED_SOUL_DIALOGUE_ID,
  PROCEDURAL_HUB_DIALOGUE_ID,
  PROCEDURAL_HUB_GIFT_NODE_ID,
  PROCEDURAL_HUB_ROOT_NODE_ID,
  PROCEDURAL_HUB_SOCIAL_NODE_ID
} from '../constants/social.constants.ts';
import { addComponent, getComponent, getPlayerEntityId } from '../core/ecs/ecs_core.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import {
  ComponentType,
  type FighterComponent,
  type MemoryComponent,
  type ReligionComponent,
  type StatusEffectsComponent,
  type TagsComponent,
  type TemplateComponent
} from '../types/components.types.ts';
import type { DialogueNode, DialogueOption, DialogueTree } from '../types/dialogue.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { UIMode } from '../types/game-state.types.ts';
import { isHostile } from '../utils/faction.ts';
import {
  buildCompanionOrdersDialogueTree,
  COMPANION_ORDERS_DIALOGUE_ID,
  isPlayerControlledCompanion
} from './companion_commands.system.ts';
import {
  computeBribeCostUnits,
  computeJailDurationTurns,
  getEffectiveActorBountiesForGuard,
  isActorGuard,
  resolveJurisdictionLawProfile
} from './crime.system.ts';
import { formatCurrency, resolveCurrencyConfig } from './currency.system.ts';
import { evaluateActorDialogueComprehension } from './language.system.ts';
import { getActorInvariantTracks } from './invariant_track.system.ts';
import { foundOrBindAreaSettlement } from './labor/settlement.system.ts';
import { buildHearthstoneHubDialogueTree, buildNoticeBoardHubDialogueTree } from './labor/settlement_hubs.ts';
import { isActorJuvenileByLifeCycle } from './lifecycle/age_stage.system.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { resolveNoticeBoardJobsForArea } from './procedural-quest.system.ts';
import { processQuestEvent } from './quest.system.ts';
import { classifyDeityFavorTier } from './religion.system.ts';
import { canActorOfficiateRite } from './religion/clergy_rites.ts';
import { resolveSocialActionBehaviorProfile, resolveTargetFeedTags } from '../utils/social_action_profiles.ts';
import { isBeastOrNonVerbalCreature } from './social/exclusivity.ts';
import { buildDeceasedSoulDialogueTree } from './social/deceased_soul_dialogue.ts';
import { composeProceduralDialogueLine } from './social/procedural_dialogue.ts';
import { getKnownUnexposedSecretsAbout, getStrongestUsableHook } from './social/secrets_hooks.system.ts';
import {
  evaluateSocialActionAvailability,
  getGiftableInventoryItems,
  resolveActorAvailableSocialActions
} from './social/social_action_executor.ts';
import { formatDiegeticLeverageOptionLabel } from './social/social_action_handlers.ts';
import { SECRET_HOOK_ACTION_HANDLERS } from './social/social_secret_hook_handlers.ts';
import { shouldSkipTurn } from './status-effect.system.ts';
import { getEffectiveWorldClockConfig, getTurnsPerDay } from './world_clock.system.ts';

const HUB_TRADE_NODE_ID = '__hub_trade__';
const HUB_ASK_ABOUT_NODE_ID = '__hub_ask_about__';
const HUB_ASK_KNOWN_NODE_ID = '__hub_ask_known__';
const HUB_ASK_UNKNOWN_NODE_ID = '__hub_ask_unknown__';
const HUB_GOSSIP_NODE_ID = '__hub_gossip__';
const HUB_COMPANION_ORDERS_NODE_ID = '__hub_companion_orders__';
const HUB_ATONEMENT_COUNSEL_NODE_ID = '__hub_atonement_counsel__';
const HUB_GUARD_WARRANT_NODE_ID = '__hub_guard_warrant__';

/**
 * Checks whether `targetId` is a living, conscious, non-hostile actor eligible for Stage 1 Universal
 * Dynamic Dialogue Hub interaction even when no static `DialogueComponent` is attached.
 *
 * @param state Current readonly GameState.
 * @param initiatorId Initiating actor EntityId (typically the player).
 * @param targetId Target entity ID.
 * @returns True if `targetId` can enter procedural dialogue with `initiatorId`.
 */
export function canActorEnterProceduralDialogue(
  state: Readonly<GameState>,
  initiatorId: EntityId,
  targetId: EntityId
): boolean {
  if (targetId === initiatorId) return false;
  if (getComponent(state, targetId, ComponentType.Death) !== undefined) return false;
  if (isHostile(state as GameState, targetId, initiatorId)) return false;

  const fighter = getComponent(state, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  if (fighter !== undefined && fighter.hp <= 0) return false;
  if (shouldSkipTurn(state as GameState, targetId)) return false;

  const hasActor = getComponent(state, targetId, ComponentType.Actor) !== undefined;
  const hasDialogue = getComponent(state, targetId, ComponentType.Dialogue) !== undefined;
  const hasMemory = getComponent(state, targetId, ComponentType.Memory) !== undefined;
  return hasActor || hasDialogue || hasMemory || fighter !== undefined;
}

function buildProceduralGiftNode(
  state: Readonly<GameState>,
  listenerId: EntityId,
  returnNodeId: string,
  giftActionId: string = 'gift',
  nodeId: string = PROCEDURAL_HUB_GIFT_NODE_ID
): DialogueNode {
  const giftable = getGiftableInventoryItems(state, listenerId);
  const options: DialogueOption[] = giftable.map((item) => ({
    id: `hub_gift_item_${item.itemEntityId}`,
    text: `[Give ${item.displayName}]`,
    nextNodeId: returnNodeId,
    socialActionId: giftActionId,
    giftItemId: Number(item.itemEntityId),
    nonVerbal: true,
    consequences: [
      {
        type: 'execute_social_action' as const,
        actionId: giftActionId,
        giftItemId: Number(item.itemEntityId)
      }
    ]
  }));

  options.push({
    id: 'hub_gift_back',
    text: '[Back]',
    nextNodeId: returnNodeId,
    nonVerbal: true
  });

  return {
    id: nodeId,
    text:
      giftable.length > 0
        ? 'Choose an item from your pack to offer:'
        : 'You have no unequipped items in your pack to offer.',
    options
  };
}

function canOfferClergyAtonementCounsel(
  state: Readonly<GameState>,
  listenerId: EntityId,
  npcEntityId: EntityId
): boolean {
  const listenerReligion = getComponent(state, listenerId, ComponentType.Religion) as ReligionComponent | undefined;
  const hasViolatedAtoneableTrack = getActorInvariantTracks(state, listenerId).some(
    (t) => t.status === 'violated' && t.atoneable
  );
  const needsReligiousAtonement =
    listenerReligion !== undefined &&
    (listenerReligion.penanceDebt > 0 || classifyDeityFavorTier(listenerReligion) === 'anathema');

  if (!hasViolatedAtoneableTrack && !needsReligiousAtonement) {
    return false;
  }

  return canActorOfficiateRite(state, npcEntityId, listenerReligion?.deityOrPatronId).eligible;
}

/**
 * Returns `true` when `npcEntityId` is a Guard with an active visible bounty against `listenerId` in this jurisdiction.
 */
export function canOfferGuardWarrantOptions(
  state: Readonly<GameState>,
  listenerId: EntityId,
  npcEntityId: EntityId
): boolean {
  if (!isActorGuard(state, npcEntityId)) return false;
  return getEffectiveActorBountiesForGuard(state, listenerId, npcEntityId).length > 0;
}

function formatJailSentenceDuration(state: Readonly<GameState>, turns: number): string {
  const turnsPerDay = Math.max(1, getTurnsPerDay(state as GameState));
  const hoursPerDay = Math.max(1, getEffectiveWorldClockConfig(state).hoursPerDay);
  if (turns >= turnsPerDay) {
    const days = Math.max(1, Math.round(turns / turnsPerDay));
    return `${days} ${days === 1 ? 'day' : 'days'}`;
  }
  const turnsPerHour = Math.max(1, turnsPerDay / hoursPerDay);
  const hours = Math.max(1, Math.round(turns / turnsPerHour));
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
}

function buildGuardWarrantNode(
  state: Readonly<GameState>,
  listenerId: EntityId,
  npcEntityId: EntityId,
  returnNodeId: string
): DialogueNode {
  const warrant = getEffectiveActorBountiesForGuard(state, listenerId, npcEntityId)[0];
  if (!warrant) {
    return {
      id: HUB_GUARD_WARRANT_NODE_ID,
      text: 'The watch ledger shows no active warrants for you.',
      options: [
        {
          id: 'hub_guard_warrant_back',
          text: '[Back]',
          nextNodeId: returnNodeId,
          nonVerbal: true
        }
      ]
    };
  }

  const lawProfile =
    state.campaign.lawProfiles[warrant.jurisdictionId] ??
    resolveJurisdictionLawProfile(state, warrant.factionId, state.currentAreaId);
  const currencyCfg = resolveCurrencyConfig(state);
  const fineLabel = formatCurrency(warrant.totalFineUnits, currencyCfg, true);
  const bribeCost = computeBribeCostUnits(warrant, lawProfile);
  const bribeLabel = formatCurrency(bribeCost, currencyCfg, true);
  const jailTurns = computeJailDurationTurns(warrant, lawProfile);
  const jailLabel = formatJailSentenceDuration(state, jailTurns);
  const offenseNames = warrant.offenses
    .map((o) => o.label)
    .slice(0, 3)
    .join(', ');

  const options: DialogueOption[] = [];
  if (warrant.allowFineSettlement) {
    options.push({
      id: 'hub_guard_warrant_pay_fine',
      text: `[Pay Fine (${fineLabel})]`,
      nextNodeId: returnNodeId,
      consequences: [{ type: 'resolve_bounty', mode: 'pay_fine', jurisdictionId: warrant.jurisdictionId }]
    });
  }
  if (warrant.allowBribe) {
    options.push({
      id: 'hub_guard_warrant_bribe',
      text: `[Attempt Bribe (${bribeLabel})]`,
      nextNodeId: HUB_GUARD_WARRANT_NODE_ID,
      consequences: [{ type: 'resolve_bounty', mode: 'bribe', jurisdictionId: warrant.jurisdictionId }]
    });
  }
  options.push(
    {
      id: 'hub_guard_warrant_jail',
      text: `[Submit to Arrest (~${jailLabel})]`,
      nextNodeId: returnNodeId,
      consequences: [{ type: 'resolve_bounty', mode: 'serve_jail', jurisdictionId: warrant.jurisdictionId }]
    },
    {
      id: 'hub_guard_warrant_back',
      text: '[Back]',
      nextNodeId: returnNodeId,
      nonVerbal: true
    }
  );

  return {
    id: HUB_GUARD_WARRANT_NODE_ID,
    text: `Active warrant in ${lawProfile?.name ?? warrant.jurisdictionId} (${offenseNames || 'criminal offense'}, fine: ${fineLabel}).`,
    options
  };
}

function buildProceduralSocialBranchNode(
  state: Readonly<GameState>,
  listenerId: EntityId,
  npcEntityId: EntityId,
  greetingText: string,
  returnNodeId: string
): { readonly socialNode: DialogueNode; readonly extraGiftNodes: Readonly<Record<string, DialogueNode>> } {
  const allActions = resolveActorAvailableSocialActions(state, listenerId, npcEntityId);
  const strongestHook = getStrongestUsableHook(state, listenerId, npcEntityId);
  const options: DialogueOption[] = [];
  const extraGiftNodes: Record<string, DialogueNode> = {};

  for (const actionDef of allActions) {
    const profile = resolveSocialActionBehaviorProfile(actionDef);
    if (profile.opensGiftPicker) {
      const avail = evaluateSocialActionAvailability(state, listenerId, npcEntityId, actionDef);
      if (!avail.visibleInHub) continue;
      const giftNodeId = `${PROCEDURAL_HUB_GIFT_NODE_ID}_${actionDef.id}`;
      extraGiftNodes[giftNodeId] = buildProceduralGiftNode(state, listenerId, returnNodeId, actionDef.id, giftNodeId);
      options.push({
        id: `hub_action_open_gift_branch_${actionDef.id}`,
        text: `[${actionDef.name}...]`,
        nextNodeId: giftNodeId,
        socialActionId: actionDef.id,
        nonVerbal: actionDef.nonVerbal
      });
      continue;
    }

    const avail = evaluateSocialActionAvailability(state, listenerId, npcEntityId, actionDef);
    if (!avail.visibleInHub) continue;

    const topSecret = actionDef.requiresKnownSecret
      ? getKnownUnexposedSecretsAbout(state, listenerId, npcEntityId)[0]
      : undefined;
    const topHook = actionDef.requiresUsableHook ? strongestHook : undefined;

    const skillHint =
      actionDef.skillId !== undefined && actionDef.baseDc !== undefined
        ? ` (${actionDef.skillId.replace(/_/g, ' ')} DC ${actionDef.baseDc})`
        : '';
    const privacyHint = actionDef.requiresPrivacy ? ' [Private]' : '';
    const displayLabel = profile.secretHookAction
      ? SECRET_HOOK_ACTION_HANDLERS[profile.secretHookAction].formatHubOptionLabel(actionDef.name, topHook)
      : actionDef.name;

    options.push({
      id: `hub_action_${actionDef.id}`,
      text: `[${displayLabel}${skillHint}${privacyHint}]`,
      nextNodeId: PROCEDURAL_HUB_SOCIAL_NODE_ID,
      socialActionId: actionDef.id,
      ...(topSecret !== undefined ? { secretId: topSecret.secretId } : {}),
      ...(topHook !== undefined ? { useHookId: topHook.hookId } : {}),
      nonVerbal: actionDef.nonVerbal,
      consequences: [
        {
          type: 'execute_social_action' as const,
          actionId: actionDef.id,
          ...(topSecret !== undefined ? { secretId: topSecret.secretId } : {}),
          ...(topHook !== undefined ? { useHookId: topHook.hookId } : {})
        }
      ]
    });

    if (
      avail.available &&
      strongestHook !== undefined &&
      actionDef.resistanceFacetKey !== undefined &&
      !actionDef.requiresKnownSecret &&
      !actionDef.requiresUsableHook
    ) {
      options.push({
        id: `hub_action_${actionDef.id}_leverage`,
        text: `[${formatDiegeticLeverageOptionLabel(strongestHook.origin, actionDef.name)}${privacyHint}]`,
        nextNodeId: PROCEDURAL_HUB_SOCIAL_NODE_ID,
        socialActionId: actionDef.id,
        useHookId: strongestHook.hookId,
        nonVerbal: actionDef.nonVerbal,
        consequences: [
          {
            type: 'execute_social_action' as const,
            actionId: actionDef.id,
            useHookId: strongestHook.hookId
          }
        ]
      });
    }
  }

  options.push({
    id: 'hub_social_back',
    text: '[Back]',
    nextNodeId: returnNodeId,
    nonVerbal: true
  });

  options.push({
    id: 'hub_social_leave',
    text: '[Leave]',
    nonVerbal: true
  });

  return {
    socialNode: {
      id: PROCEDURAL_HUB_SOCIAL_NODE_ID,
      text: greetingText,
      options
    },
    extraGiftNodes
  };
}

/**
 * Synthesizes the Stage 1 Universal Dynamic Dialogue Hub (`__procedural_hub__`) for any living,
 * non-hostile actor (`npcEntityId`), supporting full makeup-driven social interactions, intrigue
 * (`Ask About`, `Gossip`), companion orders, and non-verbal beast interactions (`soothe_beast`, `gift`, `intimidate`).
 *
 * @param state Current readonly GameState.
 * @param npcEntityId Target NPC or creature EntityId.
 * @returns Synthesized `DialogueTree`.
 */
export function buildProceduralHubDialogueTree(state: Readonly<GameState>, npcEntityId: EntityId): DialogueTree {
  const listenerId = getPlayerEntityId(state) ?? npcEntityId;
  const comprehension = evaluateActorDialogueComprehension(state, listenerId, npcEntityId);
  const isBeast = isBeastOrNonVerbalCreature(state, npcEntityId);
  const nonVerbalBeastMode = isBeast && !comprehension.understood;
  const isCompanion = isPlayerControlledCompanion(state as GameState, listenerId, npcEntityId);

  const greeting = composeProceduralDialogueLine(state, npcEntityId, listenerId, 'greeting');
  const giftNode = buildProceduralGiftNode(state, listenerId, PROCEDURAL_HUB_ROOT_NODE_ID);
  const { socialNode, extraGiftNodes } = buildProceduralSocialBranchNode(
    state,
    listenerId,
    npcEntityId,
    greeting.text,
    PROCEDURAL_HUB_ROOT_NODE_ID
  );

  const rootOptions: DialogueOption[] = [];

  if (isCompanion) {
    rootOptions.push({
      id: 'hub_root_companion_orders',
      text: '[Companion Orders...]',
      nextNodeId: HUB_COMPANION_ORDERS_NODE_ID,
      nonVerbal: true
    });
  }

  if (nonVerbalBeastMode) {
    const targetTplId = (getComponent(state, npcEntityId, ComponentType.Template) as TemplateComponent | undefined)
      ?.templateId;
    const feedTags = resolveTargetFeedTags(targetTplId ? state.campaign.entities[targetTplId] : undefined);
    const hasSuitableFeed = getGiftableInventoryItems(state, listenerId).some((item) =>
      item.tags.some((t) => feedTags.includes(t))
    );

    const listenerRawTags =
      (getComponent(state, listenerId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    const listenerStatusTags = (
      (getComponent(state, listenerId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined)
        ?.activeEffects ?? []
    ).flatMap((eff) => eff.grantedTags ?? []);
    const listenerRulesetTags =
      getActiveRuleset(state as GameState).resolveActorEffectiveTags?.(state, listenerId) ?? [];
    const hasWildEmpathy =
      listenerRawTags.includes(TAG_CAPABILITY_WILD_EMPATHY) ||
      listenerStatusTags.includes(TAG_CAPABILITY_WILD_EMPATHY) ||
      listenerRulesetTags.includes(TAG_CAPABILITY_WILD_EMPATHY);

    const targetRawTags =
      (getComponent(state, npcEntityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    const targetStatusTags = (
      (getComponent(state, npcEntityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined)
        ?.activeEffects ?? []
    ).flatMap((eff) => eff.grantedTags ?? []);
    const isTargetJuvenileOrCaptured =
      isActorJuvenileByLifeCycle(state, npcEntityId) ||
      targetRawTags.includes(TAG_LIFECYCLE_CAPTURED) ||
      targetStatusTags.includes(TAG_LIFECYCLE_CAPTURED);

    rootOptions.push({
      id: 'hub_beast_soothe',
      text: '[Soothe Wild Creature (Handle Animal)]',
      nextNodeId: PROCEDURAL_HUB_ROOT_NODE_ID,
      socialActionId: 'soothe_beast',
      nonVerbal: true,
      consequences: [{ type: 'execute_social_action', actionId: 'soothe_beast' }]
    });
    if (hasSuitableFeed) {
      rootOptions.push({
        id: 'hub_beast_feed',
        text: '[Feed Wild Creature]',
        nextNodeId: PROCEDURAL_HUB_ROOT_NODE_ID,
        socialActionId: 'feed_wild_beast',
        nonVerbal: true,
        consequences: [{ type: 'execute_social_action', actionId: 'feed_wild_beast' }]
      });
    }
    if (hasWildEmpathy) {
      rootOptions.push({
        id: 'hub_beast_wild_empathy',
        text: '[Wild Empathy]',
        nextNodeId: PROCEDURAL_HUB_ROOT_NODE_ID,
        socialActionId: 'wild_empathy',
        nonVerbal: true,
        consequences: [{ type: 'execute_social_action', actionId: 'wild_empathy' }]
      });
    }
    if (isTargetJuvenileOrCaptured) {
      rootOptions.push({
        id: 'hub_beast_rear',
        text: '[Rear Wild Creature (Handle Animal)]',
        nextNodeId: PROCEDURAL_HUB_ROOT_NODE_ID,
        socialActionId: 'rear_wild_beast',
        nonVerbal: true,
        consequences: [{ type: 'execute_social_action', actionId: 'rear_wild_beast' }]
      });
    }
    rootOptions.push(
      {
        id: 'hub_beast_gift',
        text: '[Offer Food / Gift...]',
        nextNodeId: PROCEDURAL_HUB_GIFT_NODE_ID,
        socialActionId: 'gift',
        nonVerbal: true
      },
      {
        id: 'hub_beast_intimidate',
        text: '[Intimidate]',
        nextNodeId: PROCEDURAL_HUB_ROOT_NODE_ID,
        socialActionId: 'intimidate',
        nonVerbal: true,
        consequences: [{ type: 'execute_social_action', actionId: 'intimidate' }]
      },
      {
        id: 'hub_beast_leave',
        text: '[Leave]',
        nonVerbal: true
      }
    );
  } else {
    if (getComponent(state, npcEntityId, ComponentType.Shop) !== undefined) {
      rootOptions.push({
        id: 'hub_root_trade',
        text: '[Trade]',
        nextNodeId: HUB_TRADE_NODE_ID
      });
    }

    const playerMemory = getComponent(state, listenerId, ComponentType.Memory) as MemoryComponent | undefined;
    const npcMemory = getComponent(state, npcEntityId, ComponentType.Memory) as MemoryComponent | undefined;
    if (Object.keys(playerMemory?.knowledge ?? {}).length > 0) {
      rootOptions.push({
        id: 'hub_root_ask_about',
        text: '[Ask About...]',
        nextNodeId: HUB_ASK_ABOUT_NODE_ID
      });
    }
    if ((npcMemory?.rumorPool?.length ?? 0) > 0) {
      rootOptions.push({
        id: 'hub_root_gossip',
        text: '[Ask for Rumors]',
        nextNodeId: HUB_GOSSIP_NODE_ID
      });
    }

    if (canOfferClergyAtonementCounsel(state, listenerId, npcEntityId)) {
      rootOptions.push({
        id: 'hub_root_atonement_counsel',
        text: '[Seek Counsel on Atonement]',
        nextNodeId: HUB_ATONEMENT_COUNSEL_NODE_ID
      });
    }

    if (canOfferGuardWarrantOptions(state, listenerId, npcEntityId)) {
      rootOptions.push({
        id: 'hub_root_guard_warrant',
        text: '[Address Active Warrant...]',
        nextNodeId: HUB_GUARD_WARRANT_NODE_ID
      });
    }

    rootOptions.push(
      {
        id: 'hub_root_chat',
        text: '[Make Small Talk]',
        nextNodeId: PROCEDURAL_HUB_ROOT_NODE_ID,
        socialActionId: 'chat',
        consequences: [{ type: 'execute_social_action', actionId: 'chat' }]
      },
      {
        id: 'hub_root_gift',
        text: '[Offer a Gift...]',
        nextNodeId: PROCEDURAL_HUB_GIFT_NODE_ID,
        socialActionId: 'gift',
        nonVerbal: true
      },
      {
        id: 'hub_root_social_branch',
        text: '[Social & Personal...]',
        nextNodeId: PROCEDURAL_HUB_SOCIAL_NODE_ID
      },
      {
        id: 'hub_root_leave',
        text: '[Leave]',
        nonVerbal: true
      }
    );
  }

  const companionRootNode = isCompanion
    ? buildCompanionOrdersDialogueTree(state as GameState, npcEntityId).nodes['root']
    : undefined;

  const nodes: Record<string, DialogueNode> = {
    [PROCEDURAL_HUB_ROOT_NODE_ID]: {
      id: PROCEDURAL_HUB_ROOT_NODE_ID,
      text: greeting.text,
      options: rootOptions
    },
    [PROCEDURAL_HUB_SOCIAL_NODE_ID]: socialNode,
    [PROCEDURAL_HUB_GIFT_NODE_ID]: giftNode,
    ...extraGiftNodes,
    [HUB_TRADE_NODE_ID]: {
      id: HUB_TRADE_NODE_ID,
      text: 'Opening trade...',
      dynamicType: 'trade',
      options: []
    },
    [HUB_ASK_ABOUT_NODE_ID]: {
      id: HUB_ASK_ABOUT_NODE_ID,
      text: 'What would you like to ask about?',
      dynamicType: 'ask_about',
      onKnownNodeId: HUB_ASK_KNOWN_NODE_ID,
      onUnknownNodeId: HUB_ASK_UNKNOWN_NODE_ID,
      options: [
        {
          id: 'hub_ask_about_back',
          text: '[Back]',
          nextNodeId: PROCEDURAL_HUB_ROOT_NODE_ID,
          nonVerbal: true
        }
      ]
    },
    [HUB_ASK_KNOWN_NODE_ID]: {
      id: HUB_ASK_KNOWN_NODE_ID,
      text: '"{description}"',
      options: [
        {
          id: 'hub_ask_known_back',
          text: '[Back]',
          nextNodeId: PROCEDURAL_HUB_ROOT_NODE_ID,
          nonVerbal: true
        }
      ]
    },
    [HUB_ASK_UNKNOWN_NODE_ID]: {
      id: HUB_ASK_UNKNOWN_NODE_ID,
      text: '{deflection}',
      options: [
        {
          id: 'hub_ask_unknown_back',
          text: '[Back]',
          nextNodeId: PROCEDURAL_HUB_ROOT_NODE_ID,
          nonVerbal: true
        }
      ]
    },
    [HUB_GOSSIP_NODE_ID]: {
      id: HUB_GOSSIP_NODE_ID,
      text: 'They glance around before sharing local word.',
      dynamicType: 'gossip',
      onKnownNodeId: PROCEDURAL_HUB_ROOT_NODE_ID,
      options: [
        {
          id: 'hub_gossip_back',
          text: '[Back]',
          nextNodeId: PROCEDURAL_HUB_ROOT_NODE_ID,
          nonVerbal: true
        }
      ]
    },
    ...(canOfferClergyAtonementCounsel(state, listenerId, npcEntityId)
      ? {
          [HUB_ATONEMENT_COUNSEL_NODE_ID]: {
            id: HUB_ATONEMENT_COUNSEL_NODE_ID,
            text: composeProceduralDialogueLine(state, npcEntityId, listenerId, 'clergy_atonement_counsel').text,
            options: [
              {
                id: 'hub_atonement_counsel_perform',
                text: '[Undergo Rite of Atonement]',
                nextNodeId: PROCEDURAL_HUB_ROOT_NODE_ID,
                consequences: [{ type: 'perform_atonement' }]
              },
              {
                id: 'hub_atonement_counsel_back',
                text: '[Back]',
                nextNodeId: PROCEDURAL_HUB_ROOT_NODE_ID,
                nonVerbal: true
              }
            ]
          }
        }
      : {}),
    ...(canOfferGuardWarrantOptions(state, listenerId, npcEntityId)
      ? {
          [HUB_GUARD_WARRANT_NODE_ID]: buildGuardWarrantNode(
            state,
            listenerId,
            npcEntityId,
            PROCEDURAL_HUB_ROOT_NODE_ID
          )
        }
      : {}),
    ...(companionRootNode
      ? {
          [HUB_COMPANION_ORDERS_NODE_ID]: {
            ...companionRootNode,
            id: HUB_COMPANION_ORDERS_NODE_ID,
            options: [
              ...companionRootNode.options.map((opt) => ({
                ...opt,
                nonVerbal: true
              })),
              {
                id: 'hub_companion_orders_back',
                text: '[Back]',
                nextNodeId: PROCEDURAL_HUB_ROOT_NODE_ID,
                nonVerbal: true
              }
            ]
          }
        }
      : {})
  };

  return {
    id: PROCEDURAL_HUB_DIALOGUE_ID,
    startNodeId: PROCEDURAL_HUB_ROOT_NODE_ID,
    nodes
  };
}

function injectProceduralSocialBranchIntoStaticTree(
  state: Readonly<GameState>,
  authoredTree: DialogueTree,
  npcEntityId: EntityId
): DialogueTree {
  const startNode = authoredTree.nodes[authoredTree.startNodeId];
  if (!startNode || startNode.suppressProceduralHub === true) {
    return authoredTree;
  }

  const alreadyInjected = startNode.options.some(
    (opt) => opt.nextNodeId === PROCEDURAL_HUB_SOCIAL_NODE_ID || opt.id === 'injected_procedural_social_branch'
  );
  if (alreadyInjected) {
    return authoredTree;
  }

  const listenerId = getPlayerEntityId(state) ?? npcEntityId;
  const greeting = composeProceduralDialogueLine(state, npcEntityId, listenerId, 'greeting');
  const { socialNode, extraGiftNodes } = buildProceduralSocialBranchNode(
    state,
    listenerId,
    npcEntityId,
    greeting.text,
    authoredTree.startNodeId
  );
  const giftNode = buildProceduralGiftNode(state, listenerId, PROCEDURAL_HUB_SOCIAL_NODE_ID);

  const injectedOptions: DialogueOption[] = [];
  if (
    canOfferClergyAtonementCounsel(state, listenerId, npcEntityId) &&
    !startNode.options.some((opt) => opt.id === 'hub_root_atonement_counsel')
  ) {
    injectedOptions.push({
      id: 'hub_root_atonement_counsel',
      text: '[Seek Counsel on Atonement]',
      nextNodeId: HUB_ATONEMENT_COUNSEL_NODE_ID
    });
  }
  const hasGuardWarrantOption = canOfferGuardWarrantOptions(state, listenerId, npcEntityId);
  if (hasGuardWarrantOption && !startNode.options.some((opt) => opt.id === 'hub_root_guard_warrant')) {
    injectedOptions.push({
      id: 'hub_root_guard_warrant',
      text: '[Address Active Warrant...]',
      nextNodeId: HUB_GUARD_WARRANT_NODE_ID
    });
  }
  injectedOptions.push({
    id: 'injected_procedural_social_branch',
    text: '[Social & Personal...]',
    nextNodeId: PROCEDURAL_HUB_SOCIAL_NODE_ID
  });

  const leaveIndex = startNode.options.findIndex((o) => !o.nextNodeId);
  const nextStartOptions =
    leaveIndex >= 0
      ? [...startNode.options.slice(0, leaveIndex), ...injectedOptions, ...startNode.options.slice(leaveIndex)]
      : [...startNode.options, ...injectedOptions];

  return {
    ...authoredTree,
    nodes: {
      ...authoredTree.nodes,
      [authoredTree.startNodeId]: {
        ...startNode,
        options: nextStartOptions
      },
      [PROCEDURAL_HUB_SOCIAL_NODE_ID]: socialNode,
      [PROCEDURAL_HUB_GIFT_NODE_ID]: giftNode,
      ...extraGiftNodes,
      ...(hasGuardWarrantOption && !authoredTree.nodes[HUB_GUARD_WARRANT_NODE_ID]
        ? {
            [HUB_GUARD_WARRANT_NODE_ID]: buildGuardWarrantNode(state, listenerId, npcEntityId, authoredTree.startNodeId)
          }
        : {}),
      ...(canOfferClergyAtonementCounsel(state, listenerId, npcEntityId) &&
      !authoredTree.nodes[HUB_ATONEMENT_COUNSEL_NODE_ID]
        ? {
            [HUB_ATONEMENT_COUNSEL_NODE_ID]: {
              id: HUB_ATONEMENT_COUNSEL_NODE_ID,
              text: composeProceduralDialogueLine(state, npcEntityId, listenerId, 'clergy_atonement_counsel').text,
              options: [
                {
                  id: 'hub_atonement_counsel_perform',
                  text: '[Undergo Rite of Atonement]',
                  nextNodeId: authoredTree.startNodeId,
                  consequences: [{ type: 'perform_atonement' }]
                },
                {
                  id: 'hub_atonement_counsel_back',
                  text: '[Back]',
                  nextNodeId: authoredTree.startNodeId,
                  nonVerbal: true
                }
              ]
            }
          }
        : {})
    }
  };
}

/**
 * Resolves a dialogue tree by ID, synthesizing dynamic Console dialogue trees
 * (`__companion_orders__`, `__procedural_hub__`) and seamlessly injecting the Stage 1
 * `[Social & Personal...]` branch into authored static dialogue trees unless `suppressProceduralHub: true`.
 *
 * @param state Current GameState.
 * @param treeId Dialogue tree identifier.
 * @param npcEntityId Target NPC or companion EntityId.
 * @returns Resolved DialogueTree, or `undefined` if not found.
 */
export function resolveDialogueTree(state: GameState, treeId: string, npcEntityId: EntityId): DialogueTree | undefined {
  if (treeId === COMPANION_ORDERS_DIALOGUE_ID) {
    return buildCompanionOrdersDialogueTree(state, npcEntityId);
  }
  if (treeId === HEARTHSTONE_HUB_DIALOGUE_ID) {
    return buildHearthstoneHubDialogueTree(state, npcEntityId);
  }
  if (treeId === NOTICE_BOARD_HUB_DIALOGUE_ID) {
    return buildNoticeBoardHubDialogueTree(state, npcEntityId);
  }
  if (treeId === PROCEDURAL_HUB_DIALOGUE_ID) {
    return buildProceduralHubDialogueTree(state, npcEntityId);
  }
  if (treeId === DECEASED_SOUL_DIALOGUE_ID && state.activeDialogue?.deceasedSoulContext) {
    return buildDeceasedSoulDialogueTree(state, npcEntityId, state.activeDialogue.deceasedSoulContext);
  }
  const authored = state.campaign.dialogues[treeId];
  if (!authored) {
    const playerId = getPlayerEntityId(state) ?? npcEntityId;
    if (canActorEnterProceduralDialogue(state, playerId, npcEntityId)) {
      return buildProceduralHubDialogueTree(state, npcEntityId);
    }
    return undefined;
  }
  return injectProceduralSocialBranchIntoStaticTree(state, authored, npcEntityId);
}

/**
 * Initializes and transitions the game state into an active dialogue tree session with an NPC.
 * Triggers quest events and increments interaction counters.
 *
 * @param state The current GameState.
 * @param targetId The entity ID of the NPC being addressed.
 * @param dialogueId The ID of the dialogue tree to open (defaults to `__procedural_hub__` if omitted).
 * @returns Updated GameState and a success flag.
 */
export function startDialogue(
  state: GameState,
  targetId: EntityId,
  dialogueId: string = PROCEDURAL_HUB_DIALOGUE_ID
): { state: GameState; success: boolean } {
  let preparedState = state;
  if (dialogueId === HEARTHSTONE_HUB_DIALOGUE_ID) {
    preparedState = foundOrBindAreaSettlement(preparedState, { areaId: preparedState.currentAreaId }).state;
  } else if (dialogueId === NOTICE_BOARD_HUB_DIALOGUE_ID) {
    preparedState = resolveNoticeBoardJobsForArea(preparedState, preparedState.currentAreaId).state;
  }

  const tree = resolveDialogueTree(preparedState, dialogueId, targetId);

  if (!tree) {
    return {
      state: addMessage(preparedState, 'They have nothing to say.', MessageLogCategory.System),
      success: false
    };
  }

  let targetTemplateId = targetId.toString();
  const templateComp = getComponent(preparedState, targetId, ComponentType.Template) as TemplateComponent | undefined;
  if (templateComp) {
    targetTemplateId = templateComp.templateId;
  }

  // Trigger any "talk" and "escort" check-in quest objectives
  let nextState = processQuestEvent(preparedState, 'talk', targetTemplateId, 1);
  nextState = processQuestEvent(nextState, 'escort', targetTemplateId, 1);

  let stateWithTimesTalked = nextState;
  const memory = getComponent(nextState, targetId, ComponentType.Memory) as MemoryComponent | undefined;
  if (memory && dialogueId !== DECEASED_SOUL_DIALOGUE_ID) {
    const nextMemory = {
      ...memory,
      timesTalked: (memory.timesTalked ?? 0) + 1
    };
    stateWithTimesTalked = addComponent(nextState, targetId, nextMemory);
  } else if (isPlayerControlledCompanion(nextState, getPlayerEntityId(nextState) ?? targetId, targetId)) {
    // Keep companion dialogue pure if no memory component is present
  }

  return {
    state: {
      ...stateWithTimesTalked,
      uiMode: UIMode.Dialogue,
      activeDialogue: {
        treeId: tree.id,
        currentNodeId: tree.startNodeId,
        npcEntityId: targetId
      }
    },
    success: false
  };
}
