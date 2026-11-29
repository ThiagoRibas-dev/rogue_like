import type { GameState, EntityId } from '../types/game-state.types.ts';
import {
  ComponentType,
  type FighterComponent,
  type StatusEffectsComponent,
  type ActiveStatusEffect,
  type StatusEffectPolarity
} from '../types/components.types.ts';
import { getComponent, addComponent, removeComponent, resolveEntityDisplayName } from '../core/ecs.ts';

import { getRuleset } from '../rulesets/registry.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { getEffectiveStats } from '../utils/stats.ts';
import type {
  ActiveStatusBreathModeDescriptor,
  ActiveStatusContingency,
  ActiveStatusDischargePayload,
  ActiveStatusOngoingBurn,
  DamageComponent,
  DamageInstance,
  InteractionChain
} from '../types/components.types.ts';
import { appendInteractionFrame, createInteractionChain } from './interaction_provenance.system.ts';
import { resolveGravityForEntity } from './gravity.system.ts';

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
}

/** Prefix on `ActiveStatusEffect.grantedTags` that suspends ongoing status effects matching `<tag>`. */
const SUSPEND_STATUS_TAG_PREFIX = 'suspend_status_tag:';

function collectSuspendedStatusTags(activeEffects: ReadonlyArray<ActiveStatusEffect>): ReadonlySet<string> {
  const suspended = new Set<string>();
  for (const eff of activeEffects) {
    if (!eff.grantedTags) continue;
    for (const tag of eff.grantedTags) {
      if (tag.startsWith(SUSPEND_STATUS_TAG_PREFIX)) {
        const targetTag = tag.slice(SUSPEND_STATUS_TAG_PREFIX.length);
        if (targetTag.length > 0) {
          suspended.add(targetTag);
        }
      }
    }
  }
  return suspended;
}

function isStatusEffectSuspended(
  active: ActiveStatusEffect,
  def: GameState['campaign']['status'][string] | undefined,
  suspendedTags: ReadonlySet<string>
): boolean {
  if (suspendedTags.size === 0) return false;
  if (active.grantedTags?.some((t) => t.startsWith(SUSPEND_STATUS_TAG_PREFIX))) {
    return false;
  }
  if (suspendedTags.has(active.effectId) || suspendedTags.has(`effect:${active.effectId}`)) {
    return true;
  }
  if (def?.tags) {
    for (const t of def.tags) {
      const normalized = t.startsWith('effect:') ? t : `effect:${t}`;
      if (suspendedTags.has(t) || suspendedTags.has(normalized)) {
        return true;
      }
    }
  }
  if (active.grantedTags) {
    for (const t of active.grantedTags) {
      const normalized = t.startsWith('effect:') ? t : `effect:${t}`;
      if (suspendedTags.has(t) || suspendedTags.has(normalized)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Returns `true` when at least one active, non-suspended status effect on `entityId` requires per-turn
 * evaluation (`perTurnDamage`, `perTurnHeal`, or an unresolved `secondaryTriggerAfterTurns`).
 */
export function hasPerTurnStatusActivity(state: Readonly<GameState>, entityId: EntityId): boolean {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) return false;
  const suspendedTags = collectSuspendedStatusTags(statuses.activeEffects);

  return statuses.activeEffects.some((eff) => {
    const def = state.campaign.status[eff.effectId];
    if (!def) return false;
    if (isStatusEffectSuspended(eff, def, suspendedTags)) return false;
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
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects);
  if (!statuses || statuses.activeEffects.length === 0) return state;

  let nextState = state;
  const nextActiveEffects: ActiveStatusEffect[] = [];
  const expiredEffects: ActiveStatusEffect[] = [];
  let damageTaken = 0;
  let healthGained = 0;

  const isPlayer = getComponent(state, entityId, ComponentType.Player) !== undefined;
  const name = resolveEntityDisplayName(state, entityId, 'Someone');

  let xpToGrant: { source: EntityId; amount: number } | null = null;
  let damageInteraction: InteractionChain | undefined;
  const suspendedTags = collectSuspendedStatusTags(statuses.activeEffects);

  for (const active of statuses.activeEffects) {
    const def = state.campaign.status[active.effectId];
    if (isStatusEffectSuspended(active, def, suspendedTags)) {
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
        // In case this damage kills the entity, we track who should get XP
        const fighter = getComponent(nextState, entityId, ComponentType.Fighter);
        if (fighter && fighter.xpGiven > 0) {
          xpToGrant = { source: active.sourceEntityId, amount: fighter.xpGiven };
        }
      }

      if (def.secondaryTriggerAfterTurns !== undefined && !nextSecondaryResolved) {
        nextElapsed += 1;
        if (nextElapsed >= def.secondaryTriggerAfterTurns) {
          nextSecondaryResolved = true;
          const ruleset = getRuleset(nextState.campaign?.manifest?.rulesetId);
          if (ruleset.resolveStatusSecondaryStage) {
            const stageRes = ruleset.resolveStatusSecondaryStage(nextState, entityId, active, def);
            nextState = stageRes.state;
            if (!stageRes.resisted && def.secondaryDamage !== undefined && def.secondaryDamage > 0) {
              damageTaken += def.secondaryDamage;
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
          } else if (def.secondaryDamage !== undefined && def.secondaryDamage > 0) {
            damageTaken += def.secondaryDamage;
            if (damageInteraction === undefined && activeChain !== undefined) {
              damageInteraction = activeChain;
            }
          }
        }
      }
    }

    if (active.isPermanent === true) {
      nextActiveEffects.push(active);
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
  const fighter = getComponent(nextState, entityId, ComponentType.Fighter);
  if (fighter && (damageTaken > 0 || healthGained > 0)) {
    const isGod = getComponent(nextState, entityId, ComponentType.GodMode) !== undefined;
    const actualDamage = isGod ? 0 : damageTaken;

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

      const damageInstance: DamageInstance = {
        amount: actualDamage,
        sourceEntityId: resolvedSourceId,
        tags: ['status_effect', 'dot'],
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

  // Update StatusEffectsComponent
  // Note: if entity died, it was removed from nextState, so we don't update its components
  if (getComponent(nextState, entityId, ComponentType.Fighter)) {
    if (nextActiveEffects.length === 0) {
      nextState = removeComponent(nextState, entityId, ComponentType.StatusEffects);
    } else {
      const nextStatuses: StatusEffectsComponent = {
        type: ComponentType.StatusEffects,
        activeEffects: nextActiveEffects
      };
      nextState = addComponent(nextState, entityId, nextStatuses);
    }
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
  let nextState = state;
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

    const suspendedTags = collectSuspendedStatusTags(statuses.activeEffects);
    let step = remaining;
    if (suspendedTags.size > 0) {
      let shortestSuspendingWard: number | undefined;
      for (const eff of statuses.activeEffects) {
        if (eff.isPermanent === true) continue;
        if (eff.grantedTags?.some((t) => t.startsWith(SUSPEND_STATUS_TAG_PREFIX))) {
          shortestSuspendingWard =
            shortestSuspendingWard === undefined ? eff.duration : Math.min(shortestSuspendingWard, eff.duration);
        }
      }
      if (shortestSuspendingWard !== undefined && shortestSuspendingWard > 0) {
        step = Math.min(remaining, shortestSuspendingWard);
      }
    }

    const isPlayer = getComponent(nextState, entityId, ComponentType.Player) !== undefined;
    const nextActiveEffects: ActiveStatusEffect[] = [];
    const expiredEffects: ActiveStatusEffect[] = [];

    for (const active of statuses.activeEffects) {
      const def = nextState.campaign.status[active.effectId];
      if (active.isPermanent === true || isStatusEffectSuspended(active, def, suspendedTags)) {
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

    if (nextActiveEffects.length === 0) {
      nextState = removeComponent(nextState, entityId, ComponentType.StatusEffects);
    } else {
      nextState = addComponent(nextState, entityId, {
        type: ComponentType.StatusEffects,
        activeEffects: nextActiveEffects
      });
    }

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
 * Checks whether any active status effect on this entity has the `skipTurn` flag.
 * The game loop uses this to decide if the entity's turn should be skipped entirely.
 *
 * @param state The current GameState.
 * @param entityId The entity to check.
 * @returns `true` if the entity should skip its turn.
 */
export function shouldSkipTurn(state: GameState, entityId: EntityId): boolean {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects);
  if (!statuses) return false;
  return statuses.activeEffects.some((e) => {
    const def = state.campaign.status[e.effectId];
    return def?.flags?.skipTurn === true;
  });
}

/**
 * Helper to apply a status effect to an entity.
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
    ...(metadata?.ongoingBurn !== undefined ? { ongoingBurn: metadata.ongoingBurn } : {})
  };

  let nextState = state;

  if (statuses) {
    // If the effect is already active, either replace metadata cleanly (e.g. re-cast spell)
    // or refresh duration to max(current, new).
    const existingIndex = statuses.activeEffects.findIndex((e) => e.effectId === effectId);
    const nextEffects = [...statuses.activeEffects];

    if (existingIndex >= 0) {
      const existing = nextEffects[existingIndex]!;
      const nextInteraction = interaction ?? existing.interaction;
      if (metadata?.replaceExisting === true) {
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

    const nextStatuses: StatusEffectsComponent = { type: ComponentType.StatusEffects, activeEffects: nextEffects };
    nextState = addComponent(nextState, entityId, nextStatuses);
  } else {
    const nextStatuses: StatusEffectsComponent = { type: ComponentType.StatusEffects, activeEffects: [nextActive] };
    nextState = addComponent(nextState, entityId, nextStatuses);
  }

  const isPlayer = getComponent(state, entityId, ComponentType.Player) !== undefined;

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
