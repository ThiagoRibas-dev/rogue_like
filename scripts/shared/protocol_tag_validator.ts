/**
 * @file Shared core protocol-tag validation and recursive JSON walking helpers.
 * Single point of contact (SPOC) reused by `scripts/run-validator.ts` and
 * `scripts/audit-content-parity/` so canonical tag rules never drift.
 */

import { isValidConsoleLangTag } from '../../src/constants/protocol_keys.constants.ts';
import {
  BYPASS_TAG_PREFIX,
  normalizeBypassTag,
  VALID_DND35E_ALIGNMENT_TAGS,
  VALID_DND35E_ARMOR_TAGS,
  VALID_DND35E_LOAD_TAGS,
  VALID_DND35E_TRAIT_TAGS,
  VALID_DR_BYPASS_KEYS
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';

/**
 * Validates a single core protocol tag against canonical Console and D&D 3.5e sets.
 * Preserves exact error wording used by `scripts/run-validator.ts`.
 *
 * @param tag Raw string value to inspect.
 * @param label Human-readable context prefix (e.g. `Ruleset "dnd35e" file "classes/monk.json" (monk.featureDetails)`).
 * @returns An error message when invalid, or `undefined` when valid / not a core-validated prefix.
 */
export function validateCoreProtocolTag(tag: string, label: string): string | undefined {
  if (tag.startsWith('trait:') && !VALID_DND35E_TRAIT_TAGS.has(tag)) {
    return `${label} uses unregistered trait tag "${tag}".`;
  }
  if (tag.startsWith('armor:') && !VALID_DND35E_ARMOR_TAGS.has(tag)) {
    return `${label} uses unregistered armor tag "${tag}".`;
  }
  if (tag.startsWith('load:') && !VALID_DND35E_LOAD_TAGS.has(tag)) {
    return `${label} uses unregistered load tag "${tag}".`;
  }
  if (tag.startsWith('alignment:') && !VALID_DND35E_ALIGNMENT_TAGS.has(tag)) {
    return `${label} uses unregistered alignment tag "${tag}".`;
  }
  if (tag.startsWith('lang:') && !isValidConsoleLangTag(tag)) {
    return `${label} uses invalid lang tag "${tag}".`;
  }
  if (tag.startsWith(BYPASS_TAG_PREFIX) && !VALID_DR_BYPASS_KEYS.has(normalizeBypassTag(tag))) {
    return `${label} uses unregistered DR bypass tag "${tag}".`;
  }
  return undefined;
}

/**
 * Recursively traverses a JSON-like structure and invokes `onString` for every string leaf
 * together with its dot-separated property path.
 *
 * @param value Root object, array, or primitive to traverse.
 * @param contextLabel Dot-path label for `value`.
 * @param onString Callback invoked for each string leaf.
 */
export function scanObjectProtocolTags(
  value: unknown,
  contextLabel: string,
  onString: (tag: string, label: string) => void
): void {
  if (typeof value === 'string') {
    onString(value, contextLabel);
    return;
  }
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) {
      scanObjectProtocolTags(item, contextLabel, onString);
    }
    return;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    scanObjectProtocolTags(nested, `${contextLabel}.${key}`, onString);
  }
}
