/**
 * @file Pure Acyclic XPH Psionics & Psi-Like Ability Scaling Helpers (`psionics_scaling.ts`).
 * Safe leaf module imported by both `psionics_resolver.ts` and `dnd35e_turn_budget.ts`.
 */

import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { DND35E_PSIONICS_KEY } from '../constants/protocol_keys.constants.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35PsionicPowerDefinition } from '../types/dnd35e_system.types.ts';

const BASE_POWER_DC = 10;

/** Parsed psionic or PLA ability reference (`pla:<id>`, `psionic:<id>`, optional `=<augmentPp>`). */
export interface ParsedPsionicEffectId {
  readonly mode: 'pla' | 'psionic';
  readonly powerId: string;
  readonly explicitAugmentPp?: number | undefined;
}

/** Parses `'pla:<powerId>'` or `'psionic:<powerId>[=<augmentPp>]'` effect IDs. */
export function parsePsionicEffectId(effectId: string): ParsedPsionicEffectId | undefined {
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
  readonly healDiceCount: number;
  readonly grantedPr: number;
  readonly exceedsManifesterCap: boolean;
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
    readonly manifesterLevelOverride?: number | undefined;
  }
): ResolvedPsionicPowerScale {
  const tracks = dndData.tracks ?? [];
  const totalHd = Math.max(1, aggregateProgressionChassis(tracks, 0, dndData.levelAdjustment ?? 0).totalHD);
  const plaEntry = dndData.psiLikeAbilities?.find((p) => p.powerId === powerDef.id);
  const manifesterLevel = Math.max(1, options?.manifesterLevelOverride ?? totalHd);

  const isPla = options?.isPsiLikeAbility ?? false;
  const maxAugmentBudget = Math.max(0, manifesterLevel - powerDef.basePpCost);
  const requestedAug = isPla ? maxAugmentBudget : Math.max(0, Math.floor(options?.requestedAugmentPp ?? 0));
  const exceedsManifesterCap = !isPla && requestedAug > maxAugmentBudget;
  const augmentPpSpent = Math.min(requestedAug, maxAugmentBudget);
  const effectiveTotalPp = powerDef.basePpCost + augmentPpSpent;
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
    healDiceCount,
    grantedPr,
    exceedsManifesterCap
  };
}
