import { computeAbilityModifier } from './abilities.ts';
import { countBaseFeatOccurrences, lookupInitiatorMatrixCount } from './combat/initiator.ts';
import { parseParameterizedFeatId, resolveParameterizedClassFeatureOptions } from './effect_bundle.ts';
import { evaluatePrerequisiteAST, type PrerequisiteEvalContext } from './prerequisites.ts';
import {
  calculateLevelSkillPointBudget,
  calculateSkillAllocationCost,
  type CharacterCreationDraft,
  computeCreationDraftEclSummary,
  computeFirstLevelFeatSlotBudget,
  computeSelectedFeatsBonusSkillPoints,
  getEffectiveClassSkillIds,
  getSkillMaxRanks,
  isFeatAllowedInSlot,
  resolveClassOrRacialHdDefinition,
  resolveClassStartingWealthCp,
  STARTING_EQUIPMENT_PACKAGES
} from './builder/builder_core.ts';
import { buildCreationDraftPrerequisiteContext } from './builder/builder_prereq_context.ts';
import { computeClassSpellSelectionBudget, isSpellSelectableForDraft } from './builder/builder_spells.ts';
import { collectClassFeaturesUpToLevel } from './progression.ts';
import type { DnD35Alignment } from './types/dnd35e.types.ts';
import type { DnD35SystemContent } from './types/dnd35e_system.types.ts';

export * from './builder/builder_core.ts';
export * from './builder/builder_spells.ts';
export * from './builder/builder_validation.ts';
export * from './builder/builder_hydrator_creation.ts';
export * from './builder/builder_hydrator_levelup.ts';

/**
 * Sanitizes a `CharacterCreationDraft` whenever `raceId`, `classId`, `domains`, or `prohibitedSchools` changes.
 */
export function sanitizeDraftOnRaceOrClassChange(
  draft: CharacterCreationDraft,
  sysContent: DnD35SystemContent
): CharacterCreationDraft {
  const raceDef = sysContent.races[draft.raceId];
  const { classDef } = resolveClassOrRacialHdDefinition(draft.classId, raceDef, sysContent);
  if (!raceDef || !classDef) return draft;

  const tiers = raceDef.rhdProgression?.tiers ?? [];
  const validTierId =
    tiers.length > 0
      ? draft.dragonAgeCategoryId && tiers.some((t) => t.tierId === draft.dragonAgeCategoryId)
        ? draft.dragonAgeCategoryId
        : tiers[0]?.tierId
      : undefined;
  const startingRacialHdCount =
    tiers.length > 0 || (raceDef.rhdProgression?.baseHdCount ?? 0) > 0 ? draft.startingRacialHdCount : undefined;
  const filteredTemplates = (draft.templateIds ?? []).filter((tplId) => {
    const tpl = sysContent.templates?.[tplId];
    const allowedTypes = tpl?.targetCreatureTypes ?? [];
    return tpl !== undefined && (allowedTypes.length === 0 || allowedTypes.includes(raceDef.creatureType));
  });

  const allowedAlignments = classDef.allowedAlignments;
  const alignment: DnD35Alignment =
    allowedAlignments && allowedAlignments.length > 0 && !allowedAlignments.includes(draft.alignment)
      ? allowedAlignments[0]!
      : draft.alignment;

  const hasArcaneSchoolBase = classDef.supportsArcaneSchoolSpecialization === true;
  const arcaneSchool = hasArcaneSchoolBase ? (draft.arcaneSchool ?? 'universal') : undefined;

  const selectedAcfs = draft.selectedAcfs.filter((id) => {
    const acf = classDef.acfSwaps.find((a) => a.acfId === id && a.level === 1);
    if (!acf) return false;
    if (acf.requiredArcaneSchool && arcaneSchool !== acf.requiredArcaneSchool) {
      return false;
    }
    return true;
  });
  const activeFeatures = collectClassFeaturesUpToLevel(classDef, 1, selectedAcfs);

  const domainQuota =
    classDef.grantsDomainCount ??
    (activeFeatures.some((fId) => classDef.featureDetails?.[fId]?.grantsChoiceKind === 'domains') ? 2 : 0);
  const grantsFamiliar = activeFeatures.some(
    (fId) => classDef.featureDetails?.[fId]?.scalingPoolContribution?.poolId === 'familiar_master_effective_level'
  );
  const grantsAnimalCompanion = activeFeatures.some((fId) => {
    const contrib = classDef.featureDetails?.[fId]?.scalingPoolContribution;
    return contrib?.poolId === 'animal_companion_effective_level' && (contrib.minClassLevel ?? 1) <= 1;
  });
  const hasArcaneSchool = classDef.supportsArcaneSchoolSpecialization === true;
  const hasFavoredEnemy = activeFeatures.some(
    (fId) => classDef.featureDetails?.[fId]?.grantsChoiceKind === 'favored_enemy'
  );

  const domains = domainQuota > 0 ? draft.domains.slice(0, domainQuota) : [];
  const needsFavoredWeapon = domains.some(
    (dId) => sysContent.domains[dId]?.grantsDeityFavoredWeaponProficiencyAndFocus === true
  );
  const deityDef = draft.deityId ? sysContent.deities?.[draft.deityId] : undefined;
  const deityFavoredWeaponId = needsFavoredWeapon
    ? (draft.deityFavoredWeaponId ??
      deityDef?.favoredWeaponId ??
      Object.values(sysContent.deities ?? {}).find((d) => domains.some((dom) => d.domains.includes(dom)))
        ?.favoredWeaponId)
    : undefined;
  const familiarId = grantsFamiliar ? draft.familiarId : undefined;
  const fallbackCompanionRaceId =
    classDef.defaultAnimalCompanionId ??
    Object.values(sysContent.races ?? {}).find((r) => r.creatureType === 'animal')?.id;
  const animalCompanionId = grantsAnimalCompanion ? (draft.animalCompanionId ?? fallbackCompanionRaceId) : undefined;
  const prohibitedSchools = hasArcaneSchool && arcaneSchool !== 'universal' ? draft.prohibitedSchools : [];
  const favoredEnemyType = hasFavoredEnemy ? (draft.favoredEnemyType ?? 'undead') : undefined;

  const { dragonAgeCategoryId: _oldAgeId, startingRacialHdCount: _oldRhdCount, ...draftBase } = draft;
  const draftPreSkill: CharacterCreationDraft = {
    ...draftBase,
    ...(validTierId !== undefined ? { dragonAgeCategoryId: validTierId } : {}),
    ...(startingRacialHdCount !== undefined ? { startingRacialHdCount } : {}),
    ...(filteredTemplates.length > 0 ? { templateIds: filteredTemplates } : { templateIds: [] })
  };
  const eclSummary = computeCreationDraftEclSummary(draftPreSkill, sysContent);

  const classSkills = getEffectiveClassSkillIds(classDef, domains, sysContent, draft.selectedFeats);
  const intAdj = eclSummary.combinedAbilityAdjustments.int;
  const intMod = computeAbilityModifier(draft.baseAbilityScores.int + intAdj);
  const totalHd = eclSummary.totalHd;
  const budget =
    calculateLevelSkillPointBudget(
      classDef.skillPointsPerLevel,
      intMod,
      true,
      raceDef.extraSkillPointsFirstLevel,
      raceDef.extraSkillPointsPerLevel
    ) + computeSelectedFeatsBonusSkillPoints(draft.selectedFeats, sysContent);

  const clampedRanks: Record<string, number> = {};
  for (const [skillId, ranks] of Object.entries(draft.skillRanks)) {
    if (ranks <= 0) continue;
    const isClass = classSkills.includes(skillId);
    const maxCap = getSkillMaxRanks(totalHd, isClass);
    const clamped = Math.min(ranks, maxCap);
    const finalized = isClass ? Math.floor(clamped) : Math.floor(clamped * 2) / 2;
    if (finalized > 0) {
      clampedRanks[skillId] = finalized;
    }
  }
  const newCost = calculateSkillAllocationCost(clampedRanks, classSkills);
  const skillRanks = newCost <= budget ? clampedRanks : {};

  const sanitizedChoiceValues: Record<string, string> = {};
  if (draft.classFeatureChoiceValues) {
    for (const fId of activeFeatures) {
      const detail = classDef.featureDetails?.[fId];
      if (!detail?.parameterizedChoice) continue;
      const chosen = draft.classFeatureChoiceValues[fId];
      if (!chosen) continue;
      const allowed = resolveParameterizedClassFeatureOptions(detail, classDef, draft.classFeatureChoiceValues);
      if (allowed.includes(chosen)) sanitizedChoiceValues[fId] = chosen;
    }
  }

  const intermediateDraft: CharacterCreationDraft = {
    ...draftPreSkill,
    alignment,
    selectedAcfs,
    domains,
    deityFavoredWeaponId,
    familiarId,
    animalCompanionId,
    arcaneSchool,
    prohibitedSchools,
    favoredEnemyType,
    skillRanks,
    ...(Object.keys(sanitizedChoiceValues).length > 0 ? { classFeatureChoiceValues: sanitizedChoiceValues } : {})
  };

  const featBudget = computeFirstLevelFeatSlotBudget(
    raceDef,
    classDef,
    selectedAcfs,
    draft.selectedFeats,
    sysContent.feats
  );
  const selectedFeats: string[] = [];
  for (const featId of draft.selectedFeats) {
    if (selectedFeats.length >= featBudget.totalSlots) break;
    const slot = featBudget.slots[selectedFeats.length];
    const { baseFeatId, targetId } = parseParameterizedFeatId(featId);
    const featDef = sysContent.feats[baseFeatId];
    if (!featDef) continue;
    if (slot && !isFeatAllowedInSlot(featDef, slot)) continue;
    if (featDef.repeatable?.mode === 'targeted' && !targetId) continue;
    const baseCtx = buildCreationDraftPrerequisiteContext(intermediateDraft, sysContent, selectedFeats);
    if (featDef.repeatable?.mode !== 'stacking' && baseCtx.feats.includes(featId)) continue;
    if (
      featDef.repeatable?.maxRepeats !== undefined &&
      countBaseFeatOccurrences(baseCtx.feats, baseFeatId) >= featDef.repeatable.maxRepeats
    ) {
      continue;
    }
    const ctxWithTarget: PrerequisiteEvalContext = targetId ? { ...baseCtx, targetId } : baseCtx;
    if (
      slot?.ignorePrerequisites ||
      !featDef.prerequisites ||
      evaluatePrerequisiteAST(featDef.prerequisites, ctxWithTarget)
    ) {
      selectedFeats.push(featId);
    }
  }

  const spellBudget = computeClassSpellSelectionBudget(
    classDef,
    0,
    1,
    intMod,
    prohibitedSchools,
    domains,
    [],
    sysContent,
    alignment
  );

  const knownSpells =
    spellBudget.maxCastableLevel >= 0
      ? draft.knownSpells.filter((spellId) => {
          const spell = sysContent.spells[spellId];
          if (!spell) return false;
          return isSpellSelectableForDraft(
            spell,
            classDef.id,
            spellBudget.maxCastableLevel,
            prohibitedSchools,
            domains,
            alignment,
            sysContent.domains,
            { classDef }
          ).selectable;
        })
      : [];

  const currentPkg = STARTING_EQUIPMENT_PACKAGES.find((p) => p.id === draft.equipmentPackageId);
  const shouldSyncClassPkg =
    !currentPkg ||
    (currentPkg.recommendedClassIds !== undefined && !currentPkg.recommendedClassIds.includes(classDef.id));
  const resolvedPkgId =
    shouldSyncClassPkg && classDef.defaultStartingPackageId
      ? classDef.defaultStartingPackageId
      : (currentPkg?.id ?? classDef.defaultStartingPackageId ?? 'martial_vanguard');
  const budgetBelongsToCurrentClass =
    draft.customStartingBudgetClassId === undefined || draft.customStartingBudgetClassId === classDef.id;
  const keepRolledBudget =
    draft.customStartingBudgetRolled === true &&
    budgetBelongsToCurrentClass &&
    draft.customStartingBudgetCp !== undefined;
  const nextCustomBudgetCp = keepRolledBudget ? draft.customStartingBudgetCp : resolveClassStartingWealthCp(classDef);

  const initProf = classDef.initiatorProfile;
  const maxL1Maneuvers = initProf ? lookupInitiatorMatrixCount(initProf.maneuversKnownByLevel, 1) : 0;
  const maxL1Stances = initProf ? lookupInitiatorMatrixCount(initProf.stancesKnownByLevel, 1) : 0;
  const selectedManeuvers = initProf
    ? (draft.selectedManeuvers ?? [])
        .filter((id) => {
          const m = sysContent.maneuvers?.[id];
          return (
            m !== undefined &&
            m.maneuverType !== 'stance' &&
            m.level <= 1 &&
            initProf.disciplines.includes(m.discipline)
          );
        })
        .slice(0, maxL1Maneuvers)
    : [];
  const selectedStances = initProf
    ? (draft.selectedStances ?? [])
        .filter((id) => {
          const m = sysContent.maneuvers?.[id];
          return (
            m !== undefined &&
            m.maneuverType === 'stance' &&
            m.level <= 1 &&
            initProf.disciplines.includes(m.discipline)
          );
        })
        .slice(0, maxL1Stances)
    : [];

  return {
    ...intermediateDraft,
    selectedFeats,
    knownSpells,
    selectedManeuvers,
    selectedStances,
    equipmentPackageId: resolvedPkgId,
    ...(draft.customStartingBudgetCp !== undefined || draft.equipmentMode === 'custom'
      ? {
          customStartingBudgetCp: nextCustomBudgetCp,
          customStartingBudgetRolled: keepRolledBudget,
          customStartingBudgetClassId: classDef.id
        }
      : {})
  };
}
