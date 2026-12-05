/**
 * @file D&D 3.5e DMG p. 106 Leadership Score, Cohort Max ECL & Follower Level 1–6 Table Resolver.
 */

import { getComponent } from '../../core/ecs/ecs_core.ts';
import { getEffectiveFame, getEffectiveInfamy } from '../../systems/reputation.system.ts';
import type { UILeaderAuthoritySummary } from '../../types/command_authority.types.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FighterComponent,
  type RulesetDataComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from './cartridge/dnd35e_dag_adapter.ts';
import {
  COHORT_MAX_LEVEL_BELOW_MASTER,
  DMG_LEADERSHIP_TABLE,
  LEADERSHIP_COHORT_RULE_KEY,
  LEADERSHIP_CRUELTY_COHORT_PENALTY,
  LEADERSHIP_CRUELTY_FOLLOWER_PENALTY,
  LEADERSHIP_CRUELTY_INFAMY_THRESHOLD,
  LEADERSHIP_FAMILIAR_OR_COMPANION_COHORT_PENALTY,
  LEADERSHIP_FOLLOWERS_RULE_KEY,
  LEADERSHIP_GREAT_RENOWN_BONUS,
  LEADERSHIP_GREAT_RENOWN_FAME_THRESHOLD,
  LEADERSHIP_NOTABLE_FAME_BONUS,
  LEADERSHIP_NOTABLE_FAME_THRESHOLD,
  LEADERSHIP_SCORE_MODIFIER_TARGET,
  LEADERSHIP_STRONGHOLD_BONUS,
  MIN_LEADERSHIP_CHARACTER_LEVEL
} from './constants/leadership.constants.ts';
import { resolveTypedModifiersWithBreakdown } from './modifiers.ts';
import { aggregateProgressionChassis } from './progression.ts';
import { getDnD35EntityData } from './srd_registry.ts';

/** Detailed breakdown of a character's D&D 3.5e Leadership Score (DMG p. 106). */
export interface LeadershipScoreBreakdown {
  readonly hasLeadershipFeat: boolean;
  readonly characterLevel: number;
  readonly chaModifier: number;
  readonly fameBonus: number;
  readonly crueltyCohortPenalty: number;
  readonly crueltyFollowerPenalty: number;
  readonly strongholdBonus: number;
  readonly familiarOrCompanionCohortPenalty: number;
  readonly modifierBonus: number;
  readonly baseLeadershipScore: number;
  readonly effectiveCohortScore: number;
  readonly effectiveFollowerScore: number;
  readonly breakdownLines: ReadonlyArray<string>;
}

/** Resolved Cohort ECL cap and Follower Level 1–6 slot capacities from DMG p. 106. */
export interface LeadershipCohortAndFollowersSummary {
  readonly breakdown: LeadershipScoreBreakdown;
  readonly cohortMaxEcl: number;
  readonly activeCohortIds: ReadonlyArray<EntityId>;
  readonly followerCapsByLevel: ReadonlyArray<{
    readonly level: number;
    readonly maxCount: number;
    readonly activeCount: number;
  }>;
  readonly activeFollowerIds: ReadonlyArray<EntityId>;
}

function hasExplicitDnD35EntityData(state: Readonly<GameState>, entityId: EntityId): boolean {
  const rulesetComp = getComponent(state as GameState, entityId, ComponentType.RulesetData) as
    RulesetDataComponent | undefined;
  return Boolean(rulesetComp && rulesetComp.rulesetId === 'dnd35e' && rulesetComp.payload['archetypeId'] !== undefined);
}

function lookupDmgLeadershipRow(score: number): (typeof DMG_LEADERSHIP_TABLE)[number] {
  if (score <= 1) return DMG_LEADERSHIP_TABLE[0]!;
  const clamped = Math.min(25, Math.max(1, Math.floor(score)));
  return (
    DMG_LEADERSHIP_TABLE.find((r) => r.score === clamped) ?? DMG_LEADERSHIP_TABLE[DMG_LEADERSHIP_TABLE.length - 1]!
  );
}

/**
 * Computes an actor's full D&D 3.5e DMG p. 106 Leadership Score breakdown, consuming:
 * - Character Level + CHA modifier
 * - M208 Fame (`+1` Notable / `+2` Great Renown) & Infamy (`-2` Cohort / `-1` Follower Cruelty penalty)
 * - M210 Stronghold / Settlement ownership (`+2` Follower score)
 * - Familiar / Special Mount / Animal Companion (`-2` Cohort score)
 * - Stackable D&D 3.5e `StatModifier` target `'leadership_score'`
 *
 * @param state Current readonly GameState.
 * @param leaderId Leader EntityId.
 * @returns Full `LeadershipScoreBreakdown`.
 */
export function computeLeadershipScoreBreakdown(
  state: Readonly<GameState>,
  leaderId: EntityId
): LeadershipScoreBreakdown {
  const dndData = getDnD35EntityData(state as GameState, leaderId);
  const dag = evaluateDnD35eEntityDAG(state as GameState, leaderId);
  const conMod = dag?.dagResult.effectiveAbilityModifiers.con ?? 0;
  const chaModifier = dag?.dagResult.effectiveAbilityModifiers.cha ?? 0;
  const chassis = aggregateProgressionChassis(dndData.tracks, conMod, dndData.levelAdjustment ?? 0);
  const characterLevel = Math.max(1, chassis.totalHD);

  const hasLeadershipFeat =
    characterLevel >= MIN_LEADERSHIP_CHARACTER_LEVEL &&
    (dndData.feats.includes('leadership') ||
      (dag?.ruleOverrides ?? []).some(
        (r) =>
          (r.ruleKey === LEADERSHIP_COHORT_RULE_KEY || r.ruleKey === LEADERSHIP_FOLLOWERS_RULE_KEY) && r.value === true
      ));

  const fame = getEffectiveFame(state as GameState, leaderId);
  const infamy = getEffectiveInfamy(state as GameState, leaderId);
  const fameBonus =
    fame >= LEADERSHIP_GREAT_RENOWN_FAME_THRESHOLD
      ? LEADERSHIP_GREAT_RENOWN_BONUS
      : fame >= LEADERSHIP_NOTABLE_FAME_THRESHOLD
        ? LEADERSHIP_NOTABLE_FAME_BONUS
        : 0;
  const crueltyCohortPenalty = infamy >= LEADERSHIP_CRUELTY_INFAMY_THRESHOLD ? LEADERSHIP_CRUELTY_COHORT_PENALTY : 0;
  const crueltyFollowerPenalty =
    infamy >= LEADERSHIP_CRUELTY_INFAMY_THRESHOLD ? LEADERSHIP_CRUELTY_FOLLOWER_PENALTY : 0;

  let ownsStronghold = false;
  for (const settlement of Object.values(state.colonyState?.settlements ?? {})) {
    if (settlement.ownerEntityId === leaderId) {
      ownsStronghold = true;
      break;
    }
  }
  const strongholdBonus = ownsStronghold ? LEADERSHIP_STRONGHOLD_BONUS : 0;

  const hasLinkedCompanionEntity = state.entities.some((eid) => {
    if (eid === leaderId) return false;
    const link = getComponent(state as GameState, eid, ComponentType.ControllerLink) as
      ControllerLinkComponent | undefined;
    if (!link || link.controllerEntityId !== leaderId) return false;
    return link.tags.some((t) => t === 'familiar' || t === 'animal_companion' || t === 'special_mount');
  });
  const hasFamiliarOrCompanion =
    hasLinkedCompanionEntity ||
    Boolean(dndData.familiarId) ||
    Boolean(dndData.animalCompanionId) ||
    (dndData.companions ?? []).some((c) =>
      c.tags.some((t) => t === 'familiar' || t === 'animal_companion' || t === 'special_mount')
    );
  const familiarOrCompanionCohortPenalty = hasFamiliarOrCompanion ? LEADERSHIP_FAMILIAR_OR_COMPANION_COHORT_PENALTY : 0;

  const leadershipMods = (dag?.statModifiers ?? dndData.statModifiers ?? []).filter(
    (m) => m.targetStat === LEADERSHIP_SCORE_MODIFIER_TARGET
  );
  const modifierBonus =
    leadershipMods.length > 0
      ? resolveTypedModifiersWithBreakdown(leadershipMods, dag ? { selfTags: dag.selfTags } : undefined).total
      : 0;

  const baseLeadershipScore = characterLevel + chaModifier + fameBonus + modifierBonus;
  const effectiveCohortScore = Math.max(
    1,
    baseLeadershipScore + crueltyCohortPenalty + familiarOrCompanionCohortPenalty
  );
  const effectiveFollowerScore = Math.max(1, baseLeadershipScore + strongholdBonus + crueltyFollowerPenalty);

  const breakdownLines: string[] = [
    `Base (Level ${characterLevel} + CHA ${chaModifier >= 0 ? `+${chaModifier}` : chaModifier}): ${characterLevel + chaModifier}`
  ];
  if (fameBonus !== 0) breakdownLines.push(`Great Renown (Fame ${Math.round(fame)}): +${fameBonus}`);
  if (strongholdBonus !== 0) breakdownLines.push(`Base of Operations / Stronghold: +${strongholdBonus} (Followers)`);
  if (familiarOrCompanionCohortPenalty !== 0) {
    breakdownLines.push(`Active Familiar / Companion: ${familiarOrCompanionCohortPenalty} (Cohort)`);
  }
  if (crueltyCohortPenalty !== 0) {
    breakdownLines.push(
      `Cruelty / Infamy (${Math.round(infamy)}): ${crueltyCohortPenalty} Cohort / ${crueltyFollowerPenalty} Followers`
    );
  }
  if (modifierBonus !== 0) {
    breakdownLines.push(`Modifiers (leadership_score): ${modifierBonus >= 0 ? `+${modifierBonus}` : modifierBonus}`);
  }

  return {
    hasLeadershipFeat,
    characterLevel,
    chaModifier,
    fameBonus,
    crueltyCohortPenalty,
    crueltyFollowerPenalty,
    strongholdBonus,
    familiarOrCompanionCohortPenalty,
    modifierBonus,
    baseLeadershipScore,
    effectiveCohortScore,
    effectiveFollowerScore,
    breakdownLines
  };
}

/**
 * Resolves the leader's DMG p. 106 Cohort Max ECL (capped at `masterLevel - 2`) and Level 1–6 Follower capacities.
 *
 * @param state Current readonly GameState.
 * @param leaderId Leader EntityId.
 * @returns Resolved `LeadershipCohortAndFollowersSummary`.
 */
export function resolveLeadershipCohortAndFollowers(
  state: Readonly<GameState>,
  leaderId: EntityId
): LeadershipCohortAndFollowersSummary {
  const breakdown = computeLeadershipScoreBreakdown(state, leaderId);
  const cohortRow = lookupDmgLeadershipRow(breakdown.effectiveCohortScore);
  const followerRow = lookupDmgLeadershipRow(breakdown.effectiveFollowerScore);

  const hardMaxCohortEcl = Math.max(0, breakdown.characterLevel - COHORT_MAX_LEVEL_BELOW_MASTER);
  const cohortMaxEcl = breakdown.hasLeadershipFeat ? Math.min(cohortRow.cohortLevel, hardMaxCohortEcl) : 0;

  const activeCohortIds: EntityId[] = [];
  const activeFollowerIds: EntityId[] = [];
  const activeFollowersByLevel: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };

  for (const eid of state.entities) {
    if (eid === leaderId) continue;
    const link = getComponent(state as GameState, eid, ComponentType.ControllerLink) as
      ControllerLinkComponent | undefined;
    if (!link || link.controllerEntityId !== leaderId) continue;
    const fighter = getComponent(state as GameState, eid, ComponentType.Fighter) as FighterComponent | undefined;
    if (fighter && fighter.hp <= 0) continue;

    if (link.tags.includes('cohort') || link.tags.includes('leadership:cohort')) {
      activeCohortIds.push(eid);
    } else if (link.tags.includes('follower') || link.tags.includes('leadership:follower')) {
      activeFollowerIds.push(eid);
      const followerDnd = hasExplicitDnD35EntityData(state, eid)
        ? getDnD35EntityData(state as GameState, eid)
        : undefined;
      const followerLevel = followerDnd
        ? Math.max(
            1,
            Math.min(6, aggregateProgressionChassis(followerDnd.tracks, 0, followerDnd.levelAdjustment ?? 0).totalHD)
          )
        : Math.max(1, Math.min(6, fighter?.level ?? 1));
      activeFollowersByLevel[followerLevel] = (activeFollowersByLevel[followerLevel] ?? 0) + 1;
    }
  }

  const followerCapsByLevel = [1, 2, 3, 4, 5, 6].map((lvl, idx) => ({
    level: lvl,
    maxCount: breakdown.hasLeadershipFeat ? (followerRow.followersByLevel[idx] ?? 0) : 0,
    activeCount: activeFollowersByLevel[lvl] ?? 0
  }));

  return {
    breakdown,
    cohortMaxEcl,
    activeCohortIds,
    followerCapsByLevel,
    activeFollowerIds
  };
}

/**
 * Projects the D&D 3.5e leader's authority summary for `ICartridgeUIAdapter.getLeaderAuthoritySummary`.
 */
export function buildDnD35eLeaderAuthoritySummary(
  state: Readonly<GameState>,
  leaderId: EntityId
): UILeaderAuthoritySummary {
  const summary = resolveLeadershipCohortAndFollowers(state, leaderId);
  return {
    hasLeadershipCapability: summary.breakdown.hasLeadershipFeat,
    title: summary.breakdown.hasLeadershipFeat
      ? 'D&D 3.5e Leadership (Feat Active)'
      : 'D&D 3.5e Command & Leadership (Requires Leadership Feat at Level 6+)',
    scoreLabel: `Leadership Score (Cohort ${summary.breakdown.effectiveCohortScore} / Followers ${summary.breakdown.effectiveFollowerScore})`,
    scoreValue: summary.breakdown.baseLeadershipScore,
    breakdownLines: summary.breakdown.breakdownLines,
    cohortMaxEcl: summary.cohortMaxEcl,
    activeCohortCount: summary.activeCohortIds.length,
    followerCapsByLevel: summary.followerCapsByLevel.map((f) => ({ level: f.level, maxCount: f.maxCount })),
    activeFollowerCount: summary.activeFollowerIds.length
  };
}
