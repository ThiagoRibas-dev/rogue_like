import {
  CONSOLE_DAMAGE_TAG,
  MAX_EXPIRED_STATUS_HISTORY,
  parseSuspendStatusKey
} from '../constants/protocol_keys.constants.ts';
import { addComponent, getComponent, isPlayerEntity } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { getRuleset } from '../rulesets/registry.ts';
import type { CampaignData } from '../types/campaign.types.ts';
import type { ConditionFlagDefinition } from '../types/campaign/vocabularies.ts';
import {
  ComponentType,
  type ActiveStatusBreathModeDescriptor,
  type ActiveStatusContingency,
  type ActiveStatusDischargePayload,
  type ActiveStatusEffect,
  type ActiveStatusOngoingBurn,
  type DamageComponent,
  type DamageInstance,
  type ExpiredStatusEffectRecord,
  type FighterComponent,
  type InteractionChain,
  type StatusEffectExpiryReason,
  type StatusEffectPolarity,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent,
  type TagsComponent
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { rollDeterministicDice } from '../utils/dice.ts';
import { getEffectiveStats } from '../utils/stats.ts';
import { resolveMergedVocabulary } from '../utils/vocabulary_registry.ts';
import { resolveGravityForEntity } from './gravity.system.ts';
import { appendInteractionFrame, createInteractionChain } from './interaction_provenance.system.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';

/** Standard d20 expression used by Console default secondary-stage saving throws. */
const CONSOLE_SECONDARY_SAVE_DICE = '1d20';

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
  readonly replaceExisting?: boolean | undefined;
  readonly breakOnHitSourceEntityId?: EntityId | undefined;
  readonly contingency?: ActiveStatusContingency | undefined;
  readonly dischargePayload?: ActiveStatusDischargePayload | undefined;
  readonly dynamicEnergyResistances?: Readonly<Record<string, number>> | undefined;
  readonly remainingTurnLevels?: number | undefined;
  readonly modalRequiredStanceTag?: string | undefined;
  readonly expireTurningWhenDepleted?: boolean | undefined;
  readonly modalSpellId?: string | undefined;
  readonly activeModeId?: string | undefined;
  readonly grantedBreathModes?: ReadonlyArray<ActiveStatusBreathModeDescriptor> | undefined;
  readonly ongoingBurn?: ActiveStatusOngoingBurn | undefined;
  readonly pendingSecondarySave?: ActiveStatusEffect['pendingSecondarySave'] | undefined;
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
  }
};

/** Resolved aggregate behavioral semantics projected from an actor's active non-suspended condition flags. */
export interface ResolvedActorConditionSemantics {
  readonly activeFlags: ReadonlyArray<string>;
  readonly skipsTurn: boolean;
  readonly blocksActions: boolean;
  readonly blocksMovement: boolean;
  readonly blocksReactions: boolean;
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
interface SuspendedStatusSets {
  readonly tags: ReadonlySet<string>;
  readonly effects: ReadonlySet<string>;
}

function collectSuspendedStatusSets(activeEffects: ReadonlyArray<ActiveStatusEffect>): SuspendedStatusSets {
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

function isStatusEffectSuspended(
  active: ActiveStatusEffect,
  def: GameState['campaign']['status'][string] | undefined,
  suspended: SuspendedStatusSets
): boolean {
  if (suspended.tags.size === 0 && suspended.effects.size === 0) return false;
  if (def?.unsuspendable === true) return false;
  if (active.grantedTags?.some((t) => parseSuspendStatusKey(t) !== undefined)) {
    return false;
  }

  // Strict effect-ID channel: only `suspend_status_effect:<effectId>` matches effect IDs
  if (suspended.effects.has(active.effectId)) {
    return true;
  }

  // Strict tag channel: only `suspend_status_tag:<tag>` matches declared tags or grantedTags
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
  if (!statuses || statuses.activeEffects.length === 0) {
    return {
      activeFlags: [],
      skipsTurn: false,
      blocksActions: false,
      blocksMovement: false,
      blocksReactions: false,
      statModifiers: {}
    };
  }

  const registry = resolveConditionFlags(state.campaign);
  const registryEntries = Object.values(registry);
  const suspended = collectSuspendedStatusSets(statuses.activeEffects);
  const activeFlagSet = new Set<string>();
  let skipsTurn = false;
  let blocksActions = false;
  let blocksMovement = false;
  let blocksReactions = false;
  const statModifiers: Record<string, number> = {};

  const accumulateFlag = (flagId: string): void => {
    if (activeFlagSet.has(flagId)) return;
    activeFlagSet.add(flagId);
    const flagDef = registry[flagId];
    if (!flagDef) return;
    if (flagDef.skipsTurn === true) skipsTurn = true;
    if (flagDef.blocksActions === true) blocksActions = true;
    if (flagDef.blocksMovement === true) blocksMovement = true;
    if (flagDef.blocksReactions === true) blocksReactions = true;
    if (flagDef.statModifiers) {
      for (const [statKey, delta] of Object.entries(flagDef.statModifiers)) {
        statModifiers[statKey] = (statModifiers[statKey] ?? 0) + delta;
      }
    }
  };

  for (const eff of statuses.activeEffects) {
    const def = state.campaign.status[eff.effectId];
    if (isStatusEffectSuspended(eff, def, suspended)) continue;

    if (def?.flags?.skipTurn === true) {
      accumulateFlag('skip_turn');
    }
    if (def?.conditionFlags) {
      for (const flagId of def.conditionFlags) {
        accumulateFlag(flagId);
      }
    }
    if (eff.linkedConditionId && registry[eff.linkedConditionId] !== undefined) {
      accumulateFlag(eff.linkedConditionId);
    }
    for (const flagDef of registryEntries) {
      if (flagDef.statusIdsAny && flagDef.statusIdsAny.includes(eff.effectId)) {
        accumulateFlag(flagDef.id);
        continue;
      }
      if (flagDef.tagsAny && flagDef.tagsAny.length > 0) {
        const effTags = [...(def?.tags ?? []), ...(eff.grantedTags ?? [])];
        if (flagDef.tagsAny.some((tag) => effTags.includes(tag))) {
          accumulateFlag(flagDef.id);
        }
      }
    }
  }

  return {
    activeFlags: Array.from(activeFlagSet),
    skipsTurn,
    blocksActions,
    blocksMovement,
    blocksReactions,
    statModifiers
  };
}

function appendExpiredStatusHistory(
  existingHistory: ReadonlyArray<ExpiredStatusEffectRecord> | undefined,
  expiredEffects: ReadonlyArray<ActiveStatusEffect>,
  expiredTurn: number,
  reason: StatusEffectExpiryReason
): ReadonlyArray<ExpiredStatusEffectRecord> {
  if (expiredEffects.length === 0) {
    return existingHistory ?? [];
  }
  const appended: ExpiredStatusEffectRecord[] = expiredEffects.map((eff) => ({
    effectId: eff.effectId,
    expiredTurn,
    reason,
    ...(eff.sourceEntityId !== undefined ? { sourceEntityId: eff.sourceEntityId } : {})
  }));
  const combined = [...(existingHistory ?? []), ...appended];
  if (combined.length <= MAX_EXPIRED_STATUS_HISTORY) {
    return combined;
  }
  return combined.slice(combined.length - MAX_EXPIRED_STATUS_HISTORY);
}

function commitStatusEffectsComponent(
  state: GameState,
  entityId: EntityId,
  activeEffects: ReadonlyArray<ActiveStatusEffect>,
  expiredHistory: ReadonlyArray<ExpiredStatusEffectRecord>
): GameState {
  const nextStatuses: StatusEffectsComponent = {
    type: ComponentType.StatusEffects,
    activeEffects,
    ...(expiredHistory.length > 0 ? { expiredHistory } : {})
  };
  return addComponent(state, entityId, nextStatuses);
}

function collectActorStanceTagsWithoutCycle(state: Readonly<GameState>, entityId: EntityId): ReadonlySet<string> {
  const tags = new Set<string>();
  const rawTags = getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined;
  if (rawTags) {
    for (const t of rawTags.tags) tags.add(t);
  }
  const doctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const activeGroups = doctrine?.activeStanceGroups ?? {};
  const declaredGroups = state.campaign?.stanceGroups ?? {};
  for (const [groupId, stanceId] of Object.entries(activeGroups)) {
    tags.add(`stance:${groupId}:${stanceId}`);
    const opt = declaredGroups[groupId]?.options.find((o) => o.id === stanceId);
    if (opt?.grantsSelfTag) tags.add(opt.grantsSelfTag);
    for (const extra of opt?.grantsSelfTags ?? []) tags.add(extra);
  }
  for (const [groupId, groupDef] of Object.entries(declaredGroups)) {
    if (activeGroups[groupId] !== undefined) continue;
    for (const opt of groupDef.options) {
      if (opt.isDefaultInGroup === true) {
        tags.add(`stance:${groupId}:${opt.id}`);
        if (opt.grantsSelfTag) tags.add(opt.grantsSelfTag);
        for (const extra of opt.grantsSelfTags ?? []) tags.add(extra);
      }
    }
  }
  return tags;
}

/**
 * Removes any active status effects on `actorId` whose `modalRequiredStanceTag` is no longer present
 * among the actor's active stance/self tags, recording each removed effect in `expiredHistory`
 * with `reason: 'stance_lost'`.
 *
 * @param state Current immutable GameState.
 * @param actorId Actor whose modal stance-bound effects should be checked.
 * @returns Updated GameState and removed effect IDs.
 */
export function pruneStatusEffectsMissingRequiredStance(
  state: GameState,
  actorId: EntityId
): { readonly state: GameState; readonly prunedEffectIds: ReadonlyArray<string> } {
  const statuses = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) {
    return { state, prunedEffectIds: [] };
  }

  const hasAnyStanceRequirement = statuses.activeEffects.some((e) => e.modalRequiredStanceTag !== undefined);
  if (!hasAnyStanceRequirement) {
    return { state, prunedEffectIds: [] };
  }

  const activeStanceTags = collectActorStanceTagsWithoutCycle(state, actorId);
  const kept: ActiveStatusEffect[] = [];
  const pruned: ActiveStatusEffect[] = [];

  for (const eff of statuses.activeEffects) {
    if (eff.modalRequiredStanceTag !== undefined && !activeStanceTags.has(eff.modalRequiredStanceTag)) {
      pruned.push(eff);
    } else {
      kept.push(eff);
    }
  }

  if (pruned.length === 0) {
    return { state, prunedEffectIds: [] };
  }

  const nextHistory = appendExpiredStatusHistory(statuses.expiredHistory, pruned, state.globalTurn || 0, 'stance_lost');
  let nextState = commitStatusEffectsComponent(state, actorId, kept, nextHistory);
  nextState = notifyExpiredStatusEffects(nextState, actorId, pruned);
  return {
    state: nextState,
    prunedEffectIds: pruned.map((e) => e.effectId)
  };
}

/**
 * Breaks any active status effects on `victimId` whose `breakOnHitSourceEntityId === attackerId`,
 * recording them in `expiredHistory` with `reason: 'broken_on_hit'` and notifying expiry hooks.
 *
 * @param state Current immutable GameState.
 * @param victimId Entity carrying status effects.
 * @param attackerId Source entity whose hit breaks matching effects.
 * @returns Updated GameState and broken effect IDs.
 */
export function breakStatusEffectsOnHitBySource(
  state: GameState,
  victimId: EntityId,
  attackerId: EntityId
): { readonly state: GameState; readonly brokenEffectIds: ReadonlyArray<string> } {
  const statuses = getComponent(state, victimId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) {
    return { state, brokenEffectIds: [] };
  }

  const kept: ActiveStatusEffect[] = [];
  const broken: ActiveStatusEffect[] = [];
  for (const eff of statuses.activeEffects) {
    if (eff.breakOnHitSourceEntityId === attackerId) {
      broken.push(eff);
    } else {
      kept.push(eff);
    }
  }

  if (broken.length === 0) {
    return { state, brokenEffectIds: [] };
  }

  const nextHistory = appendExpiredStatusHistory(
    statuses.expiredHistory,
    broken,
    state.globalTurn || 0,
    'broken_on_hit'
  );
  let nextState = commitStatusEffectsComponent(state, victimId, kept, nextHistory);
  nextState = notifyExpiredStatusEffects(nextState, victimId, broken);
  return {
    state: nextState,
    brokenEffectIds: broken.map((e) => e.effectId)
  };
}

/**
 * Removes a status effect by `effectId` from `entityId`, recording an `expiredHistory` entry
 * with `reason` (defaulting to `'removed'`).
 *
 * @param state Current immutable GameState.
 * @param entityId Target actor EntityId.
 * @param effectId Status effect ID to remove.
 * @param reason Expiry reason recorded in `expiredHistory`.
 * @returns Updated GameState.
 */
export function removeStatusEffect(
  state: GameState,
  entityId: EntityId,
  effectId: string,
  reason: StatusEffectExpiryReason = 'removed'
): GameState {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) return state;

  const kept: ActiveStatusEffect[] = [];
  const removed: ActiveStatusEffect[] = [];
  for (const eff of statuses.activeEffects) {
    if (eff.effectId === effectId) {
      removed.push(eff);
    } else {
      kept.push(eff);
    }
  }
  if (removed.length === 0) return state;

  const nextHistory = appendExpiredStatusHistory(statuses.expiredHistory, removed, state.globalTurn || 0, reason);
  let nextState = commitStatusEffectsComponent(state, entityId, kept, nextHistory);
  nextState = notifyExpiredStatusEffects(nextState, entityId, removed);
  return nextState;
}

/**
 * Evaluates a Console-default secondary stage for a multi-stage status effect (e.g., delayed poison)
 * when the active ruleset cartridge does not implement `resolveStatusSecondaryStage`.
 * Honors `def.resistedByStatusIds`, deterministic 1d20 save vs `def.secondarySaveDc`, and
 * `def.secondaryDamageFormula` (or flat `def.secondaryDamage`).
 *
 * @param state Current immutable GameState.
 * @param entityId Affected actor EntityId.
 * @param active ActiveStatusEffect instance.
 * @param def StatusEffectDefinition from campaign data.
 * @returns `{ state, resisted, damage }`.
 */
export function resolveConsoleSecondaryStatusStage(
  state: GameState,
  entityId: EntityId,
  active: ActiveStatusEffect,
  def: GameState['campaign']['status'][string]
): { readonly state: GameState; readonly resisted: boolean; readonly damage: number } {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const activeIds = new Set((statuses?.activeEffects ?? []).map((e) => e.effectId));

  if (def.resistedByStatusIds && def.resistedByStatusIds.some((id) => activeIds.has(id))) {
    const actorName = resolveEntityDisplayName(state, entityId, 'Creature');
    const nextState = addMessage(
      state,
      `${actorName} resists the secondary stage of ${active.displayName ?? def.name}.`,
      MessageLogCategory.System
    );
    return { state: nextState, resisted: true, damage: 0 };
  }

  if (def.secondarySaveDc !== undefined) {
    const stats = getEffectiveStats(state, entityId);
    const saveBonus = Math.floor(stats.defense / 2);
    const roll = rollDeterministicDice(CONSOLE_SECONDARY_SAVE_DICE);
    if (roll + saveBonus >= def.secondarySaveDc) {
      const actorName = resolveEntityDisplayName(state, entityId, 'Creature');
      const nextState = addMessage(
        state,
        `${actorName} saves against the secondary stage of ${active.displayName ?? def.name} (${roll + saveBonus} vs DC ${def.secondarySaveDc}).`,
        MessageLogCategory.System
      );
      return { state: nextState, resisted: true, damage: 0 };
    }
  }

  let damage = 0;
  if (def.secondaryDamageFormula !== undefined && def.secondaryDamageFormula.trim().length > 0) {
    damage = rollDeterministicDice(def.secondaryDamageFormula);
  } else if (def.secondaryDamage !== undefined && def.secondaryDamage > 0) {
    damage = def.secondaryDamage;
  }

  return { state, resisted: false, damage };
}

/**
 * Returns `true` when at least one active, non-suspended status effect on `entityId` requires per-turn
 * evaluation (`perTurnDamage`, `perTurnHeal`, or an unresolved `secondaryTriggerAfterTurns`).
 */
export function hasPerTurnStatusActivity(state: Readonly<GameState>, entityId: EntityId): boolean {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) return false;
  const suspended = collectSuspendedStatusSets(statuses.activeEffects);

  return statuses.activeEffects.some((eff) => {
    const def = state.campaign.status[eff.effectId];
    if (!def) return false;
    if (isStatusEffectSuspended(eff, def, suspended)) return false;
    const hasPerTurnTick = (def.perTurnDamage ?? 0) > 0 || (def.perTurnHeal ?? 0) > 0;
    const hasPendingSecondary = def.secondaryTriggerAfterTurns !== undefined && eff.secondaryResolved !== true;
    return hasPerTurnTick || hasPendingSecondary;
  });
}

function buildExpiryMessage(state: Readonly<GameState>, active: ActiveStatusEffect): string {
  if (active.displayName) {
    return `${active.displayName} has worn off.`;
  }
  const def = state.campaign.status[active.effectId];
  return `You are no longer ${def?.name ?? active.effectId}.`;
}

function notifyExpiredStatusEffects(
  state: GameState,
  entityId: EntityId,
  expiredEffects: ReadonlyArray<ActiveStatusEffect>
): GameState {
  if (expiredEffects.length === 0) return state;
  const ruleset = getRuleset(state.campaign?.manifest?.rulesetId);
  let nextState = state;
  if (ruleset.onStatusEffectExpired) {
    for (const expired of expiredEffects) {
      nextState = ruleset.onStatusEffectExpired(nextState, entityId, expired);
    }
  }
  return resolveGravityForEntity(nextState, entityId).state;
}

function tickActorStatusEffectsSingleTurn(state: GameState, entityId: EntityId): GameState {
  let nextState = pruneStatusEffectsMissingRequiredStance(state, entityId).state;
  const statuses = getComponent(nextState, entityId, ComponentType.StatusEffects);
  if (!statuses || statuses.activeEffects.length === 0) return nextState;

  const nextActiveEffects: ActiveStatusEffect[] = [];
  const expiredEffects: ActiveStatusEffect[] = [];
  const secondaryResolvedEffects: ActiveStatusEffect[] = [];
  let damageTaken = 0;
  let secondaryDamageTaken = 0;
  let healthGained = 0;

  const isPlayer = isPlayerEntity(nextState, entityId);
  const name = resolveEntityDisplayName(nextState, entityId, 'Someone');

  let xpToGrant: { source: EntityId; amount: number } | null = null;
  let damageInteraction: InteractionChain | undefined;
  const suspended = collectSuspendedStatusSets(statuses.activeEffects);

  for (const active of statuses.activeEffects) {
    const def = nextState.campaign.status[active.effectId];
    if (isStatusEffectSuspended(active, def, suspended)) {
      nextActiveEffects.push(active);
      continue;
    }
    let nextElapsed = active.elapsedTurns ?? 0;
    let nextSecondaryResolved = active.secondaryResolved === true;
    const statusEffectFrame = {
      kind: 'effect' as const,
      effectId: active.effectId,
      effectKind: 'status' as const
    };
    const activeChain =
      active.interaction !== undefined
        ? appendInteractionFrame(active.interaction, statusEffectFrame)
        : active.sourceEntityId !== undefined
          ? createInteractionChain(active.sourceEntityId, [statusEffectFrame])
          : undefined;

    if (def) {
      if (def.perTurnDamage) {
        damageTaken += def.perTurnDamage;
        if (damageInteraction === undefined && activeChain !== undefined) {
          damageInteraction = activeChain;
        }
      }
      if (def.perTurnHeal) healthGained += def.perTurnHeal;

      if (def.perTurnDamage && active.sourceEntityId) {
        const fighter = getComponent(nextState, entityId, ComponentType.Fighter);
        if (fighter && fighter.xpGiven > 0) {
          xpToGrant = { source: active.sourceEntityId, amount: fighter.xpGiven };
        }
      }

      if (def.secondaryTriggerAfterTurns !== undefined && !nextSecondaryResolved) {
        nextElapsed += 1;
        if (nextElapsed >= def.secondaryTriggerAfterTurns) {
          nextSecondaryResolved = true;
          secondaryResolvedEffects.push(active);
          const ruleset = getRuleset(nextState.campaign?.manifest?.rulesetId);
          if (ruleset.resolveStatusSecondaryStage) {
            const stageRes = ruleset.resolveStatusSecondaryStage(nextState, entityId, active, def);
            nextState = stageRes.state;
            if (!stageRes.resisted) {
              const secDmg =
                def.secondaryDamageFormula !== undefined && def.secondaryDamageFormula.trim().length > 0
                  ? rollDeterministicDice(def.secondaryDamageFormula)
                  : (def.secondaryDamage ?? 0);
              if (secDmg > 0) {
                secondaryDamageTaken += secDmg;
                if (damageInteraction === undefined && activeChain !== undefined) {
                  damageInteraction = activeChain;
                }
                if (active.sourceEntityId !== undefined && xpToGrant === null) {
                  const fighter = getComponent(nextState, entityId, ComponentType.Fighter);
                  if (fighter && fighter.xpGiven > 0) {
                    xpToGrant = { source: active.sourceEntityId, amount: fighter.xpGiven };
                  }
                }
              }
            }
          } else {
            const stageRes = resolveConsoleSecondaryStatusStage(nextState, entityId, active, def);
            nextState = stageRes.state;
            if (!stageRes.resisted && stageRes.damage > 0) {
              secondaryDamageTaken += stageRes.damage;
              if (damageInteraction === undefined && activeChain !== undefined) {
                damageInteraction = activeChain;
              }
              if (active.sourceEntityId !== undefined && xpToGrant === null) {
                const fighter = getComponent(nextState, entityId, ComponentType.Fighter);
                if (fighter && fighter.xpGiven > 0) {
                  xpToGrant = { source: active.sourceEntityId, amount: fighter.xpGiven };
                }
              }
            }
          }
        }
      }
    }

    if (active.isPermanent === true) {
      nextActiveEffects.push({
        ...active,
        ...(def?.secondaryTriggerAfterTurns !== undefined
          ? { elapsedTurns: nextElapsed, secondaryResolved: nextSecondaryResolved }
          : {})
      });
    } else if (active.duration > 1) {
      nextActiveEffects.push({
        ...active,
        duration: active.duration - 1,
        ...(def?.secondaryTriggerAfterTurns !== undefined
          ? { elapsedTurns: nextElapsed, secondaryResolved: nextSecondaryResolved }
          : {})
      });
    } else {
      expiredEffects.push(active);
      if (isPlayer) {
        nextState = addMessage(nextState, buildExpiryMessage(nextState, active), MessageLogCategory.System);
      }
    }
  }

  // Apply damage and healing
  const totalDamageTaken = damageTaken + secondaryDamageTaken;
  const fighter = getComponent(nextState, entityId, ComponentType.Fighter);
  if (fighter && (totalDamageTaken > 0 || healthGained > 0)) {
    const isGod = getComponent(nextState, entityId, ComponentType.GodMode) !== undefined;
    const actualDamage = isGod ? 0 : totalDamageTaken;

    if (healthGained > 0) {
      const stats = getEffectiveStats(nextState, entityId);
      const newHp = Math.min(stats.maxHp, fighter.hp + healthGained);
      const nextFighter: FighterComponent = { ...fighter, hp: newHp };
      nextState = addComponent(nextState, entityId, nextFighter);
    }

    if (actualDamage > 0) {
      nextState = addMessage(nextState, `${name} suffers from afflictions.`, MessageLogCategory.CombatHit);

      const existingDamageComp = getComponent(nextState, entityId, ComponentType.Damage) as DamageComponent | undefined;
      const resolvedSourceId = xpToGrant
        ? xpToGrant.source
        : damageInteraction !== undefined
          ? damageInteraction.originatorEntityId
          : undefined;

      const tags: string[] = ['status_effect', 'dot'];
      if (secondaryDamageTaken > 0) {
        tags.push(CONSOLE_DAMAGE_TAG.SecondaryStatus);
      }

      const damageInstance: DamageInstance = {
        amount: actualDamage,
        sourceEntityId: resolvedSourceId,
        tags,
        ...(damageInteraction !== undefined ? { interaction: damageInteraction } : {})
      };

      if (existingDamageComp) {
        const newDamageComp = { ...existingDamageComp, instances: [...existingDamageComp.instances, damageInstance] };
        nextState = addComponent(nextState, entityId, newDamageComp);
      } else {
        const newDamageComp: DamageComponent = {
          type: ComponentType.Damage,
          instances: [damageInstance]
        };
        nextState = addComponent(nextState, entityId, newDamageComp);
      }
    }
  }

  // Update StatusEffectsComponent (preserving bounded expiredHistory)
  if (getComponent(nextState, entityId, ComponentType.Fighter)) {
    let nextHistory = statuses.expiredHistory ?? [];
    if (secondaryResolvedEffects.length > 0) {
      nextHistory = appendExpiredStatusHistory(
        nextHistory,
        secondaryResolvedEffects,
        nextState.globalTurn || 0,
        'secondary_resolved'
      );
    }
    if (expiredEffects.length > 0) {
      nextHistory = appendExpiredStatusHistory(nextHistory, expiredEffects, nextState.globalTurn || 0, 'duration');
    }
    nextState = commitStatusEffectsComponent(nextState, entityId, nextActiveEffects, nextHistory);
    nextState = notifyExpiredStatusEffects(nextState, entityId, expiredEffects);
  }

  return nextState;
}

/**
 * Advances active status effects on `entityId` across `turnsElapsed` turns using the
 * canonical status elapsed-stage resolver for per-turn hazards and an $O(k)$ bulk countdown
 * fast path once no per-turn DoT/HoT or unresolved secondary stage remains active.
 *
 * @param state The current GameState.
 * @param entityId The entity whose status effects are advancing.
 * @param turnsElapsed Number of elapsed turns to process.
 * @returns The updated GameState.
 */
export function advanceActorStatusEffectsByTurns(
  state: GameState,
  entityId: EntityId,
  turnsElapsed: number
): GameState {
  if (turnsElapsed <= 0) return state;
  let nextState = pruneStatusEffectsMissingRequiredStance(state, entityId).state;
  let remaining = turnsElapsed;

  while (remaining > 0) {
    while (remaining > 0 && hasPerTurnStatusActivity(nextState, entityId)) {
      nextState = tickActorStatusEffectsSingleTurn(nextState, entityId);
      remaining -= 1;
    }

    if (remaining <= 0) return nextState;

    const statuses = getComponent(nextState, entityId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    if (!statuses || statuses.activeEffects.length === 0) return nextState;

    const suspended = collectSuspendedStatusSets(statuses.activeEffects);
    let step = remaining;
    if (suspended.tags.size > 0 || suspended.effects.size > 0) {
      let shortestSuspendingWard: number | undefined;
      for (const eff of statuses.activeEffects) {
        if (eff.isPermanent === true) continue;
        if (eff.grantedTags?.some((t) => parseSuspendStatusKey(t) !== undefined)) {
          shortestSuspendingWard =
            shortestSuspendingWard === undefined ? eff.duration : Math.min(shortestSuspendingWard, eff.duration);
        }
      }
      if (shortestSuspendingWard !== undefined && shortestSuspendingWard > 0) {
        step = Math.min(remaining, shortestSuspendingWard);
      }
    }

    const isPlayer = isPlayerEntity(nextState, entityId);
    const nextActiveEffects: ActiveStatusEffect[] = [];
    const expiredEffects: ActiveStatusEffect[] = [];

    for (const active of statuses.activeEffects) {
      const def = nextState.campaign.status[active.effectId];
      if (active.isPermanent === true || isStatusEffectSuspended(active, def, suspended)) {
        nextActiveEffects.push(active);
        continue;
      }
      const nextDuration = active.duration - step;
      if (nextDuration > 0) {
        nextActiveEffects.push({ ...active, duration: nextDuration });
      } else {
        expiredEffects.push(active);
        if (isPlayer) {
          nextState = addMessage(nextState, buildExpiryMessage(nextState, active), MessageLogCategory.System);
        }
      }
    }

    const nextHistory = appendExpiredStatusHistory(
      statuses.expiredHistory,
      expiredEffects,
      nextState.globalTurn || 0,
      'duration'
    );
    nextState = commitStatusEffectsComponent(nextState, entityId, nextActiveEffects, nextHistory);
    nextState = notifyExpiredStatusEffects(nextState, entityId, expiredEffects);
    remaining -= step;
  }

  return nextState;
}

/**
 * Ticks active status effects on an entity by 1 turn.
 * This should be called at the start of the entity's turn.
 * It applies per-turn damage/heals, evaluates secondary stage triggers, reduces durations, and removes expired effects.
 *
 * @param state The current GameState.
 * @param entityId The entity whose turn is starting.
 * @returns The updated GameState.
 */
export function processStatusEffectsTick(state: GameState, entityId: EntityId): GameState {
  return advanceActorStatusEffectsByTurns(state, entityId, 1);
}

/**
 * Checks whether any active non-suspended status effect or condition flag on this entity skips its turn.
 * The game loop uses this to decide if the entity's turn should be skipped entirely.
 *
 * @param state The current GameState.
 * @param entityId The entity to check.
 * @returns `true` if the entity should skip its turn.
 */
export function shouldSkipTurn(state: GameState, entityId: EntityId): boolean {
  return resolveActorConditionSemantics(state, entityId).skipsTurn;
}

/**
 * Helper to apply a status effect to an entity.
 * Supports `replaceExisting` (recording the replaced entry in `expiredHistory`), `breakOnHitSourceEntityId`,
 * and `modalRequiredStanceTag`.
 */
export function applyStatusEffect(
  state: GameState,
  entityId: EntityId,
  effectId: string,
  duration: number,
  sourceEntityId?: EntityId,
  interaction?: InteractionChain,
  metadata?: ActiveStatusEffectMetadata
): GameState {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects);
  const def = state.campaign.status[effectId];
  const hasSecondaryStage = def?.secondaryTriggerAfterTurns !== undefined;
  const resolvedSourceId = sourceEntityId ?? interaction?.originatorEntityId;
  const nextActive: ActiveStatusEffect = {
    effectId,
    duration,
    ...(resolvedSourceId !== undefined ? { sourceEntityId: resolvedSourceId } : {}),
    ...(hasSecondaryStage ? { elapsedTurns: 0, secondaryResolved: false } : {}),
    ...(interaction !== undefined ? { interaction } : {}),
    ...(metadata?.displayName !== undefined ? { displayName: metadata.displayName } : {}),
    ...(metadata?.summary !== undefined ? { summary: metadata.summary } : {}),
    ...(metadata?.polarity !== undefined ? { polarity: metadata.polarity } : {}),
    ...(metadata?.color !== undefined ? { color: metadata.color } : {}),
    ...(metadata?.sourcePath !== undefined ? { sourcePath: metadata.sourcePath } : {}),
    ...(metadata?.casterLevel !== undefined ? { casterLevel: metadata.casterLevel } : {}),
    ...(metadata?.linkedConditionId !== undefined ? { linkedConditionId: metadata.linkedConditionId } : {}),
    ...(metadata?.grantedTags !== undefined ? { grantedTags: metadata.grantedTags } : {}),
    ...(metadata?.isPermanent !== undefined ? { isPermanent: metadata.isPermanent } : {}),
    ...(metadata?.breakOnHitSourceEntityId !== undefined
      ? { breakOnHitSourceEntityId: metadata.breakOnHitSourceEntityId }
      : {}),
    ...(metadata?.contingency !== undefined ? { contingency: metadata.contingency } : {}),
    ...(metadata?.dischargePayload !== undefined ? { dischargePayload: metadata.dischargePayload } : {}),
    ...(metadata?.dynamicEnergyResistances !== undefined
      ? { dynamicEnergyResistances: metadata.dynamicEnergyResistances }
      : {}),
    ...(metadata?.remainingTurnLevels !== undefined ? { remainingTurnLevels: metadata.remainingTurnLevels } : {}),
    ...(metadata?.modalRequiredStanceTag !== undefined
      ? { modalRequiredStanceTag: metadata.modalRequiredStanceTag }
      : {}),
    ...(metadata?.expireTurningWhenDepleted !== undefined
      ? { expireTurningWhenDepleted: metadata.expireTurningWhenDepleted }
      : {}),
    ...(metadata?.modalSpellId !== undefined ? { modalSpellId: metadata.modalSpellId } : {}),
    ...(metadata?.activeModeId !== undefined ? { activeModeId: metadata.activeModeId } : {}),
    ...(metadata?.grantedBreathModes !== undefined ? { grantedBreathModes: metadata.grantedBreathModes } : {}),
    ...(metadata?.ongoingBurn !== undefined ? { ongoingBurn: metadata.ongoingBurn } : {}),
    ...(metadata?.pendingSecondarySave !== undefined ? { pendingSecondarySave: metadata.pendingSecondarySave } : {})
  };

  let nextState = state;

  if (statuses) {
    const existingIndex = statuses.activeEffects.findIndex((e) => e.effectId === effectId);
    const nextEffects = [...statuses.activeEffects];
    let nextHistory = statuses.expiredHistory ?? [];

    if (existingIndex >= 0) {
      const existing = nextEffects[existingIndex]!;
      const nextInteraction = interaction ?? existing.interaction;
      if (metadata?.replaceExisting === true) {
        nextHistory = appendExpiredStatusHistory(nextHistory, [existing], state.globalTurn || 0, 'replaced');
        nextEffects[existingIndex] = {
          ...nextActive,
          ...(nextInteraction !== undefined ? { interaction: nextInteraction } : {})
        };
      } else {
        const newDuration = Math.max(existing.duration, duration);
        nextEffects[existingIndex] = {
          ...existing,
          duration: newDuration,
          ...(resolvedSourceId !== undefined ? { sourceEntityId: resolvedSourceId } : {}),
          ...(hasSecondaryStage ? { elapsedTurns: 0, secondaryResolved: false } : {}),
          ...(nextInteraction !== undefined ? { interaction: nextInteraction } : {}),
          ...(metadata?.displayName !== undefined ? { displayName: metadata.displayName } : {}),
          ...(metadata?.summary !== undefined ? { summary: metadata.summary } : {}),
          ...(metadata?.polarity !== undefined ? { polarity: metadata.polarity } : {}),
          ...(metadata?.color !== undefined ? { color: metadata.color } : {}),
          ...(metadata?.sourcePath !== undefined ? { sourcePath: metadata.sourcePath } : {}),
          ...(metadata?.casterLevel !== undefined ? { casterLevel: metadata.casterLevel } : {}),
          ...(metadata?.linkedConditionId !== undefined ? { linkedConditionId: metadata.linkedConditionId } : {}),
          ...(metadata?.grantedTags !== undefined ? { grantedTags: metadata.grantedTags } : {}),
          ...(metadata?.isPermanent !== undefined ? { isPermanent: metadata.isPermanent } : {}),
          ...(metadata?.breakOnHitSourceEntityId !== undefined
            ? { breakOnHitSourceEntityId: metadata.breakOnHitSourceEntityId }
            : {}),
          ...(metadata?.contingency !== undefined ? { contingency: metadata.contingency } : {}),
          ...(metadata?.dischargePayload !== undefined ? { dischargePayload: metadata.dischargePayload } : {}),
          ...(metadata?.dynamicEnergyResistances !== undefined
            ? { dynamicEnergyResistances: metadata.dynamicEnergyResistances }
            : {}),
          ...(metadata?.remainingTurnLevels !== undefined ? { remainingTurnLevels: metadata.remainingTurnLevels } : {}),
          ...(metadata?.modalRequiredStanceTag !== undefined
            ? { modalRequiredStanceTag: metadata.modalRequiredStanceTag }
            : {}),
          ...(metadata?.expireTurningWhenDepleted !== undefined
            ? { expireTurningWhenDepleted: metadata.expireTurningWhenDepleted }
            : {}),
          ...(metadata?.modalSpellId !== undefined ? { modalSpellId: metadata.modalSpellId } : {}),
          ...(metadata?.activeModeId !== undefined ? { activeModeId: metadata.activeModeId } : {}),
          ...(metadata?.grantedBreathModes !== undefined ? { grantedBreathModes: metadata.grantedBreathModes } : {}),
          ...(metadata?.ongoingBurn !== undefined ? { ongoingBurn: metadata.ongoingBurn } : {})
        };
      }
    } else {
      nextEffects.push(nextActive);
    }

    nextState = commitStatusEffectsComponent(nextState, entityId, nextEffects, nextHistory);
  } else {
    nextState = commitStatusEffectsComponent(nextState, entityId, [nextActive], []);
  }

  const isPlayer = isPlayerEntity(state, entityId);

  if (isPlayer && def) {
    nextState = addMessage(nextState, `You are now ${def.name}.`, MessageLogCategory.System);
  }

  return nextState;
}

/**
 * Neutralizes any unresolved secondary-stage status effects (such as multi-stage poisons)
 * on `entityId` by marking `secondaryResolved: true` without triggering secondary damage.
 *
 * @param state Current immutable GameState.
 * @param entityId Patient EntityId.
 * @returns Updated GameState and count of neutralized pending secondary stages.
 */
export function neutralizePendingSecondaryStatuses(
  state: GameState,
  entityId: EntityId
): { readonly state: GameState; readonly neutralizedCount: number } {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) {
    return { state, neutralizedCount: 0 };
  }

  let neutralizedCount = 0;
  const updatedEffects = statuses.activeEffects.map((eff) => {
    const def = state.campaign.status[eff.effectId];
    if (def?.secondaryTriggerAfterTurns !== undefined && eff.secondaryResolved !== true) {
      neutralizedCount++;
      return { ...eff, secondaryResolved: true };
    }
    return eff;
  });

  if (neutralizedCount === 0) {
    return { state, neutralizedCount: 0 };
  }

  return {
    state: addComponent(state, entityId, { ...statuses, activeEffects: updatedEffects }),
    neutralizedCount
  };
}
