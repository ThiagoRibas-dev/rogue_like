import type { CurrencyConfig, ItemDefinition } from '../../../types/campaign.types.ts';
import { computeAbilityModifier } from '../abilities.ts';
import {
  countBaseFeatOccurrences,
  validateActorManeuverAndStanceSelections,
  validateManeuverGrantingFeats
} from '../combat/initiator.ts';
import { isAlignmentWithinOneStep } from '../combat/invariant_scaling.ts';
import { DND35E_CP_PER_GP, DND35E_DEFAULT_CURRENCY_CONFIG } from '../currency.ts';
import { parseParameterizedFeatId, resolveParameterizedClassFeatureOptions } from '../effect_bundle.ts';
import { evaluatePrerequisiteAST, type PrerequisiteEvalContext } from '../prerequisites.ts';
import {
  computeActorHighestManifestablePowerLevel,
  computeMaxAllowedBonusPowerLevel
} from '../magic/psionics_scaling.ts';
import { canLearnShadowMystery } from '../magic/shadow_magic.ts';
import { collectClassFeaturesUpToLevel } from '../progression.ts';
import type { DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import {
  calculateLevelSkillPointBudget,
  calculatePointBuyCost,
  calculateSkillAllocationCost,
  type CharacterCreationDraft,
  computeCustomKitCostCp,
  computeFirstLevelFeatSlotBudget,
  computeSelectedFeatsBonusSkillPoints,
  getEffectiveClassSkillIds,
  isFeatAllowedInSlot,
  MAX_CHARACTER_NAME_LENGTH,
  MAX_CHARACTER_TITLE_LENGTH,
  resolveClassOrRacialHdDefinition,
  resolveClassStartingWealthCp,
  STARTING_EQUIPMENT_PACKAGES,
  validateSpecialistSchoolSelection
} from './builder_core.ts';
import { validateLevelUpStep } from './builder_levelup_validation.ts';
import {
  buildCreationDraftPrerequisiteContext,
  buildPostLevelUpPrerequisiteContext,
  buildPrerequisiteContextForActor
} from './builder_prereq_context.ts';
import { computeClassSpellSelectionBudget, validateClassSpellSelection } from './builder_spells.ts';

export {
  buildCreationDraftPrerequisiteContext,
  buildPostLevelUpPrerequisiteContext,
  buildPrerequisiteContextForActor,
  validateLevelUpStep
};

/**
 * Validates a specific step of the Character Creation draft.
 *
 * @param draft Current `CharacterCreationDraft`.
 * @param stepId Step identifier (`'race' | 'class' | 'abilities' | 'skills' | 'feats' | 'spells' | 'equipment'`).
 * @param sysContent Loaded D&D 3.5e system content.
 * @returns Validation result `{ valid, reason? }`.
 */
export function validateCharacterCreationStep(
  draft: CharacterCreationDraft,
  stepId:
    | 'race'
    | 'class'
    | 'abilities'
    | 'skills'
    | 'feats'
    | 'spells'
    | 'maneuvers'
    | 'soulmelds'
    | 'equipment'
    | 'summary',
  sysContent: DnD35SystemContent,
  campaignItems?: Readonly<Record<string, ItemDefinition>>,
  currencyCfg: Readonly<CurrencyConfig> = DND35E_DEFAULT_CURRENCY_CONFIG
): { readonly valid: boolean; readonly reason?: string } {
  const raceDef = sysContent.races[draft.raceId];
  const { classDef } = resolveClassOrRacialHdDefinition(draft.classId, raceDef, sysContent);

  if (stepId === 'race') {
    if (!raceDef) return { valid: false, reason: 'Please select a valid race.' };
    return { valid: true };
  }

  if (stepId === 'class') {
    if (!classDef) return { valid: false, reason: 'Please select a valid class.' };
    if (classDef.allowedAlignments && classDef.allowedAlignments.length > 0) {
      if (!classDef.allowedAlignments.includes(draft.alignment)) {
        return {
          valid: false,
          reason: `${classDef.name} requires alignment in: ${classDef.allowedAlignments.join(', ')}.`
        };
      }
    }
    const prereqCtx = buildCreationDraftPrerequisiteContext(draft, sysContent);
    for (const acfId of draft.selectedAcfs) {
      const acf = classDef.acfSwaps.find((a) => a.acfId === acfId && a.level === 1);
      if (!acf) {
        return { valid: false, reason: `Invalid Alternate Class Feature "${acfId}" for ${classDef.name} level 1.` };
      }
      if (acf.requiredArcaneSchool && draft.arcaneSchool !== acf.requiredArcaneSchool) {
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
    const activeFeatures = collectClassFeaturesUpToLevel(classDef, 1, draft.selectedAcfs);
    const hasDomainsFeature =
      (classDef.grantsDomainCount ?? 0) > 0 ||
      activeFeatures.some((fId) => classDef.featureDetails[fId]?.grantsChoiceKind === 'domains');
    const rawDeityId = draft.deityId?.trim();
    const deityDef = rawDeityId && rawDeityId.length > 0 ? sysContent.deities?.[rawDeityId] : undefined;
    if (rawDeityId && rawDeityId.length > 0 && !deityDef) {
      return { valid: false, reason: `Unknown patron deity "${rawDeityId}".` };
    }
    const checksDeityAlignment =
      hasDomainsFeature ||
      activeFeatures.some(
        (fId) =>
          classDef.featureDetails[fId]?.invariantProfile?.watchedRules.includes('deity_alignment_within_one_step') ===
          true
      );
    if (deityDef && checksDeityAlignment) {
      if (deityDef.allowedAlignments && deityDef.allowedAlignments.length > 0) {
        if (!deityDef.allowedAlignments.includes(draft.alignment)) {
          return {
            valid: false,
            reason: `Patron ${deityDef.name} requires alignment in: ${deityDef.allowedAlignments.join(', ')}.`
          };
        }
      } else if (
        deityDef.oneStepAlignmentRule !== false &&
        !isAlignmentWithinOneStep(
          draft.alignment,
          deityDef.deityAlignment,
          classDef.disallowTrueNeutralForNonNeutralDeity === true
        )
      ) {
        return {
          valid: false,
          reason: `Alignment ${draft.alignment} must be within one step of ${deityDef.name} (${deityDef.deityAlignment}).`
        };
      }
    }
    if (hasDomainsFeature) {
      const requiredDomainCount = classDef.grantsDomainCount ?? 2;
      if (draft.domains.length !== requiredDomainCount) {
        return { valid: false, reason: `${classDef.name}s must select exactly ${requiredDomainCount} deity domains.` };
      }
      for (const domainId of draft.domains) {
        if (deityDef && !deityDef.domains.includes(domainId)) {
          return {
            valid: false,
            reason: `Domain ${sysContent.domains[domainId]?.name ?? domainId} is not offered by ${deityDef.name}.`
          };
        }
        const dom = sysContent.domains[domainId];
        if (dom?.allowedAlignments && !dom.allowedAlignments.includes(draft.alignment)) {
          return {
            valid: false,
            reason: `Domain ${dom.name} requires alignment in: ${dom.allowedAlignments.join(', ')}.`
          };
        }
      }
      const effectiveFavoredWeaponId = draft.deityFavoredWeaponId ?? deityDef?.favoredWeaponId;
      const requiresFavoredWeapon = draft.domains.some(
        (dId) => sysContent.domains[dId]?.grantsDeityFavoredWeaponProficiencyAndFocus === true
      );
      if (requiresFavoredWeapon && !effectiveFavoredWeaponId) {
        return { valid: false, reason: "Clerics with a War-style domain must select their deity's favored weapon." };
      }
    }
    if (classDef.supportsArcaneSchoolSpecialization === true) {
      const schoolCheck = validateSpecialistSchoolSelection(draft.arcaneSchool ?? 'universal', draft.prohibitedSchools);
      if (!schoolCheck.valid) return schoolCheck;
    }
    const grantsAnimalCompanion = activeFeatures.some(
      (fId) =>
        classDef.featureDetails[fId]?.scalingPoolContribution?.poolId === 'animal_companion_effective_level' &&
        (classDef.featureDetails[fId]?.scalingPoolContribution?.minClassLevel ?? 1) <= 1
    );
    if (grantsAnimalCompanion && !draft.animalCompanionId) {
      return { valid: false, reason: `${classDef.name} must select a 1st-level Animal Companion.` };
    }
    const grantsFavoredEnemy = activeFeatures.some(
      (fId) => classDef.featureDetails[fId]?.grantsChoiceKind === 'favored_enemy'
    );
    if (grantsFavoredEnemy && !draft.favoredEnemyType) {
      return { valid: false, reason: `${classDef.name} must select a 1st-level Favored Enemy.` };
    }
    for (const fId of activeFeatures) {
      const detail = classDef.featureDetails[fId];
      if (!detail?.parameterizedChoice) continue;
      const chosen = draft.classFeatureChoiceValues?.[fId];
      const allowed = resolveParameterizedClassFeatureOptions(detail, classDef, draft.classFeatureChoiceValues);
      if (!chosen || !allowed.includes(chosen)) {
        return {
          valid: false,
          reason: `${classDef.name} must select a valid option for ${detail.parameterizedChoice.label ?? detail.name}.`
        };
      }
    }
    return { valid: true };
  }

  if (stepId === 'abilities') {
    if (draft.abilityMethod === 'point_buy') {
      const spent = calculatePointBuyCost(draft.baseAbilityScores);
      if (spent !== draft.pointBuyBudget) {
        return {
          valid: false,
          reason: `Spend all Point-Buy points before continuing (${spent}/${draft.pointBuyBudget} spent).`
        };
      }
    }
    return { valid: true };
  }

  if (stepId === 'skills') {
    if (!raceDef || !classDef) return { valid: false, reason: 'Select race and class first.' };
    const intMod = computeAbilityModifier(draft.baseAbilityScores.int + (raceDef.abilityAdjustments.int ?? 0));
    const budget =
      calculateLevelSkillPointBudget(
        classDef.skillPointsPerLevel,
        intMod,
        true,
        raceDef.extraSkillPointsFirstLevel,
        raceDef.extraSkillPointsPerLevel
      ) + computeSelectedFeatsBonusSkillPoints(draft.selectedFeats, sysContent);
    const classSkills = getEffectiveClassSkillIds(classDef, draft.domains, sysContent, draft.selectedFeats);
    const spent = calculateSkillAllocationCost(draft.skillRanks, classSkills);
    if (spent > budget) return { valid: false, reason: `Skill points overspent (${spent}/${budget}).` };
    if (spent < budget)
      return { valid: false, reason: `Allocate all remaining skill points (${spent}/${budget} spent).` };
    return { valid: true };
  }

  if (stepId === 'feats') {
    if (!raceDef || !classDef) return { valid: false, reason: 'Select race and class first.' };
    const featBudget = computeFirstLevelFeatSlotBudget(
      raceDef,
      classDef,
      draft.selectedAcfs,
      draft.selectedFeats,
      sysContent.feats
    );
    if (draft.selectedFeats.length !== featBudget.totalSlots) {
      return {
        valid: false,
        reason: `Select ${featBudget.totalSlots} feat(s) before continuing (${draft.selectedFeats.length}/${featBudget.totalSlots} selected).`
      };
    }

    const accumulatedFeats: string[] = [];
    for (let i = 0; i < draft.selectedFeats.length; i++) {
      const featId = draft.selectedFeats[i]!;
      const slot = featBudget.slots[i];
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
        const highestManifestable = computeActorHighestManifestablePowerLevel(
          {
            tracks: [{ trackId: classDef.id, levels: 1 }]
          },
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
      const baseCtx = buildCreationDraftPrerequisiteContext(draft, sysContent, accumulatedFeats);
      if (featDef.repeatable?.mode !== 'stacking' && baseCtx.feats.includes(featId)) {
        return { valid: false, reason: `Duplicate non-stacking feat selected: ${featDef.name}` };
      }
      if (featDef.repeatable?.maxRepeats !== undefined) {
        if (countBaseFeatOccurrences(baseCtx.feats, baseFeatId) >= featDef.repeatable.maxRepeats) {
          return {
            valid: false,
            reason: `${featDef.name} may be taken at most ${featDef.repeatable.maxRepeats} time(s).`
          };
        }
      }
      if (!slot?.ignorePrerequisites && featDef.prerequisites) {
        const ctx: PrerequisiteEvalContext = targetId ? { ...baseCtx, targetId } : baseCtx;
        if (!evaluatePrerequisiteAST(featDef.prerequisites, ctx)) {
          return { valid: false, reason: `Prerequisites not met for feat: ${featDef.name}` };
        }
      }
      const maneuverFeatCheck = validateManeuverGrantingFeats([featId], baseCtx.feats, baseCtx, sysContent);
      if (!maneuverFeatCheck.valid) {
        return maneuverFeatCheck;
      }
      accumulatedFeats.push(featId);
    }
    return { valid: true };
  }

  if (stepId === 'maneuvers') {
    if (!classDef || !raceDef) return { valid: true };
    return validateActorManeuverAndStanceSelections({
      classDef,
      prevClassLevel: 0,
      nextClassLevel: 1,
      existingKnownManeuvers: [],
      existingKnownStances: [],
      selectedManeuvers: draft.selectedManeuvers ?? [],
      selectedStances: draft.selectedStances ?? [],
      requireFullQuota: true,
      buildPrereqContext: (accM, accS) =>
        buildCreationDraftPrerequisiteContext(draft, sysContent, draft.selectedFeats, accM, accS),
      sysContent
    });
  }

  if (stepId === 'soulmelds') {
    if (!classDef?.meldshaperProfile || !raceDef) return { valid: true };
    const mp = classDef.meldshaperProfile;
    const govScore =
      (draft.baseAbilityScores[mp.governingAbility] ?? 10) + (raceDef.abilityAdjustments[mp.governingAbility] ?? 0);
    const maxLimit = Math.min(mp.soulmeldsByClassLevel['1'] ?? 0, Math.max(0, govScore - 10));
    const chosen = draft.selectedSoulmelds ?? [];
    if (chosen.length > maxLimit) {
      return { valid: false, reason: `${classDef.name} can shape at most ${maxLimit} soulmeld(s) at Level 1.` };
    }
    for (const meldId of chosen) {
      const mDef = sysContent.soulmelds?.[meldId];
      if (!mDef || !mDef.classLists.includes(mp.meldshaperListId)) {
        return { valid: false, reason: `Soulmeld "${meldId}" is not on the ${classDef.name} soulmeld list.` };
      }
    }
    return { valid: true };
  }

  if (stepId === 'spells') {
    if (!classDef || !raceDef) return { valid: true };
    if (draft.selectedShadowMysteries && draft.selectedShadowMysteries.length > 0) {
      const accum: string[] = [];
      for (const mId of draft.selectedShadowMysteries) {
        const check = canLearnShadowMystery(
          {
            tracks: [{ trackId: classDef.id, levels: 1 }],
            knownShadowMysteriesByClass: { [classDef.id]: accum }
          },
          sysContent,
          mId
        );
        if (!check.allowed) {
          return { valid: false, reason: check.reason ?? `Cannot learn shadow mystery "${mId}".` };
        }
        accum.push(mId);
      }
    }
    const intMod = computeAbilityModifier(draft.baseAbilityScores.int + (raceDef.abilityAdjustments.int ?? 0));
    const spellBudget = computeClassSpellSelectionBudget(
      classDef,
      0,
      1,
      intMod,
      draft.prohibitedSchools,
      draft.domains,
      [],
      sysContent,
      draft.alignment
    );
    return validateClassSpellSelection(
      draft.knownSpells,
      spellBudget,
      draft.prohibitedSchools,
      draft.domains,
      sysContent,
      draft.alignment
    );
  }

  if (stepId === 'equipment') {
    if (draft.equipmentMode === 'custom') {
      const mergedItems = campaignItems ? { ...sysContent.items, ...campaignItems } : sysContent.items;
      const budgetCp = draft.customStartingBudgetCp ?? resolveClassStartingWealthCp(classDef, currencyCfg);
      const spentCp = computeCustomKitCostCp(draft.customEquipmentItems ?? [], mergedItems, currencyCfg);
      if (spentCp > budgetCp) {
        const overGp = ((spentCp - budgetCp) / DND35E_CP_PER_GP).toFixed(2);
        return {
          valid: false,
          reason: `Custom equipment exceeds your starting wealth by ${overGp} gp.`
        };
      }
      return { valid: true };
    }
    const pkg = STARTING_EQUIPMENT_PACKAGES.find((p) => p.id === draft.equipmentPackageId);
    if (!pkg) return { valid: false, reason: 'Please select a starting equipment package.' };
    return { valid: true };
  }

  if (stepId === 'summary') {
    const trimmedName = (draft.characterName ?? 'Adventurer').trim();
    if (trimmedName.length === 0) {
      return { valid: false, reason: 'Please enter a character name before embarking.' };
    }
    if (trimmedName.length > MAX_CHARACTER_NAME_LENGTH) {
      return { valid: false, reason: `Character name must be ${MAX_CHARACTER_NAME_LENGTH} characters or fewer.` };
    }
    const trimmedTitle = (draft.characterTitle ?? '').trim();
    if (trimmedTitle.length > MAX_CHARACTER_TITLE_LENGTH) {
      return { valid: false, reason: `Character title must be ${MAX_CHARACTER_TITLE_LENGTH} characters or fewer.` };
    }
    return { valid: true };
  }

  return { valid: true };
}
