import { parseSuspendStatusKey } from '../../constants/protocol_keys.constants.ts';
import { getComponent } from '../../core/ecs/ecs_core.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import type { ConditionFlagDefinition } from '../../types/campaign/vocabularies.ts';
import type { StatusStackingMode } from '../../types/campaign/entity.ts';
import {
  ComponentType,
  type ActiveStatusAbilityDamageAbsorption,
  type ActiveStatusAuraAnchor,
  type ActiveStatusBreathModeDescriptor,
  type ActiveStatusContingency,
  type ActiveStatusDecoyPool,
  type ActiveStatusDischargePayload,
  type ActiveStatusEffect,
  type ActiveStatusIllusionMask,
  type ActiveStatusDeclaredRollBonus,
  type ActiveStatusExpireStoredPhaseAbilityLoss,
  type ActiveStatusFreeMetamagicGrant,
  type ActiveStatusModifierEntry,
  type ActiveStatusMovementStepDamage,
  type ActiveStatusNaturalWeaponGrant,
  type ActiveStatusOngoingBurn,
  type ActiveStatusTriggerRelease,
  type ResourceRefreshCycle,
  type StatusEffectPolarity,
  type StatusEffectsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { resolveMergedVocabulary } from '../../utils/vocabulary_registry.ts';

/**
 * Optional rich metadata attached when registering a dynamic `ActiveStatusEffect`
 * (such as timed spell buffs, debuffs, or ruleset conditions).
 */
export interface ActiveStatusEffectMetadata {
  readonly displayName?: string | undefined;
  readonly summary?: string | undefined;
  readonly polarity?: StatusEffectPolarity | undefined;
  readonly color?: string | undefined;
  readonly sourcePath?: string | undefined;
  readonly casterLevel?: number | undefined;
  readonly linkedConditionId?: string | undefined;
  readonly grantedTags?: ReadonlyArray<string> | undefined;
  readonly isPermanent?: boolean | undefined;
  readonly stackingMode?: StatusStackingMode | undefined;
  readonly replaceExisting?: boolean | undefined;
  readonly breakOnHitSourceEntityId?: EntityId | undefined;
  readonly contingency?: ActiveStatusContingency | undefined;
  readonly dischargePayload?: ActiveStatusDischargePayload | undefined;
  readonly dynamicEnergyResistances?: Readonly<Record<string, number>> | undefined;
  readonly energyAbsorptionRemaining?: Readonly<Record<string, number>> | undefined;
  readonly remainingTurnLevels?: number | undefined;
  readonly modalRequiredStanceTag?: string | undefined;
  readonly expireTurningWhenDepleted?: boolean | undefined;
  readonly modalSpellId?: string | undefined;
  readonly activeModeId?: string | undefined;
  readonly grantedBreathModes?: ReadonlyArray<ActiveStatusBreathModeDescriptor> | undefined;
  readonly ongoingBurn?: ActiveStatusOngoingBurn | undefined;
  readonly declaredRollBonus?: ActiveStatusDeclaredRollBonus | undefined;
  readonly dismissible?: boolean | undefined;
  readonly remainingCharges?: number | undefined;
  readonly maxCharges?: number | undefined;
  readonly chargeRefreshCycle?: ResourceRefreshCycle | undefined;
  readonly triggerRelease?: ActiveStatusTriggerRelease | undefined;
  readonly sightAnchoredToEntityId?: EntityId | undefined;
  readonly afterSightLostRounds?: number | undefined;
  readonly sightLostRemainingRounds?: number | undefined;
  readonly progressionState?: ActiveStatusEffect['progressionState'] | undefined;
  readonly baseStatusId?: string | undefined;
  readonly allowMultipleInstances?: boolean | undefined;
  readonly onExpireConditionId?: string | undefined;
  readonly onExpireDurationRounds?: number | undefined;
  readonly onExpireSuppressedByTags?: ReadonlyArray<string> | undefined;
  readonly saveReplacementRoll?: number | undefined;
  readonly saveReplacementEffectTagsAny?: ReadonlyArray<string> | undefined;
  readonly auraAnchor?: ActiveStatusAuraAnchor | undefined;
  readonly grantedModifiers?: ReadonlyArray<ActiveStatusModifierEntry> | undefined;
  readonly ageYearsDelta?: number | undefined;
  readonly ageStageOffset?: number | undefined;
  readonly grantedTempHpAmount?: number | undefined;
  readonly abilityDamageAbsorptionRemaining?: ActiveStatusAbilityDamageAbsorption | undefined;
  readonly breaksOnHostileAction?: boolean | undefined;
  readonly decoyPool?: ActiveStatusDecoyPool | undefined;
  readonly onMovementStepDamage?: ActiveStatusMovementStepDamage | undefined;
  readonly illusionMask?: ActiveStatusIllusionMask | undefined;
  readonly clearOnFullHp?: boolean | undefined;
  readonly sharedSquareAnchorEntityId?: EntityId | undefined;
  readonly grantedNaturalWeapons?: ReadonlyArray<ActiveStatusNaturalWeaponGrant> | undefined;
  readonly freeMetamagicNextSpell?: ActiveStatusFreeMetamagicGrant | undefined;
  readonly immuneCapabilityIds?: ReadonlyArray<string> | undefined;
  readonly onExpireStoredPhaseAbilityLoss?: ActiveStatusExpireStoredPhaseAbilityLoss | undefined;
}

/** Built-in Console condition flag semantics extended declaratively via `campaign.conditionFlags`. */
export const DEFAULT_CONDITION_FLAGS: Readonly<Record<string, ConditionFlagDefinition>> = {
  skip_turn: {
    id: 'skip_turn',
    label: 'Skip Turn',
    skipsTurn: true,
    blocksActions: true,
    blocksMovement: true,
    blocksReactions: true
  },
  cannot_act: {
    id: 'cannot_act',
    label: 'Cannot Act',
    skipsTurn: false,
    blocksActions: true,
    blocksMovement: false,
    blocksReactions: true
  },
  immobilized: {
    id: 'immobilized',
    label: 'Immobilized',
    skipsTurn: false,
    blocksActions: false,
    blocksMovement: true
  },
  silenced: {
    id: 'silenced',
    label: 'Silenced',
    skipsTurn: false,
    blocksActions: false,
    blocksMovement: false
  },
  blinded: {
    id: 'blinded',
    label: 'Blinded',
    skipsTurn: false,
    blocksActions: false,
    blocksMovement: false
  },
  paralyzed: {
    id: 'paralyzed',
    label: 'Paralyzed',
    skipsTurn: true,
    blocksActions: true,
    blocksMovement: true,
    blocksReactions: true
  },
  stunned: {
    id: 'stunned',
    label: 'Stunned',
    skipsTurn: true,
    blocksActions: true,
    blocksMovement: true,
    blocksReactions: true
  },
  unconscious: {
    id: 'unconscious',
    label: 'Unconscious',
    skipsTurn: true,
    blocksActions: true,
    blocksMovement: true,
    blocksReactions: true
  },
  helpless: {
    id: 'helpless',
    label: 'Helpless',
    skipsTurn: true,
    blocksActions: true,
    blocksMovement: true,
    blocksReactions: true
  },
  dying: {
    id: 'dying',
    label: 'Dying',
    skipsTurn: true,
    blocksActions: true,
    blocksMovement: true,
    blocksReactions: true
  },
  cowering: {
    id: 'cowering',
    label: 'Cowering',
    skipsTurn: false,
    blocksActions: true,
    blocksMovement: true,
    blocksReactions: true,
    statusIdsAny: ['cowering'],
    tagsAny: ['condition:cowering']
  },
  forced_flee: {
    id: 'forced_flee',
    label: 'Forced Flee',
    skipsTurn: false,
    blocksActions: false,
    blocksMovement: false,
    causesForcedFlee: true,
    statusIdsAny: ['forced_flee', 'turned'],
    tagsAny: ['condition:forced_flee', 'condition:turned']
  },
  invisible: {
    id: 'invisible',
    label: 'Invisible',
    skipsTurn: false,
    blocksActions: false,
    blocksMovement: false,
    grantsInvisibility: true,
    statusIdsAny: ['invisible', 'invisible_active'],
    tagsAny: ['condition:invisible', 'trait:invisible']
  },
  knocked_down: {
    id: 'knocked_down',
    label: 'Knocked Down',
    skipsTurn: false,
    blocksActions: false,
    blocksMovement: false,
    statusIdsAny: ['knocked_down'],
    tagsAny: ['condition:knocked_down']
  },
  calmed: {
    id: 'calmed',
    label: 'Calmed',
    skipsTurn: false,
    blocksActions: false,
    blocksMovement: false,
    blocksAttacks: true,
    statusIdsAny: ['calmed'],
    tagsAny: ['condition:calmed']
  },
  pinned: {
    id: 'pinned',
    label: 'Pinned',
    skipsTurn: false,
    blocksActions: false,
    blocksMovement: true,
    statusIdsAny: ['pinned'],
    tagsAny: ['condition:pinned']
  },
  confused: {
    id: 'confused',
    label: 'Confused',
    skipsTurn: false,
    blocksActions: false,
    blocksMovement: false,
    causesConfusion: true,
    statusIdsAny: ['confused'],
    tagsAny: ['condition:confused']
  }
};

/** Resolved aggregate behavioral semantics projected from an actor's active non-suspended condition flags. */
export interface ResolvedActorConditionSemantics {
  readonly activeFlags: ReadonlyArray<string>;
  readonly skipsTurn: boolean;
  readonly blocksActions: boolean;
  readonly blocksMovement: boolean;
  readonly blocksAttacks: boolean;
  readonly blocksReactions: boolean;
  readonly causesForcedFlee: boolean;
  readonly causesConfusion: boolean;
  readonly forcedFleeSourceEntityId?: EntityId | undefined;
  readonly grantsInvisibility: boolean;
  readonly statModifiers: Readonly<Record<string, number>>;
}

/**
 * Resolves the merged condition flag registry (`DEFAULT_CONDITION_FLAGS` + `campaign.conditionFlags`).
 *
 * @param campaign Optional CampaignData declaring custom condition flags.
 * @returns Merged condition flag definition dictionary.
 */
export function resolveConditionFlags(
  campaign?: Readonly<CampaignData>
): Readonly<Record<string, ConditionFlagDefinition>> {
  return resolveMergedVocabulary(DEFAULT_CONDITION_FLAGS, campaign?.conditionFlags);
}

/** Precomputed strict suspension sets separating tag-based and effect-ID-based wards. */
export interface SuspendedStatusSets {
  readonly tags: ReadonlySet<string>;
  readonly effects: ReadonlySet<string>;
}

/** Collects active status-ward suppression tags and effect IDs from `activeEffects`. */
export function collectSuspendedStatusSets(activeEffects: ReadonlyArray<ActiveStatusEffect>): SuspendedStatusSets {
  const tags = new Set<string>();
  const effects = new Set<string>();
  for (const eff of activeEffects) {
    if (!eff.grantedTags) continue;
    for (const rawTag of eff.grantedTags) {
      const parsed = parseSuspendStatusKey(rawTag);
      if (!parsed) continue;
      if (parsed.kind === 'effect') {
        effects.add(parsed.value);
      } else {
        tags.add(parsed.value);
      }
    }
  }
  return { tags, effects };
}

/** Checks whether `active` is currently suspended by any active status ward. */
export function isStatusEffectSuspended(
  active: ActiveStatusEffect,
  def: GameState['campaign']['status'][string] | undefined,
  suspended: SuspendedStatusSets
): boolean {
  if (suspended.tags.size === 0 && suspended.effects.size === 0) return false;
  if (def?.unsuspendable === true) return false;
  if (active.grantedTags?.some((t) => parseSuspendStatusKey(t) !== undefined)) {
    return false;
  }

  if (
    suspended.effects.has(active.effectId) ||
    (active.baseStatusId !== undefined && suspended.effects.has(active.baseStatusId))
  ) {
    return true;
  }

  if (suspended.tags.size > 0) {
    if (def?.tags) {
      for (const t of def.tags) {
        const normalized = t.startsWith('effect:') ? t : `effect:${t}`;
        if (suspended.tags.has(t) || suspended.tags.has(normalized)) {
          return true;
        }
      }
    }
    if (active.grantedTags) {
      for (const t of active.grantedTags) {
        const normalized = t.startsWith('effect:') ? t : `effect:${t}`;
        if (suspended.tags.has(t) || suspended.tags.has(normalized)) {
          return true;
        }
      }
    }
  }

  return false;
}

/**
 * Evaluates all active non-suspended status effects on `entityId` and resolves their merged
 * behavioral condition semantics (`skipsTurn`, `blocksActions`, `blocksMovement`, `blocksReactions`,
 * and additive `statModifiers`) from `DEFAULT_CONDITION_FLAGS` + `campaign.conditionFlags`.
 *
 * @param state Readonly GameState.
 * @param entityId Target actor EntityId.
 * @returns Aggregated `ResolvedActorConditionSemantics`.
 */
export function resolveActorConditionSemantics(
  state: Readonly<GameState>,
  entityId: EntityId
): ResolvedActorConditionSemantics {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const activeEffects = statuses?.activeEffects ?? [];
  const ruleset = state.campaign ? getActiveRuleset(state as GameState) : undefined;
  const cartridgeConditionIds = ruleset?.getActorConditionFlagIds?.(state, entityId) ?? [];

  if (activeEffects.length === 0 && cartridgeConditionIds.length === 0) {
    return {
      activeFlags: [],
      skipsTurn: false,
      blocksActions: false,
      blocksMovement: false,
      blocksAttacks: false,
      blocksReactions: false,
      causesForcedFlee: false,
      causesConfusion: false,
      grantsInvisibility: false,
      statModifiers: {}
    };
  }

  const registry = resolveConditionFlags(state.campaign);
  const registryEntries = Object.values(registry);
  const suspended = collectSuspendedStatusSets(activeEffects);
  const activeFlagSet = new Set<string>();
  let skipsTurn = false;
  let blocksActions = false;
  let blocksMovement = false;
  let blocksAttacks = false;
  let blocksReactions = false;
  let causesForcedFlee = false;
  let causesConfusion = false;
  let forcedFleeSourceEntityId: EntityId | undefined;
  let grantsInvisibility = false;
  const statModifiers: Record<string, number> = {};

  const accumulateFlag = (flagId: string, sourceEntityId?: EntityId): void => {
    const flagDef = registry[flagId];
    if (flagDef?.causesForcedFlee === true && forcedFleeSourceEntityId === undefined && sourceEntityId !== undefined) {
      forcedFleeSourceEntityId = sourceEntityId;
    }
    if (activeFlagSet.has(flagId)) return;
    activeFlagSet.add(flagId);
    if (!flagDef) return;
    if (flagDef.skipsTurn === true) skipsTurn = true;
    if (flagDef.blocksActions === true) blocksActions = true;
    if (flagDef.blocksMovement === true) blocksMovement = true;
    if (flagDef.blocksAttacks === true) blocksAttacks = true;
    if (flagDef.blocksReactions === true) blocksReactions = true;
    if (flagDef.causesForcedFlee === true) causesForcedFlee = true;
    if (flagDef.causesConfusion === true) causesConfusion = true;
    if (flagDef.grantsInvisibility === true) grantsInvisibility = true;
    if (flagDef.statModifiers) {
      for (const [statKey, delta] of Object.entries(flagDef.statModifiers)) {
        statModifiers[statKey] = (statModifiers[statKey] ?? 0) + delta;
      }
    }
  };

  for (const eff of activeEffects) {
    const def = state.campaign.status[eff.baseStatusId ?? eff.effectId];
    if (isStatusEffectSuspended(eff, def, suspended)) continue;

    if (def?.flags?.skipTurn === true) {
      accumulateFlag('skip_turn', eff.sourceEntityId);
    }
    if (def?.flags?.confused === true) {
      accumulateFlag('confused', eff.sourceEntityId);
    }
    if (def?.conditionFlags) {
      for (const flagId of def.conditionFlags) {
        accumulateFlag(flagId, eff.sourceEntityId);
      }
    }
    if (eff.linkedConditionId && registry[eff.linkedConditionId] !== undefined) {
      accumulateFlag(eff.linkedConditionId, eff.sourceEntityId);
    }
    for (const flagDef of registryEntries) {
      if (flagDef.statusIdsAny && flagDef.statusIdsAny.includes(eff.effectId)) {
        accumulateFlag(flagDef.id, eff.sourceEntityId);
        continue;
      }
      if (flagDef.tagsAny && flagDef.tagsAny.length > 0) {
        const effTags = [...(def?.tags ?? []), ...(eff.grantedTags ?? [])];
        if (flagDef.tagsAny.some((tag) => effTags.includes(tag))) {
          accumulateFlag(flagDef.id, eff.sourceEntityId);
        }
      }
    }
  }

  for (const condId of cartridgeConditionIds) {
    if (registry[condId] !== undefined) {
      accumulateFlag(condId);
      continue;
    }
    const condTag = `condition:${condId}`;
    for (const flagDef of registryEntries) {
      if (
        (flagDef.statusIdsAny && flagDef.statusIdsAny.includes(condId)) ||
        (flagDef.tagsAny && flagDef.tagsAny.includes(condTag))
      ) {
        accumulateFlag(flagDef.id);
      }
    }
  }

  return {
    activeFlags: Array.from(activeFlagSet),
    skipsTurn,
    blocksActions,
    blocksMovement,
    blocksAttacks,
    blocksReactions,
    causesForcedFlee,
    causesConfusion,
    ...(forcedFleeSourceEntityId !== undefined ? { forcedFleeSourceEntityId } : {}),
    grantsInvisibility,
    statModifiers
  };
}

const MIN_STATUS_SPEED_MULTIPLIER = 0.1;
const MAX_STATUS_SPEED_MULTIPLIER = 10;

/**
 * Resolves the compounded movement speed multiplier from all active, non-suspended
 * status effects on `entityId` that declare `movementSpeedMultiplier` (defaults to `1`).
 *
 * @param state Readonly GameState.
 * @param entityId Target actor EntityId.
 * @returns Clamped multiplicative speed factor in `[0.1, 10]` (`1` when unaffected).
 */
export function resolveStatusMovementSpeedMultiplier(state: Readonly<GameState>, entityId: EntityId): number {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const activeEffects = statuses?.activeEffects ?? [];
  if (activeEffects.length === 0) return 1;

  const suspended = collectSuspendedStatusSets(activeEffects);
  let multiplier = 1;
  let hasAny = false;
  for (const eff of activeEffects) {
    if (eff.duration <= 0 && eff.isPermanent !== true) continue;
    const def = state.campaign.status[eff.baseStatusId ?? eff.effectId];
    if (isStatusEffectSuspended(eff, def, suspended)) continue;
    if (def?.movementSpeedMultiplier !== undefined && def.movementSpeedMultiplier > 0) {
      multiplier *= def.movementSpeedMultiplier;
      hasAny = true;
    }
  }
  if (!hasAny) return 1;
  return Math.min(MAX_STATUS_SPEED_MULTIPLIER, Math.max(MIN_STATUS_SPEED_MULTIPLIER, multiplier));
}

/**
 * Checks whether any active non-suspended status effect or condition flag on this entity skips its turn.
 *
 * @param state The current GameState.
 * @param entityId The entity to check.
 * @returns `true` if the entity should skip its turn.
 */
export function shouldSkipTurn(state: GameState, entityId: EntityId): boolean {
  return resolveActorConditionSemantics(state, entityId).skipsTurn;
}
