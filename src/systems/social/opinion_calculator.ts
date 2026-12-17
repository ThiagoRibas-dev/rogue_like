import {
  DEFAULT_FACET_NEUTRAL,
  FACET_DOMINANT_HIGH_THRESHOLD,
  RelationshipAxisKey
} from '../../constants/personality.constants.ts';
import {
  BOND_ROLE_TAG_POLARITY_NEGATIVE,
  DEFAULT_ATTITUDE_FRIENDLY_MAX_OPINION,
  DEFAULT_ATTITUDE_HOSTILE_MAX_OPINION,
  DEFAULT_ATTITUDE_INDIFFERENT_MAX_OPINION,
  DEFAULT_ATTITUDE_UNFRIENDLY_MAX_OPINION,
  DEFAULT_AUTHORED_ATTITUDE_OPINION_ANCHORS,
  DEFAULT_AXIS_OPINION_WEIGHTS,
  DEFAULT_BOND_STRENGTH_OPINION_WEIGHT,
  DEFAULT_DOMINANCE_AXIS_KEYS,
  DEFAULT_FACETS_COMPATIBILITY_MAX_OPINION,
  DEFAULT_FACTION_MATRIX_FRIENDLY_OPINION,
  DEFAULT_FACTION_MATRIX_HOSTILE_OPINION,
  DEFAULT_FACTION_STANDING_OPINION_WEIGHT,
  DEFAULT_GRUDGE_ATTITUDE_STEP_MAP,
  DEFAULT_PREFERENCE_AFFINITY_OPINION_WEIGHT,
  DEFAULT_PREFERENCE_ATTRACTION_OPINION_BONUS,
  DEFAULT_PREFERENCE_EXCLUDED_ATTRACTION_PENALTY,
  DEFAULT_PREFERENCE_TABOO_OPINION_PENALTY,
  DEFAULT_VALUES_COMPATIBILITY_MAX_OPINION,
  DEITY_CLERGY_OPINION_AFFINITY_WEIGHT,
  DEITY_DEVOUT_OPINION_AFFINITY_WEIGHT,
  FACET_COMPATIBILITY_BASE_WEIGHT,
  FACET_COMPATIBILITY_PROMINENCE_WEIGHT,
  GRUDGE_FORGIVENESS_OPINION_THRESHOLD,
  GRUDGE_OPINION_PENALTY,
  InterpersonalQuadrant,
  OPINION_ROUNDING_FACTOR,
  QUADRANT_ANTAGONISTIC_MAX_AFFECTION,
  QUADRANT_ANTAGONISTIC_MIN_ATTRACTION,
  QUADRANT_ANTAGONISTIC_MIN_RESENTMENT,
  QUADRANT_COERCIVE_MAX_AFFECTION,
  QUADRANT_COERCIVE_MIN_FEAR_OR_OBEDIENCE,
  QUADRANT_PLATONIC_MAX_ATTRACTION,
  QUADRANT_PLATONIC_MIN_AFFECTION,
  QUADRANT_ROMANTIC_MAX_RESENTMENT,
  QUADRANT_ROMANTIC_MIN_AFFECTION,
  QUADRANT_ROMANTIC_MIN_ATTRACTION,
  SHARED_DEITY_ANATHEMA_OPINION_PENALTY,
  SHARED_DEITY_CHOSEN_OPINION_BONUS,
  SHARED_DEITY_FAVORED_OPINION_BONUS,
  SHARED_DEITY_PENANCE_OPINION_PENALTY,
  SOCIAL_AXIS_EPSILON,
  SOCIAL_FACETS_ALIGNMENT_SCALE,
  SOCIAL_OPINION_MAX,
  SOCIAL_OPINION_MIN,
  SOCIAL_VALUES_ALIGNMENT_SCALE
} from '../../constants/social.constants.ts';
import { addComponent, getComponent, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import type { SocialRulesConfig } from '../../types/campaign/meta.ts';
import {
  type AttitudeComponent,
  type AttitudeTier,
  type BondSlotRecord,
  ComponentType,
  type FactionComponent,
  type LaborProfileComponent,
  type MemoryComponent,
  type PreferencesComponent,
  type ReligionComponent,
  type TagsComponent,
  type TemplateComponent,
  type TraitsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { SocialInsightAccessResult } from '../../types/ruleset.types.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { classifyDeityFavorTier, resolveDeityDefinition } from '../religion.system.ts';
import { getTurnsPerDay } from '../world_clock.system.ts';
import {
  evaluateActiveTemporaryAttitudeShift,
  evaluateOpinionModifierValue,
  getDirectedSocialEdge,
  getDiscoveredSocialInsight,
  getEffectiveStandingBetween
} from './social_graph.system.ts';

/** Itemized contribution entry returned by `computeDirectedOpinion` for Debug UI and diegetic motives. */
export interface OpinionBreakdownItem {
  readonly sourceId: string;
  readonly label: string;
  readonly value: number;
  readonly category:
    'faction' | 'axis' | 'modifier' | 'values' | 'facets' | 'preference' | 'bond' | 'religion' | 'grudge';
}

/** Complete directed opinion calculation result for `observerId -> targetId`. */
export interface DirectedOpinionResult {
  readonly total: number;
  readonly unclampedTotal: number;
  /** Pure permanent opinion excluding active personal grudge penalty (used by `reconcileGrudgeIfForgiven`). */
  readonly ungrudgedTotal: number;
  readonly quadrant: InterpersonalQuadrant;
  readonly diegeticImpression: string;
  readonly hasGrudge: boolean;
  readonly breakdown: ReadonlyArray<OpinionBreakdownItem>;
}

/** Effective read-time Attitude resolution combining directed opinion, grudge interoperability, and magic floors. */
export interface EffectiveAttitudeResult {
  readonly attitude: AttitudeTier;
  readonly baseAttitude: AttitudeTier;
  readonly magicFloorApplied?: AttitudeTier | undefined;
  readonly magicFloorLabel?: string | undefined;
  readonly opinion: DirectedOpinionResult;
  readonly hasGrudge: boolean;
}

const ATTITUDE_RANK: Readonly<Record<AttitudeTier, number>> = {
  hostile: 0,
  unfriendly: 1,
  indifferent: 2,
  neutral: 2,
  friendly: 3,
  helpful: 4
};

/** Resolved grudge parameters merged from Console defaults, campaign `rules.social`, and active Cartridge `resolveGrudgePolicy?`. */
export interface EffectiveGrudgePolicy {
  readonly opinionPenalty: number;
  readonly forgivenessThreshold: number;
  readonly attitudeStepMap: Readonly<Record<AttitudeTier, AttitudeTier>>;
}

function clampOpinion(value: number): number {
  return Math.max(SOCIAL_OPINION_MIN, Math.min(SOCIAL_OPINION_MAX, Math.round(value)));
}

function roundContribution(value: number): number {
  return Math.round(value * OPINION_ROUNDING_FACTOR) / OPINION_ROUNDING_FACTOR;
}

function formatReadableIdentifier(raw: string): string {
  return raw
    .split('_')
    .filter((p) => p.length > 0)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

/**
 * Resolves the campaign's optional `rules.social` configuration with clean empty fallback.
 *
 * @param state Current readonly GameState.
 * @returns Effective `SocialRulesConfig`.
 */
export function resolveSocialRulesConfig(state: Readonly<GameState>): SocialRulesConfig {
  return state.campaign?.rules?.social ?? {};
}

/**
 * Resolves the effective grudge policy for `observerId -> targetId` by layering:
 * 1. Console defaults (`GRUDGE_OPINION_PENALTY`, `GRUDGE_FORGIVENESS_OPINION_THRESHOLD`, `DEFAULT_GRUDGE_ATTITUDE_STEP_MAP`)
 * 2. Declarative campaign `rules.social` overrides (`grudgeOpinionPenalty`, `grudgeForgivenessThreshold`, `grudgeAttitudeStepMap`)
 * 3. Active Cartridge `RulesetContract.resolveGrudgePolicy?` dynamic overrides.
 *
 * @param state Current readonly GameState.
 * @param observerId Observer EntityId.
 * @param targetId Target EntityId.
 * @returns Merged `EffectiveGrudgePolicy`.
 */
export function resolveEffectiveGrudgePolicy(
  state: Readonly<GameState>,
  observerId: EntityId,
  targetId: EntityId
): EffectiveGrudgePolicy {
  const rules = resolveSocialRulesConfig(state);
  const ruleset = getActiveRuleset(state as GameState);
  const cartridge = ruleset.resolveGrudgePolicy?.(state, observerId, targetId);

  const opinionPenalty = cartridge?.opinionPenalty ?? rules.grudgeOpinionPenalty ?? GRUDGE_OPINION_PENALTY;
  const forgivenessThreshold =
    cartridge?.forgivenessThreshold ?? rules.grudgeForgivenessThreshold ?? GRUDGE_FORGIVENESS_OPINION_THRESHOLD;

  const attitudeStepMap: Record<AttitudeTier, AttitudeTier> = {
    ...DEFAULT_GRUDGE_ATTITUDE_STEP_MAP,
    ...(rules.grudgeAttitudeStepMap ?? {}),
    ...(cartridge?.attitudeStepMap ?? {})
  };

  return {
    opinionPenalty,
    forgivenessThreshold,
    attitudeStepMap
  };
}

/**
 * Collects live semantic tags describing `entityId` for preference matching and opinion calculation
 * (`TagsComponent`, `TraitsComponent`, `faction:<id>`, `occupation:<id>`, `hobby:<id>`, `deity:<id>`,
 * `template:<id>`, and dominant high personality facets).
 *
 * @param state Current readonly GameState.
 * @param entityId Target actor EntityId.
 * @returns Deduplicated array of semantic social tags.
 */
export function collectActorSocialTags(state: Readonly<GameState>, entityId: EntityId): ReadonlyArray<string> {
  const tagSet = new Set<string>();

  const tagsComp = getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined;
  if (tagsComp) {
    for (const tag of tagsComp.tags) tagSet.add(tag);
  }

  const traitsComp = getComponent(state, entityId, ComponentType.Traits) as TraitsComponent | undefined;
  if (traitsComp) {
    for (const trait of traitsComp.traits) tagSet.add(trait);
  }

  const faction = getComponent(state, entityId, ComponentType.Faction) as FactionComponent | undefined;
  if (faction) {
    tagSet.add(`faction:${faction.factionId}`);
  }

  const labor = getComponent(state, entityId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
  if (labor?.occupationId) tagSet.add(`occupation:${labor.occupationId}`);
  if (labor?.hobbyId) tagSet.add(`hobby:${labor.hobbyId}`);

  const religion = getComponent(state, entityId, ComponentType.Religion) as ReligionComponent | undefined;
  if (religion?.deityOrPatronId) tagSet.add(`deity:${religion.deityOrPatronId}`);

  const template = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  if (template?.templateId) tagSet.add(`template:${template.templateId}`);

  const memory = getComponent(state, entityId, ComponentType.Memory) as MemoryComponent | undefined;
  if (memory?.facets) {
    for (const [facetKey, facetVal] of Object.entries(memory.facets)) {
      if (facetVal >= FACET_DOMINANT_HIGH_THRESHOLD) {
        tagSet.add(`facet:${facetKey}`);
      }
    }
  }

  const cartridgeSemanticTags = getActiveRuleset(state as GameState)?.projectActorSemanticTags?.(state, entityId) ?? [];
  for (const tag of cartridgeSemanticTags) {
    tagSet.add(tag);
  }

  return Array.from(tagSet);
}

function isNegativeBond(bond: Readonly<BondSlotRecord>, rules: Readonly<SocialRulesConfig>): boolean {
  const configuredWeight = rules.bondOpinionWeights?.[bond.bondKind];
  if (configuredWeight !== undefined) {
    return configuredWeight < 0;
  }
  return Boolean(bond.roleTags?.includes(BOND_ROLE_TAG_POLARITY_NEGATIVE));
}

/**
 * Classifies an observer's directed interpersonal dynamic (`affection x attraction x resentment / dominance`)
 * into one of the four canonical quadrants (`§K.1`) or `InterpersonalQuadrant.Neutral`.
 *
 * @param axes Directed axis map (`observer -> target`).
 * @param bonds Active bonds on the directed edge.
 * @param dominanceAxisKeys Open list of dominance axis keys (defaults to `['fear', 'obedience']`).
 * @param rules Optional campaign social rules for negative-bond weight checks.
 * @returns Classified `InterpersonalQuadrant`.
 */
export function resolveInterpersonalQuadrant(
  axes: Readonly<Record<string, number>>,
  bonds: ReadonlyArray<BondSlotRecord> = [],
  dominanceAxisKeys: ReadonlyArray<string> = DEFAULT_DOMINANCE_AXIS_KEYS,
  rules: Readonly<SocialRulesConfig> = {}
): InterpersonalQuadrant {
  const affection = axes[RelationshipAxisKey.Affection] ?? 0;
  const attraction = axes[RelationshipAxisKey.Attraction] ?? 0;
  const resentment = axes[RelationshipAxisKey.Resentment] ?? 0;
  const hasNegativeBond = bonds.some((b) => isNegativeBond(b, rules));

  let maxDominance = 0;
  for (const key of dominanceAxisKeys) {
    const v = axes[key] ?? 0;
    if (v > maxDominance) maxDominance = v;
  }

  if (
    attraction >= QUADRANT_ANTAGONISTIC_MIN_ATTRACTION &&
    (affection <= QUADRANT_ANTAGONISTIC_MAX_AFFECTION ||
      resentment >= QUADRANT_ANTAGONISTIC_MIN_RESENTMENT ||
      hasNegativeBond)
  ) {
    return InterpersonalQuadrant.AntagonisticIntimacy;
  }

  if (
    affection >= QUADRANT_ROMANTIC_MIN_AFFECTION &&
    attraction >= QUADRANT_ROMANTIC_MIN_ATTRACTION &&
    resentment < QUADRANT_ROMANTIC_MAX_RESENTMENT
  ) {
    return InterpersonalQuadrant.RomanticDevotion;
  }

  if (affection >= QUADRANT_PLATONIC_MIN_AFFECTION && attraction <= QUADRANT_PLATONIC_MAX_ATTRACTION) {
    return InterpersonalQuadrant.PlatonicKinship;
  }

  if (maxDominance >= QUADRANT_COERCIVE_MIN_FEAR_OR_OBEDIENCE && affection <= QUADRANT_COERCIVE_MAX_AFFECTION) {
    return InterpersonalQuadrant.CoerciveDominance;
  }

  return InterpersonalQuadrant.Neutral;
}

/**
 * Projects a quadrant and opinion score into a concise, strictly diegetic (number-free) interpersonal impression label.
 *
 * @param quadrant Classified `InterpersonalQuadrant`.
 * @param opinionTotal Clamped directed opinion score (`-100..100`).
 * @returns Diegetic impression label.
 */
export function formatDiegeticImpression(quadrant: InterpersonalQuadrant, opinionTotal: number): string {
  switch (quadrant) {
    case InterpersonalQuadrant.RomanticDevotion:
      return 'Devoted';
    case InterpersonalQuadrant.AntagonisticIntimacy:
      return 'Conflicted Passion';
    case InterpersonalQuadrant.PlatonicKinship:
      return 'Steadfast Kin';
    case InterpersonalQuadrant.CoerciveDominance:
      return 'Cowed';
    case InterpersonalQuadrant.Neutral:
      if (opinionTotal <= DEFAULT_ATTITUDE_HOSTILE_MAX_OPINION) return 'Bitterly Hostile';
      if (opinionTotal <= DEFAULT_ATTITUDE_UNFRIENDLY_MAX_OPINION) return 'Wary';
      if (opinionTotal <= DEFAULT_ATTITUDE_INDIFFERENT_MAX_OPINION) return 'Reserved';
      if (opinionTotal <= DEFAULT_ATTITUDE_FRIENDLY_MAX_OPINION) return 'Warm';
      return 'Steadfast Ally';
    default: {
      const _exhaustive: never = quadrant;
      return _exhaustive;
    }
  }
}

/**
 * Checks whether `observerId` holds an active personal, faction, or template grudge against `targetId`
 * in `MemoryComponent.grudges`.
 *
 * @param state Current readonly GameState.
 * @param observerId Observer EntityId.
 * @param targetId Target EntityId.
 * @returns True if `targetId`'s entity key, faction ID, or template ID matches `observerId`'s grudges.
 */
export function hasPersonalGrudge(state: Readonly<GameState>, observerId: EntityId, targetId: EntityId): boolean {
  const memory = getComponent(state, observerId, ComponentType.Memory) as MemoryComponent | undefined;
  if (!memory?.grudges || memory.grudges.length === 0) return false;
  if (memory.grudges.includes(String(targetId))) return true;
  const targetFaction = (getComponent(state, targetId, ComponentType.Faction) as FactionComponent | undefined)
    ?.factionId;
  if (targetFaction !== undefined && memory.grudges.includes(targetFaction)) return true;
  const targetTemplateId = (getComponent(state, targetId, ComponentType.Template) as TemplateComponent | undefined)
    ?.templateId;
  if (targetTemplateId !== undefined && memory.grudges.includes(targetTemplateId)) return true;
  return false;
}

/**
 * Removes `targetId` from `observerId`'s `MemoryComponent.grudges` if present.
 *
 * @param state Current immutable GameState.
 * @param observerId Observer EntityId.
 * @param targetId Target EntityId whose personal grudge is cleared.
 * @returns Updated GameState.
 */
export function clearPersonalGrudge(state: GameState, observerId: EntityId, targetId: EntityId): GameState {
  const memory = getComponent(state, observerId, ComponentType.Memory) as MemoryComponent | undefined;
  const targetKey = String(targetId);
  if (!memory?.grudges.includes(targetKey)) return state;

  return addComponent(state, observerId, {
    ...memory,
    grudges: memory.grudges.filter((g) => g !== targetKey)
  });
}

function computeValuesCompatibility(
  observerMem: MemoryComponent | undefined,
  targetMem: MemoryComponent | undefined
): number {
  if (!observerMem?.values || !targetMem?.values) return 0;
  let dotSum = 0;
  let sharedCount = 0;
  for (const [key, obsVal] of Object.entries(observerMem.values)) {
    const tgtVal = targetMem.values[key];
    if (tgtVal === undefined) continue;
    const normObs = Math.max(-1, Math.min(1, obsVal / SOCIAL_VALUES_ALIGNMENT_SCALE));
    const normTgt = Math.max(-1, Math.min(1, tgtVal / SOCIAL_VALUES_ALIGNMENT_SCALE));
    dotSum += normObs * normTgt;
    sharedCount += 1;
  }
  if (sharedCount === 0) return 0;
  const avgAlignment = dotSum / sharedCount;
  return roundContribution(avgAlignment * DEFAULT_VALUES_COMPATIBILITY_MAX_OPINION);
}

function computeFacetsCompatibility(
  observerMem: MemoryComponent | undefined,
  targetMem: MemoryComponent | undefined
): number {
  if (!observerMem?.facets || !targetMem?.facets) return 0;
  let similaritySum = 0;
  let sharedCount = 0;
  for (const [key, obsVal] of Object.entries(observerMem.facets)) {
    const tgtVal = targetMem.facets[key];
    if (tgtVal === undefined) continue;
    const diff = Math.abs(obsVal - tgtVal);
    // diff === 0 -> +1 similarity; diff === 50 -> 0; diff === 100 -> -1
    const sim = (SOCIAL_FACETS_ALIGNMENT_SCALE - diff) / SOCIAL_FACETS_ALIGNMENT_SCALE;
    // Weight slightly higher when observer actually holds a non-neutral facet stance
    const prominence = Math.abs(obsVal - DEFAULT_FACET_NEUTRAL) / SOCIAL_FACETS_ALIGNMENT_SCALE;
    similaritySum += sim * (FACET_COMPATIBILITY_BASE_WEIGHT + FACET_COMPATIBILITY_PROMINENCE_WEIGHT * prominence);
    sharedCount += 1;
  }
  if (sharedCount === 0) return 0;
  const avgSim = Math.max(-1, Math.min(1, similaritySum / sharedCount));
  return roundContribution(avgSim * DEFAULT_FACETS_COMPATIBILITY_MAX_OPINION);
}

/**
 * Computes the complete, itemized directed opinion (`-100..100`) of `observerId` toward `targetId`
 * combining faction standing/matrix baseline, weighted directed axes, active decayed `OpinionModifierEntry` items,
 * values/facets compatibility, `PreferencesComponent` tag affinities/taboos/attractions, active bonds,
 * and any active personal grudge penalty.
 *
 * @param state Current readonly GameState.
 * @param observerId Observer EntityId.
 * @param targetId Target EntityId.
 * @returns Full `DirectedOpinionResult` including `total`, `ungrudgedTotal`, `quadrant`, and `breakdown[]`.
 */
export function computeDirectedOpinion(
  state: Readonly<GameState>,
  observerId: EntityId,
  targetId: EntityId
): DirectedOpinionResult {
  const rules = resolveSocialRulesConfig(state);
  const edge = getDirectedSocialEdge(state, observerId, targetId);
  const axes = edge?.axes ?? {};
  const bonds = edge?.bonds ?? [];
  const breakdown: OpinionBreakdownItem[] = [];
  let rawSum = 0;

  // 1. Faction standing & campaign faction matrix baseline
  const standingWeight = rules.factionStandingWeight ?? DEFAULT_FACTION_STANDING_OPINION_WEIGHT;
  const effectiveStanding = getEffectiveStandingBetween(state, observerId, targetId);
  const standingContribution = roundContribution(effectiveStanding * standingWeight);
  if (Math.abs(standingContribution) >= SOCIAL_AXIS_EPSILON) {
    breakdown.push({
      sourceId: 'faction_standing',
      label: standingContribution > 0 ? 'Good standing with faction' : 'Poor standing with faction',
      value: standingContribution,
      category: 'faction'
    });
    rawSum += standingContribution;
  }

  const obsFaction = (getComponent(state, observerId, ComponentType.Faction) as FactionComponent | undefined)
    ?.factionId;
  const tgtFaction = (getComponent(state, targetId, ComponentType.Faction) as FactionComponent | undefined)?.factionId;
  if (obsFaction && tgtFaction && obsFaction !== 'neutral' && tgtFaction !== 'neutral') {
    const matrixRel =
      obsFaction === tgtFaction ? 'friendly' : (state.campaign.factions[obsFaction]?.[tgtFaction] ?? 'neutral');
    if (matrixRel === 'friendly') {
      breakdown.push({
        sourceId: 'faction_matrix_friendly',
        label: 'Allied faction',
        value: DEFAULT_FACTION_MATRIX_FRIENDLY_OPINION,
        category: 'faction'
      });
      rawSum += DEFAULT_FACTION_MATRIX_FRIENDLY_OPINION;
    } else if (matrixRel === 'hostile') {
      breakdown.push({
        sourceId: 'faction_matrix_hostile',
        label: 'Hostile faction',
        value: DEFAULT_FACTION_MATRIX_HOSTILE_OPINION,
        category: 'faction'
      });
      rawSum += DEFAULT_FACTION_MATRIX_HOSTILE_OPINION;
    }
  }

  // 2. Weighted directed relationship axes
  for (const [axisKey, axisVal] of Object.entries(axes)) {
    if (Math.abs(axisVal) < SOCIAL_AXIS_EPSILON) continue;
    const weight = rules.axisOpinionWeights?.[axisKey] ?? DEFAULT_AXIS_OPINION_WEIGHTS[axisKey] ?? 0;
    const contribution = roundContribution(axisVal * weight);
    if (Math.abs(contribution) < SOCIAL_AXIS_EPSILON) continue;
    breakdown.push({
      sourceId: `axis:${axisKey}`,
      label: formatReadableIdentifier(axisKey),
      value: contribution,
      category: 'axis'
    });
    rawSum += contribution;
  }

  // 3. Active decayed timed opinion modifiers
  if (edge && edge.opinionModifiers.length > 0) {
    const currentTurn = state.globalTurn ?? 0;
    const turnsPerDay = getTurnsPerDay(state);
    for (const mod of edge.opinionModifiers) {
      const val = roundContribution(evaluateOpinionModifierValue(mod, currentTurn, turnsPerDay));
      if (Math.abs(val) < SOCIAL_AXIS_EPSILON) continue;
      breakdown.push({
        sourceId: `modifier:${mod.modifierId}`,
        label: mod.label,
        value: val,
        category: 'modifier'
      });
      rawSum += val;
    }
  }

  // 4. Shared values & facets compatibility
  const observerMem = getComponent(state, observerId, ComponentType.Memory) as MemoryComponent | undefined;
  const targetMem = getComponent(state, targetId, ComponentType.Memory) as MemoryComponent | undefined;
  const valuesDelta = computeValuesCompatibility(observerMem, targetMem);
  if (Math.abs(valuesDelta) >= SOCIAL_AXIS_EPSILON) {
    breakdown.push({
      sourceId: 'values_compatibility',
      label: valuesDelta > 0 ? 'Shared values' : 'Clashing values',
      value: valuesDelta,
      category: 'values'
    });
    rawSum += valuesDelta;
  }

  const facetsDelta = computeFacetsCompatibility(observerMem, targetMem);
  if (Math.abs(facetsDelta) >= SOCIAL_AXIS_EPSILON) {
    breakdown.push({
      sourceId: 'facets_compatibility',
      label: facetsDelta > 0 ? 'Kindred temperament' : 'Abrasive temperament',
      value: facetsDelta,
      category: 'facets'
    });
    rawSum += facetsDelta;
  }

  // 5. PreferencesComponent affinities, taboos & attraction tags against target's live social tags
  const observerPrefs = getComponent(state, observerId, ComponentType.Preferences) as PreferencesComponent | undefined;
  if (observerPrefs) {
    const targetTags = collectActorSocialTags(state, targetId);
    const tabooSet = new Set(observerPrefs.tabooTags);
    const attractionSet = new Set(observerPrefs.attractionTags);
    const excludedSet = new Set(observerPrefs.excludedAttractionTags ?? []);

    for (const tag of targetTags) {
      const affinity = observerPrefs.tagAffinities[tag];
      if (affinity !== undefined && Math.abs(affinity) >= SOCIAL_AXIS_EPSILON) {
        const delta = roundContribution(affinity * DEFAULT_PREFERENCE_AFFINITY_OPINION_WEIGHT);
        if (Math.abs(delta) >= SOCIAL_AXIS_EPSILON) {
          breakdown.push({
            sourceId: `pref_affinity:${tag}`,
            label: delta > 0 ? `Admires ${formatReadableIdentifier(tag)}` : `Dislikes ${formatReadableIdentifier(tag)}`,
            value: delta,
            category: 'preference'
          });
          rawSum += delta;
        }
      }
      if (tabooSet.has(tag)) {
        breakdown.push({
          sourceId: `pref_taboo:${tag}`,
          label: `Taboo (${formatReadableIdentifier(tag)})`,
          value: DEFAULT_PREFERENCE_TABOO_OPINION_PENALTY,
          category: 'preference'
        });
        rawSum += DEFAULT_PREFERENCE_TABOO_OPINION_PENALTY;
      }
      if (attractionSet.has(tag) && !excludedSet.has(tag)) {
        breakdown.push({
          sourceId: `pref_attraction:${tag}`,
          label: `Drawn to ${formatReadableIdentifier(tag)}`,
          value: DEFAULT_PREFERENCE_ATTRACTION_OPINION_BONUS,
          category: 'preference'
        });
        rawSum += DEFAULT_PREFERENCE_ATTRACTION_OPINION_BONUS;
      } else if (excludedSet.has(tag)) {
        breakdown.push({
          sourceId: `pref_excluded:${tag}`,
          label: `Put off by ${formatReadableIdentifier(tag)}`,
          value: DEFAULT_PREFERENCE_EXCLUDED_ATTRACTION_PENALTY,
          category: 'preference'
        });
        rawSum += DEFAULT_PREFERENCE_EXCLUDED_ATTRACTION_PENALTY;
      }
    }
  }

  // 6. Active social bonds
  for (const bond of bonds) {
    const configuredWeight = rules.bondOpinionWeights?.[bond.bondKind];
    const weight =
      configuredWeight !== undefined
        ? configuredWeight
        : isNegativeBond(bond, rules)
          ? -DEFAULT_BOND_STRENGTH_OPINION_WEIGHT
          : DEFAULT_BOND_STRENGTH_OPINION_WEIGHT;
    const bondDelta = roundContribution(bond.strength * weight);
    if (Math.abs(bondDelta) < SOCIAL_AXIS_EPSILON) continue;
    breakdown.push({
      sourceId: `bond:${bond.bondKind}`,
      label: `Bond: ${formatReadableIdentifier(bond.bondKind)}`,
      value: bondDelta,
      category: 'bond'
    });
    rawSum += bondDelta;
  }

  // 7. Shared-deity piety standing (decoupled opinion channel -> attitude -> pricing & dialogue)
  const observerRel = getComponent(state, observerId, ComponentType.Religion) as ReligionComponent | undefined;
  const targetRel = getComponent(state, targetId, ComponentType.Religion) as ReligionComponent | undefined;
  if (observerRel && targetRel && observerRel.deityOrPatronId === targetRel.deityOrPatronId) {
    const favorTier = classifyDeityFavorTier(targetRel);
    let pietyDelta = 0;
    let pietyLabel = '';
    switch (favorTier) {
      case 'chosen':
        pietyDelta = SHARED_DEITY_CHOSEN_OPINION_BONUS;
        pietyLabel = 'Chosen of shared faith';
        break;
      case 'favored':
        pietyDelta = SHARED_DEITY_FAVORED_OPINION_BONUS;
        pietyLabel = 'Devout co-religionist';
        break;
      case 'disfavored':
        pietyDelta = SHARED_DEITY_PENANCE_OPINION_PENALTY;
        pietyLabel = targetRel.penanceDebt > 0 ? 'Bears sacred penance' : 'Disfavored by shared faith';
        break;
      case 'anathema':
        pietyDelta = SHARED_DEITY_ANATHEMA_OPINION_PENALTY;
        pietyLabel = 'Anathema to shared faith';
        break;
      case 'neutral':
        break;
      default: {
        const _exhaustive: never = favorTier;
        return _exhaustive;
      }
    }
    if (Math.abs(pietyDelta) >= SOCIAL_AXIS_EPSILON) {
      breakdown.push({
        sourceId: `shared_deity:${favorTier}`,
        label: pietyLabel,
        value: pietyDelta,
        category: 'religion'
      });
      rawSum += pietyDelta;
    }
  }

  if (observerRel?.deityOrPatronId) {
    const observerDeity = resolveDeityDefinition(state, observerRel.deityOrPatronId);
    if (observerDeity) {
      const observerTags = collectActorSocialTags(state, observerId);
      const isClergyObserver =
        observerTags.includes('clergy') ||
        observerTags.includes('role:clergy') ||
        observerTags.includes('priest') ||
        observerTags.includes('acolyte') ||
        observerTags.includes('temple') ||
        observerTags.includes('occupation:clergy') ||
        observerTags.includes('occupation:priest') ||
        observerTags.includes('occupation:cleric');
      const observerFavorTier = classifyDeityFavorTier(observerRel);
      const isDevoutObserver = observerFavorTier === 'favored' || observerFavorTier === 'chosen';

      if (isClergyObserver || isDevoutObserver) {
        const affinityWeight = isClergyObserver
          ? DEITY_CLERGY_OPINION_AFFINITY_WEIGHT
          : DEITY_DEVOUT_OPINION_AFFINITY_WEIGHT;
        const targetTags = collectActorSocialTags(state, targetId);
        const deityTabooSet = new Set(observerDeity.tabooTags);
        const sameDeityTag = `deity:${observerDeity.id}`;

        for (const tag of targetTags) {
          if (tag === sameDeityTag) continue;
          const affinity = observerDeity.tagAffinities[tag];
          if (affinity !== undefined && Math.abs(affinity) >= SOCIAL_AXIS_EPSILON) {
            const delta = roundContribution(affinity * affinityWeight);
            if (Math.abs(delta) >= SOCIAL_AXIS_EPSILON) {
              breakdown.push({
                sourceId: `deity_affinity:${tag}`,
                label:
                  delta > 0
                    ? `${observerDeity.name} favors ${formatReadableIdentifier(tag)}`
                    : `${observerDeity.name} opposes ${formatReadableIdentifier(tag)}`,
                value: delta,
                category: 'religion'
              });
              rawSum += delta;
            }
          }
          if (deityTabooSet.has(tag)) {
            breakdown.push({
              sourceId: `deity_taboo:${tag}`,
              label: `Anathema to ${observerDeity.name} (${formatReadableIdentifier(tag)})`,
              value: DEFAULT_PREFERENCE_TABOO_OPINION_PENALTY,
              category: 'religion'
            });
            rawSum += DEFAULT_PREFERENCE_TABOO_OPINION_PENALTY;
          }
        }
      }
    }
  }

  const ungrudgedTotal = clampOpinion(rawSum);
  const grudgeActive = hasPersonalGrudge(state, observerId, targetId);
  let unclampedTotal = rawSum;
  if (grudgeActive) {
    const grudgePolicy = resolveEffectiveGrudgePolicy(state, observerId, targetId);
    breakdown.push({
      sourceId: 'personal_grudge',
      label: 'Personal grudge',
      value: grudgePolicy.opinionPenalty,
      category: 'grudge'
    });
    unclampedTotal += grudgePolicy.opinionPenalty;
  }

  const total = clampOpinion(unclampedTotal);
  const dominanceKeys = rules.dominanceAxisKeys ?? DEFAULT_DOMINANCE_AXIS_KEYS;
  const quadrant = resolveInterpersonalQuadrant(axes, bonds, dominanceKeys, rules);
  const diegeticImpression = formatDiegeticImpression(quadrant, total);

  return {
    total,
    unclampedTotal: roundContribution(unclampedTotal),
    ungrudgedTotal,
    quadrant,
    diegeticImpression,
    hasGrudge: grudgeActive,
    breakdown
  };
}

/**
 * Default Tier 1 Console 5-step Attitude projection mapping an opinion score (`-100..100`) to `AttitudeTier`.
 *
 * @param opinionScore Clamped opinion score (`-100..100`).
 * @returns Projected 5-step `AttitudeTier`.
 */
export function projectDefaultConsoleAttitude(opinionScore: number): AttitudeTier {
  if (opinionScore <= DEFAULT_ATTITUDE_HOSTILE_MAX_OPINION) return 'hostile';
  if (opinionScore <= DEFAULT_ATTITUDE_UNFRIENDLY_MAX_OPINION) return 'unfriendly';
  if (opinionScore <= DEFAULT_ATTITUDE_INDIFFERENT_MAX_OPINION) return 'indifferent';
  if (opinionScore <= DEFAULT_ATTITUDE_FRIENDLY_MAX_OPINION) return 'friendly';
  return 'helpful';
}

/**
 * Applies the two-way Grudge ↔ Attitude downward shift when `hasGrudge` is active using the declarative
 * `attitudeStepMap` (default: `helpful`/`friendly` -> `indifferent`; `indifferent`/`neutral`/`unfriendly`/`hostile` -> `hostile`).
 *
 * @param attitude Unadjusted base `AttitudeTier`.
 * @param hasGrudge Whether observer holds a personal grudge against target.
 * @param stepMap Optional declarative step-down map overriding `DEFAULT_GRUDGE_ATTITUDE_STEP_MAP`.
 * @returns Grudge-adjusted `AttitudeTier`.
 */
export function applyGrudgeAttitudeStep(
  attitude: AttitudeTier,
  hasGrudge: boolean,
  stepMap: Readonly<Record<AttitudeTier, AttitudeTier>> = DEFAULT_GRUDGE_ATTITUDE_STEP_MAP
): AttitudeTier {
  if (!hasGrudge) return attitude;
  return stepMap[attitude] ?? DEFAULT_GRUDGE_ATTITUDE_STEP_MAP[attitude];
}

function higherAttitude(a: AttitudeTier, b: AttitudeTier): AttitudeTier {
  return ATTITUDE_RANK[a] >= ATTITUDE_RANK[b] ? a : b;
}

/**
 * Pure read-time SPOC resolving `observerId`'s effective Attitude toward `targetId`:
 * 1. Evaluates `computeDirectedOpinion` and the layered `resolveEffectiveGrudgePolicy`.
 * 2. Preserves explicitly authored non-neutral player-facing `AttitudeComponent.attitude` as a baseline anchor
 *    (never erased by passive faction matrix or personality compatibility alone), shifting smoothly as
 *    personal `SocialGraph` edges or dynamic `factionStandings` change.
 * 3. Projects the **ungrudged** score via `RulesetContract.projectAttitudeFromOpinion?` (preventing double-penalty),
 *    then applies `applyGrudgeAttitudeStep` ONCE using the declarative/Cartridge grudge policy.
 * 4. Re-applies any active non-destructive temporary magic floor (`Charm`, `Dominate`, `Fascinate`, `Calm`) without mutating grudges or axes.
 *
 * @param state Current readonly GameState.
 * @param observerId Observer EntityId.
 * @param targetId Target EntityId.
 * @returns Full `EffectiveAttitudeResult`.
 */
export function resolveEffectiveActorAttitude(
  state: Readonly<GameState>,
  observerId: EntityId,
  targetId: EntityId
): EffectiveAttitudeResult {
  const opinion = computeDirectedOpinion(state, observerId, targetId);
  const edge = getDirectedSocialEdge(state, observerId, targetId);
  const rules = resolveSocialRulesConfig(state);

  const isTargetPlayer = isPlayerEntity(state, targetId);
  const authoredAttitude = isTargetPlayer
    ? (getComponent(state, observerId, ComponentType.Attitude) as AttitudeComponent | undefined)?.attitude
    : undefined;
  const hasExplicitNonNeutralAuthored =
    authoredAttitude !== undefined && authoredAttitude !== 'indifferent' && authoredAttitude !== 'neutral';

  const effectiveStanding = getEffectiveStandingBetween(state, observerId, targetId);
  const hasSharedDeityPietySignal = opinion.breakdown.some((item) => item.category === 'religion');
  const hasDirectedPersonalSignal =
    edge !== undefined || Math.abs(effectiveStanding) >= SOCIAL_AXIS_EPSILON || hasSharedDeityPietySignal;
  const hasAnyNonGrudgeSignal = edge !== undefined || opinion.breakdown.some((item) => item.category !== 'grudge');

  let projectionScore = opinion.ungrudgedTotal;
  if (hasExplicitNonNeutralAuthored && hasDirectedPersonalSignal) {
    const authoredAnchor =
      rules.authoredAttitudeOpinionAnchors?.[authoredAttitude] ??
      DEFAULT_AUTHORED_ATTITUDE_OPINION_ANCHORS[authoredAttitude];
    const syncedModifierSourceIds = new Set<string>(
      (edge?.opinionModifiers ?? [])
        .filter((m) => m.sourceTags?.includes('attitude_synced'))
        .map((m) => `modifier:${m.modifierId}`)
    );
    let dynamicSum = 0;
    for (const item of opinion.breakdown) {
      if (item.category === 'grudge') continue;
      if (item.sourceId === 'faction_matrix_friendly' || item.sourceId === 'faction_matrix_hostile') continue;
      if (syncedModifierSourceIds.has(item.sourceId)) continue;
      dynamicSum += item.value;
    }
    projectionScore = clampOpinion(authoredAnchor + dynamicSum);
  }

  const ruleset = getActiveRuleset(state as GameState);
  const projected = ruleset.projectAttitudeFromOpinion
    ? ruleset.projectAttitudeFromOpinion(state, observerId, targetId, projectionScore)
    : {
        baseAttitude: projectDefaultConsoleAttitude(projectionScore),
        effectiveAttitude: projectDefaultConsoleAttitude(projectionScore)
      };

  let unadjustedBase: AttitudeTier;
  if (hasExplicitNonNeutralAuthored && !hasDirectedPersonalSignal) {
    unadjustedBase = authoredAttitude;
  } else if (hasAnyNonGrudgeSignal) {
    unadjustedBase = projected.baseAttitude;
  } else {
    unadjustedBase = authoredAttitude ?? projected.baseAttitude;
  }

  const baseAttitude = opinion.hasGrudge
    ? applyGrudgeAttitudeStep(
        unadjustedBase,
        true,
        resolveEffectiveGrudgePolicy(state, observerId, targetId).attitudeStepMap
      )
    : unadjustedBase;

  const temporaryShift = evaluateActiveTemporaryAttitudeShift(edge, state.globalTurn ?? 0);
  const shiftedBaseline = temporaryShift !== undefined ? temporaryShift.attitude : baseAttitude;

  const effectiveAttitude =
    projected.magicFloorApplied !== undefined
      ? higherAttitude(shiftedBaseline, projected.magicFloorApplied)
      : shiftedBaseline;

  return {
    attitude: effectiveAttitude,
    baseAttitude,
    ...(projected.magicFloorApplied !== undefined ? { magicFloorApplied: projected.magicFloorApplied } : {}),
    ...(projected.magicFloorLabel !== undefined ? { magicFloorLabel: projected.magicFloorLabel } : {}),
    opinion,
    hasGrudge: opinion.hasGrudge
  };
}

/**
 * Evaluates permanent (non-magical) reconciliation when `observerId` holds a personal grudge against `targetId`.
 * If pure permanent `ungrudgedTotal` reaches or exceeds the effective grudge policy's `forgivenessThreshold`,
 * removes the personal grudge from `MemoryComponent.grudges`, updates any forced-hostile `AttitudeComponent`
 * via the active ruleset's attitude projection, and logs a diegetic forgiveness cue when `targetId` is the player.
 * Temporary magic overrides (*Charm Person*, *Dominate*, etc.) NEVER call or satisfy this function.
 *
 * @param state Current immutable GameState.
 * @param observerId Observer EntityId.
 * @param targetId Target EntityId seeking permanent forgiveness.
 * @returns Updated GameState.
 */
export function reconcileGrudgeIfForgiven(state: GameState, observerId: EntityId, targetId: EntityId): GameState {
  if (!hasPersonalGrudge(state, observerId, targetId)) return state;

  const grudgePolicy = resolveEffectiveGrudgePolicy(state, observerId, targetId);
  const opinion = computeDirectedOpinion(state, observerId, targetId);
  if (opinion.ungrudgedTotal < grudgePolicy.forgivenessThreshold) return state;

  let nextState = clearPersonalGrudge(state, observerId, targetId);

  const isTargetPlayer = isPlayerEntity(nextState, targetId);
  const existingAttitude = getComponent(nextState, observerId, ComponentType.Attitude) as AttitudeComponent | undefined;
  if (isTargetPlayer && existingAttitude?.attitude === 'hostile') {
    const ruleset = getActiveRuleset(nextState);
    const reconciledAttitude = ruleset.projectAttitudeFromOpinion
      ? ruleset.projectAttitudeFromOpinion(nextState, observerId, targetId, opinion.ungrudgedTotal).baseAttitude
      : projectDefaultConsoleAttitude(opinion.ungrudgedTotal);
    nextState = addComponent(nextState, observerId, {
      type: ComponentType.Attitude,
      attitude: reconciledAttitude
    });
  }

  if (isTargetPlayer) {
    const observerName = resolveEntityDisplayName(nextState, observerId, 'They');
    nextState = addMessage(nextState, `${observerName} lets go of an old grudge.`, MessageLogCategory.Flavor);
  }

  return nextState;
}

/**
 * Resolves which diegetic social cues `observerId` can see about `subjectId` by delegating to
 * `RulesetContract.evaluateSocialInsightAccess?` (falling back to open public Console defaults when omitted).
 *
 * @param state Current readonly GameState.
 * @param observerId Inspecting actor EntityId (typically the player).
 * @param subjectId Inspected actor EntityId.
 * @returns `SocialInsightAccessResult`.
 */
export function evaluateActorSocialInsight(
  state: Readonly<GameState>,
  observerId: EntityId,
  subjectId: EntityId
): SocialInsightAccessResult {
  const ruleset = getActiveRuleset(state as GameState);
  if (ruleset.evaluateSocialInsightAccess) {
    return ruleset.evaluateSocialInsightAccess(state, observerId, subjectId);
  }
  const discovered = getDiscoveredSocialInsight(state, observerId, subjectId);
  return {
    canSeeDisposition: true,
    canSeeQuadrantImpression: true,
    canSeeKeyMotives: Boolean(discovered?.knownMotives),
    canSeePublicThirdPartyBonds: true,
    discoveredThirdPartyTargetIds: discovered?.discoveredThirdPartyTargetIds ?? []
  };
}
