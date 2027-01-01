import { buildRaceHitDieTrack, resolveHighestDragonTierForHd } from '../families/dragon_tier_effects.ts';
import { foldProgressionTierSnapshot } from '../families/progression_tier_projection.ts';
import { buildHitDieTrackFromClass } from '../progression.ts';
import type { DnD35CharacterLevelRecord, DnD35EntityData, HitDieTrack } from '../types/dnd35e.types.ts';
import type { DnD35SystemContent } from '../types/dnd35e_system.types.ts';

const HISTORY_FAVORED_ENEMY_STEP = 2;

/** Rebuilt tracks and dragon age-tier state derived from `levelHistory`. */
export interface HistoryTracksAndTierResult {
  readonly nextTracks: ReadonlyArray<HitDieTrack>;
  readonly tierSyncedCurrentData: DnD35EntityData;
}

/** Accumulated discrete character selections across chronological `levelHistory`. */
export interface LevelHistoryAccumulatedSelections {
  readonly skillRanks: Record<string, number>;
  readonly learnedSkillTricks: ReadonlyArray<string>;
  readonly rebuiltFeats: string[];
  readonly selectedAcfs: ReadonlyArray<string>;
  readonly spellsSet: Set<string>;
  readonly maneuversList: string[];
  readonly stancesList: string[];
  readonly knownManeuversByClass: Record<string, string[]>;
  readonly readiedManeuversByClass: Record<string, string[]>;
  readonly featManeuverClassBindings: Record<string, string>;
  readonly explicitReadiedManeuvers: ReadonlyArray<string> | undefined;
  readonly classFeatureChoiceValues: Readonly<Record<string, string>>;
  readonly knownPsionicPowersByClass: Record<string, string[]>;
  readonly mantlesList: string[];
}

/** Rebuilt tracks & Dragon RHD tier snapshot from chronological `levelHistory`. */
export function buildTracksAndDragonTierFromHistory(
  currentData: DnD35EntityData,
  levelHistory: ReadonlyArray<DnD35CharacterLevelRecord>,
  sysContent: DnD35SystemContent
): HistoryTracksAndTierResult {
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
          if (!targetTier) return currentData;
          if (currentData.ageCategoryId === targetTier.tierId) return currentData;
          const nextFold = foldProgressionTierSnapshot(raceDefForRhd, targetTier.tierId);
          if (!nextFold) return { ...currentData, ageCategoryId: targetTier.tierId };
          const prevFold = currentData.ageCategoryId
            ? foldProgressionTierSnapshot(raceDefForRhd, currentData.ageCategoryId)
            : undefined;
          const prevTierLa = prevFold?.levelAdjustment ?? raceDefForRhd.levelAdjustment ?? 0;
          const nextTierLa = nextFold.levelAdjustment ?? raceDefForRhd.levelAdjustment ?? 0;
          const nextLa = Math.max(0, (currentData.levelAdjustment ?? prevTierLa) + (nextTierLa - prevTierLa));
          const cleanedMods = (currentData.statModifiers ?? []).filter(
            (m) => !(m.sourcePath ?? '').startsWith(`race:${raceDefForRhd.id}/tier:`)
          );
          const { damageReduction: _prevDr, spellResistance: _prevSr, ...baseRest } = currentData;
          return {
            ...baseRest,
            ageCategoryId: targetTier.tierId,
            sizeCategory: nextFold.sizeCategory,
            movementModes: nextFold.movementModes,
            naturalWeapons: [...nextFold.naturalWeapons],
            weaponBypassTags: [...nextFold.weaponBypassTags],
            levelAdjustment: nextLa,
            cr: nextFold.cr,
            ...(nextFold.spellResistance !== undefined ? { spellResistance: nextFold.spellResistance } : {}),
            ...(nextFold.damageReduction !== undefined ? { damageReduction: nextFold.damageReduction } : {}),
            subtypes: Array.from(new Set([...(currentData.subtypes ?? []), ...nextFold.unlockedTags])),
            feats: Array.from(new Set([...currentData.feats, ...nextFold.unlockedFeats])),
            statModifiers: [...cleanedMods, ...nextFold.unlockedModifiers]
          };
        })()
      : currentData;

  return { nextTracks, tierSyncedCurrentData };
}

/** Accumulates skills, feats, ACFs, spells, martial maneuvers, and stances across `levelHistory`. */
export function accumulateLevelHistorySelections(
  levelHistory: ReadonlyArray<DnD35CharacterLevelRecord>,
  sysContent: DnD35SystemContent
): LevelHistoryAccumulatedSelections {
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
  const classFeatureChoiceValues: Record<string, string> = {};
  const knownPsionicPowersByClass: Record<string, string[]> = {};
  const mantlesList: string[] = [];
  let explicitReadiedManeuvers: ReadonlyArray<string> | undefined;

  const standaloneInitiatorOrder: string[] = [];
  const standaloneManifesterOrder: string[] = [];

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
      const isStacking = featDef?.repeatable?.mode === 'stacking';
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
    if (rec.classFeatureChoiceValues) {
      for (const [featureId, choiceVal] of Object.entries(rec.classFeatureChoiceValues)) {
        classFeatureChoiceValues[featureId] = choiceVal;
      }
    }
    const recInitProf = rec.entryKind !== 'racial_hd' ? sysContent.classes[rec.classId]?.initiatorProfile : undefined;
    if (
      recInitProf &&
      recInitProf.deckMode !== 'attaches_to_existing' &&
      !standaloneInitiatorOrder.includes(rec.classId)
    ) {
      standaloneInitiatorOrder.push(rec.classId);
    }
    const targetInitiatorClassId =
      recInitProf === undefined
        ? undefined
        : recInitProf.deckMode === 'attaches_to_existing'
          ? (rec.advancedPrestigeTargets?.martial_initiator ?? standaloneInitiatorOrder[0])
          : rec.classId;
    for (const mId of rec.selectedManeuvers ?? []) {
      if (!maneuversList.includes(mId)) maneuversList.push(mId);
      if (targetInitiatorClassId !== undefined) {
        const list = (knownManeuversByClass[targetInitiatorClassId] ??= []);
        if (!list.includes(mId)) list.push(mId);
      }
    }
    if (rec.swappedManeuver) {
      const removeIdx = maneuversList.indexOf(rec.swappedManeuver.removeId);
      if (removeIdx >= 0) maneuversList.splice(removeIdx, 1);
      if (!maneuversList.includes(rec.swappedManeuver.addId)) {
        maneuversList.push(rec.swappedManeuver.addId);
      }
      if (targetInitiatorClassId !== undefined) {
        const list = (knownManeuversByClass[targetInitiatorClassId] ??= []);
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
      if (targetInitiatorClassId !== undefined) {
        readiedManeuversByClass[targetInitiatorClassId] = [...rec.readiedManeuvers];
      }
    }

    const recPsionicProf = rec.entryKind !== 'racial_hd' ? sysContent.classes[rec.classId]?.psionicProfile : undefined;
    if (recPsionicProf !== undefined && !standaloneManifesterOrder.includes(rec.classId)) {
      standaloneManifesterOrder.push(rec.classId);
    }
    const coveredPsionicByClass = new Set<string>();
    if (rec.selectedPsionicPowersByClass) {
      for (const [pClsId, pList] of Object.entries(rec.selectedPsionicPowersByClass)) {
        const dst = (knownPsionicPowersByClass[pClsId] ??= []);
        for (const pId of pList) {
          coveredPsionicByClass.add(pId);
          if (!dst.includes(pId)) dst.push(pId);
        }
      }
    }
    const flatPsionicTargetClassId =
      (recPsionicProf !== undefined ? rec.classId : undefined) ??
      rec.advancedPrestigeTargets?.psionics ??
      standaloneManifesterOrder[0] ??
      rec.classId;
    for (const pId of rec.selectedPsionicPowers ?? []) {
      if (coveredPsionicByClass.has(pId)) continue;
      const dst = (knownPsionicPowersByClass[flatPsionicTargetClassId] ??= []);
      if (!dst.includes(pId)) dst.push(pId);
    }
    for (const mId of rec.selectedMantles ?? []) {
      if (!mantlesList.includes(mId)) mantlesList.push(mId);
    }
  }

  return {
    skillRanks,
    learnedSkillTricks: Array.from(skillTricksSet),
    rebuiltFeats,
    selectedAcfs: Array.from(acfsSet),
    spellsSet,
    maneuversList,
    stancesList,
    knownManeuversByClass,
    readiedManeuversByClass,
    featManeuverClassBindings,
    classFeatureChoiceValues,
    explicitReadiedManeuvers,
    knownPsionicPowersByClass,
    mantlesList
  };
}

/** Resolves cumulative domains, traded domain powers, Devotion feats, and spontaneous fixed domains. */
export function resolveCumulativeDomainsAndDevotionTrades(
  currentData: DnD35EntityData,
  levelHistory: ReadonlyArray<DnD35CharacterLevelRecord>,
  nextTracks: ReadonlyArray<HitDieTrack>,
  activeFeatureIds: ReadonlyArray<string>,
  suppressedIds: ReadonlyArray<string>,
  sysContent: DnD35SystemContent,
  rebuiltFeats: string[]
): {
  readonly baseDomains: ReadonlyArray<string>;
  readonly effectiveDomains: ReadonlyArray<string>;
  readonly domainGrantSources: Readonly<Record<string, string>>;
  readonly effectiveTradedPowers: ReadonlyArray<string>;
  readonly devotionTrades: ReadonlyArray<{ readonly domainId: string; readonly devotionFeatId: string }>;
  readonly resolvedSpontaneousDomainId: string | undefined;
} {
  const baseDomains = currentData.baseDomains ?? currentData.domains ?? [];
  const domainSet = new Set<string>(baseDomains);
  const domainGrantSources: Record<string, string> = { ...(currentData.domainGrantSources ?? {}) };
  const tradedPowerSet = new Set<string>(
    currentData.baseDomains === undefined ? (currentData.tradedDomainPowers ?? []) : []
  );
  const devotionTrades: Array<{ readonly domainId: string; readonly devotionFeatId: string }> = [];
  for (const rec of levelHistory) {
    for (const dId of rec.addedDomains ?? []) {
      domainSet.add(dId);
      domainGrantSources[dId] = rec.domainGrantSources?.[dId] ?? domainGrantSources[dId] ?? `class:${rec.classId}`;
    }
    if (rec.domainGrantSources) {
      for (const [dId, owner] of Object.entries(rec.domainGrantSources)) {
        if (domainSet.has(dId)) {
          domainGrantSources[dId] = owner;
        }
      }
    }
    for (const pId of rec.tradedDomainPowers ?? []) tradedPowerSet.add(pId);
    for (const trade of rec.tradedDomainsForDevotion ?? []) {
      domainSet.delete(trade.domainId);
      delete domainGrantSources[trade.domainId];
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
    for (const fid of activeFeatureIds) {
      const detail = classDef.featureDetails[fid];
      if (!detail || suppressedIds.includes(fid)) continue;
      if (detail.grantsBonusDomain?.preferredDomainId) {
        const prefId = detail.grantsBonusDomain.preferredDomainId;
        if (!domainSet.has(prefId) && !devotionTrades.some((t) => t.domainId === prefId)) {
          domainSet.add(prefId);
          domainGrantSources[prefId] = domainGrantSources[prefId] ?? `class:${track.trackId}`;
        }
      }
      if (detail.spontaneousConversionFixedDomainId) {
        fixedSpontaneousDomainId = detail.spontaneousConversionFixedDomainId;
      }
    }
  }

  return {
    baseDomains,
    effectiveDomains: Array.from(domainSet),
    domainGrantSources,
    effectiveTradedPowers: Array.from(tradedPowerSet),
    devotionTrades,
    resolvedSpontaneousDomainId: fixedSpontaneousDomainId ?? currentData.spontaneousDomainId
  };
}

/** Resolves favored enemies, class feature selections, and legacy choice IDs from `levelHistory`. */
export function resolveChoiceSelectionsFromHistory(
  currentData: DnD35EntityData,
  levelHistory: ReadonlyArray<DnD35CharacterLevelRecord>
): {
  readonly deityFavoredWeaponId: string | undefined;
  readonly combatStyle: DnD35EntityData['combatStyle'];
  readonly familiarId: string | undefined;
  readonly animalCompanionId: string | undefined;
  readonly favoredEnemies: ReadonlyArray<{ readonly creatureType: string; readonly bonus: number }>;
  readonly favoredEnemyGrantSources: Readonly<Record<string, string>>;
  readonly rogueSpecialAbilities: ReadonlyArray<string>;
  readonly classFeatureSelections: ReadonlyArray<string>;
} {
  const deityFavoredWeaponId =
    levelHistory.find((r) => r.deityFavoredWeaponId)?.deityFavoredWeaponId ?? currentData.deityFavoredWeaponId;
  const combatStyle = levelHistory.find((r) => r.combatStyle)?.combatStyle ?? currentData.combatStyle;
  const familiarId = levelHistory.find((r) => r.familiarId)?.familiarId ?? currentData.familiarId;
  const animalCompanionId =
    levelHistory.find((r) => r.animalCompanionId)?.animalCompanionId ?? currentData.animalCompanionId;

  const feMap = new Map<string, number>();
  const favoredEnemyGrantSources: Record<string, string> = { ...(currentData.favoredEnemyGrantSources ?? {}) };
  const hasHistoryFavoredEnemies = levelHistory.some(
    (r) => r.favoredEnemyAdded !== undefined || r.favoredEnemyBoosted !== undefined
  );
  if (!hasHistoryFavoredEnemies && currentData.favoredEnemies) {
    for (const fe of currentData.favoredEnemies) feMap.set(fe.creatureType, fe.bonus);
  }
  for (const rec of levelHistory) {
    if (rec.favoredEnemyAdded) {
      feMap.set(rec.favoredEnemyAdded, Math.max(HISTORY_FAVORED_ENEMY_STEP, feMap.get(rec.favoredEnemyAdded) ?? 0));
      favoredEnemyGrantSources[rec.favoredEnemyAdded] =
        rec.favoredEnemyGrantSources?.[rec.favoredEnemyAdded] ??
        favoredEnemyGrantSources[rec.favoredEnemyAdded] ??
        `class:${rec.classId}`;
    }
    if (rec.favoredEnemyBoosted) {
      feMap.set(
        rec.favoredEnemyBoosted,
        (feMap.get(rec.favoredEnemyBoosted) ?? HISTORY_FAVORED_ENEMY_STEP) + HISTORY_FAVORED_ENEMY_STEP
      );
      if (rec.favoredEnemyGrantSources?.[rec.favoredEnemyBoosted]) {
        favoredEnemyGrantSources[rec.favoredEnemyBoosted] = rec.favoredEnemyGrantSources[rec.favoredEnemyBoosted]!;
      }
    }
  }
  const favoredEnemies = Array.from(feMap.entries()).map(([creatureType, bonus]) => ({ creatureType, bonus }));
  const classFeatureSelections = Array.from(
    new Set([
      ...(currentData.classFeatureSelections ?? []),
      ...(currentData.rogueSpecialAbilities ?? []),
      ...levelHistory.flatMap((r) => r.classFeatureSelections ?? []),
      ...levelHistory.map((r) => r.rogueSpecialAbility).filter((a): a is string => Boolean(a))
    ])
  );

  return {
    deityFavoredWeaponId,
    combatStyle,
    familiarId,
    animalCompanionId,
    favoredEnemies,
    favoredEnemyGrantSources,
    rogueSpecialAbilities: classFeatureSelections,
    classFeatureSelections
  };
}
