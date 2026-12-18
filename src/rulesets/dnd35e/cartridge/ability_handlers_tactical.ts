/**
 * @file Item-Ability, Incarnum & Resource-Pool `UseAbility` handlers implementing `DnD35eUseAbilityHandler`.
 */

import { CONSOLE_EFFECT_ID_PREFIX, parseItemAbilityEffectId } from '../../../constants/protocol_keys.constants.ts';
import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  ComponentType,
  type PointAllocationComponent,
  type ResourcePoolComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { executeAbruptJauntTeleport } from '../combat/immediate_reactions.ts';
import { executeDnD35eResourcePoolAbility } from '../combat/pool_ability_resolver.ts';
import { DND35E_INCARNUM_KEY, DND35E_REACTION_KEY } from '../constants/protocol_keys.constants.ts';
import { resolveItemAbilityDescriptor } from '../equipment/item_ability_lookup.ts';
import { activateEquippedItemAbility } from '../equipment/item_activation.ts';
import {
  executeSoulmeldTeleport,
  initiateSoulmeldTeleportTargeting,
  parseReallocatePointsEffectId,
  reallocateActorEssentia,
  resolveSoulmeldTeleportProfile
} from '../magic/incarnum.ts';
import {
  findActorResourcePoolDescriptor,
  findSystemResourcePoolDescriptor,
  resolveEffectivePoolActionCost
} from '../progression/ledger_resource_pools.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35eUseAbilityHandler } from './ability_handler.types.ts';
import { pickLivingTargetAtPos } from './ability_handlers_combat.ts';

/** Equipped/carried Item Ability handler (`item_ability:<itemEntityId>:<abilityId>`). */
export const itemAbilityUseHandler: DnD35eUseAbilityHandler<NonNullable<ReturnType<typeof parseItemAbilityEffectId>>> =
  {
    id: 'item_ability',
    parse: parseItemAbilityEffectId,
    resolveCostAndPreflight(state, _actorId, parsed) {
      const match = resolveItemAbilityDescriptor(state as GameState, parsed.itemEntityId as EntityId, parsed.abilityId);
      const cost = match?.ability.actionCost ?? 'standard';
      return {
        allowed: true,
        actionCost: cost,
        selfManagedBudget: true,
        ...(match ? { reason: `${match.ability.name}: Required ${cost} action unavailable.` } : {})
      };
    },
    execute: (state, actorId, parsed) =>
      activateEquippedItemAbility(state, actorId, parsed.itemEntityId as EntityId, parsed.abilityId)
  };

/** Essentia reallocation handler (`reallocate_points:essentia:...`). */
export const reallocateEssentiaHandler: DnD35eUseAbilityHandler<
  NonNullable<ReturnType<typeof parseReallocatePointsEffectId>>
> = {
  id: 'reallocate_essentia',
  parse(effectId) {
    const parsed = parseReallocatePointsEffectId(effectId);
    return parsed && parsed.poolId === DND35E_INCARNUM_KEY.EssentiaPoolId ? parsed : undefined;
  },
  resolveCostAndPreflight(state, actorId) {
    const pointComp = getComponent(state, actorId, ComponentType.PointAllocation) as
      PointAllocationComponent | undefined;
    if (pointComp?.pools[DND35E_INCARNUM_KEY.EssentiaPoolId]?.reallocatedThisRound === true) {
      return {
        allowed: false,
        actionCost: 'swift',
        headText: 'Already Reallocated',
        reason: 'Essentia can only be reallocated once per round.'
      };
    }
    return { allowed: true, actionCost: 'swift' };
  },
  execute: (state, actorId, parsed) => reallocateActorEssentia(state, actorId, parsed.allocations)
};

/** Soulmeld teleportation handler (`soulmeld:<meldId>`). */
export const soulmeldTeleportHandler: DnD35eUseAbilityHandler<string> = {
  id: 'soulmeld',
  parse: (effectId) =>
    effectId.startsWith(DND35E_INCARNUM_KEY.EffectPrefixSoulmeld)
      ? effectId.slice(DND35E_INCARNUM_KEY.EffectPrefixSoulmeld.length)
      : undefined,
  targetingVerbs: [DND35E_INCARNUM_KEY.VerbSoulmeldTeleport],
  resolveCostAndPreflight(state, actorId, meldId) {
    const meldDef = getDnD35SystemContent(state.campaign)?.soulmelds?.[meldId];
    const pointComp = getComponent(state, actorId, ComponentType.PointAllocation) as
      PointAllocationComponent | undefined;
    const tp = meldDef
      ? resolveSoulmeldTeleportProfile(getDnD35EntityData(state as GameState, actorId), pointComp, meldDef)
      : undefined;
    if (!tp)
      return {
        allowed: false,
        actionCost: 'standard',
        headText: 'Cannot Activate',
        reason: 'Soulmeld teleportation profile is not active.'
      };
    return { allowed: true, actionCost: tp.actionCost };
  },
  execute: (state, actorId, meldId) => initiateSoulmeldTeleportTargeting(state, actorId, meldId),
  resolveTargetedActionCost(state, actorId, context) {
    const meldDef = context.spellId ? getDnD35SystemContent(state.campaign)?.soulmelds?.[context.spellId] : undefined;
    const pointComp = getComponent(state, actorId, ComponentType.PointAllocation) as
      PointAllocationComponent | undefined;
    const tp = meldDef
      ? resolveSoulmeldTeleportProfile(getDnD35EntityData(state as GameState, actorId), pointComp, meldDef)
      : undefined;
    if (!tp)
      return {
        allowed: false,
        actionCost: 'standard',
        headText: 'Cannot Activate',
        reason: 'Soulmeld teleportation profile is not active.'
      };
    return { allowed: true, actionCost: tp.actionCost };
  },
  executeTargeted: (state, actorId, targetPos, context) =>
    context.spellId
      ? executeSoulmeldTeleport(state, actorId, context.spellId, targetPos.x, targetPos.y)
      : { state, success: false }
};

/** Declarative Resource Pool Ability handler (`pool:<poolId>`) & `immediate_evade_teleport`. */
export const resourcePoolUseAbilityHandler: DnD35eUseAbilityHandler<string> = {
  id: 'resource_pool',
  parse: (effectId) =>
    effectId.startsWith(CONSOLE_EFFECT_ID_PREFIX.Pool)
      ? effectId.slice(CONSOLE_EFFECT_ID_PREFIX.Pool.length)
      : undefined,
  targetingVerbs: ['pool_ability', DND35E_REACTION_KEY.VerbImmediateEvadeTeleport],
  resolveCostAndPreflight(state, actorId, poolId) {
    const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
    const cost = resolveEffectivePoolActionCost(
      state as GameState,
      actorId,
      poolId,
      poolComp?.pools[poolId],
      getDnD35SystemContent(state.campaign)
    ).actionCost;
    return { allowed: true, actionCost: cost };
  },
  execute(state, actorId, poolId) {
    const sys = getDnD35SystemContent(state.campaign) ?? undefined;
    const dndData = getDnD35EntityData(state, actorId);
    const resolvedDesc =
      findActorResourcePoolDescriptor(dndData, poolId, sys) ?? findSystemResourcePoolDescriptor(poolId, sys);
    const poolAction = resolvedDesc?.poolDesc.poolAction;
    const needsAlly =
      (poolAction?.kind === 'status_buff' || poolAction?.kind === 'arm_declared_roll_bonus') &&
      (poolAction.targetMode === 'chosen_ally' || poolAction.targetMode === 'self_or_chosen_ally');
    const needsEnemy = poolAction?.kind === 'reserve_save_or_condition';
    if (needsAlly || needsEnemy) {
      const pos = getComponent(state, actorId, ComponentType.Position);
      if (!pos) return { state, success: false };
      return {
        state: addMessage(
          {
            ...state,
            targetingMode: {
              active: true,
              x: pos.x,
              y: pos.y,
              maxRangeTiles: Math.max(1, Math.floor(poolAction.rangeFt / FEET_PER_GRID_SQUARE)),
              context: {
                verb: 'pool_ability',
                convertedSpellId: poolId,
                ...(needsEnemy ? { isOffensive: true, skipAllies: true } : { isOffensive: false })
              }
            }
          },
          `Select a target within ${poolAction.rangeFt} ft for ${resolvedDesc?.label ?? poolId.replace(/_/g, ' ')}.`,
          MessageLogCategory.System
        ),
        success: true
      };
    }
    return executeDnD35eResourcePoolAbility(state, actorId, poolId);
  },
  resolveTargetedActionCost(state, actorId, context) {
    if (context.verb === DND35E_REACTION_KEY.VerbImmediateEvadeTeleport) return { allowed: true, actionCost: 'swift' };
    if (!context.convertedSpellId) return { allowed: true, actionCost: 'standard' };
    const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
    return {
      allowed: true,
      actionCost: resolveEffectivePoolActionCost(
        state as GameState,
        actorId,
        context.convertedSpellId,
        poolComp?.pools[context.convertedSpellId],
        getDnD35SystemContent(state.campaign)
      ).actionCost
    };
  },
  executeTargeted(state, actorId, targetPos, context) {
    if (context.verb === DND35E_REACTION_KEY.VerbImmediateEvadeTeleport) {
      return executeAbruptJauntTeleport(state, actorId, targetPos.x, targetPos.y, true, {
        ...(context.spellId !== undefined ? { poolId: context.spellId } : {})
      });
    }
    if (!context.convertedSpellId) return { state, success: false };
    const requireEnemy = context.isOffensive === true;
    const targetId = pickLivingTargetAtPos(state, actorId, targetPos, requireEnemy ? 'hostile_only' : 'ally_only');
    if (targetId === undefined) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'No Target',
          logMessage: requireEnemy
            ? 'Select a living hostile target in range.'
            : 'Select a living ally (or yourself) in range.',
          dedupeKey: `${actorId}:pool_ability:no_target`
        }),
        success: false
      };
    }
    return executeDnD35eResourcePoolAbility(state, actorId, context.convertedSpellId, {
      targetEntityId: targetId,
      targetPos: { x: targetPos.x, y: targetPos.y }
    });
  }
};
