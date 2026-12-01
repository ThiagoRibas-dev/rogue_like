import { resolveEffectiveActorAttitude } from '../../systems/social/opinion_calculator.ts';
import type { AttitudeTier } from '../../types/components.types.ts';
import type {
  RulesetBaseFileDescriptor,
  RulesetContract,
  TradePriceModifierContext,
  TradePriceModifierResult,
  ViewGroup
} from '../../types/ruleset.types.ts';
import { computeClassicEffectiveStats, projectClassicHudVitals } from './classic_stats.ts';
import { grantClassicXp, processClassicDamage, resolveClassicMeleeAttack } from './classic_combat.ts';
import { checkClassicRuleset } from './classic_validator.ts';

const CLASSIC_ATTITUDE_PRICE_DELTAS: Readonly<Record<AttitudeTier, number>> = {
  hostile: 0.35,
  unfriendly: 0.15,
  indifferent: 0,
  neutral: 0,
  friendly: -0.08,
  helpful: -0.15
};
const CLASSIC_PERCENT_MULTIPLIER = 100;

function evaluateClassicTradePriceModifier(
  state: Readonly<Parameters<typeof resolveEffectiveActorAttitude>[0]>,
  context: TradePriceModifierContext
): TradePriceModifierResult {
  const effectiveAttitude = resolveEffectiveActorAttitude(state, context.shopEntityId, context.buyerEntityId);
  // Classic trade pricing in `utils/trade.ts` already prices faction standing directly; only apply
  // attitude markup/discount when non-faction social signals (e.g. shared-deity piety, witnessed deeds,
  // bonds, personal grudges, or magic attitude floors) are active.
  const hasNonFactionSignal =
    effectiveAttitude.magicFloorApplied !== undefined ||
    effectiveAttitude.opinion.breakdown.some((item) => item.category !== 'faction');
  if (!hasNonFactionSignal) {
    return { markupDelta: 0, annotations: [] };
  }

  const attitude = effectiveAttitude.attitude;
  const markupDelta = CLASSIC_ATTITUDE_PRICE_DELTAS[attitude];
  const annotations: string[] = [];
  if (attitude !== 'indifferent' && attitude !== 'neutral') {
    const pct = Math.round(markupDelta * CLASSIC_PERCENT_MULTIPLIER);
    annotations.push(`Attitude (${attitude}): ${pct >= 0 ? `+${pct}%` : `${pct}%`}`);
  }
  return {
    markupDelta,
    annotations
  };
}

/**
 * The canonical `classic` ruleset cartridge encapsulating Milestones 1–81 mechanics.
 */
export const classicRulesetContract: RulesetContract = {
  id: 'classic',
  metadata: {
    id: 'classic',
    name: 'Classic Roguelike',
    shortLabel: 'Classic',
    badgeIcon: '⚔️',
    version: '1.0.0',
    description:
      'Traditional turn-based and RTwP dungeon-crawling ruleset featuring direct ATK vs. DEF combat, satiation survival, elemental field reactions, and emergent nemesis rivalries.',
    features: [
      'Direct ATK vs. DEF Combat & Weapon Coatings',
      'Linear XP & Stat Advancement Table',
      'Satiation & Provisions Survival Clock',
      'Turn-Based & Real-Time with Pause (RTwP)'
    ]
  },
  getEffectiveActorStats: computeClassicEffectiveStats,
  resolveMeleeAttack: resolveClassicMeleeAttack,
  processDamage: processClassicDamage,
  grantActorXp: grantClassicXp,
  projectHudVitals: projectClassicHudVitals,
  evaluateTradePriceModifier: evaluateClassicTradePriceModifier,
  getEditorViewGroups(baseGroups: ReadonlyArray<ViewGroup>): ReadonlyArray<ViewGroup> {
    return baseGroups;
  },
  getBaseContentFiles(): ReadonlyArray<RulesetBaseFileDescriptor> {
    return [];
  },
  getSystemContentFiles() {
    return [];
  },
  validateCampaignRuleset: checkClassicRuleset
};
