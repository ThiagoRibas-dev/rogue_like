import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { ComponentType } from '../../types/components.types.ts';
import type { EffectiveStats, HudVitalsDTO } from '../../types/ruleset.types.ts';
import { addComponent, getComponent, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../systems/message.system.ts';
import { collectActiveDeityFavorBoons } from '../../systems/religion.system.ts';
import { collectActiveLifeStageEffects } from '../../systems/lifecycle/age_stage.system.ts';
import { collectActiveBondTacticalSynergies } from '../../systems/social/bond_synergies.ts';
import {
  collectSuspendedStatusSets,
  isStatusEffectSuspended,
  resolveStatusMovementSpeedMultiplier
} from '../../systems/status/status_condition_semantics.ts';

/** Default actor speed when ActorComponent is absent. */
const DEFAULT_CLASSIC_ACTOR_SPEED = 100;

/** Flat defense modifier for the 'fragile' trait in the classic ruleset. */
const CLASSIC_FRAGILE_DEFENSE_PENALTY = 2;

/** Flat defense modifier for the 'tough' trait in the classic ruleset. */
const CLASSIC_TOUGH_DEFENSE_BONUS = 2;

/** Minimum allowed effective max HP. */
const MIN_EFFECTIVE_MAX_HP = 1;

function accumulateClassicStatModifier(
  totals: { attack: number; defense: number; maxHp: number; speed: number },
  targetStat: string | undefined,
  value: number
): void {
  if (targetStat === 'attack' || targetStat === 'attack_bonus') {
    totals.attack += value;
  } else if (targetStat === 'ac' || targetStat === 'defense') {
    totals.defense += value;
  } else if (targetStat === 'maxHp' || targetStat === 'max_hp') {
    totals.maxHp += value;
  } else if (targetStat === 'speed') {
    totals.speed += value;
  }
}

/** Percentage multiplier for HUD bar calculation. */
const PERCENT_MULTIPLIER = 100;

/**
 * Computes effective combat and movement stats for an entity under the `classic` ruleset
 * by summing base FighterComponent values with equipped item, active status, and bond tactical synergy modifiers.
 *
 * @param state The current GameState.
 * @param entityId The entity whose stats to compute.
 * @returns The computed EffectiveStats.
 */
export function computeClassicEffectiveStats(state: GameState, entityId: EntityId): EffectiveStats {
  const fighter = getComponent(state, entityId, ComponentType.Fighter);
  const actor = getComponent(state, entityId, ComponentType.Actor);

  let baseAttack = 0;
  let baseDefense = 0;
  let baseMaxHp = 0;
  let baseSpeed = DEFAULT_CLASSIC_ACTOR_SPEED;

  if (fighter) {
    baseAttack = fighter.attack;
    baseDefense = fighter.defense;
    baseMaxHp = fighter.maxHp;
  }

  if (actor) {
    baseSpeed = actor.speed;
  }

  const modifierTotals = { attack: 0, defense: 0, maxHp: 0, speed: 0 };

  const equipment = getComponent(state, entityId, ComponentType.Equipment);
  if (equipment) {
    for (const slot of equipment.slots) {
      if (slot.equippedItem !== null) {
        const item = getComponent(state, slot.equippedItem, ComponentType.Item);
        if (item) {
          const def = state.campaign.items[item.itemId];
          if (def?.equippable) {
            modifierTotals.attack += def.equippable.attackBonus;
            modifierTotals.defense += def.equippable.defenseBonus;
            modifierTotals.maxHp += def.equippable.maxHpBonus;
          }
          for (const overlay of item.itemOverlays ?? []) {
            if (!overlay.isPermanent && overlay.remainingTurns <= 0) continue;
            const mods = (overlay.statModifiers ?? []) as ReadonlyArray<{
              readonly targetStat?: string;
              readonly value?: number;
            }>;
            if (mods.length > 0) {
              for (const mod of mods) {
                accumulateClassicStatModifier(modifierTotals, mod.targetStat, mod.value ?? 0);
              }
            } else if (overlay.bonusMagnitude !== undefined && overlay.bonusMagnitude > 0) {
              modifierTotals.attack += overlay.bonusMagnitude;
            }
          }
        }
      }
    }
  }

  const statuses = getComponent(state, entityId, ComponentType.StatusEffects);
  if (statuses) {
    const suspended = collectSuspendedStatusSets(statuses.activeEffects);
    for (const active of statuses.activeEffects) {
      if (active.duration <= 0 && active.isPermanent !== true) continue;
      const def = state.campaign.status[active.baseStatusId ?? active.effectId];
      if (isStatusEffectSuspended(active, def, suspended)) continue;
      if (def?.statModifiers) {
        modifierTotals.attack += def.statModifiers.attack ?? 0;
        modifierTotals.defense += def.statModifiers.defense ?? 0;
        modifierTotals.maxHp += def.statModifiers.maxHp ?? 0;
        modifierTotals.speed += def.statModifiers.speed ?? 0;
      }
    }
  }

  for (const synergy of collectActiveBondTacticalSynergies(state, entityId)) {
    accumulateClassicStatModifier(modifierTotals, synergy.targetStat, synergy.value);
  }

  for (const boonEntry of collectActiveDeityFavorBoons(state, entityId)) {
    modifierTotals.attack += boonEntry.boon.classicAttackBonus;
    modifierTotals.defense += boonEntry.boon.classicDefenseBonus;
    for (const mod of boonEntry.boon.statModifiers) {
      accumulateClassicStatModifier(modifierTotals, mod.targetStat, mod.value);
    }
  }

  const lifeStageEffects = collectActiveLifeStageEffects(state, entityId);
  if (lifeStageEffects) {
    for (const mod of lifeStageEffects.statModifiers) {
      accumulateClassicStatModifier(modifierTotals, mod.targetStat, mod.value);
    }
  }

  const finalAttack = baseAttack + modifierTotals.attack;
  let finalDefense = baseDefense + modifierTotals.defense;
  const finalMaxHp = baseMaxHp + modifierTotals.maxHp;
  const finalSpeed = baseSpeed + modifierTotals.speed;

  const traitsCmp = getComponent(state, entityId, ComponentType.Traits);
  if (traitsCmp) {
    if (traitsCmp.traits.includes('fragile')) {
      finalDefense = Math.max(0, finalDefense - CLASSIC_FRAGILE_DEFENSE_PENALTY);
    }
    if (traitsCmp.traits.includes('tough')) {
      finalDefense += CLASSIC_TOUGH_DEFENSE_BONUS;
    }
  }

  const statusSpeedMultiplier = resolveStatusMovementSpeedMultiplier(state, entityId);
  const rawFinalSpeed = Math.max(0, finalSpeed);
  const scaledFinalSpeed =
    statusSpeedMultiplier !== 1 && rawFinalSpeed > 0
      ? Math.max(1, Math.floor(rawFinalSpeed * statusSpeedMultiplier))
      : rawFinalSpeed;

  return {
    attack: Math.max(0, finalAttack),
    defense: Math.max(0, finalDefense),
    maxHp: Math.max(MIN_EFFECTIVE_MAX_HP, finalMaxHp),
    speed: scaledFinalSpeed
  };
}

/**
 * Projects the HUD Vitals Plate DTO for the player entity under the `classic` ruleset.
 *
 * @param state The current GameState.
 * @param playerEntityId The player entity ID.
 * @returns The projected HudVitalsDTO, or null if the player lacks a FighterComponent.
 */
export function projectClassicHudVitals(state: GameState, playerEntityId: EntityId): HudVitalsDTO | null {
  const fighter = getComponent(state, playerEntityId, ComponentType.Fighter);
  if (!fighter) return null;

  const effectiveStats = computeClassicEffectiveStats(state, playerEntityId);
  const hpPercent = Math.max(0, Math.min(PERCENT_MULTIPLIER, (fighter.hp / effectiveStats.maxHp) * PERCENT_MULTIPLIER));

  const currentAdvancement = state.campaign.advancement.find((a) => a.level === fighter.level);
  const nextAdvancement = state.campaign.advancement.find((a) => a.level === fighter.level + 1);
  const baseLevelXp = currentAdvancement ? currentAdvancement.requiredXp : 0;
  const currentXpInLevel = Math.max(0, fighter.xp - baseLevelXp);

  let xpPercent = PERCENT_MULTIPLIER;
  let xpText = `MAX (${fighter.xp})`;
  if (nextAdvancement) {
    const xpNeededForNextLevel = Math.max(1, nextAdvancement.requiredXp - baseLevelXp);
    xpPercent = Math.max(
      0,
      Math.min(PERCENT_MULTIPLIER, (currentXpInLevel / xpNeededForNextLevel) * PERCENT_MULTIPLIER)
    );
    xpText = `${fighter.xp} / ${nextAdvancement.requiredXp}`;
  }

  return {
    levelLabel: fighter.level.toString(),
    hpCurrent: fighter.hp,
    hpMax: effectiveStats.maxHp,
    hpPercent,
    xpPercent,
    xpText,
    primaryStat: {
      label: 'ATK',
      value: effectiveStats.attack.toString()
    },
    secondaryStat: {
      label: 'DEF',
      value: effectiveStats.defense.toString()
    }
  };
}

/**
 * Grants XP to an entity and processes level advancement thresholds under the `classic` ruleset.
 *
 * @param state The current GameState.
 * @param entityId The recipient entity ID.
 * @param amount The XP amount to award.
 * @returns The updated GameState.
 */
export function grantClassicXp(state: GameState, entityId: EntityId, amount: number): GameState {
  if (amount <= 0) return state;

  const fighter = getComponent(state, entityId, ComponentType.Fighter);
  if (!fighter) return state;

  const isPlayer = isPlayerEntity(state, entityId);
  let nextState = state;
  let nextFighter = { ...fighter, xp: fighter.xp + amount };

  if (isPlayer) {
    nextState = addMessage(nextState, `You gained ${amount} XP.`, MessageLogCategory.System);
  }

  let nextLevelDef = state.campaign.advancement.find((a) => a.level === nextFighter.level + 1);
  while (nextLevelDef && nextFighter.xp >= nextLevelDef.requiredXp) {
    const newMaxHp = nextFighter.maxHp + nextLevelDef.hpGain;
    nextFighter = {
      ...nextFighter,
      level: nextLevelDef.level,
      maxHp: newMaxHp,
      hp: newMaxHp,
      attack: nextFighter.attack + nextLevelDef.attackGain,
      defense: nextFighter.defense + nextLevelDef.defenseGain
    };

    if (isPlayer) {
      nextState = addMessage(nextState, `You reached level ${nextFighter.level}!`, MessageLogCategory.System);
    }

    nextLevelDef = state.campaign.advancement.find((a) => a.level === nextFighter.level + 1);
  }

  return addComponent(nextState, entityId, nextFighter);
}
