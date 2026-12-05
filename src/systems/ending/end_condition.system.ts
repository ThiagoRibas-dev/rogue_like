import { DEFAULT_DEFEAT_ENDING_ID, DEFAULT_VOLUNTARY_RETIREMENT_ENDING_ID } from '../../constants/ending.constants.ts';
import { getComponent, getPlayerEntityId } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import {
  ComponentType,
  type DeathComponent,
  type FighterComponent,
  type ReligionComponent,
  type SocialGraphComponent
} from '../../types/components.types.ts';
import type {
  ActiveCampaignEndingState,
  EndConditionDefinition,
  EndConditionKind,
  LegacyAmbitionSummaryEntry,
  LegacyBondSummaryEntry,
  LegacyItemSummaryEntry,
  LegacySummaryDTO,
  ResolvedEpilogueFragment
} from '../../types/ending.types.ts';
import { GameEventType, type GameEvent } from '../../types/events.types.ts';
import { type EntityId, type GameState, UIMode } from '../../types/game-state.types.ts';
import type { ConditionPredicate } from '../../types/trigger.types.ts';
import { computeActorWantedSummary } from '../crime.system.ts';
import { resolveAreaSettlement } from '../labor/settlement.system.ts';
import { getAgingDaysPerYear } from '../lifecycle/age_stage.system.ts';
import { getEffectiveFame, getEffectiveInfamy } from '../reputation.system.ts';
import { getActorHousehold } from '../social/household.system.ts';
import { evaluateCondition } from '../trigger.system.ts';
import { getTurnsPerDay } from '../world_clock.system.ts';
import { getActorAmbitions } from './ambition_state.ts';
import { collectActorLegacyItems, projectLegacyItemSummary } from './item_legacy.system.ts';
import { listEligibleSuccessors } from './succession.system.ts';

const END_KIND_PRIORITY: Readonly<Record<EndConditionKind, number>> = {
  defeat: 3,
  victory: 2,
  retire: 1
};

function bindPredicateToProtagonist(condition: ConditionPredicate, playerId: EntityId): ConditionPredicate {
  return {
    ...condition,
    entityId: playerId,
    _playerEntityId: playerId
  };
}

/**
 * Evaluates all `epilogueFragments` on an `EndConditionDefinition` against the current game state
 * and returns the matching fragments sorted by `priority` descending, then `id` ascending (`M213`).
 *
 * @param state Current readonly GameState.
 * @param playerId Protagonist EntityId.
 * @param endCondition End condition definition containing `epilogueFragments`.
 * @returns Matching `ResolvedEpilogueFragment` entries.
 */
export function resolveMatchingEpilogueFragments(
  state: Readonly<GameState>,
  playerId: EntityId | undefined,
  endCondition: Readonly<EndConditionDefinition>
): ReadonlyArray<ResolvedEpilogueFragment> {
  if (endCondition.epilogueFragments.length === 0) return [];
  const probeEvent: GameEvent = { type: GameEventType.InvestigationStalled, turnsStalled: 0 };

  const matched = endCondition.epilogueFragments.filter((fragment) =>
    fragment.conditions.every((cond) =>
      evaluateCondition(state, probeEvent, playerId !== undefined ? bindPredicateToProtagonist(cond, playerId) : cond)
    )
  );

  matched.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.id.localeCompare(b.id);
  });

  return matched.map((frag) => ({
    id: frag.id,
    ...(frag.heading !== undefined ? { heading: frag.heading } : {}),
    body: frag.body,
    priority: frag.priority
  }));
}

function collectPlayerBondSummaries(
  state: Readonly<GameState>,
  playerId: EntityId
): ReadonlyArray<LegacyBondSummaryEntry> {
  const graph = getComponent(state, playerId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
  if (!graph) return [];
  const entries: LegacyBondSummaryEntry[] = [];
  for (const [targetKey, edge] of Object.entries(graph.edges)) {
    if (edge.bonds.length === 0) continue;
    const targetId = Number.parseInt(targetKey, 10) as EntityId;
    const deceasedSnap = state.deceasedActors?.[targetKey];
    const targetName =
      deceasedSnap?.displayName ??
      (state.components.has(targetId)
        ? resolveEntityDisplayName(state, targetId, edge.targetMemorial?.displayName ?? `Actor #${targetKey}`)
        : (edge.targetMemorial?.displayName ?? `Actor #${targetKey}`));
    const isAlive = edge.targetMemorial === undefined && deceasedSnap === undefined;
    for (const bond of edge.bonds) {
      entries.push({
        targetEntityId: targetId,
        targetName,
        bondKind: bond.bondKind,
        strength: bond.strength,
        isAlive
      });
    }
  }
  entries.sort((a, b) => b.strength - a.strength || a.targetEntityId - b.targetEntityId);
  return entries;
}

/**
 * Pure projection SPOC building a ruleset-agnostic `LegacySummaryDTO` for `CampaignEndingModal.tsx`
 * and post-run inspection (`M213`, AwSW-style conditional epilogues + multi-generational lineage + heirlooms).
 *
 * @param state Current readonly GameState.
 * @param overrideEnding Optional explicit ending context when projecting outside an active modal.
 * @returns Complete `LegacySummaryDTO`.
 */
export function buildLegacySummaryDTO(
  state: Readonly<GameState>,
  overrideEnding?: Readonly<ActiveCampaignEndingState>
): LegacySummaryDTO {
  const activeEnding = overrideEnding ?? state.activeCampaignEnding;
  const playerId = activeEnding?.protagonistEntityId ?? getPlayerEntityId(state);

  const configuredDef =
    activeEnding !== undefined ? state.campaign.endConditions[activeEnding.endConditionId] : undefined;

  const kind: EndConditionKind = activeEnding?.kind ?? (state.isGameOver ? 'defeat' : 'retire');
  const endConditionId =
    activeEnding?.endConditionId ??
    (kind === 'defeat' ? DEFAULT_DEFEAT_ENDING_ID : DEFAULT_VOLUNTARY_RETIREMENT_ENDING_ID);

  const playerName =
    playerId !== undefined ? resolveEntityDisplayName(state, playerId, 'Protagonist') : 'Fallen Adventurer';
  const deathComp =
    playerId !== undefined
      ? (getComponent(state, playerId, ComponentType.Death) as DeathComponent | undefined)
      : undefined;

  const title =
    configuredDef?.title ??
    (kind === 'victory'
      ? 'Chronicle of Triumph'
      : kind === 'retire'
        ? `The Retirement of ${playerName}`
        : `The Fall of ${playerName}`);

  const subtitle =
    configuredDef?.subtitle ??
    (kind === 'victory'
      ? 'A Legend Etched in Stone'
      : kind === 'retire'
        ? 'A Life Well Lived at the Hearth'
        : deathComp?.causeOfDeath
          ? `Slain by ${deathComp.causeOfDeath}`
          : 'A Dynasty Tested by Fate');

  const summaryText =
    configuredDef?.summaryText ??
    (kind === 'victory'
      ? `${playerName}'s deeds have reshaped the realm and secured an enduring legacy.`
      : kind === 'retire'
        ? `${playerName} hangs up their travel-worn gear beside the hearth, leaving a thriving homestead for the next generation.`
        : `${playerName} fell in the line of adventure, leaving their unfinished chronicle to those who follow.`);

  const bannerTone =
    configuredDef?.bannerTone ?? (kind === 'victory' ? 'gold' : kind === 'retire' ? 'emerald' : 'crimson');

  const ruleset = getActiveRuleset(state as GameState);
  const playerFighter =
    playerId !== undefined
      ? (getComponent(state, playerId, ComponentType.Fighter) as FighterComponent | undefined)
      : undefined;
  const playerLevel = playerFighter?.level ?? 1;

  const turnsPerDay = Math.max(1, getTurnsPerDay(state));
  const daysPerYear = getAgingDaysPerYear(state);
  const totalTurns = state.globalTurn || 0;
  const totalDaysElapsed = Math.floor(totalTurns / turnsPerDay);
  const totalYearsElapsed = Number((totalDaysElapsed / Math.max(1, daysPerYear)).toFixed(2));

  const lineageHistory = [...(state.lineageHistory ?? [])];
  const generationNumber = lineageHistory.length + 1;

  const household =
    playerId !== undefined
      ? (getActorHousehold(state, playerId) ??
        Object.values(state.households ?? {}).find((h) => h.formerHeadEntityId === playerId))
      : undefined;
  const settlement =
    resolveAreaSettlement(state, household?.homeAreaId ?? state.currentAreaId) ??
    Object.values(state.colonyState?.settlements ?? {})[0];

  const fame = playerId !== undefined ? getEffectiveFame(state, playerId) : 0;
  const infamy = playerId !== undefined ? getEffectiveInfamy(state, playerId) : 0;
  const wanted = playerId !== undefined ? computeActorWantedSummary(state, playerId).totalActiveFineUnits : 0;

  const religion =
    playerId !== undefined
      ? (getComponent(state, playerId, ComponentType.Religion) as ReligionComponent | undefined)
      : undefined;
  const deityDef = religion?.deityOrPatronId ? state.campaign.deities[religion.deityOrPatronId] : undefined;

  const ambitionComp = playerId !== undefined ? getActorAmbitions(state, playerId) : undefined;
  const completedAmbitions: LegacyAmbitionSummaryEntry[] = [];
  const activeAmbitions: LegacyAmbitionSummaryEntry[] = [];

  if (ambitionComp) {
    for (const id of ambitionComp.completedAmbitionIds) {
      const def = state.campaign.ambitions[id];
      completedAmbitions.push({
        id,
        name: def?.name ?? id,
        category: def?.category ?? 'custom',
        status: 'completed',
        ...(def?.epilogueText !== undefined ? { epilogueText: def.epilogueText } : {})
      });
    }
    for (const id of ambitionComp.activeAmbitionIds) {
      const def = state.campaign.ambitions[id];
      activeAmbitions.push({
        id,
        name: def?.name ?? id,
        category: def?.category ?? 'custom',
        status: 'active',
        ...(def?.epilogueText !== undefined ? { epilogueText: def.epilogueText } : {})
      });
    }
  }

  const legacyItems: LegacyItemSummaryEntry[] =
    playerId !== undefined
      ? collectActorLegacyItems(state, playerId)
          .map((itemEntityId) => projectLegacyItemSummary(state, itemEntityId))
          .filter((item): item is LegacyItemSummaryEntry => item !== undefined)
      : [];

  const notableBonds: ReadonlyArray<LegacyBondSummaryEntry> =
    playerId !== undefined ? collectPlayerBondSummaries(state, playerId) : [];

  const epilogueFragments: ResolvedEpilogueFragment[] = configuredDef
    ? [...resolveMatchingEpilogueFragments(state, playerId, configuredDef)]
    : [];

  for (const amb of completedAmbitions) {
    if (amb.epilogueText) {
      epilogueFragments.push({
        id: `ambition_${amb.id}`,
        heading: `Ambition Fulfilled: ${amb.name}`,
        body: amb.epilogueText,
        priority: 10
      });
    }
  }

  const rulesetSummaryLines =
    playerId !== undefined ? [...(ruleset.resolveLegacySummaryLines?.(state, playerId) ?? [])] : [];

  const allowHeirContinuationCfg = state.campaign.rules.lifeSim?.allowHeirContinuation ?? false;
  const allowHeirForEnding = configuredDef?.allowHeirSuccession ?? true;
  const eligibleSuccessors =
    allowHeirContinuationCfg && allowHeirForEnding && playerId !== undefined
      ? listEligibleSuccessors(state, playerId)
      : [];

  const canContinueCurrentCharacter = kind !== 'defeat' && (configuredDef?.allowContinueAfter ?? kind === 'victory');
  const canSucceedToHeir = eligibleSuccessors.length > 0;

  return {
    endConditionId,
    kind,
    title,
    subtitle,
    summaryText,
    bannerTone,
    playerEntityId: playerId ?? (0 as EntityId),
    playerName,
    playerLevel,
    ...(deathComp?.causeOfDeath !== undefined ? { causeOfDeath: deathComp.causeOfDeath } : {}),
    generationNumber,
    totalTurns,
    totalDaysElapsed,
    totalYearsElapsed,
    ...(household !== undefined
      ? {
          householdName: household.name,
          householdTreasuryCopper: household.treasuryCopper
        }
      : {}),
    ...(settlement !== undefined
      ? {
          homesteadName: settlement.name,
          homesteadRank: settlement.rank
        }
      : {}),
    fame,
    infamy,
    wanted,
    ...(religion !== undefined
      ? {
          deityName: deityDef?.name ?? religion.deityOrPatronId,
          deityFavor: religion.favorScore
        }
      : {}),
    completedAmbitions,
    activeAmbitions,
    legacyItems,
    notableBonds,
    epilogueFragments,
    lineageHistory,
    rulesetSummaryLines,
    eligibleSuccessors,
    canContinueCurrentCharacter,
    canSucceedToHeir
  };
}

/**
 * Evaluates all non-manual declarative `EndConditionDefinition`s in `state.campaign.endConditions`
 * that have not yet been triggered in `state.completedEndConditionIds` (`M213`).
 *
 * Precedence: highest `priority`, then `defeat > victory > retire`, then `id` ascending.
 *
 * @param state Current immutable GameState.
 * @param filterKind Optional filter restricting evaluation to a single `EndConditionKind` (e.g. `'defeat'` on death).
 * @returns Updated GameState (with `activeCampaignEnding` and `uiMode: UIMode.CampaignEnding` when matched).
 */
export function evaluateCampaignEndConditions(state: GameState, filterKind?: EndConditionKind): GameState {
  if (state.uiMode === UIMode.CampaignEnding && filterKind === undefined) return state;
  const allDefs = Object.values(state.campaign.endConditions);
  if (allDefs.length === 0) return state;

  const playerId = getPlayerEntityId(state);
  if (playerId === undefined) return state;

  const alreadyDone = new Set<string>(state.completedEndConditionIds ?? []);
  const candidates = allDefs.filter((def) => {
    if (def.manualOnly && filterKind === undefined) return false;
    if (filterKind !== undefined && def.kind !== filterKind) return false;
    if (def.kind !== 'defeat' && alreadyDone.has(def.id)) return false;
    return true;
  });

  if (candidates.length === 0) return state;

  candidates.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    const kindDiff = END_KIND_PRIORITY[b.kind] - END_KIND_PRIORITY[a.kind];
    if (kindDiff !== 0) return kindDiff;
    return a.id.localeCompare(b.id);
  });

  const probeEvent: GameEvent = { type: GameEventType.InvestigationStalled, turnsStalled: 0 };

  for (const def of candidates) {
    if (def.conditions.length === 0 && !def.manualOnly) continue;
    const allMet = def.conditions.every((cond) =>
      evaluateCondition(state, probeEvent, bindPredicateToProtagonist(cond, playerId))
    );
    if (!allMet) continue;

    const nextCompleted = alreadyDone.has(def.id)
      ? (state.completedEndConditionIds ?? [])
      : [...(state.completedEndConditionIds ?? []), def.id];

    return {
      ...state,
      completedEndConditionIds: nextCompleted,
      activeCampaignEnding: {
        endConditionId: def.id,
        kind: def.kind,
        triggeredTurn: state.globalTurn || 0,
        protagonistEntityId: playerId
      },
      uiMode: UIMode.CampaignEnding,
      isGameOver: def.kind === 'defeat' || !def.allowContinueAfter
    };
  }

  return state;
}

/**
 * Triggers voluntary protagonist retirement (`UIMode.CampaignEnding`), selecting either
 * an explicit `endConditionId`, the highest-priority matching `'retire'` end condition in
 * `state.campaign.endConditions`, or the canonical default retirement ending (`M213`).
 *
 * @param state Current immutable GameState.
 * @param endConditionId Optional explicit retirement end condition ID.
 * @returns Updated GameState in `UIMode.CampaignEnding`.
 */
export function triggerVoluntaryRetirement(state: GameState, endConditionId?: string): GameState {
  const playerId = getPlayerEntityId(state);
  if (playerId === undefined) return state;

  let chosenId = endConditionId;
  if (chosenId === undefined) {
    const retireDefs = Object.values(state.campaign.endConditions)
      .filter((d) => d.kind === 'retire')
      .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
    const probeEvent: GameEvent = { type: GameEventType.InvestigationStalled, turnsStalled: 0 };
    const matched = retireDefs.find((def) =>
      def.conditions.every((cond) => evaluateCondition(state, probeEvent, bindPredicateToProtagonist(cond, playerId)))
    );
    chosenId = matched?.id ?? retireDefs[0]?.id ?? DEFAULT_VOLUNTARY_RETIREMENT_ENDING_ID;
  }

  const nextCompleted = (state.completedEndConditionIds ?? []).includes(chosenId)
    ? (state.completedEndConditionIds ?? [])
    : [...(state.completedEndConditionIds ?? []), chosenId];

  return {
    ...state,
    completedEndConditionIds: nextCompleted,
    activeCampaignEnding: {
      endConditionId: chosenId,
      kind: 'retire',
      triggeredTurn: state.globalTurn || 0,
      protagonistEntityId: playerId
    },
    uiMode: UIMode.CampaignEnding,
    isGameOver: false
  };
}

/**
 * Dismisses an active `'victory'` or `'retire'` campaign ending modal when `allowContinueAfter`
 * is permitted, returning to `UIMode.Game` without re-triggering the same `endConditionId` (`M213`).
 *
 * @param state Current immutable GameState.
 * @returns Updated GameState in `UIMode.Game`.
 */
export function continueAfterCampaignEnding(state: GameState): GameState {
  const { activeCampaignEnding: _cleared, ...rest } = state;
  return {
    ...rest,
    isGameOver: false,
    uiMode: UIMode.Game
  };
}
