/**
 * @file Canonical Campaign Editor dictionary record ID validation helper.
 * Allows namespaced colon identifiers (e.g. `role:guard`, `act:charity`) while rejecting
 * RFC 6901 JSON Pointer delimiters (`/`, `~`) and whitespace.
 */

/** Canonical pattern permitted for editor dictionary record IDs (including `:` namespaces). */
export const EDITOR_RECORD_ID_REGEX = /^[a-z0-9_:-]+$/i;

/**
 * Validates a candidate editor dictionary key / node ID for safety and uniqueness.
 *
 * @param rawId User-entered raw identifier.
 * @param existingKeys Optional collection of already-used IDs in the target dictionary.
 * @returns Human-readable validation error message, or `null` when valid.
 */
export function validateEditorRecordId(
  rawId: string,
  existingKeys?: ReadonlySet<string> | ReadonlyArray<string>
): string | null {
  const trimmed = rawId.trim();
  if (!trimmed) {
    return 'ID cannot be empty.';
  }
  if (!EDITOR_RECORD_ID_REGEX.test(trimmed)) {
    return 'Use only letters, numbers, underscores, hyphens, or colons (no spaces or slashes).';
  }
  if (existingKeys) {
    const taken = Array.isArray(existingKeys)
      ? existingKeys.includes(trimmed)
      : (existingKeys as ReadonlySet<string>).has(trimmed);
    if (taken) {
      return `ID "${trimmed}" already exists.`;
    }
  }
  return null;
}
