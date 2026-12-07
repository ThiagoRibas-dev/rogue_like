import type { GameState, EntityId } from '../types/game-state.types.ts';
import {
  ComponentType,
  type FighterComponent,
  type HungerComponent,
  type ItemComponent,
  type TagsComponent
} from '../types/components.types.ts';
import { getComponent, addComponent, isPlayerEntity } from '../core/ecs/ecs_core.ts';
import {
  DEFAULT_SATIATION_LOSS_PER_STANDARD_TURN,
  STANDARD_ENERGY_PER_TURN
} from '../constants/world_clock.constants.ts';
import { DEFAULT_MAX_SATIATION } from '../constants/personality.constants.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { applyStatusEffect } from './status-effect.system.ts';

/**
 * Represents the status levels of nutritional satiation for the player.
 */
export enum HungerState {
  Satiated = 'Satiated',
  Normal = 'Normal',
  Hungry = 'Hungry',
  Starving = 'Starving'
}

const DEFAULT_SPOILED_SATIATION_MULTIPLIER = 0.25;
const DEFAULT_SPOILED_STATUS_DURATION = 20;

/**
 * Returns the current HungerState for a given satiation value.
 */
export function getHungerState(state: Readonly<GameState>, satiation: number): HungerState {
  const t = state.campaign.rules.hunger.thresholds;
  if (satiation >= t.satiated) return HungerState.Satiated;
  if (satiation >= t.normal) return HungerState.Normal;
  if (satiation >= t.hungry) return HungerState.Hungry;
  return HungerState.Starving;
}

/**
 * Resolves the effective metabolism multiplier for an actor from `rules.hunger.sizeMetabolismMultipliers`
 * (matching `size:<token>` semantic tags) and optional `rules.hunger.activityMultipliers[activityKind]`.
 */
export function resolveActorMetabolismMultiplier(
  state: Readonly<GameState>,
  entityId: EntityId,
  activityKind?: string
): number {
  const hungerRules = state.campaign.rules.hunger;
  let multiplier = 1;

  const sizeMap = hungerRules.sizeMetabolismMultipliers;
  if (sizeMap) {
    const tags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    for (const tag of tags) {
      if (tag.startsWith('size:')) {
        const sizeKey = tag.slice('size:'.length);
        const factor = sizeMap[sizeKey] ?? sizeMap[tag];
        if (factor !== undefined && factor > 0) {
          multiplier *= factor;
          break;
        }
      }
    }
  }

  if (activityKind && hungerRules.activityMultipliers) {
    const actFactor = hungerRules.activityMultipliers[activityKind];
    if (actFactor !== undefined && actFactor > 0) {
      multiplier *= actFactor;
    }
  }

  return multiplier;
}

/**
 * Applies a satiation restoration gain to `entityId`, clamping within `[0, maxSatiation]`,
 * tracking `lastConsumedContribution`, and optionally recording spoilage stacks/status effects.
 */
export function applySatiationGain(
  state: GameState,
  entityId: EntityId,
  rawSatiationGain: number,
  options?: { readonly isSpoiled?: boolean | undefined }
): { readonly state: GameState; readonly netSatiationGain: number; readonly newSatiation: number } {
  const hunger = getComponent(state, entityId, ComponentType.Hunger) as HungerComponent | undefined;
  if (!hunger) {
    return { state, netSatiationGain: 0, newSatiation: 0 };
  }

  const hungerRules = state.campaign.rules.hunger;
  const maxSat = Math.max(1, hungerRules.maxSatiation || DEFAULT_MAX_SATIATION);
  const spoiledApplied = options?.isSpoiled === true && hungerRules.enableSpoilage !== false;
  const spoiledMult = hungerRules.spoiledSatiationMultiplier ?? DEFAULT_SPOILED_SATIATION_MULTIPLIER;
  const effectiveGain = spoiledApplied ? Math.round(rawSatiationGain * spoiledMult) : rawSatiationGain;
  const newSatiation = Math.max(0, Math.min(maxSat, hunger.satiation + effectiveGain));
  const netGain = newSatiation - hunger.satiation;

  const nextHunger: HungerComponent = {
    ...hunger,
    satiation: newSatiation,
    lastConsumedContribution: netGain,
    ...(spoiledApplied ? { spoiledStacks: (hunger.spoiledStacks ?? 0) + 1 } : {})
  };
  let nextState = addComponent(state, entityId, nextHunger);

  if (spoiledApplied) {
    if (isPlayerEntity(nextState, entityId)) {
      nextState = addMessage(nextState, 'Ugh! That food was spoiled!', MessageLogCategory.System);
    }
    const spoiledStatusId = hungerRules.spoiledStatusEffectId;
    if (spoiledStatusId && nextState.campaign.status[spoiledStatusId]) {
      nextState = applyStatusEffect(nextState, entityId, spoiledStatusId, DEFAULT_SPOILED_STATUS_DURATION);
    }
  }

  return { state: nextState, netSatiationGain: netGain, newSatiation };
}

/**
 * Feeds `entityId` directly from a food item entity (`itemEntityId`), checking `ItemDefinition.spoiled`
 * or `'spoiled'` semantic tags and applying satiation + spoilage consequences via {@link applySatiationGain}.
 */
export function feedActorFromItem(
  state: GameState,
  entityId: EntityId,
  itemEntityId: EntityId,
  fallbackSatiationValue = 0
): { readonly state: GameState; readonly netSatiationGain: number; readonly isSpoiled: boolean } {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  const itemDef = itemComp ? state.campaign.items[itemComp.itemId] : undefined;
  const itemTags = (getComponent(state, itemEntityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const effectDef = itemDef?.consumable?.effectId ? state.campaign.effects[itemDef.consumable.effectId] : undefined;
  const rawGain = effectDef?.type === 'satiate' ? effectDef.value : fallbackSatiationValue;
  const isSpoiled =
    itemDef?.spoiled === true || itemTags.includes('spoiled') || (itemDef?.tags ?? []).includes('spoiled');

  const res = applySatiationGain(state, entityId, rawGain, { isSpoiled });
  return {
    state: res.state,
    netSatiationGain: res.netSatiationGain,
    isSpoiled
  };
}

/**
 * Processes hunger for an entity, reducing its satiation according to `rules.hunger.satiationLossPerStandardTurn`,
 * size/activity metabolism multipliers, and applying starvation damage according to `starvingDamage`
 * and `starvingDamageIntervalTurns` if satiation reaches the Starving threshold.
 *
 * @param state The current GameState.
 * @param entityId The entity to process hunger for.
 * @param energyCost The energy cost of the elapsed action/time (`100` = `1` standard turn).
 * @param activityKind Optional activity tag (`'rest'`, `'combat'`, `'sprint'`) matched against `rules.hunger.activityMultipliers`.
 * @returns The updated GameState.
 */
export function processHungerTick(
  state: GameState,
  entityId: EntityId,
  energyCost: number,
  activityKind?: string
): GameState {
  const hunger = getComponent(state, entityId, ComponentType.Hunger);
  if (!hunger || energyCost <= 0) return state;

  const hungerRules = state.campaign.rules.hunger;
  const lossPerTurn = hungerRules.satiationLossPerStandardTurn ?? DEFAULT_SATIATION_LOSS_PER_STANDARD_TURN;
  const standardTurns = energyCost / STANDARD_ENERGY_PER_TURN;
  const metabolismMultiplier = resolveActorMetabolismMultiplier(state, entityId, activityKind);
  const satiationLoss = standardTurns * lossPerTurn * metabolismMultiplier;
  const newSatiation = Math.max(0, hunger.satiation - satiationLoss);

  const oldState = getHungerState(state, hunger.satiation);
  const newState = getHungerState(state, newSatiation);

  let nextState = state;
  let nextHunger: HungerComponent = { ...hunger, satiation: newSatiation };
  nextState = addComponent(nextState, entityId, nextHunger);

  const isPlayer = isPlayerEntity(state, entityId);

  // Log message on state change
  if (isPlayer && oldState !== newState) {
    if (newState === HungerState.Hungry) {
      nextState = addMessage(nextState, 'You are starting to feel hungry.', MessageLogCategory.System);
    } else if (newState === HungerState.Starving) {
      nextState = addMessage(nextState, 'You are starving! You must eat soon.', MessageLogCategory.System);
    } else if (newState === HungerState.Normal && oldState === HungerState.Hungry) {
      nextState = addMessage(nextState, 'You are no longer hungry.', MessageLogCategory.System);
    }
  }

  // Starvation damage
  if (newState === HungerState.Starving) {
    const fighter = getComponent(nextState, entityId, ComponentType.Fighter);
    if (fighter) {
      const intervalTurns = hungerRules.starvingDamageIntervalTurns;
      const currentTurn = nextState.globalTurn ?? 0;
      const intervalAllows =
        intervalTurns === undefined ||
        hunger.lastStarvationDamageTurn === undefined ||
        currentTurn - hunger.lastStarvationDamageTurn >= intervalTurns ||
        standardTurns >= intervalTurns;

      if (intervalAllows) {
        const damage =
          hungerRules.starvingDamage !== undefined
            ? hungerRules.starvingDamage
            : Math.max(1, Math.floor(satiationLoss > 0 ? satiationLoss : standardTurns * lossPerTurn));

        if (damage > 0) {
          const newHp = Math.max(0, fighter.hp - damage);
          const nextFighter: FighterComponent = { ...fighter, hp: newHp };
          nextState = addComponent(nextState, entityId, nextFighter);
          nextHunger = { ...nextHunger, lastStarvationDamageTurn: currentTurn };
          nextState = addComponent(nextState, entityId, nextHunger);

          if (isPlayer) {
            nextState = addMessage(nextState, `You suffer ${damage} starvation damage!`, MessageLogCategory.CombatHit);
          }

          if (newHp === 0) {
            nextState = addComponent(nextState, entityId, {
              type: ComponentType.Death,
              causeOfDeath: 'starvation'
            });
          }
        }
      }
    }
  }

  return nextState;
}
