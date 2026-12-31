/**
 * @file Reactive off-turn Counterspell interrupt resolution (`on_enemy_spell_cast`).
 * Evaluates hostile spellcasters with an active `'counterspell'` reaction policy,
 * validates Line of Effect & Immediate Action economy, rolls `Spellcraft` (`DC 15 + spell.level`),
 * and expends a counterable spell slot (`resolveCounterspellAttempt`) to fizzle the enemy spell.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import {
  clearPreArmedReactionPolicy,
  isPlayerOrCompanionReactor,
  raisePendingReactionPrompt,
  resolveReactionPolicyMode
} from '../../../systems/combat/reaction_prompt.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import { type EntityId, type GameState, type PendingReactionDeferredContext } from '../../../types/game-state.types.ts';
import {
  buildDnD35DeferredContext,
  buildDnD35ReactionOption,
  type DnD35PendingReactionDeferredPayload
} from '../types/dnd35e_reaction.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { validateImmediateOrSwiftAction } from '../combat/reaction_orchestrator.ts';
import { resolveSkillCheck } from '../skills.ts';
import { evaluateSpatialCoverInState } from '../spatial/cover_senses.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { DND35E_RULE_KEY, DND35E_STAT_TARGET, DND35E_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import type { DnD35ClassSpellbookState } from '../types/dnd35e.types.ts';
import type { DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35SpellDefinition } from '../types/system/spell_system.types.ts';
import { resolveCounterspellAttempt } from './metamagic_dispel.ts';
import { computeClassLevelSlotSummaries, reconcilePreparedSlots } from './spellbook_slots.ts';

/** Base Spellcraft DC required to identify an incoming enemy spell for counterspelling (PHB p. 82 & 170). */
export const SPELLCRAFT_COUNTERSPELL_BASE_DC = 15;

const INNATE_COUNTERSPELL_POOL_ID = 'innate_counterspell';
const CAPTURE_MAGICS_SHADOW_SOURCE_PATH = 'status:capture_magics_shadow';
const CAPTURE_MAGICS_SHADOW_STATUS_ID = 'capture_magics_shadow_buff';
const CAPTURE_MAGICS_SHADOW_DURATION_ROUNDS = 2;
const SHADOWS_PERSISTENCE_STATUS_PREFIX = 'shadows_persistence:';
const SHADOWS_PERSISTENCE_DURATION_ROUNDS = 10;

/**
 * Canonical SPOC applying *Capture Magic's Shadow* (`dispel_capture_cl_bonus`) and
 * *Shadow's Persistence* (`counterspell_grant_spell_immunity`) rewards after a successful
 * counterspell or dispel. Revokes prior `status:capture_magics_shadow` modifiers before
 * applying the refreshed CL bonus so repeated triggers replace cleanly instead of stacking.
 */
export function applyCaptureAndPersistenceRewards(params: {
  readonly state: GameState;
  readonly actorId: EntityId;
  readonly capturedSpellIds: ReadonlyArray<string>;
  readonly maxCapturedSpellLevel: number;
  readonly capturedDisplayName?: string | undefined;
  readonly ruleOverrides: ReadonlyArray<{ readonly ruleKey: string; readonly value: unknown }> | undefined;
}): GameState {
  const { actorId, capturedSpellIds, maxCapturedSpellLevel, capturedDisplayName, ruleOverrides } = params;
  let nextState = params.state;
  const hasCaptureCl =
    ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.DispelCaptureClBonus && r.value === true) ?? false;
  if (hasCaptureCl) {
    const bonusCl = Math.max(1, Math.floor(maxCapturedSpellLevel / 2));
    const latestDnd = getDnD35EntityData(nextState, actorId);
    const cleanedMods = revokeModifiersByPathPrefix(latestDnd.statModifiers ?? [], CAPTURE_MAGICS_SHADOW_SOURCE_PATH);
    nextState = setDnD35EntityData(nextState, actorId, {
      ...latestDnd,
      statModifiers: [
        ...cleanedMods,
        {
          targetStat: DND35E_STAT_TARGET.CasterLevel,
          value: bonusCl,
          bonusType: 'untyped',
          sourceId: 'capture_magics_shadow',
          sourcePath: CAPTURE_MAGICS_SHADOW_SOURCE_PATH
        }
      ]
    });
    nextState = applyStatusEffect(
      nextState,
      actorId,
      CAPTURE_MAGICS_SHADOW_STATUS_ID,
      CAPTURE_MAGICS_SHADOW_DURATION_ROUNDS,
      actorId,
      undefined,
      {
        displayName: "Capture Magic's Shadow",
        sourcePath: CAPTURE_MAGICS_SHADOW_SOURCE_PATH,
        replaceExisting: true,
        polarity: 'buff'
      }
    );
  }
  const hasPersistence =
    ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.CounterspellGrantSpellImmunity && r.value === true) ??
    false;
  if (hasPersistence && capturedSpellIds.length > 0) {
    const primaryId = capturedSpellIds[0]!;
    nextState = applyStatusEffect(
      nextState,
      actorId,
      `${SHADOWS_PERSISTENCE_STATUS_PREFIX}${primaryId}`,
      SHADOWS_PERSISTENCE_DURATION_ROUNDS,
      actorId,
      undefined,
      {
        displayName: capturedDisplayName ? `Shadow's Persistence (${capturedDisplayName})` : "Shadow's Persistence",
        sourcePath: `status:${SHADOWS_PERSISTENCE_STATUS_PREFIX}${primaryId}`,
        replaceExisting: true,
        polarity: 'buff',
        immuneCapabilityIds: [...capturedSpellIds]
      }
    );
  }
  return nextState;
}

/** Deferred enemy spell payload supplied by `spell_cast_resolver` when an interactive counterspell prompt may pause execution. */
export type DeferredEnemySpellCastContext = Extract<
  DnD35PendingReactionDeferredPayload,
  { readonly kind: 'enemy_spell' }
>;

interface SelectedCounterSlot {
  readonly classId: string;
  readonly counterSpellId: string;
  readonly updatedBook: DnD35ClassSpellbookState;
  readonly usedInnateCounterspell?: boolean | undefined;
}

function hasInnateCounterspellAvailable(state: GameState, reactorId: EntityId, hasRule: boolean): boolean {
  if (!hasRule) return false;
  const pools = getComponent(state, reactorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  return (pools?.pools?.[INNATE_COUNTERSPELL_POOL_ID]?.current ?? 0) > 0;
}

function restoreHalfLevelSpellSlot(book: DnD35ClassSpellbookState, targetSpellLevel: number): DnD35ClassSpellbookState {
  const restoreLvl = Math.max(1, Math.floor(targetSpellLevel / 2));
  if (book.castingMode === 'prepared' && book.preparedSlots && book.preparedSlots.length > 0) {
    const idx = book.preparedSlots.findIndex((s) => s.expended && s.spellLevel <= restoreLvl);
    if (idx < 0) return book;
    const nextSlots = [...book.preparedSlots];
    const slot = nextSlots[idx]!;
    nextSlots[idx] = { ...slot, expended: false };
    const preparedSpellIds = nextSlots
      .filter((s) => s.preparedSpellId !== undefined && !s.expended)
      .map((s) => s.preparedSpellId!);
    return { ...book, preparedSlots: nextSlots, preparedSpellIds };
  }
  const lvlKey = String(restoreLvl);
  const used = book.spontaneousSlotsUsedByLevel?.[lvlKey] ?? 0;
  if (used <= 0) return book;
  return {
    ...book,
    spontaneousSlotsUsedByLevel: {
      ...(book.spontaneousSlotsUsedByLevel ?? {}),
      [lvlKey]: used - 1
    }
  };
}

function findBestCounterspellSlot(
  state: GameState,
  reactorId: EntityId,
  targetSpell: DnD35SpellDefinition,
  hasImprovedCounterspell: boolean,
  sysContent: DnD35SystemContent | undefined,
  preferredCounterSpellId?: string,
  allowAnyEqualOrHigherSlot = false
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
        const standardOk = resolveCounterspellAttempt(slot.preparedSpellId, targetSpell.id, {
          isUniversalCounterspell: isDispel,
          hasImprovedCounterspell,
          reactorSchool: candSpell?.school,
          targetSchool: targetSpell.school,
          reactorLevel: candSpell?.level ?? slot.spellLevel,
          targetLevel: targetSpell.level
        });
        const innateOk = !standardOk && allowAnyEqualOrHigherSlot && slot.spellLevel >= targetSpell.level;
        if (!standardOk && !innateOk) continue;

        const nextSlots = [...slots];
        nextSlots[i] = { ...slot, expended: true };
        const preparedSpellIds = nextSlots
          .filter((s) => s.preparedSpellId !== undefined && !s.expended)
          .map((s) => s.preparedSpellId!);
        const priority = slot.preparedSpellId === targetSpell.id ? 0 : isDispel ? 1 : standardOk ? 2 : 3;
        candidates.push({
          classId,
          counterSpellId: slot.preparedSpellId,
          updatedBook: { ...rawBook, preparedSlots: nextSlots, preparedSpellIds },
          ...(innateOk ? { usedInnateCounterspell: true } : {}),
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
      const standardOk = resolveCounterspellAttempt(knownId, targetSpell.id, {
        isUniversalCounterspell: isDispel,
        hasImprovedCounterspell,
        reactorSchool: candSpell?.school,
        targetSchool: targetSpell.school,
        reactorLevel: spellLvl,
        targetLevel: targetSpell.level
      });
      const innateOk = !standardOk && allowAnyEqualOrHigherSlot && spellLvl >= targetSpell.level;
      if (!standardOk && !innateOk) continue;

      const priority = knownId === targetSpell.id ? 0 : isDispel ? 1 : standardOk ? 2 : 3;
      candidates.push({
        classId,
        counterSpellId: knownId,
        updatedBook: {
          ...rawBook,
          spontaneousSlotsUsedByLevel: { ...(rawBook.spontaneousSlotsUsedByLevel ?? {}), [lvlKey]: used + 1 }
        },
        ...(innateOk ? { usedInnateCounterspell: true } : {}),
        priority
      });
    }
  }

  candidates.sort((a, b) => a.priority - b.priority);
  return candidates[0];
}

function clearCounterspellPreArmed(state: GameState, reactorId: EntityId): GameState {
  return clearPreArmedReactionPolicy(state, reactorId, 'counterspell');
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

  const immCheck = validateImmediateOrSwiftAction(state, reactorId, 'immediate', {
    enforceMode: 'turn_based_only'
  });
  if (!immCheck.allowed) return { state, countered: false };

  const hasImproved =
    reactorDag.selfTags.includes(DND35E_TRAIT_TAG.ImprovedCounterspell) ||
    (reactorDag.ruleOverrides?.some(
      (r) => r.ruleKey === DND35E_RULE_KEY.CounterspellSameSchoolHigherLevel && r.value === true
    ) ??
      false);
  const hasInnateRule =
    reactorDag.ruleOverrides?.some(
      (r) => r.ruleKey === DND35E_RULE_KEY.InnateCounterspellAnySlot && r.value === true
    ) ?? false;
  const allowAnySlot = hasInnateCounterspellAvailable(state, reactorId, hasInnateRule);
  const selectedSlot = findBestCounterspellSlot(
    state,
    reactorId,
    targetSpell,
    hasImproved,
    sysContent,
    params.preferredCounterSpellId,
    allowAnySlot
  );
  if (!selectedSlot) return { state, countered: false };

  const hasRetain =
    reactorDag.ruleOverrides?.some(
      (r) => r.ruleKey === DND35E_RULE_KEY.CounterspellRetainHalfSlot && r.value === true
    ) ?? false;
  const finalBook =
    hasRetain && selectedSlot.usedInnateCounterspell === true
      ? restoreHalfLevelSpellSlot(selectedSlot.updatedBook, targetSpell.level)
      : selectedSlot.updatedBook;

  const rawCandDnd = getDnD35EntityData(state, reactorId);
  let nextState = setDnD35EntityData(state, reactorId, {
    ...rawCandDnd,
    spellbooksByClass: {
      ...(rawCandDnd.spellbooksByClass ?? {}),
      [selectedSlot.classId]: finalBook
    },
    ...(immCheck.nextBudget !== undefined ? { actionBudget: immCheck.nextBudget } : {})
  });
  if (selectedSlot.usedInnateCounterspell === true) {
    nextState = consumeResourcePool(nextState, reactorId, INNATE_COUNTERSPELL_POOL_ID, 1).state;
  }
  nextState = applyCaptureAndPersistenceRewards({
    state: nextState,
    actorId: reactorId,
    capturedSpellIds: [targetSpell.id],
    maxCapturedSpellLevel: targetSpell.level,
    capturedDisplayName: targetSpell.name,
    ruleOverrides: reactorDag.ruleOverrides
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
    const { eligible, mode } = resolveReactionPolicyMode(policy, 'auto_trigger');
    if (!eligible) continue;

    if (evaluateSpatialCoverInState(state, candPos, casterPos, { isWallAt, attackerId: candId }).blocksLineOfEffect) {
      continue;
    }

    const candDag = evaluateDnD35eEntityDAG(state, candId);
    if (!candDag) continue;
    const immCheck = validateImmediateOrSwiftAction(state, candId, 'immediate', {
      enforceMode: 'turn_based_only'
    });
    if (!immCheck.allowed) continue;

    const hasImproved =
      candDag.selfTags.includes(DND35E_TRAIT_TAG.ImprovedCounterspell) ||
      (candDag.ruleOverrides?.some(
        (r) => r.ruleKey === DND35E_RULE_KEY.CounterspellSameSchoolHigherLevel && r.value === true
      ) ??
        false);
    const hasInnateRule =
      candDag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.InnateCounterspellAnySlot && r.value === true) ??
      false;
    const selectedSlot = findBestCounterspellSlot(
      state,
      candId,
      spell,
      hasImproved,
      sysContent,
      undefined,
      hasInnateCounterspellAvailable(state, candId, hasInnateRule)
    );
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
      const option = buildDnD35ReactionOption(
        {
          optionId: `counterspell:${candId}:${selectedSlot.counterSpellId}`,
          reactionKey: 'counterspell',
          label: `Counterspell with ${counterSpellName}`,
          detail: `Immediate Action — Expend ${counterSpellName} to counter ${casterName}'s ${spell.name}`,
          actionCost: 'immediate',
          reactorId: candId
        },
        {
          kind: 'counterspell',
          spellId: selectedSlot.counterSpellId,
          classId: selectedSlot.classId
        }
      );
      const wrappedDeferred: PendingReactionDeferredContext = buildDnD35DeferredContext(deferredCastContext);
      const pausedState = raisePendingReactionPrompt(state, {
        reactorId: candId,
        trigger: 'on_enemy_spell_cast',
        title: `Counterspell Opportunity (${reactorName})`,
        summary: `${casterName} is casting ${spell.name}! Counterspell with ${counterSpellName}?`,
        options: [option],
        deferredContext: wrappedDeferred,
        logDetail: `Counterspell ${spell.name}?`
      });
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
