import {
  DEFAULT_FACET_NEUTRAL,
  FacetBindingKey,
  RelationshipAxisKey,
  SOCIAL_AXIS_POWER_WEIGHT,
  SOCIAL_CONTEST_BASE_POWER
} from '../../constants/personality.constants.ts';
import {
  DEFAULT_MAX_SOCIAL_PATIENCE,
  DEFAULT_PATIENCE_LOCKOUT_HOURS,
  DEFAULT_PATIENCE_RECOVERY_PER_HOUR,
  GIFT_DISLIKED_AFFINITY_THRESHOLD,
  GIFT_DISLIKED_AFFECTION_DELTA,
  GIFT_DISLIKED_OPINION_DELTA,
  GIFT_DISLIKED_RESENTMENT_DELTA,
  GIFT_LIKED_AFFINITY_THRESHOLD,
  GIFT_LIKED_AFFECTION_DELTA,
  GIFT_LIKED_OPINION_DELTA,
  GIFT_LOVED_AFFINITY_THRESHOLD,
  GIFT_LOVED_AFFECTION_DELTA,
  GIFT_LOVED_OPINION_DELTA
} from '../../constants/social.constants.ts';
import { MINUTES_PER_HOUR, SECONDS_PER_MINUTE } from '../../constants/world_clock.constants.ts';
import { addComponent, getComponent, removeEntity, resolveEntityDisplayName } from '../../core/ecs.ts';
import { rng } from '../../core/rng.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import type { SocialActionDefinition, SocialActionOpinionOutcome } from '../../types/campaign/social.ts';
import {
  ComponentType,
  type DirectedSocialEdge,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type MemoryComponent,
  type PositionComponent,
  type PreferencesComponent,
  type TagsComponent,
  type TraitsComponent
} from '../../types/components.types.ts';
import { GameEventType, type ApplyResolvedEvent, type GameEvent } from '../../types/events.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { resolveBoundFacetValue, resolveSocialTraitBonus } from '../../utils/psychology_facets.ts';
import { clampSessionMarkup } from '../../utils/trade.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { getEffectiveWorldClockConfig } from '../world_clock.system.ts';
import { evaluateActorBondExclusivityBreaches, evaluateActorInterpersonalEligibility } from './exclusivity.ts';
import { computeDirectedOpinion, reconcileGrudgeIfForgiven } from './opinion_calculator.ts';
import { evaluateLocationPrivacy } from './privacy.ts';
import { composeProceduralDialogueLine } from './procedural_dialogue.ts';
import {
  addOpinionModifier,
  addOrUpdateSocialBond,
  adjustDirectedSocialAxis,
  getDirectedSocialEdge,
  getEffectiveStandingBetween,
  getSocialBonds,
  removeSocialBond,
  updateDirectedSocialEdgeConversationState
} from './social_graph.system.ts';

const SOCIAL_RNG_ROLL_RANGE = 20;
const SOCIAL_FAVORABLE_MARKUP_DELTA = -0.2;
const SOCIAL_UNFAVORABLE_MARKUP_DELTA = 0.2;
const DEFAULT_GIFT_OPINION_DECAY_PER_DAY = 2;

/** Options accepted by `executeSocialAction`. */
export interface ExecuteSocialActionOptions {
  readonly giftItemEntityId?: EntityId | undefined;
  readonly giftItemId?: string | number | undefined;
  readonly toolEntityId?: EntityId | undefined;
}

/** Structured result returned by `executeSocialAction`. */
export interface ExecuteSocialActionResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly outcome: 'success' | 'failure' | 'blocked';
  readonly replyText: string;
  readonly blockedReason?: string | undefined;
  readonly events: ReadonlyArray<GameEvent>;
}

/** Availability check result for Stage 1 procedural dialogue hub option filtering. */
export interface SocialActionAvailabilityResult {
  readonly available: boolean;
  readonly visibleInHub: boolean;
  readonly blockedReason?: string | undefined;
}

/**
 * Canonical Tier 1 Console Social Action catalog (`social_actions.json` baseline) covering all 17
 * interpersonal, romantic, coercive, and beast-handling social actions (`Rule #17`, `Rule #21`, `Rule #23`).
 */
export const DEFAULT_SOCIAL_ACTIONS: ReadonlyArray<SocialActionDefinition> = [
  {
    id: 'chat',
    name: 'Make Small Talk',
    category: 'conversational',
    eligibilityCategory: 'general',
    patienceCost: 15,
    cooldownHours: 0,
    requiresPrivacy: false,
    consumesItemFromInventory: false,
    nonVerbal: false,
    onSuccess: {
      axisDeltas: { affection: 4, loyalty: 3 },
      opinionModifier: {
        modifierId: 'pleasant_chat',
        label: 'Pleasant conversation',
        value: 5,
        decayPerDay: 2,
        maxStacks: 3
      }
    }
  },
  {
    id: 'compliment',
    name: 'Offer a Compliment',
    category: 'conversational',
    eligibilityCategory: 'general',
    skillId: 'diplomacy',
    baseDc: 10,
    patienceCost: 15,
    cooldownHours: 1,
    requiresPrivacy: false,
    consumesItemFromInventory: false,
    nonVerbal: false,
    onSuccess: {
      axisDeltas: { affection: 6, respect: 4 },
      opinionModifier: {
        modifierId: 'sincere_compliment',
        label: 'Sincere compliment',
        value: 8,
        decayPerDay: 2,
        maxStacks: 2
      }
    },
    onFailure: {
      axisDeltas: { respect: -2 },
      opinionModifier: {
        modifierId: 'awkward_flattery',
        label: 'Awkward flattery',
        value: -3,
        decayPerDay: 3,
        maxStacks: 2
      }
    }
  },
  {
    id: 'insult',
    name: 'Hurl an Insult',
    category: 'coercive',
    eligibilityCategory: 'general',
    patienceCost: 25,
    cooldownHours: 0,
    requiresPrivacy: false,
    consumesItemFromInventory: false,
    nonVerbal: false,
    onSuccess: {
      axisDeltas: { affection: -12, resentment: 15, respect: -6 },
      opinionModifier: {
        modifierId: 'bitter_insult',
        label: 'Bitter insult',
        value: -15,
        decayPerDay: 2,
        maxStacks: 3
      }
    }
  },
  {
    id: 'gift',
    name: 'Offer a Gift',
    category: 'gift',
    eligibilityCategory: 'general',
    patienceCost: 10,
    cooldownHours: 0,
    requiresPrivacy: false,
    consumesItemFromInventory: true,
    nonVerbal: true,
    onSuccess: {
      axisDeltas: { affection: 6, loyalty: 4 }
    }
  },
  {
    id: 'share_meal',
    name: 'Share a Meal',
    category: 'gift',
    eligibilityCategory: 'general',
    patienceCost: 10,
    cooldownHours: 2,
    requiresPrivacy: false,
    consumesItemFromInventory: false,
    nonVerbal: false,
    onSuccess: {
      axisDeltas: { affection: 8, loyalty: 6 },
      opinionModifier: {
        modifierId: 'shared_meal',
        label: 'Shared a warm meal',
        value: 10,
        decayPerDay: 2,
        maxStacks: 2
      }
    }
  },
  {
    id: 'joke',
    name: 'Tell a Joke',
    category: 'conversational',
    eligibilityCategory: 'general',
    skillId: 'perform',
    baseDc: 10,
    patienceCost: 15,
    cooldownHours: 1,
    requiresPrivacy: false,
    consumesItemFromInventory: false,
    nonVerbal: false,
    onSuccess: {
      axisDeltas: { affection: 6, loyalty: 2 },
      opinionModifier: {
        modifierId: 'good_humor',
        label: 'Shared a laugh',
        value: 6,
        decayPerDay: 2,
        maxStacks: 2
      }
    },
    onFailure: {
      axisDeltas: { respect: -2 }
    }
  },
  {
    id: 'console',
    name: 'Offer Comfort & Counsel',
    category: 'empathetic',
    eligibilityCategory: 'general',
    skillId: 'sense_motive',
    baseDc: 11,
    patienceCost: 15,
    cooldownHours: 1,
    requiresPrivacy: false,
    consumesItemFromInventory: false,
    nonVerbal: false,
    onSuccess: {
      axisDeltas: { loyalty: 8, affection: 6, resentment: -6 },
      opinionModifier: {
        modifierId: 'comforting_counsel',
        label: 'Comforted in hard times',
        value: 10,
        decayPerDay: 1,
        maxStacks: 2
      }
    },
    onFailure: {
      axisDeltas: { loyalty: -2 }
    }
  },
  {
    id: 'boast',
    name: 'Boast of Deeds',
    category: 'conversational',
    eligibilityCategory: 'general',
    skillId: 'bluff',
    baseDc: 12,
    patienceCost: 20,
    cooldownHours: 2,
    requiresPrivacy: false,
    consumesItemFromInventory: false,
    nonVerbal: false,
    onSuccess: {
      axisDeltas: { respect: 10, attraction: 4 },
      opinionModifier: {
        modifierId: 'impressive_boast',
        label: 'Impressed by heroic deeds',
        value: 8,
        decayPerDay: 2,
        maxStacks: 2
      }
    },
    onFailure: {
      axisDeltas: { respect: -5 },
      opinionModifier: {
        modifierId: 'arrogant_boast',
        label: 'Put off by boasting',
        value: -6,
        decayPerDay: 2,
        maxStacks: 2
      }
    }
  },
  {
    id: 'flirt',
    name: 'Flirt',
    category: 'romantic',
    eligibilityCategory: 'romance',
    skillId: 'diplomacy',
    baseDc: 12,
    patienceCost: 20,
    cooldownHours: 1,
    requiresPrivacy: false,
    consumesItemFromInventory: false,
    nonVerbal: false,
    onSuccess: {
      axisDeltas: { attraction: 12, affection: 6 },
      opinionModifier: {
        modifierId: 'charming_flirtation',
        label: 'Charming flirtation',
        value: 8,
        decayPerDay: 2,
        maxStacks: 3
      }
    },
    onFailure: {
      axisDeltas: { attraction: -4, affection: -3 },
      opinionModifier: {
        modifierId: 'unwanted_flirtation',
        label: 'Unwelcome advance',
        value: -6,
        decayPerDay: 2,
        maxStacks: 2
      }
    }
  },
  {
    id: 'confess',
    name: 'Confess Romantic Feelings',
    category: 'romantic',
    eligibilityCategory: 'romance',
    exclusivityDimension: 'emotional',
    skillId: 'diplomacy',
    baseDc: 14,
    patienceCost: 25,
    cooldownHours: 4,
    requiresPrivacy: false,
    minEncounterMomentum: 2,
    minOpinion: 20,
    requiredAxesMin: { affection: 15, attraction: 15 },
    forbiddenBondsAny: ['courting', 'lover', 'spouse'],
    consumesItemFromInventory: false,
    nonVerbal: false,
    onSuccess: {
      axisDeltas: { affection: 15, attraction: 15, loyalty: 10 },
      addBond: { bondKind: 'courting', strength: 65, reciprocal: true },
      opinionModifier: {
        modifierId: 'heartfelt_confession',
        label: 'Heartfelt confession',
        value: 15,
        decayPerDay: 1,
        maxStacks: 1
      }
    },
    onFailure: {
      axisDeltas: { affection: -5, attraction: -5 }
    }
  },
  {
    id: 'propose',
    name: 'Propose Vows of Commitment',
    category: 'romantic',
    eligibilityCategory: 'romance',
    exclusivityDimension: 'emotional',
    skillId: 'diplomacy',
    baseDc: 16,
    patienceCost: 30,
    cooldownHours: 6,
    requiresPrivacy: false,
    minEncounterMomentum: 3,
    minOpinion: 45,
    requiredAxesMin: { affection: 35, attraction: 25, loyalty: 25 },
    requiredBondsAny: ['courting', 'lover'],
    forbiddenBondsAny: ['spouse'],
    consumesItemFromInventory: false,
    nonVerbal: false,
    onSuccess: {
      axisDeltas: { affection: 20, loyalty: 25 },
      removeBondKind: 'courting',
      addBond: { bondKind: 'spouse', strength: 90, reciprocal: true },
      opinionModifier: {
        modifierId: 'sworn_vows',
        label: 'Sworn vows of commitment',
        value: 25,
        decayPerDay: 0,
        maxStacks: 1
      }
    },
    onFailure: {
      axisDeltas: { loyalty: -6, affection: -4 }
    }
  },
  {
    id: 'break_up',
    name: 'Break Off Relationship',
    category: 'romantic',
    eligibilityCategory: 'romance',
    patienceCost: 40,
    cooldownHours: 0,
    requiresPrivacy: false,
    requiredBondsAny: ['courting', 'lover', 'spouse', 'consort', 'concubine'],
    consumesItemFromInventory: false,
    nonVerbal: false,
    onSuccess: {
      axisDeltas: { affection: -25, loyalty: -20, resentment: 25 },
      removeBondKind: 'courting',
      addBond: { bondKind: 'ex_partner', strength: 50, reciprocal: true },
      opinionModifier: {
        modifierId: 'broken_heart',
        label: 'Ended relationship',
        value: -25,
        decayPerDay: 1,
        maxStacks: 1
      }
    }
  },
  {
    id: 'spend_the_night',
    name: 'Spend the Night Together',
    category: 'intimate',
    eligibilityCategory: 'intimacy',
    exclusivityDimension: 'physical',
    patienceCost: 25,
    cooldownHours: 6,
    requiresPrivacy: true,
    minOpinion: 25,
    requiredAxesMin: { attraction: 20 },
    consumesItemFromInventory: false,
    nonVerbal: false,
    onSuccess: {
      axisDeltas: { attraction: 15, affection: 12, loyalty: 10 },
      addBond: { bondKind: 'lover', strength: 75, reciprocal: true },
      opinionModifier: {
        modifierId: 'shared_intimacy',
        label: 'Spent an intimate night together',
        value: 18,
        decayPerDay: 1,
        maxStacks: 2
      }
    }
  },
  {
    id: 'intimidate',
    name: 'Intimidate',
    category: 'coercive',
    eligibilityCategory: 'general',
    skillId: 'intimidate',
    resistanceFacetKey: FacetBindingKey.IntimidationResist,
    baseDc: 12,
    patienceCost: 30,
    cooldownHours: 1,
    requiresPrivacy: false,
    consumesItemFromInventory: false,
    nonVerbal: true,
    onSuccess: {
      axisDeltas: { fear: 18, obedience: 12, affection: -8, resentment: 10 }
    },
    onFailure: {
      axisDeltas: { resentment: 15, respect: -8, affection: -10 }
    }
  },
  {
    id: 'persuade',
    name: 'Persuade',
    category: 'conversational',
    eligibilityCategory: 'general',
    skillId: 'diplomacy',
    resistanceFacetKey: FacetBindingKey.PersuasionResist,
    baseDc: 12,
    patienceCost: 20,
    cooldownHours: 1,
    requiresPrivacy: false,
    consumesItemFromInventory: false,
    nonVerbal: false,
    onSuccess: {
      axisDeltas: { loyalty: 10, respect: 8, affection: 5 },
      opinionModifier: {
        modifierId: 'convincing_argument',
        label: 'Convincing persuasion',
        value: 10,
        decayPerDay: 2,
        maxStacks: 2
      }
    },
    onFailure: {
      axisDeltas: { loyalty: -4 }
    }
  },
  {
    id: 'feint',
    name: 'Feint',
    category: 'coercive',
    eligibilityCategory: 'general',
    skillId: 'bluff',
    baseDc: 12,
    patienceCost: 20,
    cooldownHours: 0,
    requiresPrivacy: false,
    consumesItemFromInventory: false,
    nonVerbal: true,
    onSuccess: {
      axisDeltas: { loyalty: -6, respect: 4 }
    },
    onFailure: {
      axisDeltas: { respect: -4, loyalty: -4 }
    }
  },
  {
    id: 'soothe_beast',
    name: 'Soothe Wild Creature',
    category: 'beast',
    eligibilityCategory: 'taming',
    skillId: 'handle_animal',
    baseDc: 12,
    patienceCost: 15,
    cooldownHours: 0,
    requiresPrivacy: false,
    consumesItemFromInventory: false,
    nonVerbal: true,
    onSuccess: {
      axisDeltas: { loyalty: 20, affection: 15, fear: -15, resentment: -10 },
      opinionModifier: {
        modifierId: 'beast_soothed',
        label: 'Soothed with gentle handling',
        value: 25,
        decayPerDay: 1,
        maxStacks: 2
      }
    },
    onFailure: {
      axisDeltas: { fear: 10, resentment: 8 }
    }
  }
];

/**
 * Merges campaign `socialActions` with `DEFAULT_SOCIAL_ACTIONS` (campaign actions with the same ID override defaults).
 *
 * @param campaign Active CampaignData object.
 * @returns Merged list of `SocialActionDefinition` entries.
 */
export function resolveSocialActions(
  campaign: Readonly<CampaignData> | undefined
): ReadonlyArray<SocialActionDefinition> {
  const customMap = campaign?.socialActions;
  if (!customMap) return DEFAULT_SOCIAL_ACTIONS;
  const custom = Object.values(customMap);
  if (custom.length === 0) return DEFAULT_SOCIAL_ACTIONS;
  const customIds = new Set(custom.map((a) => a.id));
  return [...custom, ...DEFAULT_SOCIAL_ACTIONS.filter((a) => !customIds.has(a.id))];
}

/**
 * Looks up a single `SocialActionDefinition` by ID from the campaign or Console defaults.
 */
export function getSocialActionDefinition(
  campaign: Readonly<CampaignData> | undefined,
  actionId: string
): SocialActionDefinition | undefined {
  return resolveSocialActions(campaign).find((a) => a.id === actionId);
}

/**
 * Computes the monotonic elapsed world hour counter from `state.globalTurn` and `rules.worldClock`.
 */
export function getCurrentWorldHourCounter(state: Readonly<GameState>): number {
  const clock = getEffectiveWorldClockConfig(state as GameState);
  const secondsPerHour = MINUTES_PER_HOUR * SECONDS_PER_MINUTE;
  const elapsedSeconds = Math.max(0, state.globalTurn ?? 0) * Math.max(1, clock.secondsPerGlobalTurn);
  return Math.floor(elapsedSeconds / secondsPerHour);
}

/**
 * Resolves `npcId`'s current URR-style social patience (`0..100`) toward `initiatorId`, applying
 * passive hourly patience regeneration (`DEFAULT_PATIENCE_RECOVERY_PER_HOUR`) and checking lockouts.
 */
export function resolveActorSocialPatience(
  state: Readonly<GameState>,
  npcId: EntityId,
  initiatorId: EntityId
): {
  readonly currentPatience: number;
  readonly isExhaustedLockout: boolean;
  readonly currentHour: number;
  readonly edge: DirectedSocialEdge | undefined;
} {
  const currentHour = getCurrentWorldHourCounter(state);
  const edge = getDirectedSocialEdge(state, npcId, initiatorId);
  if (!edge) {
    return {
      currentPatience: DEFAULT_MAX_SOCIAL_PATIENCE,
      isExhaustedLockout: false,
      currentHour,
      edge: undefined
    };
  }

  const exhaustedUntil = edge.patienceExhaustedUntilHour;
  if (exhaustedUntil !== undefined && currentHour < exhaustedUntil) {
    return {
      currentPatience: 0,
      isExhaustedLockout: true,
      currentHour,
      edge
    };
  }

  const rawPatience =
    exhaustedUntil !== undefined && currentHour >= exhaustedUntil
      ? DEFAULT_MAX_SOCIAL_PATIENCE
      : (edge.currentPatience ?? DEFAULT_MAX_SOCIAL_PATIENCE);
  const lastUpdated = edge.lastPatienceUpdatedHour ?? currentHour;
  const elapsedHours = Math.max(0, currentHour - lastUpdated);
  const recovered = Math.min(
    DEFAULT_MAX_SOCIAL_PATIENCE,
    rawPatience + elapsedHours * DEFAULT_PATIENCE_RECOVERY_PER_HOUR
  );

  return {
    currentPatience: recovered,
    isExhaustedLockout: false,
    currentHour,
    edge
  };
}

/**
 * Evaluates whether `actionDef` should be exposed in the Stage 1 Dynamic Dialogue Hub and whether
 * its prerequisites (eligibility, bonds, opinion, momentum, cooldown, patience) are currently satisfied.
 */
export function evaluateSocialActionAvailability(
  state: Readonly<GameState>,
  initiatorId: EntityId,
  targetId: EntityId,
  actionDef: Readonly<SocialActionDefinition>
): SocialActionAvailabilityResult {
  if (actionDef.eligibilityCategory === 'intimacy' && state.campaign?.rules?.lifeSim?.intimacyMode === 'off') {
    return {
      available: false,
      visibleInHub: false,
      blockedReason: 'Intimacy actions are disabled in this campaign.'
    };
  }

  const eligibility = evaluateActorInterpersonalEligibility(
    state,
    initiatorId,
    targetId,
    actionDef.eligibilityCategory
  );
  if (!eligibility.allowed) {
    return {
      available: false,
      visibleInHub: false,
      ...(eligibility.reason !== undefined ? { blockedReason: eligibility.reason } : {})
    };
  }

  const activeBonds = getSocialBonds(state, targetId, initiatorId).map((b) => b.bondKind);
  if (actionDef.forbiddenBondsAny && actionDef.forbiddenBondsAny.some((b) => activeBonds.includes(b))) {
    return {
      available: false,
      visibleInHub: false,
      blockedReason: 'Incompatible with your current relationship bond.'
    };
  }
  if (
    actionDef.requiredBondsAny &&
    actionDef.requiredBondsAny.length > 0 &&
    !actionDef.requiredBondsAny.some((b) => activeBonds.includes(b))
  ) {
    return {
      available: false,
      visibleInHub: false,
      blockedReason: `Requires an existing bond (${actionDef.requiredBondsAny.join(' or ')}).`
    };
  }

  const patienceState = resolveActorSocialPatience(state, targetId, initiatorId);
  if (actionDef.patienceCost > 0 && (patienceState.isExhaustedLockout || patienceState.currentPatience <= 0)) {
    return {
      available: false,
      visibleInHub: true,
      blockedReason: 'Their social patience is exhausted for now.'
    };
  }

  const cooldownUntil = patienceState.edge?.actionCooldownsUntilHour?.[actionDef.id];
  if (cooldownUntil !== undefined && patienceState.currentHour < cooldownUntil) {
    return {
      available: false,
      visibleInHub: true,
      blockedReason: `On cooldown (${cooldownUntil - patienceState.currentHour}h remaining).`
    };
  }

  if (actionDef.minEncounterMomentum !== undefined) {
    const momentum = patienceState.edge?.encounterPositiveMomentum ?? 0;
    if (momentum < actionDef.minEncounterMomentum) {
      return {
        available: false,
        visibleInHub: false,
        blockedReason: `Requires ${actionDef.minEncounterMomentum} positive interactions first.`
      };
    }
  }

  const opinion = computeDirectedOpinion(state, targetId, initiatorId);
  if (actionDef.minOpinion !== undefined && opinion.total < actionDef.minOpinion) {
    return {
      available: false,
      visibleInHub: false,
      blockedReason: 'Their opinion of you is not yet high enough.'
    };
  }

  if (actionDef.requiredAxesMin) {
    const axes = patienceState.edge?.axes ?? {};
    for (const [axisKey, minVal] of Object.entries(actionDef.requiredAxesMin)) {
      if ((axes[axisKey] ?? 0) < minVal) {
        return {
          available: false,
          visibleInHub: false,
          blockedReason: `Requires higher ${axisKey} (${minVal}+).`
        };
      }
    }
  }

  if (actionDef.requiredAxesMax) {
    const axes = patienceState.edge?.axes ?? {};
    for (const [axisKey, maxVal] of Object.entries(actionDef.requiredAxesMax)) {
      if ((axes[axisKey] ?? 0) > maxVal) {
        return {
          available: false,
          visibleInHub: false,
          blockedReason: `Requires lower ${axisKey} (${maxVal} or less).`
        };
      }
    }
  }

  return {
    available: true,
    visibleInHub: true
  };
}

/**
 * Lists unequipped inventory item EntityIds owned by `actorId` that can be offered as gifts.
 */
export function getGiftableInventoryItems(
  state: Readonly<GameState>,
  actorId: EntityId
): ReadonlyArray<{
  readonly itemEntityId: EntityId;
  readonly itemId: string;
  readonly displayName: string;
  readonly tags: ReadonlyArray<string>;
}> {
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!inv || inv.items.length === 0) return [];
  const equip = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const equippedSet = new Set<EntityId>();
  if (equip) {
    for (const slot of equip.slots) {
      if (slot.equippedItem !== null) equippedSet.add(slot.equippedItem);
    }
  }

  const result: Array<{
    readonly itemEntityId: EntityId;
    readonly itemId: string;
    readonly displayName: string;
    readonly tags: ReadonlyArray<string>;
  }> = [];

  for (const itemEntityId of inv.items) {
    if (equippedSet.has(itemEntityId)) continue;
    const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) continue;
    const itemDef = state.campaign.items[itemComp.itemId];
    const itemTags = (getComponent(state, itemEntityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    const combinedTags = Array.from(
      new Set([...itemTags, ...(itemDef?.tags ?? []), `item:${itemComp.itemId}`, itemComp.itemId])
    );
    result.push({
      itemEntityId,
      itemId: itemComp.itemId,
      displayName: resolveEntityDisplayName(state, itemEntityId, itemDef?.name ?? itemComp.itemId),
      tags: combinedTags
    });
  }

  return result;
}

function evaluateGiftTagAffinity(
  state: Readonly<GameState>,
  recipientId: EntityId,
  itemTags: ReadonlyArray<string>
): 'loved' | 'liked' | 'neutral' | 'disliked' {
  const prefs = getComponent(state, recipientId, ComponentType.Preferences) as PreferencesComponent | undefined;
  if (!prefs) return 'liked';

  for (const tag of itemTags) {
    if (prefs.tabooTags.includes(tag)) {
      return 'disliked';
    }
  }

  let bestAffinity: number | undefined;
  let worstAffinity: number | undefined;
  for (const tag of itemTags) {
    const val = prefs.tagAffinities[tag];
    if (val === undefined) continue;
    if (bestAffinity === undefined || val > bestAffinity) bestAffinity = val;
    if (worstAffinity === undefined || val < worstAffinity) worstAffinity = val;
  }

  if (worstAffinity !== undefined && worstAffinity <= GIFT_DISLIKED_AFFINITY_THRESHOLD) {
    return 'disliked';
  }
  if (bestAffinity !== undefined && bestAffinity >= GIFT_LOVED_AFFINITY_THRESHOLD) {
    return 'loved';
  }
  if (bestAffinity !== undefined && bestAffinity >= GIFT_LIKED_AFFINITY_THRESHOLD) {
    return 'liked';
  }
  return 'liked';
}

function consumeOneGiftItemFromInventory(state: GameState, giverId: EntityId, itemEntityId: EntityId): GameState {
  const inv = getComponent(state, giverId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!inv) return state;

  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (itemComp?.charges !== undefined && itemComp.charges > 1) {
    return addComponent(state, itemEntityId, {
      ...itemComp,
      charges: itemComp.charges - 1
    });
  }

  let nextState = addComponent(state, giverId, {
    ...inv,
    items: inv.items.filter((id) => id !== itemEntityId)
  });
  nextState = removeEntity(nextState, itemEntityId);
  return nextState;
}

function applySocialActionOutcomeEffects(
  state: GameState,
  targetId: EntityId,
  initiatorId: EntityId,
  outcomeSpec: Readonly<SocialActionOpinionOutcome> | undefined,
  extraRemoveBondKinds: ReadonlyArray<string> = []
): GameState {
  let nextState = state;
  if (outcomeSpec?.axisDeltas) {
    for (const [axisKey, delta] of Object.entries(outcomeSpec.axisDeltas)) {
      if (delta === 0) continue;
      nextState = adjustDirectedSocialAxis(nextState, targetId, initiatorId, axisKey, delta);
    }
  }

  if (outcomeSpec?.opinionModifier) {
    const mod = outcomeSpec.opinionModifier;
    nextState = addOpinionModifier(nextState, targetId, initiatorId, {
      modifierId: mod.modifierId,
      label: mod.label,
      value: mod.value,
      decayPerDay: mod.decayPerDay,
      ...(mod.maxStacks !== undefined ? { maxStacks: mod.maxStacks } : {})
    });
  }

  const removeKinds = new Set<string>(extraRemoveBondKinds);
  if (outcomeSpec?.removeBondKind) removeKinds.add(outcomeSpec.removeBondKind);
  for (const kind of removeKinds) {
    nextState = removeSocialBond(nextState, targetId, initiatorId, kind);
    nextState = removeSocialBond(nextState, initiatorId, targetId, kind);
  }

  if (outcomeSpec?.addBond) {
    nextState = addOrUpdateSocialBond(nextState, targetId, initiatorId, {
      bondKind: outcomeSpec.addBond.bondKind,
      strength: outcomeSpec.addBond.strength
    });
    if (outcomeSpec.addBond.reciprocal) {
      nextState = addOrUpdateSocialBond(nextState, initiatorId, targetId, {
        bondKind: outcomeSpec.addBond.bondKind,
        strength: outcomeSpec.addBond.strength
      });
    }
  }

  nextState = reconcileGrudgeIfForgiven(nextState, targetId, initiatorId);
  return nextState;
}

function updateActiveDialogueReplyIfPresent(state: GameState, targetId: EntityId, replyText: string): GameState {
  if (!state.activeDialogue || state.activeDialogue.npcEntityId !== targetId) {
    return state;
  }
  return {
    ...state,
    activeDialogue: {
      ...state.activeDialogue,
      textOverride: replyText
    }
  };
}

/**
 * Canonical SPOC for executing any declarative interpersonal, romantic, gift, coercive, or beast-handling
 * social action (`Rule #23`).
 *
 * Enforces:
 * 1. Cartridge interpersonal eligibility (`evaluateActorInterpersonalEligibility`) & `rules.lifeSim.intimacyMode`.
 * 2. URR-style conversation patience stamina (`patienceCost`, hourly recovery, lockout window).
 * 3. Per-action cooldowns (`cooldownHours`).
 * 4. Spatial privacy check (`requiresPrivacy` via `evaluateLocationPrivacy`).
 * 5. AwSW-style encounter momentum, minimum opinion, axis, and bond prerequisites.
 * 6. Gift item consumption & `PreferencesComponent` tag affinity matching (`loved` / `liked` / `disliked`).
 * 7. Ruleset skill check / facet-weighted contest resolution.
 * 8. Multi-dimensional exclusivity breach evaluation & witness LoS grudge/betrayal escalation.
 * 9. Stage 2 Ruskin procedural reply composition.
 *
 * @param state Current immutable GameState.
 * @param initiatorId Initiating actor EntityId (typically the player).
 * @param targetId Target NPC or creature EntityId.
 * @param actionId Canonical social action identifier (e.g. `'chat'`, `'flirt'`, `'gift'`, `'spend_the_night'`).
 * @param options Optional gift item or tool metadata.
 * @returns Structured `ExecuteSocialActionResult`.
 */
export function executeSocialAction(
  state: GameState,
  initiatorId: EntityId,
  targetId: EntityId,
  actionId: string,
  options: ExecuteSocialActionOptions = {}
): ExecuteSocialActionResult {
  const actionDef = getSocialActionDefinition(state.campaign, actionId);
  if (!actionDef) {
    const msg = `Unknown social action "${actionId}".`;
    return {
      state: addMessage(state, msg, MessageLogCategory.System),
      success: false,
      outcome: 'blocked',
      replyText: msg,
      blockedReason: msg,
      events: []
    };
  }

  // 1. Check intimacyMode & Cartridge Interpersonal Eligibility
  if (actionDef.eligibilityCategory === 'intimacy' && state.campaign?.rules?.lifeSim?.intimacyMode === 'off') {
    const reason = 'Intimacy actions are disabled in this campaign.';
    return {
      state: addMessage(state, reason, MessageLogCategory.System),
      success: false,
      outcome: 'blocked',
      replyText: reason,
      blockedReason: reason,
      events: []
    };
  }

  const eligibility = evaluateActorInterpersonalEligibility(
    state,
    initiatorId,
    targetId,
    actionDef.eligibilityCategory
  );
  if (!eligibility.allowed) {
    const reason = eligibility.reason ?? 'That social action is not possible with this target.';
    return {
      state: addMessage(state, reason, MessageLogCategory.System),
      success: false,
      outcome: 'blocked',
      replyText: reason,
      blockedReason: reason,
      events: []
    };
  }

  // 2. Check URR Social Patience & Lockout
  const patienceState = resolveActorSocialPatience(state, targetId, initiatorId);
  if (actionDef.patienceCost > 0 && (patienceState.isExhaustedLockout || patienceState.currentPatience <= 0)) {
    const composed = composeProceduralDialogueLine(state, targetId, initiatorId, 'patience_exhausted', {
      socialActionId: actionId,
      actionOutcome: 'rejected'
    });
    let nextState = updateActiveDialogueReplyIfPresent(state, targetId, composed.text);
    nextState = addMessage(nextState, composed.text, MessageLogCategory.Flavor);
    return {
      state: nextState,
      success: false,
      outcome: 'blocked',
      replyText: composed.text,
      blockedReason: 'Their social patience is exhausted for now.',
      events: []
    };
  }

  // 3. Check Per-Action Cooldown
  const cooldownUntil = patienceState.edge?.actionCooldownsUntilHour?.[actionId];
  if (cooldownUntil !== undefined && patienceState.currentHour < cooldownUntil) {
    const remaining = cooldownUntil - patienceState.currentHour;
    const reason = `${actionDef.name} is on cooldown (${remaining}h remaining).`;
    let nextState = updateActiveDialogueReplyIfPresent(state, targetId, reason);
    nextState = addMessage(nextState, reason, MessageLogCategory.System);
    return {
      state: nextState,
      success: false,
      outcome: 'blocked',
      replyText: reason,
      blockedReason: reason,
      events: []
    };
  }

  const initiatorPos = (getComponent(state, initiatorId, ComponentType.Position) as PositionComponent | undefined) ??
    (getComponent(state, targetId, ComponentType.Position) as PositionComponent | undefined) ?? {
      type: ComponentType.Position,
      x: 0,
      y: 0,
      z: 0
    };

  // 4. Check Spatial Privacy (`requiresPrivacy`)
  if (actionDef.requiresPrivacy) {
    const privacy = evaluateLocationPrivacy(state, state.currentAreaId, initiatorPos, [initiatorId, targetId]);
    if (!privacy.isPrivate) {
      const composed = composeProceduralDialogueLine(state, targetId, initiatorId, 'privacy_refusal', {
        socialActionId: actionId,
        actionOutcome: 'rejected'
      });
      let nextState = updateActiveDialogueReplyIfPresent(state, targetId, composed.text);
      nextState = addMessage(nextState, composed.text, MessageLogCategory.Flavor);
      return {
        state: nextState,
        success: false,
        outcome: 'blocked',
        replyText: composed.text,
        blockedReason: privacy.reason ?? 'Requires a private location away from witnesses.',
        events: []
      };
    }
  }

  // 5. Check Momentum, Opinion, Axis & Bond Prerequisites
  if (actionDef.minEncounterMomentum !== undefined) {
    const momentum = patienceState.edge?.encounterPositiveMomentum ?? 0;
    if (momentum < actionDef.minEncounterMomentum) {
      const composed = composeProceduralDialogueLine(state, targetId, initiatorId, 'social_reject', {
        socialActionId: actionId,
        actionOutcome: 'rejected'
      });
      let nextState = updateActiveDialogueReplyIfPresent(state, targetId, composed.text);
      nextState = addMessage(nextState, composed.text, MessageLogCategory.Flavor);
      return {
        state: nextState,
        success: false,
        outcome: 'blocked',
        replyText: composed.text,
        blockedReason: `Requires ${actionDef.minEncounterMomentum} positive interactions first.`,
        events: []
      };
    }
  }

  const currentOpinion = computeDirectedOpinion(state, targetId, initiatorId);
  if (actionDef.minOpinion !== undefined && currentOpinion.total < actionDef.minOpinion) {
    const composed = composeProceduralDialogueLine(state, targetId, initiatorId, 'social_reject', {
      socialActionId: actionId,
      actionOutcome: 'rejected'
    });
    let nextState = updateActiveDialogueReplyIfPresent(state, targetId, composed.text);
    nextState = addMessage(nextState, composed.text, MessageLogCategory.Flavor);
    return {
      state: nextState,
      success: false,
      outcome: 'blocked',
      replyText: composed.text,
      blockedReason: 'Their opinion of you is not yet high enough.',
      events: []
    };
  }

  if (actionDef.requiredAxesMin) {
    const axes = patienceState.edge?.axes ?? {};
    for (const [axisKey, minVal] of Object.entries(actionDef.requiredAxesMin)) {
      if ((axes[axisKey] ?? 0) < minVal) {
        const composed = composeProceduralDialogueLine(state, targetId, initiatorId, 'social_reject', {
          socialActionId: actionId,
          actionOutcome: 'rejected'
        });
        let nextState = updateActiveDialogueReplyIfPresent(state, targetId, composed.text);
        nextState = addMessage(nextState, composed.text, MessageLogCategory.Flavor);
        return {
          state: nextState,
          success: false,
          outcome: 'blocked',
          replyText: composed.text,
          blockedReason: `Requires higher ${axisKey} (${minVal}+).`,
          events: []
        };
      }
    }
  }

  if (actionDef.requiredAxesMax) {
    const axes = patienceState.edge?.axes ?? {};
    for (const [axisKey, maxVal] of Object.entries(actionDef.requiredAxesMax)) {
      if ((axes[axisKey] ?? 0) > maxVal) {
        const composed = composeProceduralDialogueLine(state, targetId, initiatorId, 'social_reject', {
          socialActionId: actionId,
          actionOutcome: 'rejected'
        });
        let nextState = updateActiveDialogueReplyIfPresent(state, targetId, composed.text);
        nextState = addMessage(nextState, composed.text, MessageLogCategory.Flavor);
        return {
          state: nextState,
          success: false,
          outcome: 'blocked',
          replyText: composed.text,
          blockedReason: `Requires lower ${axisKey} (${maxVal} or below).`,
          events: []
        };
      }
    }
  }

  const currentBonds = getSocialBonds(state, targetId, initiatorId).map((b) => b.bondKind);
  if (
    actionDef.requiredBondsAny &&
    actionDef.requiredBondsAny.length > 0 &&
    !actionDef.requiredBondsAny.some((b) => currentBonds.includes(b))
  ) {
    const reason = `Requires an existing bond (${actionDef.requiredBondsAny.join(' or ')}).`;
    let nextState = updateActiveDialogueReplyIfPresent(state, targetId, reason);
    nextState = addMessage(nextState, reason, MessageLogCategory.System);
    return {
      state: nextState,
      success: false,
      outcome: 'blocked',
      replyText: reason,
      blockedReason: reason,
      events: []
    };
  }

  let nextState = state;
  let giftAffinity: 'loved' | 'liked' | 'neutral' | 'disliked' | undefined;
  let giftItemName: string | undefined;

  // 6. Handle Gift Item Consumption & Tag Affinity Matching
  if (actionDef.consumesItemFromInventory) {
    const giftable = getGiftableInventoryItems(nextState, initiatorId);
    const chosenGift =
      (options.giftItemEntityId !== undefined
        ? giftable.find((g) => g.itemEntityId === options.giftItemEntityId)
        : undefined) ??
      (options.giftItemId !== undefined
        ? giftable.find(
            (g) => g.itemId === String(options.giftItemId) || String(g.itemEntityId) === String(options.giftItemId)
          )
        : undefined) ??
      giftable[0];

    if (!chosenGift) {
      const reason = 'You have no suitable gift item in your inventory.';
      nextState = updateActiveDialogueReplyIfPresent(nextState, targetId, reason);
      nextState = addMessage(nextState, reason, MessageLogCategory.System);
      return {
        state: nextState,
        success: false,
        outcome: 'blocked',
        replyText: reason,
        blockedReason: reason,
        events: []
      };
    }

    giftItemName = chosenGift.displayName;
    giftAffinity = evaluateGiftTagAffinity(nextState, targetId, chosenGift.tags);
    nextState = consumeOneGiftItemFromInventory(nextState, initiatorId, chosenGift.itemEntityId);
  }

  // 7. Resolve Skill Check or Facet-Weighted Contest
  let actionSucceeded = true;
  let skillBreakdownPrefix = '';

  if (actionDef.consumesItemFromInventory && giftAffinity !== undefined) {
    actionSucceeded = giftAffinity !== 'disliked';
  } else if (actionDef.skillId !== undefined || actionDef.resistanceFacetKey !== undefined) {
    const npcMemory = getComponent(nextState, targetId, ComponentType.Memory) as MemoryComponent | undefined;
    const initiatorTraits = getComponent(nextState, initiatorId, ComponentType.Traits) as TraitsComponent | undefined;
    const traitBonus = resolveSocialTraitBonus(initiatorTraits?.traits, nextState.campaign.rules.psychology, actionId);
    const resistKey =
      actionDef.resistanceFacetKey === FacetBindingKey.IntimidationResist
        ? FacetBindingKey.IntimidationResist
        : actionDef.resistanceFacetKey === FacetBindingKey.PersuasionResist
          ? FacetBindingKey.PersuasionResist
          : undefined;
    const npcResistance =
      resistKey !== undefined
        ? resolveBoundFacetValue(npcMemory?.facets, nextState.campaign.rules.psychology, resistKey)
        : DEFAULT_FACET_NEUTRAL;

    const baseDc = actionDef.baseDc ?? 12;
    const activeRuleset = getActiveRuleset(nextState);
    if (actionDef.skillId !== undefined && activeRuleset.evaluateDialogueSkillCheck) {
      const facetDcOffset = Math.round((npcResistance - DEFAULT_FACET_NEUTRAL - traitBonus) / 5);
      const effectiveDc = Math.max(5, baseDc + facetDcOffset);
      const checkRes = activeRuleset.evaluateDialogueSkillCheck(
        nextState,
        initiatorId,
        targetId,
        actionDef.skillId,
        effectiveDc
      );
      nextState = checkRes.state;
      actionSucceeded = checkRes.success;
      skillBreakdownPrefix = checkRes.breakdown;
    } else {
      let initiatorPower = SOCIAL_CONTEST_BASE_POWER;
      initiatorPower += getEffectiveStandingBetween(nextState, targetId, initiatorId);
      initiatorPower += traitBonus;

      const axes = patienceState.edge?.axes ?? {};
      if (actionId === 'intimidate') {
        const fear = axes[RelationshipAxisKey.Fear] ?? 0;
        if (fear > 0) initiatorPower += fear * SOCIAL_AXIS_POWER_WEIGHT;
      } else if (actionId === 'persuade') {
        const respect = axes[RelationshipAxisKey.Respect] ?? 0;
        if (respect > 0) initiatorPower += respect * SOCIAL_AXIS_POWER_WEIGHT;
      }

      const roll = rng.getUniform() * SOCIAL_RNG_ROLL_RANGE;
      actionSucceeded = initiatorPower + roll >= npcResistance;
    }
  }

  // 8. Evaluate Multi-Dimensional Bond Exclusivity Breaches BEFORE mutating new bonds so existing dyad count is accurate
  const detectedBreaches =
    actionSucceeded && actionDef.exclusivityDimension !== undefined
      ? evaluateActorBondExclusivityBreaches(nextState, initiatorId, targetId, actionDef.exclusivityDimension)
      : [];

  // 9. Apply Axis Deltas, Opinion Modifiers, Bond Changes & Session Markup
  if (actionDef.consumesItemFromInventory && giftAffinity !== undefined) {
    if (giftAffinity === 'loved') {
      nextState = adjustDirectedSocialAxis(
        nextState,
        targetId,
        initiatorId,
        RelationshipAxisKey.Affection,
        GIFT_LOVED_AFFECTION_DELTA
      );
      nextState = addOpinionModifier(nextState, targetId, initiatorId, {
        modifierId: 'gift_loved',
        label: `Loved gift (${giftItemName ?? 'gift'})`,
        value: GIFT_LOVED_OPINION_DELTA,
        decayPerDay: DEFAULT_GIFT_OPINION_DECAY_PER_DAY,
        maxStacks: 3
      });
      nextState = reconcileGrudgeIfForgiven(nextState, targetId, initiatorId);
    } else if (giftAffinity === 'liked' || giftAffinity === 'neutral') {
      nextState = adjustDirectedSocialAxis(
        nextState,
        targetId,
        initiatorId,
        RelationshipAxisKey.Affection,
        GIFT_LIKED_AFFECTION_DELTA
      );
      nextState = addOpinionModifier(nextState, targetId, initiatorId, {
        modifierId: 'gift_liked',
        label: `Thoughtful gift (${giftItemName ?? 'gift'})`,
        value: GIFT_LIKED_OPINION_DELTA,
        decayPerDay: DEFAULT_GIFT_OPINION_DECAY_PER_DAY,
        maxStacks: 3
      });
      nextState = reconcileGrudgeIfForgiven(nextState, targetId, initiatorId);
    } else {
      nextState = adjustDirectedSocialAxis(
        nextState,
        targetId,
        initiatorId,
        RelationshipAxisKey.Affection,
        GIFT_DISLIKED_AFFECTION_DELTA
      );
      nextState = adjustDirectedSocialAxis(
        nextState,
        targetId,
        initiatorId,
        RelationshipAxisKey.Resentment,
        GIFT_DISLIKED_RESENTMENT_DELTA
      );
      nextState = addOpinionModifier(nextState, targetId, initiatorId, {
        modifierId: 'gift_disliked',
        label: `Offensive gift (${giftItemName ?? 'gift'})`,
        value: GIFT_DISLIKED_OPINION_DELTA,
        decayPerDay: DEFAULT_GIFT_OPINION_DECAY_PER_DAY,
        maxStacks: 3
      });
    }
  } else {
    const extraRemoveBonds = actionId === 'break_up' ? ['courting', 'lover', 'spouse', 'consort', 'concubine'] : [];
    nextState = applySocialActionOutcomeEffects(
      nextState,
      targetId,
      initiatorId,
      actionSucceeded ? actionDef.onSuccess : actionDef.onFailure,
      actionSucceeded ? extraRemoveBonds : []
    );
  }

  // Update merchant sessionMarkupModifier on intimidate / persuade for trade parity
  if (actionId === 'intimidate' || actionId === 'persuade') {
    const npcMemory = getComponent(nextState, targetId, ComponentType.Memory) as MemoryComponent | undefined;
    if (npcMemory) {
      const currentMod = npcMemory.sessionMarkupModifier ?? 0;
      const nextMarkup = actionSucceeded
        ? clampSessionMarkup(Math.min(currentMod, currentMod + SOCIAL_FAVORABLE_MARKUP_DELTA))
        : clampSessionMarkup(Math.max(currentMod, currentMod + SOCIAL_UNFAVORABLE_MARKUP_DELTA));
      nextState = addComponent(nextState, targetId, {
        ...npcMemory,
        sessionMarkupModifier: nextMarkup,
        ...(actionId === 'intimidate'
          ? { timesIntimidated: (npcMemory.timesIntimidated ?? 0) + 1 }
          : { timesTalked: (npcMemory.timesTalked ?? 0) + 1 })
      });
    }
  }

  // 10. Update URR Patience, Cooldowns, and AwSW Encounter Momentum on the DirectedSocialEdge
  const nextPatience = Math.max(0, patienceState.currentPatience - actionDef.patienceCost);
  const nextExhaustedUntil =
    actionDef.patienceCost > 0 && nextPatience <= 0
      ? patienceState.currentHour + DEFAULT_PATIENCE_LOCKOUT_HOURS
      : undefined;
  const existingCooldowns = patienceState.edge?.actionCooldownsUntilHour ?? {};
  const nextCooldowns =
    actionDef.cooldownHours > 0
      ? {
          ...existingCooldowns,
          [actionId]: patienceState.currentHour + actionDef.cooldownHours
        }
      : existingCooldowns;
  const prevMomentum = patienceState.edge?.encounterPositiveMomentum ?? 0;
  const isPositiveAction =
    actionSucceeded && actionId !== 'insult' && actionId !== 'break_up' && actionId !== 'intimidate';
  const nextMomentum = isPositiveAction ? prevMomentum + 1 : Math.max(0, prevMomentum - 1);

  nextState = updateDirectedSocialEdgeConversationState(nextState, targetId, initiatorId, {
    currentPatience: nextPatience,
    lastPatienceUpdatedHour: patienceState.currentHour,
    ...(nextExhaustedUntil !== undefined
      ? { patienceExhaustedUntilHour: nextExhaustedUntil }
      : { clearPatienceExhaustedUntilHour: true }),
    actionCooldownsUntilHour: nextCooldowns,
    encounterPositiveMomentum: nextMomentum
  });

  // 11. Compose Stage 2 Procedural Reply
  let replyCategory = actionSucceeded ? 'social_reply' : 'social_reject';
  if (actionDef.consumesItemFromInventory && giftAffinity !== undefined) {
    replyCategory =
      giftAffinity === 'loved' ? 'gift_loved' : giftAffinity === 'disliked' ? 'gift_disliked' : 'gift_liked';
  } else if (actionId === 'soothe_beast') {
    replyCategory = actionSucceeded ? 'beast_soothed' : 'beast_wary';
  }

  const composed = composeProceduralDialogueLine(nextState, targetId, initiatorId, replyCategory, {
    socialActionId: actionId,
    actionOutcome: actionSucceeded ? 'success' : 'failure',
    ...(giftAffinity !== undefined ? { giftAffinity } : {}),
    ...(giftItemName !== undefined ? { giftItemName } : {})
  });

  let finalReplyText = skillBreakdownPrefix ? `${skillBreakdownPrefix}\n\n${composed.text}` : composed.text;

  // 12. Apply Multi-Dimensional Bond Exclusivity Breach Consequences when witnessed in 3D LoS
  if (detectedBreaches.length > 0) {
    const losWitnesses = new Set<EntityId>(
      evaluateLocationPrivacy(nextState, nextState.currentAreaId, initiatorPos, [initiatorId, targetId], {
        privacyModeOverride: 'strict_spatial_los'
      }).witnessIds
    );

    for (const breach of detectedBreaches) {
      const partnerId = breach.aggrievedPartnerId;
      const unfaithfulActorId = breach.actorWhoBreachedId;
      const otherActorId = breach.thirdPartyId;
      const witnessedInLoS = losWitnesses.has(partnerId);
      if (!witnessedInLoS) continue;

      for (const [axisKey, delta] of Object.entries(breach.breachAxisDeltas)) {
        if (delta === 0) continue;
        nextState = adjustDirectedSocialAxis(nextState, partnerId, unfaithfulActorId, axisKey, delta);
      }

      nextState = addOpinionModifier(nextState, partnerId, unfaithfulActorId, {
        modifierId: breach.breachModifierId,
        label: breach.breachModifierLabel,
        value: breach.breachOpinionValue,
        decayPerDay: 1,
        maxStacks: 2
      });

      if (breach.witnessAddsPersonalGrudge) {
        const partnerMem = getComponent(nextState, partnerId, ComponentType.Memory) as MemoryComponent | undefined;
        if (partnerMem) {
          const unfaithfulKey = String(unfaithfulActorId);
          const nextGrudges = partnerMem.grudges.includes(unfaithfulKey)
            ? partnerMem.grudges
            : [...partnerMem.grudges, unfaithfulKey];
          nextState = addComponent(nextState, partnerId, {
            ...partnerMem,
            grudges: nextGrudges,
            timesBetrayed: (partnerMem.timesBetrayed ?? 0) + 1
          });
        }
      }

      const betrayedPartnerName = resolveEntityDisplayName(nextState, partnerId, 'A betrayed partner');
      const confrontation = composeProceduralDialogueLine(
        nextState,
        otherActorId,
        unfaithfulActorId,
        'exclusivity_confrontation',
        {
          socialActionId: actionId,
          exclusivityBreachDimension: breach.dimension,
          betrayedPartnerName
        }
      );
      finalReplyText = `${finalReplyText}\n\n${confrontation.text}`;
      nextState = addMessage(nextState, confrontation.text, MessageLogCategory.CombatHit);
    }
  }

  nextState = updateActiveDialogueReplyIfPresent(nextState, targetId, finalReplyText);
  nextState = addMessage(nextState, composed.text, MessageLogCategory.Flavor);

  const event: ApplyResolvedEvent = {
    type: GameEventType.ApplyResolved,
    entityId: initiatorId,
    verb: actionId,
    target: { type: 'entity', entityId: targetId },
    ...(options.toolEntityId !== undefined ? { toolEntityId: options.toolEntityId } : {})
  };

  return {
    state: nextState,
    success: actionSucceeded,
    outcome: actionSucceeded ? 'success' : 'failure',
    replyText: finalReplyText,
    events: [event as unknown as GameEvent]
  };
}
