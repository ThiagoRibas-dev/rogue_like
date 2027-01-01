import { isSpellAlignmentAllowedForActor } from '../builder/builder_spells.ts';
import { resolveClassSpellAcquisitionMode } from '../magic/spell_acquisition_mode.ts';
import { collectActorDomainSpellIds } from '../magic/spellbook_slots.ts';
import { collectClassFeaturesUpToLevel, computeEffectiveClassCastingLevel, getClassLevelRow } from '../progression.ts';
import {
  isActivationConditionMet,
  parseParameterizedFeatId,
  resolveClassFeatureParameterizedDetail
} from '../effect_bundle.ts';
import { DND35E_FEATURE_TAG, DND35E_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import type {
  DnD35Alignment,
  DnD35CharacterLevelRecord,
  DnD35ClassSpellbookState,
  DnD35SpellSchool,
  HitDieTrack,
  StatModifier
} from '../types/dnd35e.types.ts';
import type {
  DnD35ClassDefinition,
  DnD35FeatDefinition,
  DnD35SpellDefinition,
  DnD35SystemContent
} from '../types/dnd35e_system.types.ts';

/** Flat HP penalty per negative level (-5 HP per PHB p. 308). */
export const HP_PENALTY_PER_NEGATIVE_LEVEL = 5;

/** Aggregated active class features, cross-class scaling pools, and granted tags across all class tracks. */
export interface AggregatedClassFeaturesAndPools {
  readonly activeFeatureIds: ReadonlyArray<string>;
  readonly scalingPools: Readonly<Record<string, number>>;
  readonly grantedTags: ReadonlyArray<string>;
}

/**
 * Aggregates active class features across all owned class tracks, applying declarative
 * duplicate-feature upgrades (`upgradeOnDuplicateFeatureId`, e.g. Barbarian 2 + Rogue 4 Uncanny Dodge
 * upgrading to Improved Uncanny Dodge), cross-class scaling pools (`scalingPoolContribution` for
 * Uncanny Dodge, Turn Undead, and Familiar master levels), and literacy / restriction tags.
 */
export function collectActiveClassFeaturesAndPools(
  tracks: ReadonlyArray<HitDieTrack>,
  selectedAcfs: ReadonlyArray<string>,
  classRegistry: Readonly<Record<string, DnD35ClassDefinition>>,
  spentLiteracySkillPoints = false,
  suppressedBundleIds: ReadonlyArray<string> = [],
  feats: ReadonlyArray<string> = [],
  featRegistry?: Readonly<Record<string, DnD35FeatDefinition>>,
  totalHdOverride?: number,
  classFeatureSelections: ReadonlyArray<string> = [],
  classFeatureChoiceValues?: Readonly<Record<string, string>>,
  alignment?: string | undefined
): AggregatedClassFeaturesAndPools {
  const grantedTags = new Set<string>();
  const hasLiterateClass = tracks.some((t) => {
    if (t.levels <= 0) return false;
    const def = classRegistry[t.trackId];
    return def !== undefined && def.grantsLiteracy !== false;
  });
  if (hasLiterateClass || spentLiteracySkillPoints) {
    grantedTags.add(DND35E_TRAIT_TAG.Literate);
  }

  const seenFeatures = new Set<string>();
  const activeFeatureIds: string[] = [];
  const scalingPools: Record<string, number> = {};

  for (const track of tracks) {
    if (track.levels <= 0) continue;
    const classDef = classRegistry[track.trackId];
    if (!classDef) continue;
    const levelFeatures = collectClassFeaturesUpToLevel(classDef, track.levels, selectedAcfs);
    const chosenFeatures = classFeatureSelections.filter(
      (id) => classDef.featureDetails[id] !== undefined && !levelFeatures.includes(id)
    );
    for (const fId of chosenFeatures) {
      grantedTags.add(`${DND35E_FEATURE_TAG.ClassSelectionPrefix}${fId}`);
    }
    const trackFeatures = [...levelFeatures, ...chosenFeatures];
    for (const featId of trackFeatures) {
      if (suppressedBundleIds.includes(featId)) continue;
      const rawDetail = classDef.featureDetails[featId];
      const chosenValue = classFeatureChoiceValues?.[featId];
      const detail = rawDetail ? resolveClassFeatureParameterizedDetail(rawDetail, chosenValue) : undefined;
      if (detail?.activationCondition) {
        const checksLiteracy =
          detail.activationCondition.selfTagsNone?.some((t) => t.startsWith('trait:')) ||
          detail.activationCondition.selfTagsAll?.some((t) => t.startsWith('trait:'));
        if (checksLiteracy && !isActivationConditionMet(detail.activationCondition, Array.from(grantedTags))) {
          continue;
        }
      }

      if (seenFeatures.has(featId)) {
        const upgradeId = detail?.upgradeOnDuplicateFeatureId;
        if (upgradeId && !seenFeatures.has(upgradeId)) {
          seenFeatures.add(upgradeId);
          activeFeatureIds.push(upgradeId);
        }
      } else {
        seenFeatures.add(featId);
        activeFeatureIds.push(featId);
      }

      if (rawDetail?.parameterizedChoice && chosenValue) {
        grantedTags.add(`${DND35E_FEATURE_TAG.ClassFeatureChoicePrefix}${featId}:${chosenValue}`);
      }
      for (const tag of detail?.grantedTags ?? []) {
        grantedTags.add(tag);
      }
      if (alignment && detail?.grantedTagsByAlignment?.[alignment]) {
        for (const tag of detail.grantedTagsByAlignment[alignment] ?? []) {
          grantedTags.add(tag);
        }
      }

      const poolContrib = detail?.scalingPoolContribution;
      if (poolContrib && track.levels >= poolContrib.minClassLevel) {
        const contribution = Math.max(0, Math.floor(track.levels * poolContrib.multiplier + poolContrib.offset));
        scalingPools[poolContrib.poolId] = (scalingPools[poolContrib.poolId] ?? 0) + contribution;
      }
    }
  }

  if (featRegistry && feats.length > 0) {
    const totalHd =
      totalHdOverride ??
      Math.max(
        1,
        tracks.reduce((sum, t) => sum + t.levels, 0)
      );
    for (const rawFeatId of feats) {
      const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
      const featDef = featRegistry[rawFeatId] ?? featRegistry[baseFeatId];
      const fc = featDef?.scalingPoolContribution;
      if (!featDef || !fc) continue;
      if (
        suppressedBundleIds.includes(rawFeatId) ||
        suppressedBundleIds.includes(featDef.id) ||
        suppressedBundleIds.includes(fc.poolId) ||
        (featDef.invariantProfile && suppressedBundleIds.includes(featDef.invariantProfile.trackId))
      ) {
        continue;
      }
      const prevVal = scalingPools[fc.poolId] ?? 0;
      const sumVal = prevVal + Math.max(0, Math.floor(fc.multiplier + fc.offset));
      scalingPools[fc.poolId] = fc.capByCharacterLevel === true ? Math.min(totalHd, sumVal) : sumVal;
    }
  }

  return {
    activeFeatureIds,
    scalingPools,
    grantedTags: Array.from(grantedTags)
  };
}

/** Collects feat-granted spell-list expansions (`spellId -> lowest spell level`) for `classDef`. */
export function collectFeatExpandedClassSpells(
  classDef: DnD35ClassDefinition,
  feats: ReadonlyArray<string>,
  suppressedBundleIds: ReadonlyArray<string>,
  sysContent: DnD35SystemContent
): Readonly<Record<string, number>> {
  const expanded: Record<string, number> = {};
  const recordSpell = (spellId: string, lvl: number): void => {
    if (Number.isNaN(lvl) || lvl < 0) return;
    if (expanded[spellId] === undefined || lvl < expanded[spellId]) expanded[spellId] = lvl;
  };
  for (const rawFeat of feats) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeat);
    if (suppressedBundleIds.includes(rawFeat) || suppressedBundleIds.includes(baseFeatId)) continue;
    const featDef = sysContent.feats[rawFeat] ?? sysContent.feats[baseFeatId];
    if (!featDef) continue;
    const expansions = [...(featDef.spellListExpansions ?? []), ...(featDef.effectBundle?.spellListExpansions ?? [])];
    for (const exp of expansions) {
      if (exp.targetClassIds.length > 0 && !exp.targetClassIds.includes(classDef.id)) continue;
      if (exp.targetCastingTradition && exp.targetCastingTradition !== classDef.castingTradition) continue;
      for (const [lvlStr, ids] of Object.entries(exp.spellIdsByLevel)) {
        const lvl = Number(lvlStr);
        for (const spId of ids) recordSpell(spId, lvl);
      }
      for (const domId of exp.sourceDomainIds) {
        const domDef = sysContent.domains[domId];
        if (!domDef) continue;
        for (const [lvlStr, spId] of Object.entries(domDef.domainSpells)) recordSpell(spId, Number(lvlStr));
      }
    }
  }
  return expanded;
}

/** Resolves effective spell level on an actor's class list including optional alias lists and feat-expanded spells. */
export function resolveSpellLevelForActorClass(
  spell: Pick<DnD35SpellDefinition, 'id' | 'levelByClass'>,
  classId: string,
  expandedSpellLevels?: Readonly<Record<string, number>>,
  spellListAliasIds?: ReadonlyArray<string>
): number | undefined {
  const direct = spell.levelByClass[classId];
  if (direct !== undefined) return direct;
  if (spellListAliasIds) {
    for (const aliasId of spellListAliasIds) {
      const aliasLvl = spell.levelByClass[aliasId];
      if (aliasLvl !== undefined) return aliasLvl;
    }
  }
  return expandedSpellLevels?.[spell.id];
}

/** Optional innate racial spellcasting configuration (e.g., True Dragon innate Sorcerer casting). */
export interface InnateCastingSpec {
  readonly classId: string;
  readonly casterLevel: number;
  readonly defaultKnownSpellIds?: ReadonlyArray<string> | undefined;
}

/**
 * Reconstructs isolated per-class spellbooks (`spellbooksByClass`) across all spellcasting classes
 * owned by an actor, respecting Prestige Class `advancesSpellcasting` target selections,
 * True Dragon / racial `innateCasterLevel` stacking, and Divine Prayerbook / Spontaneous full-list access rules.
 */
export function buildActorSpellbooksByClass(
  tracks: ReadonlyArray<HitDieTrack>,
  levelHistory: ReadonlyArray<DnD35CharacterLevelRecord>,
  domains: ReadonlyArray<string>,
  prohibitedSchools: ReadonlyArray<DnD35SpellSchool>,
  sysContent: DnD35SystemContent,
  alignment?: DnD35Alignment,
  deityAlignment?: DnD35Alignment,
  feats: ReadonlyArray<string> = [],
  suppressedBundleIds: ReadonlyArray<string> = [],
  innateCasting?: InnateCastingSpec
): Readonly<Record<string, DnD35ClassSpellbookState>> {
  const spellbooks: Record<string, DnD35ClassSpellbookState> = {};

  const candidateClassIds: string[] = [];
  for (const track of tracks) {
    if (track.levels > 0 && !candidateClassIds.includes(track.trackId)) {
      candidateClassIds.push(track.trackId);
    }
  }
  if (innateCasting && innateCasting.casterLevel > 0 && !candidateClassIds.includes(innateCasting.classId)) {
    candidateClassIds.push(innateCasting.classId);
  }

  for (const classId of candidateClassIds) {
    const classDef = sysContent.classes[classId];
    if (!classDef || classDef.castingMode === 'none' || classDef.castingTradition === 'none') {
      continue;
    }
    const hasOwnSpellTable = classDef.progression.some((r) => r.spellsPerDay !== undefined);
    if (classDef.isPrestige && !hasOwnSpellTable) {
      continue;
    }

    const classEffectiveCl = computeEffectiveClassCastingLevel(tracks, classDef, sysContent.classes, levelHistory);
    const innateBonusCl =
      innateCasting && innateCasting.casterLevel > 0 && innateCasting.classId === classDef.id
        ? innateCasting.casterLevel
        : 0;
    const effectiveCasterLevel = classEffectiveCl + innateBonusCl;
    if (effectiveCasterLevel <= 0) {
      continue;
    }
    const clampedLevel = Math.max(1, Math.min(classDef.maxLevel, effectiveCasterLevel));
    const row = getClassLevelRow(classDef, clampedLevel);
    const spellsPerDay: Record<string, number> = { ...(row?.spellsPerDay ?? {}) };
    const slotLevels = Object.keys(spellsPerDay)
      .map((k) => Number(k))
      .filter((n) => !Number.isNaN(n));
    const maxCastableSpellLevel = slotLevels.length > 0 ? Math.max(...slotLevels) : -1;

    const rawSpellMode = resolveClassSpellAcquisitionMode(classDef);
    const spellAcquisitionMode = rawSpellMode === 'none' ? 'spellbook_scribed' : rawSpellMode;

    const knownSet = new Set<string>();
    const expandedSpellLevels = collectFeatExpandedClassSpells(classDef, feats, suppressedBundleIds, sysContent);
    const aliasIds = classDef.spellListAliasIds;
    const grantsDomainSlots =
      row?.domainSpellSlots !== undefined || classDef.progression.some((r) => r.domainSpellSlots !== undefined);

    if (spellAcquisitionMode === 'prayerbook_full_list' || spellAcquisitionMode === 'spontaneous_full_list') {
      if (maxCastableSpellLevel >= 0) {
        for (const spell of Object.values(sysContent.spells)) {
          if (!isSpellAlignmentAllowedForActor(spell, classDef.id, alignment, { classDef, deityAlignment }).allowed) {
            continue;
          }
          const classLvl = resolveSpellLevelForActorClass(spell, classDef.id, expandedSpellLevels, aliasIds);
          if (classLvl !== undefined && classLvl <= maxCastableSpellLevel) {
            knownSet.add(spell.id);
          }
        }
        if ((grantsDomainSlots || classDef.addsDomainSpellsToKnown === true) && domains.length > 0) {
          for (const domSpellId of collectActorDomainSpellIds(
            domains,
            sysContent.domains,
            sysContent.spells,
            maxCastableSpellLevel
          )) {
            const spDef = sysContent.spells[domSpellId];
            if (
              !spDef ||
              isSpellAlignmentAllowedForActor(spDef, classDef.id, alignment, { classDef, deityAlignment }).allowed
            ) {
              knownSet.add(domSpellId);
            }
          }
        }
      }
    }

    if (spellAcquisitionMode !== 'prayerbook_full_list') {
      if (spellAcquisitionMode === 'spellbook_scribed' && maxCastableSpellLevel >= 0) {
        for (const spell of Object.values(sysContent.spells)) {
          if (
            resolveSpellLevelForActorClass(spell, classDef.id, expandedSpellLevels, aliasIds) === 0 &&
            !prohibitedSchools.includes(spell.school as DnD35SpellSchool)
          ) {
            knownSet.add(spell.id);
          }
        }
      }
      if (
        spellAcquisitionMode === 'spontaneous_known' &&
        classDef.addsDomainSpellsToKnown === true &&
        domains.length > 0
      ) {
        if (maxCastableSpellLevel >= 0) {
          for (const domSpellId of collectActorDomainSpellIds(
            domains,
            sysContent.domains,
            sysContent.spells,
            maxCastableSpellLevel
          )) {
            const spDef = sysContent.spells[domSpellId];
            if (
              !spDef ||
              isSpellAlignmentAllowedForActor(spDef, classDef.id, alignment, { classDef, deityAlignment }).allowed
            ) {
              knownSet.add(domSpellId);
            }
          }
        }
      }
      if (innateCasting && innateCasting.classId === classDef.id && innateCasting.defaultKnownSpellIds) {
        for (const spId of innateCasting.defaultKnownSpellIds) {
          knownSet.add(spId);
        }
      }
      for (const rec of levelHistory) {
        const explicitClassSpells = rec.learnedSpellsByClass?.[classDef.id];
        if (explicitClassSpells) {
          for (const spId of explicitClassSpells) {
            knownSet.add(spId);
          }
          continue;
        }
        const advancesThisClass =
          rec.classId === classDef.id || Object.values(rec.advancedPrestigeTargets ?? {}).includes(classDef.id);
        if (advancesThisClass) {
          for (const spId of rec.learnedSpells) {
            const spDef = sysContent.spells[spId];
            if (
              !spDef ||
              resolveSpellLevelForActorClass(spDef, classDef.id, expandedSpellLevels, aliasIds) !== undefined ||
              spellAcquisitionMode === 'spontaneous_full_list'
            ) {
              knownSet.add(spId);
            }
          }
        }
      }
    }

    const sacrificedSlotsByLevel: Record<string, number> = {};
    const bonusSlotsByLevel: Record<string, number> = {};
    for (const rec of levelHistory) {
      const sac = rec.sacrificedSpellSlotsByClass?.[classDef.id];
      if (sac) {
        for (const [lvlKey, delta] of Object.entries(sac)) {
          if (delta > 0) sacrificedSlotsByLevel[lvlKey] = (sacrificedSlotsByLevel[lvlKey] ?? 0) + delta;
        }
      }
      const bon = rec.bonusSpellSlotsByClass?.[classDef.id];
      if (bon) {
        for (const [lvlKey, delta] of Object.entries(bon)) {
          if (delta > 0) bonusSlotsByLevel[lvlKey] = (bonusSlotsByLevel[lvlKey] ?? 0) + delta;
        }
      }
    }

    spellbooks[classDef.id] = {
      classId: classDef.id,
      castingMode: classDef.castingMode,
      castingTradition: classDef.castingTradition,
      spellAcquisitionMode,
      governingAbility: classDef.castingKeyAbility ?? 'int',
      effectiveCasterLevel,
      maxCastableSpellLevel,
      knownSpellIds: Array.from(knownSet),
      preparedSpellIds: [],
      spellsPerDay,
      ...(classDef.saveDcAbility !== undefined ? { saveDcAbility: classDef.saveDcAbility } : {}),
      ...(classDef.bonusSlotsAbility !== undefined ? { bonusSlotsAbility: classDef.bonusSlotsAbility } : {}),
      ...(Object.keys(sacrificedSlotsByLevel).length > 0 ? { sacrificedSlotsByLevel } : {}),
      ...(Object.keys(bonusSlotsByLevel).length > 0 ? { bonusSlotsByLevel } : {}),
      ...(Object.keys(expandedSpellLevels).length > 0 ? { expandedSpellLevels } : {}),
      ...(row?.domainSpellSlots !== undefined ? { domainSpellSlots: row.domainSpellSlots } : {})
    };
  }

  return spellbooks;
}

/**
 * Builds Unified Effect Provider StatModifiers for temporary negative levels.
 */
export function buildNegativeLevelModifiers(negativeLevels: number): ReadonlyArray<StatModifier> {
  if (negativeLevels <= 0) return [];
  const penalty = -negativeLevels;
  const hpPenalty = -negativeLevels * HP_PENALTY_PER_NEGATIVE_LEVEL;
  return [
    {
      targetStat: 'attack',
      value: penalty,
      bonusType: 'untyped',
      sourceId: 'condition:negative_level',
      sourcePath: 'condition:negative_level/attack'
    },
    {
      targetStat: 'fort',
      value: penalty,
      bonusType: 'untyped',
      sourceId: 'condition:negative_level',
      sourcePath: 'condition:negative_level/save:fort'
    },
    {
      targetStat: 'ref',
      value: penalty,
      bonusType: 'untyped',
      sourceId: 'condition:negative_level',
      sourcePath: 'condition:negative_level/save:ref'
    },
    {
      targetStat: 'will',
      value: penalty,
      bonusType: 'untyped',
      sourceId: 'condition:negative_level',
      sourcePath: 'condition:negative_level/save:will'
    },
    {
      targetStat: 'max_hp',
      value: hpPenalty,
      bonusType: 'untyped',
      sourceId: 'condition:negative_level',
      sourcePath: 'condition:negative_level/vitality:hp'
    }
  ];
}
