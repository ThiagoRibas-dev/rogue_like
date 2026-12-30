import {
  HOBBY_AFFINITY_WEIGHT_FACTOR,
  JobBehaviorMode,
  NEED_CRITICAL_THRESHOLD,
  PREFERENCE_DEFAULT_ROLL_MAX,
  PREFERENCE_DEFAULT_ROLL_MIN,
  PREFERENCE_MAX_AFFINITY,
  PREFERENCE_MIN_AFFINITY,
  PreferenceCandidateKind,
  PreferencePoolLayer,
  TAG_PREFIX_HOBBY,
  TAG_PREFIX_JOB,
  WORK_RATE_MULTIPLIER_DECIMALS,
  WorkRateRoundingMode,
  CanonicalMoodTier
} from '../../constants/personality.constants.ts';
import { getComponent } from '../../core/ecs/ecs_core.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import type {
  CampaignData,
  EntityTemplate,
  PreferencePoolDefinition,
  WorkRateConfig
} from '../../types/campaign.types.ts';
import {
  ComponentType,
  type LaborProfileComponent,
  type MemoryComponent,
  type NeedsComponent,
  type PreferencesComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { assertNever } from '../../utils/assert.ts';
import { resolveJobType, resolveOccupation } from '../labor/job_registry.ts';
import { resolveActorBedQualityMultiplier } from '../labor/settlement.system.ts';
import { resolveEffectiveSettlementPolicyProfile } from '../labor/settlement_policy.system.ts';
import { resolveInspirationKinds } from './thoughts.system.ts';

const OCCUPATION_TAG_DEFAULT_AFFINITY = 25;
const WORK_RATE_DECIMAL_PRECISION = 100;
const FNV_OFFSET_BASIS = 2166136261;
const FNV_PRIME = 16777619;
const MULBERRY32_INCREMENT = 0x6d2b79f5;
const UINT32_RANGE = 4294967296;
const WORK_RATE_MODIFIER_STAT = 'work_rate_multiplier';

/** Resolved per-campaign work-rate tuning shape when `rules.workRate` omits fields. */
export interface ResolvedWorkRateConfig {
  readonly moodTierMultipliers: Readonly<Record<string, number>>;
  readonly inspirationMultipliers: Readonly<Record<string, number>>;
  readonly jobAffinityWeight: number;
  readonly criticalNeedPenalty: number;
  readonly minMultiplier: number;
  readonly maxMultiplier: number;
  readonly baseWorkStep: number;
  readonly minStepGain: number;
  readonly stepRoundingMode: WorkRateRoundingMode;
  readonly jobTypeStepOverrides: Readonly<Record<string, number>>;
  readonly recipeStepOverrides: Readonly<Record<string, number>>;
}

/** Canonical neutral work-rate and crafting-step defaults preserving 1.0x content baseline & 2.0x craft inspiration. */
export const DEFAULT_WORK_RATE_CONFIG: ResolvedWorkRateConfig = {
  moodTierMultipliers: {
    [CanonicalMoodTier.Ecstatic]: 1.25,
    [CanonicalMoodTier.Happy]: 1.1,
    [CanonicalMoodTier.Content]: 1.0,
    [CanonicalMoodTier.Stressed]: 0.9,
    [CanonicalMoodTier.Breaking]: 0.75,
    [CanonicalMoodTier.Catatonic]: 0.5
  },
  inspirationMultipliers: {},
  jobAffinityWeight: 0.0025,
  criticalNeedPenalty: 0.15,
  minMultiplier: 0.5,
  maxMultiplier: 2.5,
  baseWorkStep: 1,
  minStepGain: 0.25,
  stepRoundingMode: WorkRateRoundingMode.Round,
  jobTypeStepOverrides: {},
  recipeStepOverrides: {}
};

function hashSeedString(seed: string): number {
  let h = FNV_OFFSET_BASIS;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, FNV_PRIME);
  }
  return h >>> 0;
}

function createSeededRng(seedStr: string): () => number {
  let state = hashSeedString(seedStr) || 1;
  return (): number => {
    state = (state + MULBERRY32_INCREMENT) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / UINT32_RANGE;
  };
}

function rollIntInRange(rand: () => number, min: number, max: number): number {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  return lo + Math.floor(rand() * (hi - lo + 1));
}

function clampAffinity(val: number): number {
  return Math.max(PREFERENCE_MIN_AFFINITY, Math.min(PREFERENCE_MAX_AFFINITY, Math.round(val)));
}

function applyPoolIntoDraft(
  pool: PreferencePoolDefinition,
  rand: () => number,
  affinities: Record<string, number>,
  taboos: Set<string>,
  attractions: Set<string>,
  excludedAttractions: Set<string>
): void {
  for (const [tag, weight] of Object.entries(pool.baseAffinities)) {
    affinities[tag] = clampAffinity((affinities[tag] ?? 0) + weight);
  }
  for (const t of pool.baseTabooTags) taboos.add(t);
  for (const t of pool.baseAttractionTags) attractions.add(t);
  for (const t of pool.baseExcludedAttractionTags) excludedAttractions.add(t);

  if (pool.rollCandidates.length === 0) return;
  const [minRoll, maxRoll] = pool.rollCountRange;
  const rollCount = Math.min(pool.rollCandidates.length, rollIntInRange(rand, minRoll, maxRoll));
  if (rollCount <= 0) return;

  const remaining = [...pool.rollCandidates];
  for (let i = 0; i < rollCount && remaining.length > 0; i++) {
    const pickIdx = Math.floor(rand() * remaining.length);
    const chosen = remaining.splice(pickIdx, 1)[0]!;
    const kindLiteral: `${PreferenceCandidateKind}` = chosen.kind;
    const candidateKind: PreferenceCandidateKind = kindLiteral as PreferenceCandidateKind;
    switch (candidateKind) {
      case PreferenceCandidateKind.Affinity: {
        const [rMin, rMax] = chosen.weightRange ?? [PREFERENCE_DEFAULT_ROLL_MIN, PREFERENCE_DEFAULT_ROLL_MAX];
        const rolled = rollIntInRange(rand, rMin, rMax);
        affinities[chosen.tag] = clampAffinity((affinities[chosen.tag] ?? 0) + rolled);
        break;
      }
      case PreferenceCandidateKind.Taboo:
        taboos.add(chosen.tag);
        break;
      case PreferenceCandidateKind.Attraction:
        attractions.add(chosen.tag);
        break;
      case PreferenceCandidateKind.ExcludedAttraction:
        excludedAttractions.add(chosen.tag);
        break;
      default:
        assertNever(candidateKind);
    }
  }
}

/** Input context for deterministic 3-layer actor preference generation. */
export interface PreferenceGenerationContext {
  readonly templateId: string;
  readonly tags?: ReadonlyArray<string> | undefined;
  readonly factionId?: string | undefined;
  readonly occupationId?: string | undefined;
  readonly preferencePoolId?: string | undefined;
  readonly seed?: string | undefined;
  readonly explicitPreferences?: EntityTemplate['preferences'] | undefined;
}

/**
 * Generates deterministic intrinsic `PreferencesComponent` data using 3 layered pools
 * (`species` -> `culture` -> `individual` + occupation bias + explicit template overrides).
 *
 * @param campaign Loaded campaign data holding `preferencePools` and `occupations`.
 * @param context Actor template, tag, faction, occupation, and deterministic seed context.
 * @returns Fully constructed `PreferencesComponent`.
 */
export function generateActorPreferences(
  campaign: Readonly<CampaignData>,
  context: PreferenceGenerationContext
): PreferencesComponent {
  const tags = context.tags ?? [];
  const rand = createSeededRng(context.seed ?? `${context.templateId}:${context.occupationId ?? ''}`);
  const affinities: Record<string, number> = {};
  const taboos = new Set<string>();
  const attractions = new Set<string>();
  const excludedAttractions = new Set<string>();

  const pools = Object.values(campaign.preferencePools).sort((a, b) => a.id.localeCompare(b.id));

  // Layer 1: Species pools matched by actor tags
  for (const pool of pools) {
    if (pool.layer !== PreferencePoolLayer.Species) continue;
    const matches = pool.matchTagsAny.length === 0 || pool.matchTagsAny.some((t) => tags.includes(t));
    if (matches) {
      applyPoolIntoDraft(pool, rand, affinities, taboos, attractions, excludedAttractions);
    }
  }

  // Layer 2: Culture pools matched by factionId or actor tags
  for (const pool of pools) {
    if (pool.layer !== PreferencePoolLayer.Culture) continue;
    const matchesFaction = context.factionId !== undefined && pool.matchFactionIds.includes(context.factionId);
    const matchesTag = pool.matchTagsAny.some((t) => tags.includes(t));
    if (matchesFaction || matchesTag) {
      applyPoolIntoDraft(pool, rand, affinities, taboos, attractions, excludedAttractions);
    }
  }

  // Layer 3: Individual / composite pool (explicit ID or first matching individual pool)
  const individualPool = context.preferencePoolId
    ? campaign.preferencePools[context.preferencePoolId]
    : pools.find(
        (p) =>
          (p.layer === PreferencePoolLayer.Individual || p.layer === PreferencePoolLayer.Composite) &&
          (p.matchTagsAny.length === 0 || p.matchTagsAny.some((t) => tags.includes(t)))
      );
  if (individualPool) {
    applyPoolIntoDraft(individualPool, rand, affinities, taboos, attractions, excludedAttractions);
  }

  // Gentle positive bias from occupation's preference tags
  const occupation = resolveOccupation(campaign, context.occupationId);
  if (occupation) {
    for (const tag of occupation.preferenceTags) {
      if (affinities[tag] === undefined) {
        affinities[tag] = OCCUPATION_TAG_DEFAULT_AFFINITY;
      }
    }
  }

  // Explicit template preferences override any generated values
  if (context.explicitPreferences) {
    for (const [tag, weight] of Object.entries(context.explicitPreferences.tagAffinities)) {
      affinities[tag] = clampAffinity(weight);
    }
    for (const t of context.explicitPreferences.tabooTags) taboos.add(t);
    for (const t of context.explicitPreferences.attractionTags ?? []) attractions.add(t);
    for (const t of context.explicitPreferences.excludedAttractionTags ?? []) excludedAttractions.add(t);
  }

  const attractionArr = Array.from(attractions);
  const excludedArr = Array.from(excludedAttractions);
  return {
    type: ComponentType.Preferences,
    tagAffinities: affinities,
    tabooTags: Array.from(taboos),
    ...(attractionArr.length > 0 ? { attractionTags: attractionArr } : {}),
    ...(excludedArr.length > 0 ? { excludedAttractionTags: excludedArr } : {})
  };
}

/**
 * Resolves the effective per-campaign `WorkRateConfig` by merging `campaign.rules.workRate` onto defaults.
 *
 * @param campaign Loaded campaign data.
 * @returns Fully populated work-rate configuration.
 */
export function resolveWorkRateConfig(campaign: Readonly<CampaignData>): ResolvedWorkRateConfig {
  const custom: WorkRateConfig | undefined = campaign.rules.workRate;
  if (!custom) return DEFAULT_WORK_RATE_CONFIG;
  return {
    moodTierMultipliers: {
      ...DEFAULT_WORK_RATE_CONFIG.moodTierMultipliers,
      ...(custom.moodTierMultipliers ?? {})
    },
    inspirationMultipliers: {
      ...DEFAULT_WORK_RATE_CONFIG.inspirationMultipliers,
      ...(custom.inspirationMultipliers ?? {})
    },
    jobAffinityWeight: custom.jobAffinityWeight ?? DEFAULT_WORK_RATE_CONFIG.jobAffinityWeight,
    criticalNeedPenalty: custom.criticalNeedPenalty ?? DEFAULT_WORK_RATE_CONFIG.criticalNeedPenalty,
    minMultiplier: custom.minMultiplier ?? DEFAULT_WORK_RATE_CONFIG.minMultiplier,
    maxMultiplier: custom.maxMultiplier ?? DEFAULT_WORK_RATE_CONFIG.maxMultiplier,
    baseWorkStep: custom.baseWorkStep ?? DEFAULT_WORK_RATE_CONFIG.baseWorkStep,
    minStepGain: custom.minStepGain ?? DEFAULT_WORK_RATE_CONFIG.minStepGain,
    stepRoundingMode: custom.stepRoundingMode ?? DEFAULT_WORK_RATE_CONFIG.stepRoundingMode,
    jobTypeStepOverrides: custom.jobTypeStepOverrides ?? DEFAULT_WORK_RATE_CONFIG.jobTypeStepOverrides,
    recipeStepOverrides: custom.recipeStepOverrides ?? DEFAULT_WORK_RATE_CONFIG.recipeStepOverrides
  };
}

/**
 * Computes an actor's live focus work-rate multiplier for a given `jobTypeId` from:
 * per-campaign `moodTierMultipliers`, active `inspirationMultipliers`, `PreferencesComponent` job/hobby passion,
 * critical need penalties, and active ruleset `StatModifier`s targeting `'work_rate_multiplier'`.
 *
 * @param state Current game state.
 * @param entityId Worker entity ID.
 * @param jobTypeId Optional labor job type ID being performed.
 * @returns Clamped multiplier and explanatory annotations.
 */
export function computeFocusWorkRateMultiplier(
  state: Readonly<GameState>,
  entityId: EntityId,
  jobTypeId?: string
): { readonly multiplier: number; readonly annotations: ReadonlyArray<string> } {
  const cfg = resolveWorkRateConfig(state.campaign);
  const annotations: string[] = [];

  const memory = getComponent(state, entityId, ComponentType.Memory) as MemoryComponent | undefined;
  const moodTier = memory?.moodTier ?? CanonicalMoodTier.Content;
  let mult = cfg.moodTierMultipliers[moodTier] ?? 1.0;
  if (mult !== 1.0) {
    annotations.push(`Mood (${moodTier} x${mult.toFixed(2)})`);
  }

  const currentTurn = state.globalTurn ?? 0;
  if (memory?.activeInspiration && memory.activeInspiration.expiresAtTurn > currentTurn) {
    const kind = memory.activeInspiration.kind;
    const inspMult =
      cfg.inspirationMultipliers[kind] ?? resolveInspirationKinds(state.campaign)[kind]?.workRateMultiplier;
    if (inspMult !== undefined && inspMult !== 1.0) {
      mult *= inspMult;
      annotations.push(`Inspiration (${kind} x${inspMult.toFixed(2)})`);
    }
  }

  const prefs = getComponent(state, entityId, ComponentType.Preferences) as PreferencesComponent | undefined;
  const laborProfile = getComponent(state, entityId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
  if (prefs && cfg.jobAffinityWeight > 0) {
    const jobAffinity = jobTypeId ? (prefs.tagAffinities[`${TAG_PREFIX_JOB}${jobTypeId}`] ?? 0) : 0;
    const jobDef = jobTypeId ? resolveJobType(state.campaign, jobTypeId) : undefined;
    const hobbyId = laborProfile?.hobbyId;
    const hobbyApplies =
      hobbyId !== undefined &&
      (jobTypeId === hobbyId ||
        jobDef?.behaviorMode === JobBehaviorMode.Leisure ||
        jobDef?.tags.includes(`${TAG_PREFIX_HOBBY}${hobbyId}`) === true);
    const hobbyAffinity = hobbyApplies ? (prefs.tagAffinities[`${TAG_PREFIX_HOBBY}${hobbyId}`] ?? 0) : 0;
    const passionDelta = (jobAffinity + hobbyAffinity * HOBBY_AFFINITY_WEIGHT_FACTOR) * cfg.jobAffinityWeight;
    if (passionDelta !== 0) {
      mult += passionDelta;
      annotations.push(`Passion (${passionDelta >= 0 ? '+' : ''}${passionDelta.toFixed(2)})`);
    }
  }

  const needsComp = getComponent(state, entityId, ComponentType.Needs) as NeedsComponent | undefined;
  if (needsComp && cfg.criticalNeedPenalty > 0) {
    const hasCriticalNeed = Object.values(needsComp.needs).some((m) => m.current <= NEED_CRITICAL_THRESHOLD);
    if (hasCriticalNeed) {
      mult -= cfg.criticalNeedPenalty;
      annotations.push(`Critical Need (-${cfg.criticalNeedPenalty.toFixed(2)})`);
    }
  }

  const rulesetBonus =
    getActiveRuleset(state).evaluateStatModifierTotal?.(state, entityId, WORK_RATE_MODIFIER_STAT) ?? 0;
  if (rulesetBonus !== 0) {
    mult += rulesetBonus;
    annotations.push(`Ruleset (${rulesetBonus >= 0 ? '+' : ''}${rulesetBonus.toFixed(2)})`);
  }

  const bedMult = resolveActorBedQualityMultiplier(state, entityId);
  if (bedMult !== 1.0) {
    mult *= bedMult;
    annotations.push(`Bed Quality (x${bedMult.toFixed(2)})`);
  }

  const policyWorkBonus = resolveEffectiveSettlementPolicyProfile(state, state.currentAreaId).workRateBonus;
  if (policyWorkBonus !== 0) {
    mult += policyWorkBonus;
    annotations.push(`Policy (${policyWorkBonus >= 0 ? '+' : ''}${policyWorkBonus.toFixed(2)})`);
  }

  const clamped = Math.max(cfg.minMultiplier, Math.min(cfg.maxMultiplier, mult));
  return {
    multiplier: Number(clamped.toFixed(WORK_RATE_MULTIPLIER_DECIMALS)),
    annotations
  };
}

/**
 * Computes the work progress gain applied per craft turn at a workshop using campaign-configured
 * `rules.workRate` step baselines, overrides, rounding rules, and live actor focus multiplier.
 *
 * @param state Current game state.
 * @param actorId Worker entity ID.
 * @param recipeId Active crafting recipe ID.
 * @param jobTypeId Optional job type ID (`recipe.skillId ?? 'crafting'`).
 * @returns Positive work step gain applied to `CraftingBill.workProgress`.
 */
export function computeCampaignCraftingStepGain(
  state: Readonly<GameState>,
  actorId: EntityId,
  recipeId: string,
  jobTypeId?: string
): number {
  const cfg = resolveWorkRateConfig(state.campaign);
  const baseStep =
    cfg.recipeStepOverrides[recipeId] ??
    (jobTypeId ? cfg.jobTypeStepOverrides[jobTypeId] : undefined) ??
    cfg.baseWorkStep;
  const { multiplier } = computeFocusWorkRateMultiplier(state, actorId, jobTypeId);
  const raw = baseStep * multiplier;

  const roundingMode: WorkRateRoundingMode = cfg.stepRoundingMode;
  switch (roundingMode) {
    case WorkRateRoundingMode.Fractional2dp:
      return Math.max(cfg.minStepGain, Math.round(raw * WORK_RATE_DECIMAL_PRECISION) / WORK_RATE_DECIMAL_PRECISION);
    case WorkRateRoundingMode.Floor:
      return Math.max(cfg.minStepGain, Math.floor(raw));
    case WorkRateRoundingMode.Round:
      return Math.max(cfg.minStepGain, Math.round(raw));
    case WorkRateRoundingMode.Ceil:
      return Math.max(cfg.minStepGain, Math.ceil(raw));
    default:
      return assertNever(roundingMode);
  }
}
