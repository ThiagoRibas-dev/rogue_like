/**
 * @file Acyclic Tier 2 leaf SPOC resolving an actor's live DAG saving throw modifier
 * (including equipped-item cloaks, status penalties like Shaken, and conditional modifiers)
 * with a pure chassis/ability/modifier fallback when DAG evaluation is unavailable.
 */

import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_STAT_TARGET } from '../constants/protocol_keys.constants.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import type { AbilityId, DnD35EntityData, SaveType } from '../types/dnd35e.types.ts';

/** Pure fallback save modifier computation when live DAG evaluation is unavailable. */
function computeStaticSaveModifier(dndData: DnD35EntityData, saveType: SaveType): number {
  const chassis = aggregateProgressionChassis(dndData.tracks, 0, dndData.levelAdjustment ?? 0);
  const ab: AbilityId = saveType === 'fort' ? 'con' : saveType === 'ref' ? 'dex' : 'wis';
  const score = computeEffectiveAbilityScore(dndData.abilityScores[ab]);
  const abMod = score === null ? 0 : computeAbilityModifier(score);
  const modBonus = resolveTypedModifiers(
    (dndData.statModifiers ?? []).filter(
      (m) =>
        m.targetStat === `save_${saveType}` || m.targetStat === saveType || m.targetStat === DND35E_STAT_TARGET.SaveAll
    )
  );
  return chassis.baseSaves[saveType] + abMod + modBonus;
}

/**
 * Resolves `entityId`'s effective saving throw modifier for `saveType` from live DAG state,
 * falling back to static chassis/ability/modifier math if the DAG cannot be evaluated.
 *
 * @param state Readonly GameState.
 * @param entityId Target actor entity ID.
 * @param saveType `'fort' | 'ref' | 'will'`.
 * @param precomputedDndData Optional already-fetched `DnD35EntityData`.
 * @returns Effective saving throw modifier.
 */
export function resolveActorSaveModifierFromDAG(
  state: Readonly<GameState>,
  entityId: EntityId,
  saveType: SaveType,
  precomputedDndData?: DnD35EntityData
): number {
  const dag = evaluateDnD35eEntityDAG(state as GameState, entityId);
  if (dag !== undefined && dag !== null) {
    return dag.dagResult.saves[saveType];
  }
  const dndData = precomputedDndData ?? getDnD35EntityData(state, entityId);
  return computeStaticSaveModifier(dndData, saveType);
}
