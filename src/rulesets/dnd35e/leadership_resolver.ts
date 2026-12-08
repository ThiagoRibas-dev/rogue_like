/**
 * @file D&D 3.5e DMG p. 106 Leadership Score, Cohort Max ECL & Follower Level 1–6 Table Resolver.
 */

import { getComponent } from '../../core/ecs/ecs_core.ts';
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
  computeLeadershipScoreBreakdown,
  type LeadershipScoreBreakdown,
  lookupDmgLeadershipRow
} from './companions/leadership_score.ts';
import {
  COHORT_MAX_LEVEL_BELOW_MASTER,
  DMG_LEADERSHIP_EPIC_SCALING,
  DMG_LEADERSHIP_TABLE,
  type DmgLeadershipTableEntry
} from './constants/leadership.constants.ts';
import { resolveTypedModifiersWithBreakdown } from './modifiers.ts';
import { aggregateProgressionChassis } from './progression.ts';
import { getDnD35EntityData } from './srd_registry.ts';
import { getDnD35SystemContent } from './types/dnd35e_system.types.ts';

export { computeLeadershipScoreBreakdown, lookupDmgLeadershipRow, type LeadershipScoreBreakdown };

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

/**
 * Resolves the leader's DMG p. 106 Cohort Max ECL (capped at `masterLevel - 2`) and Level 1–6 Follower capacities,
 * including Epic `26+` scaling and `'follower_capacity'` / `'follower_capacity_multiplier'` `StatModifier`s
 * (`cartridge:leadership-score-range-extension`, `cartridge:leadership-follower-capacity-modifiers`).
 *
 * @param state Current readonly GameState.
 * @param leaderId Leader EntityId.
 * @returns Resolved `LeadershipCohortAndFollowersSummary`.
 */
export function resolveLeadershipCohortAndFollowers(
  state: Readonly<GameState>,
  leaderId: EntityId
): LeadershipCohortAndFollowersSummary {
  const sys = getDnD35SystemContent(state.campaign);
  const table: ReadonlyArray<DmgLeadershipTableEntry> = sys?.leadershipTable?.rows
    ? sys.leadershipTable.rows.map((r): DmgLeadershipTableEntry => ({
        score: r.score,
        cohortLevel: r.cohortLevel,
        followersByLevel: [
          r.followersByLevel[0] ?? 0,
          r.followersByLevel[1] ?? 0,
          r.followersByLevel[2] ?? 0,
          r.followersByLevel[3] ?? 0,
          r.followersByLevel[4] ?? 0,
          r.followersByLevel[5] ?? 0
        ]
      }))
    : DMG_LEADERSHIP_TABLE;
  const epicScaling = sys?.leadershipTable?.epicScaling ?? DMG_LEADERSHIP_EPIC_SCALING;

  const breakdown = computeLeadershipScoreBreakdown(state, leaderId);
  const cohortRow = lookupDmgLeadershipRow(breakdown.effectiveCohortScore, table, epicScaling);
  const followerRow = lookupDmgLeadershipRow(breakdown.effectiveFollowerScore, table, epicScaling);

  const hardMaxCohortEcl = Math.max(0, breakdown.characterLevel - COHORT_MAX_LEVEL_BELOW_MASTER);
  const cohortMaxEcl = breakdown.hasLeadershipFeat ? Math.min(cohortRow.cohortLevel, hardMaxCohortEcl) : 0;

  const dndData = getDnD35EntityData(state as GameState, leaderId);
  const dag = evaluateDnD35eEntityDAG(state as GameState, leaderId);
  const allMods = dag?.statModifiers ?? dndData.statModifiers ?? [];
  const flatFollowerCapMods = allMods.filter((m) => m.targetStat === 'follower_capacity');
  const multFollowerCapMods = allMods.filter((m) => m.targetStat === 'follower_capacity_multiplier');
  const flatFollowerBonus =
    flatFollowerCapMods.length > 0
      ? resolveTypedModifiersWithBreakdown(flatFollowerCapMods, dag ? { selfTags: dag.selfTags } : undefined).total
      : 0;
  const rawFollowerMult =
    multFollowerCapMods.length > 0
      ? resolveTypedModifiersWithBreakdown(multFollowerCapMods, dag ? { selfTags: dag.selfTags } : undefined).total
      : 0;
  const followerMultiplier = rawFollowerMult > 0 ? (rawFollowerMult >= 2 ? rawFollowerMult : 1 + rawFollowerMult) : 1;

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

  const followerCapsByLevel = [1, 2, 3, 4, 5, 6].map((lvl, idx) => {
    const baseCap = breakdown.hasLeadershipFeat ? (followerRow.followersByLevel[idx] ?? 0) : 0;
    const scaledCap =
      baseCap > 0 || (lvl === 1 && breakdown.hasLeadershipFeat && flatFollowerBonus > 0)
        ? Math.max(0, Math.floor(baseCap * followerMultiplier) + (lvl === 1 ? flatFollowerBonus : 0))
        : 0;
    return {
      level: lvl,
      maxCount: scaledCap,
      activeCount: activeFollowersByLevel[lvl] ?? 0
    };
  });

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
