import { addComponent, createEntity, getComponent } from '../../../core/ecs/ecs_core.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type PositionComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { hydrateArchetypeData } from '../archetype_resolver.ts';
import { resolveLeadershipCohortAndFollowers } from '../leadership_resolver.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { getDnD35EntityData, getDnD35Race, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35CompanionEntry, DnD35EntityData } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { findAdjacentCompanionSpawnTile } from './companion_advancement.ts';
import { bindCohortEntityToMaster } from './companion_leadership_binding.ts';
import { syncActorCompanionsAndFamiliars } from './companion_sync.ts';

/**
 * Recruits and spawns an eligible Cohort actor for `masterEntityId` at `cohortLevel`
 * and binds it via `bindCohortEntityToMaster` (`cartridge:leadership-cohort-recruitment-lifecycle`).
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
 * Mirrors a beneficial personal/touch spell or status effect across the Share Spells bond
 * between `masterEntityId` and `companionEntityId` within `maxDistanceFt` (default 5 ft).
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
 * (or `companion_pp_reserve` scaling pool) to manifest a psionic power on behalf of `masterEntityId`.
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
 * Acquires or replaces a Monstrous Companion or Special Mount / Beastmaster Mount entry on
 * `masterEntityId` and immediately synchronizes its live linked entity.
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
