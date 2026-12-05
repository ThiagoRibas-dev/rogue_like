import {
  BASELINE_MOOD,
  FACET_DOMINANT_HIGH_THRESHOLD,
  FACET_DOMINANT_LOW_THRESHOLD,
  NEED_LOW_THRESHOLD,
  RelationshipAxisKey
} from '../../constants/personality.constants.ts';
import {
  DEFAULT_MAX_SOCIAL_PATIENCE,
  GIFT_DISLIKED_AFFINITY_THRESHOLD,
  GIFT_LOVED_AFFINITY_THRESHOLD,
  RUSKIN_PREDICATE_SPECIFICITY_WEIGHT,
  RUSKIN_PRIORITY_SCORE_WEIGHT,
  STANDING_TIER_DISTRUSTED_THRESHOLD,
  STANDING_TIER_RESPECTED_THRESHOLD,
  STANDING_TIER_REVERED_THRESHOLD,
  STANDING_TIER_REVILED_THRESHOLD
} from '../../constants/social.constants.ts';
import { getComponent } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import type { DialogueFactPredicate, DialogueSnippetRule } from '../../types/campaign/social.ts';
import {
  type ChronicleComponent,
  ComponentType,
  type FactionComponent,
  type LaborProfileComponent,
  type MemoryComponent,
  type NeedsComponent,
  type NemesisComponent,
  type PositionComponent,
  type PreferencesComponent,
  type ReligionComponent,
  type RulesetDataComponent,
  type ScheduleComponent,
  type TagsComponent,
  type TemplateComponent,
  type TraitsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { getActorInvariantTracks } from '../invariant_track.system.ts';
import { resolveActorCommandAuthorityProfile } from '../companion_commands.system.ts';
import { computeActorWantedSummary, getEffectiveActorBountiesForGuard, isActorGuard } from '../crime.system.ts';
import { resolveOccupation } from '../labor/job_registry.ts';
import { evaluateActorDialogueComprehension, obfuscateQuotedSpeechOnly } from '../language.system.ts';
import { getActiveOutdoorWeatherAt } from '../macro/macro_world.system.ts';
import { classifyMoodTier } from '../psychology/thoughts.system.ts';
import { classifyDeityFavorTier } from '../religion.system.ts';
import { classifyFameTier, classifyInfamyTier, getEffectiveFame, getEffectiveInfamy } from '../reputation.system.ts';
import { resolveActiveScheduleBlock } from '../schedule.system.ts';
import { readCalendarContext } from '../world_clock.system.ts';
import { isBeastOrNonVerbalCreature } from './exclusivity.ts';
import { collectActorSocialTags, computeDirectedOpinion, resolveEffectiveActorAttitude } from './opinion_calculator.ts';
import { evaluateLocationPrivacy } from './privacy.ts';
import { getKnownUnexposedSecretsAbout, getStrongestUsableHook } from './secrets_hooks.system.ts';
import { getDirectedSocialEdge, getEffectiveStandingBetween } from './social_graph.system.ts';

/** Qualitative diegetic standing tier projected for Ruskin procedural dialogue rules. */
export type StandingTier = 'revered' | 'respected' | 'neutral' | 'distrusted' | 'reviled';

const CLERGY_ROLE_TAGS: ReadonlySet<string> = new Set(['clergy', 'priest', 'acolyte', 'temple', 'temple_service']);
const CLERGY_OCCUPATION_IDS: ReadonlySet<string> = new Set(['clergy', 'priest', 'cleric', 'acolyte']);

/** Classifies a numeric faction standing score into a strictly diegetic `StandingTier`. */
export function classifyStandingTier(standing: number): StandingTier {
  if (standing >= STANDING_TIER_REVERED_THRESHOLD) return 'revered';
  if (standing >= STANDING_TIER_RESPECTED_THRESHOLD) return 'respected';
  if (standing <= STANDING_TIER_REVILED_THRESHOLD) return 'reviled';
  if (standing <= STANDING_TIER_DISTRUSTED_THRESHOLD) return 'distrusted';
  return 'neutral';
}

/** Returns `true` when `entityId` carries declarative clergy/temple role tags or a clergy occupation (`Rule #21`). */
export function isActorClergy(state: Readonly<GameState>, entityId: EntityId): boolean {
  const tags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const templateComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  const templateTags = templateComp ? (state.campaign.entities[templateComp.templateId]?.tags ?? []) : [];
  if (tags.some((t) => CLERGY_ROLE_TAGS.has(t)) || templateTags.some((t) => CLERGY_ROLE_TAGS.has(t))) {
    return true;
  }
  const labor = getComponent(state, entityId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
  if (labor?.occupationId && CLERGY_OCCUPATION_IDS.has(labor.occupationId)) {
    return true;
  }
  return false;
}

export { isActorGuard };

/** Supported primitive or array value stored in a `DialogueContextFactBag`. */
export type DialogueFactValue = string | number | boolean | ReadonlyArray<string>;

/** Flat key-value fact bag projecting all 11 character building blocks for Ruskin pattern matching. */
export type DialogueContextFactBag = Readonly<Record<string, DialogueFactValue>>;

/** Optional contextual overrides passed when synthesizing a reply to a specific social action or event. */
export interface ProceduralDialogueContextOverrides {
  readonly socialActionId?: string | undefined;
  readonly actionOutcome?: 'success' | 'failure' | 'critical' | 'rejected' | undefined;
  readonly giftAffinity?: 'loved' | 'liked' | 'neutral' | 'disliked' | undefined;
  readonly giftItemName?: string | undefined;
  readonly exclusivityBreachDimension?: 'emotional' | 'physical' | undefined;
  readonly betrayedPartnerName?: string | undefined;
  readonly deityName?: string | undefined;
}

/** Result returned by `composeProceduralDialogueLine`. */
export interface ComposedProceduralDialogue {
  readonly text: string;
  readonly ruleId: string;
  readonly score: number;
  readonly nonVerbalOnly: boolean;
}

const NEED_HIGH_URGENCY_THRESHOLD = 70;

/** Module-level speaker snippet cooldown tracker (`speakerId:ruleId -> globalTurn`) for pure read-time callers. */
const speakerRuleLastUsedTurn = new Map<string, number>();

/** Clears the in-memory procedural snippet cooldown cache (used by deterministic tests). */
export function resetProceduralDialogueCooldownCache(): void {
  speakerRuleLastUsedTurn.clear();
}

/**
 * Built-in Console Tier 1 procedural dialogue snippet rules (`dialogue_pools.json` baseline)
 * covering all 11 building blocks and `{slot:*}` recursive expansions.
 */
export const DEFAULT_DIALOGUE_POOLS: ReadonlyArray<DialogueSnippetRule> = [
  // --- Diegetic Morality, Piety, Standing & Leverage Openers (M206) ---
  {
    id: 'slot_opener_blackmailed_by_listener',
    category: 'slot:greeting_opener',
    priority: 48,
    allOf: [
      { factKey: 'rel.listenerHasHookOnSpeaker', op: 'eq', value: true },
      { factKey: 'rel.fear', op: 'gte', value: 15 }
    ],
    templates: [
      'Their eyes dart nervously toward you, voice dropping to a strained hush. "Keep it quiet, {listenerName}. What do you want?"',
      'They stiffen at your approach, glancing over their shoulder. "Lower your voice, {listenerName}. Tell me what you require."'
    ]
  },
  {
    id: 'slot_opener_clergy_anathema',
    category: 'slot:greeting_opener',
    priority: 46,
    allOf: [
      { factKey: 'speaker.isClergy', op: 'eq', value: true },
      { factKey: 'rel.sameDeity', op: 'eq', value: true },
      { factKey: 'listener.deityFavorTier', op: 'eq', value: 'anathema' }
    ],
    templates: [
      'They recoil and raise the sacred emblem of {deityName} between you. "You stand anathema before {deityName}, {listenerName}. Seek true atonement before ruin overtakes you."'
    ]
  },
  {
    id: 'slot_opener_clergy_penance',
    category: 'slot:greeting_opener',
    priority: 44,
    allOf: [
      { factKey: 'speaker.isClergy', op: 'eq', value: true },
      { factKey: 'rel.sameDeity', op: 'eq', value: true },
      { factKey: 'listener.hasPenanceDebt', op: 'eq', value: true }
    ],
    templates: [
      'They regard you with grave sorrow. "A shadow of unatoned penance weighs upon your soul, {listenerName}. Kneel at a consecrated altar of {deityName} and make amends."'
    ]
  },
  {
    id: 'slot_opener_guard_reviled',
    category: 'slot:greeting_opener',
    priority: 43,
    allOf: [
      { factKey: 'speaker.isGuard', op: 'eq', value: true },
      { factKey: 'listener.standingTier', op: 'eq', value: 'reviled' }
    ],
    templates: [
      'Their hand drops immediately to the pommel of their weapon. "Your infamous name precedes you, {listenerName}. One wrong move and you answer to the watch."'
    ]
  },
  {
    id: 'slot_opener_clergy_chosen',
    category: 'slot:greeting_opener',
    priority: 42,
    allOf: [
      { factKey: 'speaker.isClergy', op: 'eq', value: true },
      { factKey: 'rel.sameDeity', op: 'eq', value: true },
      { factKey: 'listener.deityFavorTier', op: 'eq', value: 'chosen' }
    ],
    templates: [
      'They bow deeply with unmistakable reverence. "Walk in the radiant favor of {deityName}, blessed {listenerName}. Our sanctuary honors your devotion."'
    ]
  },
  {
    id: 'slot_opener_clergy_favored',
    category: 'slot:greeting_opener',
    priority: 38,
    allOf: [
      { factKey: 'speaker.isClergy', op: 'eq', value: true },
      { factKey: 'rel.sameDeity', op: 'eq', value: true },
      { factKey: 'listener.deityFavorTier', op: 'eq', value: 'favored' }
    ],
    templates: [
      'They trace a quiet sign of blessing in the air. "May {deityName}\'s grace keep your path clear, faithful {listenerName}."'
    ]
  },
  {
    id: 'slot_opener_guard_distrusted',
    category: 'slot:greeting_opener',
    priority: 36,
    allOf: [
      { factKey: 'speaker.isGuard', op: 'eq', value: true },
      { factKey: 'listener.standingTier', op: 'eq', value: 'distrusted' }
    ],
    templates: ['They study your face with sharp suspicion. "Keep your hands where I can see them, {listenerName}."']
  },
  {
    id: 'slot_opener_guard_revered',
    category: 'slot:greeting_opener',
    priority: 36,
    allOf: [
      { factKey: 'speaker.isGuard', op: 'eq', value: true },
      { factKey: 'listener.standingTier', op: 'eq', value: 'revered' }
    ],
    templates: [
      'They snap a crisp salute as you approach. "An honor to have you walking our district, {listenerName}."'
    ]
  },
  // --- Slot Grammar Pools ---
  {
    id: 'slot_opener_hostile_grudge',
    category: 'slot:greeting_opener',
    priority: 40,
    allOf: [{ factKey: 'rel.hasGrudge', op: 'eq', value: true }],
    templates: [
      'Their eyes narrow at the sight of you. "You have some nerve showing your face here, {listenerName}."',
      'They stiffen, hand drifting toward their side. "I have not forgotten what you did."'
    ]
  },
  {
    id: 'slot_opener_guard_wanted',
    category: 'slot:greeting_opener',
    priority: 45,
    allOf: [
      { factKey: 'speaker.isGuard', op: 'eq', value: true },
      { factKey: 'listener.activeBountyFine', op: 'gt', value: 0 }
    ],
    templates: [
      'Their hand rests firmly on their weapon hilt as their eyes lock onto you. "Hold it right there, {listenerName}. You have an active warrant to answer for."'
    ]
  },
  {
    id: 'slot_opener_renowned_hero',
    category: 'slot:greeting_opener',
    priority: 22,
    allOf: [],
    anyOf: [
      { factKey: 'listener.fameTier', op: 'eq', value: 'renowned' },
      { factKey: 'listener.fameTier', op: 'eq', value: 'legendary' }
    ],
    templates: [
      'Their eyes widen with instant recognition. "By the gods—it is truly {listenerName}! Word of your deeds reached us before you did."'
    ]
  },
  {
    id: 'slot_opener_infamous_villain',
    category: 'slot:greeting_opener',
    priority: 22,
    allOf: [],
    anyOf: [
      { factKey: 'listener.infamyTier', op: 'eq', value: 'feared' },
      { factKey: 'listener.infamyTier', op: 'eq', value: 'notorious' }
    ],
    templates: [
      'Their breath catches as they recognize your notorious reputation. "Stay back, {listenerName}... I want no trouble with the likes of you."'
    ]
  },
  {
    id: 'slot_opener_romantic_devotion',
    category: 'slot:greeting_opener',
    priority: 35,
    allOf: [{ factKey: 'rel.quadrant', op: 'eq', value: 'romantic_devotion' }],
    templates: [
      'Their expression softens into a warm smile as you approach. "There you are, {listenerName}."',
      'A fond light brightens their eyes. "I was hoping our paths would cross soon, {listenerName}."'
    ]
  },
  {
    id: 'slot_opener_antagonistic_intimacy',
    category: 'slot:greeting_opener',
    priority: 35,
    allOf: [{ factKey: 'rel.quadrant', op: 'eq', value: 'antagonistic_intimacy' }],
    templates: [
      'They hold your gaze a beat too long, a conflicted smirk tugging at their lip. "Back again, {listenerName}?"',
      'Tension crackles in their voice, half-challenge and half-invitation. "You never make things simple, do you?"'
    ]
  },
  {
    id: 'slot_opener_coercive_dominance',
    category: 'slot:greeting_opener',
    priority: 30,
    allOf: [{ factKey: 'rel.quadrant', op: 'eq', value: 'coercive_dominance' }],
    templates: [
      'They lower their gaze cautiously as you step closer. "Yes, {listenerName}? What do you require?"',
      'They take a measured half-step back, keeping their tone careful. "I am listening."'
    ]
  },
  {
    id: 'slot_opener_platonic_kinship',
    category: 'slot:greeting_opener',
    priority: 25,
    allOf: [{ factKey: 'rel.quadrant', op: 'eq', value: 'platonic_kinship' }],
    templates: [
      'They clasp a hand to their chest in earnest welcome. "Always good to see a trusted friend, {listenerName}."',
      'They nod warmly. "Walk in peace, {listenerName}. What is on your mind?"'
    ]
  },
  {
    id: 'slot_opener_helpful',
    category: 'slot:greeting_opener',
    priority: 20,
    allOf: [{ factKey: 'rel.attitude', op: 'eq', value: 'helpful' }],
    templates: ['They greet you with open warmth. "Well met, {listenerName}! How can I help?"']
  },
  {
    id: 'slot_opener_friendly',
    category: 'slot:greeting_opener',
    priority: 15,
    allOf: [{ factKey: 'rel.attitude', op: 'eq', value: 'friendly' }],
    templates: ['They offer a pleasant nod. "Good to see you, {listenerName}."']
  },
  {
    id: 'slot_opener_unfriendly',
    category: 'slot:greeting_opener',
    priority: 15,
    allOf: [{ factKey: 'rel.attitude', op: 'eq', value: 'unfriendly' }],
    templates: ['They cross their arms and watch you coolly. "Make it brief."']
  },
  {
    id: 'slot_opener_default',
    category: 'slot:greeting_opener',
    priority: 1,
    allOf: [],
    templates: [
      'They turn toward you with a measured look. "Greetings, traveler."',
      'They pause and regard you evenly. "Can I help you with something?"'
    ]
  },
  {
    id: 'slot_mood_hungry',
    category: 'slot:mood_clause',
    priority: 25,
    allOf: [{ factKey: 'speaker.isHungry', op: 'eq', value: true }],
    templates: ['Their stomach rumbles faintly; they seem distracted by hunger.']
  },
  {
    id: 'slot_mood_exhausted',
    category: 'slot:mood_clause',
    priority: 25,
    allOf: [{ factKey: 'speaker.isExhausted', op: 'eq', value: true }],
    templates: ['Heavy shadows linger beneath their eyes from sheer exhaustion.']
  },
  {
    id: 'slot_mood_breaking',
    category: 'slot:mood_clause',
    priority: 24,
    allOf: [],
    anyOf: [
      { factKey: 'speaker.moodTier', op: 'eq', value: 'breaking' },
      { factKey: 'speaker.moodTier', op: 'eq', value: 'catatonic' }
    ],
    templates: ['Their hands tremble slightly; the weight of recent hardship shows plainly on their face.']
  },
  {
    id: 'slot_mood_ecstatic',
    category: 'slot:mood_clause',
    priority: 22,
    allOf: [{ factKey: 'speaker.moodTier', op: 'eq', value: 'ecstatic' }],
    templates: ['An irrepressible cheer brightens their bearing today.']
  },
  {
    id: 'slot_mood_same_deity_vows',
    category: 'slot:mood_clause',
    priority: 21,
    allOf: [
      { factKey: 'rel.sameDeity', op: 'eq', value: true },
      { factKey: 'speaker.hasActiveVows', op: 'eq', value: true }
    ],
    templates: ['They touch the sacred emblem of {deityName} with quiet solidarity between faithful.']
  },
  {
    id: 'slot_mood_low_int',
    category: 'slot:mood_clause',
    priority: 20,
    allOf: [{ factKey: 'speaker.int', op: 'lte', value: 7 }],
    templates: ['"Me not good with big words, {listenerName}, so speak plain."']
  },
  {
    id: 'slot_mood_scholarly_register',
    category: 'slot:mood_clause',
    priority: 18,
    allOf: [{ factKey: 'speaker.register', op: 'eq', value: 'scholarly' }],
    templates: ['They measure every syllable with crisp, deliberate precision.']
  },
  {
    id: 'slot_mood_high_gregariousness',
    category: 'slot:mood_clause',
    priority: 15,
    allOf: [{ factKey: 'speaker.dominantFacets', op: 'includes', value: 'high:gregariousness' }],
    templates: ['They seem eager for lively company and conversation.']
  },
  {
    id: 'slot_mood_low_trust',
    category: 'slot:mood_clause',
    priority: 15,
    allOf: [{ factKey: 'speaker.dominantFacets', op: 'includes', value: 'low:trust' }],
    templates: ['Their eyes flick watchfully toward the exits as they speak.']
  },
  {
    id: 'slot_mood_stormy_weather',
    category: 'slot:mood_clause',
    priority: 14,
    allOf: [],
    anyOf: [
      { factKey: 'env.weather', op: 'eq', value: 'storm' },
      { factKey: 'env.weather', op: 'eq', value: 'blizzard' }
    ],
    templates: ['They pull their cloak tighter against the foul weather.']
  },
  {
    id: 'slot_mood_schedule_work',
    category: 'slot:mood_clause',
    priority: 12,
    allOf: [{ factKey: 'env.activity', op: 'eq', value: 'work' }],
    templates: ['They pause briefly in the middle of their duties to speak with you.']
  },
  {
    id: 'slot_mood_occupation',
    category: 'slot:mood_clause',
    priority: 10,
    allOf: [{ factKey: 'speaker.hasOccupation', op: 'eq', value: true }],
    templates: ['As a {occupationName}, they carry the habits of their trade.']
  },
  {
    id: 'slot_mood_default',
    category: 'slot:mood_clause',
    priority: 1,
    allOf: [],
    templates: ['They wait attentively to hear what you have to say.']
  },

  // --- Root Greeting Rules ---
  {
    id: 'greeting_beast_nonverbal',
    category: 'greeting',
    priority: 100,
    allOf: [{ factKey: 'speaker.nonVerbalOnly', op: 'eq', value: true }],
    templates: [
      '{speakerName} watches your movements intently, ears angled forward as it lets out a low "grrr-whuff".',
      '{speakerName} sniffs the air cautiously and shifts its weight, uttering a guarded "huff-rrr".'
    ]
  },
  {
    id: 'greeting_beast_magical_speech',
    category: 'greeting',
    priority: 95,
    allOf: [
      { factKey: 'speaker.isBeast', op: 'eq', value: true },
      { factKey: 'lang.understood', op: 'eq', value: true }
    ],
    templates: [
      '{speakerName} tilts its head as its beastly voice resonates clearly in your mind: "Two-legs speaks our tongue! Smell of wind and iron on you, {listenerName}."',
      '{speakerName} ruffling its coat, speaks in simple, direct cadence: "Pack-friend {listenerName} hears my voice. Territory is quiet today."'
    ]
  },
  {
    id: 'greeting_nemesis_scarred',
    category: 'greeting',
    priority: 85,
    allOf: [{ factKey: 'speaker.hasScars', op: 'eq', value: true }],
    templates: ['{speakerName} touches an old battle scar as they face you. {slot:greeting_opener} {slot:mood_clause}']
  },
  {
    id: 'greeting_standard_composite',
    category: 'greeting',
    priority: 10,
    allOf: [],
    templates: ['{slot:greeting_opener} {slot:mood_clause}']
  },

  // --- Social Action Replies ---
  {
    id: 'reply_chat_success',
    category: 'social_reply',
    priority: 30,
    allOf: [
      { factKey: 'context.socialActionId', op: 'eq', value: 'chat' },
      { factKey: 'context.actionOutcome', op: 'eq', value: 'success' }
    ],
    scoreBoostIf: [
      {
        predicate: { factKey: 'speaker.dominantFacets', op: 'includes', value: 'high:gregariousness' },
        weight: 15
      }
    ],
    templates: [
      '{speakerName} nods thoughtfully as you talk. "It is rare to have an honest conversation these days, {listenerName}."',
      '{speakerName} relaxes their shoulders and shares a few stories of their own. "I appreciate the company, {listenerName}."'
    ]
  },
  {
    id: 'reply_compliment_success',
    category: 'social_reply',
    priority: 30,
    allOf: [
      { factKey: 'context.socialActionId', op: 'eq', value: 'compliment' },
      { factKey: 'context.actionOutcome', op: 'eq', value: 'success' }
    ],
    templates: [
      '{speakerName} straightens slightly, clearly pleased. "Kind words, {listenerName}. I will remember them."',
      'A genuine smile crosses {speakerName}\'s face. "You have a discerning eye, {listenerName}."'
    ]
  },
  {
    id: 'reply_insult_success',
    category: 'social_reply',
    priority: 30,
    allOf: [{ factKey: 'context.socialActionId', op: 'eq', value: 'insult' }],
    templates: [
      '{speakerName}\'s jaw clenches as cold anger flashes in their eyes. "Watch your tongue, {listenerName}."',
      '{speakerName} glares daggers at you. "You will regret speaking to me like that."'
    ]
  },
  {
    id: 'reply_joke_success',
    category: 'social_reply',
    priority: 30,
    allOf: [
      { factKey: 'context.socialActionId', op: 'eq', value: 'joke' },
      { factKey: 'context.actionOutcome', op: 'eq', value: 'success' }
    ],
    templates: ['{speakerName} lets out an unexpected laugh. "Hah! I needed a good laugh today, {listenerName}."']
  },
  {
    id: 'reply_share_meal_success',
    category: 'social_reply',
    priority: 30,
    allOf: [
      { factKey: 'context.socialActionId', op: 'eq', value: 'share_meal' },
      { factKey: 'context.actionOutcome', op: 'eq', value: 'success' }
    ],
    templates: [
      '{speakerName} breaks bread with you warmly. "Nothing builds trust quite like a shared meal, {listenerName}."'
    ]
  },
  {
    id: 'reply_flirt_success',
    category: 'social_reply',
    priority: 35,
    allOf: [
      { factKey: 'context.socialActionId', op: 'eq', value: 'flirt' },
      { factKey: 'context.actionOutcome', op: 'eq', value: 'success' }
    ],
    templates: [
      'A subtle flush rises to {speakerName}\'s cheeks as they hold your gaze. "You certainly know how to make an impression, {listenerName}."',
      '{speakerName} leans in half an inch closer with a knowing smile. "Careful, {listenerName}, or I might start believing you."'
    ]
  },
  {
    id: 'reply_confess_success',
    category: 'social_reply',
    priority: 40,
    allOf: [
      { factKey: 'context.socialActionId', op: 'eq', value: 'confess' },
      { factKey: 'context.actionOutcome', op: 'eq', value: 'success' }
    ],
    templates: [
      '{speakerName} reaches out and takes your hand, voice steady with emotion. "I feel the exact same way, {listenerName}. My heart is yours."'
    ]
  },
  {
    id: 'reply_propose_success',
    category: 'social_reply',
    priority: 45,
    allOf: [
      { factKey: 'context.socialActionId', op: 'eq', value: 'propose' },
      { factKey: 'context.actionOutcome', op: 'eq', value: 'success' }
    ],
    templates: [
      '{speakerName}\'s eyes shine as they clasp both your hands. "Yes, {listenerName}! Through every trial ahead, I vow myself to you."'
    ]
  },
  {
    id: 'reply_break_up_success',
    category: 'social_reply',
    priority: 40,
    allOf: [{ factKey: 'context.socialActionId', op: 'eq', value: 'break_up' }],
    templates: [
      '{speakerName} steps back, their expression shuttering with hurt pride. "So that is how it ends. Very well, {listenerName}."'
    ]
  },
  {
    id: 'reply_console_success',
    category: 'social_reply',
    priority: 30,
    allOf: [
      { factKey: 'context.socialActionId', op: 'eq', value: 'console' },
      { factKey: 'context.actionOutcome', op: 'eq', value: 'success' }
    ],
    templates: [
      '{speakerName} exhales a long breath, some of the tension leaving their shoulders. "Thank you, {listenerName}. Your steadiness means a great deal."'
    ]
  },
  {
    id: 'reply_boast_success',
    category: 'social_reply',
    priority: 30,
    allOf: [
      { factKey: 'context.socialActionId', op: 'eq', value: 'boast' },
      { factKey: 'context.actionOutcome', op: 'eq', value: 'success' }
    ],
    templates: ['{speakerName} listens with genuine respect. "An impressive feat indeed, {listenerName}."']
  },
  {
    id: 'reply_intimidate_success',
    category: 'social_reply',
    priority: 35,
    allOf: [
      { factKey: 'context.socialActionId', op: 'eq', value: 'intimidate' },
      { factKey: 'context.actionOutcome', op: 'eq', value: 'success' }
    ],
    templates: [
      '{speakerName} blanches and shrinks back under your menace. "All right, all right! Keep your blade sheathed!"'
    ]
  },
  {
    id: 'reply_persuade_success',
    category: 'social_reply',
    priority: 35,
    allOf: [
      { factKey: 'context.socialActionId', op: 'eq', value: 'persuade' },
      { factKey: 'context.actionOutcome', op: 'eq', value: 'success' }
    ],
    templates: [
      '{speakerName} considers your reasoning and nods slowly. "You make a compelling point, {listenerName}. I see things your way."'
    ]
  },
  {
    id: 'reply_spend_the_night_success',
    category: 'social_reply',
    priority: 45,
    allOf: [
      { factKey: 'context.socialActionId', op: 'eq', value: 'spend_the_night' },
      { factKey: 'context.actionOutcome', op: 'eq', value: 'success' }
    ],
    templates: [
      '{speakerName} draws you close away from the world\'s prying eyes. "Stay with me tonight, {listenerName}." The hours pass in quiet intimacy.'
    ]
  },
  {
    id: 'reply_generic_success',
    category: 'social_reply',
    priority: 5,
    allOf: [],
    templates: ['{speakerName} nods in acknowledgment. "Understood, {listenerName}."']
  },

  // --- Social Action Failures / Rejections ---
  {
    id: 'reject_flirt_unmoved',
    category: 'social_reject',
    priority: 30,
    allOf: [{ factKey: 'context.socialActionId', op: 'eq', value: 'flirt' }],
    templates: ['{speakerName} raises an unimpressed eyebrow. "Save your flattery for someone else, {listenerName}."']
  },
  {
    id: 'reject_confess_not_ready',
    category: 'social_reject',
    priority: 35,
    allOf: [{ factKey: 'context.socialActionId', op: 'eq', value: 'confess' }],
    templates: [
      '{speakerName} looks away awkwardly. "I am sorry, {listenerName}, but my heart does not beat that way for you."'
    ]
  },
  {
    id: 'reject_intimidate_backfire',
    category: 'social_reject',
    priority: 35,
    allOf: [{ factKey: 'context.socialActionId', op: 'eq', value: 'intimidate' }],
    templates: [
      '{speakerName} bristles with defiance, eyes narrowing dangerously. "Do not dare threaten me, {listenerName}!"'
    ]
  },
  {
    id: 'reject_generic_failure',
    category: 'social_reject',
    priority: 5,
    allOf: [],
    templates: ['{speakerName} shakes their head coolly. "I think not, {listenerName}."']
  },

  // --- Privacy Refusal ---
  {
    id: 'privacy_refusal_witnessed',
    category: 'privacy_refusal',
    priority: 20,
    allOf: [],
    templates: [
      '{speakerName} glances meaningfully at the prying eyes nearby and lowers their voice. "Not here, {listenerName}. Find us somewhere private first."'
    ]
  },

  // --- Patience Exhausted (URR Social Stamina) ---
  {
    id: 'patience_exhausted_default',
    category: 'patience_exhausted',
    priority: 20,
    allOf: [],
    templates: [
      '{speakerName} holds up a weary hand. "Enough talk for now, {listenerName}. Give me some time to attend to my own affairs."'
    ]
  },

  // --- Gift Affinity Reactions ---
  {
    id: 'gift_loved_reaction',
    category: 'gift_loved',
    priority: 30,
    allOf: [],
    templates: [
      '{speakerName}\'s eyes light up as they accept the {giftItemName}. "How did you know? I have always cherished {lovedTag}! Thank you, {listenerName}!"'
    ]
  },
  {
    id: 'gift_liked_reaction',
    category: 'gift_liked',
    priority: 20,
    allOf: [],
    templates: [
      '{speakerName} accepts the {giftItemName} with an appreciative smile. "A thoughtful gift, {listenerName}. Thank you."'
    ]
  },
  {
    id: 'gift_disliked_reaction',
    category: 'gift_disliked',
    priority: 30,
    allOf: [],
    templates: [
      '{speakerName} stares at the {giftItemName} with obvious distaste. "Did you think I would want this, {listenerName}?"'
    ]
  },

  // --- Beast Non-Verbal Reactions ---
  {
    id: 'beast_soothed_reaction',
    category: 'beast_soothed',
    priority: 25,
    allOf: [],
    templates: [
      '{speakerName} lowers its head and relaxes its posture, letting out a soft, trusting "whuff-rrr" as you calm it.'
    ]
  },
  {
    id: 'beast_wary_reaction',
    category: 'beast_wary',
    priority: 25,
    allOf: [],
    templates: [
      '{speakerName} pins its ears back and bares its teeth with a warning "grrr-snarl", refusing to let you closer.'
    ]
  },

  // --- Exclusivity Breach Confrontation ---
  {
    id: 'exclusivity_confrontation_default',
    category: 'exclusivity_confrontation',
    priority: 30,
    allOf: [],
    templates: [
      '{betrayedPartnerName}\'s voice trembles with fury and betrayal! "You broke our vow with {speakerName}? I will never forget this treachery, {listenerName}!"'
    ]
  },

  // --- Secrets, Hooks & Atonement Replies (M206) ---
  {
    id: 'secret_confront_success_default',
    category: 'secret_confront_success',
    priority: 35,
    allOf: [],
    templates: [
      'Color drains from {speakerName}\'s face as they hiss under their breath. "Lower your voice, {listenerName}! Keep what you know buried, and you have my compliance."'
    ]
  },
  {
    id: 'secret_confront_fail_default',
    category: 'secret_confront_fail',
    priority: 35,
    allOf: [],
    templates: [
      '{speakerName} meets your gaze with icy defiance. "Spread whatever whispers you please, {listenerName}. I will not dance on your strings."'
    ]
  },
  {
    id: 'secret_exposed_default',
    category: 'secret_exposed',
    priority: 40,
    allOf: [],
    templates: [
      'Sharp murmurs ripple outward as {speakerName}\'s secret is laid bare! {speakerName} glares at you with pale fury. "You have ruined me, {listenerName}!"'
    ]
  },
  {
    id: 'hook_called_in_default',
    category: 'hook_called_in',
    priority: 35,
    allOf: [],
    templates: [
      '{speakerName}\'s jaw tightens as you press your leverage. "Fine, {listenerName}. You hold the upper hand—take what you came for and leave me be."'
    ]
  },
  {
    id: 'clergy_atonement_counsel_default',
    category: 'clergy_atonement_counsel',
    priority: 35,
    allOf: [],
    templates: [
      '{speakerName} speaks in a solemn, steady voice. "A transgression against {deityName} cannot be brushed aside with hollow words, {listenerName}. Seek a consecrated altar or shrine, kneel in contrition, and clear the burden of penance."'
    ]
  },

  // --- Guard Warrant Settlement Replies (M208) ---
  {
    id: 'guard_bounty_settled_fine',
    category: 'guard_bounty_settled_fine',
    priority: 35,
    allOf: [],
    templates: [
      '{speakerName} counts the coin and crosses your name off the watch ledger. "Your fine is settled, {listenerName}. Keep your nose clean from here on."'
    ]
  },
  {
    id: 'guard_bounty_settled_bribe',
    category: 'guard_bounty_settled_bribe',
    priority: 35,
    allOf: [],
    templates: [
      '{speakerName} glances down the alley, pockets the purse smoothly, and tears the parchment in half. "What warrant? Move along, {listenerName}."'
    ]
  },
  {
    id: 'guard_bounty_settled_jail',
    category: 'guard_bounty_settled_jail',
    priority: 35,
    allOf: [],
    templates: [
      '{speakerName} stamps the release writ as the cell door creaks open. "You served your sentence in full, {listenerName}. Do not make me lock it behind you again."'
    ]
  },
  {
    id: 'guard_bounty_bribe_rejected',
    category: 'guard_bounty_bribe_rejected',
    priority: 35,
    allOf: [],
    templates: [
      '{speakerName} shoves your purse back with a sharp glare. "Save your coin for the magistrate, {listenerName}. Settle your fine properly or come quietly."'
    ]
  },

  // --- Combat & Idle Barks + Deflection ---
  {
    id: 'bark_combat_grudge',
    category: 'bark_combat',
    priority: 30,
    allOf: [{ factKey: 'rel.hasGrudge', op: 'eq', value: true }],
    templates: ['"Today I settle our score in blood, {listenerName}!"']
  },
  {
    id: 'bark_combat_default',
    category: 'bark_combat',
    priority: 5,
    allOf: [],
    templates: ['"Stand and fight!"', '"Steel yourself!"']
  },
  {
    id: 'bark_idle_default',
    category: 'bark_idle',
    priority: 5,
    allOf: [],
    templates: ['{speakerName} scans the surroundings quietly.']
  },
  {
    id: 'deflection_hostile',
    category: 'deflection',
    priority: 25,
    allOf: [{ factKey: 'rel.attitude', op: 'eq', value: 'unfriendly' }],
    templates: ['"Why would I tell you anything about that?"']
  },
  {
    id: 'deflection_default',
    category: 'deflection',
    priority: 5,
    allOf: [],
    templates: ['"I don\'t know anything about that."', '"You\'re asking the wrong person, {listenerName}."']
  }
];

/**
 * Merges campaign `dialoguePools` with `DEFAULT_DIALOGUE_POOLS` (campaign rules with the same ID override defaults).
 *
 * @param campaign Active CampaignData object.
 * @returns Merged list of `DialogueSnippetRule` definitions.
 */
export function resolveDialoguePools(campaign: Readonly<CampaignData> | undefined): ReadonlyArray<DialogueSnippetRule> {
  const customMap = campaign?.dialoguePools;
  if (!customMap) return DEFAULT_DIALOGUE_POOLS;
  const custom = Object.values(customMap);
  if (custom.length === 0) return DEFAULT_DIALOGUE_POOLS;
  const customIds = new Set(custom.map((r) => r.id));
  return [...custom, ...DEFAULT_DIALOGUE_POOLS.filter((r) => !customIds.has(r.id))];
}

function formatReadableLabel(id: string | undefined, fallback: string): string {
  if (!id) return fallback;
  const clean = id.includes(':') ? id.slice(id.indexOf(':') + 1) : id;
  return clean
    .split(/[_-]+/)
    .filter((p) => p.length > 0)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

interface GenericRulesetActorPayload {
  readonly creatureType?: string;
  readonly raceId?: string;
  readonly subtypes?: ReadonlyArray<string>;
  readonly alignment?: string;
  readonly tracks?: ReadonlyArray<{ readonly trackId: string }>;
  readonly abilityScores?: Readonly<Record<string, { readonly base?: number }>>;
}

function readActorRulesetPayload(state: Readonly<GameState>, entityId: EntityId): GenericRulesetActorPayload {
  const comp = getComponent(state, entityId, ComponentType.RulesetData) as RulesetDataComponent | undefined;
  return (comp?.payload as GenericRulesetActorPayload | undefined) ?? {};
}

const SATISFACTION_METER_KEYS: ReadonlySet<string> = new Set([
  'nourishment',
  'rest',
  'shelter',
  'comfort',
  'social',
  'safety'
]);

const PREFIX_REGISTER_TAG = 'register:';

function resolveVocalRegister(
  tags: ReadonlyArray<string>,
  speakerInt: number,
  speakerDeity: string,
  dominantFacets: ReadonlyArray<string>
): string {
  const explicit = tags.find((t) => t.startsWith(PREFIX_REGISTER_TAG));
  if (explicit) return explicit.slice(PREFIX_REGISTER_TAG.length);
  if (speakerInt <= 7) return 'simple';
  if (speakerInt >= 15) return 'scholarly';
  if (speakerDeity && dominantFacets.includes('high:altruism')) return 'devout';
  if (dominantFacets.includes('high:warmth') || dominantFacets.includes('high:gregariousness')) return 'warm';
  if (dominantFacets.includes('low:trust') || dominantFacets.includes('high:hostility')) return 'cynical';
  if (dominantFacets.includes('high:orderliness') || dominantFacets.includes('high:modesty')) return 'formal';
  return 'neutral';
}

/**
 * Projects all 11 character building blocks (`speakerId`, `listenerId`, environment, privacy, language,
 * social graph, needs, personality facets, preferences, nemesis history) into a flat `DialogueContextFactBag`.
 *
 * @param state Current readonly GameState.
 * @param speakerId Speaking actor EntityId.
 * @param listenerId Listening actor EntityId (typically the player).
 * @param contextOverrides Optional social action / gift / breach context overrides.
 * @returns Flat key-value `DialogueContextFactBag`.
 */
export function buildDialogueContextFactBag(
  state: Readonly<GameState>,
  speakerId: EntityId,
  listenerId: EntityId,
  contextOverrides: ProceduralDialogueContextOverrides = {}
): DialogueContextFactBag {
  const facts: Record<string, DialogueFactValue> = {};

  // 1. Species, Race, Subtypes, Creature Type & Non-Verbal status
  const speakerDnd = readActorRulesetPayload(state, speakerId);
  const listenerDnd = readActorRulesetPayload(state, listenerId);
  const templateComp = getComponent(state, speakerId, ComponentType.Template) as TemplateComponent | undefined;
  const tagsComp = getComponent(state, speakerId, ComponentType.Tags) as TagsComponent | undefined;
  const traitsComp = getComponent(state, speakerId, ComponentType.Traits) as TraitsComponent | undefined;
  const isBeast = isBeastOrNonVerbalCreature(state, speakerId);
  const comprehension = evaluateActorDialogueComprehension(state, listenerId, speakerId);
  const nonVerbalOnly = isBeast && !comprehension.understood;

  facts['speaker.creatureType'] = speakerDnd.creatureType ?? 'humanoid';
  facts['speaker.raceId'] = speakerDnd.raceId ?? '';
  facts['speaker.subtypes'] = speakerDnd.subtypes ?? [];
  facts['speaker.templateId'] = templateComp?.templateId ?? '';
  facts['speaker.tags'] = tagsComp?.tags ?? [];
  facts['speaker.traits'] = traitsComp?.traits ?? [];
  facts['speaker.isBeast'] = isBeast;
  facts['speaker.nonVerbalOnly'] = nonVerbalOnly;

  // 2. Occupation, Job Type, Class tracks & Faction
  const labor = getComponent(state, speakerId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
  const occupationDef = resolveOccupation(state.campaign, labor?.occupationId);
  const faction = getComponent(state, speakerId, ComponentType.Faction) as FactionComponent | undefined;
  const classIds = (speakerDnd.tracks ?? []).map((t) => t.trackId);
  facts['speaker.occupationId'] = labor?.occupationId ?? '';
  facts['speaker.jobTypeId'] = occupationDef?.primaryJobTypeId ?? '';
  facts['speaker.hasOccupation'] = Boolean(labor?.occupationId);
  facts['speaker.hobbyId'] = labor?.hobbyId ?? '';
  facts['speaker.classIds'] = classIds;
  facts['speaker.factionId'] = faction?.factionId ?? 'neutral';

  // 3. Mental & Social Ability Scores
  const speakerInt = speakerDnd.abilityScores?.int?.base ?? 10;
  facts['speaker.int'] = speakerInt;
  facts['speaker.wis'] = speakerDnd.abilityScores?.wis?.base ?? 10;
  facts['speaker.cha'] = speakerDnd.abilityScores?.cha?.base ?? 10;
  facts['listener.cha'] = listenerDnd.abilityScores?.cha?.base ?? 10;

  // 4. Alignment, Ethical Values, Vows & Religion
  const religion = getComponent(state, speakerId, ComponentType.Religion) as ReligionComponent | undefined;
  const listenerReligion = getComponent(state, listenerId, ComponentType.Religion) as ReligionComponent | undefined;
  const memory = getComponent(state, speakerId, ComponentType.Memory) as MemoryComponent | undefined;
  const speakerDeity = religion?.deityOrPatronId ?? '';
  const listenerDeity = listenerReligion?.deityOrPatronId ?? '';
  const activeVows = getActorInvariantTracks(state, speakerId)
    .filter((t) => t.status === 'active')
    .map((t) => t.trackId);

  facts['speaker.alignment'] = speakerDnd.alignment ?? 'N';
  facts['speaker.deityId'] = speakerDeity;
  facts['speaker.isClergy'] = isActorClergy(state, speakerId);
  facts['speaker.isGuard'] = isActorGuard(state, speakerId);
  facts['rel.sameDeity'] = Boolean(speakerDeity && speakerDeity === listenerDeity);
  facts['listener.deityFavorTier'] = classifyDeityFavorTier(listenerReligion);
  facts['listener.hasPenanceDebt'] = (listenerReligion?.penanceDebt ?? 0) > 0;
  facts['listener.standingTier'] = classifyStandingTier(getEffectiveStandingBetween(state, speakerId, listenerId));
  const listenerFame = getEffectiveFame(state, listenerId);
  const listenerInfamy = getEffectiveInfamy(state, listenerId);
  const guardVisibleBounties = isActorGuard(state, speakerId)
    ? getEffectiveActorBountiesForGuard(state, listenerId, speakerId)
    : [];
  const wantedSummary = computeActorWantedSummary(state, listenerId);
  const activeGuardFine = guardVisibleBounties.reduce((acc, b) => acc + b.totalFineUnits, 0);
  facts['listener.fame'] = listenerFame;
  facts['listener.infamy'] = listenerInfamy;
  facts['listener.fameTier'] = classifyFameTier(listenerFame);
  facts['listener.infamyTier'] = classifyInfamyTier(listenerInfamy);
  facts['listener.wantedTier'] = wantedSummary.wantedTier;
  facts['listener.activeBountyFine'] = isActorGuard(state, speakerId)
    ? activeGuardFine
    : wantedSummary.totalActiveFineUnits;
  facts['speaker.vows'] = activeVows;
  facts['speaker.hasActiveVows'] = activeVows.length > 0;
  if (memory?.values) {
    for (const [valKey, valNum] of Object.entries(memory.values)) {
      facts[`speaker.value.${valKey}`] = valNum;
    }
  }

  // 5. 50-Facet Personality & Vocal Register
  const dominantFacets: string[] = [];
  if (memory?.facets) {
    for (const [facetKey, facetNum] of Object.entries(memory.facets)) {
      facts[`speaker.facet.${facetKey}`] = facetNum;
      if (facetNum >= FACET_DOMINANT_HIGH_THRESHOLD) {
        dominantFacets.push(`high:${facetKey}`);
      } else if (facetNum <= FACET_DOMINANT_LOW_THRESHOLD) {
        dominantFacets.push(`low:${facetKey}`);
      }
    }
  }
  facts['speaker.dominantFacets'] = dominantFacets;
  facts['speaker.register'] = resolveVocalRegister(tagsComp?.tags ?? [], speakerInt, speakerDeity, dominantFacets);

  // 6. Urgent Homeostatic Needs & Mood (`NeedMeterState` 0..100 satisfaction meters + numeric deprivation keys)
  const needsComp = getComponent(state, speakerId, ComponentType.Needs) as NeedsComponent | undefined;
  const urgentNeeds: string[] = [];
  let highestUrgencyNeed = '';
  let highestUrgencyScore = 0;
  let isHungryFlag = false;
  let isExhaustedFlag = false;

  if (needsComp?.needs) {
    for (const [needKey, rawNeedEntry] of Object.entries(needsComp.needs)) {
      const isMeterObj = typeof rawNeedEntry === 'object' && rawNeedEntry !== null;
      const needVal = isMeterObj ? rawNeedEntry.current : rawNeedEntry;
      facts[`speaker.need.${needKey}`] = needVal;

      const isSatisfactionMeter = isMeterObj || SATISFACTION_METER_KEYS.has(needKey);
      const urgencyScore = isSatisfactionMeter ? 100 - needVal : needVal;
      const isUrgent = isSatisfactionMeter ? needVal <= NEED_LOW_THRESHOLD : needVal >= NEED_HIGH_URGENCY_THRESHOLD;

      if (isUrgent) {
        urgentNeeds.push(needKey);
        if (needKey === 'nourishment' || needKey === 'hunger') {
          isHungryFlag = true;
        }
        if (needKey === 'rest' || needKey === 'sleep') {
          isExhaustedFlag = true;
        }
      }
      if (urgencyScore > highestUrgencyScore) {
        highestUrgencyScore = urgencyScore;
        highestUrgencyNeed = needKey;
      }
    }
  }
  const moodScore = memory?.mood ?? BASELINE_MOOD;
  const moodTier = memory?.moodTier ?? classifyMoodTier(moodScore);
  facts['speaker.urgentNeeds'] = urgentNeeds;
  facts['speaker.highestUrgencyNeed'] = highestUrgencyNeed;
  facts['speaker.isHungry'] = isHungryFlag;
  facts['speaker.isExhausted'] = isExhaustedFlag;
  facts['speaker.moodScore'] = moodScore;
  facts['speaker.moodTier'] = moodTier;

  // 7. Preferences & Partner Ideals
  const prefs = getComponent(state, speakerId, ComponentType.Preferences) as PreferencesComponent | undefined;
  const lovedTags: string[] = [];
  const dislikedTags: string[] = [];
  if (prefs?.tagAffinities) {
    for (const [tag, weight] of Object.entries(prefs.tagAffinities)) {
      if (weight >= GIFT_LOVED_AFFINITY_THRESHOLD) lovedTags.push(tag);
      if (weight <= GIFT_DISLIKED_AFFINITY_THRESHOLD) dislikedTags.push(tag);
    }
  }
  const listenerSocialTags = collectActorSocialTags(state, listenerId);
  const matchesIdeal = Boolean(
    (prefs?.attractionTags ?? []).some((t) => listenerSocialTags.includes(t)) &&
    !(prefs?.excludedAttractionTags ?? []).some((t) => listenerSocialTags.includes(t))
  );
  facts['speaker.lovedTags'] = lovedTags;
  facts['speaker.dislikedTags'] = dislikedTags;
  facts['speaker.tabooTags'] = prefs?.tabooTags ?? [];
  facts['speaker.attractionTags'] = prefs?.attractionTags ?? [];
  facts['listener.matchesIdeal'] = matchesIdeal;

  // 8. Pairwise Social Graph (`speaker -> listener`)
  const attitudeRes = resolveEffectiveActorAttitude(state, speakerId, listenerId);
  const opinionRes = attitudeRes.opinion ?? computeDirectedOpinion(state, speakerId, listenerId);
  const edge = getDirectedSocialEdge(state, speakerId, listenerId);
  const axes = edge?.axes ?? {};
  const bonds = edge?.bonds ?? [];

  facts['rel.opinion'] = opinionRes.total;
  facts['rel.attitude'] = attitudeRes.attitude;
  facts['rel.quadrant'] = opinionRes.quadrant;
  facts['rel.hasGrudge'] = opinionRes.hasGrudge;
  facts['rel.bondKinds'] = bonds.map((b) => b.bondKind);
  facts['rel.affection'] = axes[RelationshipAxisKey.Affection] ?? 0;
  facts['rel.loyalty'] = axes[RelationshipAxisKey.Loyalty] ?? 0;
  facts['rel.trust'] = axes[RelationshipAxisKey.Loyalty] ?? axes['trust'] ?? 0;
  facts['rel.respect'] = axes[RelationshipAxisKey.Respect] ?? 0;
  facts['rel.attraction'] = axes[RelationshipAxisKey.Attraction] ?? 0;
  facts['rel.fear'] = axes[RelationshipAxisKey.Fear] ?? 0;
  facts['rel.resentment'] = axes[RelationshipAxisKey.Resentment] ?? 0;
  facts['rel.patience'] = edge?.currentPatience ?? DEFAULT_MAX_SOCIAL_PATIENCE;
  facts['rel.encounterMomentum'] = edge?.encounterPositiveMomentum ?? 0;

  const listenerSecretsOnSpeaker = getKnownUnexposedSecretsAbout(state, listenerId, speakerId);
  const speakerSecretsOnListener = getKnownUnexposedSecretsAbout(state, speakerId, listenerId);
  const listenerHookOnSpeaker = getStrongestUsableHook(state, listenerId, speakerId);
  const speakerHookOnListener = getStrongestUsableHook(state, speakerId, listenerId);
  facts['rel.listenerHasSecretOnSpeaker'] = listenerSecretsOnSpeaker.length > 0;
  facts['rel.speakerHasSecretOnListener'] = speakerSecretsOnListener.length > 0;
  facts['rel.listenerHasHookOnSpeaker'] = listenerHookOnSpeaker !== undefined;
  facts['rel.listenerHookStrength'] = listenerHookOnSpeaker?.strength ?? '';
  facts['rel.speakerHasHookOnListener'] = speakerHookOnListener !== undefined;

  const commandAuthority = resolveActorCommandAuthorityProfile(state, listenerId, speakerId);
  facts['rel.commandAuthority'] = commandAuthority.overallTier;
  facts['rel.commandAuthority.battle'] = commandAuthority.domains.battle;
  facts['rel.commandAuthority.work'] = commandAuthority.domains.work;
  facts['rel.commandAuthority.schedule'] = commandAuthority.domains.schedule;
  facts['rel.commandAuthority.mount'] = commandAuthority.domains.mount;

  // 9. Nemesis & Personal History
  const nemesis = getComponent(state, speakerId, ComponentType.Nemesis) as NemesisComponent | undefined;
  const chronicle = getComponent(state, speakerId, ComponentType.Chronicle) as ChronicleComponent | undefined;
  const scars =
    chronicle?.scars ?? (nemesis as unknown as { readonly scars?: ReadonlyArray<string> } | undefined)?.scars ?? [];
  const timesTalked = memory?.timesTalked ?? 0;
  facts['speaker.nemesisRank'] = nemesis?.rankId ?? '';
  facts['speaker.scars'] = scars;
  facts['speaker.hasScars'] = scars.length > 0;
  facts['speaker.timesTalked'] = timesTalked;
  facts['speaker.hasMetListener'] = timesTalked > 0 || edge !== undefined;

  // 10. Environment, Schedule Activity, Weather, Privacy & Social Action Context
  const calendar = readCalendarContext(state as GameState);
  const speakerPos = (getComponent(state, speakerId, ComponentType.Position) as PositionComponent | undefined) ??
    (getComponent(state, listenerId, ComponentType.Position) as PositionComponent | undefined) ?? {
      type: ComponentType.Position,
      x: 0,
      y: 0,
      z: 0
    };
  const scheduleComp = getComponent(state, speakerId, ComponentType.Schedule) as ScheduleComponent | undefined;
  const activeScheduleBlock = scheduleComp ? resolveActiveScheduleBlock(state as GameState, scheduleComp) : undefined;
  const outdoorWeather = getActiveOutdoorWeatherAt(state as GameState, speakerPos.x, speakerPos.y);
  const privacy = evaluateLocationPrivacy(state, state.currentAreaId, speakerPos, [speakerId, listenerId]);

  facts['env.areaId'] = state.currentAreaId;
  facts['env.phaseId'] = calendar.clock.phaseId;
  facts['env.season'] = calendar.seasonal.season;
  facts['env.activity'] = activeScheduleBlock?.activityId ?? '';
  facts['env.placeTag'] = activeScheduleBlock?.placeTag ?? '';
  facts['env.weather'] = outdoorWeather?.kind ?? 'clear';
  facts['env.isPrivate'] = privacy.isPrivate;
  facts['env.witnessCount'] = privacy.witnessIds.length;
  facts['context.socialActionId'] = contextOverrides.socialActionId ?? '';
  facts['context.actionOutcome'] = contextOverrides.actionOutcome ?? '';
  facts['context.giftAffinity'] = contextOverrides.giftAffinity ?? '';
  facts['context.exclusivityBreachDimension'] = contextOverrides.exclusivityBreachDimension ?? '';

  // 11. Language Comprehension
  facts['lang.understood'] = comprehension.understood;
  facts['lang.canSpeakBack'] = comprehension.canSpeakBack;
  facts['lang.activeLanguageId'] = comprehension.activeLanguageId;
  facts['lang.comprehendedViaMagic'] = Boolean(comprehension.comprehendedViaMagic);

  return facts;
}

/**
 * Evaluates a single declarative `DialogueFactPredicate` against a `DialogueContextFactBag`.
 */
export function evaluateFactPredicate(
  factBag: DialogueContextFactBag,
  predicate: Readonly<DialogueFactPredicate>
): boolean {
  const actual = factBag[predicate.factKey];
  const expected = predicate.value;

  switch (predicate.op) {
    case 'eq':
      return actual === expected;
    case 'neq':
      return actual !== expected;
    case 'gt':
      return typeof actual === 'number' && typeof expected === 'number' && actual > expected;
    case 'gte':
      return typeof actual === 'number' && typeof expected === 'number' && actual >= expected;
    case 'lt':
      return typeof actual === 'number' && typeof expected === 'number' && actual < expected;
    case 'lte':
      return typeof actual === 'number' && typeof expected === 'number' && actual <= expected;
    case 'includes':
      if (Array.isArray(actual)) {
        return actual.includes(String(expected));
      }
      if (typeof actual === 'string' && typeof expected === 'string') {
        return actual.includes(expected);
      }
      return false;
    case 'not_includes':
      if (Array.isArray(actual)) {
        return !actual.includes(String(expected));
      }
      if (typeof actual === 'string' && typeof expected === 'string') {
        return !actual.includes(expected);
      }
      return true;
    default: {
      const _exhaustive: never = predicate.op;
      return _exhaustive;
    }
  }
}

/**
 * Selects the highest-scoring declarative `DialogueSnippetRule` matching `category` and `factBag`.
 *
 * @param pools Snippet rule pools to search.
 * @param category Target snippet category (e.g. `'greeting'`, `'offering_accepted'`).
 * @param factBag Prebuilt 11-building-block `DialogueContextFactBag`.
 * @param speakerId Speaking actor EntityId (for rule cooldown lookup).
 * @param currentTurn Current world turn number.
 * @returns Best matching rule and score, or `undefined` when no rule qualifies.
 */
export function selectBestSnippetRule(
  pools: ReadonlyArray<DialogueSnippetRule>,
  category: string,
  factBag: DialogueContextFactBag,
  speakerId: EntityId,
  currentTurn: number
): { readonly rule: DialogueSnippetRule; readonly score: number } | undefined {
  let bestRule: DialogueSnippetRule | undefined;
  let bestScore = -Infinity;

  const candidates = pools.filter((r) => r.category === category);
  for (const rule of candidates) {
    if (rule.allOf.some((pred) => !evaluateFactPredicate(factBag, pred))) {
      continue;
    }
    if (rule.anyOf && rule.anyOf.length > 0 && !rule.anyOf.some((pred) => evaluateFactPredicate(factBag, pred))) {
      continue;
    }
    if (rule.noneOf && rule.noneOf.some((pred) => evaluateFactPredicate(factBag, pred))) {
      continue;
    }

    if (rule.cooldownTurns && rule.cooldownTurns > 0) {
      const cacheKey = `${speakerId}:${rule.id}`;
      const lastTurn = speakerRuleLastUsedTurn.get(cacheKey);
      if (lastTurn !== undefined && currentTurn >= lastTurn && currentTurn - lastTurn < rule.cooldownTurns) {
        continue;
      }
    }

    let score = rule.priority * RUSKIN_PRIORITY_SCORE_WEIGHT + rule.allOf.length * RUSKIN_PREDICATE_SPECIFICITY_WEIGHT;

    if (rule.scoreBoostIf) {
      for (const boost of rule.scoreBoostIf) {
        if (evaluateFactPredicate(factBag, boost.predicate)) {
          score += boost.weight;
        }
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestRule = rule;
    }
  }

  // Fallback: if all matching rules were on cooldown, retry ignoring cooldown
  if (!bestRule) {
    for (const rule of candidates) {
      if (rule.allOf.some((pred) => !evaluateFactPredicate(factBag, pred))) continue;
      if (rule.anyOf && rule.anyOf.length > 0 && !rule.anyOf.some((pred) => evaluateFactPredicate(factBag, pred))) {
        continue;
      }
      if (rule.noneOf && rule.noneOf.some((pred) => evaluateFactPredicate(factBag, pred))) continue;
      const score =
        rule.priority * RUSKIN_PRIORITY_SCORE_WEIGHT + rule.allOf.length * RUSKIN_PREDICATE_SPECIFICITY_WEIGHT;
      if (score > bestScore) {
        bestScore = score;
        bestRule = rule;
      }
    }
  }

  if (!bestRule) return undefined;
  return { rule: bestRule, score: bestScore };
}

/**
 * Recursively expands `{slot:*}` and actor/context tokens (`{speakerName}`, `{listenerName}`, `{deityName}`, etc.)
 * inside a Ruskin dialogue or god-whisper template string.
 *
 * @param template Raw template string containing placeholder tokens.
 * @param state Readonly GameState.
 * @param speakerId Speaking actor EntityId.
 * @param listenerId Listening actor EntityId.
 * @param factBag Prebuilt `DialogueContextFactBag`.
 * @param pools Snippet rule pools used for `{slot:*}` expansion.
 * @param contextOverrides Optional context token overrides (including `deityName`).
 * @param depth Current recursion depth.
 * @returns Expanded single-line text.
 */
export function expandDialogueTemplateTokens(
  template: string,
  state: Readonly<GameState>,
  speakerId: EntityId,
  listenerId: EntityId,
  factBag: DialogueContextFactBag,
  pools: ReadonlyArray<DialogueSnippetRule>,
  contextOverrides: ProceduralDialogueContextOverrides,
  depth = 0
): string {
  const MAX_SLOT_RECURSION_DEPTH = 3;
  let expanded = template;

  if (depth < MAX_SLOT_RECURSION_DEPTH && expanded.includes('{slot:')) {
    expanded = expanded.replace(/\{slot:([a-zA-Z0-9_:-]+)\}/g, (_full, slotName: string) => {
      const slotCategory = `slot:${slotName}`;
      const match = selectBestSnippetRule(pools, slotCategory, factBag, speakerId, state.globalTurn ?? 0);
      if (!match || match.rule.templates.length === 0) return '';
      const turnSeed = Math.abs((state.globalTurn ?? 0) + Number(speakerId) * 7 + depth * 13);
      const chosenTemplate = match.rule.templates[turnSeed % match.rule.templates.length] ?? match.rule.templates[0]!;
      return expandDialogueTemplateTokens(
        chosenTemplate,
        state,
        speakerId,
        listenerId,
        factBag,
        pools,
        contextOverrides,
        depth + 1
      );
    });
  }

  const speakerName = resolveEntityDisplayName(state, speakerId, 'They');
  const listenerName = resolveEntityDisplayName(state, listenerId, 'traveler');
  const occupationId = typeof factBag['speaker.occupationId'] === 'string' ? factBag['speaker.occupationId'] : '';
  const occupationName = formatReadableLabel(occupationId, 'denizen');
  const deityId = typeof factBag['speaker.deityId'] === 'string' ? factBag['speaker.deityId'] : '';
  const deityName = contextOverrides.deityName ?? formatReadableLabel(deityId, 'the gods');
  const lovedTags = Array.isArray(factBag['speaker.lovedTags']) ? factBag['speaker.lovedTags'] : [];
  const lovedTag = formatReadableLabel(lovedTags[0], 'fine gifts').toLowerCase();
  const giftItemName = contextOverrides.giftItemName ?? 'offering';
  const betrayedPartnerName = contextOverrides.betrayedPartnerName ?? 'your partner';

  return expanded
    .replace(/\{speakerName\}/g, speakerName)
    .replace(/\{listenerName\}/g, listenerName)
    .replace(/\{occupationName\}/g, occupationName)
    .replace(/\{deityName\}/g, deityName)
    .replace(/\{lovedTag\}/g, lovedTag)
    .replace(/\{giftItemName\}/g, giftItemName)
    .replace(/\{betrayedPartnerName\}/g, betrayedPartnerName)
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Stage 2 Ruskin Fuzzy Pattern Matcher & Slot-Grammar Composer SPOC:
 * Evaluates declarative `DialogueSnippetRule` pools against the 11-building-block `DialogueContextFactBag`,
 * selects the highest-specificity matching rule, expands `{slot:*}` and actor/context variables,
 * and records snippet cooldowns.
 *
 * @param state Current readonly GameState.
 * @param speakerId Speaking actor EntityId.
 * @param listenerId Listening actor EntityId.
 * @param category Snippet category (e.g. `'greeting'`, `'social_reply'`, `'gift_loved'`, `'deflection'`).
 * @param contextOverrides Optional social action / gift / breach context overrides.
 * @returns Structured `ComposedProceduralDialogue`.
 */
export function composeProceduralDialogueLine(
  state: Readonly<GameState>,
  speakerId: EntityId,
  listenerId: EntityId,
  category: string,
  contextOverrides: ProceduralDialogueContextOverrides = {}
): ComposedProceduralDialogue {
  const pools = resolveDialoguePools(state.campaign);
  const factBag = buildDialogueContextFactBag(state, speakerId, listenerId, contextOverrides);
  const currentTurn = state.globalTurn ?? 0;
  const selected = selectBestSnippetRule(pools, category, factBag, speakerId, currentTurn);
  const nonVerbalOnly = factBag['speaker.nonVerbalOnly'] === true;

  if (!selected || selected.rule.templates.length === 0) {
    const speakerName = resolveEntityDisplayName(state, speakerId, 'They');
    return {
      text: `${speakerName} regards you quietly.`,
      ruleId: 'fallback_empty',
      score: 0,
      nonVerbalOnly
    };
  }

  if (selected.rule.cooldownTurns && selected.rule.cooldownTurns > 0) {
    speakerRuleLastUsedTurn.set(`${speakerId}:${selected.rule.id}`, currentTurn);
  }

  const templateIndex = Math.abs(currentTurn + Number(speakerId) * 11) % selected.rule.templates.length;
  const rawTemplate = selected.rule.templates[templateIndex] ?? selected.rule.templates[0]!;
  let text = expandDialogueTemplateTokens(rawTemplate, state, speakerId, listenerId, factBag, pools, contextOverrides);

  const langUnderstood = factBag['lang.understood'] === true;
  if (!langUnderstood && !nonVerbalOnly && text.includes('"')) {
    const activeLang =
      typeof factBag['lang.activeLanguageId'] === 'string' && factBag['lang.activeLanguageId']
        ? factBag['lang.activeLanguageId']
        : 'common';
    text = obfuscateQuotedSpeechOnly(text, activeLang);
  }

  return {
    text,
    ruleId: selected.rule.id,
    score: selected.score,
    nonVerbalOnly
  };
}
