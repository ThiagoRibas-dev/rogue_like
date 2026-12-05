import { rng } from '../core/rng.ts';

/** Standard Hash-Step Salt (`0x6d2b79f5`) used by Mulberry32-style deterministic floats. */
const DETERMINISTIC_HASH_SALT = 0x6d2b79f5;

/** Unsigned 32-bit divisor (`2^32`) converting integer hashes into `[0, 1)` unit floats. */
const UINT32_SCALE = 4294967296;

/**
 * Generates a pure deterministic `[0, 1)` unit float from an integer seed using a
 * single-step Mulberry32 finalizer without mutating global RNG state.
 *
 * @param seed Arbitrary integer seed.
 * @returns Unit float in `[0, 1)`.
 */
export function deterministicUnitFloat(seed: number): number {
  const s = (seed + DETERMINISTIC_HASH_SALT) >>> 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / UINT32_SCALE;
}

/**
 * Deterministically evaluates a compact dice expression (`"2d20"`, `"4d100+10"`, `"30"`)
 * using an isolated PRNG when `deterministicSeed` is supplied (worker-safe & stream-isolated),
 * an explicit `rngFn`, or the project's seeded `rng` (never `Math.random()`).
 *
 * @param expression Dice notation or integer literal.
 * @param deterministicSeed Optional isolated integer seed preventing global `ROT.RNG` stream drift.
 * @param rngFn Optional `[0, 1)` uniform generator override (used by pure Ring 2 workers).
 * @returns Non-negative rolled integer total.
 */
export function rollDeterministicDice(expression: string, deterministicSeed?: number, rngFn?: () => number): number {
  const trimmed = expression.trim();
  const match = /^(\d+)d(\d+)(?:\s*([+-])\s*(\d+))?$/i.exec(trimmed);
  if (!match) {
    const numeric = Number.parseInt(trimmed, 10);
    return Number.isNaN(numeric) ? 0 : Math.max(0, numeric);
  }
  const count = Number.parseInt(match[1]!, 10);
  const sides = Math.max(1, Number.parseInt(match[2]!, 10));
  const sign = match[3] === '-' ? -1 : 1;
  const bonus = match[4] !== undefined ? Number.parseInt(match[4], 10) : 0;

  let total = 0;
  let localState = deterministicSeed !== undefined ? deterministicSeed >>> 0 : 0;
  for (let i = 0; i < count; i++) {
    if (rngFn !== undefined) {
      total += Math.floor(rngFn() * sides) + 1;
    } else if (deterministicSeed !== undefined) {
      localState = (localState + DETERMINISTIC_HASH_SALT) >>> 0;
      const unit = deterministicUnitFloat(localState);
      total += Math.floor(unit * sides) + 1;
    } else {
      total += Math.floor(rng.getUniform() * sides) + 1;
    }
  }
  return Math.max(0, total + sign * bonus);
}
