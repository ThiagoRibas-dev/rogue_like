/**
 * @file Acyclic leaf defining polymorphic `CapabilityUnit` objects for D&D 3.5e `Spell`, `Sp`, `Su`,
 * and `Ex` classifications (`AGENTS.md` Rule #21).
 * Callers invoke `unit.doThing(...)` directly instead of scattering `classification ===` / `origin ===` branches.
 */

import type { CapabilityClassification, StatModifier } from '../types/dnd35e.types.ts';

/** Minimum ability score base (`10 + spellLevel`) required to cast a spell of that level. */
const CASTING_ABILITY_BASE_THRESHOLD = 10;

/** Self-contained polymorphic rules unit for one D&D 3.5e capability classification. */
export interface CapabilityUnit {
  readonly classification: CapabilityClassification;
  readonly suppressedByAntimagic: boolean;
  readonly subjectToSpellResistance: boolean;
  readonly subjectToDispel: boolean;
  readonly provokesAoO: boolean;
  readonly requiresConcentration: boolean;
  readonly requiresKeyAbilityGate: boolean;
  readonly exemptFromSpellComponents: boolean;
  /** Returns true if an Antimagic Field suppresses this capability. */
  readonly isSuppressedInAntimagic: (inAntimagicField: boolean) => boolean;
  /** Returns true when Spell Resistance applies to an effect of this classification. */
  readonly checksSpellResistance: (effectAllowsSr: boolean) => boolean;
  /** Returns true if the capability can be dispelled. */
  readonly isDispellable: () => boolean;
  /** Returns true if verbal/somatic/material/focus spell components are required. */
  readonly requiresComponents: (isSlaOverride?: boolean) => boolean;
  /** Returns true if `keyAbilityScore` satisfies the minimum gate (`10 + level`) when required by this classification. */
  readonly validateKeyAbility: (keyAbilityScore: number | null | undefined, spellLevel: number) => boolean;
}

function buildCapabilityUnit(config: {
  readonly classification: CapabilityClassification;
  readonly suppressedByAntimagic: boolean;
  readonly subjectToSpellResistance: boolean;
  readonly subjectToDispel: boolean;
  readonly provokesAoO: boolean;
  readonly requiresConcentration: boolean;
  readonly requiresKeyAbilityGate: boolean;
  readonly exemptFromSpellComponents: boolean;
}): CapabilityUnit {
  return {
    ...config,
    isSuppressedInAntimagic: (inAntimagicField: boolean): boolean => inAntimagicField && config.suppressedByAntimagic,
    checksSpellResistance: (effectAllowsSr: boolean): boolean => effectAllowsSr && config.subjectToSpellResistance,
    isDispellable: (): boolean => config.subjectToDispel,
    requiresComponents: (isSlaOverride = false): boolean => !isSlaOverride && !config.exemptFromSpellComponents,
    validateKeyAbility: (keyAbilityScore: number | null | undefined, spellLevel: number): boolean => {
      if (!config.requiresKeyAbilityGate) return true;
      if (keyAbilityScore === null || keyAbilityScore === undefined) return false;
      return keyAbilityScore >= CASTING_ABILITY_BASE_THRESHOLD + spellLevel;
    }
  };
}

/** Exhaustive polymorphic registry of D&D 3.5e capability units (`spell`, `sp`, `su`, `ex`). */
export const CAPABILITY_UNITS: Readonly<Record<CapabilityClassification, CapabilityUnit>> = {
  spell: buildCapabilityUnit({
    classification: 'spell',
    suppressedByAntimagic: true,
    subjectToSpellResistance: true,
    subjectToDispel: true,
    provokesAoO: true,
    requiresConcentration: true,
    requiresKeyAbilityGate: true,
    exemptFromSpellComponents: false
  }),
  sp: buildCapabilityUnit({
    classification: 'sp',
    suppressedByAntimagic: true,
    subjectToSpellResistance: true,
    subjectToDispel: true,
    provokesAoO: true,
    requiresConcentration: true,
    requiresKeyAbilityGate: false,
    exemptFromSpellComponents: true
  }),
  su: buildCapabilityUnit({
    classification: 'su',
    suppressedByAntimagic: true,
    subjectToSpellResistance: false,
    subjectToDispel: false,
    provokesAoO: false,
    requiresConcentration: false,
    requiresKeyAbilityGate: false,
    exemptFromSpellComponents: true
  }),
  ex: buildCapabilityUnit({
    classification: 'ex',
    suppressedByAntimagic: false,
    subjectToSpellResistance: false,
    subjectToDispel: false,
    provokesAoO: false,
    requiresConcentration: false,
    requiresKeyAbilityGate: false,
    exemptFromSpellComponents: true
  })
};

/**
 * Returns the polymorphic `CapabilityUnit` governing `classification`.
 *
 * @param classification `'spell' | 'sp' | 'su' | 'ex'`.
 * @returns The matching `CapabilityUnit`.
 */
export function getCapabilityUnit(classification: CapabilityClassification): CapabilityUnit {
  return CAPABILITY_UNITS[classification];
}

/**
 * Returns true when a modifier or effect `origin` is suppressed inside an Antimagic Field.
 *
 * @param origin Optional `StatModifier['origin']` value.
 * @returns True if suppressed by Antimagic Field.
 */
export function isOriginSuppressedByAntimagic(origin: StatModifier['origin']): boolean {
  if (origin === undefined || origin === 'mundane') return false;
  if (origin === 'magical') return true;
  return CAPABILITY_UNITS[origin].suppressedByAntimagic;
}
