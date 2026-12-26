import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import {
  collectActorTacticalDeckPolicies,
  computeActorInitiatorLevel,
  countKnownManeuversByDiscipline
} from '../combat/initiator.ts';
import { buildFeatCountsAsMap, isActorPsionicCreature, type PrerequisiteEvalContext } from '../prerequisites.ts';
import { computeActorManifesterLevel } from '../magic/psionics_scaling.ts';
import { evaluateRacialModifiers } from '../races.ts';
import { aggregateProgressionChassis, collectClassFeaturesUpToLevel } from '../progression.ts';
import { projectDnD35ActorSemanticTags, resolveActorAgeCategoryProjection } from '../semantic_tags.ts';
import type { AbilityId, DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35ClassDefinition, DnD35SystemContent } from '../types/dnd35e_system.types.ts';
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

export { buildCreationDraftPrerequisiteContext } from './builder_draft_prereq_context.ts';
export { buildPostLevelUpPrerequisiteContext } from './builder_levelup_prereq_context.ts';

/**
 * Builds a `PrerequisiteEvalContext` snapshot for an actor (`DnD35EntityData`) so feats, ACFs,
 * Templates, and Prestige Classes can be validated via `evaluatePrerequisiteAST()`.
 *
 * @param dndData The actor's `DnD35EntityData`.
 * @param classRegistry Loaded D&D 3.5e class definitions.
 * @param sysContent Optional full D&D 3.5e system content.
 * @returns `PrerequisiteEvalContext`.
 */
export function buildPrerequisiteContextForActor(
  dndData: DnD35EntityData,
  classRegistry: Readonly<Record<string, DnD35ClassDefinition>>,
  sysContent?: Readonly<DnD35SystemContent>
): PrerequisiteEvalContext {
  const conMod = computeAbilityModifier(computeEffectiveAbilityScore(dndData.abilityScores.con));
  const chassis = aggregateProgressionChassis(dndData.tracks, conMod, dndData.levelAdjustment ?? 0);
  const abilityScores: Record<AbilityId, number | null> = {
    str: computeEffectiveAbilityScore(dndData.abilityScores.str),
    dex: computeEffectiveAbilityScore(dndData.abilityScores.dex),
    con: computeEffectiveAbilityScore(dndData.abilityScores.con),
    int: computeEffectiveAbilityScore(dndData.abilityScores.int),
    wis: computeEffectiveAbilityScore(dndData.abilityScores.wis),
    cha: computeEffectiveAbilityScore(dndData.abilityScores.cha)
  };

  const raceDefForTags = dndData.raceId ? sysContent?.races[dndData.raceId] : undefined;
  const racialTags = raceDefForTags
    ? evaluateRacialModifiers(raceDefForTags, dndData.suppressedBundleIds).grantedTags
    : [];
  const activeTags = projectDnD35ActorSemanticTags(
    dndData,
    racialTags,
    undefined,
    classRegistry,
    sysContent?.skills,
    sysContent?.domains,
    sysContent?.feats
  );

  const classLevels: Record<string, number> = {};
  let characterLevel = 0;
  for (const track of dndData.tracks) {
    if (track.levels > 0) {
      characterLevel += track.levels;
      if (track.trackCategory !== 'racial_hd') {
        classLevels[track.trackId] = (classLevels[track.trackId] ?? 0) + track.levels;
      }
    }
  }
  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const tDef = classRegistry[track.trackId];
    if (!tDef) continue;
    const features = collectClassFeaturesUpToLevel(tDef, track.levels, dndData.selectedAcfs ?? []);
    for (const fId of features) {
      const contrib = tDef.featureDetails[fId]?.effectiveClassLevelContribution;
      if (!contrib || track.levels < contrib.minClassLevel) continue;
      const computed = Math.max(0, track.levels + contrib.offset);
      const existing = classLevels[contrib.targetClassId] ?? 0;
      classLevels[contrib.targetClassId] = existing + computed;
    }
  }
  characterLevel = Math.max(1, characterLevel);
  const featCounts = countFeatsByCategoryAndTag(dndData.feats, sysContent);

  const profs = collectActorProficiencies(
    dndData.tracks,
    classRegistry,
    dndData.raceId,
    dndData.feats,
    activeTags,
    dndData.domains ?? [],
    dndData.deityFavoredWeaponId,
    sysContent
  );

  const castingMetrics = computeActorSpellcastingPrereqMetrics(
    dndData.tracks,
    classRegistry,
    dndData.levelHistory,
    dndData.spellbooksByClass,
    dndData.domains ?? [],
    undefined,
    sysContent
  );

  const handCount = resolveAnatomyHandCount(dndData.anatomyBodyPlan);
  const ageProj = resolveActorAgeCategoryProjection(dndData, classRegistry);

  return {
    abilityScores,
    totalBab: chassis.totalBab,
    baseSaves: chassis.baseSaves,
    skillRanks: dndData.skillRanks,
    feats: dndData.feats,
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
    maxSlaCasterLevel: computeMaxSlaCasterLevel(dndData, characterLevel, sysContent),
    metamagicOrItemCreationFeatCount: countMetamagicAndItemCreationFeats(dndData.feats, sysContent),
    featCountByCategory: featCounts.featCountByCategory,
    featCountByTag: featCounts.featCountByTag,
    ...(dndData.scalingPools !== undefined ? { scalingPools: dndData.scalingPools } : {}),
    spellCountBySchool: castingMetrics.spellCountBySchool,
    maxSpellLevelBySchool: castingMetrics.maxSpellLevelBySchool,
    ...(dndData.arcaneSchool !== undefined ? { arcaneSchool: dndData.arcaneSchool } : {}),
    initiatorLevel: computeActorInitiatorLevel(dndData, {
      classes: classRegistry,
      ...(sysContent?.feats ? { feats: sysContent.feats } : {})
    }),
    manifesterLevel: computeActorManifesterLevel(dndData, { classes: classRegistry }),
    isPsionicCreature: isActorPsionicCreature({
      manifesterLevel: computeActorManifesterLevel(dndData, { classes: classRegistry }),
      scalingPools: dndData.scalingPools,
      psiLikeAbilityCount: dndData.psiLikeAbilities?.length,
      tags: activeTags
    }),
    ...(dndData.affiliations !== undefined ? { affiliations: dndData.affiliations } : {}),
    knownManeuverCountByDiscipline: countKnownManeuversByDiscipline(dndData, sysContent?.maneuvers, sysContent?.feats),
    tacticalDeckPolicies: collectActorTacticalDeckPolicies(dndData.tracks, classRegistry),
    effectiveSpellResistance: computeEffectiveSpellResistanceForPrereqs({
      baseSpellResistance: dndData.spellResistance,
      statModifiers: dndData.statModifiers,
      selfTags: activeTags,
      raceDef: raceDefForTags,
      templateIds: dndData.appliedTemplateIds,
      featIds: dndData.feats,
      suppressedBundleIds: dndData.suppressedBundleIds,
      characterLevel,
      sysContent
    }),
    ...(ageProj.ageCategoryId !== undefined ? { ageCategoryId: ageProj.ageCategoryId } : {}),
    ...(ageProj.ageCategoryRank !== undefined ? { ageCategoryRank: ageProj.ageCategoryRank } : {}),
    ...(sysContent?.feats ? { featCountsAsMap: buildFeatCountsAsMap(sysContent.feats) } : {})
  };
}
