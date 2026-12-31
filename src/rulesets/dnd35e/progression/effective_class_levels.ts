import type { HitDieTrack } from '../types/dnd35e.types.ts';
import type { DnD35ClassDefinition } from '../types/dnd35e_system.types.ts';
import { collectClassFeaturesUpToLevel } from './class_features_xp.ts';

/**
 * Computes effective class levels keyed by class ID for prerequisite evaluation,
 * summing base track levels (excluding `racial_hd`) and applying declarative
 * `effectiveClassLevelContribution` entries from active class features.
 *
 * When multiple contributing features share the same `(targetClassId, stackGroupId)`,
 * their source track levels are summed FIRST and `offset` is applied ONCE
 * (e.g. Warblade + Bloodstorm Blade Weapon Aptitude → `(Warblade + BSB) - 2`).
 *
 * @param tracks Actor's class and racial HD tracks.
 * @param classRegistry Loaded class definitions keyed by class ID.
 * @param selectedAcfs Actor's selected alternate class features.
 * @returns Effective class level map keyed by class ID.
 */
export function computeEffectiveClassLevelsForPrereqs(
  tracks: ReadonlyArray<HitDieTrack>,
  classRegistry: Readonly<Record<string, DnD35ClassDefinition>>,
  selectedAcfs: ReadonlyArray<string> = []
): Readonly<Record<string, number>> {
  const classLevels: Record<string, number> = {};
  for (const track of tracks) {
    if (track.levels <= 0) continue;
    if (track.trackCategory !== 'racial_hd') {
      classLevels[track.trackId] = (classLevels[track.trackId] ?? 0) + track.levels;
    }
  }

  const groupedContributions = new Map<
    string,
    {
      readonly targetClassId: string;
      readonly offset: number;
      totalSourceLevels: number;
    }
  >();

  for (const track of tracks) {
    if (track.levels <= 0) continue;
    const tDef = classRegistry[track.trackId];
    if (!tDef) continue;
    const features = collectClassFeaturesUpToLevel(tDef, track.levels, selectedAcfs);
    for (const fId of features) {
      const contrib = tDef.featureDetails[fId]?.effectiveClassLevelContribution;
      if (!contrib || track.levels < contrib.minClassLevel) continue;
      if (contrib.stackGroupId) {
        const groupKey = `${contrib.targetClassId}::${contrib.stackGroupId}`;
        const existingGroup = groupedContributions.get(groupKey);
        if (existingGroup) {
          existingGroup.totalSourceLevels += track.levels;
        } else {
          groupedContributions.set(groupKey, {
            targetClassId: contrib.targetClassId,
            offset: contrib.offset,
            totalSourceLevels: track.levels
          });
        }
      } else {
        const computed = Math.max(0, track.levels + contrib.offset);
        classLevels[contrib.targetClassId] = (classLevels[contrib.targetClassId] ?? 0) + computed;
      }
    }
  }

  for (const group of groupedContributions.values()) {
    const computed = Math.max(0, group.totalSourceLevels + group.offset);
    classLevels[group.targetClassId] = (classLevels[group.targetClassId] ?? 0) + computed;
  }

  return classLevels;
}

/**
 * Resolves effective stacked class level for `baseClassId` across `tracks`,
 * honoring declarative `classLevelStackingOverrides` on active class features
 * (e.g. Shadow Sun Ninja stacking with Monk for Unarmed Strike and AC).
 *
 * @param baseClassId Primary class track ID being evaluated.
 * @param scopeTags Tags identifying the consumer rule/modifier scope.
 * @param tracks Actor's class and racial HD tracks.
 * @param classRegistry Loaded class definitions keyed by class ID.
 * @param selectedAcfs Actor's selected alternate class features.
 * @param suppressedBundleIds Suppressed feature/bundle IDs excluded from stacking.
 * @returns Effective stacked class level.
 */
export function resolveEffectiveStackedClassLevelFromTracks(
  baseClassId: string,
  scopeTags: ReadonlyArray<string>,
  tracks: ReadonlyArray<HitDieTrack>,
  classRegistry: Readonly<Record<string, DnD35ClassDefinition>> | undefined,
  selectedAcfs: ReadonlyArray<string> = [],
  suppressedBundleIds: ReadonlyArray<string> = []
): number {
  let effectiveLvl = tracks.find((t) => t.trackId === baseClassId)?.levels ?? 0;
  if (!classRegistry) return effectiveLvl;

  const addedIds = new Set<string>([baseClassId]);
  for (const track of tracks) {
    if (track.levels <= 0) continue;
    const classDef = classRegistry[track.trackId];
    if (!classDef) continue;
    const featureIds = collectClassFeaturesUpToLevel(classDef, track.levels, selectedAcfs);
    for (const fId of featureIds) {
      if (suppressedBundleIds.includes(fId)) continue;
      const detail = classDef.featureDetails[fId];
      if (!detail?.classLevelStackingOverrides?.length) continue;
      if (detail.invariantProfile && suppressedBundleIds.includes(detail.invariantProfile.trackId)) continue;
      for (const ov of detail.classLevelStackingOverrides) {
        if (ov.targetClassId !== baseClassId) continue;
        const matchesScope =
          ov.targetScopeTagsAny.length === 0 || ov.targetScopeTagsAny.some((tag) => scopeTags.includes(tag));
        if (!matchesScope) continue;
        for (const addId of ov.addClassIds) {
          if (addedIds.has(addId)) continue;
          const addTrackLvl = tracks.find((t) => t.trackId === addId)?.levels ?? 0;
          if (addTrackLvl >= ov.minSourceClassLevel) {
            addedIds.add(addId);
            effectiveLvl += addTrackLvl;
          }
        }
      }
    }
  }
  return effectiveLvl;
}
