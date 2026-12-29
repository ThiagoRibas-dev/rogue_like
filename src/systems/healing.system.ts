/**
 * @file Canonical Tier 1 Console Natural Healing & Bleed-Wound Lifecycle System (`M219`).
 * Resolves declarative actor healing rates, healing multipliers, bleed negation riders,
 * periodic wound bleeding ticks, and serializable `ResourcePoolComponent.healingRate` projection.
 */

import {
  CONSOLE_CREATURE_TYPE_TAG,
  CONSOLE_VITALITY_STAT_KEY,
  CONSOLE_VITALITY_TAG
} from '../constants/protocol_keys.constants.ts';
import { addComponent, getComponent, removeComponent } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import {
  ComponentType,
  type ActorHealingRateProjection,
  type DamageInstance,
  type EquipmentComponent,
  type FighterComponent,
  type ItemComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TagsComponent,
  type WoundComponent,
  type WoundEntry
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { getEffectiveStats } from '../utils/stats.ts';
import { queueDamageInstances } from './combat/damage_queue.ts';
import { processDamageSystem } from './damage.system.ts';
import { processDeathSystem } from './death.system.ts';
import { applyHealingWithDelayedBuffer } from './delayed_damage.system.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import {
  collectSuspendedStatusSets,
  isStatusEffectSuspended,
  resolveStatusDefForEffect
} from './status-effect.system.ts';

const BLEED_DAMAGE_TAG = 'bleed';

/** Fully resolved Tier 1 + Ruleset vitality, natural healing, and bleed profile for an actor. */
export interface ResolvedActorVitalityProfile {
  readonly baseNaturalHealingPerRound: number;
  readonly healingRateMultiplier: number;
  readonly effectiveHealingPerRound: number;
  readonly restHealingBonus: number;
  readonly bleedCheckIntervalTurns: number;
  readonly negateBleed: boolean;
  readonly sourcePaths: ReadonlyArray<string>;
}

function isActorNonLivingForNaturalHealing(state: Readonly<GameState>, actorId: EntityId): boolean {
  const tags = (getComponent(state, actorId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  return tags.includes(CONSOLE_CREATURE_TYPE_TAG.Undead) || tags.includes(CONSOLE_CREATURE_TYPE_TAG.Construct);
}

/**
 * Resolves an actor's effective natural healing rate per round, multiplier (e.g. Periapt of Wound Closure 2x),
 * bleed negation flag, and bleed check interval from `rules.vitality`, equipped item riders, active statuses,
 * actor semantic tags, and `RulesetContract.resolveActorVitalityProfile?`.
 *
 * @param state Readonly GameState.
 * @param actorId Target actor EntityId.
 * @returns ResolvedActorVitalityProfile.
 */
export function resolveActorVitalityProfile(
  state: Readonly<GameState>,
  actorId: EntityId
): ResolvedActorVitalityProfile {
  const vitalityRules = state.campaign.rules.vitality;
  const baseRuleRate = vitalityRules?.naturalHealingPerRound ?? 0;
  const restHealingBonus = vitalityRules?.restHealingBonus ?? 0;
  const bleedCheckIntervalTurns = Math.max(1, vitalityRules?.bleedCheckIntervalTurns ?? 1);

  let flatBonus = 0;
  let multiplier = 1;
  let negateBleed = false;
  const sourcePaths: string[] = [];

  // 1. Equipped item vitality riders & tags
  const equip = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  for (const slot of equip?.slots ?? []) {
    if (slot.equippedItem === null || slot.suppressed === true) continue;
    const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) continue;
    const itemDef = state.campaign.items[itemComp.itemId];
    if (!itemDef) continue;

    if (itemDef.vitalityModifiers) {
      if (itemDef.vitalityModifiers.naturalHealingBonus !== undefined) {
        flatBonus += itemDef.vitalityModifiers.naturalHealingBonus;
        sourcePaths.push(`item:${itemDef.id}/vitality_bonus`);
      }
      if (itemDef.vitalityModifiers.naturalHealingMultiplier !== undefined) {
        multiplier *= itemDef.vitalityModifiers.naturalHealingMultiplier;
        sourcePaths.push(`item:${itemDef.id}/vitality_multiplier`);
      }
      if (itemDef.vitalityModifiers.negateBleed) {
        negateBleed = true;
        sourcePaths.push(`item:${itemDef.id}/negate_bleed`);
      }
    }

    const itemTags = itemDef.tags ?? [];
    if (itemTags.includes(CONSOLE_VITALITY_TAG.NegateBleed)) {
      negateBleed = true;
      sourcePaths.push(`item:${itemDef.id}/${CONSOLE_VITALITY_TAG.NegateBleed}`);
    }
    if (itemTags.includes(CONSOLE_VITALITY_TAG.DoubleNaturalHealing)) {
      multiplier *= 2;
      sourcePaths.push(`item:${itemDef.id}/${CONSOLE_VITALITY_TAG.DoubleNaturalHealing}`);
    }
  }

  // 2. Active status effect vitality tags & custom stat modifiers
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const activeStatuses = statusComp?.activeEffects ?? [];
  const suspendedStatuses = collectSuspendedStatusSets(activeStatuses);
  for (const active of activeStatuses) {
    const def = resolveStatusDefForEffect(state, active);
    if (isStatusEffectSuspended(active, def, suspendedStatuses)) continue;
    const allTags = [...(def?.tags ?? []), ...(active.grantedTags ?? [])];
    if (allTags.includes(CONSOLE_VITALITY_TAG.NegateBleed)) {
      negateBleed = true;
      sourcePaths.push(`status:${active.effectId}/${CONSOLE_VITALITY_TAG.NegateBleed}`);
    }
    if (allTags.includes(CONSOLE_VITALITY_TAG.DoubleNaturalHealing)) {
      multiplier *= 2;
      sourcePaths.push(`status:${active.effectId}/${CONSOLE_VITALITY_TAG.DoubleNaturalHealing}`);
    }
    for (const customMod of def?.customStatModifiers ?? []) {
      if (customMod.targetStat === CONSOLE_VITALITY_STAT_KEY.NaturalHealingPerRound) {
        flatBonus += customMod.value;
        sourcePaths.push(`status:${active.effectId}/${CONSOLE_VITALITY_STAT_KEY.NaturalHealingPerRound}`);
      } else if (customMod.targetStat === CONSOLE_VITALITY_STAT_KEY.NaturalHealingMultiplier && customMod.value > 0) {
        multiplier *= customMod.value;
        sourcePaths.push(`status:${active.effectId}/${CONSOLE_VITALITY_STAT_KEY.NaturalHealingMultiplier}`);
      }
    }
  }

  // 3. Actor direct semantic tags
  const actorTags = (getComponent(state, actorId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  if (actorTags.includes(CONSOLE_VITALITY_TAG.NegateBleed)) {
    negateBleed = true;
    sourcePaths.push(`actor/${CONSOLE_VITALITY_TAG.NegateBleed}`);
  }
  if (actorTags.includes(CONSOLE_VITALITY_TAG.DoubleNaturalHealing)) {
    multiplier *= 2;
    sourcePaths.push(`actor/${CONSOLE_VITALITY_TAG.DoubleNaturalHealing}`);
  }

  // 4. Ruleset cartridge vitality evaluation (feats, spells, DAG StatModifiers & RuleOverrides)
  const ruleset = getActiveRuleset(state as GameState);
  if (ruleset.resolveActorVitalityProfile) {
    const rulesetProfile = ruleset.resolveActorVitalityProfile(state as GameState, actorId);
    flatBonus += rulesetProfile.naturalHealingPerRound;
    multiplier *= Math.max(0, rulesetProfile.healingRateMultiplier);
    if (rulesetProfile.negateBleed) {
      negateBleed = true;
    }
    for (const sp of rulesetProfile.sourcePaths) {
      if (!sourcePaths.includes(sp)) {
        sourcePaths.push(sp);
      }
    }
  }

  const baseNaturalHealingPerRound = Math.max(0, baseRuleRate + flatBonus);
  const safeMultiplier = Math.max(0, multiplier);
  const effectiveHealingPerRound = isActorNonLivingForNaturalHealing(state, actorId)
    ? 0
    : baseNaturalHealingPerRound * safeMultiplier;

  return {
    baseNaturalHealingPerRound,
    healingRateMultiplier: safeMultiplier,
    effectiveHealingPerRound,
    restHealingBonus,
    bleedCheckIntervalTurns,
    negateBleed,
    sourcePaths
  };
}

/**
 * Projects the actor's resolved healing rate and bleed-negation summary into
 * `ResourcePoolComponent.healingRate` for deterministic inspection & serialization.
 *
 * @param state Current GameState.
 * @param actorId Target actor EntityId.
 * @returns Updated GameState.
 */
export function syncActorVitalityProjection(state: GameState, actorId: EntityId): GameState {
  const existingPoolComp = getComponent(state, actorId, ComponentType.ResourcePool) as
    ResourcePoolComponent | undefined;
  const profile = resolveActorVitalityProfile(state, actorId);
  const hasVitalitySignal =
    profile.effectiveHealingPerRound > 0 || profile.negateBleed || profile.sourcePaths.length > 0;
  if (!existingPoolComp && !hasVitalitySignal) {
    return state;
  }

  const nextProjection: ActorHealingRateProjection = {
    ratePerRound: profile.effectiveHealingPerRound,
    multiplier: profile.healingRateMultiplier,
    negatesBleed: profile.negateBleed,
    sourcePaths: profile.sourcePaths
  };

  if (existingPoolComp) {
    return addComponent(state, actorId, {
      ...existingPoolComp,
      healingRate: nextProjection
    });
  }

  return addComponent(state, actorId, {
    type: ComponentType.ResourcePool,
    pools: {},
    healingRate: nextProjection
  });
}

/**
 * Attaches or updates an ongoing bleed wound entry on `targetId`'s `WoundComponent`.
 *
 * @param state Current GameState.
 * @param targetId Injured actor EntityId.
 * @param wound WoundEntry to attach or refresh.
 * @returns Updated GameState.
 */
export function applyBleedWound(state: GameState, targetId: EntityId, wound: WoundEntry): GameState {
  if (wound.bleedSeverity <= 0 || wound.remainingRounds <= 0) return state;
  const existing = getComponent(state, targetId, ComponentType.Wound) as WoundComponent | undefined;
  const filtered = (existing?.wounds ?? []).filter((w) => w.woundId !== wound.woundId);
  const nextWoundComp: WoundComponent = {
    type: ComponentType.Wound,
    wounds: [...filtered, wound],
    bleedTurnAccumulator: existing?.bleedTurnAccumulator ?? 0
  };
  return addComponent(state, targetId, nextWoundComp);
}

/**
 * Removes matching bleed wounds from `targetId`'s `WoundComponent`.
 *
 * @param state Current GameState.
 * @param targetId Target actor EntityId.
 * @param woundIdOrPathPrefix Optional filter; if omitted, removes all active wounds.
 * @returns Updated GameState.
 */
export function cureBleedWounds(state: GameState, targetId: EntityId, woundIdOrPathPrefix?: string): GameState {
  const existing = getComponent(state, targetId, ComponentType.Wound) as WoundComponent | undefined;
  if (!existing) return state;
  if (woundIdOrPathPrefix === undefined) {
    return removeComponent(state, targetId, ComponentType.Wound);
  }
  const remaining = existing.wounds.filter(
    (w) => w.woundId !== woundIdOrPathPrefix && !(w.sourcePath?.startsWith(woundIdOrPathPrefix) ?? false)
  );
  if (remaining.length === existing.wounds.length) return state;
  if (remaining.length === 0) {
    return removeComponent(state, targetId, ComponentType.Wound);
  }
  return addComponent(state, targetId, { ...existing, wounds: remaining });
}

/**
 * Advances per-round natural healing and ongoing bleed wounds on `actorId` across `elapsedTurns` rounds,
 * syncing `ResourcePoolComponent.healingRate`, honoring `negateBleed`, and invoking `processDamageSystem`
 * whenever bleed damage ticks.
 *
 * @param state Current GameState.
 * @param actorId Target actor EntityId.
 * @param elapsedTurns Number of rounds elapsed (default `1`).
 * @returns Updated GameState.
 */
export function processNaturalHealingAndBleedTick(state: GameState, actorId: EntityId, elapsedTurns = 1): GameState {
  if (elapsedTurns <= 0) return state;
  if (getComponent(state, actorId, ComponentType.Death) !== undefined) return state;

  const fighter = getComponent(state, actorId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return state;

  let nextState = syncActorVitalityProjection(state, actorId);
  const profile = resolveActorVitalityProfile(nextState, actorId);

  // 1. Natural per-round healing (outside rest)
  if (profile.effectiveHealingPerRound > 0 && fighter.hp > 0) {
    const { maxHp } = getEffectiveStats(nextState, actorId);
    const effectiveMaxHp = Math.max(fighter.maxHp, maxHp);
    const rawHealAmount = Math.floor(profile.effectiveHealingPerRound * elapsedTurns);
    if (rawHealAmount > 0 && fighter.hp < effectiveMaxHp) {
      const healed = applyHealingWithDelayedBuffer(nextState, actorId, rawHealAmount, effectiveMaxHp);
      nextState = healed.state;
    }
  }

  // 2. Ongoing wound bleed progression
  const woundComp = getComponent(nextState, actorId, ComponentType.Wound) as WoundComponent | undefined;
  if (!woundComp || woundComp.wounds.length === 0) {
    return nextState;
  }

  const interval = profile.bleedCheckIntervalTurns;
  let accumulator = woundComp.bleedTurnAccumulator ?? 0;
  let activeWounds = [...woundComp.wounds];
  const queuedBleedInstances: DamageInstance[] = [];
  let totalBleedDamage = 0;

  if (profile.negateBleed) {
    // Negating bleed prevents all damage while wounds close naturally over elapsed rounds
    activeWounds = activeWounds
      .map((w) => ({ ...w, remainingRounds: w.remainingRounds - elapsedTurns }))
      .filter((w) => w.remainingRounds > 0);
    accumulator = 0;
  } else {
    for (let t = 0; t < elapsedTurns && activeWounds.length > 0; t++) {
      accumulator += 1;
      if (accumulator >= interval) {
        accumulator = 0;
        for (const w of activeWounds) {
          if (w.bleedSeverity <= 0) continue;
          totalBleedDamage += w.bleedSeverity;
          queuedBleedInstances.push({
            amount: w.bleedSeverity,
            tags: [BLEED_DAMAGE_TAG],
            ...(w.sourceEntityId !== undefined ? { sourceEntityId: w.sourceEntityId } : {})
          });
        }
      }
      activeWounds = activeWounds
        .map((w) => ({ ...w, remainingRounds: w.remainingRounds - 1 }))
        .filter((w) => w.remainingRounds > 0);
    }
  }

  if (activeWounds.length === 0) {
    nextState = removeComponent(nextState, actorId, ComponentType.Wound);
  } else {
    nextState = addComponent(nextState, actorId, {
      type: ComponentType.Wound,
      wounds: activeWounds,
      bleedTurnAccumulator: accumulator
    });
  }

  if (queuedBleedInstances.length > 0 && totalBleedDamage > 0) {
    nextState = queueDamageInstances(nextState, actorId, queuedBleedInstances);
    const actorName = resolveEntityDisplayName(nextState, actorId, 'Something');
    nextState = addMessage(
      nextState,
      `${actorName} bleeds for ${totalBleedDamage} damage!`,
      MessageLogCategory.CombatHit
    );
    nextState = processDamageSystem(nextState);
    nextState = processDeathSystem(nextState);
  }

  return nextState;
}
