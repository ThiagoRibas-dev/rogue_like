import { DEFAULT_RENOWN_SKILL_MODIFIERS } from '../../constants/reputation.constants.ts';
import { computeActorWantedSummary } from '../../systems/crime.system.ts';
import { collectConsoleActorSemanticTags } from '../../systems/environment_tags.ts';
import {
  classifyFameTier,
  classifyInfamyTier,
  getEffectiveFame,
  getEffectiveInfamy
} from '../../systems/reputation.system.ts';
import { resolveEffectiveActorAttitude } from '../../systems/social/opinion_calculator.ts';
import type { AttitudeTier } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type {
  RulesetBaseFileDescriptor,
  RulesetBlankSlateSeed,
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
const CLASSIC_FAME_TRADE_DISCOUNT: Readonly<Record<string, number>> = {
  obscure: 0,
  known: -0.02,
  renowned: -0.05,
  legendary: -0.08
};
const CLASSIC_INFAMY_TRADE_SURCHARGE: Readonly<Record<string, number>> = {
  clean: 0,
  shady: 0.02,
  feared: 0.05,
  notorious: 0.08
};
const CLASSIC_PERCENT_MULTIPLIER = 100;

function getClassicActorSkillModifier(state: Readonly<GameState>, actorId: EntityId, skillId: string): number {
  const table = state.campaign.rules.reputation?.renownSkillModifiers ?? DEFAULT_RENOWN_SKILL_MODIFIERS;
  const fameTier = classifyFameTier(getEffectiveFame(state, actorId));
  const infamyTier = classifyInfamyTier(getEffectiveInfamy(state, actorId));
  const wantedTier = computeActorWantedSummary(state, actorId).wantedTier;
  const tiers = [table.fame?.[fameTier], table.infamy?.[infamyTier], table.wanted?.[wantedTier]];

  let total = 0;
  for (const bonus of tiers) {
    if (!bonus) continue;
    if (
      skillId === 'diplomacy' ||
      skillId === 'persuade' ||
      skillId === 'bluff' ||
      skillId === 'appraise' ||
      skillId === 'negotiation' ||
      skillId === 'perform'
    ) {
      total += bonus.diplomacy;
    } else if (skillId === 'gather_information') {
      total += bonus.gatherInformation;
    } else if (skillId === 'intimidate') {
      total += bonus.intimidate;
    }
  }
  return total;
}

function evaluateClassicTradePriceModifier(
  state: Readonly<Parameters<typeof resolveEffectiveActorAttitude>[0]>,
  context: TradePriceModifierContext
): TradePriceModifierResult {
  const effectiveAttitude = resolveEffectiveActorAttitude(state, context.shopEntityId, context.buyerEntityId);
  const fameTier = classifyFameTier(getEffectiveFame(state, context.buyerEntityId));
  const infamyTier = classifyInfamyTier(getEffectiveInfamy(state, context.buyerEntityId));
  const renownDelta = (CLASSIC_FAME_TRADE_DISCOUNT[fameTier] ?? 0) + (CLASSIC_INFAMY_TRADE_SURCHARGE[infamyTier] ?? 0);

  // Classic trade pricing in `utils/trade.ts` already prices faction standing directly; only apply
  // attitude/renown markup/discount when non-faction social or renown signals are active.
  const hasNonFactionSignal =
    renownDelta !== 0 ||
    effectiveAttitude.magicFloorApplied !== undefined ||
    effectiveAttitude.opinion.breakdown.some((item) => item.category !== 'faction');
  if (!hasNonFactionSignal) {
    return { markupDelta: 0, annotations: [] };
  }

  const attitude = effectiveAttitude.attitude;
  const attitudeDelta =
    effectiveAttitude.magicFloorApplied !== undefined ||
    effectiveAttitude.opinion.breakdown.some((item) => item.category !== 'faction')
      ? CLASSIC_ATTITUDE_PRICE_DELTAS[attitude]
      : 0;
  const markupDelta = attitudeDelta + renownDelta;
  const annotations: string[] = [];
  if (attitudeDelta !== 0 && attitude !== 'indifferent' && attitude !== 'neutral') {
    const pct = Math.round(attitudeDelta * CLASSIC_PERCENT_MULTIPLIER);
    annotations.push(`Attitude (${attitude}): ${pct >= 0 ? `+${pct}%` : `${pct}%`}`);
  }
  if (fameTier !== 'obscure') {
    annotations.push(`Renown (${fameTier})`);
  }
  if (infamyTier !== 'clean') {
    annotations.push(`Notoriety (${infamyTier})`);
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
  getActorSkillModifier: getClassicActorSkillModifier,
  getEditorViewGroups(baseGroups: ReadonlyArray<ViewGroup>): ReadonlyArray<ViewGroup> {
    return baseGroups;
  },
  getBaseContentFiles(): ReadonlyArray<RulesetBaseFileDescriptor> {
    return [];
  },
  getSystemContentFiles() {
    return [];
  },
  validateCampaignRuleset: checkClassicRuleset,
  projectActorSemanticTags: collectConsoleActorSemanticTags,
  resolveActorEffectiveTags: collectConsoleActorSemanticTags,
  createBlankSlateSeed(): RulesetBlankSlateSeed {
    return {
      defaultCampaignId: 'custom-campaign',
      defaultCampaignName: 'My Custom Campaign',
      defaultDescription: 'A custom-built adventure.',
      playerOverrides: {
        equipmentSlots: ['head', 'torso', 'hand']
      },
      starterEntities: {
        goblin: {
          id: 'goblin',
          name: 'Goblin',
          glyph: 'g',
          fg: '#2ecc71',
          bg: 'transparent',
          isActor: true,
          speed: 90,
          fighter: {
            maxHp: 12,
            attack: 3,
            defense: 1,
            xpGiven: 25
          },
          ai: {
            profileId: 'melee_aggro',
            aggroRadius: 6,
            wanders: true
          },
          faction: 'monsters'
        }
      },
      starterSpawnWeights: { goblin: 1 }
    };
  }
};
