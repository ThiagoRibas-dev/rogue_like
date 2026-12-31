/**
 * @file Single Point of Contact (SPOC) for critical-hit and precision-damage immunity bypass.
 * Consolidates `targetImmuneToCrits` checks across melee, ranged, spell-strike, ray, and sneak-attack
 * pipelines so `crit_bypass_immune:<tag>` and `sneak_bypass_crit_immune:<tag>` work uniformly.
 */

import { DND35E_IMMUNITY_KEY, DND35E_TAG_PREFIX } from '../constants/protocol_keys.constants.ts';

/** Input parameters for `resolveTargetCritImmunity`. */
export interface TargetCritImmunityParams {
  readonly attackerSelfTags?: ReadonlyArray<string> | undefined;
  readonly targetSelfTags?: ReadonlyArray<string> | undefined;
  readonly targetImmunities?: ReadonlyArray<string> | undefined;
  /** Optional pre-computed base immunity (e.g. from `isTargetImmuneToCriticalHits`). */
  readonly baseImmuneOverride?: boolean | undefined;
  /** Whether the check is for critical hits (`'crit'`) or sneak/precision damage (`'sneak'`). */
  readonly mode?: 'crit' | 'sneak' | undefined;
}

/** Result returned by `resolveTargetCritImmunity`. */
export interface TargetCritImmunityResult {
  /** Base immunity before attacker bypass tags are evaluated. */
  readonly baseImmune: boolean;
  /** Whether an attacker bypass tag overcame the target's base immunity. */
  readonly bypassed: boolean;
  /** Effective immunity after applying bypass tags (`baseImmune && !bypassed`). */
  readonly effectiveImmune: boolean;
}

/**
 * Evaluates whether a target is effectively immune to critical hits or precision/sneak damage,
 * honoring attacker `crit_bypass_immune:<tag>` and `sneak_bypass_crit_immune:<tag>` tags
 * (including `*` wildcard bypass).
 */
export function resolveTargetCritImmunity(params: TargetCritImmunityParams): TargetCritImmunityResult {
  const targetImmunities = params.targetImmunities ?? [];
  const baseImmune = params.baseImmuneOverride ?? targetImmunities.includes(DND35E_IMMUNITY_KEY.CriticalHits);
  if (!baseImmune) {
    return { baseImmune: false, bypassed: false, effectiveImmune: false };
  }

  const attackerTags = params.attackerSelfTags ?? [];
  const targetTags = params.targetSelfTags ?? [];
  if (attackerTags.length === 0) {
    return { baseImmune: true, bypassed: false, effectiveImmune: true };
  }

  const mode = params.mode ?? 'crit';
  const prefixes: ReadonlyArray<string> =
    mode === 'sneak'
      ? [DND35E_TAG_PREFIX.SneakBypassCritImmunePrefix, DND35E_TAG_PREFIX.CritBypassImmunePrefix]
      : [DND35E_TAG_PREFIX.CritBypassImmunePrefix];

  const bypassed = attackerTags.some((tag) => {
    for (const prefix of prefixes) {
      if (!tag.startsWith(prefix)) continue;
      const bypassTag = tag.slice(prefix.length);
      if (bypassTag === '*' || targetTags.includes(bypassTag)) {
        return true;
      }
    }
    return false;
  });

  return {
    baseImmune: true,
    bypassed,
    effectiveImmune: !bypassed
  };
}
