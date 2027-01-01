import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { resolveActiveProgressionTier } from './families/progression_tier_lookup.ts';
import { collectClassChoiceFeats } from './progression/ledger_choices.ts';
import {
  applyFeatGrantedManeuversAndClassSkills,
  applyFeatGrantedPsionicPowers,
  rebuildActorLedgerStatModifiers,
  syncClassGrantedCompanionsFromTracks
} from './progression/ledger_companion_and_mods.ts';
import {
  buildActorSpellbooksByClass,
  collectActiveClassFeaturesAndPools
} from './progression/ledger_features_spells.ts';
import {
  accumulateLevelHistorySelections,
  buildTracksAndDragonTierFromHistory,
  resolveChoiceSelectionsFromHistory,
  resolveCumulativeDomainsAndDevotionTrades
} from './progression/ledger_history_accumulator.ts';
import {
  applyLevel1ResurrectionConDrain,
  applyNegativeLevelsToActor,
  applyPermanentLevelDrain,
  expireNegativeLevelGraceIfElapsed
} from './progression/ledger_level_drain.ts';
import {
  buildCombatRuleOverridesFromActiveRules,
  buildSkillTrickEffectModifiers,
  collectActiveClassAndDomainRuleOverrides,
  collectActiveFeatRuleOverrides,
  collectActiveGrantedAndVirtualFeats,
  type ResolvedActiveCombatRules
} from './progression/ledger_modifiers.ts';
import { projectDnD35ActorSemanticTags } from './semantic_tags.ts';
import { syncAppliedTemplatesForTotalHd } from './templates.ts';
import type { AbilityScoresRecord, DnD35CharacterLevelRecord, DnD35EntityData } from './types/dnd35e.types.ts';
import type { DnD35SystemContent } from './types/dnd35e_system.types.ts';

export * from './progression/ledger_features_spells.ts';
export * from './progression/ledger_modifiers.ts';

/**
 * Deterministically rebuilds an actor's tracks, ability scores, skills, feats, ACFs, spells,
 * per-class spellbooks, scaling pools, HP, and Effect Provider modifiers from their chronological levelHistory.
 */
export function rebuildActorStateFromLevelHistory(
  currentData: DnD35EntityData,
  levelHistory: ReadonlyArray<DnD35CharacterLevelRecord>,
  sysContent: DnD35SystemContent,
  currentGlobalTurn = 0
): DnD35EntityData {
  const { nextTracks, tierSyncedCurrentData } = buildTracksAndDragonTierFromHistory(
    currentData,
    levelHistory,
    sysContent
  );
  const baseAbilities: AbilityScoresRecord = tierSyncedCurrentData.abilityScores;
  const sel = accumulateLevelHistorySelections(levelHistory, sysContent);
  const suppressedIds = tierSyncedCurrentData.suppressedBundleIds ?? [];

  const {
    deityFavoredWeaponId,
    combatStyle,
    familiarId,
    animalCompanionId,
    favoredEnemies,
    favoredEnemyGrantSources,
    rogueSpecialAbilities,
    classFeatureSelections
  } = resolveChoiceSelectionsFromHistory(currentData, levelHistory);

  const mergedClassFeatureChoiceValues: Record<string, string> = {
    ...(currentData.classFeatureChoiceValues ?? {}),
    ...sel.classFeatureChoiceValues
  };
  const hasClassFeatureChoiceValues = Object.keys(mergedClassFeatureChoiceValues).length > 0;

  const featurePoolSummary = collectActiveClassFeaturesAndPools(
    nextTracks,
    sel.selectedAcfs,
    sysContent.classes,
    currentData.spentLiteracySkillPoints ?? false,
    suppressedIds,
    sel.rebuiltFeats,
    sysContent.feats,
    undefined,
    classFeatureSelections,
    hasClassFeatureChoiceValues ? mergedClassFeatureChoiceValues : undefined,
    currentData.alignment
  );

  const domRes = resolveCumulativeDomainsAndDevotionTrades(
    currentData,
    levelHistory,
    nextTracks,
    featurePoolSummary.activeFeatureIds,
    suppressedIds,
    sysContent,
    sel.rebuiltFeats
  );

  const preliminaryData: DnD35EntityData = {
    ...currentData,
    tracks: nextTracks,
    domains: domRes.effectiveDomains,
    tradedDomainPowers: domRes.effectiveTradedPowers,
    ...(domRes.resolvedSpontaneousDomainId !== undefined
      ? { spontaneousDomainId: domRes.resolvedSpontaneousDomainId }
      : {}),
    activeClassFeatures: featurePoolSummary.activeFeatureIds,
    ...(classFeatureSelections.length > 0 ? { classFeatureSelections } : {}),
    ...(hasClassFeatureChoiceValues ? { classFeatureChoiceValues: mergedClassFeatureChoiceValues } : {}),
    scalingPools: featurePoolSummary.scalingPools
  };
  const activeTags = projectDnD35ActorSemanticTags(
    preliminaryData,
    featurePoolSummary.grantedTags,
    undefined,
    sysContent.classes,
    sysContent.skills,
    sysContent.domains,
    sysContent.feats
  );

  const bundleGrantedFeats = collectActiveGrantedAndVirtualFeats(
    nextTracks,
    sel.selectedAcfs,
    domRes.effectiveDomains,
    sysContent.classes,
    sysContent.domains,
    suppressedIds,
    activeTags,
    domRes.effectiveTradedPowers,
    domRes.domainGrantSources,
    hasClassFeatureChoiceValues ? mergedClassFeatureChoiceValues : undefined
  );
  for (const f of bundleGrantedFeats) {
    if (!sel.rebuiltFeats.includes(f)) sel.rebuiltFeats.push(f);
  }

  const choiceFeats = collectClassChoiceFeats(
    featurePoolSummary.activeFeatureIds,
    domRes.effectiveDomains,
    deityFavoredWeaponId,
    combatStyle,
    familiarId,
    currentData.companions,
    featurePoolSummary.scalingPools,
    classFeatureSelections,
    sysContent,
    activeTags,
    domRes.effectiveTradedPowers
  );
  for (const f of choiceFeats) {
    if (!sel.rebuiltFeats.includes(f)) sel.rebuiltFeats.push(f);
  }

  const deityAlignment = currentData.deityId ? sysContent.deities?.[currentData.deityId]?.deityAlignment : undefined;
  const raceDefForInnate = tierSyncedCurrentData.raceId ? sysContent.races[tierSyncedCurrentData.raceId] : undefined;
  const activeTierForInnate = resolveActiveProgressionTier(
    {
      ...(tierSyncedCurrentData.ageCategoryId !== undefined
        ? { ageCategoryId: tierSyncedCurrentData.ageCategoryId }
        : {}),
      tracks: nextTracks
    },
    raceDefForInnate,
    sysContent.classes
  );
  const innateClassId = activeTierForInnate?.innateCastingClassId ?? 'sorcerer';
  const innateCasterLevel = activeTierForInnate?.innateCasterLevel ?? 0;
  const preservedNpcKnownIds =
    levelHistory.length === 0 ? currentData.spellbooksByClass?.[innateClassId]?.knownSpellIds : undefined;
  const innateCastingSpec =
    innateCasterLevel > 0
      ? {
          classId: innateClassId,
          casterLevel: innateCasterLevel,
          ...(preservedNpcKnownIds && preservedNpcKnownIds.length > 0
            ? { defaultKnownSpellIds: preservedNpcKnownIds }
            : {})
        }
      : undefined;
  const spellbooksByClass = buildActorSpellbooksByClass(
    nextTracks,
    levelHistory,
    domRes.effectiveDomains,
    currentData.prohibitedSchools ?? [],
    sysContent,
    currentData.alignment,
    deityAlignment,
    sel.rebuiltFeats,
    suppressedIds,
    innateCastingSpec
  );
  for (const sb of Object.values(spellbooksByClass)) {
    for (const spId of sb.knownSpellIds) sel.spellsSet.add(spId);
  }

  const grantedClassSkills = applyFeatGrantedManeuversAndClassSkills(
    sel.rebuiltFeats,
    sel.maneuversList,
    sel.stancesList,
    sysContent
  );
  applyFeatGrantedPsionicPowers(sel.rebuiltFeats, sel.knownPsionicPowersByClass, nextTracks, sysContent);

  const modResult = rebuildActorLedgerStatModifiers({
    currentData,
    tierSyncedCurrentData,
    baseAbilities,
    nextTracks,
    selectedAcfs: sel.selectedAcfs,
    effectiveDomains: domRes.effectiveDomains,
    domainGrantSources: domRes.domainGrantSources,
    effectiveTradedPowers: domRes.effectiveTradedPowers,
    suppressedIds,
    activeTags,
    rebuiltFeats: sel.rebuiltFeats,
    classFeatureSelections,
    ...(hasClassFeatureChoiceValues ? { classFeatureChoiceValues: mergedClassFeatureChoiceValues } : {}),
    skillRanks: sel.skillRanks,
    learnedSkillTricks: sel.learnedSkillTricks,
    favoredEnemies,
    favoredEnemyGrantSources,
    familiarId,
    scalingPools: featurePoolSummary.scalingPools,
    sysContent,
    currentGlobalTurn
  });

  const syncedCompanions = syncClassGrantedCompanionsFromTracks(
    currentData,
    animalCompanionId,
    familiarId,
    nextTracks,
    featurePoolSummary.activeFeatureIds,
    suppressedIds,
    sysContent
  );

  const {
    knownManeuvers: _oldKnownManeuvers,
    knownStances: _oldKnownStances,
    readiedManeuvers: _oldReadiedManeuvers,
    knownManeuversByClass: oldKnownByClass,
    readiedManeuversByClass: oldReadiedByClass,
    featManeuverClassBindings: oldFeatBindings,
    grantedClassSkills: _oldGrantedClassSkills,
    knownPsionicPowersByClass: oldKnownPsionicPowersByClass,
    mantles: oldMantles,
    ...baseCurrentData
  } = tierSyncedCurrentData;

  const mergedKnownByClass: Record<string, ReadonlyArray<string>> = {
    ...(oldKnownByClass ?? {}),
    ...sel.knownManeuversByClass
  };
  const mergedReadiedByClass: Record<string, ReadonlyArray<string>> = {
    ...(oldReadiedByClass ?? {}),
    ...sel.readiedManeuversByClass
  };
  const mergedFeatBindings: Record<string, string> = {
    ...(oldFeatBindings ?? {}),
    ...sel.featManeuverClassBindings
  };
  const rebuiltPsionicPowersByClass =
    levelHistory.length > 0 ? sel.knownPsionicPowersByClass : (oldKnownPsionicPowersByClass ?? {});
  const rebuiltMantles = levelHistory.length > 0 ? sel.mantlesList : (oldMantles ?? []);

  return syncAppliedTemplatesForTotalHd(
    {
      ...baseCurrentData,
      abilityScores: baseAbilities,
      tracks: nextTracks,
      baseDomains: domRes.baseDomains,
      domains: domRes.effectiveDomains,
      ...(Object.keys(domRes.domainGrantSources).length > 0 ? { domainGrantSources: domRes.domainGrantSources } : {}),
      ...(domRes.effectiveTradedPowers.length > 0 ? { tradedDomainPowers: domRes.effectiveTradedPowers } : {}),
      ...(domRes.devotionTrades.length > 0 ? { tradedDomainsForDevotion: domRes.devotionTrades } : {}),
      ...(domRes.resolvedSpontaneousDomainId !== undefined
        ? { spontaneousDomainId: domRes.resolvedSpontaneousDomainId }
        : {}),
      skillRanks: sel.skillRanks,
      ...(sel.learnedSkillTricks.length > 0 ? { learnedSkillTricks: sel.learnedSkillTricks } : {}),
      feats: sel.rebuiltFeats,
      selectedAcfs: sel.selectedAcfs,
      ...(sel.maneuversList.length > 0 ? { knownManeuvers: sel.maneuversList } : {}),
      ...(sel.stancesList.length > 0 ? { knownStances: sel.stancesList } : {}),
      ...(sel.explicitReadiedManeuvers !== undefined
        ? { readiedManeuvers: sel.explicitReadiedManeuvers.filter((id) => sel.maneuversList.includes(id)) }
        : {}),
      ...(Object.keys(mergedKnownByClass).length > 0 ? { knownManeuversByClass: mergedKnownByClass } : {}),
      ...(Object.keys(mergedReadiedByClass).length > 0 ? { readiedManeuversByClass: mergedReadiedByClass } : {}),
      ...(Object.keys(mergedFeatBindings).length > 0 ? { featManeuverClassBindings: mergedFeatBindings } : {}),
      ...(grantedClassSkills.length > 0 ? { grantedClassSkills } : {}),
      knownSpells: Array.from(sel.spellsSet),
      spellbooksByClass,
      ...(Object.keys(rebuiltPsionicPowersByClass).length > 0
        ? { knownPsionicPowersByClass: rebuiltPsionicPowersByClass }
        : {}),
      ...(rebuiltMantles.length > 0 ? { mantles: rebuiltMantles } : {}),
      scalingPools: featurePoolSummary.scalingPools,
      activeClassFeatures: featurePoolSummary.activeFeatureIds,
      levelHistory,
      ...(deityFavoredWeaponId !== undefined ? { deityFavoredWeaponId } : {}),
      ...(combatStyle !== undefined ? { combatStyle } : {}),
      ...(familiarId !== undefined ? { familiarId } : {}),
      ...(animalCompanionId !== undefined ? { animalCompanionId } : {}),
      companions: syncedCompanions,
      favoredEnemies,
      ...(Object.keys(favoredEnemyGrantSources).length > 0 ? { favoredEnemyGrantSources } : {}),
      rogueSpecialAbilities,
      ...(classFeatureSelections.length > 0 ? { classFeatureSelections } : {}),
      ...(hasClassFeatureChoiceValues ? { classFeatureChoiceValues: mergedClassFeatureChoiceValues } : {}),
      temporaryDamageReductions: modResult.temporaryDamageReductions,
      statModifiers: modResult.statModifiers
    },
    sysContent
  );
}

/**
 * Applies permanent level drain to an actor, popping the last `levelsDrained` records
 * from their chronological levelHistory and rebuilding actor state on the fly.
 */
export function applyPermanentLevelDrainToActor(
  state: GameState,
  entityId: EntityId,
  levelsDrained: number,
  options?: { readonly xpPolicy?: 'floor' | 'midpoint' | undefined }
): { readonly state: GameState; readonly success: boolean; readonly errorReason?: string } {
  return applyPermanentLevelDrain(state, entityId, levelsDrained, rebuildActorStateFromLevelHistory, options);
}

export {
  buildActorResourcePoolsComponent,
  syncActorResourcePoolsComponent
} from './progression/ledger_resource_pools.ts';

export {
  applyLevel1ResurrectionConDrain,
  applyNegativeLevelsToActor,
  buildCombatRuleOverridesFromActiveRules,
  buildSkillTrickEffectModifiers,
  collectActiveClassAndDomainRuleOverrides,
  collectActiveFeatRuleOverrides,
  expireNegativeLevelGraceIfElapsed,
  type ResolvedActiveCombatRules
};
