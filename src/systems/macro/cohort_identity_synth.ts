import { DEFAULT_GENDER_CATALOG } from '../../constants/lifecycle.constants.ts';
import {
  COHORT_DEFAULT_FACET_KEYS,
  COHORT_DEFAULT_GENDER_IDS,
  COHORT_DEFAULT_INITIAL_AGE_DAYS,
  COHORT_DEFAULT_VALUE_KEYS,
  COHORT_FACET_DEFAULT_MAX,
  COHORT_FACET_DEFAULT_MIN,
  COHORT_FALLBACK_FIRST_PREFIX,
  COHORT_FALLBACK_FIRST_SUFFIX,
  COHORT_FALLBACK_LAST_PREFIX,
  COHORT_FALLBACK_LAST_SUFFIX,
  COHORT_NAME_PREFIXES,
  COHORT_NAME_SUFFIXES,
  COHORT_SEED_FNV_OFFSET,
  COHORT_SEED_FNV_PRIME,
  COHORT_SEED_INDEX_SALT,
  COHORT_TERMINAL_STAGE_EXTRA_YEARS,
  COHORT_TITLE_ROLL_CHANCE,
  COHORT_VALUE_OFFSET,
  COHORT_VALUE_SPAN
} from '../../constants/macro_world.constants.ts';
import { createDefaultMemoryComponent } from '../../core/ecs/ecs_display.ts';
import type { CampaignData, EntityTemplate } from '../../types/campaign.types.ts';
import { ComponentType, type IdentityComponent, type MemoryComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { WeightedGenderEntry } from '../../types/lifecycle.types.ts';
import type { DemotedIndividualDelta, MacroSiteRecord, UrbanPopulationCohort } from '../../types/macro_world.types.ts';
import type { ChunkedWorldGrid } from '../../types/world-chunk.types.ts';
import { computeStageMinAgeDays, getAgingDaysPerYear, resolveLifeStageTable } from '../lifecycle/age_stage.system.ts';
import { resolveMergedDemographicProfilesForCampaign } from './settlement_registry.ts';

/**
 * Checks whether an `EntityTemplate` is a valid non-player actor template usable for cohort promotion.
 */
export function isUsableCohortActorTemplate(tpl: EntityTemplate | undefined): tpl is EntityTemplate {
  return tpl !== undefined && tpl.isActor === true && tpl.id !== 'player';
}

/**
 * Computes a deterministic non-zero 32-bit FNV-1a seed hash for a `(cohortId, memberIndex)` pair.
 */
export function computeCohortSeedHash(cohortId: string, memberIndex: number): number {
  let h = COHORT_SEED_FNV_OFFSET;
  for (let i = 0; i < cohortId.length; i++) {
    h ^= cohortId.charCodeAt(i);
    h = Math.imul(h, COHORT_SEED_FNV_PRIME);
  }
  h ^= Math.imul((memberIndex + 1) | 0, COHORT_SEED_INDEX_SALT);
  h = Math.imul(h, COHORT_SEED_FNV_PRIME);
  return h >>> 0 || 1;
}

/**
 * Resolves the best `EntityTemplate` ID for promoting a resident from `cohort` using declarative
 * demographic profile mappings (`cohortTemplateByOccupation` -> `fallbackTemplateId` -> occupation/faction match).
 */
export function resolveCohortTemplateId(
  campaign: Readonly<CampaignData>,
  site: Readonly<MacroSiteRecord>,
  cohort: Readonly<UrbanPopulationCohort>
): string | undefined {
  const profiles = resolveMergedDemographicProfilesForCampaign(campaign);
  const profileId = site.demographicProfileId ?? campaign.rules.macroWorld?.defaultDemographicProfileId;
  const profile = profileId !== undefined ? profiles[profileId] : undefined;

  const mappedId = profile?.cohortTemplateByOccupation?.[cohort.occupationId];
  if (mappedId !== undefined && isUsableCohortActorTemplate(campaign.entities[mappedId])) {
    return mappedId;
  }

  const fallbackId = profile?.fallbackTemplateId;
  if (fallbackId !== undefined && isUsableCohortActorTemplate(campaign.entities[fallbackId])) {
    return fallbackId;
  }

  const actorTemplates = Object.values(campaign.entities)
    .filter((tpl) => isUsableCohortActorTemplate(tpl))
    .sort((a, b) => a.id.localeCompare(b.id));

  const occFactionMatch = actorTemplates.find(
    (tpl) => tpl.occupationId === cohort.occupationId && tpl.faction === site.factionId
  );
  if (occFactionMatch) return occFactionMatch.id;

  const occAnyMatch = actorTemplates.find((tpl) => tpl.occupationId === cohort.occupationId);
  if (occAnyMatch) return occAnyMatch.id;

  const factionNonHostile = actorTemplates.find((tpl) => tpl.faction === site.factionId && tpl.attitude !== 'hostile');
  if (factionNonHostile) return factionNonHostile.id;

  const anyNonHostile = actorTemplates.find((tpl) => tpl.attitude !== 'hostile');
  return anyNonHostile?.id;
}

function pickFromArray<T>(items: ReadonlyArray<T>, rngFn: () => number): T | undefined {
  if (items.length === 0) return undefined;
  return items[Math.floor(rngFn() * items.length) % items.length];
}

/**
 * Synthesizes a deterministic `IdentityComponent` for a promoted cohort resident (or restores `storedDelta`).
 */
export function synthesizeDeterministicIdentity(
  campaign: Readonly<CampaignData>,
  template: Readonly<EntityTemplate>,
  rngFn: () => number,
  storedDelta: Readonly<DemotedIndividualDelta> | undefined
): IdentityComponent {
  if (storedDelta) {
    return {
      type: ComponentType.Identity,
      name: storedDelta.name,
      ...(storedDelta.title !== undefined ? { title: storedDelta.title } : {}),
      mannerisms: []
    };
  }

  const idTable = campaign.identityGeneration[template.id] ?? campaign.identityGeneration[`${template.id}_identity`];
  const firstNames = idTable?.firstNames;
  const lastNames = idTable?.lastNames;
  const titles = idTable?.titles;
  const mannerisms = idTable?.mannerisms;

  const firstName =
    (firstNames && firstNames.length > 0 ? pickFromArray(firstNames, rngFn) : undefined) ??
    `${pickFromArray(COHORT_NAME_PREFIXES, rngFn) ?? COHORT_FALLBACK_FIRST_PREFIX}${
      pickFromArray(COHORT_NAME_SUFFIXES, rngFn) ?? COHORT_FALLBACK_FIRST_SUFFIX
    }`;
  const lastName =
    (lastNames && lastNames.length > 0 ? pickFromArray(lastNames, rngFn) : undefined) ??
    `${pickFromArray(COHORT_NAME_PREFIXES, rngFn) ?? COHORT_FALLBACK_LAST_PREFIX}${
      pickFromArray(COHORT_NAME_SUFFIXES, rngFn) ?? COHORT_FALLBACK_LAST_SUFFIX
    }`;
  const title =
    titles && titles.length > 0 && rngFn() < COHORT_TITLE_ROLL_CHANCE ? pickFromArray(titles, rngFn) : undefined;
  const mannerism = mannerisms && mannerisms.length > 0 ? pickFromArray(mannerisms, rngFn) : undefined;

  const composedName = `${firstName} ${lastName}`.trim() || template.name;
  return {
    type: ComponentType.Identity,
    name: composedName,
    ...(title !== undefined ? { title } : {}),
    mannerisms: mannerism !== undefined ? [mannerism] : []
  };
}

/**
 * Synthesizes deterministic personality `facets` and cultural `values` on a promoted resident's `MemoryComponent`.
 */
export function synthesizeDeterministicMemory(
  state: Readonly<GameState>,
  existing: MemoryComponent | undefined,
  rngFn: () => number
): MemoryComponent {
  const base = existing ?? createDefaultMemoryComponent();
  const firstTableKey = Object.keys(state.campaign.personalityGeneration).sort()[0];
  const table = firstTableKey ? state.campaign.personalityGeneration[firstTableKey] : undefined;

  const facetKeys = table && table.facets.length > 0 ? table.facets : COHORT_DEFAULT_FACET_KEYS;
  const facets: Record<string, number> = {};
  const facetSpan = Math.max(1, COHORT_FACET_DEFAULT_MAX - COHORT_FACET_DEFAULT_MIN + 1);
  for (const key of facetKeys) {
    facets[key] = COHORT_FACET_DEFAULT_MIN + Math.floor(rngFn() * facetSpan);
  }

  const valueKeys = table && table.values.length > 0 ? table.values : COHORT_DEFAULT_VALUE_KEYS;
  const values: Record<string, number> = {};
  for (const key of valueKeys) {
    values[key] = COHORT_VALUE_OFFSET + Math.floor(rngFn() * COHORT_VALUE_SPAN);
  }

  return {
    ...base,
    facets,
    values
  };
}

/**
 * Deterministically picks a gender ID from `tableGenderDist`, `campaign.genders`, or `DEFAULT_GENDER_CATALOG`.
 */
export function pickDeterministicGenderId(
  state: Readonly<GameState>,
  tableGenderDist: ReadonlyArray<WeightedGenderEntry> | undefined,
  rngFn: () => number
): string {
  const dist: ReadonlyArray<WeightedGenderEntry> =
    tableGenderDist && tableGenderDist.length > 0
      ? tableGenderDist
      : Object.keys(state.campaign.genders).length > 0
        ? Object.values(state.campaign.genders)
            .sort((a, b) => a.id.localeCompare(b.id))
            .map((g) => ({ genderId: g.id, weight: 1 }))
        : Object.values(DEFAULT_GENDER_CATALOG).length > 0
          ? Object.values(DEFAULT_GENDER_CATALOG)
              .sort((a, b) => a.id.localeCompare(b.id))
              .map((g) => ({ genderId: g.id, weight: 1 }))
          : COHORT_DEFAULT_GENDER_IDS.map((genderId) => ({ genderId, weight: 1 }));

  let totalWeight = 0;
  for (const entry of dist) totalWeight += Math.max(0, entry.weight);
  if (totalWeight <= 0) return dist[0]?.genderId ?? COHORT_DEFAULT_GENDER_IDS[0]!;

  let roll = rngFn() * totalWeight;
  for (const entry of dist) {
    roll -= Math.max(0, entry.weight);
    if (roll <= 0) return entry.genderId;
  }
  return dist[dist.length - 1]!.genderId;
}

/**
 * Computes a Turn-0-anchored initial biological age in days within `[minStageAgeDays, maxStageAgeDays]`.
 */
export function computeAnchoredInitialAgeDays(
  state: Readonly<GameState>,
  speciesId: string,
  stageId: string,
  rngFn: () => number
): number {
  const daysPerYear = getAgingDaysPerYear(state);
  const table = resolveLifeStageTable(state, speciesId);
  if (!table || table.stages.length === 0) {
    return COHORT_DEFAULT_INITIAL_AGE_DAYS;
  }

  const sorted = [...table.stages].sort(
    (a, b) => computeStageMinAgeDays(a, daysPerYear) - computeStageMinAgeDays(b, daysPerYear)
  );
  const idx = sorted.findIndex((s) => s.stageId === stageId);
  const targetStage = idx >= 0 ? sorted[idx]! : sorted[0]!;
  const minDays = computeStageMinAgeDays(targetStage, daysPerYear);
  const nextStage = idx >= 0 && idx + 1 < sorted.length ? sorted[idx + 1] : undefined;
  const maxDays =
    nextStage !== undefined
      ? Math.max(minDays, computeStageMinAgeDays(nextStage, daysPerYear) - 1)
      : minDays + Math.max(1, daysPerYear * COHORT_TERMINAL_STAGE_EXTRA_YEARS);

  return Math.round(minDays + rngFn() * Math.max(0, maxDays - minDays));
}

/**
 * Selects the lowest unused `memberIndex` for `cohort` across both `promotedIndices` and `siteDeltas`.
 */
export function selectNextMemberIndex(
  cohort: Readonly<UrbanPopulationCohort>,
  siteDeltas: ReadonlyArray<DemotedIndividualDelta>
): number {
  const used = new Set<number>(cohort.promotedIndices);
  for (const delta of siteDeltas) {
    if (delta.cohortId === cohort.id) {
      used.add(delta.memberIndex);
    }
  }
  let candidate = 0;
  while (used.has(candidate)) {
    candidate += 1;
  }
  return candidate;
}

function isEntityInDormantChunkGrid(grid: Readonly<ChunkedWorldGrid> | undefined, entityId: EntityId): boolean {
  if (!grid) return false;
  for (const records of Object.values(grid.evictedChunkEntities)) {
    for (const rec of records) {
      if (rec.entityId === entityId) return true;
    }
  }
  return false;
}

/**
 * Checks whether a target `EntityId` exists anywhere in active, persistent, inactive finite area,
 * or dormant chunk storage so cross-area social edges restore consistently on re-promotion.
 */
export function isReachableSocialTargetEntity(state: Readonly<GameState>, entityId: EntityId): boolean {
  if (state.components.has(entityId) || state.persistentEntities.has(entityId)) {
    return true;
  }
  if (isEntityInDormantChunkGrid(state.map.chunkGrid, entityId)) {
    return true;
  }
  for (const areaData of state.areas.values()) {
    if (areaData.components.has(entityId)) return true;
    if (isEntityInDormantChunkGrid(areaData.map.chunkGrid, entityId)) return true;
  }
  return false;
}
