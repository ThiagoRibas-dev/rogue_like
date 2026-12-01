import {
  CORE_VALUE_VIOLATION_MIN_STRESS,
  DEFAULT_FACET_BINDINGS,
  DEFAULT_FACET_NEUTRAL,
  DEFAULT_SOCIAL_TRAIT_MODIFIERS,
  DEFAULT_VALUE_TAG_BINDINGS,
  type FacetBindingKey
} from '../constants/personality.constants.ts';
import type { PsychologyRulesConfig } from '../types/campaign/meta.ts';

/**
 * Resolves a numeric personality facet score using campaign `rules.psychology.facetBindings[bindingKey]`
 * followed by the canonical `DEFAULT_FACET_BINDINGS[bindingKey]` fallback (or optional override list),
 * preventing hardcoded facet spelling drift (`Rule #21` & `Rule #23`).
 *
 * @param facets Actor's `MemoryComponent.facets` map.
 * @param rulesPsychology Optional campaign `rules.psychology` config.
 * @param bindingKey Canonical semantic role key (`FacetBindingKey` or custom campaign role key).
 * @param neutralValue Default score when none of the candidate facets are present on the actor.
 * @param fallbackKeys Optional custom fallback list only for non-built-in campaign binding keys.
 * @returns Resolved numeric facet value.
 */
export function resolveBoundFacetValue(
  facets: Readonly<Record<string, number>> | undefined,
  rulesPsychology: PsychologyRulesConfig | undefined,
  bindingKey: FacetBindingKey | string,
  neutralValue: number = DEFAULT_FACET_NEUTRAL,
  fallbackKeys?: ReadonlyArray<string>
): number {
  if (!facets) return neutralValue;
  const configured = rulesPsychology?.facetBindings?.[bindingKey];
  const defaultCandidates = (DEFAULT_FACET_BINDINGS as Readonly<Record<string, ReadonlyArray<string> | undefined>>)[
    bindingKey
  ];
  const candidates = configured && configured.length > 0 ? configured : (fallbackKeys ?? defaultCandidates ?? []);

  for (const key of candidates) {
    const val = facets[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
  }
  return neutralValue;
}

/**
 * Evaluates which actor core values (`MemoryComponent.values`) are violated by `deedTags`
 * according to declarative `rules.psychology.valueTagBindings` (replacing substring matching).
 *
 * @param values Actor's `MemoryComponent.values` dictionary.
 * @param rulesPsychology Optional campaign `rules.psychology` config.
 * @param deedTags Semantic deed tags describing the action/event (e.g., `['harm', 'violence']`).
 * @param stressImpact Magnitude of event stress impact.
 * @returns Array of violated core value names.
 */
export function evaluateValueViolationsFromDeedTags(
  values: Readonly<Record<string, number>> | undefined,
  rulesPsychology: PsychologyRulesConfig | undefined,
  deedTags: ReadonlyArray<string>,
  stressImpact: number
): ReadonlyArray<string> {
  if (!values || deedTags.length === 0 || Math.abs(stressImpact) < CORE_VALUE_VIOLATION_MIN_STRESS) {
    return [];
  }

  const bindings = {
    ...DEFAULT_VALUE_TAG_BINDINGS,
    ...(rulesPsychology?.valueTagBindings ?? {})
  };
  const violated: string[] = [];

  for (const valueName of Object.keys(values)) {
    const boundTags = bindings[valueName];
    if (!boundTags || boundTags.length === 0) continue;
    if (deedTags.some((tag) => boundTags.includes(tag))) {
      violated.push(valueName);
    }
  }

  return violated;
}

/**
 * Sums declarative trait bonuses applicable to a social interaction verb (`intimidate`, `persuade`, etc.)
 * from `rules.psychology.socialTraitModifiers[verb]` (falling back to `DEFAULT_SOCIAL_TRAIT_MODIFIERS`).
 *
 * @param traits Actor's `TraitsComponent.traits` list.
 * @param rulesPsychology Optional campaign `rules.psychology` config.
 * @param verb Social interaction verb being attempted.
 * @returns Total numeric social contest bonus from matching traits.
 */
export function resolveSocialTraitBonus(
  traits: ReadonlyArray<string> | undefined,
  rulesPsychology: PsychologyRulesConfig | undefined,
  verb: string
): number {
  if (!traits || traits.length === 0) return 0;
  const map = rulesPsychology?.socialTraitModifiers?.[verb] ?? DEFAULT_SOCIAL_TRAIT_MODIFIERS[verb];
  if (!map) return 0;

  let bonus = 0;
  for (const traitId of traits) {
    const mod = map[traitId];
    if (typeof mod === 'number' && Number.isFinite(mod)) {
      bonus += mod;
    }
  }
  return bonus;
}
