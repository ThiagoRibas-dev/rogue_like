/**
 * @file Acyclic leaf SPOC projecting active status effects (`StatusEffectsComponent`) back to their
 * originating D&D 3.5e capability definition across Spells, Psionic Powers/PLAs, Martial Maneuvers,
 * Shadow Mysteries, Truename Utterances, and Vestige Abilities (`capability_status_source.ts`).
 *
 * Kept strictly dependency-free from DAG/combat/spell resolvers so `dnd35e_dag_adapter.ts`,
 * `strike_on_hit_damage.ts`, and `capability_effect_bridge.ts` can all consume it without cycles (`lint:arch`).
 */

import {
  DND35E_INCARNUM_KEY,
  DND35E_MANEUVER_KEY,
  DND35E_PACT_KEY,
  DND35E_PSIONICS_KEY,
  DND35E_SHADOW_MAGIC_KEY,
  DND35E_TRUENAME_KEY
} from '../constants/protocol_keys.constants.ts';
import type { CapabilityClassification } from '../types/dnd35e.types.ts';
import type {
  DnD35EffectBundle,
  DnD35RuleOverrideEntry,
  DnD35SpellEffectUnit,
  DnD35SystemContent,
  DnD35WeaponStrikeRider
} from '../types/dnd35e_system.types.ts';

/** Canonical D&D 3.5e active capability subsystem kind represented by a status effect. */
export type CapabilityKind =
  'spell' | 'psionic' | 'maneuver' | 'shadow_mystery' | 'truename_utterance' | 'vestige_ability' | 'soulmeld_ability';

/** Projected declarative capability metadata resolved from an active status `effectId` / `sourcePath`. */
export interface ResolvedActiveStatusCapabilitySource {
  readonly capabilityKind: CapabilityKind;
  readonly id: string;
  readonly name: string;
  readonly classification: CapabilityClassification;
  readonly effectBundle?: DnD35EffectBundle | undefined;
  readonly effectUnits: ReadonlyArray<DnD35SpellEffectUnit>;
  readonly ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry>;
  readonly weaponStrikeRiders: ReadonlyArray<DnD35WeaponStrikeRider>;
  readonly immunities: ReadonlyArray<string>;
  readonly energyResistances: Readonly<Record<string, number>>;
  readonly grantedTags: ReadonlyArray<string>;
  readonly convertsAllWeaponDamageType?: string | undefined;
}

const SPELL_STATUS_PREFIX = 'spell:';
const LEGACY_PSIONIC_STATUS_PREFIX = 'psionic_';
const MYSTERY_STATUS_PREFIX = 'mystery:';
const VESTIGE_STATUS_PREFIX = 'vestige:';

function stripPrefix(value: string, prefix: string): string | undefined {
  return value.startsWith(prefix) ? value.slice(prefix.length) : undefined;
}

function extractLeadingSegment(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  return raw.split(/[:/]/)[0];
}

function buildCapabilitySourceFromBundleAndUnits(params: {
  readonly capabilityKind: CapabilityKind;
  readonly id: string;
  readonly name: string;
  readonly classification: CapabilityClassification;
  readonly effectBundle?: DnD35EffectBundle | undefined;
  readonly effectUnits?: ReadonlyArray<DnD35SpellEffectUnit> | undefined;
  readonly extraRuleOverrides?: ReadonlyArray<DnD35RuleOverrideEntry> | undefined;
  readonly extraWeaponStrikeRiders?: ReadonlyArray<DnD35WeaponStrikeRider> | undefined;
  readonly extraGrantedTags?: ReadonlyArray<string> | undefined;
  readonly convertsAllWeaponDamageType?: string | undefined;
}): ResolvedActiveStatusCapabilitySource {
  const units = params.effectUnits ?? [];
  const ruleOverrides: DnD35RuleOverrideEntry[] = [
    ...(params.effectBundle?.ruleOverrides ?? []),
    ...(params.extraRuleOverrides ?? [])
  ];
  const weaponStrikeRiders: DnD35WeaponStrikeRider[] = [
    ...(params.effectBundle?.weaponStrikeRiders ?? []),
    ...(params.extraWeaponStrikeRiders ?? [])
  ];
  const immunities: string[] = [...(params.effectBundle?.immunities ?? [])];
  const energyResistances: Record<string, number> = {
    ...(params.effectBundle?.energyResistances ?? {})
  };
  const grantedTags: string[] = [...(params.effectBundle?.grantedTags ?? []), ...(params.extraGrantedTags ?? [])];

  for (const unit of units) {
    if (unit.type !== 'stat_bundle') continue;
    ruleOverrides.push(...unit.effectBundle.ruleOverrides);
    weaponStrikeRiders.push(...unit.effectBundle.weaponStrikeRiders);
    immunities.push(...unit.effectBundle.immunities);
    for (const [energyType, amount] of Object.entries(unit.effectBundle.energyResistances)) {
      const prev = energyResistances[energyType] ?? 0;
      if (amount > prev) {
        energyResistances[energyType] = amount;
      }
    }
    grantedTags.push(...unit.effectBundle.grantedTags);
  }

  return {
    capabilityKind: params.capabilityKind,
    id: params.id,
    name: params.name,
    classification: params.classification,
    ...(params.effectBundle !== undefined ? { effectBundle: params.effectBundle } : {}),
    effectUnits: units,
    ruleOverrides,
    weaponStrikeRiders,
    immunities: Array.from(new Set(immunities)),
    energyResistances,
    grantedTags: Array.from(new Set(grantedTags)),
    ...(params.convertsAllWeaponDamageType !== undefined
      ? { convertsAllWeaponDamageType: params.convertsAllWeaponDamageType }
      : {})
  };
}

/**
 * Resolves an active status `effectId` (and optional `sourcePath`) to its originating D&D 3.5e
 * Spell, Psionic Power / PLA, Martial Maneuver, Shadow Mystery, Truename Utterance, or Vestige Ability definition.
 *
 * @param effectId Active status `effectId`.
 * @param sysContent Loaded D&D 3.5e system content registries.
 * @param options Optional `sourcePath` metadata from the `ActiveStatusEffect`.
 * @returns Unified capability projection or `undefined` if `effectId` is not backed by a capability definition.
 */
export function resolveActiveStatusCapabilitySource(
  effectId: string,
  sysContent: DnD35SystemContent | null | undefined,
  options?: { readonly sourcePath?: string | undefined }
): ResolvedActiveStatusCapabilitySource | undefined {
  if (!sysContent) return undefined;
  const sourcePath = options?.sourcePath ?? '';

  // 1. Martial Maneuvers (`maneuver:<id>`)
  const maneuverIdFromEffect = stripPrefix(effectId, DND35E_MANEUVER_KEY.EffectPrefixManeuver);
  const maneuverIdFromSource = extractLeadingSegment(stripPrefix(sourcePath, DND35E_MANEUVER_KEY.EffectPrefixManeuver));
  const maneuverId = maneuverIdFromEffect ?? maneuverIdFromSource;
  if (maneuverId !== undefined) {
    const man = sysContent.maneuvers?.[maneuverId];
    if (man) {
      return buildCapabilitySourceFromBundleAndUnits({
        capabilityKind: 'maneuver',
        id: man.id,
        name: man.name,
        classification: man.classification,
        effectBundle:
          man.boostProfile?.effectBundle ??
          man.counterProfile?.effectBundle ??
          man.utilityProfile?.effectBundle ??
          man.stanceProfile?.effectBundle,
        effectUnits: [...(man.effectUnits ?? []), ...(man.counterProfile?.effectUnits ?? [])],
        extraRuleOverrides: man.stanceProfile?.ruleOverrides,
        extraWeaponStrikeRiders: [
          ...(man.stanceProfile?.weaponStrikeRiders ?? []),
          ...(man.strikeProfile?.weaponStrikeRiders ?? []),
          ...(man.boostProfile?.weaponStrikeRiders ?? [])
        ],
        extraGrantedTags: [...(man.stanceProfile?.grantedTags ?? []), ...(man.boostProfile?.grantedTags ?? [])],
        ...(man.boostProfile?.convertsAllWeaponDamageType !== undefined
          ? { convertsAllWeaponDamageType: man.boostProfile.convertsAllWeaponDamageType }
          : {})
      });
    }
  }

  // 2. Shadow Mysteries (`shadow:mystery:<id>` or `mystery:<id>`)
  const mysteryId =
    stripPrefix(effectId, DND35E_SHADOW_MAGIC_KEY.SourcePathPrefix) ??
    stripPrefix(effectId, MYSTERY_STATUS_PREFIX) ??
    extractLeadingSegment(stripPrefix(sourcePath, DND35E_SHADOW_MAGIC_KEY.SourcePathPrefix));
  if (mysteryId !== undefined) {
    const mys = sysContent.shadowMysteries?.[mysteryId];
    if (mys) {
      return buildCapabilitySourceFromBundleAndUnits({
        capabilityKind: 'shadow_mystery',
        id: mys.id,
        name: mys.name,
        classification: 'su',
        effectBundle: mys.effectBundle,
        effectUnits: mys.spellEffectUnits
      });
    }
  }

  // 3. Truename Utterances (`truename:utterance:<id>[:<actorId>]`)
  const utteranceRaw =
    stripPrefix(effectId, DND35E_TRUENAME_KEY.UtteranceStatusPrefix) ??
    stripPrefix(sourcePath, DND35E_TRUENAME_KEY.SourcePathPrefix);
  if (utteranceRaw !== undefined) {
    const utteranceId = extractLeadingSegment(utteranceRaw) ?? utteranceRaw;
    const utt = sysContent.truenameUtterances?.[utteranceId];
    if (utt) {
      const modeEffect = utt.normalEffect;
      return buildCapabilitySourceFromBundleAndUnits({
        capabilityKind: 'truename_utterance',
        id: utt.id,
        name: utt.name,
        classification: 'sp',
        effectBundle: modeEffect.effectBundle,
        effectUnits: modeEffect.spellEffectUnits
      });
    }
  }

  // 4. Vestige Granted Abilities (`pact:vestige:<vestigeId>:<abilityId>` or `vestige:<vestigeId>:<abilityId>`)
  const vestigeRaw =
    stripPrefix(effectId, DND35E_PACT_KEY.SourcePathPrefix) ??
    stripPrefix(effectId, VESTIGE_STATUS_PREFIX) ??
    stripPrefix(sourcePath, DND35E_PACT_KEY.SourcePathPrefix) ??
    stripPrefix(sourcePath, VESTIGE_STATUS_PREFIX);
  if (vestigeRaw !== undefined) {
    const [vestigeId, abilityId] = vestigeRaw.split(/[:/]/);
    const vestige = vestigeId ? sysContent.vestiges?.[vestigeId] : undefined;
    if (vestige && abilityId) {
      const ability = vestige.grantedAbilities.find((a) => a.abilityId === abilityId);
      if (ability) {
        return buildCapabilitySourceFromBundleAndUnits({
          capabilityKind: 'vestige_ability',
          id: `${vestige.id}:${ability.abilityId}`,
          name: ability.name,
          classification: ability.abilityType,
          effectBundle: ability.effectBundle,
          effectUnits: ability.spellEffectUnits
        });
      }
    }
  }

  // 4b. Soulmeld Granted Abilities (`soulmeld:<soulmeldId>:<abilityId>` or `soulmeld:<soulmeldId>/<abilityId>`)
  const soulmeldRaw =
    stripPrefix(effectId, DND35E_INCARNUM_KEY.EffectPrefixSoulmeld) ??
    stripPrefix(sourcePath, DND35E_INCARNUM_KEY.EffectPrefixSoulmeld);
  if (soulmeldRaw !== undefined) {
    const [soulmeldId, abilityId] = soulmeldRaw.split(/[:/]/);
    const soulmeld = soulmeldId ? sysContent.soulmelds?.[soulmeldId] : undefined;
    if (soulmeld && abilityId) {
      const ability = soulmeld.grantedAbilities?.find((a) => a.abilityId === abilityId);
      if (ability) {
        return buildCapabilitySourceFromBundleAndUnits({
          capabilityKind: 'soulmeld_ability',
          id: `${soulmeld.id}:${ability.abilityId}`,
          name: ability.name,
          classification: ability.abilityType,
          effectBundle: ability.effectBundle,
          effectUnits: ability.spellEffectUnits
        });
      }
    }
  }

  // 5. Psionic Powers & PLAs (`psionic:<id>`, `pla:<id>`, `psionic_<id>`, `reactive_pr:<id>`)
  const isPla =
    effectId.startsWith(DND35E_PSIONICS_KEY.EffectPrefixPla) ||
    sourcePath.startsWith(DND35E_PSIONICS_KEY.EffectPrefixPla);
  const psionicId =
    stripPrefix(effectId, DND35E_PSIONICS_KEY.EffectPrefixPsionic) ??
    stripPrefix(effectId, DND35E_PSIONICS_KEY.EffectPrefixPla) ??
    stripPrefix(effectId, LEGACY_PSIONIC_STATUS_PREFIX) ??
    stripPrefix(effectId, DND35E_PSIONICS_KEY.ReactivePrStatusPrefix) ??
    extractLeadingSegment(stripPrefix(sourcePath, DND35E_PSIONICS_KEY.EffectPrefixPsionic)) ??
    extractLeadingSegment(stripPrefix(sourcePath, DND35E_PSIONICS_KEY.EffectPrefixPla));
  if (psionicId !== undefined) {
    const pwr = sysContent.psionicPowers?.[psionicId];
    if (pwr) {
      return buildCapabilitySourceFromBundleAndUnits({
        capabilityKind: 'psionic',
        id: pwr.id,
        name: pwr.name,
        classification: isPla ? 'sp' : 'su',
        effectUnits: pwr.effectUnits,
        extraGrantedTags: pwr.grantedTags
      });
    }
  }

  // 6. Spells & SLAs (`spell:<id>` or bare spell ID)
  const spellId =
    stripPrefix(effectId, SPELL_STATUS_PREFIX) ??
    extractLeadingSegment(stripPrefix(sourcePath, SPELL_STATUS_PREFIX)) ??
    effectId;
  const spellDef = sysContent.spells?.[effectId] ?? sysContent.spells?.[spellId];
  if (spellDef) {
    return buildCapabilitySourceFromBundleAndUnits({
      capabilityKind: 'spell',
      id: spellDef.id,
      name: spellDef.name,
      classification: spellDef.classification,
      effectBundle: spellDef.effectBundle,
      effectUnits: spellDef.effectUnits
    });
  }

  return undefined;
}
