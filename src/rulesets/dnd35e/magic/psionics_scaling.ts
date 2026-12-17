/**
 * @file Pure Acyclic XPH Psionics & Psi-Like Ability Scaling Helpers (`psionics_scaling.ts`).
 * Safe leaf module imported by both `psionics_resolver.ts` and `dnd35e_turn_budget.ts`.
 */

import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { DND35E_PSIONICS_KEY } from '../constants/protocol_keys.constants.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35PsionicPowerDefinition, DnD35SystemContent } from '../types/dnd35e_system.types.ts';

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
 * Canonical leaf SPOC computing an actor's effective Manifester Level (`0` when non-psionic).
 */
export function computeActorManifesterLevel(
  dndData: Partial<DnD35EntityData>,
  sysContent?: Pick<DnD35SystemContent, 'classes'> | null
): number {
  const tracks = dndData.tracks ?? [];
  const totalHd = aggregateProgressionChassis(tracks, 0, dndData.levelAdjustment ?? 0).totalHD;
  let psionicClassLevelSum = 0;

  if (sysContent?.classes) {
    for (const track of tracks) {
      if (track.levels <= 0) continue;
      const cls = sysContent.classes[track.trackId];
      if (!cls) continue;
      const hasPsionicPool = Object.values(cls.featureDetails ?? {}).some(
        (detail) =>
          detail.scalingPoolContribution?.poolId === DND35E_PSIONICS_KEY.PowerPointsPoolId ||
          detail.scalingPoolContribution?.poolId === DND35E_PSIONICS_KEY.ManifesterLevelPoolId ||
          detail.resourcePool?.poolId === DND35E_PSIONICS_KEY.PowerPointsPoolId
      );
      if (hasPsionicPool) {
        psionicClassLevelSum += track.levels;
      }
    }
  }

  const explicitMlPool = Math.max(0, dndData.scalingPools?.[DND35E_PSIONICS_KEY.ManifesterLevelPoolId] ?? 0);
  const explicitPpPool = Math.max(0, dndData.scalingPools?.[DND35E_PSIONICS_KEY.PowerPointsPoolId] ?? 0);
  const hasPla = (dndData.psiLikeAbilities?.length ?? 0) > 0;
  if (psionicClassLevelSum <= 0 && explicitMlPool <= 0 && explicitPpPool <= 0 && !hasPla) {
    return 0;
  }
  return Math.max(1, psionicClassLevelSum, explicitMlPool, hasPla ? totalHd : 0);
}

/**
 * Resolves an actor's effective Manifester Level (`totalHD` for Phrenic PLAs per XPH p. 205,
 * max of `totalHD` or `manifesterLevelOverride`), XPH augmentation cap (`basePp + augment <= ML`),
 * Save DC (`10 + power.level + abilityMod + augSteps * saveDcBonusPerStep`), and scaled outputs.
 */
export function resolvePsionicPowerScale(
  dndData: Partial<DnD35EntityData>,
  powerDef: DnD35PsionicPowerDefinition,
  options?: {
    readonly isPsiLikeAbility?: boolean | undefined;
    readonly requestedAugmentPp?: number | undefined;
    readonly metapsionicPpFee?: number | undefined;
    readonly manifesterLevelOverride?: number | undefined;
    readonly sysContent?: Pick<DnD35SystemContent, 'classes'> | null | undefined;
  }
): ResolvedPsionicPowerScale {
  const tracks = dndData.tracks ?? [];
  const totalHd = Math.max(1, aggregateProgressionChassis(tracks, 0, dndData.levelAdjustment ?? 0).totalHD);
  const plaEntry = dndData.psiLikeAbilities?.find((p) => p.powerId === powerDef.id);
  const actorMl = computeActorManifesterLevel(dndData, options?.sysContent);
  const manifesterLevel = Math.max(1, options?.manifesterLevelOverride ?? (actorMl > 0 ? actorMl : totalHd));

  const isPla = options?.isPsiLikeAbility ?? false;
  const metaFee = Math.max(0, options?.metapsionicPpFee ?? 0);
  const maxAugmentBudget = Math.max(0, manifesterLevel - powerDef.basePpCost - metaFee);
  const explicitAug =
    options?.requestedAugmentPp ?? (isPla ? dndData.plaSelectedAugmentPpByPowerId?.[powerDef.id] : undefined);
  const requestedAug =
    isPla && explicitAug === undefined ? maxAugmentBudget : Math.max(0, Math.floor(explicitAug ?? 0));
  const exceedsManifesterCap = powerDef.basePpCost + requestedAug + metaFee > manifesterLevel;
  const augmentPpSpent = Math.min(requestedAug, maxAugmentBudget);
  const effectiveTotalPp = powerDef.basePpCost + augmentPpSpent + metaFee;
  const ppSpentFromPool = isPla ? 0 : effectiveTotalPp;

  const aug = powerDef.augmentation;
  const augmentSteps = aug ? Math.floor(augmentPpSpent / aug.ppPerStep) : 0;

  const abId = plaEntry?.scalingAbility ?? powerDef.scalingAbility;
  const score = dndData.abilityScores ? computeEffectiveAbilityScore(dndData.abilityScores[abId]) : 10;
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
