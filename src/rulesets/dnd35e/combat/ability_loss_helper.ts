import { addComponent, getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import {
  collectSuspendedStatusSets,
  isStatusEffectSuspended
} from '../../../systems/status/status_condition_semantics.ts';
import { ComponentType, type StatusEffectsComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { applyAbilityScoreLoss, computeEffectiveAbilityScore, evaluateAbilityCollapseState } from '../abilities.ts';
import { syncDnD35eVitalityAfterHpChange } from '../cartridge/dnd35e_downed_state.ts';
import { isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { AbilityCollapseState, AbilityId, AbilityScoresRecord } from '../types/stats.types.ts';
import type { DnD35ConditionId } from '../types/system/base_system.types.ts';
import type { DnD35ConditionDefinition } from '../types/system/effect_system.types.ts';
import { applyConditionWithEscalation } from './condition_registry.ts';

/** Single ability damage or drain delta applied to an actor. */
export interface DnD35AbilityLossDelta {
  readonly ability: AbilityId;
  readonly kind: 'damage' | 'drain';
  readonly amount: number;
  readonly minimumScore?: number | undefined;
}

/** Result of applying one or more ability score damage/drain deltas to an actor. */
export interface DnD35AbilityLossResult {
  readonly state: GameState;
  readonly applied: ReadonlyArray<{
    readonly ability: AbilityId;
    readonly kind: 'damage' | 'drain';
    readonly amount: number;
  }>;
  readonly collapseState: AbilityCollapseState;
}

/**
 * Canonical SPOC for applying D&D 3.5e ability damage and ability drain (`abilities.ts`),
 * evaluating 0-score collapse states (`paralyzed` / `unconscious` / `dead`), and syncing
 * downed/vitality components and `ComponentType.Death`.
 *
 * @param state Current immutable GameState.
 * @param targetId Target actor EntityId.
 * @param deltas One or more ability damage/drain deltas to apply.
 * @param options Optional killer EntityId and condition effect definitions.
 * @returns Updated GameState, applied deltas, and resulting AbilityCollapseState.
 */
export function applyDnD35eAbilityLossToActor(
  state: GameState,
  targetId: EntityId,
  deltas: ReadonlyArray<DnD35AbilityLossDelta>,
  options?: {
    readonly killerId?: EntityId | undefined;
    readonly conditionEffects?: Readonly<Record<string, DnD35ConditionDefinition>> | undefined;
  }
): DnD35AbilityLossResult {
  if (deltas.length === 0) {
    return { state, applied: [], collapseState: 'normal' };
  }

  let runningState = state;
  const targetDnd = getDnD35EntityData(runningState, targetId);
  let nextAbilities: AbilityScoresRecord = { ...targetDnd.abilityScores };
  const applied: Array<{ readonly ability: AbilityId; readonly kind: 'damage' | 'drain'; readonly amount: number }> =
    [];

  const statusComp = getComponent(runningState, targetId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  let nextActiveEffects = statusComp ? [...statusComp.activeEffects] : undefined;
  const suspendedSets = nextActiveEffects ? collectSuspendedStatusSets(nextActiveEffects) : undefined;
  const inAntimagic = nextActiveEffects ? isEntityInAntimagicZone(runningState, targetId) : false;
  const sysContent = nextActiveEffects ? getDnD35SystemContent(runningState.campaign) : null;
  const depletedSourcePaths: string[] = [];
  let absModified = false;

  for (const delta of deltas) {
    if (delta.amount <= 0) continue;
    const curScore = nextAbilities[delta.ability];
    if (!curScore || curScore.base === null) continue;

    let actualAmount = delta.amount;
    if (delta.minimumScore !== undefined) {
      const currentEff = computeEffectiveAbilityScore(curScore) ?? curScore.base;
      const allowedMaxLoss = Math.max(0, currentEff - delta.minimumScore);
      actualAmount = Math.min(actualAmount, allowedMaxLoss);
    }
    if (delta.kind === 'damage' && actualAmount > 0 && nextActiveEffects) {
      const updatedEffects: typeof nextActiveEffects = [];
      for (const eff of nextActiveEffects) {
        const pool = eff.abilityDamageAbsorptionRemaining;
        const isExpired = eff.duration <= 0 && eff.isPermanent !== true;
        const statusDef = runningState.campaign.status[eff.baseStatusId ?? eff.effectId];
        const isSuspended = suspendedSets !== undefined && isStatusEffectSuspended(eff, statusDef, suspendedSets);
        const spellId = eff.effectId.startsWith('spell:') ? eff.effectId.slice('spell:'.length) : eff.effectId;
        const spellDef = sysContent?.spells?.[spellId];
        const isSuppressedByAmf =
          inAntimagic &&
          (spellDef !== undefined ? spellDef.classification !== 'ex' : eff.sourcePath?.startsWith('spell:') === true);
        const matchesAbility =
          !isExpired &&
          !isSuspended &&
          !isSuppressedByAmf &&
          pool !== undefined &&
          pool.remaining > 0 &&
          (!pool.abilities || pool.abilities.length === 0 || pool.abilities.includes(delta.ability));
        if (matchesAbility && actualAmount > 0) {
          const absorbed = Math.min(pool.remaining, actualAmount);
          actualAmount -= absorbed;
          const remaining = pool.remaining - absorbed;
          absModified = true;
          if (remaining > 0) {
            updatedEffects.push({
              ...eff,
              abilityDamageAbsorptionRemaining: {
                ...pool,
                remaining
              }
            });
          } else if (eff.sourcePath) {
            depletedSourcePaths.push(eff.sourcePath);
          }
        } else {
          updatedEffects.push(eff);
        }
      }
      nextActiveEffects = updatedEffects;
    }
    if (actualAmount <= 0) continue;

    const updated = applyAbilityScoreLoss(
      curScore,
      delta.kind === 'drain' ? { drainDelta: actualAmount } : { damageDelta: actualAmount }
    );
    nextAbilities = {
      ...nextAbilities,
      [delta.ability]: updated
    };
    applied.push({ ability: delta.ability, kind: delta.kind, amount: actualAmount });
  }

  if (absModified && nextActiveEffects) {
    runningState =
      nextActiveEffects.length === 0
        ? removeComponent(runningState, targetId, ComponentType.StatusEffects)
        : addComponent(runningState, targetId, {
            type: ComponentType.StatusEffects,
            activeEffects: nextActiveEffects
          });
  }
  if (depletedSourcePaths.length > 0) {
    const latestDnd = getDnD35EntityData(runningState, targetId);
    let cleanedMods = latestDnd.statModifiers ?? [];
    for (const path of depletedSourcePaths) {
      cleanedMods = revokeModifiersByPathPrefix(cleanedMods, path);
    }
    runningState = setDnD35EntityData(runningState, targetId, {
      ...latestDnd,
      statModifiers: cleanedMods
    });
  }

  if (applied.length === 0) {
    return { state: runningState, applied: [], collapseState: 'normal' };
  }

  const collapseState = evaluateAbilityCollapseState(nextAbilities);
  let nextConditions: ReadonlyArray<DnD35ConditionId> = targetDnd.conditions;
  if (collapseState === 'helpless_paralyzed') {
    nextConditions = applyConditionWithEscalation(nextConditions, 'paralyzed', options?.conditionEffects);
  } else if (collapseState === 'unconscious') {
    nextConditions = applyConditionWithEscalation(nextConditions, 'unconscious', options?.conditionEffects);
  }

  runningState = setDnD35EntityData(runningState, targetId, {
    ...targetDnd,
    abilityScores: nextAbilities,
    conditions: nextConditions
  });

  if (collapseState === 'dead' && getComponent(runningState, targetId, ComponentType.Death) === undefined) {
    runningState = addComponent(runningState, targetId, {
      type: ComponentType.Death,
      ...(options?.killerId !== undefined ? { killerId: options.killerId } : {})
    });
  }

  const statuses = getComponent(runningState, targetId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  if (statuses !== undefined || getComponent(runningState, targetId, ComponentType.Fighter) !== undefined) {
    runningState = syncDnD35eVitalityAfterHpChange(runningState, targetId);
  }

  return {
    state: runningState,
    applied,
    collapseState
  };
}
