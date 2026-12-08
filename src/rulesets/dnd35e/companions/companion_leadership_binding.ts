import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { updateControllerLink } from '../../../systems/companion_commands.system.ts';
import type {
  AnimalGeneralPurposeId,
  CommandTrickId,
  MountSaddleKind
} from '../../../types/command_authority.types.ts';
import { ComponentType, type FighterComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { DND35E_COMMAND_AUTHORITY_MATRIX } from '../constants/leadership.constants.ts';
import { resolveLeadershipCohortAndFollowers } from '../leadership_resolver.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35CompanionEntry, DnD35EntityData } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent, type DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { COMPANION_DEFAULT_AI_PROFILE_ID } from './companion_advancement.ts';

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
 * via `ControllerLinkComponent` (`tags: ['cohort']`) and `masterData.companions`.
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
 * after verifying the leader has the `Leadership` feat and available DMG p. 106 Follower capacity.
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
    return { state, eligible: false, followerLevel: rawLevel, remainingSlotsAtLevel: 0 };
  }
  const slotCap = leadership.followerCapsByLevel.find((f) => f.level === rawLevel);
  const maxCount = slotCap?.maxCount ?? 0;
  const activeCount = slotCap?.activeCount ?? 0;
  if (activeCount >= maxCount) {
    return { state, eligible: false, followerLevel: rawLevel, remainingSlotsAtLevel: 0 };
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
 * Links a tamed wild beast or purchased domestic animal/mount onto `masterEntityId`.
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
