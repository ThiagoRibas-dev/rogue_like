import {
  COHORT_DEFAULT_ADULT_OCCUPATION_ID,
  COHORT_DEPENDENT_OCCUPATION_ID,
  COHORT_ANNUAL_BIRTH_RATE,
  COHORT_TERMINAL_MORTALITY_PER_YEAR,
  COHORT_WINTER_BIRTH_MULT,
  DAYS_PER_SEASON,
  DEFAULT_COHORT_STAGE_DURATION_DAYS,
  DEFAULT_MACRO_HOURS_PER_DAY,
  DEFAULT_MACRO_SECONDS_PER_TURN,
  DEFAULT_READY_CASH_FORMULA_DIVISOR,
  SEASONS_PER_YEAR,
  SITE_RAID_MIN_POP,
  SITE_RAID_POP_RATIO,
  TABLE_5_3_MAX_NPC_LEVEL,
  WILD_PREDATOR_GROWTH_SCALE,
  WILD_PREDATOR_STARVATION_RATE,
  WILD_RECOVERY_IMMIGRATION_CHANCE,
  WILD_REGION_SECTOR_SIZE_CELLS
} from '../../constants/macro_world.constants.ts';
import { MINUTES_PER_HOUR, SECONDS_PER_MINUTE } from '../../constants/world_clock.constants.ts';
import type {
  DemographicProfileDefinition,
  SettlementCategoryDefinition,
  WildEcologyRule
} from '../../types/campaign/settlement_demographics.ts';
import type {
  HighestLevelNpcEntry,
  MacroBiomeKind,
  MacroContinentGrid,
  MacroSeason,
  MacroSimCampaignContext,
  MacroSiteRecord,
  MacroStageEntrySummary,
  MacroStageTableSummary,
  UrbanPopulationCohort,
  WildPopulationBucket
} from '../../types/macro_world.types.ts';
import { rollDeterministicDice } from '../../utils/dice.ts';

const PERCENT_SCALE = 100;

/** Computes `floor((gpLimitInBaseUnits * adultPopulation) / readyCashFormulaDivisor)`. */
export function computeSettlementReadyCashCapBaseUnits(
  category: Readonly<SettlementCategoryDefinition>,
  adultPopulation: number
): number {
  const safeAdults = Math.max(0, Math.floor(adultPopulation));
  const divisor = Math.max(1, category.readyCashFormulaDivisor || DEFAULT_READY_CASH_FORMULA_DIVISOR);
  return Math.max(0, Math.floor((category.gpLimitInBaseUnits * safeAdults) / divisor));
}

/** Probabilistic integer rounding preserving unbiased stochastic expectation under `rngFn`. */
function probabilisticRound(value: number, rngFn: () => number): number {
  if (value <= 0) return 0;
  const floorVal = Math.floor(value);
  const frac = value - floorVal;
  return floorVal + (frac > 0 && rngFn() < frac ? 1 : 0);
}

/** Resolves compact stage progression table for a species, with a safe 1-stage adult fallback. */
export function resolveStageSummary(
  context: Readonly<MacroSimCampaignContext>,
  speciesId: string
): MacroStageTableSummary {
  const exact = context.stageSummaries?.[speciesId];
  if (exact && exact.stages.length > 0) return exact;
  const fallback = context.stageSummaries?.['human'];
  if (fallback && fallback.stages.length > 0) return fallback;
  return {
    id: speciesId,
    mortalityEnabled: true,
    stages: [
      { stageId: 'juvenile', isJuvenile: true, canReproduce: false, durationDays: DEFAULT_COHORT_STAGE_DURATION_DAYS },
      { stageId: 'adult', isJuvenile: false, canReproduce: true, durationDays: DEFAULT_COHORT_STAGE_DURATION_DAYS * 3 }
    ]
  };
}

/** Resolves the best-matching `SettlementCategoryDefinition` for an adult population count. */
export function selectSettlementCategoryForPopulation(
  categories: Readonly<Record<string, SettlementCategoryDefinition>> | undefined,
  adultPopulation: number,
  archetype?: string,
  defaultCategoryId?: string
): SettlementCategoryDefinition | undefined {
  if (!categories) return undefined;
  const list = Object.values(categories);
  if (list.length === 0) return undefined;

  const matchingRange = list.filter(
    (c) => adultPopulation >= c.minAdultPopulation && adultPopulation <= c.maxAdultPopulation
  );
  if (matchingRange.length > 0) {
    if (archetype) {
      const archMatch = matchingRange.find((c) => c.eligibleSiteArchetypes?.includes(archetype));
      if (archMatch) return archMatch;
    }
    return matchingRange[0];
  }

  const sorted = [...list].sort((a, b) => a.minAdultPopulation - b.minAdultPopulation);
  if (adultPopulation <= sorted[0]!.minAdultPopulation) return sorted[0];
  if (adultPopulation >= sorted[sorted.length - 1]!.maxAdultPopulation) return sorted[sorted.length - 1];
  if (defaultCategoryId && categories[defaultCategoryId]) return categories[defaultCategoryId];
  return sorted[0];
}

/** Selects a cultural `DemographicProfileDefinition` for a site using explicit profile, biome, or determinism. */
export function selectDemographicProfileForSite(
  profiles: Readonly<Record<string, DemographicProfileDefinition>> | undefined,
  rngFn: () => number,
  preferredId?: string,
  archetype?: string
): DemographicProfileDefinition | undefined {
  if (!profiles) return undefined;
  if (preferredId && profiles[preferredId]) {
    return profiles[preferredId];
  }
  const entries = Object.values(profiles);
  if (entries.length === 0) return undefined;
  if (archetype === 'fortress') {
    const stone = entries.find((p) => p.id.includes('dwarv') || p.id.includes('mason') || p.id.includes('orc'));
    if (stone) return stone;
  }
  return entries[Math.floor(rngFn() * entries.length) % entries.length];
}

/**
 * Rolls DMG Table 5–3 highest-level notable locals for each class entry in `profile.highestLevelNpcTable`,
 * taking `category.highestLevelRollCount` rolls (keeping highest), adding `category.communityModifier` and
 * any matching `bonusRollRules`, clamping to `[1, TABLE_5_3_MAX_NPC_LEVEL]`, and dropping non-positive results.
 */
export function rollHighestLevelLocals(
  category: Readonly<SettlementCategoryDefinition> | undefined,
  profile: Readonly<DemographicProfileDefinition> | undefined,
  rngFn: () => number
): ReadonlyArray<HighestLevelNpcEntry> {
  if (!category || !profile) return [];
  const rollCount = Math.max(1, category.highestLevelRollCount);
  const results: HighestLevelNpcEntry[] = [];

  for (const [classOrTrackId, diceExpr] of Object.entries(profile.highestLevelNpcTable)) {
    let bestRoll = 0;
    for (let r = 0; r < rollCount; r++) {
      const rolled = rollDeterministicDice(diceExpr, undefined, rngFn);
      if (rolled > bestRoll) bestRoll = rolled;
    }

    let modifier = category.communityModifier;
    if (category.bonusRollRules) {
      for (const rule of category.bonusRollRules) {
        if (rule.eligibleClassIds.includes(classOrTrackId) && rngFn() * PERCENT_SCALE < rule.chancePercent) {
          modifier += rule.bonusModifier;
        }
      }
    }

    const finalLevel = bestRoll + modifier;
    if (finalLevel > 0) {
      results.push({
        classOrTrackId,
        level: Math.min(TABLE_5_3_MAX_NPC_LEVEL, finalLevel)
      });
    }
  }

  return results.sort((a, b) => b.level - a.level || a.classOrTrackId.localeCompare(b.classOrTrackId));
}

function normalizeWeights(weights: Readonly<Record<string, number>>): Array<readonly [string, number]> {
  const positive = Object.entries(weights).filter(([, w]) => w > 0);
  const sum = positive.reduce((acc, [, w]) => acc + w, 0);
  if (sum <= 0) return [];
  return positive.map(([id, w]) => [id, w / sum] as const);
}

/** Computes total residents and adult residents directly from `cohorts`. */
export function summarizeCohortsPopulation(
  cohorts: ReadonlyArray<UrbanPopulationCohort>,
  context: Readonly<MacroSimCampaignContext>
): { readonly totalPopulation: number; readonly adultPopulation: number } {
  let totalPopulation = 0;
  let adultPopulation = 0;
  for (const c of cohorts) {
    const members = Math.max(0, c.count) + c.promotedIndices.length;
    totalPopulation += members;
    const summary = resolveStageSummary(context, c.speciesId);
    const stageMeta = summary.stages.find((s) => s.stageId === c.stageId);
    if (!stageMeta?.isJuvenile) {
      adultPopulation += members;
    }
  }
  return { totalPopulation, adultPopulation };
}

/**
 * Deterministically seeds compact `UrbanPopulationCohort[]` for a settlement from its adult target,
 * `SettlementCategoryDefinition.nonAdultMultiplier`, `DemographicProfileDefinition` species/occupation weights,
 * and M212 stage tables. Guarantees exact `sum(count) === totalPopulation`.
 */
export function seedSiteCohorts(
  targetAdultPopulation: number,
  category: Readonly<SettlementCategoryDefinition> | undefined,
  profile: Readonly<DemographicProfileDefinition> | undefined,
  context: Readonly<MacroSimCampaignContext>
): ReadonlyArray<UrbanPopulationCohort> {
  const safeAdults = Math.max(1, Math.floor(targetAdultPopulation));
  const nonAdultMult = category?.nonAdultMultiplier ?? 1.3;
  const juvenileTarget = Math.max(0, Math.round(safeAdults * (nonAdultMult - 1)));

  const speciesDist = profile ? normalizeWeights(profile.speciesWeights) : ([['human', 1]] as const);
  const effectiveSpecies = speciesDist.length > 0 ? speciesDist : ([['human', 1]] as const);
  const occDist = profile
    ? normalizeWeights(profile.occupationWeights)
    : ([[COHORT_DEFAULT_ADULT_OCCUPATION_ID, 1]] as const);
  const effectiveOccs = occDist.length > 0 ? occDist : ([[COHORT_DEFAULT_ADULT_OCCUPATION_ID, 1]] as const);

  const buckets = new Map<string, UrbanPopulationCohort>();
  const addCount = (speciesId: string, stageId: string, occupationId: string, delta: number): void => {
    if (delta <= 0) return;
    const id = `${speciesId}:${stageId}:${occupationId}`;
    const prev = buckets.get(id);
    if (prev) {
      buckets.set(id, { ...prev, count: prev.count + delta });
    } else {
      buckets.set(id, { id, speciesId, stageId, occupationId, count: delta, promotedIndices: [] });
    }
  };

  // Allocate exact integer adult & juvenile counts across species proportionally (remainder on top weight)
  let allocatedAdults = 0;
  let allocatedJuveniles = 0;
  for (let sIdx = 0; sIdx < effectiveSpecies.length; sIdx++) {
    const [speciesId, sWeight] = effectiveSpecies[sIdx]!;
    const isLastSpecies = sIdx === effectiveSpecies.length - 1;
    const spAdults = isLastSpecies ? Math.max(0, safeAdults - allocatedAdults) : Math.floor(safeAdults * sWeight);
    const spJuveniles = isLastSpecies
      ? Math.max(0, juvenileTarget - allocatedJuveniles)
      : Math.floor(juvenileTarget * sWeight);
    allocatedAdults += spAdults;
    allocatedJuveniles += spJuveniles;

    const stageSummary = resolveStageSummary(context, speciesId);
    const juvStage = stageSummary.stages.find((s) => s.isJuvenile);
    const adultStages = stageSummary.stages.filter((s) => !s.isJuvenile);
    const resolvedAdultStages: ReadonlyArray<MacroStageEntrySummary> =
      adultStages.length > 0 ? adultStages : stageSummary.stages;

    if (juvStage && spJuveniles > 0) {
      addCount(speciesId, juvStage.stageId, COHORT_DEPENDENT_OCCUPATION_ID, spJuveniles);
    } else if (spJuveniles > 0) {
      addCount(speciesId, resolvedAdultStages[0]!.stageId, COHORT_DEPENDENT_OCCUPATION_ID, spJuveniles);
    }

    // Spread adults across stages (e.g. 60% prime adult, 25% middle, 15% elder) & occupations
    const stageShares = buildDefaultAdultStageShares(resolvedAdultStages, profile?.stageWeights);
    let spAllocated = 0;
    for (let stIdx = 0; stIdx < resolvedAdultStages.length; stIdx++) {
      const stage = resolvedAdultStages[stIdx]!;
      const isLastStage = stIdx === resolvedAdultStages.length - 1;
      const stageCount = isLastStage
        ? Math.max(0, spAdults - spAllocated)
        : Math.floor(spAdults * (stageShares[stIdx] ?? 0));
      spAllocated += stageCount;

      let occAllocated = 0;
      for (let oIdx = 0; oIdx < effectiveOccs.length; oIdx++) {
        const [occId, occWeight] = effectiveOccs[oIdx]!;
        const isLastOcc = oIdx === effectiveOccs.length - 1;
        const occCount = isLastOcc ? Math.max(0, stageCount - occAllocated) : Math.floor(stageCount * occWeight);
        occAllocated += occCount;
        addCount(speciesId, stage.stageId, occId, occCount);
      }
    }
  }

  return Array.from(buckets.values()).filter((c) => c.count > 0 || c.promotedIndices.length > 0);
}

function buildDefaultAdultStageShares(
  adultStages: ReadonlyArray<MacroStageEntrySummary>,
  configuredWeights?: Readonly<Record<string, number>>
): ReadonlyArray<number> {
  if (configuredWeights) {
    const raw = adultStages.map((s) => Math.max(0, configuredWeights[s.stageId] ?? 0));
    const total = raw.reduce((a, b) => a + b, 0);
    if (total > 0) return raw.map((v) => v / total);
  }
  if (adultStages.length === 1) return [1];
  const rawWeights = adultStages.map((_, idx) => Math.pow(0.55, idx));
  const total = rawWeights.reduce((a, b) => a + b, 0);
  return rawWeights.map((w) => w / total);
}

/**
 * Rescales or initializes a `MacroSiteRecord`'s category, demographic profile, cohorts,
 * Table 5–3 notable locals, population totals, and DMG garrison ratio cleanly.
 */
export function hydrateSiteDemographics(
  site: MacroSiteRecord,
  context: Readonly<MacroSimCampaignContext>,
  rngFn: () => number,
  options?: { readonly forceRecomputeLocals?: boolean | undefined }
): MacroSiteRecord {
  const baselineAdults = site.adultPopulation ?? Math.max(20, site.population);
  const category =
    (site.settlementCategoryId !== undefined ? context.settlementCategories?.[site.settlementCategoryId] : undefined) ??
    selectSettlementCategoryForPopulation(
      context.settlementCategories,
      baselineAdults,
      site.archetype,
      context.defaultSettlementCategoryId
    );
  const profile = selectDemographicProfileForSite(
    context.demographicProfiles,
    rngFn,
    site.demographicProfileId ?? context.defaultDemographicProfileId,
    site.archetype
  );

  const cohorts =
    site.cohorts && site.cohorts.length > 0
      ? rescaleCohortsToTarget(site.cohorts, Math.max(1, site.population), context)
      : seedSiteCohorts(baselineAdults, category, profile, context);

  const { totalPopulation, adultPopulation } =
    cohorts.length > 0
      ? summarizeCohortsPopulation(cohorts, context)
      : { totalPopulation: site.population, adultPopulation: baselineAdults };

  const highestLevelLocals =
    site.highestLevelLocals && site.highestLevelLocals.length > 0 && options?.forceRecomputeLocals !== true
      ? site.highestLevelLocals
      : rollHighestLevelLocals(category, profile, rngFn);

  const dmgGarrison = category
    ? Math.max(site.garrison, Math.round(adultPopulation * category.garrisonRatio))
    : site.garrison;

  return {
    ...site,
    population: totalPopulation,
    adultPopulation,
    garrison: dmgGarrison,
    ...(category !== undefined ? { settlementCategoryId: category.id } : {}),
    ...(profile !== undefined ? { demographicProfileId: profile.id } : {}),
    ...(cohorts.length > 0 ? { cohorts } : {}),
    ...(highestLevelLocals.length > 0 ? { highestLevelLocals } : {})
  };
}

function rescaleCohortsToTarget(
  cohorts: ReadonlyArray<UrbanPopulationCohort>,
  targetTotal: number,
  context: Readonly<MacroSimCampaignContext>
): ReadonlyArray<UrbanPopulationCohort> {
  const currentTotal = cohorts.reduce((sum, c) => sum + c.count + c.promotedIndices.length, 0);
  if (currentTotal === targetTotal || currentTotal <= 0) return cohorts;
  const promotedTotal = cohorts.reduce((sum, c) => sum + c.promotedIndices.length, 0);
  const targetUnpromoted = Math.max(0, targetTotal - promotedTotal);
  const currentUnpromoted = cohorts.reduce((sum, c) => sum + c.count, 0);
  if (currentUnpromoted <= 0) return cohorts;

  const factor = targetUnpromoted / currentUnpromoted;
  const scaled = cohorts.map((c) => ({ ...c, count: Math.max(0, Math.floor(c.count * factor)) }));
  let diff = targetUnpromoted - scaled.reduce((s, c) => s + c.count, 0);
  let idx = 0;
  while (diff > 0 && scaled.length > 0) {
    const cur = scaled[idx % scaled.length]!;
    scaled[idx % scaled.length] = { ...cur, count: cur.count + 1 };
    diff -= 1;
    idx += 1;
  }
  void context;
  return scaled.filter((c) => c.count > 0 || c.promotedIndices.length > 0);
}

/** Applies Ring-2 demographic births, fractional stage aging, and terminal mortality for one tick. */
export function advanceSiteCohortsForTick(
  site: MacroSiteRecord,
  season: MacroSeason,
  tickIntervalTurns: number,
  context: Readonly<MacroSimCampaignContext>,
  rngFn: () => number
): MacroSiteRecord {
  if (!site.cohorts || site.cohorts.length === 0) return site;
  if (site.status === 'ruined' || site.status === 'abandoned') return site;

  const secondsPerTurn = Math.max(1, context.secondsPerGlobalTurn ?? DEFAULT_MACRO_SECONDS_PER_TURN);
  const hoursPerDay = Math.max(1, context.hoursPerDay ?? DEFAULT_MACRO_HOURS_PER_DAY);
  const turnsPerDay = Math.max(1, Math.floor((hoursPerDay * MINUTES_PER_HOUR * SECONDS_PER_MINUTE) / secondsPerTurn));
  const elapsedDays = Math.max(0.01, Math.max(1, tickIntervalTurns) / turnsPerDay);
  const daysPerYear = DAYS_PER_SEASON * SEASONS_PER_YEAR;
  const yearFraction = elapsedDays / daysPerYear;

  const buckets = new Map<string, UrbanPopulationCohort>();
  for (const c of site.cohorts) {
    buckets.set(c.id, c);
  }

  const adjustBucket = (speciesId: string, stageId: string, occupationId: string, delta: number): void => {
    const id = `${speciesId}:${stageId}:${occupationId}`;
    const existing = buckets.get(id);
    const nextCount = Math.max(0, (existing?.count ?? 0) + delta);
    if (nextCount === 0 && (!existing || existing.promotedIndices.length === 0)) {
      buckets.delete(id);
      return;
    }
    buckets.set(id, {
      id,
      speciesId,
      stageId,
      occupationId,
      count: nextCount,
      promotedIndices: existing?.promotedIndices ?? []
    });
  };

  const profile =
    site.demographicProfileId !== undefined ? context.demographicProfiles?.[site.demographicProfileId] : undefined;
  const primaryOcc = profile
    ? (Object.entries(profile.occupationWeights).sort((a, b) => b[1] - a[1])[0]?.[0] ??
      COHORT_DEFAULT_ADULT_OCCUPATION_ID)
    : COHORT_DEFAULT_ADULT_OCCUPATION_ID;

  const foodFactor = Math.max(0.25, Math.min(1.5, site.foodStock / 60));
  const seasonFactor = season === 'winter' ? COHORT_WINTER_BIRTH_MULT : 1.0;

  // Snapshot iteration over existing cohorts so births/aging within same tick don't chain-double
  for (const cohort of site.cohorts) {
    if (cohort.count <= 0) continue;
    const summary = resolveStageSummary(context, cohort.speciesId);
    const stageIdx = summary.stages.findIndex((s) => s.stageId === cohort.stageId);
    const stageMeta = stageIdx >= 0 ? summary.stages[stageIdx]! : summary.stages[0]!;

    // 1. Births into species' initial stage
    if (stageMeta.canReproduce) {
      const expectedBirths = cohort.count * COHORT_ANNUAL_BIRTH_RATE * yearFraction * foodFactor * seasonFactor;
      const births = probabilisticRound(expectedBirths, rngFn);
      if (births > 0) {
        const newbornStage = summary.stages[0]!;
        const newbornOcc = newbornStage.isJuvenile ? COHORT_DEPENDENT_OCCUPATION_ID : primaryOcc;
        adjustBucket(cohort.speciesId, newbornStage.stageId, newbornOcc, births);
      }
    }

    // 2. Stage transitions or terminal natural mortality
    if (stageIdx >= 0 && stageIdx < summary.stages.length - 1) {
      const nextStage = summary.stages[stageIdx + 1]!;
      const durationDays = Math.max(1, stageMeta.durationDays);
      const aged = Math.min(cohort.count, probabilisticRound((cohort.count * elapsedDays) / durationDays, rngFn));
      if (aged > 0) {
        adjustBucket(cohort.speciesId, cohort.stageId, cohort.occupationId, -aged);
        const targetOcc =
          !nextStage.isJuvenile && cohort.occupationId === COHORT_DEPENDENT_OCCUPATION_ID
            ? primaryOcc
            : cohort.occupationId;
        adjustBucket(cohort.speciesId, nextStage.stageId, targetOcc, aged);
      }
    } else if (summary.mortalityEnabled) {
      const deaths = Math.min(
        cohort.count,
        probabilisticRound(cohort.count * COHORT_TERMINAL_MORTALITY_PER_YEAR * yearFraction, rngFn)
      );
      if (deaths > 0) {
        adjustBucket(cohort.speciesId, cohort.stageId, cohort.occupationId, -deaths);
      }
    }
  }

  const nextCohorts = Array.from(buckets.values()).filter((c) => c.count > 0 || c.promotedIndices.length > 0);
  const { totalPopulation, adultPopulation } = summarizeCohortsPopulation(nextCohorts, context);
  const nextCategory = selectSettlementCategoryForPopulation(
    context.settlementCategories,
    adultPopulation,
    site.archetype,
    site.settlementCategoryId ?? context.defaultSettlementCategoryId
  );

  return {
    ...site,
    cohorts: nextCohorts,
    population: totalPopulation,
    adultPopulation,
    ...(nextCategory !== undefined ? { settlementCategoryId: nextCategory.id } : {})
  };
}

/** Applies raid casualties proportionally across a site's cohorts and synchronizes scalar `population`. */
export function applyRaidCasualtiesToSite(
  site: MacroSiteRecord,
  context: Readonly<MacroSimCampaignContext>
): MacroSiteRecord {
  const nextPopTarget = Math.max(SITE_RAID_MIN_POP, Math.floor(site.population * SITE_RAID_POP_RATIO));
  if (!site.cohorts || site.cohorts.length === 0) {
    return {
      ...site,
      population: nextPopTarget
    };
  }
  const nextCohorts = rescaleCohortsToTarget(site.cohorts, nextPopTarget, context);
  const { totalPopulation, adultPopulation } = summarizeCohortsPopulation(nextCohorts, context);
  return {
    ...site,
    cohorts: nextCohorts,
    population: totalPopulation,
    adultPopulation
  };
}

/** Seeds regional `WildPopulationBucket` ecology records from continent biomes & `wildEcologyRules`. */
export function seedRegionalWildPopulations(
  continent: Readonly<MacroContinentGrid>,
  rules: ReadonlyArray<WildEcologyRule> | undefined
): ReadonlyArray<WildPopulationBucket> {
  if (!rules || rules.length === 0) return [];

  const sectorBiomeCounts = new Map<string, Map<MacroBiomeKind, number>>();
  for (const cell of continent.cells) {
    if (cell.biome === 'ocean') continue;
    const rx = Math.floor(cell.x / WILD_REGION_SECTOR_SIZE_CELLS);
    const ry = Math.floor(cell.y / WILD_REGION_SECTOR_SIZE_CELLS);
    const regionId = `reg_${rx}_${ry}`;
    let counts = sectorBiomeCounts.get(regionId);
    if (!counts) {
      counts = new Map<MacroBiomeKind, number>();
      sectorBiomeCounts.set(regionId, counts);
    }
    counts.set(cell.biome, (counts.get(cell.biome) ?? 0) + 1);
  }

  const buckets: WildPopulationBucket[] = [];
  for (const [regionId, counts] of sectorBiomeCounts.entries()) {
    let dominantBiome: MacroBiomeKind = 'plains';
    let bestCount = -1;
    for (const [biome, c] of counts.entries()) {
      if (c > bestCount) {
        bestCount = c;
        dominantBiome = biome;
      }
    }

    for (const rule of rules) {
      if (!rule.biomes.includes(dominantBiome)) continue;
      const cap = Math.max(1, rule.baseCarryingCapacity);
      const count = Math.max(0, Math.min(cap, Math.round(cap * rule.initialFillRatio)));
      buckets.push({
        regionId,
        biome: dominantBiome,
        speciesId: rule.speciesId,
        trophicRole: rule.trophicRole,
        count,
        carryingCapacity: cap,
        naturalGrowthRate: rule.naturalGrowthRate,
        predationRate: rule.predationRate,
        preySpeciesIds: rule.preySpeciesIds,
        minRecoveryFloor: rule.minRecoveryFloor
      });
    }
  }

  return buckets;
}

/** Advances regional wildlife predator-prey dynamics safely within `[0, carryingCapacity]` bounds. */
export function advanceWildPopulationsForTick(
  buckets: ReadonlyArray<WildPopulationBucket> | undefined,
  sites: Readonly<Record<string, MacroSiteRecord>>,
  season: MacroSeason,
  rngFn: () => number
): ReadonlyArray<WildPopulationBucket> | undefined {
  if (!buckets || buckets.length === 0) return buckets;

  // Compute intact settlement population pressure per region sector
  const sectorPop = new Map<string, number>();
  for (const site of Object.values(sites)) {
    if (site.status === 'ruined' || site.status === 'abandoned') continue;
    const rx = Math.floor(site.x / WILD_REGION_SECTOR_SIZE_CELLS);
    const ry = Math.floor(site.y / WILD_REGION_SECTOR_SIZE_CELLS);
    const regionId = `reg_${rx}_${ry}`;
    sectorPop.set(regionId, (sectorPop.get(regionId) ?? 0) + site.population);
  }

  const byRegion = new Map<string, WildPopulationBucket[]>();
  for (const b of buckets) {
    const arr = byRegion.get(b.regionId) ?? [];
    arr.push(b);
    byRegion.set(b.regionId, arr);
  }

  const seasonGrowthMult = season === 'winter' ? 0.55 : season === 'spring' ? 1.2 : 1.0;
  const nextBuckets: WildPopulationBucket[] = [];

  for (const [regionId, regionList] of byRegion.entries()) {
    const settlementPop = sectorPop.get(regionId) ?? 0;
    const settlementPenalty = Math.min(0.45, settlementPop / 10000);

    for (const b of regionList) {
      const cap = Math.max(1, Math.floor(b.carryingCapacity * (1 - settlementPenalty)));
      let nextCount = b.count;

      if (b.trophicRole === 'prey' || b.preySpeciesIds.length === 0) {
        const predatorSum = regionList
          .filter((other) => other.trophicRole === 'predator' && other.preySpeciesIds.includes(b.speciesId))
          .reduce((s, p) => s + p.count, 0);
        const logisticDelta = b.naturalGrowthRate * seasonGrowthMult * b.count * (1 - b.count / cap);
        const predationLoss = predatorSum * b.predationRate * (b.count / Math.max(1, cap));
        nextCount = b.count + probabilisticRound(logisticDelta, rngFn) - probabilisticRound(predationLoss, rngFn);
      } else {
        const preyList = regionList.filter((other) => b.preySpeciesIds.includes(other.speciesId));
        const preyCountSum = preyList.reduce((s, p) => s + p.count, 0);
        const preyCapSum = Math.max(
          1,
          preyList.reduce((s, p) => s + p.carryingCapacity, 0)
        );
        const preyRatio = preyCountSum / preyCapSum;
        const deltaFloat =
          preyRatio >= 0.25
            ? b.count * WILD_PREDATOR_GROWTH_SCALE * preyRatio * (1 - b.count / cap)
            : -b.count * WILD_PREDATOR_STARVATION_RATE;
        const step = deltaFloat >= 0 ? probabilisticRound(deltaFloat, rngFn) : -probabilisticRound(-deltaFloat, rngFn);
        nextCount = b.count + step;
      }

      if (nextCount <= 0 && b.minRecoveryFloor > 0 && rngFn() < WILD_RECOVERY_IMMIGRATION_CHANCE) {
        nextCount = Math.min(b.minRecoveryFloor, 1);
      }

      nextBuckets.push({
        ...b,
        count: Math.max(0, Math.min(b.carryingCapacity, Math.floor(nextCount)))
      });
    }
  }

  return nextBuckets;
}
