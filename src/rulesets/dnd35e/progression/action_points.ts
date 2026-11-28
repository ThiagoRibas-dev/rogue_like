import { rollSingleDie } from '../math/dice.ts';
import type { DnD35RulesetOptions } from '../types/system/base_system.types.ts';

/** Standard die sides rolled when spending an Action Point (`1d6`). */
export const ACTION_POINT_DIE_SIDES = 6;

/** Base Action Points granted per level (`5 + floor(characterLevel / 2)`). */
const ACTION_POINT_POOL_BASE = 5;

/** Level divisor for Eberron/UA Action Point capacity growth. */
const ACTION_POINT_LEVEL_DIVISOR = 2;

const EBERRON_TIER2_MIN_LEVEL = 8;
const EBERRON_TIER3_MIN_LEVEL = 15;

const UA_TIER2_MIN_LEVEL = 5;
const UA_TIER3_MIN_LEVEL = 11;
const UA_TIER4_MIN_LEVEL = 17;

/** Supported Action Point ruleset variants. */
export type ActionPointsMode = DnD35RulesetOptions['actionPointsMode'];

/**
 * Computes maximum Action Points available for a character level under the active campaign mode.
 *
 * @param characterLevel Total character Hit Dice / level (`>= 1`).
 * @param mode Campaign `actionPointsMode` (`'none' | 'eberron' | 'unearthed_arcana'`).
 * @returns Maximum Action Points per level (`0` when disabled).
 */
export function computeActionPointPoolMax(characterLevel: number, mode: ActionPointsMode): number {
  if (mode === 'none') return 0;
  const lvl = Math.max(1, Math.floor(characterLevel));
  return ACTION_POINT_POOL_BASE + Math.floor(lvl / ACTION_POINT_LEVEL_DIVISOR);
}

/**
 * Computes how many d6 dice are rolled (keep highest single die) when spending 1 Action Point
 * on a d20 roll at the given character level.
 *
 * @param characterLevel Total character Hit Dice / level (`>= 1`).
 * @param mode Campaign `actionPointsMode`.
 * @returns Number of d6 dice rolled (`0` when disabled).
 */
export function computeActionPointDieCount(characterLevel: number, mode: ActionPointsMode): number {
  const lvl = Math.max(1, Math.floor(characterLevel));
  switch (mode) {
    case 'none':
      return 0;
    case 'eberron':
      if (lvl >= EBERRON_TIER3_MIN_LEVEL) return 3;
      if (lvl >= EBERRON_TIER2_MIN_LEVEL) return 2;
      return 1;
    case 'unearthed_arcana':
      if (lvl >= UA_TIER4_MIN_LEVEL) return 4;
      if (lvl >= UA_TIER3_MIN_LEVEL) return 3;
      if (lvl >= UA_TIER2_MIN_LEVEL) return 2;
      return 1;
  }
}

/**
 * Rolls Action Point boost dice (`N`d6 keep highest) for an actor at `characterLevel`.
 *
 * @param characterLevel Total character Hit Dice / level.
 * @param mode Campaign `actionPointsMode`.
 * @param forcedRolls Optional deterministic die roll overrides for testing.
 * @returns Die count, individual rolls, and final boost (max single d6).
 */
export function rollActionPointBonus(
  characterLevel: number,
  mode: ActionPointsMode,
  forcedRolls?: ReadonlyArray<number>
): { readonly diceCount: number; readonly rolls: ReadonlyArray<number>; readonly bonus: number } {
  const diceCount = computeActionPointDieCount(characterLevel, mode);
  if (diceCount <= 0) {
    return { diceCount: 0, rolls: [], bonus: 0 };
  }
  const rolls: number[] = [];
  for (let i = 0; i < diceCount; i++) {
    const forced = forcedRolls?.[i];
    rolls.push(
      forced !== undefined
        ? Math.max(1, Math.min(ACTION_POINT_DIE_SIDES, Math.floor(forced)))
        : rollSingleDie(ACTION_POINT_DIE_SIDES)
    );
  }
  return {
    diceCount,
    rolls,
    bonus: Math.max(...rolls)
  };
}
