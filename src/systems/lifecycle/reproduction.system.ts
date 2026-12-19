import {
  DEFAULT_BASELINE_FERTILITY,
  DEFAULT_BASELINE_VIRILITY,
  DEFAULT_EGG_INCUBATION_DAYS,
  DEFAULT_EGG_LAYING_DAYS,
  GENDER_WILDCARD,
  MIN_VIABLE_REPRODUCTION_SCORE,
  STAT_TARGET_FERTILITY,
  STAT_TARGET_VIRILITY,
  TAG_PREFIX_SPECIES
} from '../../constants/lifecycle.constants.ts';
import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { rng } from '../../core/rng.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import {
  ComponentType,
  type HusbandryComponent,
  type LifeCycleComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  type TagsComponent,
  type TemplateComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type {
  CarrierSlotMode,
  GenderPairingMatrixEntry,
  GestationOutcomeSnapshot,
  GestationRecord,
  OffspringOutcomeEntry,
  SlotFertilityStat,
  SpeciesCompatibilityRule
} from '../../types/lifecycle.types.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { evaluateActorInterpersonalEligibility } from '../social/exclusivity.ts';
import { getActorHousehold } from '../social/household.system.ts';
import { getTurnsPerDay } from '../world_clock.system.ts';
import {
  collectActiveLifeStageEffects,
  createLifeCycleComponentForActor,
  resolveActorGenderId,
  resolveGenderDefinition
} from './age_stage.system.ts';
import { blendOffspringPsychology, spawnIncubatingEggItem } from './gestation_egg.system.ts';

/** Evaluated biological fertility & virility totals for an actor. */
export interface EffectiveFertilitySummary {
  readonly fertility: number;
  readonly virility: number;
}

/** Result of matching a parent pair against a `SpeciesCompatibilityRule` and its strict `genderMatrix`. */
export interface MatchedReproductionMatrixResult {
  readonly rule: SpeciesCompatibilityRule;
  readonly matrixEntry: GenderPairingMatrixEntry;
  readonly slotAEntityId: EntityId;
  readonly slotBEntityId: EntityId;
  readonly slotASpeciesKey: string;
  readonly slotBSpeciesKey: string;
  readonly slotAGenderId?: string | undefined;
  readonly slotBGenderId?: string | undefined;
}

/** Result of evaluating a biological reproduction attempt between two parents. */
export interface ReproductionAttemptResult {
  readonly state: GameState;
  readonly conceived: boolean;
  readonly carrierEntityId?: EntityId | undefined;
  readonly carrierEntityIds?: ReadonlyArray<EntityId> | undefined;
  readonly spawnedEntityId?: EntityId | undefined;
  readonly birthMode?: 'live' | 'egg' | undefined;
  readonly dueTurn?: number | undefined;
  readonly matchedRuleId?: string | undefined;
  readonly matchedMatrixEntryId?: string | undefined;
  readonly blockedReason?: string | undefined;
}

/** Options controlling a biological reproduction attempt. */
export interface ReproductionAttemptOptions {
  readonly forceConception?: boolean | undefined;
  readonly sourceActionId?: string | undefined;
  /** Must be true to allow explicit story/ritual conception when `rules.lifeSim.fertilityMode === 'narrative_only'`. */
  readonly allowNarrativeTrigger?: boolean | undefined;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function collectActorTags(state: Readonly<GameState>, entityId: EntityId): ReadonlyArray<string> {
  const tagsComp = getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined;
  const stageProjection = collectActiveLifeStageEffects(state, entityId);
  const merged = new Set<string>(tagsComp?.tags ?? []);
  if (stageProjection) {
    for (const tag of stageProjection.grantedTags) {
      merged.add(tag);
    }
  }
  return [...merged];
}

/**
 * Resolves an actor's canonical biological species key from `species:<id>` tag,
 * `HusbandryComponent.speciesTag`, `EntityTemplate.lifeCycle.speciesTag`, `LifeCycleComponent.stageTableId`,
 * or fallback `TemplateComponent.templateId`.
 *
 * @param state Current readonly GameState.
 * @param entityId Actor EntityId.
 * @returns Canonical species key string.
 */
export function resolveActorSpeciesKey(state: Readonly<GameState>, entityId: EntityId): string {
  const tags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const speciesTag = tags.find((t) => t.startsWith(TAG_PREFIX_SPECIES));
  if (speciesTag) {
    return speciesTag.slice(TAG_PREFIX_SPECIES.length);
  }
  const husbandry = getComponent(state, entityId, ComponentType.Husbandry) as HusbandryComponent | undefined;
  if (husbandry?.speciesTag) {
    return husbandry.speciesTag;
  }
  const tplComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  const template = tplComp ? state.campaign.entities[tplComp.templateId] : undefined;
  if (template?.lifeCycle?.speciesTag) {
    return template.lifeCycle.speciesTag;
  }
  if (template?.husbandryProfile?.speciesTag) {
    return template.husbandryProfile.speciesTag;
  }
  const lifeCycle = getComponent(state, entityId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
  if (lifeCycle?.stageTableId) {
    return lifeCycle.stageTableId;
  }
  return tplComp?.templateId ?? 'unknown';
}

/**
 * Evaluates Console Tier 1 additive `fertility` and `virility` scores (`baseline 100` + life-stage modifiers
 * + active `StatusEffectsComponent` `customStatModifiers`). Effective `<= 0` strictly guarantees contraception.
 *
 * @param state Current readonly GameState.
 * @param entityId Actor EntityId.
 * @returns Effective `fertility` and `virility` numeric totals.
 */
export function resolveEffectiveFertilityAndVirility(
  state: Readonly<GameState>,
  entityId: EntityId
): EffectiveFertilitySummary {
  let fertility = DEFAULT_BASELINE_FERTILITY;
  let virility = DEFAULT_BASELINE_VIRILITY;

  const stageProjection = collectActiveLifeStageEffects(state, entityId);
  if (stageProjection) {
    if (!stageProjection.canReproduce) {
      return { fertility: 0, virility: 0 };
    }
    for (const mod of stageProjection.statModifiers) {
      if (mod.targetStat === STAT_TARGET_FERTILITY) fertility += mod.value;
      if (mod.targetStat === STAT_TARGET_VIRILITY) virility += mod.value;
    }
  }

  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (statuses) {
    for (const active of statuses.activeEffects) {
      const def = state.campaign.status[active.effectId];
      if (!def?.customStatModifiers) continue;
      for (const mod of def.customStatModifiers) {
        if (mod.targetStat === STAT_TARGET_FERTILITY) fertility += mod.value;
        if (mod.targetStat === STAT_TARGET_VIRILITY) virility += mod.value;
      }
    }
  }

  return { fertility, virility };
}

function collectAllSpeciesCompatibilityRules(state: Readonly<GameState>): ReadonlyArray<SpeciesCompatibilityRule> {
  const ruleset = getActiveRuleset(state as GameState);
  const rulesetRules = ruleset.resolveSpeciesCompatibilityRules?.(state) ?? [];
  const campaignRules = Object.values(state.campaign?.speciesCompatibility ?? {});
  if (campaignRules.length === 0) return rulesetRules;
  if (rulesetRules.length === 0) return campaignRules;

  const merged = new Map<string, SpeciesCompatibilityRule>();
  for (const r of rulesetRules) merged.set(r.id, r);
  for (const r of campaignRules) merged.set(r.id, r);
  return [...merged.values()];
}

function matchesSpeciesPattern(pattern: string, speciesKey: string, actorTags: ReadonlyArray<string>): boolean {
  if (pattern === GENDER_WILDCARD) return true;
  if (pattern === speciesKey) return true;
  if (pattern.startsWith(TAG_PREFIX_SPECIES) && pattern.slice(TAG_PREFIX_SPECIES.length) === speciesKey) {
    return true;
  }
  if (!pattern.startsWith(TAG_PREFIX_SPECIES) && actorTags.includes(`${TAG_PREFIX_SPECIES}${pattern}`)) {
    return true;
  }
  return actorTags.includes(pattern);
}

function scoreSpeciesPattern(pattern: string): number {
  if (pattern === GENDER_WILDCARD) return 0;
  return pattern.includes(':') ? 1 : 2;
}

function matchGenderPatternScore(allowedGenders: ReadonlyArray<string>, genderId: string | undefined): number | null {
  if (genderId !== undefined && allowedGenders.includes(genderId)) {
    return 2;
  }
  if (allowedGenders.includes(GENDER_WILDCARD)) {
    return 0;
  }
  return null;
}

/**
 * Finds the best matching symmetric `SpeciesCompatibilityRule` for `(parentA, parentB)` by species/tags alone,
 * prioritizing exact species matches over wildcard/tag matches.
 *
 * @param state Current readonly GameState.
 * @param speciesKeyA Parent A's canonical species key.
 * @param speciesKeyB Parent B's canonical species key.
 * @param actorATags Parent A's merged semantic tags.
 * @param actorBTags Parent B's merged semantic tags.
 * @returns Best matching `SpeciesCompatibilityRule`, or `undefined`.
 */
export function matchSpeciesCompatibilityRule(
  state: Readonly<GameState>,
  speciesKeyA: string,
  speciesKeyB: string,
  actorATags: ReadonlyArray<string>,
  actorBTags: ReadonlyArray<string>
): SpeciesCompatibilityRule | undefined {
  const rules = collectAllSpeciesCompatibilityRules(state);
  let bestRule: SpeciesCompatibilityRule | undefined;
  let bestSpecificity = -1;

  for (const rule of rules) {
    const directMatch =
      matchesSpeciesPattern(rule.speciesA, speciesKeyA, actorATags) &&
      matchesSpeciesPattern(rule.speciesB, speciesKeyB, actorBTags);
    const reverseMatch =
      matchesSpeciesPattern(rule.speciesA, speciesKeyB, actorBTags) &&
      matchesSpeciesPattern(rule.speciesB, speciesKeyA, actorATags);
    if (!directMatch && !reverseMatch) continue;

    const specificity = scoreSpeciesPattern(rule.speciesA) + scoreSpeciesPattern(rule.speciesB);
    if (specificity > bestSpecificity) {
      bestSpecificity = specificity;
      bestRule = rule;
    }
  }

  return bestRule;
}

/**
 * Orientation-aware strict species + configurable multi-gender matrix matcher.
 * Evaluates both `(parentA -> slotA, parentB -> slotB)` and `(parentB -> slotA, parentA -> slotB)` across
 * all `SpeciesCompatibilityRule.genderMatrix` rows, selecting the highest-specificity match.
 * Pairings absent from the matrix return `undefined` (strict matrix invariant: not in the matrix, no offspring).
 *
 * @param state Current readonly GameState.
 * @param parentA First parent descriptor (`entityId`, `speciesKey`, `tags`, `genderId`).
 * @param parentB Second parent descriptor (`entityId`, `speciesKey`, `tags`, `genderId`).
 * @returns Highest-specificity `MatchedReproductionMatrixResult`, or `undefined`.
 */
export function matchReproductionMatrixEntry(
  state: Readonly<GameState>,
  parentA: {
    readonly entityId: EntityId;
    readonly speciesKey: string;
    readonly tags: ReadonlyArray<string>;
    readonly genderId?: string | undefined;
  },
  parentB: {
    readonly entityId: EntityId;
    readonly speciesKey: string;
    readonly tags: ReadonlyArray<string>;
    readonly genderId?: string | undefined;
  }
): MatchedReproductionMatrixResult | undefined {
  const rules = collectAllSpeciesCompatibilityRules(state);
  let bestMatch: MatchedReproductionMatrixResult | undefined;
  let bestSpecificity = -1;

  const evaluateOrientation = (rule: SpeciesCompatibilityRule, slotA: typeof parentA, slotB: typeof parentB): void => {
    if (
      !matchesSpeciesPattern(rule.speciesA, slotA.speciesKey, slotA.tags) ||
      !matchesSpeciesPattern(rule.speciesB, slotB.speciesKey, slotB.tags)
    ) {
      return;
    }
    if (rule.genderMatrix.length === 0) return;

    const speciesSpecificity = scoreSpeciesPattern(rule.speciesA) + scoreSpeciesPattern(rule.speciesB);
    for (const entry of rule.genderMatrix) {
      const genderScoreA = matchGenderPatternScore(entry.gendersA, slotA.genderId);
      if (genderScoreA === null) continue;
      const genderScoreB = matchGenderPatternScore(entry.gendersB, slotB.genderId);
      if (genderScoreB === null) continue;

      const specificity = speciesSpecificity * 10 + genderScoreA + genderScoreB;
      if (specificity > bestSpecificity) {
        bestSpecificity = specificity;
        bestMatch = {
          rule,
          matrixEntry: entry,
          slotAEntityId: slotA.entityId,
          slotBEntityId: slotB.entityId,
          slotASpeciesKey: slotA.speciesKey,
          slotBSpeciesKey: slotB.speciesKey,
          ...(slotA.genderId !== undefined ? { slotAGenderId: slotA.genderId } : {}),
          ...(slotB.genderId !== undefined ? { slotBGenderId: slotB.genderId } : {})
        };
      }
    }
  };

  for (const rule of rules) {
    evaluateOrientation(rule, parentA, parentB);
    evaluateOrientation(rule, parentB, parentA);
  }

  return bestMatch;
}

function pickWeightedOutcome(outcomes: ReadonlyArray<OffspringOutcomeEntry>): OffspringOutcomeEntry {
  if (outcomes.length === 1) return outcomes[0]!;
  let totalWeight = 0;
  for (const entry of outcomes) {
    totalWeight += Math.max(0, entry.weight);
  }
  if (totalWeight <= 0) return outcomes[0]!;
  let roll = rng.getUniform() * totalWeight;
  for (const entry of outcomes) {
    roll -= Math.max(0, entry.weight);
    if (roll <= 0) return entry;
  }
  return outcomes[outcomes.length - 1]!;
}

function genderHasCarrierRole(state: Readonly<GameState>, genderId: string | undefined): boolean {
  if (genderId === undefined) return false;
  const def = resolveGenderDefinition(state, genderId);
  if (!def) return false;
  return def.reproductiveRoles.includes('carrier') || def.reproductiveRoles.includes('self_fertile');
}

function resolveCarrierEntityIds(
  state: Readonly<GameState>,
  mode: CarrierSlotMode,
  matched: Readonly<MatchedReproductionMatrixResult>
): ReadonlyArray<EntityId> {
  switch (mode) {
    case 'A':
      return [matched.slotAEntityId];
    case 'B':
      return [matched.slotBEntityId];
    case 'both':
      return [matched.slotAEntityId, matched.slotBEntityId];
    case 'external':
      return [];
    case 'either': {
      const lcA = getComponent(state, matched.slotAEntityId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
      if (lcA?.gestation === undefined) return [matched.slotAEntityId];
      return [matched.slotBEntityId];
    }
    case 'by_gender_role': {
      const aCarries = genderHasCarrierRole(state, matched.slotAGenderId);
      const bCarries = genderHasCarrierRole(state, matched.slotBGenderId);
      if (bCarries && !aCarries) return [matched.slotBEntityId];
      return [matched.slotAEntityId];
    }
  }
}

function readSlotStatValue(
  statKind: SlotFertilityStat,
  stats: Readonly<EffectiveFertilitySummary>
): number | undefined {
  if (statKind === 'none') return undefined;
  return statKind === 'fertility' ? stats.fertility : stats.virility;
}

/**
 * Canonical Tier 1 Reproduction SPOC (`M212`).
 * Evaluates interpersonal/reproduction eligibility, campaign `lifeSim.fertilityMode`,
 * strict configurable multi-gender `species_compatibility.json` `genderMatrix` matching,
 * cartridge-controlled additive `fertility`/`virility` `StatModifier` scores (`<= 0` strictly guarantees contraception),
 * and attaches `GestationRecord`(s) to carrying parent(s) (or spawns external incubating eggs).
 *
 * @param state Current immutable GameState.
 * @param parentAId First parent EntityId.
 * @param parentBId Second parent EntityId.
 * @param options Optional `forceConception`, `sourceActionId`, and `allowNarrativeTrigger` flags.
 * @returns Structured `ReproductionAttemptResult`.
 */
export function resolveReproductionAttempt(
  state: GameState,
  parentAId: EntityId,
  parentBId: EntityId,
  options?: Readonly<ReproductionAttemptOptions>
): ReproductionAttemptResult {
  if (parentAId === parentBId) {
    return { state, conceived: false, blockedReason: 'Cannot reproduce with self.' };
  }

  const fertilityMode = state.campaign?.rules?.lifeSim?.fertilityMode ?? 'biological_simulation';
  if (fertilityMode === 'off') {
    return { state, conceived: false, blockedReason: 'Biological reproduction is disabled in campaign rules.' };
  }
  if (fertilityMode === 'narrative_only' && options?.allowNarrativeTrigger !== true) {
    return {
      state,
      conceived: false,
      blockedReason: 'Campaign fertilityMode is narrative_only; automatic biological conception is disabled.'
    };
  }

  // Gate through canonical interpersonal/reproduction eligibility SPOC (allows beast+beast & sentient+sentient)
  const eligibility = evaluateActorInterpersonalEligibility(state, parentAId, parentBId, 'reproduction');
  if (!eligibility.allowed) {
    return {
      state,
      conceived: false,
      blockedReason: eligibility.reason ?? 'Ineligible for reproduction.'
    };
  }

  const stageA = collectActiveLifeStageEffects(state, parentAId);
  const stageB = collectActiveLifeStageEffects(state, parentBId);
  if (stageA?.canReproduce === false || stageB?.canReproduce === false) {
    return { state, conceived: false, blockedReason: 'One or both parents are not of reproductive stage.' };
  }

  const ruleset = getActiveRuleset(state);
  const rulesetParams = ruleset.resolveReproductionParams?.(state, parentAId, parentBId);
  if (rulesetParams?.blockedReason !== undefined) {
    return { state, conceived: false, blockedReason: rulesetParams.blockedReason };
  }

  const tagsA = collectActorTags(state, parentAId);
  const tagsB = collectActorTags(state, parentBId);
  const speciesKeyA = rulesetParams?.speciesKeyA ?? resolveActorSpeciesKey(state, parentAId);
  const speciesKeyB = rulesetParams?.speciesKeyB ?? resolveActorSpeciesKey(state, parentBId);
  const mergedTagsA = rulesetParams?.tagsA ? [...new Set([...tagsA, ...rulesetParams.tagsA])] : tagsA;
  const mergedTagsB = rulesetParams?.tagsB ? [...new Set([...tagsB, ...rulesetParams.tagsB])] : tagsB;
  const genderA = resolveActorGenderId(state, parentAId);
  const genderB = resolveActorGenderId(state, parentBId);

  // Strict gender-matrix matching: not in the matrix, no offspring
  const matched = matchReproductionMatrixEntry(
    state,
    {
      entityId: parentAId,
      speciesKey: speciesKeyA,
      tags: mergedTagsA,
      ...(genderA !== undefined ? { genderId: genderA } : {})
    },
    {
      entityId: parentBId,
      speciesKey: speciesKeyB,
      tags: mergedTagsB,
      ...(genderB !== undefined ? { genderId: genderB } : {})
    }
  );

  if (matched === undefined || !matched.rule.compatible || !matched.matrixEntry.compatible) {
    return {
      state,
      conceived: false,
      blockedReason: 'Parent species and gender pairing is not compatible in the reproduction matrix.'
    };
  }

  const { rule, matrixEntry } = matched;
  const effectiveOutcomes = matrixEntry.outcomes ?? rule.outcomes;
  if (effectiveOutcomes.length === 0) {
    return { state, conceived: false, blockedReason: 'No valid offspring outcome configured for this pairing.' };
  }

  const baselineA = resolveEffectiveFertilityAndVirility(state, parentAId);
  const baselineB = resolveEffectiveFertilityAndVirility(state, parentBId);
  const statsByEntity: ReadonlyMap<EntityId, EffectiveFertilitySummary> = new Map([
    [
      parentAId,
      {
        fertility: rulesetParams?.fertilityA ?? baselineA.fertility,
        virility: rulesetParams?.virilityA ?? baselineA.virility
      }
    ],
    [
      parentBId,
      {
        fertility: rulesetParams?.fertilityB ?? baselineB.fertility,
        virility: rulesetParams?.virilityB ?? baselineB.virility
      }
    ]
  ]);

  const carrierSlotMode = matrixEntry.carrierSlot ?? rule.carrierSlot ?? 'by_gender_role';
  const rawCarrierIds = resolveCarrierEntityIds(state, carrierSlotMode, matched);

  // Determine per-slot fertility/virility check bindings (carrier -> fertility, non-carrier -> virility by default)
  const slotFertilityConfig = matrixEntry.slotFertilityStats ?? rule.slotFertilityStats;
  const defaultStatA: SlotFertilityStat =
    carrierSlotMode === 'both' || carrierSlotMode === 'external'
      ? 'fertility'
      : rawCarrierIds.includes(matched.slotAEntityId)
        ? 'fertility'
        : 'virility';
  const defaultStatB: SlotFertilityStat =
    carrierSlotMode === 'both' || carrierSlotMode === 'external'
      ? 'fertility'
      : rawCarrierIds.includes(matched.slotBEntityId)
        ? 'fertility'
        : 'virility';
  const statKindA = slotFertilityConfig?.slotA ?? defaultStatA;
  const statKindB = slotFertilityConfig?.slotB ?? defaultStatB;

  const slotAStats = statsByEntity.get(matched.slotAEntityId)!;
  const slotBStats = statsByEntity.get(matched.slotBEntityId)!;
  const scoreA = readSlotStatValue(statKindA, slotAStats);
  const scoreB = readSlotStatValue(statKindB, slotBStats);

  // Rule #17 Contraception Guarantee: any checked fertility/virility <= 0 strictly blocks conception
  if (
    (scoreA !== undefined && scoreA < MIN_VIABLE_REPRODUCTION_SCORE) ||
    (scoreB !== undefined && scoreB < MIN_VIABLE_REPRODUCTION_SCORE)
  ) {
    return { state, conceived: false, blockedReason: 'Effective fertility or virility prevents conception.' };
  }

  // Filter out carriers that are already gestating
  const availableCarrierIds = rawCarrierIds.filter((cid) => {
    const lc = getComponent(state, cid, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
    return lc?.gestation === undefined;
  });

  if (carrierSlotMode !== 'external' && availableCarrierIds.length === 0) {
    return { state, conceived: false, blockedReason: 'Carrier is already gestating.' };
  }

  const baseChance = matrixEntry.baseConceptionChance ?? rule.baseConceptionChance;
  const multA = scoreA !== undefined ? scoreA / DEFAULT_BASELINE_FERTILITY : 1;
  const multB = scoreB !== undefined ? scoreB / DEFAULT_BASELINE_VIRILITY : 1;
  const effectiveChance = clamp(baseChance * multA * multB, 0, 1);

  if (options?.forceConception !== true && rng.getUniform() >= effectiveChance) {
    return { state, conceived: false };
  }

  const chosen = pickWeightedOutcome(effectiveOutcomes);
  const outcomeSnapshot: GestationOutcomeSnapshot = {
    outcomeId: chosen.id,
    templateId: chosen.templateId,
    ...(chosen.raceId !== undefined ? { raceId: chosen.raceId } : {}),
    ...(chosen.speciesTag !== undefined ? { speciesTag: chosen.speciesTag } : {}),
    ...(chosen.stageTableId !== undefined ? { stageTableId: chosen.stageTableId } : {}),
    appliedTemplateIds: [...chosen.appliedTemplateIds],
    grantedTags: [...chosen.grantedTags],
    ...(chosen.offspringGenderDistribution !== undefined
      ? { offspringGenderDistribution: chosen.offspringGenderDistribution }
      : {})
  };

  const currentTurn = state.globalTurn ?? 0;
  const turnsPerDay = Math.max(1, getTurnsPerDay(state));
  const household = getActorHousehold(state, matched.slotAEntityId) ?? getActorHousehold(state, matched.slotBEntityId);
  const eggItemId = matrixEntry.eggItemId ?? rule.eggItemId;
  const incubationDays = matrixEntry.incubationDays ?? rule.incubationDays ?? DEFAULT_EGG_INCUBATION_DAYS;

  // External spawning (e.g. spore pods / external egg clutches with no internal pregnancy)
  if (carrierSlotMode === 'external') {
    const anchorPos =
      (getComponent(state, matched.slotAEntityId, ComponentType.Position) as PositionComponent | undefined) ??
      (getComponent(state, matched.slotBEntityId, ComponentType.Position) as PositionComponent | undefined);
    if (!anchorPos) {
      return {
        state,
        conceived: false,
        blockedReason: 'Parents have no valid spatial position for external spawning.'
      };
    }
    const resolvedEggItemId = eggItemId ?? 'fertilized_egg';
    const blended = blendOffspringPsychology(state, matched.slotAEntityId, matched.slotBEntityId);
    const eggRes = spawnIncubatingEggItem(state, anchorPos, {
      eggItemId: resolvedEggItemId,
      laidTurn: currentTurn,
      incubationDays,
      parentEntityIds: [matched.slotAEntityId, matched.slotBEntityId],
      outcome: outcomeSnapshot,
      blended,
      ...(household !== undefined ? { householdId: household.id } : {})
    });
    if (eggRes.eggEntityId === undefined) {
      return { state, conceived: false, blockedReason: `Missing external egg item template "${resolvedEggItemId}".` };
    }
    const parentAName = resolveEntityDisplayName(eggRes.state, matched.slotAEntityId, 'The parents');
    const nextState = addMessage(
      eggRes.state,
      `${parentAName} deposits a fertilized clutch!`,
      MessageLogCategory.Flavor
    );
    return {
      state: nextState,
      conceived: true,
      birthMode: 'egg',
      spawnedEntityId: eggRes.eggEntityId,
      dueTurn: currentTurn + Math.max(1, Math.round(incubationDays * turnsPerDay)),
      matchedRuleId: rule.id,
      matchedMatrixEntryId: matrixEntry.id
    };
  }

  const birthMode = matrixEntry.birthMode ?? rule.birthMode;
  const rawDays =
    birthMode === 'egg'
      ? (matrixEntry.layingDays ?? rule.layingDays ?? DEFAULT_EGG_LAYING_DAYS)
      : (matrixEntry.gestationDays ?? rule.gestationDays);
  const gestationDays = Math.max(
    1,
    Math.round(rawDays * rule.gestationDaysMultiplier * (rulesetParams?.gestationDaysMultiplier ?? 1))
  );
  const dueTurn = currentTurn + Math.max(1, Math.round(gestationDays * turnsPerDay));

  let nextState = state;
  for (const carrierId of availableCarrierIds) {
    const partnerId = carrierId === matched.slotAEntityId ? matched.slotBEntityId : matched.slotAEntityId;
    const carrierSpeciesKey = carrierId === matched.slotAEntityId ? matched.slotASpeciesKey : matched.slotBSpeciesKey;
    const carrierGenderId = carrierId === matched.slotAEntityId ? matched.slotAGenderId : matched.slotBGenderId;
    const existingCarrierLifeCycle = getComponent(nextState, carrierId, ComponentType.LifeCycle) as
      LifeCycleComponent | undefined;

    const gestation: GestationRecord = {
      partnerEntityId: partnerId,
      conceivedTurn: currentTurn,
      dueTurn,
      birthMode,
      ...(birthMode === 'egg' ? { incubationDays } : {}),
      ...(eggItemId !== undefined ? { eggItemId } : {}),
      outcome: outcomeSnapshot,
      ...(household !== undefined ? { householdId: household.id } : {})
    };

    const baseLifeCycle =
      existingCarrierLifeCycle ??
      createLifeCycleComponentForActor(nextState, carrierSpeciesKey, {
        initialStageId: 'adult',
        ...(carrierGenderId !== undefined ? { genderId: carrierGenderId } : {})
      });

    nextState = addComponent(nextState, carrierId, {
      ...baseLifeCycle,
      gestation
    });
  }

  return {
    state: nextState,
    conceived: true,
    carrierEntityId: availableCarrierIds[0],
    carrierEntityIds: availableCarrierIds,
    birthMode,
    dueTurn,
    matchedRuleId: rule.id,
    matchedMatrixEntryId: matrixEntry.id
  };
}
