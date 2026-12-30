import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import {
  collectActorTacticalDeckPolicies,
  computeActorInitiatorLevel,
  computeClassInitiatorLevel,
  countKnownManeuversByDiscipline
} from '../combat/initiator.ts';
import { buildFeatCountsAsMap, isActorPsionicCreature, type PrerequisiteEvalContext } from '../prerequisites.ts';
import { computeActorManifesterLevel } from '../magic/psionics_scaling.ts';
import {
  aggregateProgressionChassis,
  buildHitDieTrackFromClass,
  collectClassFeaturesUpToLevel
} from '../progression.ts';
import { collectClassChoiceFeats } from '../progression/ledger_choices.ts';
import { evaluateRacialModifiers } from '../races.ts';
import { projectDnD35ActorSemanticTags, resolveActorAgeCategoryProjection } from '../semantic_tags.ts';
import type { AbilityId, DnD35CharacterLevelRecord, DnD35EntityData, HitDieTrack } from '../types/dnd35e.types.ts';
import type { DnD35ClassDefinition, DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { LevelUpChoice } from './builder_core.ts';
import {
  collectActorNaturalWeaponIds,
  computeActorSpellcastingPrereqMetrics,
  computeEffectiveSpellResistanceForPrereqs,
  computeMaxSlaCasterLevel,
  countActorNaturalAttacks,
  countFeatsByCategoryAndTag,
  countMetamagicAndItemCreationFeats,
  resolveAnatomyHandCount
} from './builder_prereq_helpers.ts';
import { collectActorProficiencies } from './builder_prereq_proficiencies.ts';

/**
 * Builds a forward-projected `PrerequisiteEvalContext` representing the actor *after* applying the current level-up
 * choice (ability score increase, advanced class BAB/saves, added skill ranks, and feats granted or selected this level).
 *
 * @param dndData Current entity data before level-up.
 * @param choice The current level-up selection.
 * @param classDef Class definition of the advancing class.
 * @param sysContent Complete system content.
 * @param accumulatedFeatsThisLevel Feats chosen in earlier slots of the same level-up.
 * @returns Post-level-up `PrerequisiteEvalContext`.
 */
export function buildPostLevelUpPrerequisiteContext(
  dndData: DnD35EntityData,
  choice: LevelUpChoice,
  classDef: DnD35ClassDefinition,
  sysContent: DnD35SystemContent,
  accumulatedFeatsThisLevel: ReadonlyArray<string> = [],
  accumulatedManeuversThisLevel: ReadonlyArray<string> = [],
  accumulatedStancesThisLevel: ReadonlyArray<string> = []
): PrerequisiteEvalContext {
  const abilityScores: Record<AbilityId, number | null> = {
    str: computeEffectiveAbilityScore(dndData.abilityScores.str),
    dex: computeEffectiveAbilityScore(dndData.abilityScores.dex),
    con: computeEffectiveAbilityScore(dndData.abilityScores.con),
    int: computeEffectiveAbilityScore(dndData.abilityScores.int),
    wis: computeEffectiveAbilityScore(dndData.abilityScores.wis),
    cha: computeEffectiveAbilityScore(dndData.abilityScores.cha)
  };
  if (choice.abilityScoreIncrease && abilityScores[choice.abilityScoreIncrease] !== null) {
    abilityScores[choice.abilityScoreIncrease] = (abilityScores[choice.abilityScoreIncrease] as number) + 1;
  }

  const existingTrack = dndData.tracks.find((t) => t.trackId === classDef.id);
  const nextClassLevel = (existingTrack ? existingTrack.levels : 0) + 1;
  const isRacialHdTrack = sysContent.classes[classDef.id] === undefined;
  const buildSimulatedTrack = (lvls: number): HitDieTrack => ({
    ...buildHitDieTrackFromClass(classDef, lvls),
    ...(isRacialHdTrack ? { trackCategory: 'racial_hd' as const } : {})
  });

  const simulatedTracks: HitDieTrack[] = dndData.tracks.map((t) =>
    t.trackId === classDef.id ? buildSimulatedTrack(nextClassLevel) : t
  );
  if (!existingTrack) {
    simulatedTracks.push(buildSimulatedTrack(1));
  }

  const conMod = computeAbilityModifier(abilityScores.con);
  const chassis = aggregateProgressionChassis(simulatedTracks, conMod, dndData.levelAdjustment ?? 0);

  const simulatedSkills: Record<string, number> = { ...dndData.skillRanks };
  for (const [skillId, ranks] of Object.entries(choice.addedSkillRanks)) {
    if (ranks > 0) {
      simulatedSkills[skillId] = (simulatedSkills[skillId] ?? 0) + ranks;
    }
  }

  const activeFeatures = collectClassFeaturesUpToLevel(classDef, nextClassLevel, [
    ...(dndData.selectedAcfs ?? []),
    ...(choice.selectedAcfs ?? [])
  ]);
  const combinedActiveFeatures = Array.from(new Set([...(dndData.activeClassFeatures ?? []), ...activeFeatures]));
  const combinedDomainSet = new Set<string>([...(dndData.domains ?? []), ...(choice.addedDomains ?? [])]);
  const devotionFeatsFromTrade: string[] = [];
  for (const trade of choice.tradedDomainsForDevotion ?? []) {
    combinedDomainSet.delete(trade.domainId);
    devotionFeatsFromTrade.push(trade.devotionFeatId);
  }
  const combinedDomains = Array.from(combinedDomainSet);
  const combinedTradedPowers = Array.from(
    new Set([...(dndData.tradedDomainPowers ?? []), ...(choice.tradedDomainPowers ?? [])])
  );
  const simulatedDndForTags: DnD35EntityData = {
    ...dndData,
    tracks: simulatedTracks,
    activeClassFeatures: combinedActiveFeatures,
    domains: combinedDomains,
    tradedDomainPowers: combinedTradedPowers,
    skillRanks: simulatedSkills,
    feats: Array.from(new Set([...(dndData.feats ?? []), ...accumulatedFeatsThisLevel, ...devotionFeatsFromTrade]))
  };
  const raceDef = dndData.raceId ? sysContent.races[dndData.raceId] : undefined;
  const racialTags = raceDef ? evaluateRacialModifiers(raceDef, dndData.suppressedBundleIds).grantedTags : [];
  const activeTags = projectDnD35ActorSemanticTags(
    simulatedDndForTags,
    racialTags,
    undefined,
    sysContent.classes,
    sysContent.skills,
    sysContent.domains,
    sysContent.feats
  );

  const choiceFeats = collectClassChoiceFeats(
    combinedActiveFeatures,
    combinedDomains,
    choice.deityFavoredWeaponId ?? dndData.deityFavoredWeaponId,
    choice.combatStyle ?? dndData.combatStyle,
    choice.familiarId ?? dndData.familiarId,
    dndData.companions,
    dndData.scalingPools ?? {},
    [...(dndData.rogueSpecialAbilities ?? []), ...(choice.rogueSpecialAbility ? [choice.rogueSpecialAbility] : [])],
    sysContent,
    activeTags,
    combinedTradedPowers
  );

  const simulatedFeats: string[] = [
    ...(dndData.feats ?? []),
    ...choiceFeats,
    ...accumulatedFeatsThisLevel,
    ...devotionFeatsFromTrade
  ];
  for (const featKey of activeFeatures) {
    const featDetail = classDef.featureDetails[featKey];
    if (featDetail?.grantedFeats) {
      simulatedFeats.push(...featDetail.grantedFeats);
    }
  }
  const deduplicatedFeats = Array.from(new Set(simulatedFeats));

  const classLevels: Record<string, number> = {};
  let characterLevel = 0;
  for (const track of simulatedTracks) {
    if (track.levels > 0) {
      characterLevel += track.levels;
      if (track.trackCategory !== 'racial_hd') {
        classLevels[track.trackId] = (classLevels[track.trackId] ?? 0) + track.levels;
      }
    }
  }
  for (const track of simulatedTracks) {
    if (track.levels <= 0) continue;
    const tDef = sysContent.classes[track.trackId];
    if (!tDef) continue;
    const features = collectClassFeaturesUpToLevel(tDef, track.levels, [
      ...(dndData.selectedAcfs ?? []),
      ...(choice.selectedAcfs ?? [])
    ]);
    for (const fId of features) {
      const contrib = tDef.featureDetails[fId]?.effectiveClassLevelContribution;
      if (!contrib || track.levels < contrib.minClassLevel) continue;
      const computed = Math.max(0, track.levels + contrib.offset);
      const existing = classLevels[contrib.targetClassId] ?? 0;
      classLevels[contrib.targetClassId] = existing + computed;
    }
  }
  characterLevel = Math.max(1, characterLevel);
  const featCounts = countFeatsByCategoryAndTag(deduplicatedFeats, sysContent);

  const profs = collectActorProficiencies(
    simulatedTracks,
    sysContent.classes,
    dndData.raceId,
    deduplicatedFeats,
    activeTags,
    combinedDomains,
    choice.deityFavoredWeaponId ?? dndData.deityFavoredWeaponId,
    sysContent
  );

  const simulatedHistory: DnD35CharacterLevelRecord[] = [
    ...(dndData.levelHistory ?? []),
    {
      characterLevel,
      classId: classDef.id,
      classLevel: nextClassLevel,
      hpRolled: 1,
      addedSkillRanks: choice.addedSkillRanks,
      selectedFeats: choice.selectedFeats,
      selectedAcfs: choice.selectedAcfs ?? [],
      learnedSpells: choice.learnedSpells ?? [],
      ...(choice.advancedPrestigeTargets !== undefined && Object.keys(choice.advancedPrestigeTargets).length > 0
        ? { advancedPrestigeTargets: choice.advancedPrestigeTargets }
        : {}),
      ...(choice.learnedSpellsByClass !== undefined ? { learnedSpellsByClass: choice.learnedSpellsByClass } : {})
    }
  ];

  const castingMetrics = computeActorSpellcastingPrereqMetrics(
    simulatedTracks,
    sysContent.classes,
    simulatedHistory,
    dndData.spellbooksByClass,
    combinedDomains,
    choice.learnedSpells ? { classId: classDef.id, spellIds: choice.learnedSpells } : undefined,
    sysContent
  );

  const handCount = resolveAnatomyHandCount(dndData.anatomyBodyPlan);
  const ageProj = resolveActorAgeCategoryProjection(simulatedDndForTags, sysContent.classes);

  return {
    abilityScores,
    totalBab: chassis.totalBab,
    baseSaves: chassis.baseSaves,
    skillRanks: simulatedSkills,
    feats: deduplicatedFeats,
    tags: activeTags,
    casterLevel: castingMetrics.casterLevel,
    sizeCategory: dndData.sizeCategory,
    ...(dndData.alignment !== undefined ? { alignment: dndData.alignment } : {}),
    ...(dndData.raceId !== undefined ? { raceId: dndData.raceId } : {}),
    maxArcaneSpellLevel: castingMetrics.maxArcaneSpellLevel,
    maxDivineSpellLevel: castingMetrics.maxDivineSpellLevel,
    maxPreparedArcaneSpellLevel: castingMetrics.maxPreparedArcaneSpellLevel,
    maxSpontaneousArcaneSpellLevel: castingMetrics.maxSpontaneousArcaneSpellLevel,
    maxPreparedDivineSpellLevel: castingMetrics.maxPreparedDivineSpellLevel,
    maxSpontaneousDivineSpellLevel: castingMetrics.maxSpontaneousDivineSpellLevel,
    classLevels,
    characterLevel,
    proficientWeaponCategories: profs.proficientWeaponCategories,
    proficientWeaponIds: profs.proficientWeaponIds,
    proficientArmorCategories: profs.proficientArmorCategories,
    proficientShieldCategories: profs.proficientShieldCategories,
    naturalAttackCount: countActorNaturalAttacks(dndData),
    naturalWeaponIds: collectActorNaturalWeaponIds(dndData.naturalWeapons),
    handCount,
    naturalArmorBonus: dndData.naturalArmorBonus,
    flySpeedFt: dndData.movementModes?.fly ?? 0,
    maxSlaCasterLevel: computeMaxSlaCasterLevel(simulatedDndForTags, characterLevel, sysContent),
    metamagicOrItemCreationFeatCount: countMetamagicAndItemCreationFeats(deduplicatedFeats, sysContent),
    featCountByCategory: featCounts.featCountByCategory,
    featCountByTag: featCounts.featCountByTag,
    ...(dndData.scalingPools !== undefined ? { scalingPools: dndData.scalingPools } : {}),
    spellCountBySchool: castingMetrics.spellCountBySchool,
    maxSpellLevelBySchool: castingMetrics.maxSpellLevelBySchool,
    ...(dndData.arcaneSchool !== undefined ? { arcaneSchool: dndData.arcaneSchool } : {}),
    initiatorLevel: (() => {
      if (classDef.initiatorProfile?.deckMode === 'attaches_to_existing') {
        const attachTargetId =
          choice.advancedPrestigeTargets?.martial_initiator ??
          simulatedTracks.find((t) => {
            const p = sysContent.classes[t.trackId]?.initiatorProfile;
            return p !== undefined && p.deckMode !== 'attaches_to_existing';
          })?.trackId;
        return attachTargetId !== undefined
          ? computeClassInitiatorLevel(simulatedTracks, attachTargetId, sysContent)
          : computeClassInitiatorLevel(simulatedTracks, classDef.id, sysContent);
      }
      if (classDef.initiatorProfile !== undefined) {
        return computeClassInitiatorLevel(simulatedTracks, classDef.id, sysContent);
      }
      return computeActorInitiatorLevel({ tracks: simulatedTracks, feats: deduplicatedFeats }, sysContent);
    })(),
    manifesterLevel: computeActorManifesterLevel(simulatedDndForTags, sysContent),
    isPsionicCreature: isActorPsionicCreature({
      manifesterLevel: computeActorManifesterLevel(simulatedDndForTags, sysContent),
      scalingPools: dndData.scalingPools,
      psiLikeAbilityCount: dndData.psiLikeAbilities?.length,
      tags: activeTags
    }),
    ...(dndData.affiliations !== undefined ? { affiliations: dndData.affiliations } : {}),
    knownManeuverCountByDiscipline: countKnownManeuversByDiscipline(
      {
        knownManeuvers: Array.from(
          new Set([
            ...(dndData.knownManeuvers ?? []).filter((id) => id !== choice.swappedManeuver?.removeId),
            ...accumulatedManeuversThisLevel
          ])
        ),
        knownStances: Array.from(new Set([...(dndData.knownStances ?? []), ...accumulatedStancesThisLevel])),
        feats: deduplicatedFeats
      },
      sysContent.maneuvers,
      sysContent.feats
    ),
    tacticalDeckPolicies: collectActorTacticalDeckPolicies(simulatedTracks, sysContent.classes),
    effectiveSpellResistance: computeEffectiveSpellResistanceForPrereqs({
      baseSpellResistance: dndData.spellResistance,
      statModifiers: dndData.statModifiers,
      selfTags: activeTags,
      raceDef,
      templateIds: dndData.appliedTemplateIds,
      featIds: deduplicatedFeats,
      suppressedBundleIds: dndData.suppressedBundleIds,
      characterLevel,
      sysContent
    }),
    ...(ageProj.ageCategoryId !== undefined ? { ageCategoryId: ageProj.ageCategoryId } : {}),
    ...(ageProj.ageCategoryRank !== undefined ? { ageCategoryRank: ageProj.ageCategoryRank } : {}),
    ...(sysContent.feats ? { featCountsAsMap: buildFeatCountsAsMap(sysContent.feats) } : {})
  };
}
