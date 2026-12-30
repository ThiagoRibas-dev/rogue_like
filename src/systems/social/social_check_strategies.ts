/**
 * @file Self-contained polymorphic check strategies for Tier 1 social action execution (`M254e.1`).
 * Split from `social_action_handlers.ts` to keep each handler module focused and under the line-length guideline.
 */

import { DEFAULT_FACET_NEUTRAL, FacetBindingKey } from '../../constants/personality.constants.ts';
import { getComponent } from '../../core/ecs/ecs_core.ts';
import { rng } from '../../core/rng.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import type { SocialActionDefinition } from '../../types/campaign/social.ts';
import { ComponentType, type MemoryComponent, type TraitsComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { resolveBoundFacetValue, resolveSocialTraitBonus } from '../../utils/psychology_facets.ts';
import type { SocialActionBehaviorProfile } from '../../utils/social_action_profiles.ts';
import { resolveEffectiveActorAttitude } from './opinion_calculator.ts';
import { addTemporaryAttitudeShift } from './social_graph.system.ts';

const SOCIAL_RNG_ROLL_RANGE = 20;
const SOCIAL_CONTEST_BASE_POWER = 50;
const SOCIAL_AXIS_POWER_WEIGHT = 0.5;
const MIN_EFFECTIVE_SOCIAL_DC = 5;
const CLASSIC_REAR_WILD_DC = 10;

/** Context passed to `SocialCheckStrategy.resolve`. */
export interface SocialCheckContext {
  readonly initiatorId: EntityId;
  readonly targetId: EntityId;
  readonly actionDef: Readonly<SocialActionDefinition>;
  readonly profile: Readonly<SocialActionBehaviorProfile>;
  readonly giftAffinity?: 'loved' | 'liked' | 'neutral' | 'disliked' | undefined;
  readonly inlineHookDcReduction: number;
  readonly inlineHookPowerBonus: number;
  readonly edgeAxes: Readonly<Record<string, number>>;
  readonly targetStanding: number;
  readonly combinedSelfTagsInitiator: ReadonlySet<string>;
  readonly combinedSelfTagsTarget: ReadonlySet<string>;
}

/** Result returned by `SocialCheckStrategy.resolve`. */
export interface SocialCheckOutcome {
  readonly state: GameState;
  readonly allowed: boolean;
  readonly blockedHeadText?: string | undefined;
  readonly blockedReason?: string | undefined;
  readonly actionSucceeded: boolean;
  readonly skillBreakdownPrefix: string;
  readonly rulesetTamingBondDelta?: number | undefined;
  readonly rulesetTamingDomesticated?: boolean | undefined;
}

/** Self-contained social check resolution strategy (`unit.resolve(...)`). */
export interface SocialCheckStrategy {
  readonly resolve: (cleanState: GameState, ctx: SocialCheckContext) => SocialCheckOutcome;
}

const rulesetTamingCheckStrategy: SocialCheckStrategy = {
  resolve: (cleanState, { initiatorId, targetId, profile }) => {
    const taming = profile.taming!;
    const mode = taming.rulesetCheckMode!;
    const activeRuleset = getActiveRuleset(cleanState);
    if (activeRuleset.resolveTamingCheck) {
      const tamingRes = activeRuleset.resolveTamingCheck(cleanState, initiatorId, targetId, mode);
      if (tamingRes.allowed === false) {
        const reason = tamingRes.blockedReason ?? tamingRes.message ?? 'Cannot perform this taming action.';
        return {
          state: tamingRes.state,
          allowed: false,
          blockedHeadText: 'Cannot Tame',
          blockedReason: reason,
          actionSucceeded: false,
          skillBreakdownPrefix: ''
        };
      }
      return {
        state: tamingRes.state,
        allowed: true,
        actionSucceeded: tamingRes.success,
        skillBreakdownPrefix: tamingRes.message,
        ...(tamingRes.bondDelta !== undefined ? { rulesetTamingBondDelta: tamingRes.bondDelta } : {}),
        ...(tamingRes.domesticated !== undefined ? { rulesetTamingDomesticated: tamingRes.domesticated } : {})
      };
    }

    if (taming.requireRulesetSupport) {
      return {
        state: cleanState,
        allowed: false,
        blockedHeadText: 'Cannot Tame',
        blockedReason: 'This ruleset does not support this taming action.',
        actionSucceeded: false,
        skillBreakdownPrefix: ''
      };
    }

    const roll = Math.floor(rng.getUniform() * SOCIAL_RNG_ROLL_RANGE) + 1;
    const actionSucceeded = roll >= CLASSIC_REAR_WILD_DC;
    return {
      state: cleanState,
      allowed: true,
      actionSucceeded,
      skillBreakdownPrefix: '',
      rulesetTamingDomesticated: actionSucceeded
    };
  }
};

const giftAffinityCheckStrategy: SocialCheckStrategy = {
  resolve: (cleanState, { profile, giftAffinity }) => ({
    state: cleanState,
    allowed: true,
    actionSucceeded: profile.giftAlwaysSucceeds ? true : giftAffinity !== 'disliked',
    skillBreakdownPrefix: ''
  })
};

const skillOrContestCheckStrategy: SocialCheckStrategy = {
  resolve: (
    cleanState,
    {
      initiatorId,
      targetId,
      actionDef,
      profile,
      inlineHookDcReduction,
      inlineHookPowerBonus,
      edgeAxes,
      targetStanding,
      combinedSelfTagsInitiator,
      combinedSelfTagsTarget
    }
  ) => {
    let nextState = cleanState;
    const npcMemory = getComponent(nextState, targetId, ComponentType.Memory) as MemoryComponent | undefined;
    const initiatorTraits = getComponent(nextState, initiatorId, ComponentType.Traits) as TraitsComponent | undefined;
    const traitBonus = resolveSocialTraitBonus(
      initiatorTraits?.traits,
      nextState.campaign.rules.psychology,
      profile.traitModifierKey
    );
    const resistKey =
      actionDef.resistanceFacetKey === FacetBindingKey.IntimidationResist
        ? FacetBindingKey.IntimidationResist
        : actionDef.resistanceFacetKey === FacetBindingKey.PersuasionResist
          ? FacetBindingKey.PersuasionResist
          : undefined;
    const npcResistance =
      resistKey !== undefined
        ? resolveBoundFacetValue(npcMemory?.facets, nextState.campaign.rules.psychology, resistKey)
        : DEFAULT_FACET_NEUTRAL;

    const baseDc = actionDef.baseDc ?? 12;
    const activeRuleset = getActiveRuleset(nextState);
    let actionSucceeded = true;
    let skillBreakdownPrefix = '';

    if (actionDef.skillId !== undefined && activeRuleset.evaluateDialogueSkillCheck) {
      let typeDcDelta = 0;
      if (actionDef.differentCreatureTypeDcDelta !== undefined && actionDef.differentCreatureTypeDcDelta !== 0) {
        const initTypes = Array.from(combinedSelfTagsInitiator).filter((t) => t.startsWith('type:'));
        const targetTypes = Array.from(combinedSelfTagsTarget).filter((t) => t.startsWith('type:'));
        if (initTypes.length > 0 && targetTypes.length > 0 && !initTypes.some((t) => targetTypes.includes(t))) {
          typeDcDelta = actionDef.differentCreatureTypeDcDelta;
        }
      }
      const startingAttitude = resolveEffectiveActorAttitude(nextState, targetId, initiatorId).attitude;
      const facetDcOffset = Math.round((npcResistance - DEFAULT_FACET_NEUTRAL - traitBonus) / 5);
      const effectiveDc = Math.max(
        MIN_EFFECTIVE_SOCIAL_DC,
        baseDc + facetDcOffset - inlineHookDcReduction + typeDcDelta
      );
      const checkRes = activeRuleset.evaluateDialogueSkillCheck(
        nextState,
        initiatorId,
        targetId,
        actionDef.skillId,
        effectiveDc
      );
      nextState = checkRes.state;
      actionSucceeded = checkRes.success;
      skillBreakdownPrefix = checkRes.breakdown;

      if (
        (actionDef.dcFormula === 'diplomacy_attitude_ladder' || actionDef.temporaryAttitudeShift !== undefined) &&
        activeRuleset.resolveSocialAttitudeShift
      ) {
        const shiftOutcome = activeRuleset.resolveSocialAttitudeShift(nextState, {
          actorId: initiatorId,
          targetId,
          actionDef,
          checkTotal: checkRes.rollTotal,
          startingAttitude
        });
        if (shiftOutcome) {
          actionSucceeded = shiftOutcome.success;
          if (shiftOutcome.shiftedAttitude !== undefined && actionDef.temporaryAttitudeShift !== undefined) {
            const appliedTurn = nextState.globalTurn ?? 0;
            const expiresAtTurn = appliedTurn + actionDef.temporaryAttitudeShift.durationTurns;
            const postDuration =
              shiftOutcome.postExpiryDurationTurns ?? actionDef.temporaryAttitudeShift.postExpiryDurationTurns;
            const postExpiryExpiresAtTurn =
              shiftOutcome.postExpiryAttitude !== undefined && postDuration !== undefined
                ? expiresAtTurn + postDuration
                : undefined;
            nextState = addTemporaryAttitudeShift(nextState, targetId, initiatorId, {
              shiftId: `action:${actionDef.id}`,
              label: actionDef.name,
              appliedTurn,
              expiresAtTurn,
              startingAttitude,
              shiftedAttitude: shiftOutcome.shiftedAttitude,
              ...(shiftOutcome.postExpiryAttitude !== undefined
                ? { postExpiryAttitude: shiftOutcome.postExpiryAttitude }
                : {}),
              ...(postExpiryExpiresAtTurn !== undefined ? { postExpiryExpiresAtTurn } : {})
            });
          }
        }
      }
    } else {
      let initiatorPower = SOCIAL_CONTEST_BASE_POWER + inlineHookPowerBonus;
      initiatorPower += targetStanding;
      initiatorPower += traitBonus;

      if (profile.contestPowerAxis !== undefined) {
        const axisScore = edgeAxes[profile.contestPowerAxis] ?? 0;
        if (axisScore > 0) initiatorPower += axisScore * SOCIAL_AXIS_POWER_WEIGHT;
      }

      const roll = rng.getUniform() * SOCIAL_RNG_ROLL_RANGE;
      actionSucceeded = initiatorPower + roll >= npcResistance;
    }

    return {
      state: nextState,
      allowed: true,
      actionSucceeded,
      skillBreakdownPrefix
    };
  }
};

const autoSuccessCheckStrategy: SocialCheckStrategy = {
  resolve: (cleanState) => ({
    state: cleanState,
    allowed: true,
    actionSucceeded: true,
    skillBreakdownPrefix: ''
  })
};

/**
 * Selects the self-contained `SocialCheckStrategy` unit for a social action profile.
 *
 * @param profile Resolved social action behavior profile.
 * @param actionDef Underlying social action definition.
 * @param hasGiftAffinity True when a gift item was selected and evaluated.
 * @returns Matching `SocialCheckStrategy`.
 */
export function resolveSocialCheckStrategy(
  profile: Readonly<SocialActionBehaviorProfile>,
  actionDef: Readonly<SocialActionDefinition>,
  hasGiftAffinity: boolean
): SocialCheckStrategy {
  if (profile.taming?.rulesetCheckMode !== undefined) {
    return rulesetTamingCheckStrategy;
  }
  if (profile.consumesItemFromInventory && hasGiftAffinity) {
    return giftAffinityCheckStrategy;
  }
  if (actionDef.skillId !== undefined || actionDef.resistanceFacetKey !== undefined) {
    return skillOrContestCheckStrategy;
  }
  return autoSuccessCheckStrategy;
}
