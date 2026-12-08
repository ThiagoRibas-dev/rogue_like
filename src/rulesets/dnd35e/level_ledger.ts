import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { DISCIPLINE_KEY_SKILL_MAP } from './combat/initiator.ts';
import { FAVORED_ENEMY_BONUS_STEP } from './companions.ts';
import { syncFeatHdTieredGrantsAndModifiers } from './combat/invariant_scaling.ts';
import { parseParameterizedFeatId } from './effect_bundle.ts';
import {
  buildRaceHitDieTrack,
  resolveHighestDragonTierForHd,
  syncEntityDragonAgeTier
} from './families/dragon_tier_effects.ts';
import { buildHitDieTrackFromClass } from './progression.ts';
import { buildClassChoiceModifiers, collectClassChoiceFeats } from './progression/ledger_choices.ts';
import {
  buildActorSpellbooksByClass,
  buildNegativeLevelModifiers,
  collectActiveClassFeaturesAndPools
} from './progression/ledger_features_spells.ts';
import {
  applyNegativeLevelsToActor,
  applyPermanentLevelDrain,
  expireNegativeLevelGraceIfElapsed
} from './progression/ledger_level_drain.ts';
import {
  buildClassAndDomainEffectModifiers,
  buildCombatRuleOverridesFromActiveRules,
  buildFeatEffectModifiers,
  buildSkillTrickEffectModifiers,
  collectActiveClassAndDomainRuleOverrides,
  collectActiveFeatRuleOverrides,
  collectActiveGrantedAndVirtualFeats,
  type ResolvedActiveCombatRules
} from './progression/ledger_modifiers.ts';
import { buildKnowledgeDevotionModifiers, buildSkillRankThresholdModifiers } from './skills.ts';
import { projectDnD35ActorSemanticTags } from './semantic_tags.ts';
import { syncAppliedTemplatesForTotalHd } from './templates.ts';
import type {
  AbilityScoresRecord,
  DnD35CharacterLevelRecord,
  DnD35EntityData,
  HitDieTrack
} from './types/dnd35e.types.ts';
import type { DnD35SystemContent } from './types/dnd35e_system.types.ts';

export * from './progression/ledger_features_spells.ts';
export * from './progression/ledger_modifiers.ts';

/**
 * Deterministically rebuilds an actor's tracks, ability scores, skills, feats, ACFs, spells,
 * per-class spellbooks, scaling pools, HP, and Effect Provider modifiers from their chronological levelHistory.
 *
 * @param currentData Current actor `DnD35EntityData`.
 * @param levelHistory Chronological level records.
 * @param sysContent Loaded D&D 3.5e system content.
 * @returns Rebuilt `DnD35EntityData`.
 */
export function rebuildActorStateFromLevelHistory(
  currentData: DnD35EntityData,
  levelHistory: ReadonlyArray<DnD35CharacterLevelRecord>,
  sysContent: DnD35SystemContent,
  currentGlobalTurn = 0
): DnD35EntityData {
  const classCounts = new Map<string, number>();
  const classOrder: string[] = [];
  let racialHdFromHistory = 0;
  for (const rec of levelHistory) {
    if (rec.entryKind === 'racial_hd' || sysContent.classes[rec.classId] === undefined) {
      racialHdFromHistory += 1;
      continue;
    }
    const current = classCounts.get(rec.classId) ?? 0;
    classCounts.set(rec.classId, current + 1);
    if (!classOrder.includes(rec.classId)) {
      classOrder.push(rec.classId);
    }
  }

  const raceDefForRhd = currentData.raceId ? sysContent.races[currentData.raceId] : undefined;
  const ctEngineForRhd = raceDefForRhd ? sysContent.creatureTypes[raceDefForRhd.creatureType] : undefined;
  const racialTracks: HitDieTrack[] =
    racialHdFromHistory > 0 && raceDefForRhd
      ? [buildRaceHitDieTrack(raceDefForRhd, ctEngineForRhd, racialHdFromHistory)]
      : [...currentData.tracks.filter((t) => sysContent.classes[t.trackId] === undefined)];
  const classTracks: HitDieTrack[] = [];
  for (const classId of classOrder) {
    const classDef = sysContent.classes[classId];
    const levels = classCounts.get(classId) ?? 1;
    if (classDef) {
      classTracks.push(buildHitDieTrackFromClass(classDef, levels));
    }
  }
  const nextTracks: ReadonlyArray<HitDieTrack> = [...racialTracks, ...classTracks];
  const tierSyncedCurrentData =
    racialHdFromHistory > 0 && raceDefForRhd && (raceDefForRhd.rhdProgression?.tiers?.length ?? 0) > 0
      ? (() => {
          const targetTier = resolveHighestDragonTierForHd(raceDefForRhd, racialHdFromHistory);
          return targetTier
            ? syncEntityDragonAgeTier(currentData, raceDefForRhd, targetTier.tierId, ctEngineForRhd)
            : currentData;
        })()
      : currentData;

  const baseAbilities: AbilityScoresRecord = tierSyncedCurrentData.abilityScores;
  const skillRanks: Record<string, number> = {};
  const skillTricksSet = new Set<string>();
  const rebuiltFeats: string[] = [];
  const acfsSet = new Set<string>();
  const spellsSet = new Set<string>();
  const maneuversList: string[] = [];
  const stancesList: string[] = [];
  const knownManeuversByClass: Record<string, string[]> = {};
  const readiedManeuversByClass: Record<string, string[]> = {};
  const featManeuverClassBindings: Record<string, string> = {};
  let explicitReadiedManeuvers: ReadonlyArray<string> | undefined;

  for (const rec of levelHistory) {
    for (const [sId, delta] of Object.entries(rec.addedSkillRanks)) {
      skillRanks[sId] = (skillRanks[sId] ?? 0) + delta;
    }
    for (const stId of rec.selectedSkillTricks ?? []) {
      skillTricksSet.add(stId);
    }
    for (const f of rec.selectedFeats) {
      const baseId = f.includes(':') ? f.split(':')[0]! : f;
      const featDef = sysContent.feats?.[f] ?? sysContent.feats?.[baseId];
      const isStacking = featDef?.repeatable?.mode === 'stacking' || f === 'toughness' || f === 'extra_turning';
      if (isStacking || !rebuiltFeats.includes(f)) {
        rebuiltFeats.push(f);
      }
    }
    for (const a of rec.selectedAcfs) acfsSet.add(a);
    for (const sp of rec.learnedSpells) spellsSet.add(sp);
    if (rec.featManeuverClassBindings) {
      for (const [maneuverId, classId] of Object.entries(rec.featManeuverClassBindings)) {
        featManeuverClassBindings[maneuverId] = classId;
      }
    }
    const isInitiatorClass =
      rec.entryKind !== 'racial_hd' && sysContent.classes[rec.classId]?.initiatorProfile !== undefined;
    for (const mId of rec.selectedManeuvers ?? []) {
      if (!maneuversList.includes(mId)) maneuversList.push(mId);
      if (isInitiatorClass) {
        const list = (knownManeuversByClass[rec.classId] ??= []);
        if (!list.includes(mId)) list.push(mId);
      }
    }
    if (rec.swappedManeuver) {
      const removeIdx = maneuversList.indexOf(rec.swappedManeuver.removeId);
      if (removeIdx >= 0) maneuversList.splice(removeIdx, 1);
      if (!maneuversList.includes(rec.swappedManeuver.addId)) {
        maneuversList.push(rec.swappedManeuver.addId);
      }
      if (isInitiatorClass) {
        const list = (knownManeuversByClass[rec.classId] ??= []);
        const clsRemoveIdx = list.indexOf(rec.swappedManeuver.removeId);
        if (clsRemoveIdx >= 0) list.splice(clsRemoveIdx, 1);
        if (!list.includes(rec.swappedManeuver.addId)) {
          list.push(rec.swappedManeuver.addId);
        }
      }
    }
    for (const stId of rec.selectedStances ?? []) {
      if (!stancesList.includes(stId)) stancesList.push(stId);
    }
    if (rec.readiedManeuvers !== undefined && rec.readiedManeuvers.length > 0) {
      explicitReadiedManeuvers = rec.readiedManeuvers;
      if (isInitiatorClass) {
        readiedManeuversByClass[rec.classId] = [...rec.readiedManeuvers];
      }
    }
  }

  const selectedAcfs = Array.from(acfsSet);
  const suppressedIds = tierSyncedCurrentData.suppressedBundleIds ?? [];

  const featurePoolSummary = collectActiveClassFeaturesAndPools(
    nextTracks,
    selectedAcfs,
    sysContent.classes,
    currentData.spentLiteracySkillPoints ?? false,
    suppressedIds
  );

  // Resolve cumulative domains, bonus domains, traded domain powers, and whole-domain Devotion trades
  const baseDomains = currentData.baseDomains ?? currentData.domains ?? [];
  const domainSet = new Set<string>(baseDomains);
  const tradedPowerSet = new Set<string>(
    currentData.baseDomains === undefined ? (currentData.tradedDomainPowers ?? []) : []
  );
  const devotionTrades: Array<{ readonly domainId: string; readonly devotionFeatId: string }> = [];
  for (const rec of levelHistory) {
    for (const dId of rec.addedDomains ?? []) domainSet.add(dId);
    for (const pId of rec.tradedDomainPowers ?? []) tradedPowerSet.add(pId);
    for (const trade of rec.tradedDomainsForDevotion ?? []) {
      domainSet.delete(trade.domainId);
      tradedPowerSet.delete(trade.domainId);
      if (!devotionTrades.some((t) => t.domainId === trade.domainId)) {
        devotionTrades.push(trade);
      }
      if (!rebuiltFeats.includes(trade.devotionFeatId)) {
        rebuiltFeats.push(trade.devotionFeatId);
      }
    }
  }

  let fixedSpontaneousDomainId: string | undefined;
  for (const track of nextTracks) {
    const classDef = sysContent.classes[track.trackId];
    if (!classDef || track.levels <= 0) continue;
    for (const fid of featurePoolSummary.activeFeatureIds) {
      const detail = classDef.featureDetails[fid];
      if (!detail || suppressedIds.includes(fid)) continue;
      if (detail.grantsBonusDomain?.preferredDomainId) {
        const prefId = detail.grantsBonusDomain.preferredDomainId;
        if (!domainSet.has(prefId) && !devotionTrades.some((t) => t.domainId === prefId)) {
          domainSet.add(prefId);
        }
      }
      if (detail.spontaneousConversionFixedDomainId) {
        fixedSpontaneousDomainId = detail.spontaneousConversionFixedDomainId;
      }
    }
  }
  const effectiveDomains = Array.from(domainSet);
  const effectiveTradedPowers = Array.from(tradedPowerSet);
  const resolvedSpontaneousDomainId = fixedSpontaneousDomainId ?? currentData.spontaneousDomainId;

  const preliminaryData: DnD35EntityData = {
    ...currentData,
    tracks: nextTracks,
    domains: effectiveDomains,
    tradedDomainPowers: effectiveTradedPowers,
    ...(resolvedSpontaneousDomainId !== undefined ? { spontaneousDomainId: resolvedSpontaneousDomainId } : {}),
    activeClassFeatures: featurePoolSummary.activeFeatureIds,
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
    selectedAcfs,
    effectiveDomains,
    sysContent.classes,
    sysContent.domains,
    suppressedIds,
    activeTags,
    effectiveTradedPowers
  );
  for (const f of bundleGrantedFeats) {
    if (!rebuiltFeats.includes(f)) {
      rebuiltFeats.push(f);
    }
  }

  const deityFavoredWeaponId =
    levelHistory.find((r) => r.deityFavoredWeaponId)?.deityFavoredWeaponId ?? currentData.deityFavoredWeaponId;
  const combatStyle = levelHistory.find((r) => r.combatStyle)?.combatStyle ?? currentData.combatStyle;
  const familiarId = levelHistory.find((r) => r.familiarId)?.familiarId ?? currentData.familiarId;
  const animalCompanionId =
    levelHistory.find((r) => r.animalCompanionId)?.animalCompanionId ?? currentData.animalCompanionId;

  const feMap = new Map<string, number>();
  const hasHistoryFavoredEnemies = levelHistory.some(
    (r) => r.favoredEnemyAdded !== undefined || r.favoredEnemyBoosted !== undefined
  );
  if (!hasHistoryFavoredEnemies && currentData.favoredEnemies) {
    for (const fe of currentData.favoredEnemies) feMap.set(fe.creatureType, fe.bonus);
  }
  for (const rec of levelHistory) {
    if (rec.favoredEnemyAdded) {
      feMap.set(rec.favoredEnemyAdded, Math.max(FAVORED_ENEMY_BONUS_STEP, feMap.get(rec.favoredEnemyAdded) ?? 0));
    }
    if (rec.favoredEnemyBoosted) {
      feMap.set(
        rec.favoredEnemyBoosted,
        (feMap.get(rec.favoredEnemyBoosted) ?? FAVORED_ENEMY_BONUS_STEP) + FAVORED_ENEMY_BONUS_STEP
      );
    }
  }
  const favoredEnemies = Array.from(feMap.entries()).map(([creatureType, bonus]) => ({ creatureType, bonus }));

  const rogueSpecialAbilities = Array.from(
    new Set([
      ...(currentData.rogueSpecialAbilities ?? []),
      ...levelHistory.map((r) => r.rogueSpecialAbility).filter((a): a is string => Boolean(a))
    ])
  );

  const choiceFeats = collectClassChoiceFeats(
    featurePoolSummary.activeFeatureIds,
    effectiveDomains,
    deityFavoredWeaponId,
    combatStyle,
    familiarId,
    currentData.companions,
    featurePoolSummary.scalingPools,
    rogueSpecialAbilities,
    sysContent,
    activeTags,
    effectiveTradedPowers
  );
  for (const f of choiceFeats) {
    if (!rebuiltFeats.includes(f)) rebuiltFeats.push(f);
  }

  const spellbooksByClass = buildActorSpellbooksByClass(
    nextTracks,
    levelHistory,
    effectiveDomains,
    currentData.prohibitedSchools ?? [],
    sysContent,
    currentData.alignment
  );
  for (const sb of Object.values(spellbooksByClass)) {
    for (const spId of sb.knownSpellIds) {
      spellsSet.add(spId);
    }
  }

  const grantedClassSkillsSet = new Set<string>();
  for (const rawFeat of rebuiltFeats) {
    const parsed = parseParameterizedFeatId(rawFeat);
    const featDef = sysContent.feats?.[rawFeat] ?? sysContent.feats?.[parsed.baseFeatId];
    const grantSpec = featDef?.grantsManeuverSelection;
    if (!grantSpec || !parsed.targetId) continue;
    const mDef = sysContent.maneuvers?.[parsed.targetId];
    if (!mDef) continue;
    if (grantSpec.kind === 'maneuver') {
      if (!maneuversList.includes(mDef.id)) maneuversList.push(mDef.id);
    } else if (grantSpec.kind === 'stance') {
      if (!stancesList.includes(mDef.id)) stancesList.push(mDef.id);
    }
    if (grantSpec.grantDisciplineKeySkillAsClassSkill) {
      const keySkill = DISCIPLINE_KEY_SKILL_MAP[mDef.discipline];
      if (keySkill) grantedClassSkillsSet.add(keySkill);
    }
  }
  const grantedClassSkills = Array.from(grantedClassSkillsSet);

  const nonClassMods = (tierSyncedCurrentData.statModifiers ?? []).filter((m) => {
    const sp = m.sourcePath ?? '';
    return (
      !sp.startsWith('class:') &&
      !sp.startsWith('domain:') &&
      !sp.startsWith('familiar:') &&
      !sp.startsWith('condition:negative_level') &&
      !sp.startsWith('skill:') &&
      !sp.startsWith('skill_trick:') &&
      !sp.startsWith('feat:')
    );
  });

  const classAndDomainMods = buildClassAndDomainEffectModifiers(
    nextTracks,
    selectedAcfs,
    effectiveDomains,
    sysContent.classes,
    sysContent.domains,
    suppressedIds,
    activeTags,
    effectiveTradedPowers
  );
  const choiceMods = buildClassChoiceModifiers(
    favoredEnemies,
    familiarId,
    currentData.companions,
    featurePoolSummary.scalingPools,
    sysContent
  );
  const featMods = buildFeatEffectModifiers(rebuiltFeats, sysContent.feats, suppressedIds, activeTags);
  const knowledgeDevotionMods = sysContent.skills
    ? buildKnowledgeDevotionModifiers(
        rebuiltFeats,
        skillRanks,
        baseAbilities,
        sysContent.feats,
        sysContent.skills,
        suppressedIds
      )
    : [];
  const learnedSkillTricks = Array.from(skillTricksSet);
  const skillTrickMods = sysContent.skillTricks
    ? buildSkillTrickEffectModifiers(learnedSkillTricks, sysContent.skillTricks, suppressedIds)
    : [];
  const skillThresholdMods = sysContent.skills ? buildSkillRankThresholdModifiers(skillRanks, sysContent.skills) : [];
  const hasActiveNegativeLevelGrace =
    currentData.negativeLevelGraceUntilTurn !== undefined &&
    currentGlobalTurn < currentData.negativeLevelGraceUntilTurn;
  const negMods = hasActiveNegativeLevelGrace ? [] : buildNegativeLevelModifiers(currentData.negativeLevels ?? 0);
  const preTieredData: DnD35EntityData = {
    ...currentData,
    tracks: nextTracks,
    feats: rebuiltFeats
  };
  const nextTotalHd = nextTracks.reduce((sum, t) => sum + t.levels, 0);
  const hdTieredFeatGrants = syncFeatHdTieredGrantsAndModifiers(preTieredData, sysContent, Math.max(1, nextTotalHd));

  const syncedCompanions = [...(currentData.companions ?? [])];
  if (animalCompanionId && !syncedCompanions.some((c) => c.tags.includes('animal_companion'))) {
    syncedCompanions.push({
      id: `comp_${animalCompanionId}`,
      raceId: animalCompanionId,
      tags: ['animal_companion']
    });
  }
  if (familiarId && !syncedCompanions.some((c) => c.tags.includes('familiar'))) {
    syncedCompanions.push({
      id: `fam_${familiarId}`,
      raceId: familiarId,
      tags: ['familiar']
    });
  }
  // Pass 1: gather all companionUpgradeTags across every active class feature before hydrating companionGrant entries.
  const upgradeTagsByClass = new Map<string, string[]>();
  for (const track of nextTracks) {
    const classDef = sysContent.classes[track.trackId];
    if (!classDef || track.levels <= 0) continue;
    const collected: string[] = [];
    for (const fid of featurePoolSummary.activeFeatureIds) {
      const detail = classDef.featureDetails[fid];
      if (!detail || suppressedIds.includes(fid)) continue;
      for (const ut of detail.companionUpgradeTags ?? []) {
        if (!collected.includes(ut)) collected.push(ut);
      }
    }
    upgradeTagsByClass.set(track.trackId, collected);
  }
  // Pass 2: hydrate each companionGrant using the complete set of upgrade tags earned on that track.
  for (const track of nextTracks) {
    const classDef = sysContent.classes[track.trackId];
    if (!classDef || track.levels <= 0) continue;
    const classUpgrades = upgradeTagsByClass.get(track.trackId) ?? [];
    for (const fid of featurePoolSummary.activeFeatureIds) {
      const detail = classDef.featureDetails[fid];
      if (!detail?.companionGrant || suppressedIds.includes(fid)) continue;
      const grant = detail.companionGrant;
      const existingIdx = syncedCompanions.findIndex((c) => c.id === grant.id);
      const mergedGrantedTags = Array.from(new Set([...grant.grantedTags, ...classUpgrades]));
      const nextEntry = {
        ...(existingIdx >= 0 ? syncedCompanions[existingIdx]! : {}),
        id: grant.id,
        raceId: grant.raceId,
        ...(grant.name !== undefined ? { name: grant.name } : {}),
        tags: grant.tags,
        ...(grant.templateIds.length > 0 ? { templateIds: grant.templateIds } : {}),
        inheritMasterBaseSaves: grant.inheritMasterBaseSaves,
        effectiveHdMode: grant.effectiveHdMode,
        hpFormula: grant.hpFormula,
        respawnPolicy: grant.respawnPolicy,
        ...(mergedGrantedTags.length > 0 ? { grantedTags: mergedGrantedTags } : {}),
        scalingSourceClassId: track.trackId
      };
      if (existingIdx >= 0) {
        syncedCompanions[existingIdx] = nextEntry;
      } else {
        syncedCompanions.push(nextEntry);
      }
    }
  }

  const {
    knownManeuvers: _oldKnownManeuvers,
    knownStances: _oldKnownStances,
    readiedManeuvers: _oldReadiedManeuvers,
    knownManeuversByClass: oldKnownByClass,
    readiedManeuversByClass: oldReadiedByClass,
    featManeuverClassBindings: oldFeatBindings,
    grantedClassSkills: _oldGrantedClassSkills,
    ...baseCurrentData
  } = tierSyncedCurrentData;

  const mergedKnownByClass: Record<string, ReadonlyArray<string>> = {
    ...(oldKnownByClass ?? {}),
    ...knownManeuversByClass
  };
  const mergedReadiedByClass: Record<string, ReadonlyArray<string>> = {
    ...(oldReadiedByClass ?? {}),
    ...readiedManeuversByClass
  };
  const mergedFeatBindings: Record<string, string> = {
    ...(oldFeatBindings ?? {}),
    ...featManeuverClassBindings
  };

  return syncAppliedTemplatesForTotalHd(
    {
      ...baseCurrentData,
      abilityScores: baseAbilities,
      tracks: nextTracks,
      baseDomains,
      domains: effectiveDomains,
      ...(effectiveTradedPowers.length > 0 ? { tradedDomainPowers: effectiveTradedPowers } : {}),
      ...(devotionTrades.length > 0 ? { tradedDomainsForDevotion: devotionTrades } : {}),
      ...(resolvedSpontaneousDomainId !== undefined ? { spontaneousDomainId: resolvedSpontaneousDomainId } : {}),
      skillRanks,
      ...(learnedSkillTricks.length > 0 ? { learnedSkillTricks } : {}),
      feats: rebuiltFeats,
      selectedAcfs,
      ...(maneuversList.length > 0 ? { knownManeuvers: maneuversList } : {}),
      ...(stancesList.length > 0 ? { knownStances: stancesList } : {}),
      ...(explicitReadiedManeuvers !== undefined
        ? { readiedManeuvers: explicitReadiedManeuvers.filter((id) => maneuversList.includes(id)) }
        : {}),
      ...(Object.keys(mergedKnownByClass).length > 0 ? { knownManeuversByClass: mergedKnownByClass } : {}),
      ...(Object.keys(mergedReadiedByClass).length > 0 ? { readiedManeuversByClass: mergedReadiedByClass } : {}),
      ...(Object.keys(mergedFeatBindings).length > 0 ? { featManeuverClassBindings: mergedFeatBindings } : {}),
      ...(grantedClassSkills.length > 0 ? { grantedClassSkills } : {}),
      knownSpells: Array.from(spellsSet),
      spellbooksByClass,
      scalingPools: featurePoolSummary.scalingPools,
      activeClassFeatures: featurePoolSummary.activeFeatureIds,
      levelHistory,
      ...(deityFavoredWeaponId !== undefined ? { deityFavoredWeaponId } : {}),
      ...(combatStyle !== undefined ? { combatStyle } : {}),
      ...(familiarId !== undefined ? { familiarId } : {}),
      ...(animalCompanionId !== undefined ? { animalCompanionId } : {}),
      companions: syncedCompanions,
      favoredEnemies,
      rogueSpecialAbilities,
      temporaryDamageReductions: hdTieredFeatGrants.temporaryDamageReductions,
      statModifiers: [
        ...nonClassMods,
        ...classAndDomainMods,
        ...choiceMods,
        ...featMods,
        ...hdTieredFeatGrants.statModifiers,
        ...knowledgeDevotionMods,
        ...skillThresholdMods,
        ...skillTrickMods,
        ...negMods
      ]
    },
    sysContent
  );
}

/**
 * Applies permanent level drain to an actor, popping the last `levelsDrained` records
 * from their chronological levelHistory and rebuilding actor state on the fly.
 *
 * @param state Current GameState.
 * @param entityId Target actor EntityId.
 * @param levelsDrained Number of levels to permanently drain.
 * @returns Updated GameState and success indicator.
 */
export function applyPermanentLevelDrainToActor(
  state: GameState,
  entityId: EntityId,
  levelsDrained: number
): { readonly state: GameState; readonly success: boolean; readonly errorReason?: string } {
  return applyPermanentLevelDrain(state, entityId, levelsDrained, rebuildActorStateFromLevelHistory);
}

export {
  buildActorResourcePoolsComponent,
  syncActorResourcePoolsComponent
} from './progression/ledger_resource_pools.ts';

export {
  applyNegativeLevelsToActor,
  buildCombatRuleOverridesFromActiveRules,
  buildSkillTrickEffectModifiers,
  collectActiveClassAndDomainRuleOverrides,
  collectActiveFeatRuleOverrides,
  expireNegativeLevelGraceIfElapsed,
  type ResolvedActiveCombatRules
};
