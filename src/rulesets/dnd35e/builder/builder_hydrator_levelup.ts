import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { refreshResourcePools } from '../../../core/ecs/ecs_lifecycle.ts';
import { getActorInvariantTracks } from '../../../systems/invariant_track.system.ts';
import { ComponentType, type FighterComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { syncActorTacticalDecksAndDelayedBuffer } from '../combat/initiator.ts';
import {
  evaluateActorAlignmentInvariants,
  evaluateActorGearInvariants,
  syncActorInvariantTracksFromEntityData
} from '../combat/invariant_enforcement.ts';
import { syncActorCompanionsAndFamiliars } from '../companions.ts';
import { rebuildActorStateFromLevelHistory, syncActorResourcePoolsComponent } from '../level_ledger.ts';
import { syncActorIncarnumState } from '../magic/incarnum.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { LevelUpChoice } from './builder_core.ts';
import { resolveClassOrRacialHdDefinition } from './builder_core.ts';
import {
  validateLevelUpClassAcfAndDomainTrades,
  validateLevelUpFeatsAndManeuvers
} from './builder_levelup_commit_helpers.ts';
import { buildLevelUpRecordAndUpdatedHistory } from './builder_levelup_record.ts';

/**
 * Applies an interactive Level-Up choice to an actor, advancing an existing class track or
 * adding a new Base/Prestige Class track.
 */
export function applyLevelUpToActor(
  state: GameState,
  entityId: EntityId,
  choice: LevelUpChoice
): { readonly state: GameState; readonly success: boolean; readonly errorReason?: string } {
  const sysContent = getDnD35SystemContent(state.campaign);
  if (!sysContent) return { state, success: false, errorReason: 'D&D 3.5e system content not loaded.' };

  const dndData = getDnD35EntityData(state, entityId);
  const raceDef = dndData.raceId ? sysContent.races[dndData.raceId] : undefined;
  const { classDef, isRacialHd } = resolveClassOrRacialHdDefinition(choice.classId, raceDef, sysContent);
  if (!classDef) return { state, success: false, errorReason: `Unknown class "${choice.classId}".` };

  const blockingTrack = getActorInvariantTracks(state, entityId).find(
    (track) =>
      track.status === 'violated' &&
      track.violationScope !== 'temporary' &&
      track.blocksClassProgressionId === classDef.id
  );
  if (blockingTrack) {
    return {
      state,
      success: false,
      errorReason: `Advancement in ${classDef.name} is blocked by violated invariant "${blockingTrack.label}" until atoned.`
    };
  }

  const existingTrack = dndData.tracks.find((t) => t.trackId === classDef.id);
  const prevClassLevel = existingTrack ? existingTrack.levels : 0;
  const nextClassLevel = prevClassLevel + 1;
  const conMod = computeAbilityModifier(computeEffectiveAbilityScore(dndData.abilityScores.con));

  const classCheck = validateLevelUpClassAcfAndDomainTrades(
    dndData,
    classDef,
    existingTrack,
    nextClassLevel,
    conMod,
    choice,
    state.campaign,
    sysContent
  );
  if (!classCheck.valid) {
    return { state, success: false, errorReason: classCheck.errorReason };
  }

  const featCheck = validateLevelUpFeatsAndManeuvers(
    dndData,
    classDef,
    prevClassLevel,
    nextClassLevel,
    classCheck.nextCharLevel,
    classCheck.combinedAcfs,
    choice,
    sysContent
  );
  if (!featCheck.valid) {
    return { state, success: false, errorReason: featCheck.errorReason };
  }

  const { rawRoll, updatedHistory } = buildLevelUpRecordAndUpdatedHistory(
    dndData,
    classDef,
    isRacialHd,
    nextClassLevel,
    classCheck.nextCharLevel,
    choice,
    sysContent
  );

  let baseAbilities = dndData.abilityScores;
  if (choice.abilityScoreIncrease !== undefined) {
    const abId = choice.abilityScoreIncrease;
    const prev = baseAbilities[abId];
    if (prev.base !== null) {
      baseAbilities = { ...baseAbilities, [abId]: { ...prev, base: prev.base + 1 } };
    }
  }

  const updatedData = rebuildActorStateFromLevelHistory(
    {
      ...dndData,
      abilityScores: baseAbilities,
      ...(dndData.spentLiteracySkillPoints === true || choice.spendSkillPointsForLiteracy === true
        ? { spentLiteracySkillPoints: true }
        : {})
    },
    updatedHistory,
    sysContent,
    state.globalTurn
  );

  const nextConMod = computeAbilityModifier(computeEffectiveAbilityScore(updatedData.abilityScores.con));
  const hpGain = Math.max(1, rawRoll + nextConMod);
  const nextChassis = aggregateProgressionChassis(updatedData.tracks, nextConMod, updatedData.levelAdjustment ?? 0);

  const withSoulmelds =
    choice.selectedSoulmelds && choice.selectedSoulmelds.length > 0
      ? {
          ...updatedData,
          shapedSoulmelds: Array.from(new Set([...(updatedData.shapedSoulmelds ?? []), ...choice.selectedSoulmelds]))
        }
      : updatedData;
  const existingMysteriesForClass = withSoulmelds.knownShadowMysteriesByClass?.[classDef.id] ?? [];
  const dataWithSoulmelds =
    choice.selectedShadowMysteries && choice.selectedShadowMysteries.length > 0
      ? {
          ...withSoulmelds,
          knownShadowMysteriesByClass: {
            ...(withSoulmelds.knownShadowMysteriesByClass ?? {}),
            [classDef.id]: [...existingMysteriesForClass, ...choice.selectedShadowMysteries]
          }
        }
      : withSoulmelds;

  let nextState = setDnD35EntityData(state, entityId, dataWithSoulmelds);
  nextState = syncActorResourcePoolsComponent(nextState, entityId, dataWithSoulmelds, sysContent);
  nextState = refreshResourcePools(nextState, entityId, 'on_level_up');
  nextState = syncActorTacticalDecksAndDelayedBuffer(nextState, entityId, dataWithSoulmelds, sysContent);
  nextState = syncActorIncarnumState(nextState, entityId, dataWithSoulmelds, sysContent);
  nextState = syncActorInvariantTracksFromEntityData(nextState, entityId);
  nextState = evaluateActorAlignmentInvariants(nextState, entityId);
  nextState = evaluateActorGearInvariants(nextState, entityId);

  const fighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (fighter) {
    nextState = addComponent(nextState, entityId, {
      ...fighter,
      level: nextChassis.ecl,
      maxHp: fighter.maxHp + hpGain,
      hp: fighter.hp + hpGain,
      attack: nextChassis.totalBab
    });
  }
  nextState = syncActorCompanionsAndFamiliars(nextState, entityId);

  return { state: nextState, success: true };
}
