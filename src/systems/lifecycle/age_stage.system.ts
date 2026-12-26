import {
  CAUSE_OF_DEATH_OLD_AGE,
  DEFAULT_AGING_DAYS_PER_YEAR,
  DEFAULT_GENDER_CATALOG,
  DEFAULT_JUVENILE_DOMESTICATION_BOND_THRESHOLD,
  EXEMPT_DOMESTICATION_LINK_TAGS,
  LIFECYCLE_SOURCE_PATH_PREFIX,
  RULE_KEY_FREEZE_AGING_PENALTIES,
  TAG_LIFECYCLE_ADULT,
  TAG_LIFECYCLE_ELDER,
  TAG_LIFECYCLE_JUVENILE,
  TAG_PREFIX_GENDER,
  TAG_PREFIX_LIFECYCLE_STAGE,
  TAG_PREFIX_SEX_LEGACY
} from '../../constants/lifecycle.constants.ts';
import { addComponent, getComponent, removeComponent } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { getCurrentSeed, rng } from '../../core/rng.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type DeathComponent,
  type LifeCycleComponent,
  type StatusEffectsComponent,
  type TagsComponent,
  type TemplateComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type {
  ActiveLifeStageEffectsProjection,
  GenderDefinition,
  LifeStageEntry,
  LifeStageModifierContribution,
  LifeStageRuleOverrideContribution,
  LifeStageTable,
  WeightedGenderEntry
} from '../../types/lifecycle.types.ts';
import { updateControllerLink } from '../companion_commands.system.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { collectSuspendedStatusSets, isStatusEffectSuspended } from '../status/status_condition_semantics.ts';
import { getTurnsPerDay } from '../world_clock.system.ts';
import { deterministicUnitFloat, rollDeterministicDice } from '../../utils/dice.ts';

export { rollDeterministicDice };

/** Options controlling initial `LifeCycleComponent` hydration for a newly spawned or newborn actor. */
export interface CreateLifeCycleOptions {
  readonly birthTurn?: number | undefined;
  readonly initialAgeDays?: number | undefined;
  readonly initialAgeYears?: number | undefined;
  readonly initialStageId?: string | undefined;
  readonly lifespanDaysOverride?: number | undefined;
  readonly genderId?: string | undefined;
  readonly genderDistribution?: ReadonlyArray<WeightedGenderEntry> | undefined;
}

/** Options for {@link collectActiveLifeStageEffects} when the DAG already knows live rule overrides. */
export interface CollectLifeStageEffectsOptions {
  /** True when the actor currently has an active `freeze_aging_penalties` override (e.g. Druid 15 / Monk 17 *Timeless Body*). */
  readonly hasLiveFreezeAgingOverride?: boolean | undefined;
}

/**
 * Resolves the active calendar year length in in-world days for life-cycle aging.
 * Precedence: `campaign.rules.lifeSim.daysPerYear` -> `DEFAULT_AGING_DAYS_PER_YEAR` (`120`).
 *
 * @param state Current readonly GameState.
 * @returns Positive days-per-year scale.
 */
export function getAgingDaysPerYear(state: Readonly<GameState>): number {
  const configured = state.campaign?.rules?.lifeSim?.daysPerYear;
  if (configured !== undefined && configured > 0) {
    return configured;
  }
  return DEFAULT_AGING_DAYS_PER_YEAR;
}

function hashDeterministicSeed(baseSeed: number, saltNumber: number, saltText: string): number {
  let h = (Math.imul(baseSeed | 0, 0x9e3779b1) ^ Math.imul(saltNumber | 0, 0x85ebca6b)) >>> 0;
  for (let i = 0; i < saltText.length; i++) {
    h = Math.imul(h ^ saltText.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h === 0 ? 1 : h;
}

/**
 * Resolves a configured `GenderDefinition` by `genderId`.
 * Precedence: `state.campaign.genders[genderId]` -> `DEFAULT_GENDER_CATALOG[genderId]`.
 *
 * @param state Current readonly GameState.
 * @param genderId Configured gender identifier.
 * @returns Matching `GenderDefinition`, or `undefined`.
 */
export function resolveGenderDefinition(state: Readonly<GameState>, genderId: string): GenderDefinition | undefined {
  const campaignGender = state.campaign?.genders?.[genderId];
  if (campaignGender !== undefined) {
    return campaignGender;
  }
  return DEFAULT_GENDER_CATALOG[genderId];
}

/**
 * Resolves an actor's canonical gender ID from `LifeCycleComponent.genderId` or fallback
 * `gender:<id>` / `sex:<id>` semantic tags in `TagsComponent`.
 *
 * @param state Current readonly GameState.
 * @param entityId Actor EntityId.
 * @returns Configured gender ID string, or `undefined` if unspecified.
 */
export function resolveActorGenderId(state: Readonly<GameState>, entityId: EntityId): string | undefined {
  const lifeCycle = getComponent(state, entityId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
  if (lifeCycle?.genderId !== undefined && lifeCycle.genderId.length > 0) {
    return lifeCycle.genderId;
  }
  const tags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  for (const tag of tags) {
    if (tag.startsWith(TAG_PREFIX_GENDER) && tag.length > TAG_PREFIX_GENDER.length) {
      return tag.slice(TAG_PREFIX_GENDER.length);
    }
  }
  for (const tag of tags) {
    if (tag.startsWith(TAG_PREFIX_SEX_LEGACY) && tag.length > TAG_PREFIX_SEX_LEGACY.length) {
      return tag.slice(TAG_PREFIX_SEX_LEGACY.length);
    }
  }
  return undefined;
}

/**
 * Deterministically picks a gender ID from a weighted distribution using either an isolated hash seed
 * (preventing global `ROT.RNG` drift during entity hydration) or the shared `rng`.
 *
 * @param distribution Weighted gender entries.
 * @param deterministicSeed Optional isolated hash seed.
 * @returns Selected gender ID, or `undefined` when `distribution` is empty.
 */
export function rollGenderFromDistribution(
  distribution: ReadonlyArray<WeightedGenderEntry> | undefined,
  deterministicSeed?: number
): string | undefined {
  if (!distribution || distribution.length === 0) return undefined;
  if (distribution.length === 1) return distribution[0]!.genderId;

  let totalWeight = 0;
  for (const entry of distribution) {
    totalWeight += Math.max(0, entry.weight);
  }
  if (totalWeight <= 0) return distribution[0]!.genderId;

  const unit = deterministicSeed !== undefined ? deterministicUnitFloat(deterministicSeed) : rng.getUniform();
  let roll = unit * totalWeight;
  for (const entry of distribution) {
    roll -= Math.max(0, entry.weight);
    if (roll <= 0) return entry.genderId;
  }
  return distribution[distribution.length - 1]!.genderId;
}

/**
 * Resolves a species `LifeStageTable` by `stageTableId`.
 * Precedence: campaign override (`campaign.stageTables`) -> active ruleset (`resolveLifeStageTable?`).
 *
 * @param state Current readonly GameState.
 * @param stageTableId Stage table identifier (e.g. `'human'`, `'elf'`, `'wolf'`, `'dragon_external'`).
 * @returns Matching `LifeStageTable`, or `undefined`.
 */
export function resolveLifeStageTable(state: Readonly<GameState>, stageTableId: string): LifeStageTable | undefined {
  const campaignTable = state.campaign?.stageTables?.[stageTableId];
  if (campaignTable !== undefined) {
    return campaignTable;
  }
  const ruleset = getActiveRuleset(state as GameState);
  return ruleset.resolveLifeStageTable?.(state, stageTableId);
}

/**
 * Converts a `LifeStageEntry`'s threshold (`minAgeDays` or `minAgeYears`) into canonical in-world days.
 *
 * @param stage Single stage entry.
 * @param daysPerYear Active calendar days per year.
 * @returns Non-negative stage start threshold in days.
 */
export function computeStageMinAgeDays(stage: Readonly<LifeStageEntry>, daysPerYear: number): number {
  if (stage.minAgeDays !== undefined) {
    return stage.minAgeDays;
  }
  if (stage.minAgeYears !== undefined) {
    return stage.minAgeYears * daysPerYear;
  }
  return 0;
}

/**
 * Resolves the highest `LifeStageEntry` whose start threshold is `<= ageDays`.
 *
 * @param table Species life-stage table.
 * @param ageDays Actor's current chronological age in days.
 * @param daysPerYear Active calendar days per year.
 * @returns Active `LifeStageEntry`.
 */
export function resolveStageForAgeDays(
  table: Readonly<LifeStageTable>,
  ageDays: number,
  daysPerYear: number
): LifeStageEntry {
  const sorted = [...table.stages].sort(
    (a, b) => computeStageMinAgeDays(a, daysPerYear) - computeStageMinAgeDays(b, daysPerYear)
  );
  let active = sorted[0]!;
  for (const stage of sorted) {
    if (ageDays >= computeStageMinAgeDays(stage, daysPerYear)) {
      active = stage;
    } else {
      break;
    }
  }
  return active;
}

/**
 * Computes an actor's chronological age in in-world days from `LifeCycleComponent.birthTurn`
 * and `targetTurn` (defaults to `state.globalTurn`).
 *
 * @param state Current readonly GameState.
 * @param lifeCycle Actor's `LifeCycleComponent`.
 * @param targetTurn Optional turn watermark (defaults to `state.globalTurn ?? 0`).
 * @returns Non-negative age in in-world days.
 */
export function computeActorAgeDays(
  state: Readonly<GameState>,
  lifeCycle: Readonly<LifeCycleComponent>,
  targetTurn?: number
): number {
  const nowTurn = targetTurn ?? state.globalTurn ?? 0;
  const turnsPerDay = Math.max(1, getTurnsPerDay(state as GameState));
  return Math.max(0, (nowTurn - lifeCycle.birthTurn) / turnsPerDay);
}

/**
 * Rolls an actor's deterministic natural lifespan in days from a `LifeStageTable`
 * (`maxAgeBaseDays` / `maxAgeBaseYears` + optional `maxAgeDice`).
 *
 * @param table Species life-stage table.
 * @param daysPerYear Active calendar days per year.
 * @param deterministicSeed Optional isolated hash seed preventing global `rng` drift.
 * @returns Natural lifespan in days, or `undefined` if `mortalityEnabled === false` or no max age is defined.
 */
export function rollLifespanDaysForTable(
  table: Readonly<LifeStageTable>,
  daysPerYear: number,
  deterministicSeed?: number
): number | undefined {
  if (!table.mortalityEnabled) return undefined;
  const rolledBonus = table.maxAgeDice !== undefined ? rollDeterministicDice(table.maxAgeDice, deterministicSeed) : 0;
  if (table.maxAgeBaseDays !== undefined) {
    return Math.max(1, Math.round(table.maxAgeBaseDays + rolledBonus));
  }
  if (table.maxAgeBaseYears !== undefined) {
    return Math.max(1, Math.round((table.maxAgeBaseYears + rolledBonus) * daysPerYear));
  }
  return undefined;
}

/**
 * Constructs a pure serializable `LifeCycleComponent` for an actor from `stageTableId`,
 * deterministically initializing `birthTurn`, `currentStageId`, optional `genderId`, and natural `lifespanDays`.
 *
 * @param state Current readonly GameState.
 * @param stageTableId Canonical stage table identifier.
 * @param options Optional initial age, stage, birthTurn, genderId/distribution, or lifespan override.
 * @returns Initialized `LifeCycleComponent`.
 */
export function createLifeCycleComponentForActor(
  state: Readonly<GameState>,
  stageTableId: string,
  options?: Readonly<CreateLifeCycleOptions>
): LifeCycleComponent {
  const currentTurn = state.globalTurn ?? 0;
  const turnsPerDay = Math.max(1, getTurnsPerDay(state as GameState));
  const daysPerYear = getAgingDaysPerYear(state);
  const table = resolveLifeStageTable(state, stageTableId);

  let initialAgeDays = 0;
  if (options?.initialAgeDays !== undefined) {
    initialAgeDays = Math.max(0, options.initialAgeDays);
  } else if (options?.initialAgeYears !== undefined) {
    initialAgeDays = Math.max(0, options.initialAgeYears * daysPerYear);
  } else if (options?.initialStageId !== undefined && table !== undefined) {
    const matchedStage = table.stages.find((s) => s.stageId === options.initialStageId);
    if (matchedStage !== undefined) {
      initialAgeDays = computeStageMinAgeDays(matchedStage, daysPerYear);
    }
  } else if (options?.birthTurn === undefined && table !== undefined) {
    const firstAdult = table.stages.find((s) => !s.isJuvenile) ?? table.stages[0];
    if (firstAdult !== undefined) {
      initialAgeDays = computeStageMinAgeDays(firstAdult, daysPerYear);
    }
  }

  const birthTurn =
    options?.birthTurn !== undefined ? options.birthTurn : Math.round(currentTurn - initialAgeDays * turnsPerDay);
  const effectiveAgeDays = Math.max(0, (currentTurn - birthTurn) / turnsPerDay);

  const resolvedStage =
    table !== undefined
      ? options?.initialStageId !== undefined &&
        options.initialAgeDays === undefined &&
        options.initialAgeYears === undefined
        ? (table.stages.find((s) => s.stageId === options.initialStageId) ??
          resolveStageForAgeDays(table, effectiveAgeDays, daysPerYear))
        : resolveStageForAgeDays(table, effectiveAgeDays, daysPerYear)
      : undefined;

  const lifespanSeed = hashDeterministicSeed(
    getCurrentSeed(),
    (state.nextEntityId ?? 1) * 31 + state.entities.length,
    stageTableId
  );
  const lifespanDays =
    options?.lifespanDaysOverride !== undefined
      ? options.lifespanDaysOverride
      : table !== undefined
        ? rollLifespanDaysForTable(table, daysPerYear, lifespanSeed)
        : undefined;

  const genderSeed = hashDeterministicSeed(
    getCurrentSeed(),
    (state.nextEntityId ?? 1) * 97 + state.entities.length + currentTurn,
    `${stageTableId}:gender`
  );
  const activeGenderCatalog =
    state.campaign?.genders !== undefined && Object.keys(state.campaign.genders).length > 0
      ? state.campaign.genders
      : DEFAULT_GENDER_CATALOG;
  const effectiveDistribution: ReadonlyArray<WeightedGenderEntry> =
    options?.genderDistribution ??
    table?.genderDistribution ??
    Object.values(activeGenderCatalog).map((g) => ({ genderId: g.id, weight: 1 }));
  const resolvedGenderId = options?.genderId ?? rollGenderFromDistribution(effectiveDistribution, genderSeed);

  return {
    type: ComponentType.LifeCycle,
    birthTurn,
    stageTableId,
    currentStageId: resolvedStage?.stageId ?? options?.initialStageId ?? 'adult',
    ...(resolvedGenderId !== undefined ? { genderId: resolvedGenderId } : {}),
    ...(lifespanDays !== undefined ? { lifespanDays } : {}),
    lastSyncedTurn: currentTurn
  };
}

/**
 * Returns `true` when `entityId` carries a `LifeCycleComponent` whose active life stage is marked `isJuvenile: true`.
 *
 * @param state Current readonly GameState.
 * @param entityId Actor EntityId.
 * @returns True if actor is biologically juvenile according to its stage table.
 */
export function isActorJuvenileByLifeCycle(state: Readonly<GameState>, entityId: EntityId): boolean {
  const lifeCycle = getComponent(state, entityId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
  if (!lifeCycle || lifeCycle.eggIncubation !== undefined) return false;
  const table = resolveLifeStageTable(state, lifeCycle.stageTableId);
  if (!table) return false;
  const stage = table.stages.find((s) => s.stageId === lifeCycle.currentStageId);
  return stage?.isJuvenile === true;
}

function findStageIndex(table: Readonly<LifeStageTable>, stageId: string, daysPerYear: number): number {
  const sorted = [...table.stages].sort(
    (a, b) => computeStageMinAgeDays(a, daysPerYear) - computeStageMinAgeDays(b, daysPerYear)
  );
  return sorted.findIndex((s) => s.stageId === stageId);
}

/** Aggregated non-destructive Horizon-3 age shifts from active non-suspended status effects. */
export interface ActiveStatusAgeShift {
  readonly ageYearsDelta: number;
  readonly ageStageOffset: number;
}

/**
 * Sums `ageYearsDelta` and `ageStageOffset` across all active, non-suspended status effects on `entityId`.
 * Pure Horizon-3 read — never mutates `LifeCycleComponent.birthTurn` or ruleset `levelHistory`.
 *
 * @param state Current readonly GameState.
 * @param entityId Actor EntityId.
 * @returns Aggregate signed year and stage-index offsets.
 */
export function collectActiveAgeShiftFromStatuses(
  state: Readonly<GameState>,
  entityId: EntityId
): ActiveStatusAgeShift {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) {
    return { ageYearsDelta: 0, ageStageOffset: 0 };
  }
  const suspended = collectSuspendedStatusSets(statuses.activeEffects);
  let ageYearsDelta = 0;
  let ageStageOffset = 0;
  for (const eff of statuses.activeEffects) {
    const def = state.campaign?.status?.[eff.baseStatusId ?? eff.effectId];
    if (isStatusEffectSuspended(eff, def, suspended)) continue;
    if (eff.ageYearsDelta !== undefined && Number.isFinite(eff.ageYearsDelta)) {
      ageYearsDelta += eff.ageYearsDelta;
    }
    if (eff.ageStageOffset !== undefined && Number.isFinite(eff.ageStageOffset)) {
      ageStageOffset += Math.trunc(eff.ageStageOffset);
    }
  }
  return { ageYearsDelta, ageStageOffset };
}

/**
 * Horizon-3 live projection SPOC (`Rule #20`): projects an actor's active life stage and configured gender
 * into non-destructive `StatModifier`s (`sourcePath: "lifecycle:stage/<stageId>/<id>"`),
 * `RuleOverride`s, and semantic `lifecycle:*` / `gender:*` tags.
 *
 * Honors exact SRD *Timeless Body* semantics (`agingPenaltiesLockedAtStageId` or live
 * `hasLiveFreezeAgingOverride`): physical aging penalties previously incurred are preserved
 * at the locked stage floor while future physical aging penalties are suppressed, and mental
 * aging bonuses continue accruing normally.
 *
 * Also applies temporary, reversible `ageYearsDelta` and `ageStageOffset` status shifts without
 * mutating `birthTurn` or `currentStageId`.
 *
 * True dragons / external RHD-tier actors (`progressionMode: 'rhd_tier_external'`) emit
 * stage/juvenile/gender tags and reproduction readiness without humanoid aging frailty modifiers.
 *
 * @param state Current readonly GameState.
 * @param entityId Actor EntityId.
 * @param options Optional live rule-override hint from DAG evaluation.
 * @returns Projected `ActiveLifeStageEffectsProjection`, or `undefined` if actor has no `LifeCycleComponent`.
 */
export function collectActiveLifeStageEffects(
  state: Readonly<GameState>,
  entityId: EntityId,
  options?: Readonly<CollectLifeStageEffectsOptions>
): ActiveLifeStageEffectsProjection | undefined {
  const lifeCycle = getComponent(state, entityId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
  if (!lifeCycle || lifeCycle.eggIncubation !== undefined) return undefined;

  const table = resolveLifeStageTable(state, lifeCycle.stageTableId);
  if (!table) return undefined;

  const daysPerYear = getAgingDaysPerYear(state);
  const chronologicalAgeDays = computeActorAgeDays(state, lifeCycle);
  const chronologicalStage =
    table.stages.find((s) => s.stageId === lifeCycle.currentStageId) ??
    resolveStageForAgeDays(table, chronologicalAgeDays, daysPerYear);

  const sortedStages = [...table.stages].sort(
    (a, b) => computeStageMinAgeDays(a, daysPerYear) - computeStageMinAgeDays(b, daysPerYear)
  );
  const chronoIdx = Math.max(
    0,
    sortedStages.findIndex((s) => s.stageId === chronologicalStage.stageId)
  );
  const ageShift = collectActiveAgeShiftFromStatuses(state, entityId);
  let effectiveStage: LifeStageEntry = chronologicalStage;
  let stageOffsetFromChronological = 0;

  if (ageShift.ageYearsDelta !== 0 || ageShift.ageStageOffset !== 0) {
    const shiftedAgeDays = Math.max(0, chronologicalAgeDays + ageShift.ageYearsDelta * daysPerYear);
    const shiftedByYears =
      ageShift.ageYearsDelta !== 0 ? resolveStageForAgeDays(table, shiftedAgeDays, daysPerYear) : chronologicalStage;
    const yearIdx = Math.max(
      0,
      sortedStages.findIndex((s) => s.stageId === shiftedByYears.stageId)
    );
    const clampedIdx = Math.max(0, Math.min(sortedStages.length - 1, yearIdx + ageShift.ageStageOffset));
    effectiveStage = sortedStages[clampedIdx] ?? chronologicalStage;
    stageOffsetFromChronological = clampedIdx - chronoIdx;
  }

  const currentStage = effectiveStage;

  const grantedTags: string[] = [
    `${TAG_PREFIX_LIFECYCLE_STAGE}${currentStage.stageId}`,
    currentStage.isJuvenile ? TAG_LIFECYCLE_JUVENILE : TAG_LIFECYCLE_ADULT,
    ...currentStage.grantedTags
  ];

  if (lifeCycle.genderId !== undefined && lifeCycle.genderId.length > 0) {
    const genderDef = resolveGenderDefinition(state, lifeCycle.genderId);
    const genderTag = genderDef?.tag ?? `${TAG_PREFIX_GENDER}${lifeCycle.genderId}`;
    if (!grantedTags.includes(genderTag)) {
      grantedTags.push(genderTag);
    }
  }

  const hasPhysicalPenalties = currentStage.modifiers.some((m) => m.category === 'physical_aging_penalty');
  if (hasPhysicalPenalties && !grantedTags.includes(TAG_LIFECYCLE_ELDER)) {
    grantedTags.push(TAG_LIFECYCLE_ELDER);
  }

  if (table.progressionMode === 'rhd_tier_external') {
    return {
      stageTableId: table.id,
      stageId: currentStage.stageId,
      chronologicalStageId: chronologicalStage.stageId,
      stageOffsetFromChronological,
      stageLabel: currentStage.label,
      isJuvenile: currentStage.isJuvenile,
      canReproduce: currentStage.canReproduce,
      statModifiers: [],
      ruleOverrides: [],
      grantedTags
    };
  }

  const effectiveLockStageId =
    lifeCycle.agingPenaltiesLockedAtStageId ??
    (options?.hasLiveFreezeAgingOverride === true ? currentStage.stageId : undefined);

  let physicalPenaltyStage: LifeStageEntry = currentStage;
  if (effectiveLockStageId !== undefined) {
    const lockedStage = table.stages.find((s) => s.stageId === effectiveLockStageId);
    if (lockedStage !== undefined) {
      const currentIdx = findStageIndex(table, currentStage.stageId, daysPerYear);
      const lockedIdx = findStageIndex(table, lockedStage.stageId, daysPerYear);
      if (lockedIdx >= 0 && (currentIdx < 0 || lockedIdx <= currentIdx)) {
        physicalPenaltyStage = lockedStage;
      }
    }
  }

  const statModifiers: LifeStageModifierContribution[] = [];

  for (const mod of physicalPenaltyStage.modifiers) {
    if (mod.category !== 'physical_aging_penalty' || mod.value === 0) continue;
    statModifiers.push({
      id: mod.id,
      targetStat: mod.targetStat,
      value: mod.value,
      bonusType: mod.bonusType,
      category: mod.category,
      sourceId: `${LIFECYCLE_SOURCE_PATH_PREFIX}${physicalPenaltyStage.stageId}:${mod.id}`,
      sourcePath: `${LIFECYCLE_SOURCE_PATH_PREFIX}${physicalPenaltyStage.stageId}/${mod.id}`
    });
  }

  for (const mod of currentStage.modifiers) {
    if (mod.category === 'physical_aging_penalty' || mod.value === 0) continue;
    statModifiers.push({
      id: mod.id,
      targetStat: mod.targetStat,
      value: mod.value,
      bonusType: mod.bonusType,
      category: mod.category,
      sourceId: `${LIFECYCLE_SOURCE_PATH_PREFIX}${currentStage.stageId}:${mod.id}`,
      sourcePath: `${LIFECYCLE_SOURCE_PATH_PREFIX}${currentStage.stageId}/${mod.id}`
    });
  }

  const ruleOverrides: LifeStageRuleOverrideContribution[] = currentStage.ruleOverrides.map((ov) => ({
    id: ov.id,
    ruleKey: ov.ruleKey,
    value: ov.value,
    priority: ov.priority,
    sourcePath: `${LIFECYCLE_SOURCE_PATH_PREFIX}${currentStage.stageId}/${ov.id}`
  }));

  return {
    stageTableId: table.id,
    stageId: currentStage.stageId,
    chronologicalStageId: chronologicalStage.stageId,
    stageOffsetFromChronological,
    stageLabel: currentStage.label,
    isJuvenile: currentStage.isJuvenile,
    canReproduce: currentStage.canReproduce,
    statModifiers,
    ruleOverrides,
    grantedTags
  };
}

/**
 * Computes an $O(1)$ deterministic cache invalidation signature for an actor's `LifeCycleComponent`,
 * consumed by `dnd35e_dag_adapter.ts` so DAG caches automatically invalidate on stage transitions,
 * gender changes, temporary age-shift status changes, or *Timeless Body* floor locks.
 * Returns `""` when the actor has no `LifeCycleComponent` and no active age shift.
 *
 * @param state Current readonly GameState.
 * @param entityId Actor EntityId.
 * @returns Compact deterministic cache signature string.
 */
export function computeLifeStageCacheSignature(state: Readonly<GameState>, entityId: EntityId): string {
  const lifeCycle = getComponent(state, entityId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
  const ageShift = collectActiveAgeShiftFromStatuses(state, entityId);
  const shiftSuffix =
    ageShift.ageYearsDelta !== 0 || ageShift.ageStageOffset !== 0
      ? `|shift:${ageShift.ageYearsDelta}:${ageShift.ageStageOffset}`
      : '';
  if (!lifeCycle || lifeCycle.eggIncubation !== undefined) return shiftSuffix;
  return `${lifeCycle.stageTableId}|${lifeCycle.currentStageId}|${lifeCycle.agingPenaltiesLockedAtStageId ?? ''}|${lifeCycle.genderId ?? ''}${shiftSuffix}`;
}

function evaluateJuvenileMaturationDomestication(state: GameState, entityId: EntityId): GameState {
  const link = getComponent(state, entityId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  if (!link) return state;
  if (link.domesticated === true) return state;
  const protectedSpecialLink = link.tags.some((t) => EXEMPT_DOMESTICATION_LINK_TAGS.includes(t));
  if (protectedSpecialLink) return state;

  const templateId = (getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined)
    ?.templateId;
  const tamingProfile = templateId !== undefined ? state.campaign.entities[templateId]?.tamingProfile : undefined;
  const threshold = tamingProfile?.juvenileDomesticationThreshold ?? DEFAULT_JUVENILE_DOMESTICATION_BOND_THRESHOLD;
  const bondStrength = link.bondStrength ?? 0;
  const actorName = resolveEntityDisplayName(state, entityId, 'The young creature');

  if (bondStrength >= threshold) {
    let nextState = updateControllerLink(state, entityId, {
      domesticated: true,
      ...(tamingProfile !== undefined && link.role === undefined ? { role: tamingProfile.defaultRoleOnTame } : {})
    });
    nextState = addMessage(
      nextState,
      `${actorName} matures into adulthood as a loyal domesticated companion!`,
      MessageLogCategory.Flavor
    );
    return nextState;
  }

  let nextState = removeComponent(state, entityId, ComponentType.ControllerLink);
  nextState = addMessage(
    nextState,
    `${actorName} matures without sufficient care and reverts to the wild!`,
    MessageLogCategory.System
  );
  return nextState;
}

/**
 * Monotonic $O(1)$ life-cycle catch-up SPOC invoked during analytical actor catch-up (`chunk_catchup.ts`)
 * and periodic local simulation cadence (`simulation_cadence.ts`).
 *
 * Responsibilities:
 * 1. Captures `agingPenaltiesLockedAtStageId` if the actor holds an active `freeze_aging_penalties` rule override (*Timeless Body*).
 * 2. Advances `currentStageId` monotonically to match `computeActorAgeDays(state, lifeCycle, targetTurn)`.
 * 3. Fires juvenile-to-adult domestication graduation (or feral reversion) once on the `isJuvenile -> !isJuvenile` transition.
 * 4. Attaches natural old-age `DeathComponent` (`causeOfDeath: 'old_age'`) when `table.mortalityEnabled` and `ageDays >= lifespanDays`.
 *
 * @param state Current immutable GameState.
 * @param entityId Actor EntityId.
 * @param targetTurn Monotonic target global turn watermark.
 * @returns Updated GameState.
 */
export function syncActorLifeCycleToTurn(state: GameState, entityId: EntityId, targetTurn: number): GameState {
  const lifeCycle = getComponent(state, entityId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
  if (!lifeCycle || lifeCycle.eggIncubation !== undefined) return state;
  if (getComponent(state, entityId, ComponentType.Death) !== undefined) return state;

  const table = resolveLifeStageTable(state, lifeCycle.stageTableId);
  if (!table) return state;

  const effectiveTurn = Math.max(targetTurn, lifeCycle.lastSyncedTurn ?? lifeCycle.birthTurn);
  const daysPerYear = getAgingDaysPerYear(state);
  const ageDays = computeActorAgeDays(state, lifeCycle, effectiveTurn);
  const prevStage =
    table.stages.find((s) => s.stageId === lifeCycle.currentStageId) ?? resolveStageForAgeDays(table, 0, daysPerYear);
  const nextStage = resolveStageForAgeDays(table, ageDays, daysPerYear);

  let nextLockedStageId = lifeCycle.agingPenaltiesLockedAtStageId;
  if (nextLockedStageId === undefined) {
    const ruleset = getActiveRuleset(state);
    const hasFreezeOverride =
      ruleset.hasActiveRuleOverride?.(state, entityId, RULE_KEY_FREEZE_AGING_PENALTIES) === true;
    if (hasFreezeOverride) {
      nextLockedStageId = prevStage.stageId;
    }
  }

  const stageChanged = nextStage.stageId !== lifeCycle.currentStageId;
  const lockChanged = nextLockedStageId !== lifeCycle.agingPenaltiesLockedAtStageId;
  const watermarkChanged = lifeCycle.lastSyncedTurn !== effectiveTurn;

  let nextState = state;
  if (stageChanged || lockChanged || watermarkChanged) {
    const updatedLifeCycle: LifeCycleComponent = {
      ...lifeCycle,
      currentStageId: nextStage.stageId,
      ...(nextLockedStageId !== undefined ? { agingPenaltiesLockedAtStageId: nextLockedStageId } : {}),
      lastSyncedTurn: effectiveTurn
    };
    nextState = addComponent(nextState, entityId, updatedLifeCycle);
  }

  if (prevStage.isJuvenile && !nextStage.isJuvenile) {
    nextState = evaluateJuvenileMaturationDomestication(nextState, entityId);
  }

  if (
    table.mortalityEnabled &&
    lifeCycle.lifespanDays !== undefined &&
    ageDays >= lifeCycle.lifespanDays &&
    getComponent(nextState, entityId, ComponentType.Death) === undefined
  ) {
    const deathComp: DeathComponent = {
      type: ComponentType.Death,
      causeOfDeath: CAUSE_OF_DEATH_OLD_AGE
    };
    nextState = addComponent(nextState, entityId, deathComp);
    const name = resolveEntityDisplayName(nextState, entityId, 'Someone');
    nextState = addMessage(nextState, `${name} passes away peacefully of old age.`, MessageLogCategory.Flavor);
  }

  return nextState;
}
