import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { appendInteractionFrame, createInteractionChain } from '../../../systems/interaction_provenance.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type CoatingComponent,
  type InteractionChain,
  type ItemComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { exposeActorToAffliction } from '../afflictions/affliction_exposure.ts';
import { resolveAfflictionBehaviorProfile } from '../afflictions/affliction_profile.ts';
import { resolveEffectivePoisonQualities } from '../afflictions/affliction_qualities.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import {
  DND35E_CREATURE_TYPE_TAG,
  DND35E_FEATURE_TAG,
  DND35E_RULE_KEY,
  DND35E_TRAIT_TAG
} from '../constants/protocol_keys.constants.ts';
import { rollD20 } from '../math/dice.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import {
  consumeOneChargeOrDestroyActorItem,
  isTargetCoatableWeaponOrAmmo,
  resolveMergedItemDefinition
} from './floor_hazard_item_utils.ts';

/** SRD Craft (Alchemy) DC to identify an unknown potion (`15`). */
const CRAFT_ALCHEMY_IDENTIFY_POTION_DC = 15;

/** SRD Natural-1 roll threshold (5% mishap chance = `1` on 1d20) when applying poison without `poison_use`. */
const POISON_APPLICATION_MISHAP_NATURAL_ROLL = 1;

/** Default coating duration in turns (`50` turns = 5 minutes). */
const DEFAULT_COATING_DURATION_TURNS = 50;

/**
 * Resolves dipping or coating a weapon/ammunition item (`targetItemEntityId`) with a liquid or poison
 * (`coatingSourceEntityId`: `oil_flask`, `holy_water`, or an injury poison):
 * - Validates that `targetItemEntityId` is a coatable weapon or ammunition entity.
 * - Resolves coating parameters from declarative `itemDef.coating` metadata or item tags (`poison`, `flammable_oil`, `holy_water`),
 *   never substring-matching `sourceItem.itemId`.
 * - Consumes `1` charge/unit of `coatingSourceEntityId` upon application (and upon a natural-1 self-poisoning mishap).
 * - Attaches `ComponentType.Coating` with `InteractionChain` provenance onto the target weapon.
 *
 * @param params Coating application parameters.
 * @returns Updated GameState, success flag, and whether a poison mishap occurred.
 */
export function resolveDipWeaponCoating(params: {
  readonly state: GameState;
  readonly actorId: EntityId;
  readonly targetItemEntityId: EntityId;
  readonly coatingSourceEntityId: EntityId;
  readonly forcedMishapD20?: number | undefined;
  readonly interaction?: InteractionChain | undefined;
}): {
  readonly state: GameState;
  readonly success: boolean;
  readonly poisonMishap: boolean;
} {
  const { state, actorId, targetItemEntityId, coatingSourceEntityId } = params;
  if (targetItemEntityId === coatingSourceEntityId) {
    return {
      state: addMessage(state, 'Select a distinct weapon and liquid/poison vial to dip.', MessageLogCategory.System),
      success: false,
      poisonMishap: false
    };
  }

  const targetItem = getComponent(state, targetItemEntityId, ComponentType.Item) as ItemComponent | undefined;
  const sourceItem = getComponent(state, coatingSourceEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!targetItem || !sourceItem) {
    return {
      state: addMessage(state, 'Select a valid weapon and liquid/poison vial to dip.', MessageLogCategory.System),
      success: false,
      poisonMishap: false
    };
  }

  const targetName = resolveEntityDisplayName(state, targetItemEntityId, targetItem.itemId);
  if (!isTargetCoatableWeaponOrAmmo(state, targetItemEntityId, targetItem)) {
    return {
      state: addMessage(
        state,
        `${targetName} is not a weapon or ammunition that can be coated.`,
        MessageLogCategory.System
      ),
      success: false,
      poisonMishap: false
    };
  }

  const sourceDef = resolveMergedItemDefinition(state, sourceItem);
  const sourceTags = sourceDef?.tags ?? [];
  const sourceName = resolveEntityDisplayName(state, coatingSourceEntityId, sourceDef?.name ?? sourceItem.itemId);
  const actorName = resolveEntityDisplayName(state, actorId, 'The actor');

  const declarativeCoating = sourceDef?.coating;
  const instanceCoating = sourceItem.coatingOverride;
  const mergedQualities = resolveEffectivePoisonQualities(declarativeCoating?.qualities, instanceCoating?.qualities);
  const resolvedOverridePoisonId = instanceCoating?.poisonId ?? declarativeCoating?.poisonId;
  const resolvedOverrideDc = instanceCoating?.dcOverride ?? declarativeCoating?.dcOverride;
  const isPoison =
    declarativeCoating?.isPoison === true ||
    declarativeCoating?.statusId === 'poison' ||
    instanceCoating?.statusId === 'poison' ||
    resolvedOverridePoisonId !== undefined ||
    sourceTags.includes('poison');
  const isOil =
    declarativeCoating?.statusId === 'burning' ||
    sourceTags.includes('flammable_oil') ||
    (sourceTags.includes('fuel') && sourceTags.includes('alchemical'));
  const isHolyWater =
    declarativeCoating?.statusId === 'holy_water_splash' ||
    sourceTags.includes('holy_water') ||
    (sourceTags.includes('holy') && sourceTags.includes('splash_weapon'));

  if (!declarativeCoating && !instanceCoating && !isPoison && !isOil && !isHolyWater) {
    return {
      state: addMessage(state, `You cannot coat ${targetName} with ${sourceName}.`, MessageLogCategory.System),
      success: false,
      poisonMishap: false
    };
  }

  const dipInteraction = appendInteractionFrame(
    params.interaction ??
      createInteractionChain(actorId, {
        kind: 'action',
        actionId: 'dip',
        actorId
      }),
    {
      kind: 'item',
      itemEntityId: coatingSourceEntityId,
      itemId: sourceItem.itemId,
      role: 'consumable'
    }
  );

  let nextState = state;
  if (isPoison) {
    const dag = evaluateDnD35eEntityDAG(nextState, actorId);
    const hasPoisonUse =
      (dag?.selfTags.includes(DND35E_FEATURE_TAG.PoisonUse) ?? false) ||
      (dag?.selfTags.includes(DND35E_TRAIT_TAG.PoisonUse) ?? false) ||
      (dag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.SafePoisonApplication && r.value === true) ??
        false);
    if (!hasPoisonUse) {
      const mishapRoll = rollD20('ability_check', 0, params.forcedMishapD20);
      if (mishapRoll.naturalRoll === POISON_APPLICATION_MISHAP_NATURAL_ROLL) {
        nextState = consumeOneChargeOrDestroyActorItem(nextState, actorId, coatingSourceEntityId);
        nextState = addMessage(
          nextState,
          `${actorName} fumbles while applying ${sourceName} (Natural 1 without Poison Use) and risks poisoning themselves!`,
          MessageLogCategory.CombatHit
        );
        const poisons = getDnD35SystemContent(nextState.campaign)?.poisons;
        const resolvedPoisonId =
          resolvedOverridePoisonId ??
          Object.values(poisons ?? {}).find((p) => {
            const prof = resolveAfflictionBehaviorProfile(p);
            return prof.baseStatusId === 'poison' && prof.craftableAsToxin && p.deliveryVectors.includes('injury');
          })?.id;
        if (resolvedPoisonId !== undefined) {
          nextState = exposeActorToAffliction({
            state: nextState,
            targetId: actorId,
            afflictionId: resolvedPoisonId,
            sourceEntityId: actorId,
            ...(resolvedOverrideDc !== undefined ? { dcOverride: resolvedOverrideDc } : {}),
            ...(mergedQualities.length > 0 ? { qualitiesOverride: mergedQualities } : {}),
            interaction: dipInteraction,
            sourcePath: `item:${sourceItem.itemId}:mishap`
          }).state;
        } else if (nextState.campaign.status['poison']) {
          nextState = applyStatusEffect(nextState, actorId, 'poison', 3, actorId, dipInteraction);
        }
        return {
          state: nextState,
          success: false,
          poisonMishap: true
        };
      }
    }
  }

  const coating: CoatingComponent =
    declarativeCoating || instanceCoating
      ? {
          type: ComponentType.Coating,
          statusId: instanceCoating?.statusId ?? declarativeCoating?.statusId ?? (isPoison ? 'poison' : 'burning'),
          charges: instanceCoating?.charges ?? declarativeCoating?.charges ?? 1,
          duration: instanceCoating?.duration ?? declarativeCoating?.duration ?? DEFAULT_COATING_DURATION_TURNS,
          coatingItemId: sourceItem.itemId,
          ...(resolvedOverridePoisonId !== undefined ? { poisonId: resolvedOverridePoisonId } : {}),
          ...(resolvedOverrideDc !== undefined ? { dcOverride: resolvedOverrideDc } : {}),
          ...(mergedQualities.length > 0 ? { qualities: mergedQualities } : {}),
          ...(declarativeCoating?.bonusDamageDice !== undefined
            ? { bonusDamageDice: declarativeCoating.bonusDamageDice }
            : {}),
          ...(declarativeCoating?.bonusDamageType !== undefined
            ? { bonusDamageType: declarativeCoating.bonusDamageType }
            : {}),
          ...(declarativeCoating?.targetConditionTag !== undefined
            ? { targetConditionTag: declarativeCoating.targetConditionTag }
            : {}),
          interaction: dipInteraction
        }
      : isPoison
        ? {
            type: ComponentType.Coating,
            statusId: 'poison',
            charges: 1,
            duration: DEFAULT_COATING_DURATION_TURNS,
            coatingItemId: sourceItem.itemId,
            ...(mergedQualities.length > 0 ? { qualities: mergedQualities } : {}),
            interaction: dipInteraction
          }
        : isHolyWater
          ? {
              type: ComponentType.Coating,
              statusId: 'holy_water_splash',
              charges: 1,
              duration: DEFAULT_COATING_DURATION_TURNS,
              coatingItemId: sourceItem.itemId,
              bonusDamageDice: '2d4',
              bonusDamageType: 'positive',
              targetConditionTag: DND35E_CREATURE_TYPE_TAG.Undead,
              interaction: dipInteraction
            }
          : {
              type: ComponentType.Coating,
              statusId: 'burning',
              charges: 2,
              duration: DEFAULT_COATING_DURATION_TURNS,
              coatingItemId: sourceItem.itemId,
              bonusDamageDice: '1d3',
              bonusDamageType: 'fire',
              interaction: dipInteraction
            };

  nextState = consumeOneChargeOrDestroyActorItem(nextState, actorId, coatingSourceEntityId);
  nextState = addComponent(nextState, targetItemEntityId, coating);
  nextState = addMessage(
    nextState,
    `${actorName} coats ${targetName} with ${sourceName} (${coating.charges} strike charge(s)).`,
    MessageLogCategory.System
  );

  return {
    state: nextState,
    success: true,
    poisonMishap: false
  };
}

/**
 * Resolves a D&D 3.5e `Craft (Alchemy)` check (`DC 15`) to identify an unknown potion or alchemical substance.
 *
 * @param state Current immutable GameState.
 * @param actorId Investigator EntityId.
 * @param itemEntityId Target potion/alchemical item EntityId.
 * @param forcedD20 Optional deterministic `1..20` roll override.
 * @returns Updated GameState, success flag, and roll total.
 */
export function resolveCraftAlchemyPotionIdentification(
  state: GameState,
  actorId: EntityId,
  itemEntityId: EntityId,
  forcedD20?: number
): {
  readonly state: GameState;
  readonly success: boolean;
  readonly totalRoll: number;
  readonly dc: number;
} {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) {
    return {
      state: addMessage(state, 'Select a potion or alchemical vial to analyze.', MessageLogCategory.System),
      success: false,
      totalRoll: 0,
      dc: CRAFT_ALCHEMY_IDENTIFY_POTION_DC
    };
  }

  const dag = evaluateDnD35eEntityDAG(state, actorId);
  const alchemySnap = dag?.resolvedSkills['craft_alchemy'] ?? dag?.resolvedSkills['craft'];
  const intMod = dag?.dagResult.effectiveAbilityModifiers.int ?? 0;
  const mod = alchemySnap?.totalModifier ?? intMod;
  const roll = rollD20('skill_check', mod, forcedD20);

  if (roll.total < CRAFT_ALCHEMY_IDENTIFY_POTION_DC) {
    return {
      state: addMessage(
        state,
        `You test a drop of the liquid (Craft [Alchemy] ${roll.total} vs DC ${CRAFT_ALCHEMY_IDENTIFY_POTION_DC}) but cannot determine its formula.`,
        MessageLogCategory.System
      ),
      success: false,
      totalRoll: roll.total,
      dc: CRAFT_ALCHEMY_IDENTIFY_POTION_DC
    };
  }

  const nextIdentified = new Set(state.identifiedItems);
  nextIdentified.add(itemComp.itemId);
  const itemDef = resolveMergedItemDefinition(state, itemComp);
  const trueName = itemDef?.name ?? itemComp.itemId;
  let nextState: GameState = { ...state, identifiedItems: nextIdentified };
  nextState = addMessage(
    nextState,
    `You identify the alchemical mixture as ${trueName} (Craft [Alchemy] ${roll.total} vs DC ${CRAFT_ALCHEMY_IDENTIFY_POTION_DC})!`,
    MessageLogCategory.System
  );
  return {
    state: nextState,
    success: true,
    totalRoll: roll.total,
    dc: CRAFT_ALCHEMY_IDENTIFY_POTION_DC
  };
}
