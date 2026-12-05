/**
 * JSONL and unknown-value guards shared by catalogue validation modules.
 */

import { existsSync, readFileSync } from 'node:fs';

/**
 * Checks whether a value is a plain object record.
 * @param value Unknown value to test.
 * @returns True when the value is a non-array object.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Checks whether a value is an array whose every element is a string.
 * @param value Unknown value to test.
 * @returns True when the value is a string array.
 */
export function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/**
 * Reads a JSON Lines file deterministically.
 * @param path Absolute or repository-relative JSONL path.
 * @returns Parsed rows; an absent file contributes no rows.
 */
export function readJsonLines(path: string): readonly unknown[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line): unknown => JSON.parse(line));
}
