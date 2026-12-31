/**
 * @file D&D 3.5e Tome of Battle Initiator Level, Discipline Key Skills, Maneuver Prerequisite Counts,
 * shared maneuver/stance & maneuver-granting feat validation (SPOC #6),
 * and `TacticalDeck` / `DelayedDamageBuffer` synchronization from class progressions & feats.
 */

import { addComponent, getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { initializeEncounterDeck } from '../../../systems/tactical_deck.system.ts';
import {
  ComponentType,
  type DelayedDamageBufferComponent,
  type TacticalDeckComponent,
  type TacticalDeckRefreshPolicy,
  type TacticalDeckState,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { evaluatePrerequisiteAST, type PrerequisiteEvalContext } from '../prerequisites.ts';
import { collectClassFeaturesUpToLevel } from '../progression.ts';
import {
  DISCIPLINE_KEY_SKILL_MAP,
  DISCIPLINE_PREFERRED_WEAPONS_MAP
} from '../constants/martial_disciplines.constants.ts';
import { DND35E_MANEUVER_KEY } from '../constants/protocol_keys.constants.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import type {
  DnD35ClassDefinition,
  DnD35FeatDefinition,
  DnD35InitiatorRecoveryMode,
  DnD35ItemDefinition,
  DnD35ManeuverDefinition,
  DnD35MartialDiscipline,
  DnD35SystemContent
} from '../types/dnd35e_system.types.ts';

export { DISCIPLINE_KEY_SKILL_MAP, DISCIPLINE_PREFERRED_WEAPONS_MAP };

/**
 * Collects all martial disciplines that recognize a weapon (from explicit `preferredWeaponDisciplineTags`
 * on `weaponDef` plus the canonical `DISCIPLINE_PREFERRED_WEAPONS_MAP`).
 */
export function collectWeaponDisciplineTags(
  weaponDef: Pick<DnD35ItemDefinition, 'id' | 'baseItemId' | 'preferredWeaponDisciplineTags'> | undefined,
  baseWeaponId?: string,
  weaponId?: string
): ReadonlyArray<DnD35MartialDiscipline> {
  const result = new Set<DnD35MartialDiscipline>(weaponDef?.preferredWeaponDisciplineTags ?? []);
  const candidateIds = new Set<string>(
    [weaponDef?.id, weaponDef?.baseItemId, baseWeaponId, weaponId].filter(
      (id): id is string => id !== undefined && id.length > 0
    )
  );
  for (const [disc, wpns] of Object.entries(DISCIPLINE_PREFERRED_WEAPONS_MAP) as Array<
    [DnD35MartialDiscipline, ReadonlyArray<string>]
  >) {
    if (wpns.some((w) => candidateIds.has(w))) {
      result.add(disc);
    }
  }
  return Array.from(result);
}

const MAX_MANEUVER_LEVEL = 9;

/** Counts how many times a parameterized or base feat sharing `baseFeatId` appears in `feats`. */
export function countBaseFeatOccurrences(feats: ReadonlyArray<string>, baseFeatId: string): number {
  let count = 0;
  for (const raw of feats) {
    if (parseParameterizedFeatId(raw).baseFeatId === baseFeatId) {
      count += 1;
    }
  }
  return count;
}

/**
 * Computes an actor's effective Initiator Level (`IL`) per *Tome of Battle* p. 39:
 * - Full-progression martial adept classes contribute `1/lvl`.
 * - Non-adept classes and Racial Hit Dice contribute `floor(levels / 2)`.
 * - Pure non-adepts with any maneuver-granting feat (`grantsManeuverSelection`) have `max(1, floor(totalHd / 2))`.
 *
 * @param dndData Actor's `DnD35EntityData` (or partial tracks/feats).
 * @param sysContent Loaded D&D 3.5e system content (`classes` and optional `feats`).
 * @returns Total Initiator Level (`>= 0`).
 */
export function computeActorInitiatorLevel(
  dndData: Pick<DnD35EntityData, 'tracks' | 'feats'>,
  sysContent: (Pick<DnD35SystemContent, 'classes'> & Partial<Pick<DnD35SystemContent, 'feats'>>) | undefined,
  targetClassId?: string
): number {
  if (targetClassId !== undefined) {
    return computeClassInitiatorLevel(dndData.tracks, targetClassId, sysContent);
  }

  let bestAdeptIl = 0;
  let totalLevels = 0;
  let hasAdeptClass = false;

  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    totalLevels += track.levels;
    const cls = sysContent?.classes?.[track.trackId];
    if (cls?.initiatorProfile?.fullInitiatorProgression) {
      hasAdeptClass = true;
      const classIl = computeClassInitiatorLevel(dndData.tracks, track.trackId, sysContent);
      if (classIl > bestAdeptIl) {
        bestAdeptIl = classIl;
      }
    }
  }

  if (hasAdeptClass) {
    return bestAdeptIl;
  }
  const hasMartialFeat = (dndData.feats ?? []).some((f) => {
    const { baseFeatId } = parseParameterizedFeatId(f);
    const featDef = sysContent?.feats?.[f] ?? sysContent?.feats?.[baseFeatId];
    return featDef?.grantsManeuverSelection !== undefined;
  });
  if (hasMartialFeat) {
    return Math.max(1, Math.floor(totalLevels / 2));
  }
  return 0;
}

/**
 * Computes the per-class Initiator Level (`IL`) for a specific martial adept class (or `'martial_study'`)
 * on a multiclass character per *Tome of Battle* p. 39 & p. 96:
 * - For a `base_class` initiator: `ownLevels + fullPrestigeLevels + floor(otherLevels / 2)`.
 * - For a `full_prestige` initiator PrC (e.g. *Master of Nine*): stacks `1/lvl` with the attached/highest
 *   base initiator class + `floor(otherNonAdeptLevels / 2)`.
 * - For `'martial_study'` (non-adept standalone initiator level): `max(1, floor(totalHD / 2))`.
 *
 * @param tracks - Actor's HitDieTrack array.
 * @param targetClassId - Initiator class ID (e.g. `'warblade'`, `'swordsage'`, `'crusader'`, `'master_of_nine'`) or `'martial_study'`.
 * @param sysContent - Optional system content (`classes`) enabling `full_prestige` and standalone detection.
 * @returns Per-class Initiator Level (`>= 0`).
 */
export function computeClassInitiatorLevel(
  tracks: DnD35EntityData['tracks'],
  targetClassId: string,
  sysContent?: Pick<DnD35SystemContent, 'classes'>
): number {
  let totalHd = 0;
  let targetClassLevels = 0;
  let fullPrestigeLevels = 0;
  let maxBaseAdeptLevels = 0;
  let baseAdeptTotalLevels = 0;
  for (const track of tracks) {
    if (track.levels <= 0) continue;
    totalHd += track.levels;
    if (track.trackId === targetClassId) {
      targetClassLevels += track.levels;
    }
    const initProf = sysContent?.classes?.[track.trackId]?.initiatorProfile;
    if (initProf?.initiatorLevelMode === 'full_prestige') {
      if (track.trackId !== targetClassId) {
        fullPrestigeLevels += track.levels;
      }
    } else if (initProf) {
      baseAdeptTotalLevels += track.levels;
      if (track.levels > maxBaseAdeptLevels) {
        maxBaseAdeptLevels = track.levels;
      }
    }
  }
  if (totalHd <= 0) return 0;
  const targetInitProf = sysContent?.classes?.[targetClassId]?.initiatorProfile;
  if (targetInitProf?.initiatorLevelMode === 'full_prestige') {
    if (maxBaseAdeptLevels > 0) {
      const otherLevels = Math.max(0, totalHd - targetClassLevels - fullPrestigeLevels - maxBaseAdeptLevels);
      return targetClassLevels + fullPrestigeLevels + maxBaseAdeptLevels + Math.floor(otherLevels / 2);
    }
    const nonBaseLevels = Math.max(0, totalHd - targetClassLevels - fullPrestigeLevels);
    return targetClassLevels + fullPrestigeLevels + Math.floor(nonBaseLevels / 2);
  }
  if (targetClassId === 'martial_study' || targetClassLevels <= 0) {
    return baseAdeptTotalLevels > 0
      ? maxBaseAdeptLevels +
          fullPrestigeLevels +
          Math.floor(Math.max(0, totalHd - maxBaseAdeptLevels - fullPrestigeLevels) / 2)
      : Math.max(1, Math.floor(totalHd / 2));
  }
  const otherLevels = Math.max(0, totalHd - targetClassLevels - fullPrestigeLevels);
  return targetClassLevels + fullPrestigeLevels + Math.floor(otherLevels / 2);
}

/**
 * Computes the highest maneuver level learnable at `initiatorLevel` (`floor((IL + 1) / 2)`, capped at `9`).
 */
export function computeMaxLearnableManeuverLevel(initiatorLevel: number): number {
  if (initiatorLevel <= 0) return 0;
  return Math.min(MAX_MANEUVER_LEVEL, Math.floor((initiatorLevel + 1) / 2));
}

/** Minimal normalized entry describing a known maneuver or stance for prerequisite evaluation. */
export interface KnownManeuverPrereqEntry {
  readonly id: string;
  readonly discipline: string;
  readonly maneuverType: string;
  readonly level: number;
}

/**
 * Collects distinct known maneuvers and stances (including maneuver-granting feats)
 * with discipline, maneuverType, and level metadata for prerequisite evaluation.
 */
export function collectKnownManeuverPrereqEntries(
  dndData: Pick<DnD35EntityData, 'knownManeuvers' | 'knownStances' | 'feats'>,
  maneuvers: Readonly<Record<string, DnD35ManeuverDefinition>> | undefined,
  feats?: Readonly<Record<string, DnD35FeatDefinition>> | undefined
): ReadonlyArray<KnownManeuverPrereqEntry> {
  if (!maneuvers) return [];
  const seen = new Set<string>([...(dndData.knownManeuvers ?? []), ...(dndData.knownStances ?? [])]);
  for (const rawFeat of dndData.feats ?? []) {
    const { baseFeatId, targetId } = parseParameterizedFeatId(rawFeat);
    if (!targetId || !maneuvers[targetId]) continue;
    if (feats) {
      const featDef = feats[rawFeat] ?? feats[baseFeatId];
      if (!featDef?.grantsManeuverSelection) continue;
    }
    seen.add(targetId);
  }
  const entries: KnownManeuverPrereqEntry[] = [];
  for (const mId of seen) {
    const mDef = maneuvers[mId];
    if (!mDef) continue;
    entries.push({
      id: mDef.id,
      discipline: mDef.discipline,
      maneuverType: mDef.maneuverType,
      level: mDef.level
    });
  }
  return entries;
}

/**
 * Counts how many distinct maneuvers & stances an actor knows per martial discipline
 * (combining `knownManeuvers`, `knownStances`, and any feat declaring `grantsManeuverSelection`).
 */
export function countKnownManeuversByDiscipline(
  dndData: Pick<DnD35EntityData, 'knownManeuvers' | 'knownStances' | 'feats'>,
  maneuvers: Readonly<Record<string, DnD35ManeuverDefinition>> | undefined,
  feats?: Readonly<Record<string, DnD35FeatDefinition>> | undefined
): Readonly<Record<string, number>> {
  const entries = collectKnownManeuverPrereqEntries(dndData, maneuvers, feats);
  const counts: Record<string, number> = {};
  for (const entry of entries) {
    counts[entry.discipline] = (counts[entry.discipline] ?? 0) + 1;
  }
  return counts;
}

/** Maps a Tier 2 D&D 3.5e initiator recovery mode to the Tier 1 `TacticalDeckRefreshPolicy`. */
export function mapInitiatorRecoveryModeToDeckPolicy(mode: DnD35InitiatorRecoveryMode): TacticalDeckRefreshPolicy {
  switch (mode) {
    case 'random_draw_auto_refresh':
      return 'random_draw_auto_refresh';
    case 'full_recovery_swift_attack':
    case 'single_recovery_full_round':
      return 'action_recovery';
    case 'encounter_once':
      return 'encounter_once';
  }
}

/**
 * Resolves the list of active initiator `DnD35InitiatorRecoveryMode` values possessed by `dndData.tracks`.
 */
export function collectActorTacticalDeckPolicies(
  tracks: DnD35EntityData['tracks'],
  classes: Readonly<Record<string, DnD35ClassDefinition>> | undefined
): ReadonlyArray<DnD35InitiatorRecoveryMode> {
  if (!classes) return [];
  const policies: DnD35InitiatorRecoveryMode[] = [];
  for (const track of tracks) {
    if (track.levels <= 0) continue;
    const prof = classes[track.trackId]?.initiatorProfile;
    if (!prof || prof.deckMode === 'attaches_to_existing' || !prof.refreshPolicy) {
      continue;
    }
    if (!policies.includes(prof.refreshPolicy)) {
      policies.push(prof.refreshPolicy);
    }
  }
  return policies;
}

/** Resolves an explicit integer progression count from a `Record<string, number>` level matrix. */
export function lookupInitiatorMatrixCount(
  matrix: Readonly<Record<string, number>> | undefined,
  classLevel: number
): number {
  if (!matrix || classLevel <= 0) return 0;
  const direct = matrix[String(classLevel)];
  if (direct !== undefined) return direct;
  let bestLvl = 0;
  let bestVal = 0;
  for (const [k, v] of Object.entries(matrix)) {
    const n = Number(k);
    if (!Number.isNaN(n) && n <= classLevel && n > bestLvl) {
      bestLvl = n;
      bestVal = v;
    }
  }
  return bestVal;
}

/** Parameters for SPOC #6 shared class maneuver & stance selection validation. */
export interface ManeuverSelectionValidationParams {
  readonly classDef: DnD35ClassDefinition;
  readonly prevClassLevel: number;
  readonly nextClassLevel: number;
  readonly existingKnownManeuvers: ReadonlyArray<string>;
  readonly existingKnownStances: ReadonlyArray<string>;
  readonly selectedManeuvers: ReadonlyArray<string>;
  readonly selectedStances: ReadonlyArray<string>;
  readonly swappedManeuver?: { readonly removeId: string; readonly addId: string } | undefined;
  readonly requireFullQuota: boolean;
  readonly buildPrereqContext: (
    accumulatedManeuvers: ReadonlyArray<string>,
    accumulatedStances: ReadonlyArray<string>
  ) => PrerequisiteEvalContext;
  readonly sysContent: DnD35SystemContent;
}

/** Result of shared maneuver/stance or feat-maneuver validation. */
export interface ManeuverValidationResult {
  readonly valid: boolean;
  readonly reason?: string;
}

/**
 * Canonical SPOC #6 validator for class-granted maneuver, stance, and even-level maneuver swap selections.
 * Shared across Character Creation validation/hydration and Level-Up validation/hydration.
 * Uses a fixed-point loop so co-selected stances/maneuvers can unlock same-level prerequisites
 * without ever allowing a maneuver to self-satisfy its own prerequisite count.
 */
export function validateActorManeuverAndStanceSelections(
  params: ManeuverSelectionValidationParams
): ManeuverValidationResult {
  const {
    classDef,
    prevClassLevel,
    nextClassLevel,
    existingKnownManeuvers,
    existingKnownStances,
    selectedManeuvers,
    selectedStances,
    swappedManeuver,
    requireFullQuota,
    buildPrereqContext,
    sysContent
  } = params;
  const initProf = classDef.initiatorProfile;

  if (!initProf) {
    if (selectedManeuvers.length > 0 || selectedStances.length > 0 || swappedManeuver !== undefined) {
      return { valid: false, reason: `${classDef.name} does not grant martial maneuvers or stances.` };
    }
    return { valid: true };
  }

  const baseCtx = buildPrereqContext([], []);
  const postIl = baseCtx.initiatorLevel ?? 0;
  const maxLearnLvl = computeMaxLearnableManeuverLevel(postIl);

  const eligibleCatalogManeuverCount = Object.values(sysContent.maneuvers ?? {}).filter(
    (m) =>
      m.maneuverType !== 'stance' &&
      m.level <= maxLearnLvl &&
      initProf.disciplines.includes(m.discipline) &&
      !existingKnownManeuvers.includes(m.id)
  ).length;
  const eligibleCatalogStanceCount = Object.values(sysContent.maneuvers ?? {}).filter(
    (m) =>
      m.maneuverType === 'stance' &&
      m.level <= maxLearnLvl &&
      initProf.disciplines.includes(m.discipline) &&
      !existingKnownStances.includes(m.id)
  ).length;

  const prevKnown = prevClassLevel > 0 ? lookupInitiatorMatrixCount(initProf.maneuversKnownByLevel, prevClassLevel) : 0;
  const nextKnown = lookupInitiatorMatrixCount(initProf.maneuversKnownByLevel, nextClassLevel);
  const maxNewManeuvers = Math.max(0, nextKnown - prevKnown);
  const requiredManeuvers = Math.min(maxNewManeuvers, eligibleCatalogManeuverCount);

  if (selectedManeuvers.length > maxNewManeuvers) {
    return {
      valid: false,
      reason: `${classDef.name} level ${nextClassLevel} grants ${maxNewManeuvers} new maneuver(s), got ${selectedManeuvers.length}.`
    };
  }
  if (requireFullQuota && selectedManeuvers.length < requiredManeuvers) {
    return {
      valid: false,
      reason: `Select ${requiredManeuvers} maneuver(s) before continuing (${selectedManeuvers.length}/${requiredManeuvers} selected).`
    };
  }

  const prevStances = prevClassLevel > 0 ? lookupInitiatorMatrixCount(initProf.stancesKnownByLevel, prevClassLevel) : 0;
  const nextStances = lookupInitiatorMatrixCount(initProf.stancesKnownByLevel, nextClassLevel);
  const maxNewStances = Math.max(0, nextStances - prevStances);
  const requiredStances = Math.min(maxNewStances, eligibleCatalogStanceCount);

  if (selectedStances.length > maxNewStances) {
    return {
      valid: false,
      reason: `${classDef.name} level ${nextClassLevel} grants ${maxNewStances} new stance(s), got ${selectedStances.length}.`
    };
  }
  if (requireFullQuota && selectedStances.length < requiredStances) {
    return {
      valid: false,
      reason: `Select ${requiredStances} stance(s) before continuing (${selectedStances.length}/${requiredStances} selected).`
    };
  }

  if (swappedManeuver) {
    if (!initProf.swapManeuverAtLevels.includes(nextClassLevel)) {
      return {
        valid: false,
        reason: `${classDef.name} level ${nextClassLevel} does not permit swapping a known maneuver.`
      };
    }
    if (!existingKnownManeuvers.includes(swappedManeuver.removeId)) {
      return {
        valid: false,
        reason: `Cannot swap out unknown maneuver "${swappedManeuver.removeId}".`
      };
    }
  }

  const seenManeuvers = new Set<string>(existingKnownManeuvers.filter((id) => id !== swappedManeuver?.removeId));
  for (const id of [...selectedManeuvers, ...(swappedManeuver ? [swappedManeuver.addId] : [])]) {
    if (seenManeuvers.has(id)) {
      const mName = sysContent.maneuvers?.[id]?.name ?? id;
      return { valid: false, reason: `Duplicate or already-known maneuver selected: "${mName}".` };
    }
    seenManeuvers.add(id);
  }

  const seenStances = new Set<string>(existingKnownStances);
  for (const id of selectedStances) {
    if (seenStances.has(id)) {
      const mName = sysContent.maneuvers?.[id]?.name ?? id;
      return { valid: false, reason: `Duplicate or already-known stance selected: "${mName}".` };
    }
    seenStances.add(id);
  }

  const toValidate: Array<{ readonly id: string; readonly expectedType: 'stance' | 'non_stance' }> = [
    ...selectedStances.map((id) => ({ id, expectedType: 'stance' as const })),
    ...selectedManeuvers.map((id) => ({ id, expectedType: 'non_stance' as const })),
    ...(swappedManeuver ? [{ id: swappedManeuver.addId, expectedType: 'non_stance' as const }] : [])
  ];

  const accumulatedManeuvers: string[] = [];
  const accumulatedStances: string[] = [];
  let pending = [...toValidate];
  while (pending.length > 0) {
    let madeProgress = false;
    const nextPending: typeof pending = [];
    let firstPrereqFailure: string | undefined;
    for (const entry of pending) {
      const mDef = sysContent.maneuvers?.[entry.id];
      if (!mDef) {
        return { valid: false, reason: `Unknown martial maneuver "${entry.id}".` };
      }
      if (entry.expectedType === 'stance' && mDef.maneuverType !== 'stance') {
        return { valid: false, reason: `"${mDef.name}" is not a martial stance.` };
      }
      if (entry.expectedType === 'non_stance' && mDef.maneuverType === 'stance') {
        return { valid: false, reason: `"${mDef.name}" is a stance and cannot occupy a maneuver slot.` };
      }
      if (!initProf.disciplines.includes(mDef.discipline)) {
        return {
          valid: false,
          reason: `${classDef.name} cannot learn ${mDef.discipline} maneuver "${mDef.name}".`
        };
      }
      if (mDef.level > maxLearnLvl) {
        return {
          valid: false,
          reason: `${mDef.name} (level ${mDef.level}) exceeds Initiator Level ${postIl} max (${maxLearnLvl}).`
        };
      }
      const seqPrereqCtx = buildPrereqContext(accumulatedManeuvers, accumulatedStances);
      if (mDef.prerequisites && !evaluatePrerequisiteAST(mDef.prerequisites, seqPrereqCtx)) {
        firstPrereqFailure ??= `Prerequisites not met for maneuver "${mDef.name}".`;
        nextPending.push(entry);
        continue;
      }
      madeProgress = true;
      if (entry.expectedType === 'stance') {
        accumulatedStances.push(entry.id);
      } else {
        accumulatedManeuvers.push(entry.id);
      }
    }
    if (!madeProgress) {
      return {
        valid: false,
        reason: firstPrereqFailure ?? 'Prerequisites not met for selected martial maneuvers.'
      };
    }
    pending = nextPending;
  }

  return { valid: true };
}

/**
 * Canonical SPOC #6 validator for maneuver-granting and stance-granting feats (e.g., *Martial Study*, *Martial Stance*)
 * using declarative `featDef.grantsManeuverSelection` and `featDef.repeatable?.maxRepeats`.
 */
export function validateManeuverGrantingFeats(
  selectedFeats: ReadonlyArray<string>,
  priorFeats: ReadonlyArray<string>,
  featPrereqCtx: PrerequisiteEvalContext,
  sysContent: DnD35SystemContent
): ManeuverValidationResult {
  const postIl = Math.max(
    featPrereqCtx.initiatorLevel ?? 0,
    Math.max(1, Math.floor((featPrereqCtx.characterLevel ?? 1) / 2))
  );
  const maxLearnLvl = computeMaxLearnableManeuverLevel(postIl);
  const runningFeats = [...priorFeats];

  for (const rawFeat of selectedFeats) {
    const parsed = parseParameterizedFeatId(rawFeat);
    const featDef = sysContent.feats[parsed.baseFeatId];
    if (!featDef) continue;

    if (featDef.repeatable?.maxRepeats !== undefined) {
      const existingCount = countBaseFeatOccurrences(runningFeats, parsed.baseFeatId);
      if (existingCount >= featDef.repeatable.maxRepeats) {
        return {
          valid: false,
          reason: `${featDef.name} may be taken at most ${featDef.repeatable.maxRepeats} time(s).`
        };
      }
    }

    if (featDef.grantsManeuverSelection) {
      if (!parsed.targetId) {
        return { valid: false, reason: `Feat ${featDef.name} requires a target maneuver or stance.` };
      }
      const mDef = sysContent.maneuvers?.[parsed.targetId];
      if (!mDef) {
        return {
          valid: false,
          reason: `Unknown maneuver/stance target "${parsed.targetId}" for ${featDef.name}.`
        };
      }
      if (featDef.grantsManeuverSelection.kind === 'stance' && mDef.maneuverType !== 'stance') {
        return { valid: false, reason: `${featDef.name} must select a martial stance.` };
      }
      if (featDef.grantsManeuverSelection.kind === 'maneuver' && mDef.maneuverType === 'stance') {
        return {
          valid: false,
          reason: `${featDef.name} cannot select a stance; use a stance-granting feat instead.`
        };
      }
      if (featDef.grantsManeuverSelection.kind === 'stance') {
        const counts = featPrereqCtx.knownManeuverCountByDiscipline ?? {};
        if ((counts[mDef.discipline] ?? 0) < 1) {
          return {
            valid: false,
            reason: `${featDef.name} (${mDef.name}) requires knowing at least 1 ${mDef.discipline} maneuver.`
          };
        }
      }
      if (mDef.level > maxLearnLvl) {
        return {
          valid: false,
          reason: `${mDef.name} (level ${mDef.level}) exceeds Initiator Level ${postIl} max (${maxLearnLvl}).`
        };
      }
      if (mDef.prerequisites && !evaluatePrerequisiteAST(mDef.prerequisites, featPrereqCtx)) {
        return { valid: false, reason: `Prerequisites not met for ${featDef.name} (${mDef.name}).` };
      }
    }

    runningFeats.push(rawFeat);
  }

  return { valid: true };
}

function sameOrderedIds(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Synchronizes `ComponentType.TacticalDeck` and `ComponentType.DelayedDamageBuffer` on `entityId`
 * from declarative `initiatorProfile` classes, feat `tacticalDeckModifiers`, feat `grantsManeuverSelection`,
 * and active class feature `delayedDamageCapacityByLevel` tables.
 * Preserves live encounter deck/buffer state when capacities and readied cards have not changed.
 */
export function syncActorTacticalDecksAndDelayedBuffer(
  state: GameState,
  entityId: EntityId,
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent
): GameState {
  const existingDeckComp = getComponent(state, entityId, ComponentType.TacticalDeck) as
    TacticalDeckComponent | undefined;
  const suppressedIds = dndData.suppressedBundleIds ?? [];

  const knownManeuvers = [...(dndData.knownManeuvers ?? [])];
  const featGrantedManeuvers: string[] = [];
  for (const rawFeat of dndData.feats ?? []) {
    const { baseFeatId, targetId } = parseParameterizedFeatId(rawFeat);
    const featDef = sysContent.feats[rawFeat] ?? sysContent.feats[baseFeatId];
    if (featDef?.grantsManeuverSelection?.kind === 'maneuver' && targetId && sysContent.maneuvers[targetId]) {
      if (!knownManeuvers.includes(targetId)) knownManeuvers.push(targetId);
      if (!featGrantedManeuvers.includes(targetId)) featGrantedManeuvers.push(targetId);
    }
  }

  const nextDecks: Record<string, TacticalDeckState> = {};
  const allInitiatorEntries = dndData.tracks
    .filter((t) => t.levels > 0 && sysContent.classes[t.trackId]?.initiatorProfile !== undefined)
    .map((t) => ({
      track: t,
      cls: sysContent.classes[t.trackId]!,
      profile: sysContent.classes[t.trackId]!.initiatorProfile!
    }));

  const rawStandaloneEntries = allInitiatorEntries.filter((e) => e.profile.deckMode !== 'attaches_to_existing');
  const attachingEntries =
    rawStandaloneEntries.length > 0
      ? allInitiatorEntries.filter((e) => e.profile.deckMode === 'attaches_to_existing')
      : [];
  const initiatorClassEntries = rawStandaloneEntries.length > 0 ? rawStandaloneEntries : allInitiatorEntries;

  const extraReadiedByTargetClass: Record<string, number> = {};
  const attachingKnownByTargetClass: Record<string, string[]> = {};
  const fallbackTargetClassId = initiatorClassEntries[0]?.track.trackId;
  for (const att of attachingEntries) {
    const historyForPrc = (dndData.levelHistory ?? []).filter((rec) => rec.classId === att.track.trackId);
    if (historyForPrc.length > 0) {
      let prevReadiedAtPrc = 0;
      for (const rec of historyForPrc) {
        const targetId = rec.advancedPrestigeTargets?.martial_initiator ?? fallbackTargetClassId;
        const nextReadiedAtPrc = lookupInitiatorMatrixCount(att.profile.maneuversReadiedByLevel, rec.classLevel);
        const deltaReadied = Math.max(0, nextReadiedAtPrc - prevReadiedAtPrc);
        prevReadiedAtPrc = nextReadiedAtPrc;
        if (targetId && deltaReadied > 0) {
          extraReadiedByTargetClass[targetId] = (extraReadiedByTargetClass[targetId] ?? 0) + deltaReadied;
        }
        if (targetId) {
          const list = (attachingKnownByTargetClass[targetId] ??= []);
          for (const mId of rec.selectedManeuvers ?? []) {
            if (!list.includes(mId)) list.push(mId);
          }
        }
      }
    } else if (fallbackTargetClassId) {
      const readiedBonus = lookupInitiatorMatrixCount(att.profile.maneuversReadiedByLevel, att.track.levels);
      if (readiedBonus > 0) {
        extraReadiedByTargetClass[fallbackTargetClassId] =
          (extraReadiedByTargetClass[fallbackTargetClassId] ?? 0) + readiedBonus;
      }
    }
  }

  // Per ToB p. 31, if the actor has any martial adept class, cross-discipline feat-granted maneuvers
  // are added to the adept's known maneuvers (primary initiator deck) rather than a 1/encounter standalone deck.
  const otherDeckDisciplines = new Set<string>();
  for (let i = 1; i < initiatorClassEntries.length; i++) {
    for (const d of initiatorClassEntries[i]!.profile.disciplines) {
      otherDeckDisciplines.add(d);
    }
  }

  const coveredByInitiatorDeck = new Set<string>();
  const explicitClassKnownMap = dndData.knownManeuversByClass ?? {};
  const explicitClassReadiedMap = dndData.readiedManeuversByClass ?? {};
  const featClassBindings = dndData.featManeuverClassBindings ?? {};

  for (let idx = 0; idx < initiatorClassEntries.length; idx++) {
    const { track, profile } = initiatorClassEntries[idx]!;
    const explicitForThisClass = explicitClassKnownMap[track.trackId];
    const attachedForThisClass = attachingKnownByTargetClass[track.trackId] ?? [];
    const baseClassKnown =
      explicitForThisClass && explicitForThisClass.length > 0
        ? [
            ...explicitForThisClass,
            ...attachedForThisClass.filter((mId) => !explicitForThisClass.includes(mId)),
            ...featGrantedManeuvers.filter(
              (mId) =>
                !explicitForThisClass.includes(mId) &&
                !attachedForThisClass.includes(mId) &&
                (featClassBindings[mId] === track.trackId || (featClassBindings[mId] === undefined && idx === 0))
            )
          ]
        : knownManeuvers.filter((mId) => {
            if (attachedForThisClass.includes(mId)) return true;
            const boundClass = featClassBindings[mId];
            if (boundClass !== undefined) {
              return boundClass === track.trackId;
            }
            const mDef = sysContent.maneuvers[mId];
            if (!mDef) return false;
            if (profile.disciplines.includes(mDef.discipline)) return true;
            return idx === 0 && featGrantedManeuvers.includes(mId) && !otherDeckDisciplines.has(mDef.discipline);
          });
    const finalKnown =
      baseClassKnown.length > 0 ? baseClassKnown : initiatorClassEntries.length === 1 ? [...knownManeuvers] : [];
    for (const kId of finalKnown) coveredByInitiatorDeck.add(kId);

    const maxReadied =
      lookupInitiatorMatrixCount(profile.maneuversReadiedByLevel, track.levels) +
      (extraReadiedByTargetClass[track.trackId] ?? 0);
    const rawExplicitReadied = explicitClassReadiedMap[track.trackId] ?? dndData.readiedManeuvers ?? [];
    const explicitReadied = rawExplicitReadied.filter((mId) => finalKnown.includes(mId));
    const readiedIds =
      explicitReadied.length > 0 ? explicitReadied.slice(0, maxReadied) : finalKnown.slice(0, maxReadied);

    const recoveryRuleKey: DnD35InitiatorRecoveryMode = profile.refreshPolicy ?? 'encounter_once';
    const deckRefreshPolicy: TacticalDeckRefreshPolicy = mapInitiatorRecoveryModeToDeckPolicy(recoveryRuleKey);

    let extraGranted = 0;
    for (const rawFeat of dndData.feats ?? []) {
      const { baseFeatId } = parseParameterizedFeatId(rawFeat);
      if (suppressedIds.includes(rawFeat) || suppressedIds.includes(baseFeatId)) continue;
      const featDef = sysContent.feats[rawFeat] ?? sysContent.feats[baseFeatId];
      const mod = featDef?.tacticalDeckModifiers;
      if (!mod) continue;
      if (mod.requiredRefreshPolicy !== undefined && mod.requiredRefreshPolicy !== recoveryRuleKey) {
        continue;
      }
      extraGranted += mod.extraInitialGranted ?? 0;
    }

    const baseGranted = lookupInitiatorMatrixCount(profile.maneuversGrantedByLevel, track.levels);
    const initialGrantedCount = Math.min(readiedIds.length, Math.max(1, baseGranted + extraGranted));
    const prevDeck = existingDeckComp?.decks[profile.deckId];

    if (
      prevDeck &&
      prevDeck.refreshPolicy === deckRefreshPolicy &&
      prevDeck.recoveryRuleKey === recoveryRuleKey &&
      prevDeck.ownerSourceId === track.trackId &&
      prevDeck.initialGrantedCount === initialGrantedCount &&
      sameOrderedIds(prevDeck.readiedIds, readiedIds)
    ) {
      nextDecks[profile.deckId] = {
        ...prevDeck,
        knownIds: finalKnown,
        ownerSourceId: track.trackId,
        recoveryRuleKey
      };
    } else {
      const freshDeck: TacticalDeckState = {
        deckId: profile.deckId,
        refreshPolicy: deckRefreshPolicy,
        ownerSourceId: track.trackId,
        recoveryRuleKey,
        knownIds: finalKnown,
        readiedIds,
        grantedIds: [],
        withheldIds: readiedIds,
        expendedIds: [],
        initialGrantedCount,
        initializedForEncounter: false
      };
      nextDecks[profile.deckId] = initializeEncounterDeck(freshDeck);
    }
  }

  // Non-initiator Martial Study standalone 1/encounter deck
  const standaloneIds = knownManeuvers.filter((id) => !coveredByInitiatorDeck.has(id));
  if (standaloneIds.length > 0) {
    const prevStandalone = existingDeckComp?.decks[DND35E_MANEUVER_KEY.StandaloneStudyDeckId];
    if (prevStandalone && sameOrderedIds(prevStandalone.readiedIds, standaloneIds)) {
      nextDecks[DND35E_MANEUVER_KEY.StandaloneStudyDeckId] = { ...prevStandalone, knownIds: standaloneIds };
    } else {
      nextDecks[DND35E_MANEUVER_KEY.StandaloneStudyDeckId] = initializeEncounterDeck({
        deckId: DND35E_MANEUVER_KEY.StandaloneStudyDeckId,
        refreshPolicy: 'encounter_once',
        knownIds: standaloneIds,
        readiedIds: standaloneIds,
        grantedIds: standaloneIds,
        withheldIds: [],
        expendedIds: [],
        initialGrantedCount: standaloneIds.length,
        initializedForEncounter: true
      });
    }
  }

  let runningState = state;
  if (Object.keys(nextDecks).length > 0) {
    runningState = addComponent(runningState, entityId, {
      type: ComponentType.TacticalDeck,
      decks: nextDecks
    });
  } else if (existingDeckComp) {
    runningState = removeComponent(runningState, entityId, ComponentType.TacticalDeck);
  }

  // Hydrate DelayedDamageBuffer from active class features declaring `delayedDamageCapacityByLevel`
  let maxDelayedCapacity = 0;
  let bufferSourcePath: string | undefined;
  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const cls = sysContent.classes[track.trackId];
    if (!cls) continue;
    const activeFids = collectClassFeaturesUpToLevel(cls, track.levels, dndData.selectedAcfs ?? []);
    for (const fid of activeFids) {
      if (suppressedIds.includes(fid)) continue;
      const capMap = cls.featureDetails[fid]?.delayedDamageCapacityByLevel;
      if (!capMap) continue;
      const cap = lookupInitiatorMatrixCount(capMap, track.levels);
      if (cap > maxDelayedCapacity) {
        maxDelayedCapacity = cap;
        bufferSourcePath = `class:${track.trackId}/${fid}`;
      }
    }
  }

  const existingBuf = getComponent(runningState, entityId, ComponentType.DelayedDamageBuffer) as
    DelayedDamageBufferComponent | undefined;
  const existingDoc = getComponent(runningState, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  if (maxDelayedCapacity > 0) {
    const modePriority = existingDoc?.activeStanceGroups?.[DND35E_MANEUVER_KEY.StanceGroupSteelyResolveHeal]?.[0];
    const healPriority =
      modePriority === 'buffer_first' || modePriority === 'hp_first'
        ? modePriority
        : (existingBuf?.healPriority ?? 'hp_first');
    const nextBuf: DelayedDamageBufferComponent = {
      type: ComponentType.DelayedDamageBuffer,
      maxCapacity: maxDelayedCapacity,
      pendingDrainAmount: existingBuf?.pendingDrainAmount ?? 0,
      deferredNextTurnAmount: existingBuf?.deferredNextTurnAmount ?? 0,
      bufferedAmount: existingBuf?.bufferedAmount ?? 0,
      isActorsOwnTurn: existingBuf?.isActorsOwnTurn ?? false,
      healPriority,
      ...(bufferSourcePath !== undefined ? { sourcePath: bufferSourcePath } : {})
    };
    runningState = addComponent(runningState, entityId, nextBuf);
  } else if (existingBuf) {
    runningState = removeComponent(runningState, entityId, ComponentType.DelayedDamageBuffer);
  }

  return runningState;
}
