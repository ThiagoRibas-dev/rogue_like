import {
  BASELINE_MOOD,
  BREAK_FACET_BERSERK_THRESHOLD,
  BREAK_FACET_HIDE_THRESHOLD,
  BREAK_FACET_TANTRUM_THRESHOLD,
  CanonicalInspirationKind,
  CanonicalMentalBreakKind,
  CanonicalMoodTier,
  DEFAULT_FACET_NEUTRAL,
  DEFAULT_INSPIRATION_DURATION_TURNS,
  DEFAULT_MENTAL_BREAK_DURATION_TURNS,
  DEFAULT_THOUGHT_DEFINITIONS,
  FacetBindingKey,
  INSPIRATION_FACET_CRAFT_THRESHOLD,
  INSPIRATION_FACET_VALOR_THRESHOLD,
  MAX_NEED_VALUE,
  MAX_TRANSIENT_THOUGHTS,
  MIN_NEED_VALUE,
  MOOD_BREAKING_THRESHOLD,
  MOOD_CATATONIC_THRESHOLD,
  MOOD_ECSTATIC_THRESHOLD,
  MOOD_HAPPY_THRESHOLD,
  MOOD_STRESSED_THRESHOLD,
  RESILIENCE_DAMPENER_BASE,
  RESILIENCE_DAMPENER_MIN,
  RESILIENCE_DAMPENER_SLOPE,
  STRESS_MOOD_PENALTY_FACTOR,
  THOUGHT_DEFAULT_STRESS_MAX,
  THOUGHT_DEFAULT_STRESS_MIN,
  THOUGHT_DURATION_MEDIUM,
  THOUGHT_MOOD_TO_STRESS_DIVISOR
} from '../../constants/personality.constants.ts';
import {
  AIBehaviorKey,
  MENTAL_BREAK_BERSERK_AGGRO_RADIUS,
  MENTAL_BREAK_HIDE_HP_THRESHOLD
} from '../../constants/schedule.constants.ts';
import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import type {
  CampaignData,
  InspirationDefinition,
  MentalBreakDefinition,
  PsychologyRulesConfig
} from '../../types/campaign.types.ts';
import {
  ComponentType,
  type ActiveInspirationState,
  type ActiveMentalBreakState,
  type InspirationKind,
  type MemoryComponent,
  type MentalBreakKind,
  type MoodTier,
  type Thought
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { resolveBoundFacetValue } from '../../utils/psychology_facets.ts';
import { resolveMergedVocabulary } from '../../utils/vocabulary_registry.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';

/** Built-in Console mental break taxonomy extended declaratively via `campaign.mentalBreakKinds`. */
export const DEFAULT_MENTAL_BREAK_KINDS: Readonly<Record<string, MentalBreakDefinition>> = {
  [CanonicalMentalBreakKind.Berserk]: {
    id: CanonicalMentalBreakKind.Berserk,
    label: 'Berserk',
    category: 'extreme',
    durationTurns: DEFAULT_MENTAL_BREAK_DURATION_TURNS,
    aiOverrideBehavior: AIBehaviorKey.Hunt,
    aggroRadiusOverride: MENTAL_BREAK_BERSERK_AGGRO_RADIUS,
    causesRecklessFriendlyFire: true,
    grantedTags: ['mental_break:berserk']
  },
  [CanonicalMentalBreakKind.HideInRoom]: {
    id: CanonicalMentalBreakKind.HideInRoom,
    label: 'Hide in Room',
    category: 'minor',
    durationTurns: DEFAULT_MENTAL_BREAK_DURATION_TURNS,
    aiOverrideBehavior: AIBehaviorKey.Flee,
    hpThresholdOverride: MENTAL_BREAK_HIDE_HP_THRESHOLD,
    grantedTags: ['mental_break:hide_in_room']
  },
  [CanonicalMentalBreakKind.Tantrum]: {
    id: CanonicalMentalBreakKind.Tantrum,
    label: 'Tantrum',
    category: 'major',
    durationTurns: DEFAULT_MENTAL_BREAK_DURATION_TURNS,
    aiOverrideBehavior: AIBehaviorKey.Hunt,
    aggroRadiusOverride: MENTAL_BREAK_BERSERK_AGGRO_RADIUS,
    grantedTags: ['mental_break:tantrum']
  },
  [CanonicalMentalBreakKind.DazeWander]: {
    id: CanonicalMentalBreakKind.DazeWander,
    label: 'Dazed Wander',
    category: 'minor',
    durationTurns: DEFAULT_MENTAL_BREAK_DURATION_TURNS,
    aiOverrideBehavior: AIBehaviorKey.Wander,
    grantedTags: ['mental_break:daze_wander']
  }
};

/** Built-in Console inspiration taxonomy extended declaratively via `campaign.inspirationKinds`. */
export const DEFAULT_INSPIRATION_KINDS: Readonly<Record<string, InspirationDefinition>> = {
  [CanonicalInspirationKind.InspiredValor]: {
    id: CanonicalInspirationKind.InspiredValor,
    label: 'Inspired Valor',
    category: 'combat',
    durationTurns: DEFAULT_INSPIRATION_DURATION_TURNS,
    grantedTags: ['inspiration:inspired_valor']
  },
  [CanonicalInspirationKind.InspiredCraft]: {
    id: CanonicalInspirationKind.InspiredCraft,
    label: 'Inspired Craft',
    category: 'craft',
    durationTurns: DEFAULT_INSPIRATION_DURATION_TURNS,
    workRateMultiplier: 2.0,
    grantedTags: ['inspiration:inspired_craft']
  },
  [CanonicalInspirationKind.WorkFrenzy]: {
    id: CanonicalInspirationKind.WorkFrenzy,
    label: 'Work Frenzy',
    category: 'work',
    durationTurns: DEFAULT_INSPIRATION_DURATION_TURNS,
    workRateMultiplier: 1.5,
    grantedTags: ['inspiration:work_frenzy']
  }
};

/** Resolved AI execution and friendly-fire profile for an active mental break (`B7`). */
export interface MentalBreakExecutionProfile {
  readonly behaviorId: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly causesRecklessFriendlyFire: boolean;
}

interface MentalBreakCategoryDefault {
  readonly behaviorId: AIBehaviorKey;
  readonly aggroRadius?: number | undefined;
  readonly hpThreshold?: number | undefined;
  readonly causesRecklessFriendlyFire: boolean;
}

/** Exhaustive category defaults used when a custom `MentalBreakDefinition` omits `aiOverrideBehavior`. */
export const MENTAL_BREAK_CATEGORY_DEFAULTS: Readonly<
  Record<MentalBreakDefinition['category'], MentalBreakCategoryDefault>
> = {
  extreme: {
    behaviorId: AIBehaviorKey.Hunt,
    aggroRadius: MENTAL_BREAK_BERSERK_AGGRO_RADIUS,
    causesRecklessFriendlyFire: true
  },
  berserk: {
    behaviorId: AIBehaviorKey.Hunt,
    aggroRadius: MENTAL_BREAK_BERSERK_AGGRO_RADIUS,
    causesRecklessFriendlyFire: true
  },
  destructive: {
    behaviorId: AIBehaviorKey.Hunt,
    aggroRadius: MENTAL_BREAK_BERSERK_AGGRO_RADIUS,
    causesRecklessFriendlyFire: false
  },
  major: {
    behaviorId: AIBehaviorKey.Hunt,
    aggroRadius: MENTAL_BREAK_BERSERK_AGGRO_RADIUS,
    causesRecklessFriendlyFire: false
  },
  withdraw: {
    behaviorId: AIBehaviorKey.Flee,
    hpThreshold: MENTAL_BREAK_HIDE_HP_THRESHOLD,
    causesRecklessFriendlyFire: false
  },
  minor: {
    behaviorId: AIBehaviorKey.Wander,
    causesRecklessFriendlyFire: false
  },
  custom: {
    behaviorId: AIBehaviorKey.Wander,
    causesRecklessFriendlyFire: false
  }
};

/**
 * Resolves the canonical AI execution behavior, parameters, and friendly-fire escalation for `breakKind`
 * using `resolveMentalBreakKinds(campaign)` and `MENTAL_BREAK_CATEGORY_DEFAULTS` (`B7`).
 *
 * @param campaign Optional CampaignData declaring custom mental break kinds.
 * @param breakKind Active mental break identifier.
 * @returns Resolved execution profile.
 */
export function resolveMentalBreakExecutionProfile(
  campaign: Readonly<CampaignData> | undefined,
  breakKind: MentalBreakKind
): MentalBreakExecutionProfile {
  const def = resolveMentalBreakKinds(campaign)[breakKind];
  const categoryDefault = MENTAL_BREAK_CATEGORY_DEFAULTS[def?.category ?? 'custom'];
  const behaviorId = def?.aiOverrideBehavior ?? categoryDefault.behaviorId;
  const aggroRadius = def?.aggroRadiusOverride ?? categoryDefault.aggroRadius;
  const hpThreshold = def?.hpThresholdOverride ?? categoryDefault.hpThreshold;
  return {
    behaviorId,
    params: {
      ...(aggroRadius !== undefined ? { aggroRadius } : {}),
      ...(hpThreshold !== undefined ? { threshold: hpThreshold } : {})
    },
    causesRecklessFriendlyFire: def?.causesRecklessFriendlyFire ?? categoryDefault.causesRecklessFriendlyFire
  };
}

/**
 * Resolves the merged mental break kind registry (`DEFAULT_MENTAL_BREAK_KINDS` + `campaign.mentalBreakKinds`).
 *
 * @param campaign Optional CampaignData declaring custom mental break kinds.
 * @returns Merged mental break kind dictionary.
 */
export function resolveMentalBreakKinds(
  campaign?: Readonly<CampaignData>
): Readonly<Record<string, MentalBreakDefinition>> {
  return resolveMergedVocabulary(DEFAULT_MENTAL_BREAK_KINDS, campaign?.mentalBreakKinds);
}

/**
 * Resolves the merged inspiration kind registry (`DEFAULT_INSPIRATION_KINDS` + `campaign.inspirationKinds`).
 *
 * @param campaign Optional CampaignData declaring custom inspiration kinds.
 * @returns Merged inspiration kind dictionary.
 */
export function resolveInspirationKinds(
  campaign?: Readonly<CampaignData>
): Readonly<Record<string, InspirationDefinition>> {
  return resolveMergedVocabulary(DEFAULT_INSPIRATION_KINDS, campaign?.inspirationKinds);
}

/** Input payload for adding or stacking a decaying situational thought on an actor. */
export interface AddThoughtInput {
  readonly thoughtId: string;
  readonly eventSummary: string;
  readonly moodDelta: number;
  readonly stressDelta?: number | undefined;
  readonly durationTurns?: number | undefined;
  readonly maxStacks?: number | undefined;
  readonly relatedEntityId?: EntityId | undefined;
}

/** Optional per-event overrides merged over campaign and fallback thought descriptors. */
export interface ThoughtResolutionOverrides {
  readonly thoughtId?: string | undefined;
  readonly moodDelta?: number | undefined;
  readonly stressDelta?: number | undefined;
  readonly durationTurns?: number | undefined;
  readonly maxStacks?: number | undefined;
  readonly summaryTemplate?: string | undefined;
  readonly relatedEntityId?: EntityId | undefined;
}

/**
 * Resolves a declarative situational thought descriptor from `campaign.rules.psychology.thoughtDefinitions[slotKey]`,
 * falling back to `DEFAULT_THOUGHT_DEFINITIONS[slotKey]` and merging any per-event overrides without hardcoding IDs.
 *
 * @param campaign Active CampaignData holding optional `rules.psychology.thoughtDefinitions`.
 * @param slotKey Semantic slot key (e.g. `'site_burned'`, `'freezing_cold'`, `'crafted_item'`).
 * @param fallbackSummary Default human-readable event summary interpolated into `{summary}` when templated.
 * @param overrides Optional per-event overrides taking highest precedence.
 * @returns Normalized `AddThoughtInput` ready for `addTimedThought`.
 */
export function resolveConfiguredThought(
  campaign: Readonly<CampaignData>,
  slotKey: string,
  fallbackSummary: string,
  overrides?: ThoughtResolutionOverrides
): AddThoughtInput {
  const configured = campaign.rules.psychology?.thoughtDefinitions?.[slotKey];
  const base = configured ?? DEFAULT_THOUGHT_DEFINITIONS[slotKey];
  const template = overrides?.summaryTemplate ?? configured?.summaryTemplate;
  const eventSummary = template ? template.replace(/\{summary\}/g, fallbackSummary) : fallbackSummary;

  const thoughtId = overrides?.thoughtId ?? base?.thoughtId ?? slotKey;
  const moodDelta = overrides?.moodDelta ?? base?.moodDelta ?? 0;
  const stressDelta = overrides?.stressDelta ?? configured?.stressDelta;
  const durationTurns = overrides?.durationTurns ?? base?.durationTurns ?? THOUGHT_DURATION_MEDIUM;
  const maxStacks = overrides?.maxStacks ?? base?.maxStacks;

  return {
    thoughtId,
    eventSummary,
    moodDelta,
    durationTurns,
    ...(stressDelta !== undefined ? { stressDelta } : {}),
    ...(maxStacks !== undefined ? { maxStacks } : {}),
    ...(overrides?.relatedEntityId !== undefined ? { relatedEntityId: overrides.relatedEntityId } : {})
  };
}

/** Classifies a numeric mood score (`0..100`) into a discrete canonical `MoodTier`. */
export function classifyMoodTier(moodScore: number): MoodTier {
  if (moodScore >= MOOD_ECSTATIC_THRESHOLD) return CanonicalMoodTier.Ecstatic;
  if (moodScore >= MOOD_HAPPY_THRESHOLD) return CanonicalMoodTier.Happy;
  if (moodScore > MOOD_STRESSED_THRESHOLD) return CanonicalMoodTier.Content;
  if (moodScore > MOOD_BREAKING_THRESHOLD) return CanonicalMoodTier.Stressed;
  if (moodScore > MOOD_CATATONIC_THRESHOLD) return CanonicalMoodTier.Breaking;
  return CanonicalMoodTier.Catatonic;
}

function createEmptyMemoryFallback(): MemoryComponent {
  return {
    type: ComponentType.Memory,
    factionStandings: {},
    grudges: [],
    facts: [],
    knowledge: {}
  };
}

/**
 * Adds a decaying, stackable situational `Thought` onto an actor's `MemoryComponent`
 * and recalculates their aggregated mood & inspiration/mental break thresholds.
 */
export function addTimedThought(state: GameState, entityId: EntityId, input: AddThoughtInput): GameState {
  const existing =
    (getComponent(state, entityId, ComponentType.Memory) as MemoryComponent | undefined) ?? createEmptyMemoryFallback();
  const currentTurn = state.globalTurn ?? 0;
  const activeThoughts = [...(existing.thoughts ?? [])].filter(
    (t) => t.expiresAtTurn === undefined || t.expiresAtTurn > currentTurn
  );

  const expiresAtTurn = input.durationTurns !== undefined ? currentTurn + Math.max(1, input.durationTurns) : undefined;
  const existingIdx = activeThoughts.findIndex((t) => t.thoughtId === input.thoughtId);

  if (existingIdx >= 0) {
    const prev = activeThoughts[existingIdx]!;
    const maxStacks = input.maxStacks ?? prev.maxStacks ?? 1;
    const nextStacks = Math.min(maxStacks, (prev.stackCount ?? 1) + 1);
    activeThoughts[existingIdx] = {
      ...prev,
      turn: currentTurn,
      eventSummary: input.eventSummary,
      moodDelta: input.moodDelta,
      stressDelta: input.stressDelta ?? prev.stressDelta,
      stackCount: nextStacks,
      ...(maxStacks > 1 ? { maxStacks } : {}),
      ...(expiresAtTurn !== undefined ? { expiresAtTurn } : {}),
      ...(input.relatedEntityId !== undefined ? { relatedEntityId: input.relatedEntityId } : {})
    };
  } else {
    if (activeThoughts.length >= MAX_TRANSIENT_THOUGHTS) {
      activeThoughts.shift();
    }
    activeThoughts.push({
      turn: currentTurn,
      thoughtId: input.thoughtId,
      eventSummary: input.eventSummary,
      stressDelta:
        input.stressDelta ??
        Math.max(
          THOUGHT_DEFAULT_STRESS_MIN,
          Math.min(THOUGHT_DEFAULT_STRESS_MAX, -Math.round(input.moodDelta / THOUGHT_MOOD_TO_STRESS_DIVISOR))
        ),
      moodDelta: input.moodDelta,
      stackCount: 1,
      ...(input.maxStacks !== undefined && input.maxStacks > 1 ? { maxStacks: input.maxStacks } : {}),
      ...(expiresAtTurn !== undefined ? { expiresAtTurn } : {}),
      ...(input.relatedEntityId !== undefined ? { relatedEntityId: input.relatedEntityId } : {})
    });
  }

  const evaluated = recalculateActorMood(
    {
      ...existing,
      thoughts: activeThoughts
    },
    currentTurn,
    state.campaign.rules.psychology?.moodBreakingThreshold,
    state.campaign.rules.psychology?.moodInspirationThreshold,
    state.campaign.rules.psychology,
    state.campaign
  );

  return addComponent(state, entityId, evaluated.memory);
}

function selectMentalBreakKind(
  facets: Readonly<Record<string, number>> | undefined,
  rulesPsychology?: PsychologyRulesConfig
): MentalBreakKind {
  const aggressionBerserk = resolveBoundFacetValue(facets, rulesPsychology, FacetBindingKey.BreakBerserk);
  const cowardice = resolveBoundFacetValue(facets, rulesPsychology, FacetBindingKey.BreakHide);
  const aggressionTantrum = resolveBoundFacetValue(facets, rulesPsychology, FacetBindingKey.BreakTantrum);
  if (aggressionBerserk >= BREAK_FACET_BERSERK_THRESHOLD) return CanonicalMentalBreakKind.Berserk;
  if (cowardice >= BREAK_FACET_HIDE_THRESHOLD) return CanonicalMentalBreakKind.HideInRoom;
  if (aggressionTantrum >= BREAK_FACET_TANTRUM_THRESHOLD) return CanonicalMentalBreakKind.Tantrum;
  return CanonicalMentalBreakKind.DazeWander;
}

function selectInspirationKind(
  facets: Readonly<Record<string, number>> | undefined,
  rulesPsychology?: PsychologyRulesConfig
): InspirationKind {
  const diligence = resolveBoundFacetValue(facets, rulesPsychology, FacetBindingKey.InspirationCraft);
  const bravery = resolveBoundFacetValue(facets, rulesPsychology, FacetBindingKey.InspirationValor);
  if (bravery >= INSPIRATION_FACET_VALOR_THRESHOLD) return CanonicalInspirationKind.InspiredValor;
  if (diligence >= INSPIRATION_FACET_CRAFT_THRESHOLD) return CanonicalInspirationKind.InspiredCraft;
  return CanonicalInspirationKind.WorkFrenzy;
}

/**
 * Purely prunes expired thoughts, computes facet-weighted mood (`0..100`), updates `moodTier`,
 * and triggers/expires `activeInspiration` and `activeMentalBreak` states.
 */
export function recalculateActorMood(
  memory: MemoryComponent,
  currentTurn: number,
  breakingThresholdOverride?: number,
  inspirationThresholdOverride?: number,
  rulesPsychology?: PsychologyRulesConfig,
  campaign?: Readonly<CampaignData>
): {
  readonly memory: MemoryComponent;
  readonly triggeredBreak?: MentalBreakKind | undefined;
  readonly triggeredInspiration?: InspirationKind | undefined;
} {
  const validThoughts: Thought[] = (memory.thoughts ?? []).filter(
    (t) => t.expiresAtTurn === undefined || t.expiresAtTurn > currentTurn
  );

  let netMoodDelta = 0;
  for (const t of validThoughts) {
    const rawDelta = t.moodDelta !== undefined ? t.moodDelta : -t.stressDelta;
    const stacks = t.stackCount ?? 1;
    netMoodDelta += rawDelta * stacks;
  }

  // Temperament resilience slightly dampens negative mood swings
  const resilience = resolveBoundFacetValue(
    memory.facets,
    rulesPsychology,
    FacetBindingKey.Resilience,
    DEFAULT_FACET_NEUTRAL
  );
  if (netMoodDelta < 0) {
    const dampener = Math.max(
      RESILIENCE_DAMPENER_MIN,
      RESILIENCE_DAMPENER_BASE - resilience * RESILIENCE_DAMPENER_SLOPE
    );
    netMoodDelta = Math.round(netMoodDelta * dampener);
  }

  const stressPenalty = Math.round((memory.stress ?? 0) * STRESS_MOOD_PENALTY_FACTOR);
  const mood = Math.max(MIN_NEED_VALUE, Math.min(MAX_NEED_VALUE, BASELINE_MOOD + netMoodDelta - stressPenalty));
  const moodTier = classifyMoodTier(mood);

  let activeInspiration: ActiveInspirationState | undefined =
    memory.activeInspiration && memory.activeInspiration.expiresAtTurn > currentTurn
      ? memory.activeInspiration
      : undefined;
  let activeMentalBreak: ActiveMentalBreakState | undefined =
    memory.activeMentalBreak && memory.activeMentalBreak.expiresAtTurn > currentTurn
      ? memory.activeMentalBreak
      : undefined;

  let triggeredBreak: MentalBreakKind | undefined;
  let triggeredInspiration: InspirationKind | undefined;
  const breakThreshold = breakingThresholdOverride ?? MOOD_BREAKING_THRESHOLD;
  const inspirationThreshold = inspirationThresholdOverride ?? MOOD_ECSTATIC_THRESHOLD;

  const breakRegistry = resolveMentalBreakKinds(campaign);
  const inspirationRegistry = resolveInspirationKinds(campaign);

  if (mood <= breakThreshold && !activeMentalBreak) {
    const kind = selectMentalBreakKind(memory.facets, rulesPsychology);
    const durationTurns = breakRegistry[kind]?.durationTurns ?? DEFAULT_MENTAL_BREAK_DURATION_TURNS;
    activeMentalBreak = { kind, expiresAtTurn: currentTurn + durationTurns };
    activeInspiration = undefined;
    triggeredBreak = kind;
  } else if (mood >= inspirationThreshold && !activeInspiration && !activeMentalBreak) {
    const kind = selectInspirationKind(memory.facets, rulesPsychology);
    const durationTurns = inspirationRegistry[kind]?.durationTurns ?? DEFAULT_INSPIRATION_DURATION_TURNS;
    activeInspiration = { kind, expiresAtTurn: currentTurn + durationTurns };
    triggeredInspiration = kind;
  }

  const { activeInspiration: _oldInsp, activeMentalBreak: _oldBreak, ...restMemory } = memory;

  const updatedMemory: MemoryComponent = {
    ...restMemory,
    thoughts: validThoughts,
    mood,
    moodTier,
    ...(activeInspiration !== undefined ? { activeInspiration } : {}),
    ...(activeMentalBreak !== undefined ? { activeMentalBreak } : {})
  };

  return {
    memory: updatedMemory,
    ...(triggeredBreak !== undefined ? { triggeredBreak } : {}),
    ...(triggeredInspiration !== undefined ? { triggeredInspiration } : {})
  };
}

/**
 * Evaluates mood recalculation and triggers inspiration/break log messages for one entity.
 */
export function evaluateEntityPsychologyMood(state: GameState, entityId: EntityId): GameState {
  const memory = getComponent(state, entityId, ComponentType.Memory) as MemoryComponent | undefined;
  if (!memory) return state;

  const res = recalculateActorMood(
    memory,
    state.globalTurn ?? 0,
    state.campaign.rules.psychology?.moodBreakingThreshold,
    state.campaign.rules.psychology?.moodInspirationThreshold,
    state.campaign.rules.psychology,
    state.campaign
  );

  let nextState = addComponent(state, entityId, res.memory);
  if (res.triggeredBreak) {
    const label =
      resolveMentalBreakKinds(state.campaign)[res.triggeredBreak]?.label ?? res.triggeredBreak.replace(/_/g, ' ');
    nextState = addMessage(nextState, `A creature suffers a mental break (${label})!`, MessageLogCategory.System);
  } else if (res.triggeredInspiration) {
    const label =
      resolveInspirationKinds(state.campaign)[res.triggeredInspiration]?.label ??
      res.triggeredInspiration.replace(/_/g, ' ');
    nextState = addMessage(nextState, `Someone experiences an inspiration (${label})!`, MessageLogCategory.System);
  }
  return nextState;
}
