/**
 * @file Acyclic spell-enabled wrapper around `executeLiveDnD35eSpecialAttackUnit` (`M241`).
 * Connects spell-casting special attacks (e.g., Beholder Eye Rays) to `executeDnD35eSpellCast`
 * without introducing a circular dependency between `breath_weapon_resolver.ts` and `spell_cast_resolver.ts`.
 */

import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { executeDnD35eSpellCast } from '../magic/spell_cast_resolver.ts';
import type { DnD35SpecialAttackUnit } from '../types/dnd35e_system.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { type ExecuteSpecialAttackUnitOptions, executeLiveDnD35eSpecialAttackUnit } from './breath_weapon_resolver.ts';

/**
 * Executes a `DnD35SpecialAttackUnit` with live `executeDnD35eSpellCast` dispatch enabled for `unit.castSpellId`.
 *
 * @param state Current immutable GameState.
 * @param attackerId Actor invoking the special attack.
 * @param unit Declarative `DnD35SpecialAttackUnit`.
 * @param options Execution options (`targetEntityId`, forced rolls).
 * @returns Updated GameState and affected target entity IDs.
 */
export function executeDnD35eSpecialAttackWithSpells(
  state: GameState,
  attackerId: EntityId,
  unit: DnD35SpecialAttackUnit,
  options?: Omit<ExecuteSpecialAttackUnitOptions, 'spellCastCallback'>
): { readonly state: GameState; readonly affectedTargetIds: ReadonlyArray<EntityId> } {
  return executeLiveDnD35eSpecialAttackUnit(state, attackerId, unit, {
    ...options,
    spellCastCallback: (curState, casterId, targetPos, spellOpts) => {
      const sys = getDnD35SystemContent(curState.campaign);
      const spell = sys?.spells?.[spellOpts.spellId];
      if (!spell) {
        return { state: curState, success: false };
      }
      return executeDnD35eSpellCast(curState, casterId, targetPos, {
        classId: '__special_attack__',
        spellId: spell.id,
        spellLevel: spell.level,
        isSpellLikeAbility: true,
        bypassSlotSpend: true,
        casterLevelOverride: spellOpts.casterLevel,
        ...(spellOpts.saveAbilityId !== undefined ? { slaSaveAbilityId: spellOpts.saveAbilityId } : {}),
        ...(spellOpts.fixedSaveDc !== undefined ? { fixedSaveDcOverride: spellOpts.fixedSaveDc } : {})
      });
    }
  });
}
