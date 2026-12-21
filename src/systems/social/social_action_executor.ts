import {
  DEFAULT_ADULT_TAMING_BOND_THRESHOLD,
  DEFAULT_BEAST_CARE_NEED_IDS,
  FOOD_TAMING_BASE_BOND_GAIN,
  FOOD_TAMING_LOVED_BONUS_GAIN,
  MAX_BOND_STRENGTH,
  MIN_BOND_STRENGTH,
  SOOTHE_BEAST_BOND_GAIN,
  WILD_EMPATHY_BOND_GAIN
} from '../../constants/lifecycle.constants.ts';
import {
  DEFAULT_FACET_NEUTRAL,
  FacetBindingKey,
  RelationshipAxisKey,
  SOCIAL_AXIS_POWER_WEIGHT,
  SOCIAL_CONTEST_BASE_POWER,
  ThoughtSlot
} from '../../constants/personality.constants.ts';
import {
  DEED_OPINION_DECAY_PER_DAY,
  DEED_OPINION_DURATION_TURNS,
  DEED_TAG,
  DEFAULT_MAX_SOCIAL_PATIENCE,
  DEFAULT_PATIENCE_LOCKOUT_HOURS,
  DEFAULT_PATIENCE_RECOVERY_PER_HOUR,
  GIFT_DISLIKED_AFFECTION_DELTA,
  GIFT_DISLIKED_OPINION_DELTA,
  GIFT_DISLIKED_RESENTMENT_DELTA,
  GIFT_LIKED_AFFECTION_DELTA,
  GIFT_LIKED_OPINION_DELTA,
  GIFT_LOVED_AFFECTION_DELTA,
  GIFT_LOVED_OPINION_DELTA,
  HOOK_STRONG_CALL_IN_MARKUP_DELTA,
  HOOK_WEAK_CALL_IN_MARKUP_DELTA,
  OPINION_MOD_SECRET_EXPOSED_ID,
  OPINION_MOD_SECRET_EXPOSED_VALUE
} from '../../constants/social.constants.ts';
import { MINUTES_PER_HOUR, SECONDS_PER_MINUTE } from '../../constants/world_clock.constants.ts';
import { addComponent, getComponent, isPlayerEntity, removeComponent, removeEntity } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { rng } from '../../core/rng.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import type {
  ExclusivityDimension,
  SocialActionDefinition,
  SocialActionOpinionOutcome
} from '../../types/campaign/social.ts';
import {
  type AgreementComponent,
  ComponentType,
  type ControllerLinkComponent,
  type DirectedSocialEdge,
  type EquipmentComponent,
  type FactionComponent,
  type InventoryComponent,
  type ItemComponent,
  type MemoryComponent,
  type PositionComponent,
  type PreferencesComponent,
  type TagsComponent,
  type TemplateComponent,
  type TraitsComponent
} from '../../types/components.types.ts';
import {
  GameEventType,
  type ApplyResolvedEvent,
  type ClueDiscoveredEvent,
  type GameEvent
} from '../../types/events.types.ts';
import type { EntityId, GameState, HookRecord, SecretRecord } from '../../types/game-state.types.ts';
import { resolveBoundFacetValue, resolveSocialTraitBonus } from '../../utils/psychology_facets.ts';
import { clampSessionMarkup } from '../../utils/trade.ts';
import { updateControllerLink } from '../companion_commands.system.ts';
import { isActorJuvenileByLifeCycle } from '../lifecycle/age_stage.system.ts';
import { resolveReproductionAttempt } from '../lifecycle/reproduction.system.ts';
import { reportActorActionBlocked } from '../feedback.system.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { linkAliasBountiesToTrueActor } from '../crime.system.ts';
import { addTimedThought, resolveConfiguredThought } from '../psychology/thoughts.system.ts';
import { evaluateWitnessedDeed } from '../reputation.system.ts';
import { getEffectiveWorldClockConfig } from '../world_clock.system.ts';
import { collectConsoleActorSemanticTags } from '../environment_tags.ts';
import { evaluateActorDialogueComprehension } from '../language.system.ts';
import { resolveAreaSettlementCategory } from '../macro/settlement_registry.ts';
import { applyStatusEffect } from '../status-effect.system.ts';
import { evaluateActorBondExclusivityBreaches, evaluateActorInterpersonalEligibility } from './exclusivity.ts';
import {
  computeDirectedOpinion,
  reconcileGrudgeIfForgiven,
  resolveEffectiveActorAttitude
} from './opinion_calculator.ts';
import { evaluateLocationPrivacy } from './privacy.ts';
import { composeProceduralDialogueLine } from './procedural_dialogue.ts';
import {
  addSecretKnower,
  consumeHook,
  getHookSocialCheckBonuses,
  getKnownUnexposedSecretsAbout,
  getStrongestUsableHook,
  getUsableHooksBetween,
  grantHook,
  markSecretExposed,
  recordSecret,
  resolveHookStrengthForSecret
} from './secrets_hooks.system.ts';
import {
  addOpinionModifier,
  addOrUpdateSocialBond,
  addTemporaryAttitudeShift,
  adjustDirectedSocialAxis,
  getDirectedSocialEdge,
  getEffectiveStandingBetween,
  getSocialBonds,
  removeSocialBond,
  updateDirectedSocialEdgeConversationState
} from './social_graph.system.ts';
import { evaluateItemTagAffinity } from './tag_affinity.ts';

const SOCIAL_RNG_ROLL_RANGE = 20;
const SOCIAL_FAVORABLE_MARKUP_DELTA = -0.2;

function reportSocialBlocked(
  state: GameState,
  initiatorId: EntityId,
  targetId: EntityId,
  headText: string,
  logMessage: string,
  logCategory: MessageLogCategory,
  updateReply = false
): GameState {
  const withReply = updateReply ? updateActiveDialogueReplyIfPresent(state, targetId, logMessage) : state;
  if (isPlayerEntity(withReply, initiatorId)) {
    return reportActorActionBlocked(withReply, initiatorId, {
      headText,
      logMessage,
      logCategory
    });
  }
  return addMessage(withReply, logMessage, logCategory);
}
const SOCIAL_UNFAVORABLE_MARKUP_DELTA = 0.2;
const DEFAULT_GIFT_OPINION_DECAY_PER_DAY = 2;
const EXCLUSIVITY_BREACH_SECRET_SEVERITY = 65;
const SCHEME_CONFESSION_SECRET_SEVERITY = 80;
const MIN_EFFECTIVE_SOCIAL_DC = 5;

/** Options accepted by `executeSocialAction`. */
export interface ExecuteSocialActionOptions {
  readonly giftItemEntityId?: EntityId | undefined;
  readonly giftItemId?: string | number | undefined;
  readonly toolEntityId?: EntityId | undefined;
  readonly secretId?: string | undefined;
  readonly useHookId?: string | undefined;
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
  },
  {
    id: 'feed_wild_beast',
    name: 'Offer Food to Wild Creature',
    category: 'beast',
    eligibilityCategory: 'taming',
    patienceCost: 10,
    cooldownHours: 0,
    requiresPrivacy: false,
    consumesItemFromInventory: true,
    nonVerbal: true,
    onSuccess: {
      axisDeltas: { loyalty: 18, affection: 18, fear: -12 },
      opinionModifier: {
        modifierId: 'beast_fed',
        label: 'Fed tasty food by hand',
        value: 20,
        decayPerDay: 1,
        maxStacks: 3
      }
    }
  },
  {
    id: 'wild_empathy',
    name: 'Use Wild Empathy',
    category: 'beast',
    eligibilityCategory: 'taming',
    patienceCost: 15,
    cooldownHours: 0,
    requiresPrivacy: false,
    consumesItemFromInventory: false,
    nonVerbal: true,
    onSuccess: {
      axisDeltas: { loyalty: 20, affection: 20, fear: -20, resentment: -15 },
      opinionModifier: {
        modifierId: 'wild_empathy_calm',
        label: 'Calmed through primal empathy',
        value: 30,
        decayPerDay: 1,
        maxStacks: 2
      }
    },
    onFailure: {
      axisDeltas: { fear: 5, resentment: 5 }
    }
  },
  {
    id: 'rear_wild_beast',
    name: 'Rear Wild Creature',
    category: 'beast',
    eligibilityCategory: 'taming',
    patienceCost: 20,
    cooldownHours: 0,
    requiresPrivacy: false,
    consumesItemFromInventory: false,
    nonVerbal: true,
    onSuccess: {
      axisDeltas: { loyalty: 35, affection: 25, fear: -25 },
      opinionModifier: {
        modifierId: 'beast_reared',
        label: 'Reared from the wild',
        value: 40,
        decayPerDay: 0,
        maxStacks: 1
      }
    },
    onFailure: {
      axisDeltas: { resentment: 8 }
    }
  },
  {
    id: 'confront_secret',
    name: 'Confront Over Secret',
    category: 'coercive',
    eligibilityCategory: 'general',
    skillId: 'intimidate',
    resistanceFacetKey: FacetBindingKey.IntimidationResist,
    baseDc: 12,
    patienceCost: 25,
    cooldownHours: 2,
    requiresPrivacy: false,
    requiresKnownSecret: true,
    consumesItemFromInventory: false,
    nonVerbal: false,
    onFailure: {
      axisDeltas: { resentment: 18, affection: -10 }
    }
  },
  {
    id: 'expose_secret',
    name: 'Expose Secret Publicly',
    category: 'coercive',
    eligibilityCategory: 'general',
    patienceCost: 30,
    cooldownHours: 0,
    requiresPrivacy: false,
    requiresKnownSecret: true,
    consumesItemFromInventory: false,
    nonVerbal: false
  },
  {
    id: 'call_in_hook',
    name: 'Call In What Is Owed',
    category: 'coercive',
    eligibilityCategory: 'general',
    patienceCost: 15,
    cooldownHours: 0,
    requiresPrivacy: false,
    requiresUsableHook: true,
    consumesItemFromInventory: false,
    nonVerbal: false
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
 * Merges campaign `socialActions`, `DEFAULT_SOCIAL_ACTIONS`, and ruleset/feat-granted social actions
 * available to `initiatorId` toward `targetId` (`Gap 35`).
 */
export function resolveActorAvailableSocialActions(
  state: Readonly<GameState>,
  initiatorId: EntityId,
  targetId: EntityId
): ReadonlyArray<SocialActionDefinition> {
  const baseActions = resolveSocialActions(state.campaign);
  const rulesetActions =
    getActiveRuleset(state as GameState).resolveActorSocialActions?.(state, initiatorId, targetId) ?? [];
  if (rulesetActions.length === 0) return baseActions;
  const seen = new Set(baseActions.map((a) => a.id));
  return [...baseActions, ...rulesetActions.filter((a) => !seen.has(a.id))];
}

function collectActorCombinedSemanticTags(state: Readonly<GameState>, actorId: EntityId): ReadonlySet<string> {
  const consoleTags = collectConsoleActorSemanticTags(state, actorId);
  const rulesetTags = getActiveRuleset(state as GameState).projectActorSemanticTags?.(state, actorId) ?? [];
  return new Set([...consoleTags, ...rulesetTags]);
}

function evaluateSocialActionContextPredicates(
  state: Readonly<GameState>,
  initiatorId: EntityId,
  targetId: EntityId,
  actionDef: Readonly<SocialActionDefinition>
): { readonly allowed: boolean; readonly visibleInHub: boolean; readonly blockedReason?: string } {
  const selfTags = collectActorCombinedSemanticTags(state, initiatorId);
  if (actionDef.requiredSelfTagsAll?.some((t) => !selfTags.has(t))) {
    return { allowed: false, visibleInHub: false, blockedReason: 'You lack the required capability for that action.' };
  }
  if (actionDef.requiredSelfTagsAny && actionDef.requiredSelfTagsAny.length > 0) {
    if (!actionDef.requiredSelfTagsAny.some((t) => selfTags.has(t))) {
      return {
        allowed: false,
        visibleInHub: false,
        blockedReason: 'You lack the required capability for that action.'
      };
    }
  }
  if (actionDef.requiredSelfTagsNone?.some((t) => selfTags.has(t))) {
    return { allowed: false, visibleInHub: false, blockedReason: 'Blocked by an incompatible state.' };
  }
  if (actionDef.allowedStartingAttitudes && actionDef.allowedStartingAttitudes.length > 0) {
    const starting = resolveEffectiveActorAttitude(state, targetId, initiatorId).attitude;
    if (!actionDef.allowedStartingAttitudes.includes(starting)) {
      return {
        allowed: false,
        visibleInHub: false,
        blockedReason: `Not possible while their attitude is ${starting}.`
      };
    }
  }
  if (actionDef.requiresSettlement === true && resolveAreaSettlementCategory(state) === undefined) {
    return { allowed: false, visibleInHub: false, blockedReason: 'Only available inside a settlement.' };
  }
  if (actionDef.requiresLanguageBarrier === true) {
    const initUnderstands = evaluateActorDialogueComprehension(state, initiatorId, targetId).understood;
    const targetUnderstands = evaluateActorDialogueComprehension(state, targetId, initiatorId).understood;
    if (initUnderstands && targetUnderstands) {
      return { allowed: false, visibleInHub: false, blockedReason: 'You already share a language with them.' };
    }
  }
  return { allowed: true, visibleInHub: true };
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

  if (actionDef.requiresKnownSecret && getKnownUnexposedSecretsAbout(state, initiatorId, targetId).length === 0) {
    return {
      available: false,
      visibleInHub: false,
      blockedReason: 'You know no unexposed secret about them.'
    };
  }

  if (actionDef.requiresUsableHook && getStrongestUsableHook(state, initiatorId, targetId) === undefined) {
    return {
      available: false,
      visibleInHub: false,
      blockedReason: 'You hold no usable leverage over them.'
    };
  }

  const contextGate = evaluateSocialActionContextPredicates(state, initiatorId, targetId, actionDef);
  if (!contextGate.allowed) {
    return {
      available: false,
      visibleInHub: contextGate.visibleInHub,
      ...(contextGate.blockedReason !== undefined ? { blockedReason: contextGate.blockedReason } : {})
    };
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

  const evalRes = evaluateItemTagAffinity(prefs.tagAffinities, prefs.tabooTags, itemTags);
  switch (evalRes.tier) {
    case 'sacred':
    case 'loved':
      return 'loved';
    case 'liked':
    case 'neutral':
      return 'liked';
    case 'disliked':
    case 'abhorred':
      return 'disliked';
    default: {
      const _exhaustive: never = evalRes.tier;
      return _exhaustive;
    }
  }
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
  const actionDef =
    resolveActorAvailableSocialActions(state, initiatorId, targetId).find((a) => a.id === actionId) ??
    getSocialActionDefinition(state.campaign, actionId);
  if (!actionDef) {
    const msg = `Unknown social action "${actionId}".`;
    return {
      state: reportSocialBlocked(state, initiatorId, targetId, 'Unavailable', msg, MessageLogCategory.System),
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
      state: reportSocialBlocked(state, initiatorId, targetId, 'Blocked', reason, MessageLogCategory.System),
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
      state: reportSocialBlocked(state, initiatorId, targetId, 'Blocked', reason, MessageLogCategory.System),
      success: false,
      outcome: 'blocked',
      replyText: reason,
      blockedReason: reason,
      events: []
    };
  }

  const contextGate = evaluateSocialActionContextPredicates(state, initiatorId, targetId, actionDef);
  if (!contextGate.allowed) {
    const reason = contextGate.blockedReason ?? 'That social action is not currently available.';
    return {
      state: reportSocialBlocked(state, initiatorId, targetId, 'Blocked', reason, MessageLogCategory.System),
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
    const nextState = reportSocialBlocked(
      state,
      initiatorId,
      targetId,
      'No Patience',
      composed.text,
      MessageLogCategory.Flavor,
      true
    );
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
    const nextState = reportSocialBlocked(
      state,
      initiatorId,
      targetId,
      'On Cooldown',
      reason,
      MessageLogCategory.System,
      true
    );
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
      const nextState = reportSocialBlocked(
        state,
        initiatorId,
        targetId,
        'Not Private',
        composed.text,
        MessageLogCategory.Flavor,
        true
      );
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
      const nextState = reportSocialBlocked(
        state,
        initiatorId,
        targetId,
        'Low Rapport',
        composed.text,
        MessageLogCategory.Flavor,
        true
      );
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
    const nextState = reportSocialBlocked(
      state,
      initiatorId,
      targetId,
      'Not Trusted',
      composed.text,
      MessageLogCategory.Flavor,
      true
    );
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
        const nextState = reportSocialBlocked(
          state,
          initiatorId,
          targetId,
          'Blocked',
          composed.text,
          MessageLogCategory.Flavor,
          true
        );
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
        const nextState = reportSocialBlocked(
          state,
          initiatorId,
          targetId,
          'Blocked',
          composed.text,
          MessageLogCategory.Flavor,
          true
        );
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
    const nextState = reportSocialBlocked(
      state,
      initiatorId,
      targetId,
      'No Bond',
      reason,
      MessageLogCategory.System,
      true
    );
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

  // 5b. Check Secret / Hook Action Prerequisites
  let chosenSecret: SecretRecord | undefined;
  if (actionDef.requiresKnownSecret) {
    const knownSecrets = getKnownUnexposedSecretsAbout(nextState, initiatorId, targetId);
    chosenSecret =
      (options.secretId !== undefined ? knownSecrets.find((s) => s.secretId === options.secretId) : undefined) ??
      knownSecrets[0];
    if (!chosenSecret) {
      const reason = 'You know no unexposed secret about them.';
      nextState = reportSocialBlocked(
        nextState,
        initiatorId,
        targetId,
        'No Secret',
        reason,
        MessageLogCategory.System,
        true
      );
      return {
        state: nextState,
        success: false,
        outcome: 'blocked',
        replyText: reason,
        blockedReason: reason,
        events: []
      };
    }
  }

  let chosenHook: HookRecord | undefined;
  if (actionDef.requiresUsableHook) {
    const usableHooks = getUsableHooksBetween(nextState, initiatorId, targetId);
    chosenHook =
      (options.useHookId !== undefined ? usableHooks.find((h) => h.hookId === options.useHookId) : undefined) ??
      getStrongestUsableHook(nextState, initiatorId, targetId);
    if (!chosenHook) {
      const reason = 'You hold no usable leverage over them.';
      nextState = reportSocialBlocked(
        nextState,
        initiatorId,
        targetId,
        'No Leverage',
        reason,
        MessageLogCategory.System,
        true
      );
      return {
        state: nextState,
        success: false,
        outcome: 'blocked',
        replyText: reason,
        blockedReason: reason,
        events: []
      };
    }
  }

  // 6. Handle Gift / Feed Item Consumption & Tag Affinity Matching
  if (actionDef.consumesItemFromInventory) {
    const rawGiftable = getGiftableInventoryItems(nextState, initiatorId);
    let giftable = rawGiftable;
    if (actionId === 'feed_wild_beast') {
      const targetTplId = (getComponent(nextState, targetId, ComponentType.Template) as TemplateComponent | undefined)
        ?.templateId;
      const feedTags = targetTplId
        ? (nextState.campaign.entities[targetTplId]?.tamingProfile?.feedTags ?? ['food', 'edible'])
        : ['food', 'edible'];
      giftable = rawGiftable.filter((item) => item.tags.some((t) => feedTags.includes(t)));
    }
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
      const reason =
        actionId === 'feed_wild_beast'
          ? 'You have no suitable food item to feed this creature.'
          : 'You have no suitable gift item in your inventory.';
      nextState = reportSocialBlocked(
        nextState,
        initiatorId,
        targetId,
        actionId === 'feed_wild_beast' ? 'No Food' : 'No Gift',
        reason,
        MessageLogCategory.System,
        true
      );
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

  // 7. Resolve Skill Check, Ruleset Taming Check, or Facet-Weighted Contest (with optional inline hook leverage bonus)
  let actionSucceeded = true;
  let skillBreakdownPrefix = '';
  let inlineHookDcReduction = 0;
  let inlineHookPowerBonus = 0;
  let rulesetTamingBondDelta: number | undefined;
  let rulesetTamingDomesticated: boolean | undefined;

  if (options.useHookId !== undefined && actionId !== 'call_in_hook') {
    const usableHook = getUsableHooksBetween(nextState, initiatorId, targetId).find(
      (h) => h.hookId === options.useHookId
    );
    if (usableHook) {
      const consumed = consumeHook(nextState, usableHook.hookId);
      if (consumed.consumed) {
        nextState = consumed.state;
        const bonuses = getHookSocialCheckBonuses(usableHook);
        inlineHookDcReduction = bonuses.dcReduction;
        inlineHookPowerBonus = bonuses.contestPowerBonus;
      }
    }
  }

  if (actionId === 'wild_empathy' || actionId === 'rear_wild_beast') {
    const activeRuleset = getActiveRuleset(nextState);
    const mode = actionId === 'wild_empathy' ? 'wild_empathy' : 'rear_wild';
    if (activeRuleset.resolveTamingCheck) {
      const tamingRes = activeRuleset.resolveTamingCheck(nextState, initiatorId, targetId, mode);
      nextState = tamingRes.state;
      if (tamingRes.allowed === false) {
        const reason = tamingRes.blockedReason ?? tamingRes.message ?? 'Cannot perform this taming action.';
        nextState = reportSocialBlocked(
          nextState,
          initiatorId,
          targetId,
          'Cannot Tame',
          reason,
          MessageLogCategory.System,
          true
        );
        return {
          state: nextState,
          success: false,
          outcome: 'blocked',
          replyText: reason,
          blockedReason: reason,
          events: []
        };
      }
      actionSucceeded = tamingRes.success;
      skillBreakdownPrefix = tamingRes.message;
      rulesetTamingBondDelta = tamingRes.bondDelta;
      rulesetTamingDomesticated = tamingRes.domesticated;
    } else if (actionId === 'wild_empathy') {
      const reason = 'This ruleset does not support Wild Empathy.';
      nextState = reportSocialBlocked(
        nextState,
        initiatorId,
        targetId,
        'Cannot Tame',
        reason,
        MessageLogCategory.System,
        true
      );
      return {
        state: nextState,
        success: false,
        outcome: 'blocked',
        replyText: reason,
        blockedReason: reason,
        events: []
      };
    } else {
      const roll = Math.floor(rng.getUniform() * SOCIAL_RNG_ROLL_RANGE) + 1;
      actionSucceeded = roll >= 10;
      rulesetTamingDomesticated = actionSucceeded;
    }
  } else if (actionDef.consumesItemFromInventory && giftAffinity !== undefined) {
    actionSucceeded = actionId === 'feed_wild_beast' ? true : giftAffinity !== 'disliked';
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
      let typeDcDelta = 0;
      if (actionDef.differentCreatureTypeDcDelta !== undefined && actionDef.differentCreatureTypeDcDelta !== 0) {
        const initTypes = Array.from(collectActorCombinedSemanticTags(nextState, initiatorId)).filter((t) =>
          t.startsWith('type:')
        );
        const targetTypes = Array.from(collectActorCombinedSemanticTags(nextState, targetId)).filter((t) =>
          t.startsWith('type:')
        );
        if (initTypes.length > 0 && targetTypes.length > 0 && !initTypes.some((t) => targetTypes.includes(t))) {
          typeDcDelta = actionDef.differentCreatureTypeDcDelta;
        }
      }
      const startingAttitude = resolveEffectiveActorAttitude(nextState, targetId, initiatorId).attitude;
      const facetDcOffset = Math.round((npcResistance - DEFAULT_FACET_NEUTRAL - traitBonus) / 5);
      const effectiveDc = Math.max(
        MIN_EFFECTIVE_SOCIAL_DC,
        baseDc + facetDcOffset - inlineHookDcReduction + typeDcDelta
      );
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

      if (
        (actionDef.dcFormula === 'diplomacy_attitude_ladder' || actionDef.temporaryAttitudeShift !== undefined) &&
        activeRuleset.resolveSocialAttitudeShift
      ) {
        const shiftOutcome = activeRuleset.resolveSocialAttitudeShift(nextState, {
          actorId: initiatorId,
          targetId,
          actionDef,
          checkTotal: checkRes.rollTotal,
          startingAttitude
        });
        if (shiftOutcome) {
          actionSucceeded = shiftOutcome.success;
          if (shiftOutcome.shiftedAttitude !== undefined && actionDef.temporaryAttitudeShift !== undefined) {
            const appliedTurn = nextState.globalTurn ?? 0;
            const expiresAtTurn = appliedTurn + actionDef.temporaryAttitudeShift.durationTurns;
            const postDuration =
              shiftOutcome.postExpiryDurationTurns ?? actionDef.temporaryAttitudeShift.postExpiryDurationTurns;
            const postExpiryExpiresAtTurn =
              shiftOutcome.postExpiryAttitude !== undefined && postDuration !== undefined
                ? expiresAtTurn + postDuration
                : undefined;
            nextState = addTemporaryAttitudeShift(nextState, targetId, initiatorId, {
              shiftId: `action:${actionDef.id}`,
              label: actionDef.name,
              appliedTurn,
              expiresAtTurn,
              startingAttitude,
              shiftedAttitude: shiftOutcome.shiftedAttitude,
              ...(shiftOutcome.postExpiryAttitude !== undefined
                ? { postExpiryAttitude: shiftOutcome.postExpiryAttitude }
                : {}),
              ...(postExpiryExpiresAtTurn !== undefined ? { postExpiryExpiresAtTurn } : {})
            });
          }
        }
      }
    } else {
      let initiatorPower = SOCIAL_CONTEST_BASE_POWER + inlineHookPowerBonus;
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

  // 9b. Secret & Hook Specialized Action Outcomes (M206)
  const extraEvents: GameEvent[] = [];
  let specialReplyNote = '';

  if (actionId === 'confront_secret' && actionSucceeded && chosenSecret) {
    const strength = resolveHookStrengthForSecret(chosenSecret.severity);
    const granted = grantHook(nextState, {
      holderEntityId: initiatorId,
      targetEntityId: targetId,
      strength,
      origin: 'blackmail',
      sourceSecretId: chosenSecret.secretId,
      label: `Blackmail: ${chosenSecret.summary}`,
      applyRelationalAxes: true
    });
    nextState = granted.state;
  } else if (actionId === 'expose_secret' && chosenSecret) {
    const exposedRes = markSecretExposed(nextState, chosenSecret.secretId, initiatorId);
    nextState = exposedRes.state;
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
    const scandalTargetFaction =
      chosenSecret.category === 'crime' ? (accompliceFaction ?? subjectFaction) : subjectFaction;

    nextState = evaluateWitnessedDeed(nextState, {
      actorId: targetId,
      ...(chosenSecret.accompliceEntityId !== undefined ? { targetEntityId: chosenSecret.accompliceEntityId } : {}),
      ...(scandalTargetFaction !== undefined ? { targetFactionId: scandalTargetFaction } : {}),
      deedTags: chosenSecret.deedTags,
      severity: chosenSecret.severity,
      polarity: 'negative',
      requireLoSWitnesses: true,
      excludeTargetFromWitnesses: chosenSecret.category === 'exclusivity_breach',
      skipInternalDeedChecks: true,
      skipStandingPenalty: false,
      skipWitnessCrimeGrudge: true,
      createSecretIfUnexposed: false
    }).state;

    if (chosenSecret.category === 'exclusivity_breach' && chosenSecret.accompliceEntityId !== undefined) {
      const dims: ExclusivityDimension[] = [];
      if (chosenSecret.deedTags.includes('exclusivity:emotional')) dims.push('emotional');
      if (chosenSecret.deedTags.includes('exclusivity:physical')) dims.push('physical');
      const evalDims: ReadonlyArray<ExclusivityDimension> = dims.length > 0 ? dims : ['emotional', 'physical'];
      const notifiedPartners = new Set<EntityId>();
      for (const dim of evalDims) {
        const breaches = evaluateActorBondExclusivityBreaches(
          nextState,
          targetId,
          chosenSecret.accompliceEntityId,
          dim
        );
        for (const breach of breaches) {
          if (breach.actorWhoBreachedId !== targetId) continue;
          const partnerId = breach.aggrievedPartnerId;
          if (notifiedPartners.has(partnerId)) continue;
          notifiedPartners.add(partnerId);

          for (const [axisKey, delta] of Object.entries(breach.breachAxisDeltas)) {
            if (delta === 0) continue;
            nextState = adjustDirectedSocialAxis(nextState, partnerId, targetId, axisKey, delta);
          }
          nextState = addOpinionModifier(nextState, partnerId, targetId, {
            modifierId: breach.breachModifierId,
            label: breach.breachModifierLabel,
            value: breach.breachOpinionValue,
            decayPerDay: 1,
            maxStacks: 2
          });
          if (breach.witnessAddsPersonalGrudge) {
            const partnerMem = getComponent(nextState, partnerId, ComponentType.Memory) as MemoryComponent | undefined;
            if (partnerMem && !partnerMem.grudges.includes(String(targetId))) {
              nextState = addComponent(nextState, partnerId, {
                ...partnerMem,
                grudges: [...partnerMem.grudges, String(targetId)],
                timesBetrayed: (partnerMem.timesBetrayed ?? 0) + 1
              });
            }
          }
        }
      }
    }
  } else if (actionId === 'call_in_hook' && chosenHook) {
    const consumed = consumeHook(nextState, chosenHook.hookId);
    nextState = consumed.state;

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
  }

  // 9c. M212 Biological Reproduction Hook on spend_the_night & Unified Beast Taming Progression
  if (actionId === 'spend_the_night' && actionSucceeded) {
    const fertilityMode = nextState.campaign?.rules?.lifeSim?.fertilityMode ?? 'biological_simulation';
    if (fertilityMode === 'biological_simulation') {
      const reproResult = resolveReproductionAttempt(nextState, initiatorId, targetId, {
        sourceActionId: 'spend_the_night'
      });
      nextState = reproResult.state;
    }
  } else if (
    actionSucceeded &&
    (actionId === 'soothe_beast' ||
      actionId === 'feed_wild_beast' ||
      actionId === 'wild_empathy' ||
      actionId === 'rear_wild_beast')
  ) {
    const existingLink = getComponent(nextState, targetId, ComponentType.ControllerLink) as
      ControllerLinkComponent | undefined;
    const targetTplId = (getComponent(nextState, targetId, ComponentType.Template) as TemplateComponent | undefined)
      ?.templateId;
    const tamingProfile = targetTplId ? nextState.campaign.entities[targetTplId]?.tamingProfile : undefined;
    const bondGain =
      rulesetTamingBondDelta !== undefined
        ? rulesetTamingBondDelta
        : actionId === 'feed_wild_beast'
          ? FOOD_TAMING_BASE_BOND_GAIN + (giftAffinity === 'loved' ? FOOD_TAMING_LOVED_BONUS_GAIN : 0)
          : actionId === 'wild_empathy'
            ? WILD_EMPATHY_BOND_GAIN
            : actionId === 'soothe_beast'
              ? SOOTHE_BEAST_BOND_GAIN
              : 0;
    const nextBond = Math.max(
      MIN_BOND_STRENGTH,
      Math.min(MAX_BOND_STRENGTH, (existingLink?.bondStrength ?? 0) + bondGain)
    );
    const adultThreshold = tamingProfile?.domesticationThreshold ?? DEFAULT_ADULT_TAMING_BOND_THRESHOLD;
    const targetIsJuvenile = isActorJuvenileByLifeCycle(nextState, targetId);
    const becomesDomesticated =
      existingLink?.domesticated === true ||
      rulesetTamingDomesticated === true ||
      (!targetIsJuvenile && nextBond >= adultThreshold);
    const careNeedIds = existingLink?.careNeedIds ?? tamingProfile?.careNeedIds ?? DEFAULT_BEAST_CARE_NEED_IDS;
    const nextRole =
      existingLink?.role ?? (becomesDomesticated ? (tamingProfile?.defaultRoleOnTame ?? 'companion') : undefined);

    nextState = updateControllerLink(nextState, targetId, {
      controllerEntityId: existingLink?.controllerEntityId ?? initiatorId,
      tags: existingLink?.tags ?? ['tamed_beast'],
      bondStrength: nextBond,
      domesticated: becomesDomesticated,
      careNeedIds,
      ...(nextRole !== undefined ? { role: nextRole } : {})
    });
  }

  // 9d. Wave 221C temporary language comprehension & settlement supplier access rewards
  if (actionSucceeded && actionDef.grantsTemporaryComprehension) {
    nextState = applyStatusEffect(
      nextState,
      initiatorId,
      'social_intuitive_comprehension',
      actionDef.grantsTemporaryComprehension.durationTurns,
      targetId,
      undefined,
      {
        displayName: actionDef.name,
        polarity: 'buff',
        grantedTags: ['lang:comprehend_all'],
        sourcePath: `social_action:${actionDef.id}`
      }
    );
  }
  if (actionSucceeded && actionDef.grantsSupplierAccess) {
    const stepBonus = actionDef.grantsSupplierAccess.categoryStepBonus ?? 1;
    nextState = applyStatusEffect(
      nextState,
      initiatorId,
      'social_supplier_access',
      actionDef.grantsSupplierAccess.durationTurns,
      targetId,
      undefined,
      {
        displayName: actionDef.name,
        polarity: 'buff',
        grantedTags: ['social:supplier_access', `supplier_step:${stepBonus}`],
        sourcePath: `social_action:${actionDef.id}`
      }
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
  const isPositiveAction = actionSucceeded && actionDef.category !== 'coercive' && actionId !== 'break_up';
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
  } else if (actionId === 'confront_secret') {
    replyCategory = actionSucceeded ? 'secret_confront_success' : 'secret_confront_fail';
  } else if (actionId === 'expose_secret') {
    replyCategory = 'secret_exposed';
  } else if (actionId === 'call_in_hook') {
    replyCategory = 'hook_called_in';
  }

  const composed = composeProceduralDialogueLine(nextState, targetId, initiatorId, replyCategory, {
    socialActionId: actionId,
    actionOutcome: actionSucceeded ? 'success' : 'failure',
    ...(giftAffinity !== undefined ? { giftAffinity } : {}),
    ...(giftItemName !== undefined ? { giftItemName } : {})
  });

  let finalReplyText = skillBreakdownPrefix ? `${skillBreakdownPrefix}\n\n${composed.text}` : composed.text;
  if (specialReplyNote.length > 0) {
    finalReplyText = `${finalReplyText}\n\n${specialReplyNote}`;
  }

  // 12. Apply Multi-Dimensional Bond Exclusivity Breach Consequences & Third-Party Secret Witnessing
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
      const unfaithfulName = resolveEntityDisplayName(nextState, unfaithfulActorId, 'Someone');
      const otherName = resolveEntityDisplayName(nextState, otherActorId, 'another');

      // Route every exclusivity breach through evaluateWitnessedDeed so third-party LoS witnesses
      // record a SecretRecord and seed gossip even when the aggrieved partner is absent.
      nextState = evaluateWitnessedDeed(nextState, {
        actorId: unfaithfulActorId,
        targetEntityId: otherActorId,
        deedTags: [DEED_TAG.ExclusivityBreach, DEED_TAG.Infidelity, `exclusivity:${breach.dimension}`],
        severity: EXCLUSIVITY_BREACH_SECRET_SEVERITY,
        polarity: 'negative',
        requireLoSWitnesses: true,
        excludeTargetFromWitnesses: true,
        skipStandingPenalty: true,
        skipWitnessCrimeGrudge: true,
        createSecretIfUnexposed: true,
        secretCategory: 'exclusivity_breach',
        secretSummary: `${unfaithfulName} broke romantic exclusivity with ${otherName}.`,
        rumorText: `Word whispers that ${unfaithfulName} had a secret liaison with ${otherName}.`
      }).state;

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
    events: [event as unknown as GameEvent, ...extraEvents]
  };
}
