/**
 * @file Shared Tier 1 utility helpers for merging Console defaults, Ruleset Cartridge entries,
 * and Campaign JSON registries, and validating open vocabulary references at edit/runtime boundaries.
 */

/**
 * Merges shipped Console default definitions, optional Ruleset Cartridge entries, and optional
 * Campaign JSON entries in precedence order (`defaults < cartridge < campaign`).
 *
 * @param defaults Shipped Console baseline definitions.
 * @param cartridgeEntries Optional entries contributed by the active Ruleset Cartridge.
 * @param campaignEntries Optional entries authored in `CampaignData`.
 * @returns Immutable merged lookup record keyed by entry ID.
 */
export function resolveMergedVocabulary<T>(
  defaults: Readonly<Record<string, T>>,
  cartridgeEntries?: Readonly<Record<string, T>>,
  campaignEntries?: Readonly<Record<string, T>>
): Readonly<Record<string, T>> {
  return {
    ...defaults,
    ...(cartridgeEntries ?? {}),
    ...(campaignEntries ?? {})
  };
}

/**
 * Validates that an identifier resolves to a registered entry in an open vocabulary registry.
 *
 * @param registry Merged open vocabulary lookup record.
 * @param id Identifier to validate.
 * @param label Human-readable vocabulary category name used in error diagnostics.
 * @returns Validation outcome containing a diagnostic message on failure.
 */
export function validateOpenVocabularyRef<T>(
  registry: Readonly<Record<string, T>>,
  id: string,
  label: string
): { readonly valid: true } | { readonly valid: false; readonly message: string } {
  if (id.length > 0 && Object.prototype.hasOwnProperty.call(registry, id) && registry[id] !== undefined) {
    return { valid: true };
  }
  return {
    valid: false,
    message: `Unknown ${label} identifier "${id}". Register it in campaign or ruleset data first.`
  };
}
