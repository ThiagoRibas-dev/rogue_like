import { addComponent, createEntity, getComponent } from '../../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../../core/ecs/ecs_spatial.ts';
import { updateControllerLink } from '../../systems/companion_commands.system.ts';
import { addMessage, MessageLogCategory } from '../../systems/message.system.ts';
import { evaluateTileTraversal } from '../../systems/movement_displacement.ts';
import { buildAnatomyEquipmentSlots } from '../../systems/inventory.system.ts';
import type { AnatomyBodyPlan } from '../../systems/inventory/equipment_slots.ts';
import { getEffectiveWorldClockConfig, readWorldClock } from '../../systems/world_clock.system.ts';
import type { AnimalGeneralPurposeId, CommandTrickId, MountSaddleKind } from '../../types/command_authority.types.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FighterComponent,
  type PositionComponent,
  type TagsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { getTileDefAt, isInMapBounds } from '../../map/map_accessor.ts';
import { hydrateArchetypeData } from './archetype_resolver.ts';
import { resolveLeadershipCohortAndFollowers } from './command_authority.ts';
import { DND35E_COMMAND_AUTHORITY_MATRIX, STARTER_CLASS_COMPANION_TRICKS } from './constants/leadership.constants.ts';
import { evaluateDnD35ActorStatDAG } from './modifiers/dag_resolver.ts';
import { aggregateProgressionChassis } from './progression.ts';
import { getDnD35EntityData, getDnD35Race, resolveDnD35eRulesetOptions, setDnD35EntityData } from './srd_registry.ts';
import { applyCreatureTemplate } from './templates.ts';
import type { AbilityScoresRecord, DnD35CompanionEntry, DnD35EntityData } from './types/dnd35e.types.ts';
import rawFamiliarsJson from '../../../public/data/rulesets/dnd35e/familiars.json';
import { applyStatusEffect } from '../../systems/status-effect.system.ts';
import {
  getDnD35SystemContent,
  type DnD35FamiliarsRegistryData,
  type DnD35RaceDefinition,
  type DnD35SystemContent
} from './types/dnd35e_system.types.ts';
import type { DnD35SummonLadderDescriptor } from './types/system/effect_system.types.ts';

const FALLBACK_FAMILIARS_REGISTRY = rawFamiliarsJson as unknown as DnD35FamiliarsRegistryData;

/** Standard Leadership maximum cohort ECL offset below master character level (`masterLevel - 2`). */
const LEADERSHIP_COHORT_MAX_ECL_OFFSET = 2;

/**
 * Evaluates Leadership / Dragon Cohort ECL eligibility for pairing `cohortData` with `masterData`.
 * Applies any declarative `featDef.cohortEclReduction` (e.g., *Dragon Cohort* `-3` for Dragon cohorts).
 */
export function evaluateCohortEligibilityForMaster(
  masterData: DnD35EntityData,
  cohortData: DnD35EntityData,
  sysContent?: DnD35SystemContent | null
): {
  readonly eligible: boolean;
  readonly rawCohortEcl: number;
  readonly effectiveCohortEcl: number;
  readonly maxAllowedCohortEcl: number;
  readonly eclReductionApplied: number;
  readonly maxActiveCohorts: number;
  readonly hasCohortGrant: boolean;
} {
  const masterChassis = aggregateProgressionChassis(masterData.tracks, 0, masterData.levelAdjustment ?? 0);
  const cohortChassis = aggregateProgressionChassis(cohortData.tracks, 0, cohortData.levelAdjustment ?? 0);
  const rawCohortEcl = cohortChassis.ecl;

  let hasCohortGrant = false;
  let maxCohortEclOffset = LEADERSHIP_COHORT_MAX_ECL_OFFSET;
  let maxActiveCohorts = 1;
  let eclReductionApplied = 0;
  let allowedCreatureTypes: ReadonlyArray<string> | undefined;

  if (sysContent?.feats) {
    for (const rawFeatId of masterData.feats ?? []) {
      const fDef = sysContent.feats[rawFeatId] ?? sysContent.feats[rawFeatId.split(':')[0] ?? rawFeatId];
      if (!fDef) continue;
      if (fDef.ruleOverrides?.some((r) => r.ruleKey === 'leadership_cohort')) {
        hasCohortGrant = true;
      }
      if (fDef.cohortGrantProfile) {
        hasCohortGrant = true;
        maxCohortEclOffset = Math.min(maxCohortEclOffset, fDef.cohortGrantProfile.maxCohortEclBelowMaster);
        maxActiveCohorts = Math.max(maxActiveCohorts, fDef.cohortGrantProfile.maxActiveCohorts);
        if (fDef.cohortGrantProfile.eclReductionForAllowedTypes > 0) {
          eclReductionApplied = Math.max(eclReductionApplied, fDef.cohortGrantProfile.eclReductionForAllowedTypes);
        }
        if (fDef.cohortGrantProfile.allowedCreatureTypes !== undefined) {
          allowedCreatureTypes = fDef.cohortGrantProfile.allowedCreatureTypes;
        }
      }
      if (fDef.cohortEclReduction !== undefined) {
        hasCohortGrant = true;
        if (cohortData.creatureType === 'dragon') {
          eclReductionApplied = Math.max(eclReductionApplied, fDef.cohortEclReduction);
        }
      }
    }
  }

  if (sysContent?.classes) {
    for (const track of masterData.tracks) {
      const classDef = sysContent.classes[track.trackId];
      if (!classDef || track.levels <= 0) continue;
      for (const cfId of masterData.activeClassFeatures ?? []) {
        const detail = classDef.featureDetails[cfId];
        if (!detail) continue;
        if (detail.ruleOverrides?.some((r) => r.ruleKey === 'leadership_cohort')) {
          hasCohortGrant = true;
        }
        if (detail.cohortGrantProfile) {
          hasCohortGrant = true;
          maxCohortEclOffset = Math.min(maxCohortEclOffset, detail.cohortGrantProfile.maxCohortEclBelowMaster);
          maxActiveCohorts = Math.max(maxActiveCohorts, detail.cohortGrantProfile.maxActiveCohorts);
          if (detail.cohortGrantProfile.eclReductionForAllowedTypes > 0) {
            eclReductionApplied = Math.max(eclReductionApplied, detail.cohortGrantProfile.eclReductionForAllowedTypes);
          }
          if (detail.cohortGrantProfile.allowedCreatureTypes !== undefined) {
            allowedCreatureTypes = detail.cohortGrantProfile.allowedCreatureTypes;
          }
        }
      }
    }
  }

  const maxAllowedCohortEcl = Math.max(1, masterChassis.ecl - maxCohortEclOffset);
  const effectiveCohortEcl = Math.max(1, rawCohortEcl - eclReductionApplied);
  const matchesAllowedType =
    allowedCreatureTypes === undefined ||
    (cohortData.creatureType !== undefined && allowedCreatureTypes.includes(cohortData.creatureType));
  const currentActiveCohorts = (masterData.companions ?? []).filter((c) => c.tags.includes('cohort')).length;
  const withinCap = currentActiveCohorts < maxActiveCohorts;

  return {
    eligible: hasCohortGrant && matchesAllowedType && withinCap && effectiveCohortEcl <= maxAllowedCohortEcl,
    rawCohortEcl,
    effectiveCohortEcl,
    maxAllowedCohortEcl,
    eclReductionApplied,
    maxActiveCohorts,
    hasCohortGrant
  };
}

/**
 * Links an autonomously leveled Cohort actor entity (`cohortEntityId`) onto `masterEntityId`
 * via `ControllerLinkComponent` (`tags: ['cohort']`) and `masterData.companions`, returning eligibility details
 * (`cartridge:leadership-cohort-binding-enforcement`).
 */
export function bindCohortEntityToMaster(
  state: GameState,
  masterEntityId: EntityId,
  cohortEntityId: EntityId,
  options?: { readonly id?: string | undefined; readonly name?: string | undefined }
): { readonly state: GameState; readonly eligible: boolean; readonly effectiveCohortEcl: number } {
  const sysContent = getDnD35SystemContent(state.campaign);
  const masterData = getDnD35EntityData(state, masterEntityId);
  const cohortData = getDnD35EntityData(state, cohortEntityId);
  const evalRes = evaluateCohortEligibilityForMaster(masterData, cohortData, sysContent);
  if (!evalRes.eligible) {
    return { state, eligible: false, effectiveCohortEcl: evalRes.effectiveCohortEcl };
  }

  let nextState = updateControllerLink(state, cohortEntityId, {
    controllerEntityId: masterEntityId,
    role: 'companion',
    tags: ['cohort'],
    shareInitiative: true,
    stance: 'defensive'
  });
  if (!getComponent(nextState, cohortEntityId, ComponentType.AI)) {
    nextState = addComponent(nextState, cohortEntityId, {
      type: ComponentType.AI,
      profileId: COMPANION_DEFAULT_AI_PROFILE_ID
    });
  }
  const cohortId = options?.id ?? `cohort_${cohortEntityId}`;
  const prevCompanions = masterData.companions ?? [];
  const nextEntry: DnD35CompanionEntry = {
    id: cohortId,
    raceId: cohortData.raceId ?? 'human',
    ...(options?.name !== undefined ? { name: options.name } : {}),
    tags: ['cohort'],
    entityId: cohortEntityId,
    effectiveCohortEcl: evalRes.effectiveCohortEcl
  };
  const updatedCompanions = prevCompanions.some((c) => c.entityId === cohortEntityId || c.id === cohortId)
    ? prevCompanions.map((c) => (c.entityId === cohortEntityId || c.id === cohortId ? nextEntry : c))
    : [...prevCompanions, nextEntry];

  nextState = setDnD35EntityData(nextState, masterEntityId, {
    ...masterData,
    companions: updatedCompanions
  });
  return { state: nextState, eligible: true, effectiveCohortEcl: evalRes.effectiveCohortEcl };
}

/**
 * Links a Level 1–6 Follower actor entity (`followerEntityId`) onto `masterEntityId`
 * after verifying the leader has the `Leadership` feat and available DMG p. 106 Follower capacity
 * at the follower's character level (`1..6`).
 */
export function bindFollowerEntityToMaster(
  state: GameState,
  masterEntityId: EntityId,
  followerEntityId: EntityId,
  options?: { readonly role?: 'resident' | 'companion' | 'retainer' | undefined }
): {
  readonly state: GameState;
  readonly eligible: boolean;
  readonly followerLevel: number;
  readonly remainingSlotsAtLevel: number;
} {
  const leadership = resolveLeadershipCohortAndFollowers(state, masterEntityId);
  const followerData = getDnD35EntityData(state, followerEntityId);
  const followerFighter = getComponent(state, followerEntityId, ComponentType.Fighter) as FighterComponent | undefined;
  const rawLevel = Math.max(
    1,
    aggregateProgressionChassis(followerData.tracks, 0, followerData.levelAdjustment ?? 0).totalHD ||
      (followerFighter?.level ?? 1)
  );
  if (!leadership.breakdown.hasLeadershipFeat || rawLevel < 1 || rawLevel > 6) {
    return {
      state,
      eligible: false,
      followerLevel: rawLevel,
      remainingSlotsAtLevel: 0
    };
  }
  const slotCap = leadership.followerCapsByLevel.find((f) => f.level === rawLevel);
  const maxCount = slotCap?.maxCount ?? 0;
  const activeCount = slotCap?.activeCount ?? 0;
  if (activeCount >= maxCount) {
    return {
      state,
      eligible: false,
      followerLevel: rawLevel,
      remainingSlotsAtLevel: 0
    };
  }

  let nextState = updateControllerLink(state, followerEntityId, {
    controllerEntityId: masterEntityId,
    role: options?.role ?? 'resident',
    tags: ['follower', 'leadership:follower'],
    shareInitiative: false,
    stance: 'defensive'
  });
  if (!getComponent(nextState, followerEntityId, ComponentType.AI)) {
    nextState = addComponent(nextState, followerEntityId, {
      type: ComponentType.AI,
      profileId: COMPANION_DEFAULT_AI_PROFILE_ID
    });
  }
  return {
    state: nextState,
    eligible: true,
    followerLevel: rawLevel,
    remainingSlotsAtLevel: Math.max(0, maxCount - (activeCount + 1))
  };
}

/**
 * Links a tamed wild beast or purchased domestic animal/mount onto `masterEntityId`
 * (distinct from Druid/Ranger class-feature `animal_companion` entities: 0 bonus tricks,
 * no `+4` Link bonus, Move-action Handle / Full-Round Push, and only knows its explicitly trained tricks/purpose).
 */
export function bindTamedOrPurchasedBeastToMaster(
  state: GameState,
  masterEntityId: EntityId,
  beastEntityId: EntityId,
  options?: {
    readonly isPurchasedDomestic?: boolean | undefined;
    readonly generalPurpose?: AnimalGeneralPurposeId | undefined;
    readonly initialTricks?: ReadonlyArray<CommandTrickId> | undefined;
    readonly isMount?: boolean | undefined;
    readonly saddleKind?: MountSaddleKind | undefined;
  }
): GameState {
  const pkg =
    options?.generalPurpose !== undefined
      ? DND35E_COMMAND_AUTHORITY_MATRIX.generalPurposes[options.generalPurpose]
      : undefined;
  const trainedTricks = Array.from(new Set([...(pkg?.trickIds ?? []), ...(options?.initialTricks ?? [])]));
  const baseTags: string[] = options?.isPurchasedDomestic
    ? ['purchased_beast', 'domestic_beast']
    : ['tamed_beast', 'domestic_beast'];
  if (options?.isMount === true || pkg?.grantsWarTrainedMount === true || options?.generalPurpose === 'riding') {
    baseTags.push('mount');
  }
  if (pkg?.grantsWarTrainedMount === true) {
    baseTags.push('war_trained');
  }

  let nextState = updateControllerLink(state, beastEntityId, {
    controllerEntityId: masterEntityId,
    role: 'companion',
    tags: Array.from(new Set(baseTags)),
    shareInitiative: true,
    stance: 'defensive',
    trainedTricks,
    ...(options?.generalPurpose !== undefined ? { generalPurpose: options.generalPurpose } : {}),
    ...(options?.saddleKind !== undefined ? { mountSaddleKind: options.saddleKind } : {})
  });
  if (!getComponent(nextState, beastEntityId, ComponentType.AI)) {
    nextState = addComponent(nextState, beastEntityId, {
      type: ComponentType.AI,
      profileId: COMPANION_DEFAULT_AI_PROFILE_ID
    });
  }
  return nextState;
}

/** Initial and incremental bonus for Ranger Favored Enemy (`+2`). */
export const FAVORED_ENEMY_BONUS_STEP = 2;

/** Effective level interval for animal companion progression tiers (`3`). */
const COMPANION_PROGRESSION_LEVEL_DIVISOR = 3;

/** Bonus HD and Natural Armor gained per animal companion progression tier (`2`). */
const COMPANION_BONUS_HD_PER_TIER = 2;

/** Effective companion levels unlocking Evasion, Devotion, Multiattack, and Improved Evasion. */
const COMPANION_EVASION_LEVEL = 3;
const COMPANION_DEVOTION_LEVEL = 6;
const COMPANION_MULTIATTACK_LEVEL = 9;
const COMPANION_IMPROVED_EVASION_LEVEL = 15;
const FAMILIAR_TOUCH_SPELL_LEVEL = 3;
const FAMILIAR_SPEAK_MASTER_LEVEL = 5;
const FAMILIAR_SPEAK_KIND_LEVEL = 7;

/** Base Intelligence score for a 1st-level Arcane Familiar (`6`). */
const FAMILIAR_BASE_INT = 6;

const COMPANION_DEFAULT_AI_PROFILE_ID = 'companion_default';
const COMPANION_INVENTORY_BASE_CAPACITY = 10;
const ADJACENT_SPAWN_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1]
];

function makeAbilityEntry(base: number): AbilityScoresRecord['str'] {
  return { base, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 };
}

/**
 * Calculates animal companion progression tier by effective class level (PHB p. 36).
 *
 * @param effectiveLevel Effective druid level (`druid_level + floor(ranger_level / 2)`).
 * @returns Bonus HD, natural armor bonus, STR/DEX bonus, bonus tricks, and special abilities.
 */
export function computeAnimalCompanionAdvancement(effectiveLevel: number): {
  readonly bonusHd: number;
  readonly naturalArmorBonus: number;
  readonly strDexBonus: number;
  readonly bonusTricks: number;
  readonly specialAbilities: ReadonlyArray<string>;
} {
  const tier = Math.max(0, Math.floor(effectiveLevel / COMPANION_PROGRESSION_LEVEL_DIVISOR));
  const specialAbilities = ['link', 'share_spells'];
  if (effectiveLevel >= COMPANION_EVASION_LEVEL) specialAbilities.push('evasion');
  if (effectiveLevel >= COMPANION_DEVOTION_LEVEL) specialAbilities.push('devotion');
  if (effectiveLevel >= COMPANION_MULTIATTACK_LEVEL) specialAbilities.push('multiattack');
  if (effectiveLevel >= COMPANION_IMPROVED_EVASION_LEVEL) specialAbilities.push('improved_evasion');

  return {
    bonusHd: tier * COMPANION_BONUS_HD_PER_TIER,
    naturalArmorBonus: tier * COMPANION_BONUS_HD_PER_TIER,
    strDexBonus: tier,
    bonusTricks: tier + 1,
    specialAbilities
  };
}

/**
 * Calculates Arcane Familiar progression by master arcane caster level (PHB p. 52).
 *
 * @param masterArcaneLevel Master's total arcane class level (Wizard + Sorcerer).
 * @returns Natural armor bonus, Intelligence score, and special abilities.
 */
export function computeFamiliarAdvancement(masterArcaneLevel: number): {
  readonly naturalArmorBonus: number;
  readonly intScore: number;
  readonly specialAbilities: ReadonlyArray<string>;
} {
  const tier = Math.max(1, Math.ceil(masterArcaneLevel / COMPANION_BONUS_HD_PER_TIER));
  const specialAbilities = ['alertness', 'improved_evasion', 'share_spells', 'empathic_link'];
  if (masterArcaneLevel >= FAMILIAR_TOUCH_SPELL_LEVEL) specialAbilities.push('deliver_touch_spells');
  if (masterArcaneLevel >= FAMILIAR_SPEAK_MASTER_LEVEL) specialAbilities.push('speak_with_master');
  if (masterArcaneLevel >= FAMILIAR_SPEAK_KIND_LEVEL) specialAbilities.push('speak_with_animals_of_its_kind');
  return { naturalArmorBonus: tier, intScore: FAMILIAR_BASE_INT + (tier - 1), specialAbilities };
}

/**
 * Synchronizes and spawns companion or familiar entities linked to a master actor.
 * Preserves Universal Actor Symmetry (`RulesetDataComponent` + `FighterComponent` + `ControllerLinkComponent`).
 *
 * @param state Current GameState.
 * @param masterEntityId EntityId of the master actor.
 * @returns Updated GameState with synchronized companion/familiar entities.
 */
export function syncActorCompanionsAndFamiliars(state: GameState, masterEntityId: EntityId): GameState {
  const dndData = getDnD35EntityData(state, masterEntityId);
  const masterPos = getComponent(state, masterEntityId, ComponentType.Position) as PositionComponent | undefined;
  if (!masterPos) return state;

  const entries: DnD35CompanionEntry[] = [...(dndData.companions ?? [])];
  if (dndData.animalCompanionId && !entries.some((e) => e.tags.includes('animal_companion'))) {
    entries.push({
      id: `comp_${dndData.animalCompanionId}`,
      raceId: dndData.animalCompanionId,
      tags: ['animal_companion']
    });
  }
  if (dndData.familiarId && !entries.some((e) => e.tags.includes('familiar'))) {
    entries.push({ id: `fam_${dndData.familiarId}`, raceId: dndData.familiarId, tags: ['familiar'] });
  }

  let nextState = state;
  const sysContent = getDnD35SystemContent(nextState.campaign);
  for (const entry of entries) {
    if (entry.awaitingRespawnSinceDay !== undefined) continue;
    const raceDef = getDnD35Race(sysContent as unknown as Record<string, unknown> | undefined, entry.raceId);
    if (raceDef) {
      nextState = syncSingleCompanionEntry(
        nextState,
        masterEntityId,
        masterPos,
        getDnD35EntityData(nextState, masterEntityId),
        entry,
        raceDef,
        sysContent
      );
    }
  }
  return nextState;
}

const DEFAULT_DAWN_START_HOUR = 5;

function getDawnStartHour(state: GameState): number {
  const dawnPhase = getEffectiveWorldClockConfig(state).phases.find((p) => p.id === 'dawn');
  return dawnPhase?.startHour ?? DEFAULT_DAWN_START_HOUR;
}

function hasDawnPassedSinceDeath(
  diedDay: number,
  diedHour: number,
  nowDay: number,
  nowHour: number,
  dawnHour: number
): boolean {
  if (diedHour < dawnHour) {
    return nowDay > diedDay || (nowDay === diedDay && nowHour >= dawnHour);
  }
  return (nowDay === diedDay + 1 && nowHour >= dawnHour) || nowDay > diedDay + 1;
}

/**
 * Checks whether any `respawnPolicy: 'next_dawn'` companion of `masterEntityId` has died
 * or been removed from the active entity roster, stamping `awaitingRespawnSinceDay` / `Hour`.
 */
export function syncDeadCompanionRespawnMarkers(state: GameState, masterEntityId: EntityId): GameState {
  const dndData = getDnD35EntityData(state, masterEntityId);
  const companions = dndData.companions;
  if (!companions || companions.length === 0) return state;

  const clock = readWorldClock(state);
  let changed = false;
  const nextCompanions = companions.map((entry): DnD35CompanionEntry => {
    if (entry.respawnPolicy !== 'next_dawn' || entry.awaitingRespawnSinceDay !== undefined) {
      return entry;
    }
    if (entry.entityId === undefined) return entry;
    const servantId = entry.entityId as EntityId;
    const fighter = getComponent(state, servantId, ComponentType.Fighter) as FighterComponent | undefined;
    const death = getComponent(state, servantId, ComponentType.Death);
    const isAlive = state.entities.includes(servantId) && fighter !== undefined && fighter.hp > 0 && !death;
    if (isAlive) return entry;

    changed = true;
    const { entityId: _deadId, ...rest } = entry;
    return {
      ...rest,
      awaitingRespawnSinceDay: clock.day,
      awaitingRespawnSinceHour: clock.hour
    };
  });

  if (!changed) return state;
  return setDnD35EntityData(state, masterEntityId, { ...dndData, companions: nextCompanions });
}

/**
 * Sweeps all entities carrying `next_dawn` companions: marks any newly fallen companions,
 * then respawns every awaiting companion once the WorldClock crosses the next dawn hour.
 */
export function processPendingDawnCompanionRespawns(state: GameState): GameState {
  let runningState = state;
  const clock = readWorldClock(runningState);
  const dawnHour = getDawnStartHour(runningState);

  for (const masterId of [...runningState.entities]) {
    runningState = syncDeadCompanionRespawnMarkers(runningState, masterId);
    const dndData = getDnD35EntityData(runningState, masterId);
    const companions = dndData.companions;
    if (!companions || companions.length === 0) continue;

    let anyReady = false;
    const respawnedNames: string[] = [];
    const cleared = companions.map((entry): DnD35CompanionEntry => {
      if (
        entry.respawnPolicy !== 'next_dawn' ||
        entry.awaitingRespawnSinceDay === undefined ||
        entry.awaitingRespawnSinceHour === undefined
      ) {
        return entry;
      }
      if (
        !hasDawnPassedSinceDeath(
          entry.awaitingRespawnSinceDay,
          entry.awaitingRespawnSinceHour,
          clock.day,
          clock.hour,
          dawnHour
        )
      ) {
        return entry;
      }
      anyReady = true;
      respawnedNames.push(entry.name ?? entry.raceId.replace(/_/g, ' '));
      const { awaitingRespawnSinceDay: _d, awaitingRespawnSinceHour: _h, entityId: _e, ...rest } = entry;
      return rest;
    });

    if (!anyReady) continue;
    runningState = setDnD35EntityData(runningState, masterId, { ...dndData, companions: cleared });
    runningState = syncActorCompanionsAndFamiliars(runningState, masterId);
    for (const displayName of respawnedNames) {
      runningState = addMessage(
        runningState,
        `${displayName} returns with the morning dawn!`,
        MessageLogCategory.System
      );
    }
  }

  return runningState;
}

function syncSingleCompanionEntry(
  state: GameState,
  masterEntityId: EntityId,
  masterPos: PositionComponent,
  masterData: DnD35EntityData,
  entry: DnD35CompanionEntry,
  raceDef: DnD35RaceDefinition,
  sysContent?: ReturnType<typeof getDnD35SystemContent>
): GameState {
  const hydrated = hydrateArchetypeData(
    raceDef,
    undefined,
    sysContent as unknown as Record<string, unknown> | undefined
  );
  const baseData: DnD35EntityData =
    masterData.alignment !== undefined ? { ...hydrated, alignment: masterData.alignment } : hydrated;
  const isCompanion = entry.tags.includes('animal_companion');
  const isFamiliar = entry.tags.includes('familiar');
  const compAdv = isCompanion
    ? computeAnimalCompanionAdvancement(masterData.scalingPools?.['animal_companion_effective_level'] ?? 1)
    : undefined;
  const masterChassis = aggregateProgressionChassis(masterData.tracks, 0);
  const effFamLevel =
    masterData.scalingPools?.['familiar_master_effective_level'] ?? Math.max(1, masterChassis.totalHD);
  const famAdv = isFamiliar ? computeFamiliarAdvancement(effFamLevel) : undefined;
  const masterFighter = getComponent(state, masterEntityId, ComponentType.Fighter) as FighterComponent | undefined;

  const bonusHd = compAdv?.bonusHd ?? 0;
  const totalNatArmor =
    baseData.naturalArmorBonus + (compAdv?.naturalArmorBonus ?? 0) + (famAdv?.naturalArmorBonus ?? 0);
  let scaledData: DnD35EntityData = {
    ...baseData,
    tracks: baseData.tracks.map((t) => ({ ...t, levels: t.levels + bonusHd })),
    naturalArmorBonus: totalNatArmor,
    abilityScores: {
      str: makeAbilityEntry((baseData.abilityScores.str?.base ?? 10) + (compAdv?.strDexBonus ?? 0)),
      dex: makeAbilityEntry((baseData.abilityScores.dex?.base ?? 10) + (compAdv?.strDexBonus ?? 0)),
      con: baseData.abilityScores.con ?? makeAbilityEntry(10),
      int: famAdv
        ? makeAbilityEntry(Math.max(baseData.abilityScores.int?.base ?? 2, famAdv.intScore))
        : baseData.abilityScores.int,
      wis: baseData.abilityScores.wis ?? makeAbilityEntry(12),
      cha: baseData.abilityScores.cha ?? makeAbilityEntry(6)
    },
    activeClassFeatures: Array.from(
      new Set([
        ...(baseData.activeClassFeatures ?? []),
        ...(compAdv?.specialAbilities ?? []),
        ...(famAdv?.specialAbilities ?? [])
      ])
    ),
    feats: Array.from(
      new Set([...baseData.feats, ...(compAdv?.specialAbilities.includes('multiattack') ? ['multiattack'] : [])])
    )
  };

  if (entry.templateIds && entry.templateIds.length > 0 && sysContent?.templates) {
    const hdOverride = entry.effectiveHdMode === 'master_total_hd' ? Math.max(1, masterChassis.totalHD) : undefined;
    const rulesetOptions = resolveDnD35eRulesetOptions(state.campaign);
    for (const tplId of entry.templateIds) {
      const tplDef = sysContent.templates[tplId];
      if (!tplDef) continue;
      scaledData = applyCreatureTemplate(scaledData, tplDef, {
        sysContent,
        rulesetOptions,
        ...(hdOverride !== undefined ? { effectiveTotalHdOverride: hdOverride } : {})
      });
    }
  }

  if (entry.inheritMasterBaseSaves === true && scaledData.tracks.length > 0) {
    const ownChassis = aggregateProgressionChassis(scaledData.tracks, 0);
    const firstTrack = scaledData.tracks[0]!;
    scaledData = {
      ...scaledData,
      tracks: [
        {
          ...firstTrack,
          explicitFort: Math.max(ownChassis.baseSaves.fort, masterChassis.baseSaves.fort),
          explicitRef: Math.max(ownChassis.baseSaves.ref, masterChassis.baseSaves.ref),
          explicitWill: Math.max(ownChassis.baseSaves.will, masterChassis.baseSaves.will)
        },
        ...scaledData.tracks.slice(1)
      ]
    };
  }

  const dagStats = evaluateDnD35ActorStatDAG({
    baseSize: scaledData.sizeCategory,
    rawAbilities: scaledData.abilityScores,
    tracks: scaledData.tracks,
    baseNaturalArmor: scaledData.naturalArmorBonus,
    statModifiers: scaledData.statModifiers ?? []
  });

  const masterMaxHp = masterFighter?.maxHp ?? 6;
  const masterBab = masterFighter?.attack ?? 0;
  const computedHp =
    entry.hpFormula === 'half_master_max_hp'
      ? Math.max(1, Math.floor(masterMaxHp / 2))
      : isFamiliar
        ? Math.max(dagStats.maxHp, Math.max(1, Math.floor(masterMaxHp / 2)))
        : dagStats.maxHp;

  const upsertRes = upsertLinkedServantActor(state, masterEntityId, masterPos, entry.tags, entry.grantedTags ?? [], {
    name: entry.name ?? `${raceDef.name}${isFamiliar ? ' Familiar' : ''}`,
    renderChar: raceDef.name.charAt(0).toLowerCase(),
    renderColor: isFamiliar ? '#deb887' : '#c0a080',
    hp: computedHp,
    attack: isFamiliar
      ? Math.max(dagStats.attackBonus, masterBab + dagStats.effectiveAbilityModifiers.dex)
      : dagStats.attackBonus,
    ac: dagStats.acBreakdown.fullAC,
    hd: Math.max(
      1,
      scaledData.tracks.reduce((sum, t) => sum + t.levels, 0)
    ),
    bodyPlan: raceDef.anatomyBodyPlan ?? (isCompanion ? 'quadruped' : 'humanoid_biped'),
    dndData: scaledData
  });

  let latestMaster = getDnD35EntityData(upsertRes.state, masterEntityId);
  const stateAfterMasterUpdate = upsertRes.state;
  const famCatalog = sysContent?.familiars ?? FALLBACK_FAMILIARS_REGISTRY;
  const famEntry = famCatalog.familiars.find(
    (f) => f.id === entry.id || f.id === entry.raceId || f.creatureRaceId === entry.raceId
  );
  if ((isFamiliar || entry.tags.includes('psicrystal')) && famEntry) {
    const cleanedMasterMods = (latestMaster.statModifiers ?? []).filter(
      (m) => !m.sourceId.startsWith(`familiar:${famEntry.id}:`)
    );
    const nextMasterMods = [
      ...cleanedMasterMods,
      ...famEntry.masterEffects.modifiers.map((m) => ({
        targetStat: m.target,
        value: m.value,
        bonusType: m.type,
        sourceId: `familiar:${famEntry.id}:${m.id}`,
        sourcePath: `familiar:${famEntry.id}/${m.id}`,
        origin: 'ex' as const
      }))
    ];
    latestMaster = {
      ...latestMaster,
      statModifiers: nextMasterMods
    };
  }
  if (latestMaster.companions?.some((c) => c.id === entry.id)) {
    const updatedList = latestMaster.companions.map((c): DnD35CompanionEntry => {
      if (c.id !== entry.id) return c;
      const { awaitingRespawnSinceDay: _d, awaitingRespawnSinceHour: _h, ...rest } = c;
      return { ...rest, entityId: upsertRes.entityId };
    });
    return setDnD35EntityData(stateAfterMasterUpdate, masterEntityId, { ...latestMaster, companions: updatedList });
  }
  return setDnD35EntityData(stateAfterMasterUpdate, masterEntityId, latestMaster);
}

function findAdjacentCompanionSpawnTile(
  state: GameState,
  masterPos: PositionComponent,
  dndData: DnD35EntityData
): { readonly x: number; readonly y: number } {
  for (const [dx, dy] of ADJACENT_SPAWN_OFFSETS) {
    const cx = masterPos.x + dx;
    const cy = masterPos.y + dy;
    if (!isInMapBounds(state.map, cx, cy)) continue;
    const tileDef = getTileDefAt(state, cx, cy);
    if (!tileDef) continue;
    const traversal = evaluateTileTraversal(tileDef, dndData.movementModes, state, cx, cy);
    if (traversal.passability !== 'unimpeded' && traversal.passability !== 'difficult') continue;
    const cz = masterPos.z ?? 0;
    const occupants = getEntitiesAtPosition(state, cx, cy, cz);
    const blocked = occupants.some(
      (id) =>
        getComponent(state, id, ComponentType.Fighter) !== undefined ||
        getComponent(state, id, ComponentType.Actor) !== undefined
    );
    if (!blocked) return { x: cx, y: cy };
  }
  return { x: masterPos.x, y: masterPos.y };
}

function upsertLinkedServantActor(
  state: GameState,
  masterEntityId: EntityId,
  masterPos: PositionComponent,
  tags: ReadonlyArray<string>,
  grantedTags: ReadonlyArray<string>,
  spec: {
    readonly name: string;
    readonly renderChar: string;
    readonly renderColor: string;
    readonly hp: number;
    readonly attack: number;
    readonly ac: number;
    readonly hd: number;
    readonly bodyPlan: AnatomyBodyPlan;
    readonly dndData: DnD35EntityData;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  let nextState = state;
  const existingId = nextState.entities.find((id) => {
    const link = getComponent(nextState, id, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
    if (!link || link.controllerEntityId !== masterEntityId || !tags.some((t) => link.tags.includes(t))) {
      return false;
    }
    const fighter = getComponent(nextState, id, ComponentType.Fighter) as FighterComponent | undefined;
    const death = getComponent(nextState, id, ComponentType.Death);
    return fighter !== undefined && fighter.hp > 0 && !death;
  });

  const isClassAnimalCompanion =
    tags.includes('animal_companion') && !tags.includes('tamed_beast') && !tags.includes('purchased_beast');
  const starterClassCompanionTricks: ReadonlyArray<CommandTrickId> = [
    ...STARTER_CLASS_COMPANION_TRICKS,
    'attack_unnatural'
  ];

  if (existingId !== undefined) {
    const prevLink = getComponent(nextState, existingId, ComponentType.ControllerLink) as
      ControllerLinkComponent | undefined;
    nextState = updateControllerLink(nextState, existingId, {
      controllerEntityId: masterEntityId,
      tags,
      shareInitiative: true,
      ...(isClassAnimalCompanion && prevLink?.trainedTricks === undefined
        ? {
            generalPurpose: 'combat_riding' as const,
            trainedTricks: starterClassCompanionTricks
          }
        : {})
    });
    if (!getComponent(nextState, existingId, ComponentType.AI)) {
      nextState = addComponent(nextState, existingId, {
        type: ComponentType.AI,
        profileId: COMPANION_DEFAULT_AI_PROFILE_ID
      });
    }
    const fighter = getComponent(nextState, existingId, ComponentType.Fighter) as FighterComponent | undefined;
    if (fighter) {
      nextState = addComponent(nextState, existingId, {
        ...fighter,
        level: spec.hd,
        maxHp: spec.hp,
        hp: Math.min(fighter.hp, spec.hp),
        attack: spec.attack,
        defense: spec.ac
      });
    }
    if (grantedTags.length > 0) {
      const prevTags =
        (getComponent(nextState, existingId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
      nextState = addComponent(nextState, existingId, {
        type: ComponentType.Tags,
        tags: Array.from(new Set([...prevTags, ...grantedTags]))
      });
    }
    return { state: setDnD35EntityData(nextState, existingId, spec.dndData), entityId: existingId };
  }

  const spawnPos = findAdjacentCompanionSpawnTile(nextState, masterPos, spec.dndData);
  const [createdState, entId] = createEntity(nextState);
  nextState = createdState;
  const initialComponents = [
    {
      type: ComponentType.Actor,
      speed: 100,
      ...(spec.dndData.movementModes !== undefined ? { movementModes: spec.dndData.movementModes } : {})
    },
    { type: ComponentType.Position, x: spawnPos.x, y: spawnPos.y },
    { type: ComponentType.Renderable, glyph: spec.renderChar, fg: spec.renderColor, bg: '#000000' },
    {
      type: ComponentType.ControllerLink,
      controllerEntityId: masterEntityId,
      role: 'companion' as const,
      tags,
      shareInitiative: true,
      stance: tags.includes('familiar') ? ('passive' as const) : ('defensive' as const),
      ...(isClassAnimalCompanion
        ? {
            generalPurpose: 'combat_riding' as const,
            trainedTricks: starterClassCompanionTricks
          }
        : {})
    },
    { type: ComponentType.AI, profileId: COMPANION_DEFAULT_AI_PROFILE_ID },
    { type: ComponentType.Faction, factionId: 'player' },
    { type: ComponentType.Attitude, attitude: 'helpful' as const },
    { type: ComponentType.Identity, name: spec.name, mannerisms: ['loyal'] },
    {
      type: ComponentType.Fighter,
      hp: spec.hp,
      maxHp: spec.hp,
      attack: spec.attack,
      defense: spec.ac,
      level: spec.hd,
      xp: 0,
      xpGiven: 0
    },
    { type: ComponentType.Inventory, items: [], baseCapacity: COMPANION_INVENTORY_BASE_CAPACITY },
    { type: ComponentType.Equipment, slots: buildAnatomyEquipmentSlots(spec.bodyPlan) },
    ...(grantedTags.length > 0 ? [{ type: ComponentType.Tags, tags: Array.from(new Set(grantedTags)) } as const] : [])
  ] as const;
  for (const comp of initialComponents) {
    nextState = addComponent(nextState, entId, comp);
  }
  return { state: setDnD35EntityData(nextState, entId, spec.dndData), entityId: entId };
}

/**
 * Spawns or hydrates a freshly summoned creature directly from a D&D 3.5e `raceDef` at `(x, y)`
 * aligned with `factionId`, attaching authentic HD/HP/AC/attack, movement modes, and anatomy slots.
 */
export function spawnSummonedRaceActor(params: {
  readonly state: GameState;
  readonly raceDef: DnD35RaceDefinition;
  readonly x: number;
  readonly y: number;
  readonly z?: number | undefined;
  readonly factionId: string;
  readonly controllerEntityId: EntityId;
  readonly expirationTurn: number;
  readonly extraModifiers?: ReadonlyArray<NonNullable<DnD35EntityData['statModifiers']>[number]> | undefined;
  readonly sysContent?: DnD35SystemContent | undefined;
}): { readonly state: GameState; readonly entityId: EntityId } {
  const { state, raceDef, x, y, z, factionId, controllerEntityId, expirationTurn, extraModifiers, sysContent } = params;
  const hydrated = hydrateArchetypeData(
    raceDef,
    undefined,
    sysContent as unknown as Record<string, unknown> | undefined
  );
  const dndData: DnD35EntityData =
    extraModifiers && extraModifiers.length > 0
      ? { ...hydrated, statModifiers: [...(hydrated.statModifiers ?? []), ...extraModifiers] }
      : hydrated;
  const dagStats = evaluateDnD35ActorStatDAG({
    baseSize: dndData.sizeCategory,
    rawAbilities: dndData.abilityScores,
    tracks: dndData.tracks,
    baseNaturalArmor: dndData.naturalArmorBonus,
    statModifiers: dndData.statModifiers ?? []
  });
  const totalHd = Math.max(
    1,
    dndData.tracks.reduce((sum, t) => sum + t.levels, 0)
  );
  const [createdState, entId] = createEntity(state);
  let nextState = createdState;
  const comps = [
    {
      type: ComponentType.Actor,
      speed: 100,
      ...(dndData.movementModes !== undefined ? { movementModes: dndData.movementModes } : {})
    },
    { type: ComponentType.Position, x, y, ...(z !== undefined && z !== 0 ? { z } : {}) },
    { type: ComponentType.Renderable, glyph: raceDef.name.charAt(0).toUpperCase(), fg: '#f8fafc', bg: '#000000' },
    {
      type: ComponentType.ControllerLink,
      controllerEntityId,
      tags: ['summon', 'temporary_ally'],
      shareInitiative: true,
      stance: 'aggressive' as const,
      expirationTurn
    },
    { type: ComponentType.AI, profileId: COMPANION_DEFAULT_AI_PROFILE_ID },
    { type: ComponentType.Faction, factionId },
    { type: ComponentType.Attitude, attitude: 'helpful' as const },
    { type: ComponentType.Identity, name: raceDef.name, mannerisms: ['summoned'] },
    {
      type: ComponentType.Fighter,
      hp: dagStats.maxHp,
      maxHp: dagStats.maxHp,
      attack: dagStats.attackBonus,
      defense: dagStats.acBreakdown.fullAC,
      level: totalHd,
      xp: 0,
      xpGiven: 0
    },
    { type: ComponentType.Inventory, items: [], baseCapacity: COMPANION_INVENTORY_BASE_CAPACITY },
    { type: ComponentType.Equipment, slots: buildAnatomyEquipmentSlots(raceDef.anatomyBodyPlan ?? 'quadruped') }
  ] as const;
  for (const comp of comps) {
    nextState = addComponent(nextState, entId, comp);
  }
  nextState = setDnD35EntityData(nextState, entId, dndData);
  return { state: nextState, entityId: entId };
}

/**
 * Recruits and spawns an eligible Cohort actor for `masterEntityId` at `cohortLevel`
 * (capped by the master's Leadership / Dragon Cohort / Thrall `cohortGrantProfile`),
 * then binds it via `bindCohortEntityToMaster` (`cartridge:leadership-cohort-recruitment-lifecycle`).
 */
export function recruitCohortForMaster(
  state: GameState,
  masterEntityId: EntityId,
  cohortRaceId: string,
  cohortClassId: string,
  options?: {
    readonly requestedCohortLevel?: number | undefined;
    readonly name?: string | undefined;
    readonly id?: string | undefined;
  }
): {
  readonly state: GameState;
  readonly recruited: boolean;
  readonly cohortEntityId?: EntityId | undefined;
  readonly effectiveCohortEcl: number;
} {
  const sysContent = getDnD35SystemContent(state.campaign);
  const raceDef = getDnD35Race(state.campaign.systemContent, cohortRaceId);
  if (!raceDef) {
    return { state, recruited: false, effectiveCohortEcl: 0 };
  }
  const masterData = getDnD35EntityData(state, masterEntityId);
  const masterPos = (getComponent(state, masterEntityId, ComponentType.Position) as PositionComponent | undefined) ?? {
    type: ComponentType.Position,
    x: 0,
    y: 0
  };
  const leadershipSummary = resolveLeadershipCohortAndFollowers(state, masterEntityId);
  const targetLevel = Math.max(
    1,
    Math.min(
      options?.requestedCohortLevel ?? Math.max(1, leadershipSummary.cohortMaxEcl),
      Math.max(1, leadershipSummary.cohortMaxEcl || aggregateProgressionChassis(masterData.tracks, 0).ecl - 2)
    )
  );
  const baseHydrated = hydrateArchetypeData(
    raceDef,
    undefined,
    sysContent as unknown as Record<string, unknown> | undefined
  );
  const cohortDnd: DnD35EntityData = {
    ...baseHydrated,
    raceId: cohortRaceId,
    tracks: [
      {
        trackId: cohortClassId,
        trackCategory: 'pc',
        levels: targetLevel,
        hitDieSides: 8,
        babCurve: 'three_quarters',
        fortCurve: 'good',
        refCurve: 'poor',
        willCurve: 'good',
        skillPointsPerLevel: 4
      }
    ]
  };
  const spawnPos = findAdjacentCompanionSpawnTile(state, masterPos, cohortDnd);
  const [createdState, cohortEntId] = createEntity(state);
  let nextState = createdState;
  nextState = addComponent(nextState, cohortEntId, {
    type: ComponentType.Position,
    x: spawnPos.x,
    y: spawnPos.y
  });
  nextState = addComponent(nextState, cohortEntId, {
    type: ComponentType.Fighter,
    hp: targetLevel * 8,
    maxHp: targetLevel * 8,
    attack: targetLevel,
    defense: 14,
    level: targetLevel,
    xp: 0,
    xpGiven: 0
  });
  nextState = setDnD35EntityData(nextState, cohortEntId, cohortDnd);
  const bindRes = bindCohortEntityToMaster(nextState, masterEntityId, cohortEntId, {
    ...(options?.id !== undefined ? { id: options.id } : {}),
    ...(options?.name !== undefined ? { name: options.name } : {})
  });
  if (!bindRes.eligible) {
    return {
      state,
      recruited: false,
      effectiveCohortEcl: bindRes.effectiveCohortEcl
    };
  }
  return {
    state: bindRes.state,
    recruited: true,
    cohortEntityId: cohortEntId,
    effectiveCohortEcl: bindRes.effectiveCohortEcl
  };
}

/**
 * Resolves the effective Druid/master level for an Exalted Companion or alternative tier
 * animal companion by subtracting `exaltedLevelPenalty` (or tier level offset) from
 * `effectiveDruidLevel` (`cartridge:exalted-companion-effective-level-selection`).
 */
export function resolveExaltedCompanionEffectiveLevel(
  effectiveDruidLevel: number,
  exaltedLevelPenalty: number
): {
  readonly eligible: boolean;
  readonly adjustedEffectiveLevel: number;
} {
  const adjusted = effectiveDruidLevel - Math.max(0, exaltedLevelPenalty);
  return {
    eligible: adjusted >= 1,
    adjustedEffectiveLevel: Math.max(0, adjusted)
  };
}

/**
 * Mirrors a beneficial personal/touch spell or status effect across the Share Spells bond
 * between `masterEntityId` and `companionEntityId` within `maxDistanceFt` (default 5 ft)
 * (`cartridge:companion-bond-effect-mirroring`).
 */
export function mirrorSpellOrEffectAcrossCompanionBond(
  state: GameState,
  masterEntityId: EntityId,
  companionEntityId: EntityId,
  effectId: string,
  durationRounds: number,
  maxDistanceFt = 5
): { readonly state: GameState; readonly mirrored: boolean } {
  const link = getComponent(state, companionEntityId, ComponentType.ControllerLink) as
    ControllerLinkComponent | undefined;
  if (!link || link.controllerEntityId !== masterEntityId) {
    return { state, mirrored: false };
  }
  const masterPos = getComponent(state, masterEntityId, ComponentType.Position) as PositionComponent | undefined;
  const compPos = getComponent(state, companionEntityId, ComponentType.Position) as PositionComponent | undefined;
  if (masterPos && compPos) {
    const distFt = Math.max(Math.abs(masterPos.x - compPos.x), Math.abs(masterPos.y - compPos.y)) * 5;
    if (distFt > maxDistanceFt) {
      return { state, mirrored: false };
    }
  }
  let nextState = applyStatusEffect(state, masterEntityId, effectId, durationRounds, masterEntityId);
  nextState = applyStatusEffect(nextState, companionEntityId, effectId, durationRounds, masterEntityId);
  return { state: nextState, mirrored: true };
}

/**
 * Draws power points from a Psicrystal or Psi-bonded companion's `psionic_power_points` pool
 * (or `companion_pp_reserve` scaling pool) to manifest a psionic power on behalf of `masterEntityId`
 * (`cartridge:companion-pp-reserve-and-manifestation`).
 */
export function manifestPowerFromCompanionPpReserve(
  state: GameState,
  masterEntityId: EntityId,
  companionEntityId: EntityId,
  ppCost: number
): {
  readonly state: GameState;
  readonly success: boolean;
  readonly remainingCompanionPp: number;
} {
  const link = getComponent(state, companionEntityId, ComponentType.ControllerLink) as
    ControllerLinkComponent | undefined;
  if (!link || link.controllerEntityId !== masterEntityId || ppCost <= 0) {
    return { state, success: false, remainingCompanionPp: 0 };
  }
  const compData = getDnD35EntityData(state, companionEntityId);
  const currentPp =
    compData.scalingPools?.['companion_pp_reserve'] ?? compData.scalingPools?.['psionic_power_points'] ?? 0;
  if (currentPp < ppCost) {
    return { state, success: false, remainingCompanionPp: currentPp };
  }
  const remaining = currentPp - ppCost;
  const nextCompData: DnD35EntityData = {
    ...compData,
    scalingPools: {
      ...(compData.scalingPools ?? {}),
      companion_pp_reserve: remaining,
      psionic_power_points: remaining
    }
  };
  return {
    state: setDnD35EntityData(state, companionEntityId, nextCompData),
    success: true,
    remainingCompanionPp: remaining
  };
}

/**
 * Activates a feat-granted or class-feature `summonEffectUnit` (`DnD35SummonLadderDescriptor`),
 * selecting the highest tier unlocked at `actorLevel`, checking and decrementing its daily use pool,
 * and spawning the summoned actor (`cartridge:feat-level-summon-activation-and-use-pools`).
 */
export function activateFeatLevelSummonUnit(
  state: GameState,
  actorId: EntityId,
  unit: DnD35SummonLadderDescriptor,
  remainingDailyUses: number,
  actorLevel = 1
): {
  readonly state: GameState;
  readonly summoned: boolean;
  readonly remainingDailyUses: number;
  readonly entityIds: ReadonlyArray<EntityId>;
} {
  if (remainingDailyUses <= 0) {
    return { state, summoned: false, remainingDailyUses: 0, entityIds: [] };
  }
  const matchingTiers = unit.tiersByMinLevel
    .filter((t) => actorLevel >= t.minLevel)
    .sort((a, b) => b.minLevel - a.minLevel);
  const chosenTier = matchingTiers[0] ?? unit.tiersByMinLevel[0];
  if (!chosenTier) {
    return { state, summoned: false, remainingDailyUses, entityIds: [] };
  }
  const raceDef = getDnD35Race(state.campaign.systemContent, chosenTier.raceId);
  if (!raceDef) {
    return { state, summoned: false, remainingDailyUses, entityIds: [] };
  }
  const actorPos = (getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined) ?? {
    type: ComponentType.Position,
    x: 0,
    y: 0
  };
  const durationRounds = Math.max(1, actorLevel * unit.durationRoundsPerLevel);
  const sysContent = getDnD35SystemContent(state.campaign);
  const res = spawnSummonedRaceActor({
    state,
    raceDef,
    x: actorPos.x + 1,
    y: actorPos.y,
    factionId: 'player',
    controllerEntityId: actorId,
    expirationTurn: (state.globalTurn ?? 0) + durationRounds,
    ...(sysContent ? { sysContent } : {})
  });
  return {
    state: res.state,
    summoned: true,
    remainingDailyUses: remainingDailyUses - 1,
    entityIds: [res.entityId]
  };
}

/**
 * Acquires or replaces a Monstrous Companion (*Monster Empathy* / *Monstrous Animal Companion*)
 * or Special Mount / Beastmaster Mount entry on `masterEntityId` and immediately synchronizes its
 * live linked entity (`cartridge:monster-empathy-and-monstrous-companion-lifecycle`,
 * `cartridge:mount-companion-acquisition-lifecycle`).
 */
export function acquireOrReplaceMonstrousOrMountCompanion(
  state: GameState,
  masterEntityId: EntityId,
  companionEntry: DnD35CompanionEntry
): { readonly state: GameState; readonly entityId?: EntityId | undefined } {
  const masterData = getDnD35EntityData(state, masterEntityId);
  const prevCompanions = masterData.companions ?? [];
  const nextCompanions = prevCompanions.some((c) => c.id === companionEntry.id)
    ? prevCompanions.map((c) => (c.id === companionEntry.id ? companionEntry : c))
    : [...prevCompanions, companionEntry];
  let nextState = setDnD35EntityData(state, masterEntityId, {
    ...masterData,
    companions: nextCompanions
  });
  nextState = syncActorCompanionsAndFamiliars(nextState, masterEntityId);
  const updatedMaster = getDnD35EntityData(nextState, masterEntityId);
  const syncedEntry = updatedMaster.companions?.find((c) => c.id === companionEntry.id);
  return {
    state: nextState,
    ...(syncedEntry?.entityId !== undefined ? { entityId: syncedEntry.entityId as EntityId } : {})
  };
}
