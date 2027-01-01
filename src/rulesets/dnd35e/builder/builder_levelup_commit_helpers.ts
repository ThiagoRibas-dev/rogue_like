import { validateActorManeuverAndStanceSelections, validateManeuverGrantingFeats } from '../combat/initiator.ts';
import { isClassProgressionBlocked } from '../combat/invariant_scaling.ts';
import {
  computeActorHighestManifestablePowerLevel,
  computeMaxAllowedBonusPowerLevel
} from '../magic/psionics_scaling.ts';
import { canLearnShadowMystery, computeShadowcasterPathBonusFeats } from '../magic/shadow_magic.ts';
import { evaluatePrerequisiteAST } from '../prerequisites.ts';
import { aggregateProgressionChassis, collectClassFeaturesUpToLevel } from '../progression.ts';
import { resolveDnD35eRulesetOptions } from '../srd_registry.ts';
import type { DnD35EntityData, HitDieTrack } from '../types/dnd35e.types.ts';
import type { DnD35ClassDefinition, DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import type { LevelUpChoice } from './builder_core.ts';
import { buildOwnedFeatAcquisitionLevelMap, computeLevelUpFeatSlots } from './builder_feats.ts';
import { buildPostLevelUpPrerequisiteContext, buildPrerequisiteContextForActor } from './builder_validation.ts';

/**
 * Validates class limits, alignment, class/ACF prerequisites, bonus domains, domain power trades,
 * and Devotion feat trades for a level-up choice.
 */
export function validateLevelUpClassAcfAndDomainTrades(
  dndData: DnD35EntityData,
  classDef: DnD35ClassDefinition,
  existingTrack: HitDieTrack | undefined,
  nextClassLevel: number,
  conMod: number,
  choice: LevelUpChoice,
  campaign: Parameters<typeof resolveDnD35eRulesetOptions>[0],
  sysContent: DnD35SystemContent
):
  | { readonly valid: true; readonly combinedAcfs: ReadonlyArray<string>; readonly nextCharLevel: number }
  | { readonly valid: false; readonly errorReason: string } {
  if (isClassProgressionBlocked(dndData, classDef.id)) {
    return {
      valid: false,
      errorReason: `Advancement in ${classDef.name} is blocked by a violated invariant until atoned.`
    };
  }

  if (nextClassLevel > classDef.maxLevel) {
    return {
      valid: false,
      errorReason: `Cannot exceed maximum level ${classDef.maxLevel} in ${classDef.name}.`
    };
  }

  if (classDef.allowedAlignments && classDef.allowedAlignments.length > 0) {
    if (dndData.alignment !== undefined && !classDef.allowedAlignments.includes(dndData.alignment)) {
      return {
        valid: false,
        errorReason: `${classDef.name} requires alignment in: ${classDef.allowedAlignments.join(', ')}.`
      };
    }
  }

  const prereqCtx = buildPrerequisiteContextForActor(dndData, sysContent.classes, sysContent);
  if (nextClassLevel === 1 && classDef.prerequisites) {
    if (!evaluatePrerequisiteAST(classDef.prerequisites, prereqCtx)) {
      return { valid: false, errorReason: `Prerequisites not met for ${classDef.name}.` };
    }
  }

  for (const acfId of choice.selectedAcfs ?? []) {
    const acf = classDef.acfSwaps.find((a) => a.acfId === acfId && a.level === nextClassLevel);
    if (!acf) {
      return {
        valid: false,
        errorReason: `Invalid Alternate Class Feature "${acfId}" for ${classDef.name} level ${nextClassLevel}.`
      };
    }
    if (acf.requiredArcaneSchool && dndData.arcaneSchool !== acf.requiredArcaneSchool) {
      return {
        valid: false,
        errorReason: `${acf.name} requires ${acf.requiredArcaneSchool} school specialization.`
      };
    }
    if (acf.prerequisites && !evaluatePrerequisiteAST(acf.prerequisites, prereqCtx)) {
      return {
        valid: false,
        errorReason: `Prerequisites not met for Alternate Class Feature: ${acf.name}.`
      };
    }
  }

  const prevChassis = aggregateProgressionChassis(dndData.tracks, conMod, dndData.levelAdjustment ?? 0);
  const nextCharLevel = prevChassis.totalHD + 1;
  const combinedAcfs = [...(dndData.selectedAcfs ?? []), ...(choice.selectedAcfs ?? [])];
  const rulesetOptions = resolveDnD35eRulesetOptions(campaign);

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
      return { valid: false, errorReason: `Cannot trade granted power of unowned domain "${domId}".` };
    }
    if (excludedPowerTradeDomains.has(domId)) {
      return { valid: false, errorReason: `Cannot sacrifice granted power of restricted domain "${domId}".` };
    }
    if ((dndData.tradedDomainPowers ?? []).includes(domId)) {
      return { valid: false, errorReason: `Granted power of domain "${domId}" has already been traded.` };
    }
  }
  if ((choice.tradedDomainPowers?.length ?? 0) > maxPowerTradeCount) {
    return {
      valid: false,
      errorReason: `Requested ${choice.tradedDomainPowers?.length ?? 0} domain power trade(s), but max allowed is ${maxPowerTradeCount}.`
    };
  }

  const cumulativeTradedPowers = new Set<string>([
    ...(dndData.tradedDomainPowers ?? []),
    ...(choice.tradedDomainPowers ?? [])
  ]);
  for (const trade of choice.tradedDomainsForDevotion ?? []) {
    if (!availableDomains.has(trade.domainId)) {
      return { valid: false, errorReason: `Cannot trade unowned domain "${trade.domainId}" for Devotion feat.` };
    }
    if (!rulesetOptions.allowRelaxedDomainTradeOrder && cumulativeTradedPowers.has(trade.domainId)) {
      return {
        valid: false,
        errorReason: `Domain "${trade.domainId}" already had its granted power traded and cannot be sacrificed for ${trade.devotionFeatId} under strict RAW.`
      };
    }
    const devFeatDef = sysContent.feats?.[trade.devotionFeatId];
    if (!devFeatDef || devFeatDef.devotionForDomainId !== trade.domainId) {
      return {
        valid: false,
        errorReason: `Feat "${trade.devotionFeatId}" is not a valid Devotion trade for domain "${trade.domainId}".`
      };
    }
  }

  return {
    valid: true,
    combinedAcfs,
    nextCharLevel: existingTrack ? nextCharLevel : nextCharLevel
  };
}

/**
 * Validates level-up feat slot budget, martial maneuvers/stances, and maneuver-granting feats.
 */
export function validateLevelUpFeatsAndManeuvers(
  dndData: DnD35EntityData,
  classDef: DnD35ClassDefinition,
  prevClassLevel: number,
  nextClassLevel: number,
  nextCharLevel: number,
  combinedAcfs: ReadonlyArray<string>,
  choice: LevelUpChoice,
  sysContent: DnD35SystemContent
): { readonly valid: true } | { readonly valid: false; readonly errorReason: string } {
  const baseMysteriesForClass = dndData.knownShadowMysteriesByClass?.[classDef.id] ?? [];
  let simulatedMysteryDnd: Pick<DnD35EntityData, 'knownShadowMysteriesByClass'> & {
    readonly tracks: ReadonlyArray<Pick<HitDieTrack, 'trackId' | 'levels'>>;
  } = {
    knownShadowMysteriesByClass: dndData.knownShadowMysteriesByClass,
    tracks: dndData.tracks.some((t) => t.trackId === classDef.id)
      ? dndData.tracks.map((t) => ({
          trackId: t.trackId,
          levels: t.trackId === classDef.id ? nextClassLevel : t.levels
        }))
      : [
          ...dndData.tracks.map((t) => ({ trackId: t.trackId, levels: t.levels })),
          { trackId: classDef.id, levels: nextClassLevel }
        ]
  };
  if (choice.selectedShadowMysteries && choice.selectedShadowMysteries.length > 0) {
    const accumMysteries = [...baseMysteriesForClass];
    for (const mId of choice.selectedShadowMysteries) {
      const check = canLearnShadowMystery(
        {
          ...simulatedMysteryDnd,
          knownShadowMysteriesByClass: {
            ...(simulatedMysteryDnd.knownShadowMysteriesByClass ?? {}),
            [classDef.id]: accumMysteries
          }
        },
        sysContent,
        mId
      );
      if (!check.allowed) {
        return { valid: false, errorReason: check.reason ?? `Cannot learn shadow mystery "${mId}".` };
      }
      accumMysteries.push(mId);
    }
    simulatedMysteryDnd = {
      ...simulatedMysteryDnd,
      knownShadowMysteriesByClass: {
        ...(simulatedMysteryDnd.knownShadowMysteriesByClass ?? {}),
        [classDef.id]: accumMysteries
      }
    };
  }
  const prevPathFeats = computeShadowcasterPathBonusFeats(dndData, sysContent).bonusFeatsEarned;
  const nextPathFeats = computeShadowcasterPathBonusFeats(simulatedMysteryDnd, sysContent).bonusFeatsEarned;
  const shadowcasterPathBonusFeatDelta = Math.max(0, nextPathFeats - prevPathFeats);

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
      templateRegistry: sysContent.templates,
      shadowcasterPathBonusFeatDelta
    }
  );
  if (choice.selectedFeats.length > allowedFeatSlots.length) {
    return {
      valid: false,
      errorReason: `${classDef.name} level ${nextClassLevel} (HD ${nextCharLevel}) grants ${allowedFeatSlots.length} feat slot(s), but ${choice.selectedFeats.length} feat(s) were supplied.`
    };
  }

  if (
    (choice.selectedManeuvers?.length ?? 0) > 0 ||
    (choice.selectedStances?.length ?? 0) > 0 ||
    choice.swappedManeuver !== undefined
  ) {
    const maneuverValidation = validateActorManeuverAndStanceSelections({
      classDef,
      prevClassLevel,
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
        valid: false,
        errorReason: maneuverValidation.reason ?? 'Invalid martial maneuver or stance selection.'
      };
    }
  }

  const simulatedPostTracks = dndData.tracks.some((t) => t.trackId === classDef.id)
    ? dndData.tracks.map((t) => ({ trackId: t.trackId, levels: t.trackId === classDef.id ? nextClassLevel : t.levels }))
    : [
        ...dndData.tracks.map((t) => ({ trackId: t.trackId, levels: t.levels })),
        { trackId: classDef.id, levels: nextClassLevel }
      ];
  const simulatedHighestPowerLevel = computeActorHighestManifestablePowerLevel(
    { tracks: simulatedPostTracks, levelHistory: dndData.levelHistory },
    sysContent
  );

  const accumulatedFeatsForValidation: string[] = [];
  for (const rawFeat of choice.selectedFeats) {
    const { baseFeatId, targetId } = parseParameterizedFeatId(rawFeat);
    const featDef = sysContent.feats?.[rawFeat] ?? sysContent.feats?.[baseFeatId];
    if (featDef?.grantsPsionicPowerSelection && targetId) {
      const powerDef = sysContent.psionicPowers?.[targetId];
      if (!powerDef) {
        return {
          valid: false,
          errorReason: `${featDef.name} requires a valid psionic power target (got "${targetId}").`
        };
      }
      const maxAllowed = computeMaxAllowedBonusPowerLevel(
        featDef.grantsPsionicPowerSelection,
        simulatedHighestPowerLevel
      );
      if (maxAllowed !== undefined && powerDef.level > maxAllowed) {
        return {
          valid: false,
          errorReason: `${featDef.name} can only select powers up to level ${Math.max(0, maxAllowed)} ("${powerDef.name}" is level ${powerDef.level}).`
        };
      }
    }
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
        valid: false,
        errorReason: featCheck.reason ?? 'Invalid feat selection.'
      };
    }
    accumulatedFeatsForValidation.push(rawFeat);
  }

  return { valid: true };
}
