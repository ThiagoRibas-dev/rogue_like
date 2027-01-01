import { DISCIPLINE_KEY_SKILL_MAP } from '../combat/initiator.ts';
import { syncFeatHdTieredGrantsAndModifiers } from '../combat/invariant_scaling.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { buildKnowledgeDevotionModifiers, buildSkillRankThresholdModifiers } from '../skills.ts';
import type {
  AbilityScoresRecord,
  DnD35CompanionEntry,
  DnD35EntityData,
  HitDieTrack,
  StatModifier
} from '../types/dnd35e.types.ts';
import type { DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { buildClassChoiceModifiers } from './ledger_choices.ts';
import { buildNegativeLevelModifiers } from './ledger_features_spells.ts';
import {
  buildClassAndDomainEffectModifiers,
  buildFeatEffectModifiers,
  buildSkillTrickEffectModifiers
} from './ledger_modifiers.ts';

/** Syncs legacy and class-feature-granted companion declarations (`companionGrant` & `companionUpgradeTags`). */
export function syncClassGrantedCompanionsFromTracks(
  currentData: DnD35EntityData,
  animalCompanionId: string | undefined,
  familiarId: string | undefined,
  nextTracks: ReadonlyArray<HitDieTrack>,
  activeFeatureIds: ReadonlyArray<string>,
  suppressedIds: ReadonlyArray<string>,
  sysContent: DnD35SystemContent
): ReadonlyArray<DnD35CompanionEntry> {
  const syncedCompanions: DnD35CompanionEntry[] = [...(currentData.companions ?? [])];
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

  const upgradeTagsByClass = new Map<string, string[]>();
  for (const track of nextTracks) {
    const classDef = sysContent.classes[track.trackId];
    if (!classDef || track.levels <= 0) continue;
    const collected: string[] = [];
    for (const fid of activeFeatureIds) {
      const detail = classDef.featureDetails[fid];
      if (!detail || suppressedIds.includes(fid)) continue;
      for (const ut of detail.companionUpgradeTags ?? []) {
        if (!collected.includes(ut)) collected.push(ut);
      }
    }
    upgradeTagsByClass.set(track.trackId, collected);
  }

  for (const track of nextTracks) {
    const classDef = sysContent.classes[track.trackId];
    if (!classDef || track.levels <= 0) continue;
    const classUpgrades = upgradeTagsByClass.get(track.trackId) ?? [];
    for (const fid of activeFeatureIds) {
      const detail = classDef.featureDetails[fid];
      if (!detail?.companionGrant || suppressedIds.includes(fid)) continue;
      const grant = detail.companionGrant;
      const existingIdx = syncedCompanions.findIndex((c) => c.id === grant.id);
      const mergedGrantedTags = Array.from(new Set([...grant.grantedTags, ...classUpgrades]));
      const nextEntry: DnD35CompanionEntry = {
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

  return syncedCompanions;
}

/** Collects feat-granted martial maneuvers/stances and discipline key class skills. */
export function applyFeatGrantedManeuversAndClassSkills(
  rebuiltFeats: ReadonlyArray<string>,
  maneuversList: string[],
  stancesList: string[],
  sysContent: DnD35SystemContent
): ReadonlyArray<string> {
  const grantedClassSkillsSet = new Set<string>();
  for (const rawFeat of rebuiltFeats) {
    const parsed = parseParameterizedFeatId(rawFeat);
    const featDef = sysContent.feats?.[rawFeat] ?? sysContent.feats?.[parsed.baseFeatId];
    for (const s of featDef?.effectBundle?.classSkillsAdded ?? []) {
      grantedClassSkillsSet.add(s);
    }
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
  return Array.from(grantedClassSkillsSet);
}

/** Collects feat-granted psionic powers (`grantsPsionicPowerSelection`, e.g. Expanded Knowledge / Hidden Talent). */
export function applyFeatGrantedPsionicPowers(
  rebuiltFeats: ReadonlyArray<string>,
  knownPsionicPowersByClass: Record<string, string[]>,
  tracks: ReadonlyArray<HitDieTrack>,
  sysContent: DnD35SystemContent
): void {
  const manifesterTrackId = tracks.find(
    (t) => t.levels > 0 && sysContent.classes?.[t.trackId]?.psionicProfile !== undefined
  )?.trackId;
  for (const rawFeat of rebuiltFeats) {
    const parsed = parseParameterizedFeatId(rawFeat);
    const featDef = sysContent.feats?.[rawFeat] ?? sysContent.feats?.[parsed.baseFeatId];
    const grantSpec = featDef?.grantsPsionicPowerSelection;
    if (!grantSpec || !parsed.targetId) continue;
    if (!sysContent.psionicPowers?.[parsed.targetId]) continue;
    const bucketId = manifesterTrackId ?? 'innate';
    const list = (knownPsionicPowersByClass[bucketId] ??= []);
    if (!list.includes(parsed.targetId)) list.push(parsed.targetId);
  }
}

/** Rebuilds all Horizon-2 class, domain, choice, feat, skill, negative-level, and HD-tiered modifiers. */
export function rebuildActorLedgerStatModifiers(params: {
  readonly currentData: DnD35EntityData;
  readonly tierSyncedCurrentData: DnD35EntityData;
  readonly baseAbilities: AbilityScoresRecord;
  readonly nextTracks: ReadonlyArray<HitDieTrack>;
  readonly selectedAcfs: ReadonlyArray<string>;
  readonly effectiveDomains: ReadonlyArray<string>;
  readonly domainGrantSources?: Readonly<Record<string, string>> | undefined;
  readonly effectiveTradedPowers: ReadonlyArray<string>;
  readonly suppressedIds: ReadonlyArray<string>;
  readonly activeTags: ReadonlyArray<string>;
  readonly rebuiltFeats: ReadonlyArray<string>;
  readonly classFeatureSelections?: ReadonlyArray<string> | undefined;
  readonly classFeatureChoiceValues?: Readonly<Record<string, string>> | undefined;
  readonly skillRanks: Readonly<Record<string, number>>;
  readonly learnedSkillTricks: ReadonlyArray<string>;
  readonly favoredEnemies: ReadonlyArray<{ readonly creatureType: string; readonly bonus: number }>;
  readonly favoredEnemyGrantSources?: Readonly<Record<string, string>> | undefined;
  readonly familiarId: string | undefined;
  readonly scalingPools: Readonly<Record<string, number>>;
  readonly sysContent: DnD35SystemContent;
  readonly currentGlobalTurn: number;
}): {
  readonly statModifiers: ReadonlyArray<StatModifier>;
  readonly temporaryDamageReductions: ReturnType<
    typeof syncFeatHdTieredGrantsAndModifiers
  >['temporaryDamageReductions'];
} {
  const {
    currentData,
    tierSyncedCurrentData,
    baseAbilities,
    nextTracks,
    selectedAcfs,
    effectiveDomains,
    domainGrantSources,
    effectiveTradedPowers,
    suppressedIds,
    activeTags,
    rebuiltFeats,
    classFeatureSelections,
    classFeatureChoiceValues,
    skillRanks,
    learnedSkillTricks,
    favoredEnemies,
    favoredEnemyGrantSources,
    familiarId,
    scalingPools,
    sysContent,
    currentGlobalTurn
  } = params;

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
    effectiveTradedPowers,
    domainGrantSources,
    classFeatureSelections,
    classFeatureChoiceValues
  );
  const favoredEnemyOwnerTrack = nextTracks.find((t) => {
    const cls = sysContent.classes[t.trackId];
    return (
      cls &&
      Object.values(cls.featureDetails).some(
        (fd) => fd.grantsChoiceKind === 'favored_enemy' || fd.id.includes('favored_enemy')
      )
    );
  });
  const choiceMods = buildClassChoiceModifiers(
    favoredEnemies,
    familiarId,
    currentData.companions,
    scalingPools,
    sysContent,
    favoredEnemyGrantSources,
    favoredEnemyOwnerTrack ? `class:${favoredEnemyOwnerTrack.trackId}` : undefined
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
  const skillTrickMods = sysContent.skillTricks
    ? buildSkillTrickEffectModifiers(learnedSkillTricks, sysContent.skillTricks, suppressedIds)
    : [];
  const skillThresholdMods = sysContent.skills ? buildSkillRankThresholdModifiers(skillRanks, sysContent.skills) : [];
  const hasActiveNegativeLevelGrace =
    currentData.negativeLevelGraceUntilTurn !== undefined &&
    currentGlobalTurn < currentData.negativeLevelGraceUntilTurn;
  const negMods = hasActiveNegativeLevelGrace ? [] : buildNegativeLevelModifiers(currentData.negativeLevels ?? 0);
  const nextTotalHd = nextTracks.reduce((sum, t) => sum + t.levels, 0);
  const hdTieredFeatGrants = syncFeatHdTieredGrantsAndModifiers(
    { ...currentData, tracks: nextTracks, feats: rebuiltFeats },
    sysContent,
    Math.max(1, nextTotalHd)
  );

  return {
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
  };
}
