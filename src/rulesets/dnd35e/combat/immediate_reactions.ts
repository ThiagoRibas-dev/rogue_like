import { consumeResourcePool, getComponent, resolveEntityDisplayName } from '../../../core/ecs.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  displaceEntityStep,
  evaluateTileTraversal,
  getEntityMovementModes
} from '../../../systems/movement_displacement.ts';
import { evaluateFootprintOccupancy, getEntitySpatialProfile } from '../../../systems/movement_footprint.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type ImmediateReactionTrigger,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { useImmediateAction } from '../action_economy_reactions.ts';
import { hydrateEntityRoundActionBudget } from '../cartridge/dnd35e_turn_budget.ts';
import { DND35E_PSIONICS_KEY } from '../constants/protocol_keys.constants.ts';
import { parsePsionicEffectId, resolvePsionicPowerScale } from '../magic/psionics_scaling.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import {
  findActorResourcePoolDescriptor,
  findSystemResourcePoolDescriptor
} from '../progression/ledger_resource_pools.ts';
import { evaluateCover } from '../spatial/cover_senses.ts';
import { isTargetWithinMeleeReach } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { BonusType, SaveType, StatModifier } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';

/** Default range in grid squares (`2` tiles = `10 ft`) for immediate evade teleports. */
export const ABRUPT_JAUNT_MAX_TILES = 2;

/** Duration of Invisible Fist invisibility status in rounds (`1`). */
export const INVISIBLE_FIST_DURATION_ROUNDS = 1;

/** Cooldown of Invisible Fist in rounds (`3`). */
export const INVISIBLE_FIST_COOLDOWN_ROUNDS = 3;

/** Status effect ID for active invisibility granted by Invisible Fist. */
export const INVISIBLE_ACTIVE_STATUS_ID = 'invisible_active';

/** Status effect ID tracking the 3-round cooldown on Invisible Fist. */
export const INVISIBLE_FIST_COOLDOWN_STATUS_ID = 'invisible_fist_cooldown';

function isTileValidEvadeDestination(
  state: GameState,
  actorId: EntityId,
  actorPos: PositionComponent,
  targetX: number,
  targetY: number,
  maxTiles: number
): boolean {
  if (!isInMapBounds(state.map, targetX, targetY)) return false;
  const distTiles = Math.max(Math.abs(targetX - actorPos.x), Math.abs(targetY - actorPos.y));
  if (distTiles < 1 || distTiles > maxTiles) return false;
  const movementModes = getEntityMovementModes(state, actorId);
  const profile = getEntitySpatialProfile(state, actorId, actorPos.facing);
  const w = profile.baseWidth;
  const h = profile.baseHeight;
  for (let oy = 0; oy < h; oy++) {
    for (let ox = 0; ox < w; ox++) {
      const cx = targetX + ox;
      const cy = targetY + oy;
      if (!isInMapBounds(state.map, cx, cy)) return false;
      const tileDef = getTileDefAt(state, cx, cy);
      const traversal = evaluateTileTraversal(tileDef, movementModes, state, cx, cy);
      if (traversal.passability !== 'unimpeded' && traversal.passability !== 'difficult') return false;
    }
  }

  const occupancy = evaluateFootprintOccupancy({
    state,
    moverId: actorId,
    moverPos: actorPos,
    targetX,
    targetY,
    targetW: w,
    targetH: h
  });
  if (occupancy.blocked) return false;

  const isWallAt = (x: number, y: number): boolean => {
    if (!isInMapBounds(state.map, x, y)) return true;
    return !getTileDefAt(state, x, y)?.transparent;
  };
  return !evaluateCover(actorPos, { x: targetX, y: targetY }, isWallAt).blocksLineOfEffect;
}

function tryConsumeImmediatePoolAndAction(
  state: GameState,
  actorId: EntityId,
  poolId: string,
  abilityName: string,
  isOnTurn: boolean,
  costAmount = 1
): { readonly state: GameState; readonly allowed: boolean } {
  const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  if ((poolComp?.pools[poolId]?.current ?? 0) < costAmount) {
    return {
      state: addMessage(state, `${abilityName}: Insufficient uses/points remaining.`, MessageLogCategory.System),
      allowed: false
    };
  }
  const dndData = getDnD35EntityData(state, actorId);
  const activeBudget = dndData.actionBudget ?? hydrateEntityRoundActionBudget(state, actorId);
  const immRes = useImmediateAction(activeBudget, isOnTurn);
  if (!immRes.allowed) {
    return {
      state: addMessage(state, `${abilityName}: No Swift or Immediate Action available.`, MessageLogCategory.System),
      allowed: false
    };
  }
  const consumed = consumeResourcePool(state, actorId, poolId, costAmount);
  if (!consumed.allowed) {
    return {
      state: addMessage(state, `${abilityName}: Unable to consume pool charge.`, MessageLogCategory.System),
      allowed: false
    };
  }
  const nextState = setDnD35EntityData(consumed.state, actorId, {
    ...getDnD35EntityData(consumed.state, actorId),
    actionBudget: immRes.allowed ? immRes.budget : activeBudget
  });
  return { state: nextState, allowed: true };
}

/**
 * Executes a declarative immediate self-status reaction pool ability (e.g., *Invisible Fist*),
 * enforcing cooldown status checks, pool charges, and immediate action consumption.
 */
export function executeImmediateSelfStatusReaction(
  state: GameState,
  actorId: EntityId,
  options: {
    readonly poolId: string;
    readonly abilityName: string;
    readonly statusId: string;
    readonly durationRounds: number;
    readonly cooldownStatusId?: string | undefined;
    readonly cooldownRounds?: number | undefined;
    readonly floatingText?: string | undefined;
    readonly isOnTurn: boolean;
  }
): { readonly state: GameState; readonly success: boolean } {
  const statuses = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (options.cooldownStatusId) {
    const cd = statuses?.activeEffects.find((e) => e.effectId === options.cooldownStatusId);
    if (cd && cd.duration > 0) {
      const msg = `${options.abilityName} is on cooldown (${cd.duration} rounds remaining).`;
      return { state: addMessage(state, msg, MessageLogCategory.System), success: false };
    }
  }
  const consumed = tryConsumeImmediatePoolAndAction(
    state,
    actorId,
    options.poolId,
    options.abilityName,
    options.isOnTurn
  );
  if (!consumed.allowed) return { state: consumed.state, success: false };

  let next = applyStatusEffect(consumed.state, actorId, options.statusId, options.durationRounds, actorId, undefined, {
    displayName: options.abilityName,
    polarity: 'buff'
  });
  if (options.cooldownStatusId && options.cooldownRounds && options.cooldownRounds > 0) {
    next = applyStatusEffect(next, actorId, options.cooldownStatusId, options.cooldownRounds, actorId);
  }
  if (options.floatingText) {
    next = addFloatingText(next, actorId, options.floatingText, '#a29bfe');
  }
  const log = `[Immediate Action] ${options.abilityName} activates (${options.durationRounds} round(s))!`;
  return { state: addMessage(next, log, MessageLogCategory.System), success: true };
}

/** Executes Monk's **Invisible Fist** immediate action ability (`Exemplars of Evil p. 21`). */
export function executeInvisibleFistImmediate(
  state: GameState,
  actorId: EntityId,
  isOnTurn: boolean
): { readonly state: GameState; readonly success: boolean } {
  return executeImmediateSelfStatusReaction(state, actorId, {
    poolId: 'invisible_fist',
    abilityName: 'Invisible Fist',
    statusId: INVISIBLE_ACTIVE_STATUS_ID,
    durationRounds: INVISIBLE_FIST_DURATION_ROUNDS,
    cooldownStatusId: INVISIBLE_FIST_COOLDOWN_STATUS_ID,
    cooldownRounds: INVISIBLE_FIST_COOLDOWN_ROUNDS,
    floatingText: 'INVISIBLE!',
    isOnTurn
  });
}

/** Initiates interactive two-step targeting mode for a declarative immediate evade teleport ability. */
export function initiateImmediateEvadeTeleportTargeting(
  state: GameState,
  actorId: EntityId,
  poolId: string,
  abilityName: string,
  maxRangeTiles = ABRUPT_JAUNT_MAX_TILES
): { readonly state: GameState; readonly success: boolean } {
  const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  if ((poolComp?.pools[poolId]?.current ?? 0) <= 0) {
    return {
      state: addMessage(state, `${abilityName}: No uses remaining today.`, MessageLogCategory.System),
      success: false
    };
  }
  const activeBudget =
    getDnD35EntityData(state, actorId).actionBudget ?? hydrateEntityRoundActionBudget(state, actorId);
  if (!useImmediateAction(activeBudget, true).allowed) {
    return {
      state: addMessage(state, `${abilityName}: No Swift or Immediate Action available.`, MessageLogCategory.System),
      success: false
    };
  }
  const pos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) return { state, success: false };

  const targetingMode = {
    active: true,
    x: pos.x,
    y: pos.y,
    maxRangeTiles,
    context: { verb: 'abrupt_jaunt', spellId: poolId }
  };
  const rangeFt = maxRangeTiles * FEET_PER_GRID_SQUARE;
  const prompt = `${abilityName} active (${rangeFt} ft immediate teleport). Select destination tile and confirm.`;
  return { state: addMessage({ ...state, targetingMode }, prompt, MessageLogCategory.System), success: true };
}

/** Initiates interactive two-step targeting mode (`maxRangeTiles: 2` = `10 ft`) for **Abrupt Jaunt**. */
export function initiateAbruptJauntTargeting(
  state: GameState,
  actorId: EntityId
): { readonly state: GameState; readonly success: boolean } {
  return initiateImmediateEvadeTeleportTargeting(
    state,
    actorId,
    'abrupt_jaunt',
    'Abrupt Jaunt',
    ABRUPT_JAUNT_MAX_TILES
  );
}

/** Executes Conjurer's **Abrupt Jaunt** (or any `immediate_evade_teleport`) 10-ft spatial teleportation. */
export function executeAbruptJauntTeleport(
  state: GameState,
  actorId: EntityId,
  targetX: number,
  targetY: number,
  isOnTurn: boolean,
  options?: {
    readonly poolId?: string | undefined;
    readonly abilityName?: string | undefined;
    readonly maxRangeTiles?: number | undefined;
    readonly floatingText?: string | undefined;
    readonly actionVerb?: string | undefined;
  }
): { readonly state: GameState; readonly success: boolean } {
  const poolId = options?.poolId ?? 'abrupt_jaunt';
  const sysContent = getDnD35SystemContent(state.campaign);
  const sysPoolAction = findSystemResourcePoolDescriptor(poolId, sysContent)?.poolDesc.poolAction;
  const abilityName = options?.abilityName ?? 'Abrupt Jaunt';
  const maxTiles = options?.maxRangeTiles ?? ABRUPT_JAUNT_MAX_TILES;
  const actionVerb =
    options?.actionVerb ??
    (sysPoolAction?.kind === 'immediate_evade_teleport' ? sysPoolAction.actionVerb : undefined) ??
    'abruptly teleports';

  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!actorPos) return { state, success: false };

  const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  if ((poolComp?.pools[poolId]?.current ?? 0) <= 0) {
    return {
      state: addMessage(state, `${abilityName}: No uses remaining today.`, MessageLogCategory.System),
      success: false
    };
  }
  const dndData = getDnD35EntityData(state, actorId);
  const activeBudget = dndData.actionBudget ?? hydrateEntityRoundActionBudget(state, actorId);
  if (!useImmediateAction(activeBudget, isOnTurn).allowed) {
    return {
      state: addMessage(state, `${abilityName}: No Swift or Immediate Action available.`, MessageLogCategory.System),
      success: false
    };
  }
  if (!isTileValidEvadeDestination(state, actorId, actorPos, targetX, targetY, maxTiles)) {
    const err = `${abilityName}: Destination must be an unoccupied, visible walkable square within ${maxTiles * FEET_PER_GRID_SQUARE} ft.`;
    return { state: addMessage(state, err, MessageLogCategory.System), success: false };
  }

  const teleportRes = displaceEntityStep({
    state,
    entityId: actorId,
    targetX,
    targetY,
    context: {
      mode: 'teleport',
      isForced: false,
      provokesAoO: false,
      sourceEntityId: actorId
    }
  });
  if (!teleportRes.moved) {
    return {
      state: addMessage(state, `${abilityName}: Destination is blocked.`, MessageLogCategory.System),
      success: false
    };
  }

  const consumed = tryConsumeImmediatePoolAndAction(teleportRes.state, actorId, poolId, abilityName, isOnTurn);
  if (!consumed.allowed) return { state: consumed.state, success: false };

  let next = consumed.state;
  const name = resolveEntityDisplayName(next, actorId, 'Actor');
  const distFt = Math.max(Math.abs(targetX - actorPos.x), Math.abs(targetY - actorPos.y)) * FEET_PER_GRID_SQUARE;
  next = addFloatingText(next, actorId, options?.floatingText ?? 'JAUNT!', '#74b9ff');
  const log = `[Immediate Action] ${name} ${actionVerb} ${distFt} ft to (${targetX}, ${targetY}) via ${abilityName}!`;
  return { state: addMessage(next, log, MessageLogCategory.System), success: true };
}

function findBestEvadeTile(
  state: GameState,
  defenderId: EntityId,
  defenderPos: PositionComponent,
  threatPos: PositionComponent,
  maxTiles: number
): { readonly x: number; readonly y: number } | undefined {
  let bestTile: { readonly x: number; readonly y: number } | undefined;
  let bestDist = Math.max(Math.abs(defenderPos.x - threatPos.x), Math.abs(defenderPos.y - threatPos.y));
  for (let dy = -maxTiles; dy <= maxTiles; dy++) {
    for (let dx = -maxTiles; dx <= maxTiles; dx++) {
      const cx = defenderPos.x + dx;
      const cy = defenderPos.y + dy;
      if ((dx === 0 && dy === 0) || !isTileValidEvadeDestination(state, defenderId, defenderPos, cx, cy, maxTiles))
        continue;
      const distFromThreat = Math.max(Math.abs(cx - threatPos.x), Math.abs(cy - threatPos.y));
      if (distFromThreat > bestDist) {
        bestDist = distFromThreat;
        bestTile = { x: cx, y: cy };
      }
    }
  }
  return bestTile;
}

/** Evaluates armed off-turn Immediate Action reaction policies declaratively on `defenderId` when a hostile attack/move trigger occurs. */
export function evaluateOffTurnImmediateReactions(
  state: GameState,
  triggerWindow: 'on_enemy_adjacent_move' | 'before_melee_attack' | 'before_any_attack',
  triggeringActorId: EntityId,
  defenderId: EntityId
): { readonly state: GameState; readonly triggered: boolean; readonly defenderTeleportedOutOfReach: boolean } {
  if (triggeringActorId === defenderId || !isHostile(state, triggeringActorId, defenderId)) {
    return { state, triggered: false, defenderTeleportedOutOfReach: false };
  }
  const policies = (
    getComponent(state, defenderId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined
  )?.reactionPolicies;
  if (!policies) return { state, triggered: false, defenderTeleportedOutOfReach: false };

  const matchesWindow = (t: string): boolean =>
    t !== 'off' && (t === triggerWindow || (t === 'before_any_attack' && triggerWindow === 'before_melee_attack'));

  const dndData = getDnD35EntityData(state, defenderId);
  const sysContent = getDnD35SystemContent(state.campaign);
  const poolComp = getComponent(state, defenderId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;

  for (const [poolId, policy] of Object.entries(policies)) {
    if (!policy.enabled || !matchesWindow(policy.trigger)) continue;
    const desc =
      findActorResourcePoolDescriptor(dndData, poolId, sysContent) ??
      (poolComp?.pools[poolId] !== undefined ? findSystemResourcePoolDescriptor(poolId, sysContent) : undefined);
    const poolAction = desc?.poolDesc.poolAction;
    if (!poolAction) continue;

    if (poolAction.kind === 'immediate_evade_teleport') {
      const defPos = getComponent(state, defenderId, ComponentType.Position) as PositionComponent | undefined;
      const atkPos = getComponent(state, triggeringActorId, ComponentType.Position) as PositionComponent | undefined;
      const evadeTile =
        defPos && atkPos ? findBestEvadeTile(state, defenderId, defPos, atkPos, poolAction.maxRangeTiles) : undefined;
      if (evadeTile && atkPos && defPos) {
        const res = executeAbruptJauntTeleport(state, defenderId, evadeTile.x, evadeTile.y, false, {
          poolId,
          abilityName: desc.label,
          maxRangeTiles: poolAction.maxRangeTiles,
          floatingText: poolAction.floatingText,
          actionVerb: poolAction.actionVerb
        });
        if (res.success) {
          const reachRes = isTargetWithinMeleeReach(res.state, triggeringActorId, defenderId, undefined, {
            targetPosOverride: { x: evadeTile.x, y: evadeTile.y, z: defPos.z ?? 0 }
          });
          return { state: res.state, triggered: true, defenderTeleportedOutOfReach: !reachRes.inReach };
        }
      }
    } else if (poolAction.kind === 'immediate_self_status') {
      const res = executeImmediateSelfStatusReaction(state, defenderId, {
        poolId,
        abilityName: desc.label,
        statusId: poolAction.statusId,
        durationRounds: poolAction.durationRounds,
        cooldownStatusId: poolAction.cooldownStatusId,
        cooldownRounds: poolAction.cooldownRounds,
        floatingText: poolAction.floatingText,
        isOnTurn: false
      });
      if (res.success) {
        return { state: res.state, triggered: true, defenderTeleportedOutOfReach: false };
      }
    }
  }

  return { state, triggered: false, defenderTeleportedOutOfReach: false };
}

/** Evaluates armed Immediate Action save-boosting reaction policies (e.g. *Empty Mind*) before rolling a save. */
export function evaluateSaveImmediateReaction(
  state: GameState,
  entityId: EntityId,
  saveType: SaveType
): { readonly state: GameState; readonly saveBonus: number; readonly triggeredFeatureName?: string | undefined } {
  const policies = (
    getComponent(state, entityId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined
  )?.reactionPolicies;
  if (!policies) return { state, saveBonus: 0 };

  const expectedWindow = saveType === 'will' ? 'on_will_save' : saveType === 'fort' ? 'on_fort_save' : 'on_ref_save';
  const sysContent = getDnD35SystemContent(state.campaign);
  if (!sysContent?.psionicPowers) return { state, saveBonus: 0 };

  const dndData = getDnD35EntityData(state, entityId);
  const isOnTurn = false;
  const activeStatuses = (
    getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined
  )?.activeEffects;

  for (const [policyKey, policy] of Object.entries(policies)) {
    if (!policy.enabled || policy.trigger !== expectedWindow) continue;
    const parsed = parsePsionicEffectId(policyKey);
    const powerId = parsed?.powerId ?? policyKey;
    const isPla = parsed?.mode === 'pla' || policyKey.startsWith(DND35E_PSIONICS_KEY.PsiLikeAbilityPoolPrefix);
    const powerDef = sysContent.psionicPowers[powerId];
    const reaction = powerDef?.immediateReaction;
    if (!powerDef || !reaction || !reaction.triggerWindows.includes(expectedWindow)) continue;
    if (activeStatuses?.some((e) => e.effectId === `psionic_save_${powerDef.id}` && e.duration > 0)) continue;

    const scaled = resolvePsionicPowerScale(dndData, powerDef, {
      isPsiLikeAbility: isPla,
      ...(parsed?.explicitAugmentPp !== undefined ? { requestedAugmentPp: parsed.explicitAugmentPp } : {})
    });
    if (scaled.exceedsManifesterCap) continue;

    const poolId = isPla
      ? `${DND35E_PSIONICS_KEY.PsiLikeAbilityPoolPrefix}${powerId}`
      : DND35E_PSIONICS_KEY.PowerPointsPoolId;
    const cost = isPla ? 1 : scaled.ppSpentFromPool;
    const consumed = tryConsumeImmediatePoolAndAction(state, entityId, poolId, powerDef.name, isOnTurn, cost);
    if (!consumed.allowed) continue;

    const totalBonus = reaction.saveBonusBase + scaled.modifierValueBonus;
    const sourcePath = `${isPla ? 'pla' : 'psionic'}:${powerDef.id}/reaction_save`;
    const saveTargetStat = saveType === 'will' ? 'save_will' : saveType === 'fort' ? 'save_fort' : 'save_ref';
    const saveMod: StatModifier = {
      targetStat: saveTargetStat,
      value: totalBonus,
      bonusType: (reaction.bonusType || 'untyped') as BonusType,
      sourceId: `${sourcePath}:bonus`,
      sourcePath,
      origin: isPla ? 'sp' : 'su'
    };
    const latestDnd = getDnD35EntityData(consumed.state, entityId);
    let nextState = setDnD35EntityData(consumed.state, entityId, {
      ...latestDnd,
      statModifiers: [...revokeModifiersByPathPrefix(latestDnd.statModifiers ?? [], sourcePath), saveMod]
    });
    nextState = applyStatusEffect(
      nextState,
      entityId,
      `psionic_save_${powerDef.id}`,
      reaction.durationRounds,
      entityId,
      undefined,
      {
        displayName: `${powerDef.name} (+${totalBonus} ${saveType.toUpperCase()})`,
        sourcePath,
        casterLevel: totalBonus,
        replaceExisting: true,
        polarity: 'buff'
      }
    );
    if (reaction.floatingText) {
      nextState = addFloatingText(nextState, entityId, reaction.floatingText, '#74b9ff');
    }
    nextState = addMessage(
      nextState,
      `[Immediate Action] ${powerDef.name} grants +${totalBonus} on ${saveType.toUpperCase()} saves!`,
      MessageLogCategory.System
    );
    return { state: nextState, saveBonus: totalBonus, triggeredFeatureName: powerDef.name };
  }

  return { state, saveBonus: 0 };
}

/**
 * Evaluates armed `'on_incoming_psionic_or_spell'` Immediate Action defense policies (e.g., *Tower of Iron Will* PR floor
 * or *Intellect Fortress* magic/psionic damage halving) on `targetId` against a hostile spell/power from `casterId`.
 */
export function evaluateIncomingMagicOrPsionicReaction(
  state: GameState,
  targetId: EntityId,
  casterId: EntityId
): { readonly state: GameState; readonly triggered: boolean } {
  if (targetId === casterId || !isHostile(state, casterId, targetId)) {
    return { state, triggered: false };
  }
  const policies = (
    getComponent(state, targetId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined
  )?.reactionPolicies;
  if (!policies) return { state, triggered: false };

  const sysContent = getDnD35SystemContent(state.campaign);
  if (!sysContent?.psionicPowers) return { state, triggered: false };

  const dndData = getDnD35EntityData(state, targetId);
  const isOnTurn = false;

  for (const [policyKey, policy] of Object.entries(policies)) {
    if (!policy.enabled || policy.trigger !== 'on_incoming_psionic_or_spell') continue;
    const parsed = parsePsionicEffectId(policyKey);
    const powerId = parsed?.powerId ?? policyKey;
    const isPla = parsed?.mode === 'pla' || policyKey.startsWith(DND35E_PSIONICS_KEY.PsiLikeAbilityPoolPrefix);
    const powerDef = sysContent.psionicPowers[powerId];
    const reaction = powerDef?.immediateReaction;
    if (!powerDef || !reaction || !reaction.triggerWindows.includes('on_incoming_psionic_or_spell')) continue;

    const scaled = resolvePsionicPowerScale(dndData, powerDef, {
      isPsiLikeAbility: isPla,
      ...(parsed?.explicitAugmentPp !== undefined ? { requestedAugmentPp: parsed.explicitAugmentPp } : {})
    });
    if (scaled.exceedsManifesterCap) continue;

    const poolId = isPla
      ? `${DND35E_PSIONICS_KEY.PsiLikeAbilityPoolPrefix}${powerId}`
      : DND35E_PSIONICS_KEY.PowerPointsPoolId;
    const cost = isPla ? 1 : scaled.ppSpentFromPool;
    const consumed = tryConsumeImmediatePoolAndAction(state, targetId, poolId, powerDef.name, isOnTurn, cost);
    if (!consumed.allowed) continue;

    let nextState = consumed.state;
    const grantedPr = scaled.grantedPr;
    if (grantedPr > 0) {
      nextState = applyStatusEffect(
        nextState,
        targetId,
        `reactive_pr:${powerDef.id}`,
        reaction.durationRounds,
        targetId,
        undefined,
        {
          displayName: `${powerDef.name} (PR ${grantedPr})`,
          casterLevel: grantedPr,
          replaceExisting: true,
          polarity: 'buff'
        }
      );
    }
    if (reaction.halvesIncomingMagicOrPsionicDamage) {
      nextState = applyStatusEffect(
        nextState,
        targetId,
        'intellect_fortress_active',
        reaction.durationRounds,
        targetId,
        undefined,
        {
          displayName: `${powerDef.name} (1/2 Magic/Psi Dmg)`,
          replaceExisting: true,
          polarity: 'buff'
        }
      );
    }
    if (reaction.floatingText) {
      nextState = addFloatingText(nextState, targetId, reaction.floatingText, '#a29bfe');
    }
    const targetName = resolveEntityDisplayName(nextState, targetId, `Actor #${targetId}`);
    nextState = addMessage(
      nextState,
      `[Immediate Action] ${targetName} triggers ${powerDef.name}${grantedPr > 0 ? ` (PR ${grantedPr})` : ''}!`,
      MessageLogCategory.System
    );
    return { state: nextState, triggered: true };
  }

  return { state, triggered: false };
}

/** Cycles a reaction policy between `'off'`, `'before_melee_attack'`, `'before_any_attack'`, and `'on_enemy_adjacent_move'`. */
export function getNextReactionTrigger(
  currentTrigger: string | undefined
): 'off' | 'before_melee_attack' | 'before_any_attack' | 'on_enemy_adjacent_move' {
  if (currentTrigger === 'before_melee_attack') return 'before_any_attack';
  if (currentTrigger === 'before_any_attack') return 'on_enemy_adjacent_move';
  if (currentTrigger === 'on_enemy_adjacent_move') return 'off';
  return 'before_melee_attack';
}

/** Toggles the off-turn Counterspell reaction mode between `'off'` and `'on_enemy_spell_cast'`. */
export function getNextCounterspellReactionTrigger(currentTrigger: string | undefined): 'off' | 'on_enemy_spell_cast' {
  return currentTrigger === 'on_enemy_spell_cast' ? 'off' : 'on_enemy_spell_cast';
}

/** Cycles a reaction policy declaratively across its declared `supportedTriggers` and `'off'`. */
export function getNextDeclarativeReactionTrigger(
  currentTrigger: ImmediateReactionTrigger | undefined,
  supportedTriggers: ReadonlyArray<ImmediateReactionTrigger>
): ImmediateReactionTrigger {
  if (supportedTriggers.length === 0) return 'off';
  const curIdx = currentTrigger ? supportedTriggers.indexOf(currentTrigger) : -1;
  if (curIdx === -1) return supportedTriggers[0]!;
  if (curIdx + 1 >= supportedTriggers.length) return 'off';
  return supportedTriggers[curIdx + 1]!;
}

/** Exposes living hostile adjacent defenders for movement-step reaction checks. */
export function evaluateAdjacentEnemyReactionsOnMove(
  state: GameState,
  moverId: EntityId,
  toPos: { readonly x: number; readonly y: number }
): GameState {
  let runningState = state;
  const moverPos = getComponent(runningState, moverId, ComponentType.Position) as PositionComponent | undefined;
  for (const candId of state.entities) {
    if (candId === moverId) continue;
    const candFighter = getComponent(runningState, candId, ComponentType.Fighter) as FighterComponent | undefined;
    const candPos = getComponent(runningState, candId, ComponentType.Position) as PositionComponent | undefined;
    if (!candFighter || candFighter.hp <= 0 || !candPos || !isHostile(runningState, moverId, candId)) continue;
    const reachCheck = isTargetWithinMeleeReach(runningState, candId, moverId, undefined, {
      targetPosOverride: { x: toPos.x, y: toPos.y, z: moverPos?.z ?? 0 }
    });
    if (reachCheck.inReach) {
      runningState = evaluateOffTurnImmediateReactions(runningState, 'on_enemy_adjacent_move', moverId, candId).state;
    }
  }
  return runningState;
}
