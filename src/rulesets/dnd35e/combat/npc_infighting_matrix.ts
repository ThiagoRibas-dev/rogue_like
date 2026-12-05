/**
 * @file Cartridge-level declarative condition matrix evaluating NPC-vs-NPC friendly-fire
 * infighting probability for the D&D 3.5e ruleset.
 *
 * Hooks into existing D&D 3.5e alignment, Intelligence (mindless immunity), psychology temperament
 * facets (`PersonalityComponent`), mood/mental breaks (`MemoryComponent`), damage severity ratio,
 * and repeated friendly-fire history. Console defaults to disabled (`0`); this Cartridge hook
 * supplies emergent intra-faction friction when conditions align.
 */

import {
  BREAK_FACET_BERSERK_THRESHOLD,
  BREAK_FACET_TANTRUM_THRESHOLD,
  CanonicalMoodTier,
  FacetBindingKey
} from '../../../constants/personality.constants.ts';
import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { ComponentType, type MemoryComponent } from '../../../types/components.types.ts';
import type { GameState } from '../../../types/game-state.types.ts';
import type { NpcFriendlyFireInfightingContext } from '../../../types/ruleset.types.ts';
import { resolveBoundFacetValue } from '../../../utils/psychology_facets.ts';
import { getDnD35EntityData } from '../srd_registry.ts';

/** Severe friendly-fire HP loss ratio threshold (`25%` max HP) contributing to infighting. */
const INFIGHTING_SEVERE_DAMAGE_RATIO = 0.25;

/** Critical friendly-fire HP loss ratio threshold (`50%` max HP) contributing extra infighting chance. */
const INFIGHTING_CRITICAL_DAMAGE_RATIO = 0.5;

/** High resilience facet threshold (`>= 70`) dampening friendly-fire retaliation. */
const INFIGHTING_HIGH_RESILIENCE_THRESHOLD = 70;

/** Condition-matrix probability weights (`0..1`) combined linearly and clamped to `[0, 1]`. */
export const DND35E_NPC_INFIGHTING_MATRIX = {
  /** Chaotic alignment (`CG`, `CN`, `CE`): volatile discipline. */
  chaoticAlignmentDelta: 0.2,
  /** Evil alignment (`LE`, `NE`, `CE`): ruthless self-interest. */
  evilAlignmentDelta: 0.15,
  /** Lawful alignment (`LG`, `LN`, `LE`): strict martial cohesion. */
  lawfulAlignmentDelta: -0.25,
  /** Good alignment (`LG`, `NG`, `CG`): forgiving toward allies. */
  goodAlignmentDelta: -0.15,
  /** High berserk-aggression temperament facet (`>= BREAK_FACET_BERSERK_THRESHOLD`). */
  highBerserkAggressionDelta: 0.25,
  /** Elevated tantrum-aggression temperament facet (`>= BREAK_FACET_TANTRUM_THRESHOLD`). */
  elevatedTantrumAggressionDelta: 0.1,
  /** High psychological resilience facet (`>= INFIGHTING_HIGH_RESILIENCE_THRESHOLD`). */
  highResilienceDelta: -0.15,
  /** Stressed, breaking, or catatonic mood tier / active mental break. */
  stressedOrBreakingDelta: 0.2,
  /** Severe single hit (`>= 25%` max HP). */
  severeDamageDelta: 0.3,
  /** Critical single hit (`>= 50%` max HP, additive with severe). */
  criticalDamageDelta: 0.2,
  /** Per prior friendly-fire hit received from the same attacker. */
  priorHitStepDelta: 0.2
} as const;

/**
 * Evaluates the D&D 3.5e Cartridge NPC-vs-NPC friendly-fire infighting probability (`0..1`).
 *
 * @param state Current immutable GameState.
 * @param ctx Friendly-fire incident context (attacker, victim, damage ratio, prior hits).
 * @returns Clamped probability in `[0, 1]` that the victim turns hostile against the offending NPC.
 */
export function evaluateDnD35eNpcFriendlyFireInfightingChance(
  state: Readonly<GameState>,
  ctx: NpcFriendlyFireInfightingContext
): number {
  const victimDnd = getDnD35EntityData(state, ctx.victimId);

  // Mindless creatures (Int `null`, e.g. skeletons, golems, vermin) never instigate political infighting.
  if (victimDnd.abilityScores?.int?.base === null) {
    return 0;
  }

  let probability = 0;

  // 1. D&D 3.5e Alignment axes
  const alignment = victimDnd.alignment;
  if (alignment) {
    if (alignment.startsWith('C')) probability += DND35E_NPC_INFIGHTING_MATRIX.chaoticAlignmentDelta;
    if (alignment.startsWith('L')) probability += DND35E_NPC_INFIGHTING_MATRIX.lawfulAlignmentDelta;
    if (alignment.endsWith('E')) probability += DND35E_NPC_INFIGHTING_MATRIX.evilAlignmentDelta;
    if (alignment.endsWith('G')) probability += DND35E_NPC_INFIGHTING_MATRIX.goodAlignmentDelta;
  }

  // 2. Psychology temperament facets & emotional stress / active mental break (MemoryComponent)
  const memory = getComponent(state, ctx.victimId, ComponentType.Memory) as MemoryComponent | undefined;
  if (memory?.facets) {
    const psychRules = state.campaign.rules.psychology;
    const berserkFacet = resolveBoundFacetValue(memory.facets, psychRules, FacetBindingKey.BreakBerserk);
    const tantrumFacet = resolveBoundFacetValue(memory.facets, psychRules, FacetBindingKey.BreakTantrum);
    const resilienceFacet = resolveBoundFacetValue(memory.facets, psychRules, FacetBindingKey.Resilience);

    if (berserkFacet >= BREAK_FACET_BERSERK_THRESHOLD) {
      probability += DND35E_NPC_INFIGHTING_MATRIX.highBerserkAggressionDelta;
    } else if (tantrumFacet >= BREAK_FACET_TANTRUM_THRESHOLD) {
      probability += DND35E_NPC_INFIGHTING_MATRIX.elevatedTantrumAggressionDelta;
    }
    if (resilienceFacet >= INFIGHTING_HIGH_RESILIENCE_THRESHOLD) {
      probability += DND35E_NPC_INFIGHTING_MATRIX.highResilienceDelta;
    }
  }

  if (
    memory?.activeMentalBreak !== undefined ||
    memory?.moodTier === CanonicalMoodTier.Stressed ||
    memory?.moodTier === CanonicalMoodTier.Breaking ||
    memory?.moodTier === CanonicalMoodTier.Catatonic
  ) {
    probability += DND35E_NPC_INFIGHTING_MATRIX.stressedOrBreakingDelta;
  }

  // 4. Combat damage severity
  if (ctx.damageRatio >= INFIGHTING_SEVERE_DAMAGE_RATIO) {
    probability += DND35E_NPC_INFIGHTING_MATRIX.severeDamageDelta;
  }
  if (ctx.damageRatio >= INFIGHTING_CRITICAL_DAMAGE_RATIO) {
    probability += DND35E_NPC_INFIGHTING_MATRIX.criticalDamageDelta;
  }

  // 5. Repeated friendly fire from the same offending NPC
  if (ctx.priorHitsFromAttacker > 0) {
    probability += ctx.priorHitsFromAttacker * DND35E_NPC_INFIGHTING_MATRIX.priorHitStepDelta;
  }

  return Math.max(0, Math.min(1, probability));
}
