/**
 * @file Pure Acyclic XPH Psionics & Psi-Like Ability Scaling Helpers (`psionics_scaling.ts`).
 * Safe leaf module imported by both `psionics_resolver.ts` and `dnd35e_turn_budget.ts`.
 */

import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { DND35E_PSIONICS_KEY } from '../constants/protocol_keys.constants.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { computeEffectiveSubsystemClassLevel } from '../progression/prestige_advancement.ts';
import type { AbilityId, DnD35ActorPsiLikeAbilityEntry, DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35PsionicPowerDefinition, DnD35SystemContent } from '../types/dnd35e_system.types.ts';

/**
 * Resolves the canonical `ResourcePoolComponent` key (`'pla:<sharedPoolId | powerId>'`) backing a PLA entry.
 */
export function resolvePlaResourcePoolId(entry: {
  readonly powerId: string;
  readonly sharedPoolId?: string | undefined;
}): string {
  return `${DND35E_PSIONICS_KEY.PsiLikeAbilityPoolPrefix}${entry.sharedPoolId ?? entry.powerId}`;
}

/**
 * Collects all effective Psi-Like Abilities granted to an actor across `dndData.psiLikeAbilities`
 * (races/templates) and active feat `effectBundle.plaGrants` (`[Host]`, `[Psionic, Racial]`,
 * `illithid_legacy`, `wild_talent_*`), honoring `minHd` and `suppressedBundleIds`.
 */
export function collectActorPsiLikeAbilities(
  dndData: Partial<DnD35EntityData>,
  sysContent?: Partial<Pick<DnD35SystemContent, 'feats' | 'psionicPowers'>> | null
): ReadonlyArray<DnD35ActorPsiLikeAbilityEntry> {
  const tracks = dndData.tracks ?? [];
  const totalHd = Math.max(1, aggregateProgressionChassis(tracks, 0, dndData.levelAdjustment ?? 0).totalHD);
  const suppressed = dndData.suppressedBundleIds ?? [];
  const plaMap = new Map<string, DnD35ActorPsiLikeAbilityEntry>();

  for (const existing of dndData.psiLikeAbilities ?? []) {
    plaMap.set(existing.powerId, existing);
  }

  if (sysContent?.feats) {
    for (const rawFeatId of dndData.feats ?? []) {
      const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
      if (suppressed.includes(rawFeatId) || suppressed.includes(baseFeatId)) continue;
      const featDef = sysContent.feats[rawFeatId] ?? sysContent.feats[baseFeatId];
      const grants = featDef?.effectBundle?.plaGrants;
      if (!featDef || !grants || grants.length === 0) continue;
      for (const grant of grants) {
        if (grant.minHd !== undefined && totalHd < grant.minHd) continue;
        if (sysContent.psionicPowers && !sysContent.psionicPowers[grant.powerId]) continue;
        const prev = plaMap.get(grant.powerId);
        const sharedPoolId = grant.sharedPoolId ?? prev?.sharedPoolId;
        const fixedManifesterLevel = grant.fixedManifesterLevel ?? prev?.fixedManifesterLevel;
        plaMap.set(grant.powerId, {
          powerId: grant.powerId,
          usesPerDay: prev ? Math.max(prev.usesPerDay, grant.usesPerDay) : grant.usesPerDay,
          ...(sharedPoolId !== undefined ? { sharedPoolId } : {}),
          manifesterLevelSource: grant.manifesterLevelSource,
          ...(fixedManifesterLevel !== undefined ? { fixedManifesterLevel } : {}),
          scalingAbility: grant.scalingAbility,
          sourceId: featDef.id
        });
      }
    }
  }

  return Array.from(plaMap.values());
}

function lookupNumericAtLevel(matrix: Readonly<Record<string, number>>, lvl: number): number {
  let best = -1;
  let val = 0;
  for (const [k, v] of Object.entries(matrix)) {
    const n = Number(k);
    if (!Number.isNaN(n) && n <= lvl && n > best) {
      best = n;
      val = v;
    }
  }
  return val;
}

/**
 * Computed actor psionics summary honoring XPH p. 18 bonus power points and XPH p. 64
 * multiclass rules (shared PP pool, per-class Manifester Level + attached PrC advancement).
 */
export interface ActorPsionicsSummary {
  readonly basePowerPoints: number;
  readonly bonusPowerPoints: number;
  readonly totalPowerPoints: number;
  readonly overallManifesterLevel: number;
  readonly manifesterLevelByClassList: Readonly<Record<string, number>>;
}

/**
 * Computes an actor's combined psionic Power Points (base + governing ability bonus PP per XPH p. 18)
 * and separate per-class Manifester Levels (XPH p. 64) including PrC `'psionics'` advancement.
 */
export function computeActorPsionicsSummary(
  dndData: Partial<DnD35EntityData>,
  sysContent?: Pick<DnD35SystemContent, 'classes'> | null
): ActorPsionicsSummary {
  const tracks = dndData.tracks ?? [];
  let basePowerPoints = 0;
  let bonusPowerPoints = 0;
  let overallManifesterLevel = 0;
  const manifesterLevelByClassList: Record<string, number> = {};

  if (sysContent?.classes) {
    for (const track of tracks) {
      if (track.levels <= 0) continue;
      const cls = sysContent.classes[track.trackId];
      if (!cls) continue;
      const ppProfile = cls.psionicProfile;
      if (ppProfile) {
        const effClassLevel = computeEffectiveSubsystemClassLevel(
          tracks,
          cls,
          sysContent.classes,
          dndData.levelHistory,
          'psionics'
        );
        const effMl =
          ppProfile.manifesterLevelFormula === 'class_minus_4'
            ? Math.max(0, effClassLevel - 4)
            : ppProfile.manifesterLevelFormula === 'half'
              ? Math.floor(effClassLevel / 2)
              : effClassLevel;
        basePowerPoints += lookupNumericAtLevel(ppProfile.powerPointsByClassLevel, effClassLevel);
        if (effMl > 0) {
          overallManifesterLevel = Math.max(overallManifesterLevel, effMl);
          manifesterLevelByClassList[ppProfile.manifesterListId] = Math.max(
            manifesterLevelByClassList[ppProfile.manifesterListId] ?? 0,
            effMl
          );
          if (ppProfile.bonusPowerPointsFromAbility && dndData.abilityScores) {
            const score = computeEffectiveAbilityScore(dndData.abilityScores[ppProfile.governingAbility]);
            const abMod = score === null ? 0 : computeAbilityModifier(score);
            if (abMod > 0) {
              bonusPowerPoints += Math.floor((abMod * effMl) / 2);
            }
          }
        }
        continue;
      }
      const hasLegacyPsionicPool = Object.values(cls.featureDetails ?? {}).some(
        (detail) =>
          detail.scalingPoolContribution?.poolId === DND35E_PSIONICS_KEY.PowerPointsPoolId ||
          detail.scalingPoolContribution?.poolId === DND35E_PSIONICS_KEY.ManifesterLevelPoolId ||
          detail.resourcePool?.poolId === DND35E_PSIONICS_KEY.PowerPointsPoolId
      );
      if (hasLegacyPsionicPool) {
        const effMl = computeEffectiveSubsystemClassLevel(
          tracks,
          cls,
          sysContent.classes,
          dndData.levelHistory,
          'psionics'
        );
        overallManifesterLevel = Math.max(overallManifesterLevel, effMl);
      }
    }
  }

  return {
    basePowerPoints,
    bonusPowerPoints,
    totalPowerPoints: basePowerPoints + bonusPowerPoints,
    overallManifesterLevel,
    manifesterLevelByClassList
  };
}

/**
 * Computes the highest psionic power level an actor can currently learn from their manifesting
 * class tracks (including PrC `'psionics'` advancement), returning `0` when non-manifesting.
 */
export function computeActorHighestManifestablePowerLevel(
  dndData: {
    readonly tracks?: ReadonlyArray<{ readonly trackId: string; readonly levels: number }> | undefined;
    readonly levelHistory?: DnD35EntityData['levelHistory'] | undefined;
  },
  sysContent?: Pick<DnD35SystemContent, 'classes'> | null
): number {
  if (!sysContent?.classes) return 0;
  let highest = 0;
  const tracks = dndData.tracks ?? [];
  for (const track of tracks) {
    if (track.levels <= 0) continue;
    const cls = sysContent.classes[track.trackId];
    const ppProfile = cls?.psionicProfile;
    if (!cls || !ppProfile) continue;
    const effClassLevel = computeEffectiveSubsystemClassLevel(
      tracks,
      cls,
      sysContent.classes,
      dndData.levelHistory,
      'psionics'
    );
    const maxAtLvl = lookupNumericAtLevel(ppProfile.maxPowerLevelByClassLevel, effClassLevel);
    if (maxAtLvl > highest) highest = maxAtLvl;
  }
  return highest;
}

/**
 * Computes the maximum power level eligible for a `grantsPsionicPowerSelection` feat
 * (honoring both absolute `maxPowerLevel` and `maxPowerLevelOffsetFromHighestKnown`).
 * Returns `undefined` if unbounded, or a number (`<= 0` means no power is eligible).
 */
export function computeMaxAllowedBonusPowerLevel(
  selection: {
    readonly maxPowerLevel?: number | undefined;
    readonly maxPowerLevelOffsetFromHighestKnown?: number | undefined;
  },
  highestManifestablePowerLevel: number
): number | undefined {
  let cap: number | undefined = selection.maxPowerLevel;
  if (selection.maxPowerLevelOffsetFromHighestKnown !== undefined) {
    const offsetCap = highestManifestablePowerLevel + selection.maxPowerLevelOffsetFromHighestKnown;
    cap = cap === undefined ? offsetCap : Math.min(cap, offsetCap);
  }
  return cap;
}

/** Resolved manifesting class track metadata for a specific power manifestation. */
export interface ResolvedPowerManifestingTrack {
  readonly classId: string;
  readonly classLevel: number;
  readonly manifesterLevel: number;
  readonly governingAbility: AbilityId;
}

type PsionicScalingSysContent = Pick<DnD35SystemContent, 'classes'> & Partial<Pick<DnD35SystemContent, 'mantles'>>;

function computeTrackManifestingSnapshot(
  dndData: Partial<DnD35EntityData>,
  classId: string,
  sysContent: PsionicScalingSysContent
): ResolvedPowerManifestingTrack | undefined {
  const tracks = dndData.tracks ?? [];
  const track = tracks.find((t) => t.trackId === classId && t.levels > 0);
  if (!track) return undefined;
  const cls = sysContent.classes[classId];
  const ppProfile = cls?.psionicProfile;
  if (!cls || !ppProfile) return undefined;
  const effClassLevel = computeEffectiveSubsystemClassLevel(
    tracks,
    cls,
    sysContent.classes,
    dndData.levelHistory,
    'psionics'
  );
  const effMl =
    ppProfile.manifesterLevelFormula === 'class_minus_4'
      ? Math.max(0, effClassLevel - 4)
      : ppProfile.manifesterLevelFormula === 'half'
        ? Math.floor(effClassLevel / 2)
        : effClassLevel;
  return {
    classId: cls.id,
    classLevel: effClassLevel,
    manifesterLevel: effMl,
    governingAbility: ppProfile.governingAbility
  };
}

function actorKnowsPowerViaMantle(
  dndData: Partial<DnD35EntityData>,
  powerId: string,
  sysContent: PsionicScalingSysContent
): boolean {
  if (!sysContent.mantles || !dndData.mantles?.length) return false;
  return dndData.mantles.some((mantleId) => {
    const mantle = sysContent.mantles?.[mantleId];
    return (
      mantle?.powersByLevel !== undefined && Object.values(mantle.powersByLevel).some((ids) => ids.includes(powerId))
    );
  });
}

/**
 * Resolves the actor's primary manifesting class track for a specific power (XPH p. 64):
 * 1. Explicit `manifestingClassId` if provided and owned;
 * 2. Owned manifesting tracks that explicitly know `powerDef.id` in `knownPsionicPowersByClass`
 *    (preventing cross-class ML leaks and Erudite/Psion daily-cap collisions);
 * 3. Owned `usesMantles` tracks (Ardent / Divine Mind) whose owned mantles contain `powerDef.id`;
 * 4. Fallback to owned manifesting tracks matching `powerDef.levelByClass` (for legacy actors/monsters).
 */
export function resolvePowerManifestingClassTrack(
  dndData: Partial<DnD35EntityData>,
  powerDef: DnD35PsionicPowerDefinition,
  sysContent?: PsionicScalingSysContent | null,
  manifestingClassId?: string
): ResolvedPowerManifestingTrack | undefined {
  if (!sysContent?.classes) return undefined;
  if (manifestingClassId !== undefined) {
    const explicit = computeTrackManifestingSnapshot(dndData, manifestingClassId, sysContent);
    if (explicit) return explicit;
  }

  const tracks = dndData.tracks ?? [];
  const knownByClass = dndData.knownPsionicPowersByClass ?? {};
  const pickHighestMl = (
    candidates: ReadonlyArray<ResolvedPowerManifestingTrack>
  ): ResolvedPowerManifestingTrack | undefined => {
    let best: ResolvedPowerManifestingTrack | undefined;
    for (const c of candidates) {
      if (!best || c.manifesterLevel > best.manifesterLevel) best = c;
    }
    return best;
  };

  // Tier 1: Owned manifesting classes that explicitly know this power
  const knownCandidates: ResolvedPowerManifestingTrack[] = [];
  for (const track of tracks) {
    if (track.levels <= 0) continue;
    const knownList = knownByClass[track.trackId];
    if (!knownList || !knownList.includes(powerDef.id)) continue;
    const snap = computeTrackManifestingSnapshot(dndData, track.trackId, sysContent);
    if (snap) knownCandidates.push(snap);
  }
  const bestKnown = pickHighestMl(knownCandidates);
  if (bestKnown) return bestKnown;

  // Tier 2: Owned mantle-using classes when an owned mantle grants this power
  if (actorKnowsPowerViaMantle(dndData, powerDef.id, sysContent)) {
    const mantleCandidates: ResolvedPowerManifestingTrack[] = [];
    for (const track of tracks) {
      if (track.levels <= 0) continue;
      const cls = sysContent.classes[track.trackId];
      if (!cls?.psionicProfile?.usesMantles) continue;
      const snap = computeTrackManifestingSnapshot(dndData, track.trackId, sysContent);
      if (snap) mantleCandidates.push(snap);
    }
    const bestMantle = pickHighestMl(mantleCandidates);
    if (bestMantle) return bestMantle;
  }

  // Tier 3: Fallback to levelByClass list matching (legacy actors / monsters without knownPsionicPowersByClass)
  const powerLists = powerDef.levelByClass ?? {};
  const listCandidates: ResolvedPowerManifestingTrack[] = [];
  for (const track of tracks) {
    if (track.levels <= 0) continue;
    const cls = sysContent.classes[track.trackId];
    const ppProfile = cls?.psionicProfile;
    if (!cls || !ppProfile) continue;
    if (powerLists[ppProfile.manifesterListId] === undefined && powerLists[cls.id] === undefined) continue;
    const snap = computeTrackManifestingSnapshot(dndData, track.trackId, sysContent);
    if (snap) listCandidates.push(snap);
  }
  return pickHighestMl(listCandidates);
}

/**
 * Resolves the effective Manifester Level for manifesting a specific power (XPH p. 64):
 * delegates to `resolvePowerManifestingClassTrack` so known-power ownership and mantle classes
 * are honored, falling back to `computeActorManifesterLevel`.
 */
export function resolvePowerManifesterLevel(
  dndData: Partial<DnD35EntityData>,
  powerDef: DnD35PsionicPowerDefinition,
  sysContent?: PsionicScalingSysContent | null,
  manifestingClassId?: string
): number {
  const track = resolvePowerManifestingClassTrack(dndData, powerDef, sysContent, manifestingClassId);
  if (track && track.manifesterLevel > 0) return track.manifesterLevel;
  return computeActorManifesterLevel(dndData, sysContent);
}

const BASE_POWER_DC = 10;

/** Parsed psionic or PLA ability reference (`pla:<id>`, `psionic:<id>`, optional `=<augmentPp>`). */
export interface ParsedPsionicEffectId {
  readonly mode: 'pla' | 'psionic';
  readonly powerId: string;
  readonly explicitAugmentPp?: number | undefined;
  readonly metapsionicFeatIds?: ReadonlyArray<string> | undefined;
}

/** Parses `'pla:<powerId>'` or `'psionic:<powerId>[=<augmentPp>][|meta=<featId>,...]'` effect IDs. */
export function parsePsionicEffectId(rawEffectId: string): ParsedPsionicEffectId | undefined {
  const metaIdx = rawEffectId.indexOf(DND35E_PSIONICS_KEY.EffectMetaDelimiter);
  const effectId = metaIdx === -1 ? rawEffectId : rawEffectId.slice(0, metaIdx);
  const metaIds =
    metaIdx === -1
      ? []
      : rawEffectId
          .slice(metaIdx + DND35E_PSIONICS_KEY.EffectMetaDelimiter.length)
          .split(',')
          .filter((s) => s.length > 0);
  const base = parseBasePsionicEffectId(effectId);
  if (!base) return undefined;
  return metaIds.length > 0 ? { ...base, metapsionicFeatIds: metaIds } : base;
}

function parseBasePsionicEffectId(effectId: string): ParsedPsionicEffectId | undefined {
  let mode: 'pla' | 'psionic' | undefined;
  let rest = '';
  if (effectId.startsWith(DND35E_PSIONICS_KEY.EffectPrefixPla)) {
    mode = 'pla';
    rest = effectId.slice(DND35E_PSIONICS_KEY.EffectPrefixPla.length);
  } else if (effectId.startsWith(DND35E_PSIONICS_KEY.EffectPrefixPsionic)) {
    mode = 'psionic';
    rest = effectId.slice(DND35E_PSIONICS_KEY.EffectPrefixPsionic.length);
  }
  if (!mode || rest.length === 0) return undefined;

  const eqIdx = rest.indexOf('=');
  if (eqIdx === -1) {
    return { mode, powerId: rest };
  }
  const powerId = rest.slice(0, eqIdx);
  const aug = Number(rest.slice(eqIdx + 1));
  return {
    mode,
    powerId,
    ...(Number.isFinite(aug) && aug >= 0 ? { explicitAugmentPp: Math.floor(aug) } : {})
  };
}

/** Computed effective Manifester Level, Power Point expenditure cap, Save DC, and Augmentation steps. */
export interface ResolvedPsionicPowerScale {
  readonly manifesterLevel: number;
  readonly governingAbility: AbilityId;
  readonly manifestingClassId?: string | undefined;
  readonly basePpCost: number;
  readonly augmentPpSpent: number;
  readonly effectiveTotalPp: number;
  readonly ppSpentFromPool: number;
  readonly augmentSteps: number;
  readonly saveDc: number;
  readonly modifierValueBonus: number;
  readonly durationRounds: number;
  readonly damageDiceCount: number;
  readonly damageFlatBonus: number;
  readonly healDiceCount: number;
  readonly grantedPr: number;
  readonly exceedsManifesterCap: boolean;
}

/**
 * Canonical leaf SPOC computing an actor's effective Manifester Level (`0` when the actor has no
 * manifesting class levels, explicit `manifester_level` pool, or Psi-Like Abilities).
 * Note: Power Point pools alone (Wild Talent, Soulknife, Elan) do NOT grant a Manifester Level,
 * and manifested class powers always resolve their specific class's ML via `resolvePowerManifestingClassTrack`.
 */
export function computeActorManifesterLevel(
  dndData: Partial<DnD35EntityData>,
  sysContent?: Partial<Pick<DnD35SystemContent, 'classes' | 'feats' | 'psionicPowers'>> | null
): number {
  const tracks = dndData.tracks ?? [];
  const totalHd = aggregateProgressionChassis(tracks, 0, dndData.levelAdjustment ?? 0).totalHD;
  const summary = computeActorPsionicsSummary(dndData, sysContent?.classes ? { classes: sysContent.classes } : null);
  const explicitMlPool = Math.max(0, dndData.scalingPools?.[DND35E_PSIONICS_KEY.ManifesterLevelPoolId] ?? 0);
  const hasPla = collectActorPsiLikeAbilities(dndData, sysContent).length > 0;
  const hasInnateKnown = (dndData.knownPsionicPowersByClass?.innate?.length ?? 0) > 0;
  if (summary.overallManifesterLevel <= 0 && explicitMlPool <= 0 && !hasPla && !hasInnateKnown) {
    return 0;
  }
  return Math.max(1, summary.overallManifesterLevel, explicitMlPool, hasPla ? totalHd : 0, hasInnateKnown ? 1 : 0);
}

/**
 * Resolves an actor's effective Manifester Level (`totalHD` for Phrenic/racial PLAs per XPH p. 205,
 * class ML + `bonusManifesterLevel` + `wildSurgeBoost` for manifested powers), XPH augmentation cap
 * (`basePp + augment <= ML`), Save DC (`10 + power.level + governingAbilityMod + augSteps * saveDcBonusPerStep`),
 * and scaled outputs.
 */
export function resolvePsionicPowerScale(
  dndData: Partial<DnD35EntityData>,
  powerDef: DnD35PsionicPowerDefinition,
  options?: {
    readonly isPsiLikeAbility?: boolean | undefined;
    readonly requestedAugmentPp?: number | undefined;
    readonly metapsionicPpFee?: number | undefined;
    readonly manifesterLevelOverride?: number | undefined;
    readonly bonusManifesterLevel?: number | undefined;
    readonly wildSurgeBoost?: number | undefined;
    readonly manifestingClassId?: string | undefined;
    readonly sysContent?: PsionicScalingSysContent | null | undefined;
  }
): ResolvedPsionicPowerScale {
  const tracks = dndData.tracks ?? [];
  const totalHd = Math.max(1, aggregateProgressionChassis(tracks, 0, dndData.levelAdjustment ?? 0).totalHD);
  const plaList = collectActorPsiLikeAbilities(
    dndData,
    options?.sysContent as Partial<Pick<DnD35SystemContent, 'feats' | 'psionicPowers'>> | null | undefined
  );
  const plaEntry = plaList.find((p) => p.powerId === powerDef.id);
  const isPla = options?.isPsiLikeAbility ?? false;
  const resolvedTrack = !isPla
    ? resolvePowerManifestingClassTrack(dndData, powerDef, options?.sysContent, options?.manifestingClassId)
    : undefined;
  const plaMl =
    plaEntry?.manifesterLevelSource === 'fixed'
      ? Math.max(1, plaEntry.fixedManifesterLevel ?? 1)
      : plaEntry?.manifesterLevelSource === 'half_hd'
        ? Math.max(1, Math.floor(totalHd / 2))
        : plaEntry?.manifesterLevelSource === 'class_level'
          ? Math.max(1, computeActorManifesterLevel(dndData, options?.sysContent))
          : totalHd;
  const actorMl = isPla
    ? plaMl
    : resolvedTrack && resolvedTrack.manifesterLevel > 0
      ? resolvedTrack.manifesterLevel
      : computeActorManifesterLevel(dndData, options?.sysContent);
  const wildSurgeBoost = isPla ? 0 : Math.max(0, Math.floor(options?.wildSurgeBoost ?? 0));
  const bonusMl = isPla ? 0 : Math.max(0, Math.floor(options?.bonusManifesterLevel ?? 0));
  const baseManifesterLevel = Math.max(1, options?.manifesterLevelOverride ?? (actorMl > 0 ? actorMl : totalHd));
  const manifesterLevel = baseManifesterLevel + bonusMl + wildSurgeBoost;

  const metaFee = Math.max(0, options?.metapsionicPpFee ?? 0);
  const freeSurgePp = wildSurgeBoost;
  const maxPaidAugmentBudget = Math.max(0, manifesterLevel - powerDef.basePpCost - metaFee - freeSurgePp);
  const explicitAug =
    options?.requestedAugmentPp ?? (isPla ? dndData.plaSelectedAugmentPpByPowerId?.[powerDef.id] : undefined);
  const requestedPaidAug =
    isPla && explicitAug === undefined ? maxPaidAugmentBudget : Math.max(0, Math.floor(explicitAug ?? 0));
  const exceedsManifesterCap = powerDef.basePpCost + requestedPaidAug + metaFee + freeSurgePp > manifesterLevel;
  const paidAugmentPpSpent = Math.min(requestedPaidAug, maxPaidAugmentBudget);
  const augmentPpSpent = paidAugmentPpSpent + freeSurgePp;
  const effectiveTotalPp = powerDef.basePpCost + augmentPpSpent + metaFee;
  const ppSpentFromPool = isPla ? 0 : powerDef.basePpCost + paidAugmentPpSpent + metaFee;

  const aug = powerDef.augmentation;
  const augmentSteps = aug ? Math.floor(augmentPpSpent / aug.ppPerStep) : 0;

  const governingAbility: AbilityId = isPla
    ? (plaEntry?.scalingAbility ?? powerDef.scalingAbility)
    : (resolvedTrack?.governingAbility ?? powerDef.scalingAbility);
  const score = dndData.abilityScores ? computeEffectiveAbilityScore(dndData.abilityScores[governingAbility]) : 10;
  const abMod = score === null ? 0 : computeAbilityModifier(score);
  const saveDc = BASE_POWER_DC + powerDef.level + abMod + augmentSteps * (aug?.saveDcBonusPerStep ?? 0);

  const modifierValueBonus = augmentSteps * (aug?.modifierValuePerStep ?? 0);
  const durationRounds =
    powerDef.baseDurationRounds +
    powerDef.durationPerMlRounds * manifesterLevel +
    augmentSteps * (aug?.durationRoundsPerStep ?? 0);
  const damageDiceCount = powerDef.baseDamageDiceCount + augmentSteps * (aug?.damageDicePerStep ?? 0);
  const damageFlatBonus = augmentSteps * (aug?.damageFlatPerStep ?? 0);
  const healDiceCount = powerDef.baseHealDiceCount + augmentSteps * (aug?.healDicePerStep ?? 0);
  const grantedPrBase = powerDef.grantedPrFormulaBase ?? powerDef.immediateReaction?.grantedPrBase ?? 0;
  const grantedPr = grantedPrBase + augmentSteps * (aug?.grantedPrPerStep ?? 0);

  return {
    manifesterLevel,
    governingAbility,
    ...(resolvedTrack ? { manifestingClassId: resolvedTrack.classId } : {}),
    basePpCost: powerDef.basePpCost,
    augmentPpSpent,
    effectiveTotalPp,
    ppSpentFromPool,
    augmentSteps,
    saveDc,
    modifierValueBonus,
    durationRounds,
    damageDiceCount,
    damageFlatBonus,
    healDiceCount,
    grantedPr,
    exceedsManifesterCap
  };
}
