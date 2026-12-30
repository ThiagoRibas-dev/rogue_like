/**
 * @file Self-contained item-filter, secret-category, and leverage-label handlers for Tier 1 social actions (`M254e.1`).
 * Eliminates scattered `actionId ===` and `SecretCategory ===` switches across `social_action_executor.ts`
 * and `dialogue.system.ts` (`Rule #21`).
 */

import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import type { ExclusivityDimension } from '../../types/campaign/social.ts';
import { ComponentType, type MemoryComponent, type TemplateComponent } from '../../types/components.types.ts';
import type { EntityId, GameState, HookOrigin, SecretCategory, SecretRecord } from '../../types/game-state.types.ts';
import { resolveTargetFeedTags, type SocialItemFilterMode } from '../../utils/social_action_profiles.ts';
import { evaluateActorBondExclusivityBreaches } from './exclusivity.ts';
import { addOpinionModifier, adjustDirectedSocialAxis } from './social_graph.system.ts';

/** Normalized giftable inventory entry shape. */
export interface GiftableInventoryEntry {
  readonly itemEntityId: EntityId;
  readonly itemId: string;
  readonly displayName: string;
  readonly tags: ReadonlyArray<string>;
}

/** Strategy unit filtering gift/feed items and providing missing-item copy. */
export interface SocialItemFilterStrategy {
  readonly filterItems: (
    state: Readonly<GameState>,
    targetId: EntityId,
    rawGiftable: ReadonlyArray<GiftableInventoryEntry>
  ) => ReadonlyArray<GiftableInventoryEntry>;
  readonly missingHeadText: string;
  readonly missingReason: string;
}

/** Exhaustive item-filter strategy map keyed by `SocialItemFilterMode`. */
export const ITEM_FILTER_STRATEGIES: Readonly<Record<SocialItemFilterMode, SocialItemFilterStrategy>> = {
  any_gift: {
    filterItems: (_state, _targetId, rawGiftable) => rawGiftable,
    missingHeadText: 'No Gift',
    missingReason: 'You have no suitable gift item in your inventory.'
  },
  target_feed_tags: {
    filterItems: (state, targetId, rawGiftable) => {
      const targetTplId = (getComponent(state, targetId, ComponentType.Template) as TemplateComponent | undefined)
        ?.templateId;
      const targetTpl = targetTplId ? state.campaign.entities[targetTplId] : undefined;
      const feedTags = resolveTargetFeedTags(targetTpl);
      return rawGiftable.filter((item) => item.tags.some((t) => feedTags.includes(t)));
    },
    missingHeadText: 'No Food',
    missingReason: 'You have no suitable food item to feed this creature.'
  }
};

/** Context passed to `SecretCategoryHandler.applyPostExposeFallout`. */
export interface SecretExposeFalloutContext {
  readonly initiatorId: EntityId;
  readonly targetId: EntityId;
  readonly chosenSecret: SecretRecord;
}

/** Self-contained strategy unit governing `expose_secret` fallout per `SecretCategory`. */
export interface SecretCategoryHandler {
  readonly resolveScandalTargetFaction: (
    subjectFaction: string | undefined,
    accompliceFaction: string | undefined
  ) => string | undefined;
  readonly excludeTargetFromWitnesses: boolean;
  readonly applyPostExposeFallout: (state: GameState, ctx: SecretExposeFalloutContext) => GameState;
}

function createStandardSecretCategoryHandler(): SecretCategoryHandler {
  return {
    resolveScandalTargetFaction: (subjectFaction) => subjectFaction,
    excludeTargetFromWitnesses: false,
    applyPostExposeFallout: (state) => state
  };
}

/** Exhaustive polymorphic registry keyed by `SecretCategory`. */
export const SECRET_CATEGORY_HANDLERS: Readonly<Record<SecretCategory, SecretCategoryHandler>> = {
  crime: {
    resolveScandalTargetFaction: (subjectFaction, accompliceFaction) => accompliceFaction ?? subjectFaction,
    excludeTargetFromWitnesses: false,
    applyPostExposeFallout: (state) => state
  },
  taboo: createStandardSecretCategoryHandler(),
  exclusivity_breach: {
    resolveScandalTargetFaction: (subjectFaction) => subjectFaction,
    excludeTargetFromWitnesses: true,
    applyPostExposeFallout: (state, { chosenSecret, targetId }) => {
      if (chosenSecret.accompliceEntityId === undefined) return state;
      let nextState = state;
      const dims: ExclusivityDimension[] = [];
      if (chosenSecret.deedTags.includes('exclusivity:emotional')) dims.push('emotional');
      if (chosenSecret.deedTags.includes('exclusivity:physical')) dims.push('physical');
      const evalDims: ReadonlyArray<ExclusivityDimension> = dims.length > 0 ? dims : ['emotional', 'physical'];
      const notifiedPartners = new Set<EntityId>();
      for (const dim of evalDims) {
        const breaches = evaluateActorBondExclusivityBreaches(
          nextState,
          targetId,
          chosenSecret.accompliceEntityId,
          dim
        );
        for (const breach of breaches) {
          if (breach.actorWhoBreachedId !== targetId) continue;
          const partnerId = breach.aggrievedPartnerId;
          if (notifiedPartners.has(partnerId)) continue;
          notifiedPartners.add(partnerId);

          for (const [axisKey, delta] of Object.entries(breach.breachAxisDeltas)) {
            if (delta === 0) continue;
            nextState = adjustDirectedSocialAxis(nextState, partnerId, targetId, axisKey, delta);
          }
          nextState = addOpinionModifier(nextState, partnerId, targetId, {
            modifierId: breach.breachModifierId,
            label: breach.breachModifierLabel,
            value: breach.breachOpinionValue,
            decayPerDay: 1,
            maxStacks: 2
          });
          if (breach.witnessAddsPersonalGrudge) {
            const partnerMem = getComponent(nextState, partnerId, ComponentType.Memory) as MemoryComponent | undefined;
            if (partnerMem && !partnerMem.grudges.includes(String(targetId))) {
              nextState = addComponent(nextState, partnerId, {
                ...partnerMem,
                grudges: [...partnerMem.grudges, String(targetId)],
                timesBetrayed: (partnerMem.timesBetrayed ?? 0) + 1
              });
            }
          }
        }
      }
      return nextState;
    }
  },
  scheme: createStandardSecretCategoryHandler(),
  oath_breach: createStandardSecretCategoryHandler(),
  custom: createStandardSecretCategoryHandler()
};

/**
 * Formats a diegetic dialogue hub option label for a `HookRecord` leverage origin.
 *
 * @param origin Hook origin (`blackmail`, `favor`, `oath`, `debt`, `scheme_leverage`).
 * @param baseActionName Optional underlying action name when used as an inline leverage boost.
 * @returns Diegetic option label.
 */
export function formatDiegeticLeverageOptionLabel(origin: HookOrigin, baseActionName?: string): string {
  switch (origin) {
    case 'blackmail':
      return baseActionName ? `${baseActionName} — Hint at Their Secret` : 'Hold Their Secret Over Them';
    case 'favor':
      return baseActionName ? `${baseActionName} — Remind Them of Your Favor` : 'Call In Your Favor';
    case 'oath':
      return baseActionName ? `${baseActionName} — Invoke Their Oath` : 'Invoke Their Sworn Oath';
    case 'debt':
      return baseActionName ? `${baseActionName} — Remind Them of Their Debt` : 'Call In Their Debt';
    case 'scheme_leverage':
      return baseActionName ? `${baseActionName} — Press Your Advantage` : 'Press Your Advantage';
    default: {
      const _exhaustive: never = origin;
      return _exhaustive;
    }
  }
}
