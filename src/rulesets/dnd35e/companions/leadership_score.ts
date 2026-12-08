/**
 * @file D&D 3.5e DMG p. 106 Leadership Score breakdown and table lookup helpers.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { getEffectiveFame, getEffectiveInfamy } from '../../../systems/reputation.system.ts';
import { ComponentType, type ControllerLinkComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import {
  DMG_LEADERSHIP_EPIC_SCALING,
  DMG_LEADERSHIP_TABLE,
  type DmgLeadershipTableEntry,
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
} from '../constants/leadership.constants.ts';
import { resolveTypedModifiersWithBreakdown } from '../modifiers.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';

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

/**
 * Looks up or extrapolates the DMG p. 106 / Epic Leadership table row for any Leadership Score
 * (`1..25` from table, and `26+` extrapolated via `epicScaling` per `cartridge:leadership-score-range-extension`).
 */
export function lookupDmgLeadershipRow(
  score: number,
  table: ReadonlyArray<DmgLeadershipTableEntry> = DMG_LEADERSHIP_TABLE,
  epicScaling = DMG_LEADERSHIP_EPIC_SCALING
): DmgLeadershipTableEntry {
  if (score <= 1) return table[0]!;
  const floored = Math.floor(score);
  if (floored <= 25) {
    return table.find((r) => r.score === floored) ?? table[table.length - 1]!;
  }
  const base25 = table[table.length - 1]!;
  const baseScore = epicScaling?.baseScore ?? 25;
  const pointsAbove25 = Math.max(0, floored - baseScore);
  const twoScoreSteps = Math.floor(pointsAbove25 / 2);
  const oddRemainder = pointsAbove25 % 2;
  const extraCohortLevels =
    twoScoreSteps * (epicScaling?.cohortLevelPerTwoScores ?? 1) +
    (oddRemainder > 0 ? Math.floor((epicScaling?.cohortLevelPerOddScore ?? 1) * 0.5) : 0);

  return {
    score: floored,
    cohortLevel: base25.cohortLevel + extraCohortLevels,
    followersByLevel: [
      base25.followersByLevel[0] + pointsAbove25 * (epicScaling?.followersLevel1DeltaPerScore ?? 25),
      base25.followersByLevel[1] + pointsAbove25 * (epicScaling?.followersLevel2DeltaPerScore ?? 2),
      base25.followersByLevel[2] + pointsAbove25 * (epicScaling?.followersLevel3DeltaPerScore ?? 1),
      base25.followersByLevel[3] + twoScoreSteps * (epicScaling?.followersLevel4DeltaPerTwoScores ?? 1),
      base25.followersByLevel[4] + twoScoreSteps * (epicScaling?.followersLevel5DeltaPerTwoScores ?? 1),
      base25.followersByLevel[5] + twoScoreSteps * (epicScaling?.followersLevel6DeltaPerTwoScores ?? 1)
    ]
  };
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

  const sysForFeats = getDnD35SystemContent(state.campaign);
  const hasLeadershipRuleInDag = (dag?.ruleOverrides ?? []).some(
    (r) => (r.ruleKey === LEADERSHIP_COHORT_RULE_KEY || r.ruleKey === LEADERSHIP_FOLLOWERS_RULE_KEY) && r.value === true
  );
  const hasLeadershipRuleInFeats = (sysForFeats?.feats ? (dndData.feats ?? []) : []).some((rawFeatId) => {
    const fDef = sysForFeats?.feats?.[rawFeatId] ?? sysForFeats?.feats?.[rawFeatId.split(':')[0] ?? rawFeatId];
    return fDef?.ruleOverrides?.some(
      (r) =>
        (r.ruleKey === LEADERSHIP_COHORT_RULE_KEY || r.ruleKey === LEADERSHIP_FOLLOWERS_RULE_KEY) && r.value === true
    );
  });
  const hasLeadershipFeat =
    characterLevel >= MIN_LEADERSHIP_CHARACTER_LEVEL && (hasLeadershipRuleInDag || hasLeadershipRuleInFeats);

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
