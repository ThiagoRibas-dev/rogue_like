import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { refreshResourcePools } from '../../../core/ecs/ecs_lifecycle.ts';
import { ComponentType, type FighterComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import {
  syncActorTacticalDecksAndDelayedBuffer,
  validateActorManeuverAndStanceSelections,
  validateManeuverGrantingFeats
} from '../combat/initiator.ts';
import { syncActorCompanionsAndFamiliars } from '../companions.ts';
import {
  evaluateActorAlignmentInvariants,
  evaluateActorGearInvariants,
  syncActorInvariantTracksFromEntityData
} from '../combat/invariant_enforcement.ts';
import { rebuildActorStateFromLevelHistory, syncActorResourcePoolsComponent } from '../level_ledger.ts';
import { syncActorIncarnumState } from '../magic/incarnum.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { dndFloor } from '../math/multipliers.ts';
import { evaluatePrerequisiteAST } from '../prerequisites.ts';
import { aggregateProgressionChassis, collectClassFeaturesUpToLevel } from '../progression.ts';
import { getDnD35EntityData, resolveDnD35eRulesetOptions, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35CharacterLevelRecord } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { LevelUpChoice } from './builder_core.ts';
import { resolveClassOrRacialHdDefinition } from './builder_core.ts';
import { buildOwnedFeatAcquisitionLevelMap, computeLevelUpFeatSlots } from './builder_feats.ts';
import { buildPostLevelUpPrerequisiteContext, buildPrerequisiteContextForActor } from './builder_validation.ts';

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

  const existingTrack = dndData.tracks.find((t) => t.trackId === classDef.id);
  const nextClassLevel = (existingTrack ? existingTrack.levels : 0) + 1;
  if (nextClassLevel > classDef.maxLevel) {
    return {
      state,
      success: false,
      errorReason: `Cannot exceed maximum level ${classDef.maxLevel} in ${classDef.name}.`
    };
  }

  if (classDef.allowedAlignments && classDef.allowedAlignments.length > 0) {
    if (dndData.alignment !== undefined && !classDef.allowedAlignments.includes(dndData.alignment)) {
      return {
        state,
        success: false,
        errorReason: `${classDef.name} requires alignment in: ${classDef.allowedAlignments.join(', ')}.`
      };
    }
  }

  const prereqCtx = buildPrerequisiteContextForActor(dndData, sysContent.classes, sysContent);
  if (nextClassLevel === 1 && classDef.prerequisites) {
    if (!evaluatePrerequisiteAST(classDef.prerequisites, prereqCtx)) {
      return { state, success: false, errorReason: `Prerequisites not met for ${classDef.name}.` };
    }
  }

  for (const acfId of choice.selectedAcfs ?? []) {
    const acf = classDef.acfSwaps.find((a) => a.acfId === acfId && a.level === nextClassLevel);
    if (!acf) {
      return {
        state,
        success: false,
        errorReason: `Invalid Alternate Class Feature "${acfId}" for ${classDef.name} level ${nextClassLevel}.`
      };
    }
    if (acf.requiredArcaneSchool && dndData.arcaneSchool !== acf.requiredArcaneSchool) {
      return {
        state,
        success: false,
        errorReason: `${acf.name} requires ${acf.requiredArcaneSchool} school specialization.`
      };
    }
    if (acf.prerequisites && !evaluatePrerequisiteAST(acf.prerequisites, prereqCtx)) {
      return {
        state,
        success: false,
        errorReason: `Prerequisites not met for Alternate Class Feature: ${acf.name}.`
      };
    }
  }

  const conMod = computeAbilityModifier(computeEffectiveAbilityScore(dndData.abilityScores.con));
  const prevChassis = aggregateProgressionChassis(dndData.tracks, conMod, dndData.levelAdjustment ?? 0);
  const nextCharLevel = prevChassis.totalHD + 1;

  const combinedAcfs = [...(dndData.selectedAcfs ?? []), ...(choice.selectedAcfs ?? [])];
  const rulesetOptions = resolveDnD35eRulesetOptions(state.campaign);

  // Compute domain availability including any bonus domains granted strictly at this new class level
  const prevLevelFeatures =
    nextClassLevel > 1 ? collectClassFeaturesUpToLevel(classDef, nextClassLevel - 1, combinedAcfs) : [];
  const nextLevelFeatures = collectClassFeaturesUpToLevel(classDef, nextClassLevel, combinedAcfs);
  const newlyGainedFeatures = nextLevelFeatures.filter((f) => !prevLevelFeatures.includes(f));
  const availableDomains = new Set<string>([...(dndData.domains ?? []), ...(choice.addedDomains ?? [])]);
  let maxPowerTradeCount = 0;
  const excludedPowerTradeDomains = new Set<string>();
  for (const fId of newlyGainedFeatures) {
    const detail = classDef.featureDetails[fId];
    if (!detail) continue;
    if (
      detail.grantsBonusDomain?.preferredDomainId &&
      !availableDomains.has(detail.grantsBonusDomain.preferredDomainId)
    ) {
      availableDomains.add(detail.grantsBonusDomain.preferredDomainId);
    }
    if (detail.domainPowerTradeOption) {
      maxPowerTradeCount = Math.max(maxPowerTradeCount, detail.domainPowerTradeOption.maxTrades);
      for (const exDom of detail.domainPowerTradeOption.excludedDomainIds) {
        excludedPowerTradeDomains.add(exDom);
      }
    }
  }

  for (const domId of choice.tradedDomainPowers ?? []) {
    if (!availableDomains.has(domId)) {
      return { state, success: false, errorReason: `Cannot trade granted power of unowned domain "${domId}".` };
    }
    if (excludedPowerTradeDomains.has(domId)) {
      return { state, success: false, errorReason: `Cannot sacrifice granted power of restricted domain "${domId}".` };
    }
    if ((dndData.tradedDomainPowers ?? []).includes(domId)) {
      return { state, success: false, errorReason: `Granted power of domain "${domId}" has already been traded.` };
    }
  }
  if ((choice.tradedDomainPowers?.length ?? 0) > maxPowerTradeCount) {
    return {
      state,
      success: false,
      errorReason: `Requested ${choice.tradedDomainPowers?.length ?? 0} domain power trade(s), but max allowed is ${maxPowerTradeCount}.`
    };
  }

  const cumulativeTradedPowers = new Set<string>([
    ...(dndData.tradedDomainPowers ?? []),
    ...(choice.tradedDomainPowers ?? [])
  ]);
  for (const trade of choice.tradedDomainsForDevotion ?? []) {
    if (!availableDomains.has(trade.domainId)) {
      return {
        state,
        success: false,
        errorReason: `Cannot trade unowned domain "${trade.domainId}" for Devotion feat.`
      };
    }
    if (!rulesetOptions.allowRelaxedDomainTradeOrder && cumulativeTradedPowers.has(trade.domainId)) {
      return {
        state,
        success: false,
        errorReason: `Domain "${trade.domainId}" already had its granted power traded and cannot be sacrificed for ${trade.devotionFeatId} under strict RAW.`
      };
    }
    const devFeatDef = sysContent.feats?.[trade.devotionFeatId];
    if (!devFeatDef || devFeatDef.devotionForDomainId !== trade.domainId) {
      return {
        state,
        success: false,
        errorReason: `Feat "${trade.devotionFeatId}" is not a valid Devotion trade for domain "${trade.domainId}".`
      };
    }
  }

  const ownedAcq = buildOwnedFeatAcquisitionLevelMap(dndData);
  const allowedFeatSlots = computeLevelUpFeatSlots(
    classDef,
    nextClassLevel,
    nextCharLevel,
    combinedAcfs,
    choice.tradedDomainPowers?.length ?? 0,
    {
      featRegistry: sysContent.feats,
      ownedFeatAcquisitionLevels: ownedAcq,
      currentSelectedFeats: choice.selectedFeats,
      suppressedIds: dndData.suppressedBundleIds,
      appliedTemplateIds: dndData.appliedTemplateIds,
      templateRegistry: sysContent.templates
    }
  );
  if (choice.selectedFeats.length > allowedFeatSlots.length) {
    return {
      state,
      success: false,
      errorReason: `${classDef.name} level ${nextClassLevel} (HD ${nextCharLevel}) grants ${allowedFeatSlots.length} feat slot(s), but ${choice.selectedFeats.length} feat(s) were supplied.`
    };
  }

  // Validate Maneuver, Stance, Swapped Maneuver, and parameterized maneuver-granting / maxRepeats feats via SPOC #6
  if (
    (choice.selectedManeuvers?.length ?? 0) > 0 ||
    (choice.selectedStances?.length ?? 0) > 0 ||
    choice.swappedManeuver !== undefined
  ) {
    const maneuverValidation = validateActorManeuverAndStanceSelections({
      classDef,
      prevClassLevel: existingTrack ? existingTrack.levels : 0,
      nextClassLevel,
      existingKnownManeuvers: dndData.knownManeuvers ?? [],
      existingKnownStances: dndData.knownStances ?? [],
      selectedManeuvers: choice.selectedManeuvers ?? [],
      selectedStances: choice.selectedStances ?? [],
      ...(choice.swappedManeuver !== undefined ? { swappedManeuver: choice.swappedManeuver } : {}),
      requireFullQuota: false,
      buildPrereqContext: (accM, accS) =>
        buildPostLevelUpPrerequisiteContext(dndData, choice, classDef, sysContent, [], accM, accS),
      sysContent
    });
    if (!maneuverValidation.valid) {
      return {
        state,
        success: false,
        errorReason: maneuverValidation.reason ?? 'Invalid martial maneuver or stance selection.'
      };
    }
  }

  const accumulatedFeatsForValidation: string[] = [];
  for (const rawFeat of choice.selectedFeats) {
    const featPrereqCtx = buildPostLevelUpPrerequisiteContext(
      dndData,
      choice,
      classDef,
      sysContent,
      accumulatedFeatsForValidation,
      choice.selectedManeuvers ?? [],
      choice.selectedStances ?? []
    );
    const featCheck = validateManeuverGrantingFeats([rawFeat], featPrereqCtx.feats, featPrereqCtx, sysContent);
    if (!featCheck.valid) {
      return {
        state,
        success: false,
        errorReason: featCheck.reason ?? 'Invalid feat selection.'
      };
    }
    accumulatedFeatsForValidation.push(rawFeat);
  }

  const rawRoll =
    choice.hpMethod === 'roll'
      ? evaluateDiceExpression(`1d${classDef.hitDieSides}`).total
      : dndFloor(classDef.hitDieSides / 2) + 1;

  const flatLearnedSpells = new Set<string>(choice.learnedSpells ?? []);
  if (choice.learnedSpellsByClass) {
    for (const spList of Object.values(choice.learnedSpellsByClass)) {
      for (const spId of spList) flatLearnedSpells.add(spId);
    }
  }

  const newRecord: DnD35CharacterLevelRecord = {
    characterLevel: nextCharLevel,
    classId: classDef.id,
    classLevel: nextClassLevel,
    entryKind: isRacialHd ? 'racial_hd' : 'class',
    hpRolled: rawRoll,
    ...(choice.abilityScoreIncrease !== undefined ? { abilityScoreIncrease: choice.abilityScoreIncrease } : {}),
    addedSkillRanks: choice.addedSkillRanks,
    ...(choice.selectedSkillTricks !== undefined && choice.selectedSkillTricks.length > 0
      ? { selectedSkillTricks: choice.selectedSkillTricks }
      : {}),
    selectedFeats: choice.selectedFeats,
    selectedAcfs: choice.selectedAcfs ?? [],
    learnedSpells: Array.from(flatLearnedSpells),
    ...(choice.combatStyle !== undefined ? { combatStyle: choice.combatStyle } : {}),
    ...(choice.favoredEnemyAdded !== undefined ? { favoredEnemyAdded: choice.favoredEnemyAdded } : {}),
    ...(choice.favoredEnemyBoosted !== undefined ? { favoredEnemyBoosted: choice.favoredEnemyBoosted } : {}),
    ...(choice.rogueSpecialAbility !== undefined ? { rogueSpecialAbility: choice.rogueSpecialAbility } : {}),
    ...(choice.animalCompanionId !== undefined ? { animalCompanionId: choice.animalCompanionId } : {}),
    ...(choice.advancedSpellcastingClassIds !== undefined
      ? { advancedSpellcastingClassIds: choice.advancedSpellcastingClassIds }
      : {}),
    ...(choice.learnedSpellsByClass !== undefined ? { learnedSpellsByClass: choice.learnedSpellsByClass } : {}),
    ...(choice.addedDomains !== undefined && choice.addedDomains.length > 0
      ? { addedDomains: choice.addedDomains }
      : {}),
    ...(choice.tradedDomainPowers !== undefined && choice.tradedDomainPowers.length > 0
      ? { tradedDomainPowers: choice.tradedDomainPowers }
      : {}),
    ...(choice.tradedDomainsForDevotion !== undefined && choice.tradedDomainsForDevotion.length > 0
      ? { tradedDomainsForDevotion: choice.tradedDomainsForDevotion }
      : {}),
    ...(choice.selectedManeuvers !== undefined && choice.selectedManeuvers.length > 0
      ? { selectedManeuvers: choice.selectedManeuvers }
      : {}),
    ...(choice.selectedStances !== undefined && choice.selectedStances.length > 0
      ? { selectedStances: choice.selectedStances }
      : {}),
    ...(choice.readiedManeuvers !== undefined && choice.readiedManeuvers.length > 0
      ? { readiedManeuvers: choice.readiedManeuvers }
      : {}),
    ...(choice.swappedManeuver !== undefined ? { swappedManeuver: choice.swappedManeuver } : {}),
    ...(choice.featManeuverClassBindings !== undefined && Object.keys(choice.featManeuverClassBindings).length > 0
      ? { featManeuverClassBindings: choice.featManeuverClassBindings }
      : {})
  };

  let prevHistory = dndData.levelHistory ?? [];
  if (prevHistory.length === 0) {
    let charLvl = 1;
    const synthesized: DnD35CharacterLevelRecord[] = [];
    for (const track of dndData.tracks) {
      if (track.trackCategory === 'racial_hd' || sysContent.classes[track.trackId]) {
        const isRhd = track.trackCategory === 'racial_hd' || sysContent.classes[track.trackId] === undefined;
        for (let l = 1; l <= track.levels; l++) {
          synthesized.push({
            characterLevel: charLvl++,
            classId: track.trackId,
            classLevel: l,
            entryKind: isRhd ? 'racial_hd' : 'class',
            hpRolled: track.hitDieSides,
            addedSkillRanks: {},
            selectedFeats: [],
            selectedAcfs: [],
            learnedSpells: []
          });
        }
      }
    }
    prevHistory = synthesized;
  }
  const updatedHistory = [...prevHistory, newRecord];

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

  const dataWithSoulmelds =
    choice.selectedSoulmelds && choice.selectedSoulmelds.length > 0
      ? {
          ...updatedData,
          shapedSoulmelds: Array.from(new Set([...(updatedData.shapedSoulmelds ?? []), ...choice.selectedSoulmelds]))
        }
      : updatedData;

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
