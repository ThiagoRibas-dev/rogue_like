/**
 * @file Canonical SRD Spell Turning Pool SPOC (`PHB p. 282`, `evaluateSpellTurningInterception`).
 * Handles full reflection, proportional partial turning, pool depletion/expiry, modal stance gating
 * (e.g. *Holy Star* Spell Turning Mode), and Turning-vs-Turning Resonance Field resolution.
 */

import { addComponent, getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  ComponentType,
  type ActiveStatusEffect,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { evaluateDiceExpression, rollSingleDie } from '../math/dice.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35SpellDefinition } from '../types/system/spell_system.types.ts';

const PERCENTILE_SIDES = 100;
const RESONANCE_DRAIN_MAX = 70;
const RESONANCE_AFFECTS_BOTH_MAX = 80;
const RESONANCE_CANCEL_FIELDS_MAX = 97;

/** Resonance table result when both caster and target have active spell-turning effects. */
export type SpellTurningResonanceResult = 'drained' | 'affects_both' | 'fields_canceled' | 'rift_negated';

/** Result of evaluating SRD spell turning interception against a spell target. */
export interface SpellTurningOutcome {
  readonly state: GameState;
  readonly outcome: 'none' | 'reflected_full' | 'partial_turn' | 'resonance_field';
  readonly newTargetId: EntityId;
  readonly partialFailureChancePercent?: number | undefined;
  readonly resonanceResult?: SpellTurningResonanceResult | undefined;
  readonly levelsConsumed: number;
}

/**
 * Rolls the initial spell-level pool for a `spell_turning_pool` effect unit (e.g. `"1d4+6"` -> `7..10`).
 *
 * @param turnLevelsDice Dice notation for total spell levels absorbable/reflected.
 * @returns Initial positive pool of spell levels.
 */
export function initializeSpellTurningPool(turnLevelsDice: string): number {
  return Math.max(1, evaluateDiceExpression(turnLevelsDice).total);
}

function isSpellEligibleForTurning(spell: DnD35SpellDefinition): boolean {
  if (spell.range === 'personal' || spell.range === 'touch') return false;
  if (spell.aoeShape !== 'single') return false;
  if (spell.targeting?.mode === 'ray') return false;
  return true;
}

function findActiveTurningEffect(state: GameState, entityId: EntityId): ActiveStatusEffect | undefined {
  const statusComp = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statusComp) return undefined;

  for (const eff of statusComp.activeEffects) {
    if (eff.duration <= 0 && eff.isPermanent !== true) continue;
    if ((eff.remainingTurnLevels ?? 0) <= 0) continue;
    if (eff.modalRequiredStanceTag !== undefined) {
      const dag = evaluateDnD35eEntityDAG(state, entityId);
      if (!dag?.selfTags.includes(eff.modalRequiredStanceTag)) {
        continue;
      }
    }
    return eff;
  }
  return undefined;
}

function consumeOrExpireTurningEffect(
  state: GameState,
  entityId: EntityId,
  effectId: string,
  levelsToDeduct: number,
  forceExpire = false
): GameState {
  const statusComp = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statusComp) return state;

  const idx = statusComp.activeEffects.findIndex((e) => e.effectId === effectId);
  if (idx < 0) return state;
  const eff = statusComp.activeEffects[idx]!;
  const prevLevels = eff.remainingTurnLevels ?? 0;
  const nextLevels = forceExpire ? 0 : Math.max(0, prevLevels - levelsToDeduct);
  const shouldExpire = forceExpire || (nextLevels <= 0 && eff.expireTurningWhenDepleted === true);

  let nextState = state;
  if (shouldExpire) {
    const remaining = statusComp.activeEffects.filter((_, i) => i !== idx);
    nextState =
      remaining.length === 0
        ? removeComponent(nextState, entityId, ComponentType.StatusEffects)
        : addComponent(nextState, entityId, { ...statusComp, activeEffects: remaining });
    if (eff.sourcePath) {
      const dndData = getDnD35EntityData(nextState, entityId);
      const cleaned = revokeModifiersByPathPrefix(dndData.statModifiers ?? [], eff.sourcePath);
      if (cleaned.length !== (dndData.statModifiers ?? []).length) {
        nextState = setDnD35EntityData(nextState, entityId, { ...dndData, statModifiers: cleaned });
      }
    }
    return nextState;
  }

  const nextEffects = statusComp.activeEffects.map((entry, i) =>
    i === idx ? { ...entry, remainingTurnLevels: nextLevels } : entry
  );
  return addComponent(nextState, entityId, { ...statusComp, activeEffects: nextEffects });
}

/**
 * Evaluates SRD *Spell Turning* (`PHB p. 282`) interception when `casterId` casts a targeted,
 * non-touch single-target spell at `targetId`.
 *
 * @param params Caster, target, spell definition, effective spell level, and optional deterministic percentile override.
 * @returns `SpellTurningOutcome` describing reflection, partial turning, or turning resonance.
 */
export function evaluateSpellTurningInterception(params: {
  readonly state: GameState;
  readonly casterId: EntityId;
  readonly targetId: EntityId;
  readonly spell: DnD35SpellDefinition;
  readonly effectiveSpellLevel: number;
  readonly forcedResonanceRoll?: number | undefined;
}): SpellTurningOutcome {
  const { state, casterId, targetId, spell, forcedResonanceRoll } = params;
  const spellLevel = Math.max(1, params.effectiveSpellLevel);

  if (casterId === targetId || !isSpellEligibleForTurning(spell)) {
    return { state, outcome: 'none', newTargetId: targetId, levelsConsumed: 0 };
  }

  const targetTurning = findActiveTurningEffect(state, targetId);
  if (!targetTurning) {
    return { state, outcome: 'none', newTargetId: targetId, levelsConsumed: 0 };
  }

  let runningState = state;
  const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
  const casterName = resolveEntityDisplayName(runningState, casterId, 'Caster');
  const turningLabel = targetTurning.displayName ?? 'Spell Turning';

  // Turning vs. Turning Resonance (SRD PHB p. 282)
  const casterTurning = findActiveTurningEffect(runningState, casterId);
  if (casterTurning) {
    const roll =
      forcedResonanceRoll !== undefined
        ? Math.max(1, Math.min(PERCENTILE_SIDES, Math.floor(forcedResonanceRoll)))
        : rollSingleDie(PERCENTILE_SIDES);

    if (roll <= RESONANCE_DRAIN_MAX) {
      runningState = addMessage(
        runningState,
        `[Spell Turning Resonance ${roll}%] Opposing turning fields drain ${spell.name} without effect!`,
        MessageLogCategory.CombatMiss
      );
      return {
        state: runningState,
        outcome: 'resonance_field',
        newTargetId: targetId,
        resonanceResult: 'drained',
        levelsConsumed: 0
      };
    }

    if (roll <= RESONANCE_AFFECTS_BOTH_MAX) {
      runningState = addMessage(
        runningState,
        `[Spell Turning Resonance ${roll}%] Turning fields strike both ${targetName} and ${casterName} equally!`,
        MessageLogCategory.CombatHit
      );
      return {
        state: runningState,
        outcome: 'resonance_field',
        newTargetId: targetId,
        resonanceResult: 'affects_both',
        levelsConsumed: 0
      };
    }

    if (roll <= RESONANCE_CANCEL_FIELDS_MAX) {
      runningState = consumeOrExpireTurningEffect(runningState, targetId, targetTurning.effectId, 0, true);
      runningState = consumeOrExpireTurningEffect(runningState, casterId, casterTurning.effectId, 0, true);
      runningState = addMessage(
        runningState,
        `[Spell Turning Resonance ${roll}%] Both spell turning fields collapse; ${spell.name} strikes ${targetName}!`,
        MessageLogCategory.CombatHit
      );
      return {
        state: runningState,
        outcome: 'resonance_field',
        newTargetId: targetId,
        resonanceResult: 'fields_canceled',
        levelsConsumed: targetTurning.remainingTurnLevels ?? 0
      };
    }

    runningState = consumeOrExpireTurningEffect(runningState, targetId, targetTurning.effectId, 0, true);
    runningState = consumeOrExpireTurningEffect(runningState, casterId, casterTurning.effectId, 0, true);
    runningState = addMessage(
      runningState,
      `[Spell Turning Resonance ${roll}%] A planar rift swallows ${spell.name} and shatters both turning fields!`,
      MessageLogCategory.CombatMiss
    );
    return {
      state: runningState,
      outcome: 'resonance_field',
      newTargetId: targetId,
      resonanceResult: 'rift_negated',
      levelsConsumed: targetTurning.remainingTurnLevels ?? 0
    };
  }

  const remaining = targetTurning.remainingTurnLevels ?? 0;
  if (remaining >= spellLevel) {
    runningState = consumeOrExpireTurningEffect(runningState, targetId, targetTurning.effectId, spellLevel);
    runningState = addMessage(
      runningState,
      `${targetName}'s ${turningLabel} reflects ${spell.name} (${spellLevel} levels) back at ${casterName}!`,
      MessageLogCategory.CombatHit
    );
    return {
      state: runningState,
      outcome: 'reflected_full',
      newTargetId: casterId,
      levelsConsumed: spellLevel
    };
  }

  // Partial Turn: proportional chance remaining / spellLevel
  const deflectChancePercent = Math.floor((remaining / spellLevel) * PERCENTILE_SIDES);
  const partialFailureChancePercent = PERCENTILE_SIDES - deflectChancePercent;
  const roll =
    forcedResonanceRoll !== undefined
      ? Math.max(1, Math.min(PERCENTILE_SIDES, Math.floor(forcedResonanceRoll)))
      : rollSingleDie(PERCENTILE_SIDES);
  runningState = consumeOrExpireTurningEffect(runningState, targetId, targetTurning.effectId, remaining, false);

  if (roll <= deflectChancePercent) {
    runningState = addMessage(
      runningState,
      `${targetName}'s ${turningLabel} partially turns ${spell.name} (${deflectChancePercent}% chance, rolled ${roll}%) back at ${casterName}!`,
      MessageLogCategory.CombatHit
    );
    return {
      state: runningState,
      outcome: 'partial_turn',
      newTargetId: casterId,
      partialFailureChancePercent,
      levelsConsumed: remaining
    };
  }

  runningState = addMessage(
    runningState,
    `${targetName}'s ${turningLabel} fails to fully deflect ${spell.name} (${deflectChancePercent}% chance, rolled ${roll}%).`,
    MessageLogCategory.CombatMiss
  );
  return {
    state: runningState,
    outcome: 'none',
    newTargetId: targetId,
    partialFailureChancePercent,
    levelsConsumed: remaining
  };
}
