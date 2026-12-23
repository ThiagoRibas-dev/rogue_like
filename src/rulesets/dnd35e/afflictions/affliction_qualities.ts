import { DND35E_POISON_QUALITY, type DnD35PoisonQualityToken } from '../constants/protocol_keys.constants.ts';
import { computeDiceExpressionMaximum, evaluateDiceExpression } from '../math/dice.ts';

/** Canonical metadata describing one Dragon #322 magic poison quality token. */
export interface DnD35PoisonQualitySpec {
  readonly token: DnD35PoisonQualityToken;
  readonly label: string;
  readonly spellLevel: number;
  readonly minCasterLevel: number;
  readonly grippingDegree: 0 | 1 | 2 | 3 | 4 | 5;
  readonly description: string;
}

/** O(1) lookup table for all 12 canonical Dragon #322 quality tokens (8 qualities, gripping 1..5). */
export const DND35E_POISON_QUALITY_SPECS: Readonly<Record<DnD35PoisonQualityToken, DnD35PoisonQualitySpec>> = {
  [DND35E_POISON_QUALITY.Concentrated]: {
    token: DND35E_POISON_QUALITY.Concentrated,
    label: 'Concentrated',
    spellLevel: 1,
    minCasterLevel: 1,
    grippingDegree: 0,
    description: 'Maximizes all variable poison damage dice and variable durations.'
  },
  [DND35E_POISON_QUALITY.Potent]: {
    token: DND35E_POISON_QUALITY.Potent,
    label: 'Potent',
    spellLevel: 2,
    minCasterLevel: 3,
    grippingDegree: 0,
    description: 'Increases poison damage and variable durations by +50%.'
  },
  [DND35E_POISON_QUALITY.Gripping1]: {
    token: DND35E_POISON_QUALITY.Gripping1,
    label: 'Gripping (1)',
    spellLevel: 1,
    minCasterLevel: 1,
    grippingDegree: 1,
    description: 'Blocks natural ability healing until 1 daily save succeeds (Neutralize Poison counts as 1 save).'
  },
  [DND35E_POISON_QUALITY.Gripping2]: {
    token: DND35E_POISON_QUALITY.Gripping2,
    label: 'Gripping (2)',
    spellLevel: 2,
    minCasterLevel: 3,
    grippingDegree: 2,
    description:
      'Blocks natural ability healing until 2 consecutive daily saves succeed (Neutralize Poison counts as 1).'
  },
  [DND35E_POISON_QUALITY.Gripping3]: {
    token: DND35E_POISON_QUALITY.Gripping3,
    label: 'Gripping (3)',
    spellLevel: 3,
    minCasterLevel: 5,
    grippingDegree: 3,
    description:
      'Blocks natural ability healing until 3 consecutive daily saves succeed (Neutralize Poison counts as 1).'
  },
  [DND35E_POISON_QUALITY.Gripping4]: {
    token: DND35E_POISON_QUALITY.Gripping4,
    label: 'Gripping (4)',
    spellLevel: 4,
    minCasterLevel: 7,
    grippingDegree: 4,
    description:
      'Blocks natural ability healing until 4 consecutive daily saves succeed (Neutralize Poison counts as 1).'
  },
  [DND35E_POISON_QUALITY.Gripping5]: {
    token: DND35E_POISON_QUALITY.Gripping5,
    label: 'Gripping (5)',
    spellLevel: 5,
    minCasterLevel: 9,
    grippingDegree: 5,
    description:
      'Blocks natural ability healing until 5 consecutive daily saves succeed (Neutralize Poison counts as 1).'
  },
  [DND35E_POISON_QUALITY.Mounting]: {
    token: DND35E_POISON_QUALITY.Mounting,
    label: 'Mounting',
    spellLevel: 2,
    minCasterLevel: 3,
    grippingDegree: 0,
    description: 'Each failed save escalates the poison DC by +2, up to 2x base DC.'
  },
  [DND35E_POISON_QUALITY.Repeating]: {
    token: DND35E_POISON_QUALITY.Repeating,
    label: 'Repeating',
    spellLevel: 3,
    minCasterLevel: 5,
    grippingDegree: 0,
    description: 'Deals secondary damage every day on failed saves until cured or 2 consecutive daily saves succeed.'
  },
  [DND35E_POISON_QUALITY.Destructive]: {
    token: DND35E_POISON_QUALITY.Destructive,
    label: 'Destructive',
    spellLevel: 3,
    minCasterLevel: 5,
    grippingDegree: 0,
    description: 'Converts ability damage that reduces an ability score to 0 into permanent ability drain.'
  },
  [DND35E_POISON_QUALITY.Contagious]: {
    token: DND35E_POISON_QUALITY.Contagious,
    label: 'Contagious',
    spellLevel: 2,
    minCasterLevel: 3,
    grippingDegree: 0,
    description: 'Transfers once as a contact poison on unarmed/natural hits, grapples, touch spells, or Heal.'
  },
  [DND35E_POISON_QUALITY.SpellResistant]: {
    token: DND35E_POISON_QUALITY.SpellResistant,
    label: 'Spell-Resistant',
    spellLevel: 2,
    minCasterLevel: 3,
    grippingDegree: 0,
    description: 'Grants SR equal to the poison base DC against magical cures.'
  }
};

/** Ordered lookup map from gripping degree `1..5` to canonical quality token. */
export const GRIPPING_DEGREE_TO_TOKEN: Readonly<Record<1 | 2 | 3 | 4 | 5, DnD35PoisonQualityToken>> = {
  1: DND35E_POISON_QUALITY.Gripping1,
  2: DND35E_POISON_QUALITY.Gripping2,
  3: DND35E_POISON_QUALITY.Gripping3,
  4: DND35E_POISON_QUALITY.Gripping4,
  5: DND35E_POISON_QUALITY.Gripping5
};

/** Brew Potion pricing breakdown for magic-infused poisons (`marketPriceGp = poisonCost × SL × CL`). */
export interface MagicPoisonBrewPricing {
  readonly basePoisonCostGp: number;
  readonly spellLevel: number;
  readonly minCasterLevel: number;
  readonly casterLevel: number;
  readonly marketPriceGp: number;
  readonly enhancementDeltaGp: number;
  readonly craftGoldCostGp: number;
  readonly xpCost: number;
  readonly craftingDays: number;
}

const POTENT_MULTIPLIER = 1.5;
const EMPOWER_EXTRA_FACTOR = 0.5;
const BREW_POTION_XP_DIVISOR = 25;
const BREW_POTION_GP_PER_DAY = 1000;

/**
 * Type guard verifying whether an arbitrary string is a canonical Dragon #322 quality token
 * using an O(1) own-property lookup (zero regexes).
 */
export function isDnD35PoisonQualityToken(value: string): value is DnD35PoisonQualityToken {
  return Object.prototype.hasOwnProperty.call(DND35E_POISON_QUALITY_SPECS, value);
}

/**
 * Merges definition-level and instance-level quality arrays into a deduplicated, canonically
 * validated list, collapsing multiple `gripping:N` entries to the single highest degree.
 */
export function resolveEffectivePoisonQualities(
  defQualities?: ReadonlyArray<string>,
  instanceQualities?: ReadonlyArray<string>
): ReadonlyArray<DnD35PoisonQualityToken> {
  const nonGripping = new Set<DnD35PoisonQualityToken>();
  let maxGripping: 1 | 2 | 3 | 4 | 5 | undefined;

  for (const list of [defQualities, instanceQualities]) {
    if (!list) continue;
    for (const raw of list) {
      if (!isDnD35PoisonQualityToken(raw)) continue;
      const deg = DND35E_POISON_QUALITY_SPECS[raw].grippingDegree;
      if (deg !== 0) {
        if (maxGripping === undefined || deg > maxGripping) {
          maxGripping = deg;
        }
      } else {
        nonGripping.add(raw);
      }
    }
  }

  const ordered = Array.from(nonGripping);
  if (maxGripping !== undefined) {
    ordered.push(GRIPPING_DEGREE_TO_TOKEN[maxGripping]);
  }
  return ordered;
}

/**
 * Extracts the highest gripping degree (`0` when absent, or `1..5`) from a quality token list.
 */
export function getGrippingDegreeFromQualities(qualities?: ReadonlyArray<string>): 0 | 1 | 2 | 3 | 4 | 5 {
  if (!qualities || qualities.length === 0) return 0;
  let maxDegree: 0 | 1 | 2 | 3 | 4 | 5 = 0;
  for (const raw of qualities) {
    if (!isDnD35PoisonQualityToken(raw)) continue;
    const deg = DND35E_POISON_QUALITY_SPECS[raw].grippingDegree;
    if (deg > maxDegree) {
      maxDegree = deg;
    }
  }
  return maxDegree;
}

/** Checks whether a normalized or raw quality list contains a specific canonical quality token. */
export function hasPoisonQuality(
  qualities: ReadonlyArray<string> | undefined,
  token: DnD35PoisonQualityToken
): boolean {
  if (!qualities || qualities.length === 0) return false;
  return qualities.includes(token);
}

/** Formats a human-readable prefix label for magic poison quality arrays (e.g. `"Concentrated, Gripping (3)"`). */
export function formatPoisonQualitiesLabel(qualities?: ReadonlyArray<string>): string {
  const normalized = resolveEffectivePoisonQualities(qualities);
  if (normalized.length === 0) return '';
  return normalized.map((q) => DND35E_POISON_QUALITY_SPECS[q].label).join(', ');
}

/**
 * Evaluates a dice expression or flat numeric value under `concentrated` (Maximize) and
 * `potent` (+50% Empower) rules.
 * - `concentrated` alone: `maxVal`
 * - `potent` alone: `floor(roll * 1.5)`
 * - `concentrated` + `potent`: `maxVal + floor(normalRoll * 0.5)` (D&D 3.5e Maximize + Empower RAW)
 */
export function evaluateAfflictionValueWithQualities(
  exprOrCount: string | number,
  qualities?: ReadonlyArray<string>
): number {
  const isConcentrated = hasPoisonQuality(qualities, DND35E_POISON_QUALITY.Concentrated);
  const isPotent = hasPoisonQuality(qualities, DND35E_POISON_QUALITY.Potent);

  if (typeof exprOrCount === 'number') {
    const base = Math.max(1, exprOrCount);
    return isPotent ? Math.max(1, Math.floor(base * POTENT_MULTIPLIER)) : base;
  }

  const trimmed = exprOrCount.trim();
  if (isConcentrated && isPotent) {
    const maxVal = Math.max(1, computeDiceExpressionMaximum(trimmed));
    const normalRoll = Math.max(1, evaluateDiceExpression(trimmed).total);
    return maxVal + Math.floor(normalRoll * EMPOWER_EXTRA_FACTOR);
  }
  if (isConcentrated) {
    return Math.max(1, computeDiceExpressionMaximum(trimmed));
  }
  const rolled = Math.max(1, evaluateDiceExpression(trimmed).total);
  return isPotent ? Math.max(1, Math.floor(rolled * POTENT_MULTIPLIER)) : rolled;
}

/**
 * Computes Dragon #322 `Brew Potion` magic-poison pricing metadata:
 * `marketPriceGp = basePoisonCostGp × SL × CL`.
 * When `previousMarketValueGp` is supplied for an already-infused vial, incremental craft gold/XP/days
 * are computed strictly from `max(0, marketPriceGp - previousMarketValueGp)` without double-compounding.
 */
export function calculateMagicPoisonBrewPricing(
  basePoisonCostGp: number,
  qualities: ReadonlyArray<string>,
  requestedCasterLevel?: number,
  previousMarketValueGp?: number
): MagicPoisonBrewPricing {
  const normalized = resolveEffectivePoisonQualities(qualities);
  const safeBaseCost = Math.max(1, Math.floor(basePoisonCostGp));

  if (normalized.length === 0) {
    return {
      basePoisonCostGp: safeBaseCost,
      spellLevel: 0,
      minCasterLevel: 1,
      casterLevel: Math.max(1, Math.floor(requestedCasterLevel ?? 1)),
      marketPriceGp: safeBaseCost,
      enhancementDeltaGp: 0,
      craftGoldCostGp: 0,
      xpCost: 0,
      craftingDays: 0
    };
  }

  let spellLevel = 0;
  let minCasterLevel = 1;
  for (const token of normalized) {
    const spec = DND35E_POISON_QUALITY_SPECS[token];
    spellLevel += spec.spellLevel;
    if (spec.minCasterLevel > minCasterLevel) {
      minCasterLevel = spec.minCasterLevel;
    }
  }

  const effectiveCasterLevel = Math.max(minCasterLevel, Math.floor(requestedCasterLevel ?? minCasterLevel));
  const marketPriceGp = safeBaseCost * Math.max(1, spellLevel) * effectiveCasterLevel;
  const baselinePriorValue =
    previousMarketValueGp !== undefined && previousMarketValueGp > safeBaseCost
      ? Math.floor(previousMarketValueGp)
      : safeBaseCost;
  const isIncrementalUpgrade = baselinePriorValue > safeBaseCost;
  const enhancementDeltaGp = Math.max(0, marketPriceGp - baselinePriorValue);
  const craftGoldCostGp = Math.floor(enhancementDeltaGp / 2);
  const xpCost = isIncrementalUpgrade
    ? enhancementDeltaGp > 0
      ? Math.max(1, Math.floor(enhancementDeltaGp / BREW_POTION_XP_DIVISOR))
      : 0
    : Math.max(1, Math.floor(marketPriceGp / BREW_POTION_XP_DIVISOR));
  const craftingDays = isIncrementalUpgrade
    ? enhancementDeltaGp > 0
      ? Math.max(1, Math.ceil(enhancementDeltaGp / BREW_POTION_GP_PER_DAY))
      : 0
    : Math.max(1, Math.ceil(marketPriceGp / BREW_POTION_GP_PER_DAY));

  return {
    basePoisonCostGp: safeBaseCost,
    spellLevel,
    minCasterLevel,
    casterLevel: effectiveCasterLevel,
    marketPriceGp,
    enhancementDeltaGp,
    craftGoldCostGp,
    xpCost,
    craftingDays
  };
}
