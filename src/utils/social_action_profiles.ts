/**
 * @file Single-point behavioral profile projector for Tier 1 `SocialActionDefinition` (`M254e.1`).
 * Placed in `src/utils/` so `src/systems/` and `src/rulesets/` import downward cleanly with zero cycles.
 */

import type { EntityTemplate } from '../types/campaign.types.ts';
import type { SocialActionDefinition } from '../types/campaign/social.ts';

/** Item inventory filter mode for consumable social actions. */
export type SocialItemFilterMode = 'any_gift' | 'target_feed_tags';

/** Built-in secret/hook specialized action handler key. */
export type SocialSecretHookAction = 'confront_secret' | 'expose_secret' | 'call_in_hook';

/** Memory counter field incremented by persuasive/coercive social actions. */
export type SocialMemoryCounterKey = 'timesIntimidated' | 'timesTalked';

/** Ruleset taming check mode supported by `RulesetContract.resolveTamingCheck`. */
export type SocialTamingCheckMode = 'wild_empathy' | 'rear_wild';

/** Normalized taming progression configuration resolved from `SocialActionDefinition.taming`. */
export interface SocialTamingBehaviorProfile {
  readonly rulesetCheckMode?: SocialTamingCheckMode | undefined;
  readonly requireRulesetSupport: boolean;
  readonly baseBondGain: number;
  readonly lovedItemBondBonus: number;
}

/** Orthogonal behavioral profile projected directly from `SocialActionDefinition` (zero `id ===` tables). */
export interface SocialActionBehaviorProfile {
  readonly actionId: string;
  readonly consumesItemFromInventory: boolean;
  readonly itemFilterMode: SocialItemFilterMode;
  readonly opensGiftPicker: boolean;
  readonly giftAlwaysSucceeds: boolean;
  readonly taming?: SocialTamingBehaviorProfile | undefined;
  readonly secretHookAction?: SocialSecretHookAction | undefined;
  readonly contestPowerAxis?: string | undefined;
  readonly traitModifierKey: string;
  readonly affectsMerchantMarkup: boolean;
  readonly memoryCounterKey?: SocialMemoryCounterKey | undefined;
  readonly triggersReproduction: boolean;
  readonly countsAsPositiveMomentum: boolean;
  readonly replyCategoryOnSuccess: string;
  readonly replyCategoryOnFailure: string;
}

/** Default beast feed item tags when `EntityTemplate.tamingProfile.feedTags` is omitted. */
export const DEFAULT_BEAST_FEED_TAGS: ReadonlyArray<string> = ['food', 'edible'];

/**
 * Resolves the feed item tags accepted by a target entity template for beast-feeding actions.
 *
 * @param targetTemplate Optional target `EntityTemplate`.
 * @returns Non-empty list of accepted item tags.
 */
export function resolveTargetFeedTags(targetTemplate?: Readonly<EntityTemplate>): ReadonlyArray<string> {
  const configured = targetTemplate?.tamingProfile?.feedTags;
  return configured && configured.length > 0 ? configured : DEFAULT_BEAST_FEED_TAGS;
}

/**
 * Projects a normalized `SocialActionBehaviorProfile` purely from a declarative `SocialActionDefinition`.
 *
 * @param def Declarative social action definition.
 * @returns Normalized behavioral profile.
 */
export function resolveSocialActionBehaviorProfile(def: Readonly<SocialActionDefinition>): SocialActionBehaviorProfile {
  const defaultPositive = def.category !== 'coercive' && def.category !== 'hostile';
  return {
    actionId: def.id,
    consumesItemFromInventory: def.consumesItemFromInventory,
    itemFilterMode: def.itemFilterMode ?? 'any_gift',
    opensGiftPicker: def.opensGiftPicker === true,
    giftAlwaysSucceeds: def.giftAlwaysSucceeds === true,
    ...(def.taming !== undefined
      ? {
          taming: {
            ...(def.taming.rulesetCheckMode !== undefined ? { rulesetCheckMode: def.taming.rulesetCheckMode } : {}),
            requireRulesetSupport: def.taming.requireRulesetSupport,
            baseBondGain: def.taming.baseBondGain,
            lovedItemBondBonus: def.taming.lovedItemBondBonus
          }
        }
      : {}),
    ...(def.secretHookAction !== undefined ? { secretHookAction: def.secretHookAction } : {}),
    ...(def.contestPowerAxis !== undefined ? { contestPowerAxis: def.contestPowerAxis } : {}),
    traitModifierKey: def.traitModifierKey ?? def.id,
    affectsMerchantMarkup: def.affectsMerchantMarkup === true,
    ...(def.memoryCounterKey !== undefined ? { memoryCounterKey: def.memoryCounterKey } : {}),
    triggersReproduction: def.triggersReproduction === true,
    countsAsPositiveMomentum: def.countsAsPositiveMomentum ?? defaultPositive,
    replyCategoryOnSuccess: def.replyCategoryOnSuccess ?? 'social_reply',
    replyCategoryOnFailure: def.replyCategoryOnFailure ?? 'social_reject'
  };
}
