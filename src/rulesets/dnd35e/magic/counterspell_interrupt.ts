/**
 * @file Reactive off-turn Counterspell interrupt resolution (`on_enemy_spell_cast`).
 * Evaluates hostile spellcasters with an active `'counterspell'` reaction policy,
 * validates Line of Effect & Immediate Action economy, rolls `Spellcraft` (`DC 15 + spell.level`),
 * and expends a counterable spell slot (`resolveCounterspellAttempt`) to fizzle the enemy spell.
 */

import { AUTOPAUSE_REASON_LABELS } from '../../../constants/autopause.constants.ts';
import { addComponent, getComponent, isPlayerEntity } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FighterComponent,
  type PositionComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import {
  EngineMode,
  type EntityId,
  type GameState,
  type PendingReactionDeferredContext,
  type PendingReactionOption
} from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { useImmediateAction } from '../action_economy_reactions.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { hydrateEntityRoundActionBudget, isEntityCurrentlyOnTurn } from '../cartridge/action_budget_hydration.ts';
import { resolveSkillCheck } from '../skills.ts';
import { evaluateSpatialCoverInState } from '../spatial/cover_senses.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { DND35E_RULE_KEY, DND35E_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import type { DnD35ClassSpellbookState } from '../types/dnd35e.types.ts';
import type { DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35SpellDefinition } from '../types/system/spell_system.types.ts';
import { resolveCounterspellAttempt } from './metamagic_dispel.ts';
import { computeClassLevelSlotSummaries, reconcilePreparedSlots } from './spellbook_slots.ts';

/** Base Spellcraft DC required to identify an incoming enemy spell for counterspelling (PHB p. 82 & 170). */
export const SPELLCRAFT_COUNTERSPELL_BASE_DC = 15;

/** Deferred enemy spell payload supplied by `spell_cast_resolver` when an interactive counterspell prompt may pause execution. */
export type DeferredEnemySpellCastContext = Extract<PendingReactionDeferredContext, { readonly kind: 'enemy_spell' }>;

interface SelectedCounterSlot {
  readonly classId: string;
  readonly counterSpellId: string;
  readonly updatedBook: DnD35ClassSpellbookState;
}

function isPlayerOrCompanionReactor(state: Readonly<GameState>, actorId: EntityId): boolean {
  if (isPlayerEntity(state, actorId)) return true;
  const ctrl = getComponent(state, actorId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  return ctrl !== undefined && isPlayerEntity(state, ctrl.controllerEntityId);
}

function findBestCounterspellSlot(
  state: GameState,
  reactorId: EntityId,
  targetSpell: DnD35SpellDefinition,
  hasImprovedCounterspell: boolean,
  sysContent: DnD35SystemContent | undefined,
  preferredCounterSpellId?: string
): SelectedCounterSlot | undefined {
  const reactorDnd = getDnD35EntityData(state, reactorId);
  const spellbooks = reactorDnd.spellbooksByClass ?? {};
  const candidates: Array<SelectedCounterSlot & { readonly priority: number }> = [];

  for (const [classId, rawBook] of Object.entries(spellbooks)) {
    if (rawBook.castingMode === 'prepared') {
      const slots =
        rawBook.preparedSlots && rawBook.preparedSlots.length > 0
          ? [...rawBook.preparedSlots]
          : [
              ...reconcilePreparedSlots(
                rawBook,
                computeClassLevelSlotSummaries(rawBook, reactorDnd, reactorDnd.abilityScores, sysContent),
                sysContent?.spells
              )
            ];

      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i]!;
        if (slot.expended || !slot.preparedSpellId) continue;
        if (preferredCounterSpellId && slot.preparedSpellId !== preferredCounterSpellId) continue;
        const candSpell = sysContent?.spells?.[slot.preparedSpellId];
        const isDispel = candSpell?.effectUnits.some((u) => u.type === 'dispel') === true;
        const ok = resolveCounterspellAttempt(slot.preparedSpellId, targetSpell.id, {
          isUniversalCounterspell: isDispel,
          hasImprovedCounterspell,
          reactorSchool: candSpell?.school,
          targetSchool: targetSpell.school,
          reactorLevel: candSpell?.level ?? slot.spellLevel,
          targetLevel: targetSpell.level
        });
        if (!ok) continue;

        const nextSlots = [...slots];
        nextSlots[i] = { ...slot, expended: true };
        const preparedSpellIds = nextSlots
          .filter((s) => s.preparedSpellId !== undefined && !s.expended)
          .map((s) => s.preparedSpellId!);
        const priority = slot.preparedSpellId === targetSpell.id ? 0 : isDispel ? 1 : 2;
        candidates.push({
          classId,
          counterSpellId: slot.preparedSpellId,
          updatedBook: { ...rawBook, preparedSlots: nextSlots, preparedSpellIds },
          priority
        });
      }
      continue;
    }

    for (const knownId of rawBook.knownSpellIds) {
      if (preferredCounterSpellId && knownId !== preferredCounterSpellId) continue;
      const candSpell = sysContent?.spells?.[knownId];
      const spellLvl = candSpell?.levelByClass[classId] ?? candSpell?.level;
      if (spellLvl === undefined || spellLvl > rawBook.maxCastableSpellLevel) continue;
      const lvlKey = String(spellLvl);
      const used = rawBook.spontaneousSlotsUsedByLevel?.[lvlKey] ?? 0;
      const maxDaily = rawBook.spellsPerDay[lvlKey] ?? 0;
      if (maxDaily <= 0 || used >= maxDaily) continue;

      const isDispel = candSpell?.effectUnits.some((u) => u.type === 'dispel') === true;
      const ok = resolveCounterspellAttempt(knownId, targetSpell.id, {
        isUniversalCounterspell: isDispel,
        hasImprovedCounterspell,
        reactorSchool: candSpell?.school,
        targetSchool: targetSpell.school,
        reactorLevel: spellLvl,
        targetLevel: targetSpell.level
      });
      if (!ok) continue;

      const priority = knownId === targetSpell.id ? 0 : isDispel ? 1 : 2;
      candidates.push({
        classId,
        counterSpellId: knownId,
        updatedBook: {
          ...rawBook,
          spontaneousSlotsUsedByLevel: { ...(rawBook.spontaneousSlotsUsedByLevel ?? {}), [lvlKey]: used + 1 }
        },
        priority
      });
    }
  }

  candidates.sort((a, b) => a.priority - b.priority);
  return candidates[0];
}

function clearCounterspellPreArmed(state: GameState, reactorId: EntityId): GameState {
  const doctrine = getComponent(state, reactorId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const policy = doctrine?.reactionPolicies?.['counterspell'];
  if (!doctrine || !policy || policy.mode !== 'pre_arm_next_roll') return state;
  return addComponent(state, reactorId, {
    ...doctrine,
    reactionPolicies: {
      ...doctrine.reactionPolicies,
      counterspell: { ...policy, preArmed: false }
    }
  });
}

/**
 * Commits a previously prompted or confirmed Counterspell reaction onto `reactorId`,
 * expending the matching slot + off-turn Immediate Action and logging the counterspell.
 */
export function commitCounterspellSlotReaction(params: {
  readonly state: GameState;
  readonly reactorId: EntityId;
  readonly targetSpell: DnD35SpellDefinition;
  readonly preferredCounterSpellId?: string | undefined;
  readonly sysContent: DnD35SystemContent | undefined;
}): { readonly state: GameState; readonly countered: boolean } {
  const { state, reactorId, targetSpell, sysContent } = params;
  const reactorDag = evaluateDnD35eEntityDAG(state, reactorId);
  if (!reactorDag) return { state, countered: false };

  const activeBudget = reactorDag.dndData.actionBudget ?? hydrateEntityRoundActionBudget(state, reactorId);
  const immRes = useImmediateAction(activeBudget, isEntityCurrentlyOnTurn(state, reactorId));
  if (!immRes.allowed && state.engineMode === EngineMode.TurnBased) return { state, countered: false };

  const hasImproved =
    reactorDag.selfTags.includes(DND35E_TRAIT_TAG.ImprovedCounterspell) ||
    (reactorDag.ruleOverrides?.some(
      (r) => r.ruleKey === DND35E_RULE_KEY.CounterspellSameSchoolHigherLevel && r.value === true
    ) ??
      false);
  const selectedSlot = findBestCounterspellSlot(
    state,
    reactorId,
    targetSpell,
    hasImproved,
    sysContent,
    params.preferredCounterSpellId
  );
  if (!selectedSlot) return { state, countered: false };

  const rawCandDnd = getDnD35EntityData(state, reactorId);
  let nextState = setDnD35EntityData(state, reactorId, {
    ...rawCandDnd,
    spellbooksByClass: {
      ...(rawCandDnd.spellbooksByClass ?? {}),
      [selectedSlot.classId]: selectedSlot.updatedBook
    },
    actionBudget: immRes.allowed ? immRes.budget : activeBudget
  });
  nextState = clearCounterspellPreArmed(nextState, reactorId);

  const reactorName = resolveEntityDisplayName(nextState, reactorId, 'Spellcaster');
  const counterSpellName = sysContent?.spells?.[selectedSlot.counterSpellId]?.name ?? selectedSlot.counterSpellId;
  nextState = addMessage(
    nextState,
    `${reactorName} counterspells ${targetSpell.name} with ${counterSpellName}!`,
    MessageLogCategory.CombatMiss
  );
  return { state: nextState, countered: true };
}

/**
 * Scans hostile actors with an armed `'on_enemy_spell_cast'` counterspell reaction policy
 * and attempts a reactive Immediate Action counterspell against `casterId`'s spell.
 */
export function evaluateReactiveCounterspellInterrupt(
  state: GameState,
  casterId: EntityId,
  casterPos: PositionComponent,
  spell: DnD35SpellDefinition,
  sysContent: DnD35SystemContent | undefined,
  forcedSpellcraftRoll?: number,
  deferredCastContext?: DeferredEnemySpellCastContext
): {
  readonly state: GameState;
  readonly countered: boolean;
  readonly deferred?: boolean | undefined;
  readonly reactorId?: EntityId | undefined;
} {
  const isWallAt = (x: number, y: number): boolean => {
    if (!isInMapBounds(state.map, x, y)) return true;
    return !(getTileDefAt(state, x, y)?.transparent ?? false);
  };

  for (const candId of state.entities) {
    if (candId === casterId) continue;
    const fighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
    const candPos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
    if (!fighter || fighter.hp <= 0 || !candPos || !isHostile(state, casterId, candId)) continue;

    const doctrine = getComponent(state, candId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const policy = doctrine?.reactionPolicies?.['counterspell'];
    if (!policy?.enabled || policy.trigger !== 'on_enemy_spell_cast') continue;
    const mode = policy.mode ?? 'auto_trigger';
    if (mode === 'pre_arm_next_roll' && policy.preArmed !== true) continue;

    if (evaluateSpatialCoverInState(state, candPos, casterPos, { isWallAt, attackerId: candId }).blocksLineOfEffect) {
      continue;
    }

    const candDag = evaluateDnD35eEntityDAG(state, candId);
    if (!candDag) continue;
    const activeBudget = candDag.dndData.actionBudget ?? hydrateEntityRoundActionBudget(state, candId);
    const immRes = useImmediateAction(activeBudget, isEntityCurrentlyOnTurn(state, candId));
    if (!immRes.allowed && state.engineMode === EngineMode.TurnBased) continue;

    const hasImproved =
      candDag.selfTags.includes(DND35E_TRAIT_TAG.ImprovedCounterspell) ||
      (candDag.ruleOverrides?.some(
        (r) => r.ruleKey === DND35E_RULE_KEY.CounterspellSameSchoolHigherLevel && r.value === true
      ) ??
        false);
    const selectedSlot = findBestCounterspellSlot(state, candId, spell, hasImproved, sysContent);
    if (!selectedSlot) continue;

    const spellcraftDc = SPELLCRAFT_COUNTERSPELL_BASE_DC + spell.level;
    const spellcraftDef = sysContent?.skills?.['spellcraft'];
    const resolvedSpellcraft = candDag.resolvedSkills['spellcraft'];
    const rawRanks = resolvedSpellcraft?.rawRanks ?? candDag.dndData.skillRanks['spellcraft'] ?? 0;
    const intMod = resolvedSpellcraft?.keyAbilityModifier ?? candDag.dagResult.effectiveAbilityModifiers.int;

    const checkSucceeded = spellcraftDef
      ? resolveSkillCheck({
          definition: {
            skillId: spellcraftDef.id,
            keyAbility: resolvedSpellcraft?.keyAbility ?? spellcraftDef.keyAbility,
            trainedOnly: spellcraftDef.trainedOnly,
            acpMultiplier: spellcraftDef.acpMultiplier,
            synergyFromSkills: spellcraftDef.synergyFromSkills,
            take10Allowed: spellcraftDef.take10Allowed,
            take20Allowed: spellcraftDef.take20Allowed
          },
          rawRanks: resolvedSpellcraft?.effectiveRanks ?? rawRanks,
          allSkillRanks: candDag.dndData.skillRanks,
          keyAbilityModifier: intMod,
          armorCheckPenalty: candDag.armorCheckPenalty,
          modifiers: resolvedSpellcraft?.modifierBreakdown.activeModifiers ?? [],
          dc: spellcraftDc,
          ...(forcedSpellcraftRoll !== undefined ? { forcedNaturalRoll: forcedSpellcraftRoll } : {})
        }).success
      : (resolvedSpellcraft?.trained ?? rawRanks >= 1) &&
        (forcedSpellcraftRoll ?? 10) + (resolvedSpellcraft?.totalModifier ?? rawRanks + intMod) >= spellcraftDc;

    if (!checkSucceeded) continue;

    const reactorName = resolveEntityDisplayName(state, candId, 'Spellcaster');
    const casterName = resolveEntityDisplayName(state, casterId, 'Enemy Caster');
    const counterSpellName = sysContent?.spells?.[selectedSlot.counterSpellId]?.name ?? selectedSlot.counterSpellId;

    if (
      mode === 'auto_pause_prompt' &&
      deferredCastContext !== undefined &&
      isPlayerOrCompanionReactor(state, candId) &&
      state.pendingReactionPrompt === undefined
    ) {
      const option: PendingReactionOption = {
        optionId: `counterspell:${candId}:${selectedSlot.counterSpellId}`,
        reactionKey: 'counterspell',
        label: `Counterspell with ${counterSpellName}`,
        detail: `Immediate Action — Expend ${counterSpellName} to counter ${casterName}'s ${spell.name}`,
        actionCost: 'immediate',
        kind: 'counterspell',
        reactorId: candId,
        spellId: selectedSlot.counterSpellId,
        classId: selectedSlot.classId
      };
      const pausedState = addMessage(
        {
          ...state,
          rtwpState: { ...state.rtwpState, paused: true },
          pendingReactionPrompt: {
            promptId: `react_${state.globalTurn}_${state.messages.length}`,
            reactorId: candId,
            trigger: 'on_enemy_spell_cast',
            title: `Counterspell Opportunity (${reactorName})`,
            summary: `${casterName} is casting ${spell.name}! Counterspell with ${counterSpellName}?`,
            options: [option],
            deferredContext: deferredCastContext
          }
        },
        `[Auto-Pause] ${AUTOPAUSE_REASON_LABELS.reaction_opportunity}: Counterspell ${spell.name}?`,
        MessageLogCategory.System
      );
      return { state: pausedState, countered: false, deferred: true, reactorId: candId };
    }

    const commitRes = commitCounterspellSlotReaction({
      state,
      reactorId: candId,
      targetSpell: spell,
      preferredCounterSpellId: selectedSlot.counterSpellId,
      sysContent
    });
    if (commitRes.countered) {
      return { state: commitRes.state, countered: true, reactorId: candId };
    }
  }

  return { state, countered: false };
}
