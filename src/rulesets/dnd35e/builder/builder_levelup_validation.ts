import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import {
  countBaseFeatOccurrences,
  validateActorManeuverAndStanceSelections,
  validateManeuverGrantingFeats
} from '../combat/initiator.ts';
import { isClassProgressionBlocked } from '../combat/invariant_scaling.ts';
import { parseParameterizedFeatId, resolveParameterizedClassFeatureOptions } from '../effect_bundle.ts';
import { evaluatePrerequisiteAST, type PrerequisiteEvalContext } from '../prerequisites.ts';
import {
  computeActorHighestManifestablePowerLevel,
  computeMaxAllowedBonusPowerLevel
} from '../magic/psionics_scaling.ts';
import {
  aggregateProgressionChassis,
  collectClassFeaturesUpToLevel,
  computeEffectiveClassCastingLevel,
  getEligiblePrestigeAdvancementSlots
} from '../progression.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import {
  buildOwnedFeatAcquisitionLevelMap,
  calculateLevelSkillPointBudget,
  calculateSkillAllocationCost,
  computeLevelUpFeatSlots,
  computeSelectedFeatsBonusSkillPoints,
  getEffectiveClassSkillIds,
  isFeatAllowedInSlot,
  resolveClassOrRacialHdDefinition,
  type LevelUpChoice
} from './builder_core.ts';
import { buildPostLevelUpPrerequisiteContext, buildPrerequisiteContextForActor } from './builder_prereq_context.ts';
import { computeClassSpellSelectionBudget, validateClassSpellSelection } from './builder_spells.ts';

/** Hit Dice interval for +1 Ability Score Increases (`4`). */
const ABILITY_SCORE_INCREASE_HD_STEP = 4;

/** Skill point cost required for an illiterate character (e.g. Barbarian) to gain Literacy (`2`). */
const LITERACY_SKILL_POINT_COST = 2;

/** Maximum skill tricks purchasable in a single level-up (`1`). */
const MAX_SKILL_TRICKS_PER_LEVEL = 1;

/** Total skill trick cap divisor (`floor(HD / 2)`). */
const SKILL_TRICK_TOTAL_HD_DIVISOR = 2;

/**
 * Validates a specific step of the Level-Up modal.
 *
 * @param dndData Current actor `DnD35EntityData`.
 * @param choice Current `LevelUpChoice` draft.
 * @param stepKey Step tab identifier (`'class' | 'skills' | 'feats' | 'spells:<classId>'`).
 * @param sysContent Loaded D&D 3.5e system content.
 * @returns Validation result `{ valid, reason? }`.
 */
export function validateLevelUpStep(
  dndData: DnD35EntityData,
  choice: LevelUpChoice,
  stepKey: string,
  sysContent: DnD35SystemContent
): { readonly valid: boolean; readonly reason?: string } {
  const raceDefForClass = dndData.raceId ? sysContent.races[dndData.raceId] : undefined;
  const { classDef } = resolveClassOrRacialHdDefinition(choice.classId, raceDefForClass, sysContent);
  if (!classDef) {
    return { valid: false, reason: 'Please select a valid class to advance.' };
  }

  const conMod = computeAbilityModifier(computeEffectiveAbilityScore(dndData.abilityScores.con));
  const prevChassis = aggregateProgressionChassis(dndData.tracks, conMod, dndData.levelAdjustment ?? 0);
  const newTotalHd = prevChassis.totalHD + 1;
  const existingTrack = dndData.tracks.find((t) => t.trackId === classDef.id);
  const nextClassLevel = (existingTrack ? existingTrack.levels : 0) + 1;

  if (stepKey === 'class') {
    if (isClassProgressionBlocked(dndData, classDef.id)) {
      return {
        valid: false,
        reason: `Advancement in ${classDef.name} is blocked by a violated invariant until atoned.`
      };
    }
    if (nextClassLevel > classDef.maxLevel) {
      return { valid: false, reason: `Already at maximum level (${classDef.maxLevel}) for ${classDef.name}.` };
    }
    if (classDef.allowedAlignments && classDef.allowedAlignments.length > 0) {
      if (dndData.alignment !== undefined && !classDef.allowedAlignments.includes(dndData.alignment)) {
        return {
          valid: false,
          reason: `${classDef.name} requires alignment in: ${classDef.allowedAlignments.join(', ')}.`
        };
      }
    }
    const prereqCtx = buildPrerequisiteContextForActor(dndData, sysContent.classes, sysContent);
    if (nextClassLevel === 1 && classDef.prerequisites) {
      if (!evaluatePrerequisiteAST(classDef.prerequisites, prereqCtx)) {
        return { valid: false, reason: `Prerequisites not met for ${classDef.name}.` };
      }
    }
    for (const acfId of choice.selectedAcfs ?? []) {
      const acf = classDef.acfSwaps.find((a) => a.acfId === acfId && a.level === nextClassLevel);
      if (!acf) {
        return {
          valid: false,
          reason: `Invalid Alternate Class Feature "${acfId}" for ${classDef.name} level ${nextClassLevel}.`
        };
      }
      if (acf.requiredArcaneSchool && dndData.arcaneSchool !== acf.requiredArcaneSchool) {
        return {
          valid: false,
          reason: `${acf.name} requires ${acf.requiredArcaneSchool} school specialization.`
        };
      }
      if (acf.prerequisites && !evaluatePrerequisiteAST(acf.prerequisites, prereqCtx)) {
        return {
          valid: false,
          reason: `Prerequisites not met for Alternate Class Feature: ${acf.name}.`
        };
      }
    }
    if (newTotalHd % ABILITY_SCORE_INCREASE_HD_STEP === 0 && !choice.abilityScoreIncrease) {
      return { valid: false, reason: `Select a +1 Ability Score Increase for reaching HD ${newTotalHd}.` };
    }
    const prevFeatures = collectClassFeaturesUpToLevel(
      classDef,
      existingTrack ? existingTrack.levels : 0,
      dndData.selectedAcfs ?? []
    );
    const currFeatures = collectClassFeaturesUpToLevel(classDef, nextClassLevel, [
      ...(dndData.selectedAcfs ?? []),
      ...(choice.selectedAcfs ?? [])
    ]);
    const newFeatures = currFeatures.filter((f) => !prevFeatures.includes(f));

    const hasCombatStyleChoice = newFeatures.some(
      (f) =>
        classDef.featureDetails[f]?.grantsChoiceKind === 'combat_style' ||
        classDef.featureDetails[f]?.combatStyleFeatByChoice !== undefined
    );
    if (hasCombatStyleChoice && !choice.combatStyle) {
      return {
        valid: false,
        reason: `${classDef.name} at level ${nextClassLevel} must choose a Combat Style (Archery or Two-Weapon).`
      };
    }

    if (newFeatures.some((f) => classDef.featureDetails[f]?.grantsChoiceKind === 'favored_enemy')) {
      if (!choice.favoredEnemyAdded) {
        return { valid: false, reason: `${classDef.name} at level ${nextClassLevel} must select a new Favored Enemy.` };
      }
      if (
        prevFeatures.some((f) => classDef.featureDetails[f]?.grantsChoiceKind === 'favored_enemy') &&
        !choice.favoredEnemyBoosted
      ) {
        return {
          valid: false,
          reason: `${classDef.name} at level ${nextClassLevel} must increase bonus against an existing Favored Enemy.`
        };
      }
    }

    const prevCompPool = prevFeatures.reduce((max, fId) => {
      const contrib = classDef.featureDetails[fId]?.scalingPoolContribution;
      if (contrib?.poolId === 'animal_companion_effective_level') {
        const eff = existingTrack ? existingTrack.levels : 0;
        return eff >= (contrib.minClassLevel ?? 1) ? Math.max(max, eff * contrib.multiplier + contrib.offset) : max;
      }
      return max;
    }, 0);
    const nextCompPool = currFeatures.reduce((max, fId) => {
      const contrib = classDef.featureDetails[fId]?.scalingPoolContribution;
      if (contrib?.poolId === 'animal_companion_effective_level') {
        return nextClassLevel >= (contrib.minClassLevel ?? 1)
          ? Math.max(max, nextClassLevel * contrib.multiplier + contrib.offset)
          : max;
      }
      return max;
    }, 0);

    const hasAnimalCompanion =
      dndData.animalCompanionId !== undefined ||
      (dndData.companions ?? []).some((c) => c.tags.includes('animal_companion'));

    if (prevCompPool === 0 && nextCompPool > 0 && !hasAnimalCompanion && !choice.animalCompanionId) {
      return { valid: false, reason: `${classDef.name} at level ${nextClassLevel} must select an Animal Companion.` };
    }

    const specialAbilityFeatId = newFeatures.find(
      (f) => classDef.featureDetails[f]?.grantsChoiceKind === 'special_ability'
    );
    if (specialAbilityFeatId && !choice.rogueSpecialAbility) {
      return { valid: false, reason: `${classDef.name} at level ${nextClassLevel} must choose a Special Ability.` };
    }
    const prcSlots = getEligiblePrestigeAdvancementSlots(dndData.tracks, classDef, nextClassLevel, sysContent.classes);
    const nonEmptySlots = prcSlots.filter((s) => s.eligibleClassIds.length > 0);
    if (nonEmptySlots.length > 0) {
      const chosenMap = choice.advancedPrestigeTargets ?? {};
      const missingOrInvalid = nonEmptySlots.some((slot) => {
        const chosenId = chosenMap[slot.slotKey];
        return chosenId === undefined || !slot.eligibleClassIds.includes(chosenId);
      });
      if (missingOrInvalid) {
        return {
          valid: false,
          reason: `Select which base class(es) ${classDef.name} advances.`
        };
      }
    }
    const mergedPriorChoices: Record<string, string> = {
      ...(dndData.classFeatureChoiceValues ?? {}),
      ...(choice.classFeatureChoiceValues ?? {})
    };
    for (const fId of newFeatures) {
      const detail = classDef.featureDetails[fId];
      if (!detail?.parameterizedChoice) continue;
      const chosen = choice.classFeatureChoiceValues?.[fId];
      const allowed = resolveParameterizedClassFeatureOptions(detail, classDef, mergedPriorChoices);
      if (!chosen || !allowed.includes(chosen)) {
        return {
          valid: false,
          reason: `${classDef.name} at level ${nextClassLevel} must select a valid option for ${detail.parameterizedChoice.label ?? detail.name}.`
        };
      }
    }
    return { valid: true };
  }

  if (stepKey === 'skills') {
    const raceDef = dndData.raceId ? sysContent.races[dndData.raceId] : undefined;
    let effInt = computeEffectiveAbilityScore(dndData.abilityScores.int);
    if (choice.abilityScoreIncrease === 'int' && effInt !== null) effInt += 1;
    const intMod = computeAbilityModifier(effInt);
    const budget =
      calculateLevelSkillPointBudget(
        classDef.skillPointsPerLevel,
        intMod,
        false,
        0,
        raceDef?.extraSkillPointsPerLevel ?? 0
      ) + computeSelectedFeatsBonusSkillPoints(choice.selectedFeats, sysContent);
    const activeLevelClassSkills = Array.from(
      new Set([
        ...getEffectiveClassSkillIds(classDef, dndData.domains ?? [], sysContent),
        ...(dndData.grantedClassSkills ?? [])
      ])
    );
    const literacyCost = choice.spendSkillPointsForLiteracy === true ? LITERACY_SKILL_POINT_COST : 0;
    const chosenTricks = choice.selectedSkillTricks ?? [];
    if (chosenTricks.length > MAX_SKILL_TRICKS_PER_LEVEL) {
      return { valid: false, reason: `At most ${MAX_SKILL_TRICKS_PER_LEVEL} skill trick may be learned per level.` };
    }
    const existingTricks = dndData.learnedSkillTricks ?? [];
    const maxTotalTricks = Math.floor(newTotalHd / SKILL_TRICK_TOTAL_HD_DIVISOR);
    if (existingTricks.length + chosenTricks.length > maxTotalTricks) {
      return {
        valid: false,
        reason: `Total learned skill tricks (${existingTricks.length + chosenTricks.length}) exceeds cap of ${maxTotalTricks} at HD ${newTotalHd}.`
      };
    }
    let tricksCost = 0;
    const trickCtx = buildPostLevelUpPrerequisiteContext(dndData, choice, classDef, sysContent, []);
    for (const trickId of chosenTricks) {
      const trickDef = sysContent.skillTricks?.[trickId];
      if (!trickDef) {
        return { valid: false, reason: `Unknown skill trick "${trickId}".` };
      }
      if (existingTricks.includes(trickId)) {
        return { valid: false, reason: `Already learned skill trick "${trickDef.name}".` };
      }
      if (trickDef.prerequisites && !evaluatePrerequisiteAST(trickDef.prerequisites, trickCtx)) {
        return { valid: false, reason: `Prerequisites not met for skill trick "${trickDef.name}".` };
      }
      tricksCost += trickDef.skillPointCost;
    }
    const spent =
      calculateSkillAllocationCost(choice.addedSkillRanks, activeLevelClassSkills) + literacyCost + tricksCost;
    if (spent > budget) return { valid: false, reason: `Skill points overspent (${spent}/${budget}).` };
    if (spent < budget)
      return { valid: false, reason: `Allocate all remaining skill points (${spent}/${budget} spent).` };
    return { valid: true };
  }

  if (stepKey === 'feats') {
    const activeAcfs = [...(dndData.selectedAcfs ?? []), ...(choice.selectedAcfs ?? [])];
    const ownedAcq = buildOwnedFeatAcquisitionLevelMap(dndData);
    const slots = computeLevelUpFeatSlots(
      classDef,
      nextClassLevel,
      newTotalHd,
      activeAcfs,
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
    if (choice.selectedFeats.length !== slots.length) {
      return {
        valid: false,
        reason: `Select ${slots.length} feat(s) before continuing (${choice.selectedFeats.length}/${slots.length} selected).`
      };
    }
    const accumulatedFeats: string[] = [];
    for (let i = 0; i < choice.selectedFeats.length; i++) {
      const featId = choice.selectedFeats[i]!;
      const slot = slots[i];
      const { baseFeatId, targetId } = parseParameterizedFeatId(featId);
      const featDef = sysContent.feats[baseFeatId];
      if (!featDef) {
        return { valid: false, reason: `Unknown feat selected: ${featId}` };
      }
      if (slot && !isFeatAllowedInSlot(featDef, slot)) {
        return { valid: false, reason: `Feat ${featDef.name} is not permitted in ${slot.label}.` };
      }
      if (featDef.repeatable?.mode === 'targeted' && !targetId) {
        return { valid: false, reason: `Feat ${featDef.name} requires a specific target selection.` };
      }
      if (featDef.grantsSoulmeldSelection !== undefined && targetId && !sysContent.soulmelds?.[targetId]) {
        return { valid: false, reason: `Unknown soulmeld target "${targetId}" for feat ${featDef.name}.` };
      }
      if (featDef.grantsPsionicPowerSelection !== undefined && targetId) {
        const powerDef = sysContent.psionicPowers?.[targetId];
        if (!powerDef) {
          return { valid: false, reason: `Unknown psionic power target "${targetId}" for feat ${featDef.name}.` };
        }
        const projectedTracks = existingTrack
          ? dndData.tracks.map((t) => ({
              trackId: t.trackId,
              levels: t.trackId === classDef.id ? nextClassLevel : t.levels
            }))
          : [
              ...dndData.tracks.map((t) => ({ trackId: t.trackId, levels: t.levels })),
              { trackId: classDef.id, levels: 1 }
            ];
        const highestManifestable = computeActorHighestManifestablePowerLevel(
          { tracks: projectedTracks, levelHistory: dndData.levelHistory },
          sysContent
        );
        const maxLv = computeMaxAllowedBonusPowerLevel(featDef.grantsPsionicPowerSelection, highestManifestable);
        if (maxLv !== undefined && powerDef.level > maxLv) {
          return {
            valid: false,
            reason: `Psionic power ${powerDef.name} (level ${powerDef.level}) exceeds ${featDef.name} limit (max level ${maxLv}).`
          };
        }
      }
      const ctx = buildPostLevelUpPrerequisiteContext(
        dndData,
        choice,
        classDef,
        sysContent,
        accumulatedFeats,
        choice.selectedManeuvers ?? [],
        choice.selectedStances ?? []
      );
      if (featDef.repeatable?.mode !== 'stacking' && ctx.feats.includes(featId)) {
        return { valid: false, reason: `Duplicate non-stacking feat selected: ${featDef.name}` };
      }
      if (featDef.repeatable?.maxRepeats !== undefined) {
        if (countBaseFeatOccurrences(ctx.feats, baseFeatId) >= featDef.repeatable.maxRepeats) {
          return {
            valid: false,
            reason: `${featDef.name} may be taken at most ${featDef.repeatable.maxRepeats} time(s).`
          };
        }
      }
      if (!slot?.ignorePrerequisites && featDef.prerequisites) {
        const evalCtx: PrerequisiteEvalContext = targetId ? { ...ctx, targetId } : ctx;
        if (!evaluatePrerequisiteAST(featDef.prerequisites, evalCtx)) {
          return { valid: false, reason: `Prerequisites not met for feat: ${featDef.name}` };
        }
      }
      const maneuverFeatCheck = validateManeuverGrantingFeats([featId], ctx.feats, ctx, sysContent);
      if (!maneuverFeatCheck.valid) {
        return maneuverFeatCheck;
      }
      accumulatedFeats.push(featId);
    }
    return { valid: true };
  }

  if (stepKey === 'maneuvers') {
    return validateActorManeuverAndStanceSelections({
      classDef,
      prevClassLevel: existingTrack ? existingTrack.levels : 0,
      nextClassLevel,
      existingKnownManeuvers: dndData.knownManeuvers ?? [],
      existingKnownStances: dndData.knownStances ?? [],
      selectedManeuvers: choice.selectedManeuvers ?? [],
      selectedStances: choice.selectedStances ?? [],
      ...(choice.swappedManeuver !== undefined ? { swappedManeuver: choice.swappedManeuver } : {}),
      requireFullQuota: true,
      buildPrereqContext: (accM, accS) =>
        buildPostLevelUpPrerequisiteContext(dndData, choice, classDef, sysContent, choice.selectedFeats, accM, accS),
      sysContent
    });
  }

  if (stepKey === 'soulmelds') {
    const mp = classDef.meldshaperProfile;
    if (!mp) return { valid: true };
    const chosen = choice.selectedSoulmelds ?? [];
    for (const meldId of chosen) {
      const mDef = sysContent.soulmelds?.[meldId];
      if (!mDef || !mDef.classLists.includes(mp.meldshaperListId)) {
        return { valid: false, reason: `Soulmeld "${meldId}" is not on the ${classDef.name} soulmeld list.` };
      }
    }
    return { valid: true };
  }

  if (stepKey.startsWith('spells:')) {
    const targetClassId = stepKey.slice('spells:'.length);
    const targetClassDef = sysContent.classes[targetClassId];
    if (!targetClassDef) return { valid: true };

    const prevCasterLvl = computeEffectiveClassCastingLevel(
      dndData.tracks,
      targetClassDef,
      sysContent.classes,
      dndData.levelHistory
    );
    const nextCasterLvl = prevCasterLvl + 1;
    let effInt = computeEffectiveAbilityScore(dndData.abilityScores.int);
    if (choice.abilityScoreIncrease === 'int' && effInt !== null) effInt += 1;
    const intMod = computeAbilityModifier(effInt);
    const existingKnown = dndData.spellbooksByClass?.[targetClassId]?.knownSpellIds ?? dndData.knownSpells ?? [];
    const budget = computeClassSpellSelectionBudget(
      targetClassDef,
      prevCasterLvl,
      nextCasterLvl,
      intMod,
      dndData.prohibitedSchools ?? [],
      dndData.domains ?? [],
      existingKnown,
      sysContent,
      dndData.alignment
    );
    const selectedForClass =
      choice.learnedSpellsByClass?.[targetClassId] ??
      (choice.classId === targetClassId ? (choice.learnedSpells ?? []) : []);
    return validateClassSpellSelection(
      selectedForClass,
      budget,
      dndData.prohibitedSchools ?? [],
      dndData.domains ?? [],
      sysContent,
      dndData.alignment
    );
  }

  return { valid: true };
}
