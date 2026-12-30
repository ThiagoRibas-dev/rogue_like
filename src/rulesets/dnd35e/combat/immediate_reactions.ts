import { addComponent, getComponent, queryEntities, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import {
  clearPreArmedReactionPolicy,
  isPlayerOrCompanionReactor,
  raisePendingReactionPrompt,
  resolveReactionPolicyMode
} from '../../../systems/combat/reaction_prompt.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  displaceEntityStep,
  evaluateTileTraversal,
  getEntityMovementModes
} from '../../../systems/movement_displacement.ts';
import { evaluateFootprintOccupancy, getEntitySpatialProfile } from '../../../systems/movement_footprint.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { getPoolActionDescriptor } from './pool_action_descriptors.ts';
import type { MartialCounterExecutionHooks } from './maneuver_counter_registry.ts';
import {
  evaluateAllyMartialCounter,
  evaluateAttackMartialCounters,
  evaluateSaveMartialCounters
} from './maneuver_counter_units.ts';
import {
  commitValidatedActionBudget,
  INCOMING_REACTION_POOL_UNITS,
  isIncomingReactionPoolKind,
  validateImmediateOrSwiftAction,
  type IncomingPoolReactionHooks
} from './reaction_orchestrator.ts';
import {
  ComponentType,
  type FighterComponent,
  type ImmediateReactionPolicy,
  type ImmediateReactionTrigger,
  type InteractionChain,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState, PendingReactionDeferredContext } from '../../../types/game-state.types.ts';
import {
  buildDnD35DeferredContext,
  buildDnD35ReactionOption,
  type DnD35DeferredDeckRecovery,
  type DnD35DeferredStrikeManeuver
} from '../types/dnd35e_reaction.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { isEntityCurrentlyOnTurn } from '../cartridge/action_budget_hydration.ts';
import { DND35E_PSIONICS_KEY, DND35E_REACTION_KEY } from '../constants/protocol_keys.constants.ts';
import { parsePsionicEffectId, resolvePsionicPowerScale } from '../magic/psionics_scaling.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import {
  findActorResourcePoolDescriptor,
  findSystemResourcePoolDescriptor
} from '../progression/ledger_resource_pools.ts';
import { evaluateSpatialCoverInState } from '../spatial/cover_senses.ts';
import { isTargetWithinMeleeReach, measureFootprintToFootprintDistanceFt } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { BonusType, SaveType, StatModifier, StatModifierCondition } from '../types/dnd35e.types.ts';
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

/** Prefix used when storing reaction policy preferences for active dischargeable status effects. */
export const STATUS_REACTION_POLICY_PREFIX = 'status:';

function matchesDischargeTriggerWindow(
  configuredWindows: ReadonlyArray<ImmediateReactionTrigger>,
  requestedWindow: ImmediateReactionTrigger
): boolean {
  if (configuredWindows.includes(requestedWindow)) return true;
  if (
    (requestedWindow === 'on_will_save' || requestedWindow === 'on_fort_save' || requestedWindow === 'on_ref_save') &&
    configuredWindows.includes('on_any_save')
  ) {
    return true;
  }
  if (requestedWindow === 'before_melee_attack' && configuredWindows.includes('before_any_attack')) {
    return true;
  }
  return false;
}

/** Result of evaluating a dormant dischargeable status buff (`Visions of the Future`, `Divine Insight`). */
export interface StatusDischargeResult {
  readonly state: GameState;
  readonly triggered: boolean;
  readonly promptedForReaction: boolean;
  readonly dischargedEffectIds: ReadonlyArray<string>;
  readonly grantedModifiers: ReadonlyArray<StatModifier>;
  readonly totalSaveBonus: number;
}

export interface IncomingAttackContinuationOptions {
  readonly isChargeAttack?: boolean | undefined;
  readonly skipActionBudgetCheck?: boolean | undefined;
  readonly flatAttackBonus?: number | undefined;
  readonly damageBonus?: number | undefined;
  readonly defenseAcFloor?: number | undefined;
  readonly interaction?: InteractionChain | undefined;
  readonly forcedCounterNaturalRoll?: number | undefined;
  readonly switchToStanceId?: string | undefined;
  readonly deferredStrikeManeuver?: DnD35DeferredStrikeManeuver | undefined;
  readonly deferredDeckRecovery?: DnD35DeferredDeckRecovery | undefined;
  readonly resolveDefenderAttackBonus?: ((state: GameState, actorId: EntityId) => number) | undefined;
  readonly resolveSkillBonus?: ((state: GameState, actorId: EntityId, skillId: string) => number) | undefined;
  readonly resolveShieldAcBonus?: ((state: GameState, actorId: EntityId) => number) | undefined;
  readonly executeCounterAttack?:
    | ((
        state: GameState,
        reactorId: EntityId,
        targetId: EntityId
      ) => { readonly state: GameState; readonly success: boolean })
    | undefined;
  readonly executeTouchCounterAttack?: MartialCounterExecutionHooks['executeTouchCounterAttack'] | undefined;
  readonly applyImmediateBuffEffect?: MartialCounterExecutionHooks['applyImmediateBuffEffect'] | undefined;
}

/**
 * Evaluates active `dischargePayload` status buffs on `actorId` whose `triggerWindows` match `triggerWindow`
 * and discharges them according to `TacticalDoctrineComponent.reactionPolicies` (`auto_trigger`,
 * `pre_arm_next_roll`, or `auto_pause_prompt`).
 */
export function tryDischargeActiveStatusReaction(
  state: GameState,
  actorId: EntityId,
  triggerWindow: ImmediateReactionTrigger,
  options?: {
    readonly skillId?: string | undefined;
    readonly dc?: number | undefined;
    readonly takeMode?: 'roll' | 'take10' | 'take20' | undefined;
    readonly effectTags?: ReadonlyArray<string> | undefined;
    readonly forcedD20?: number | undefined;
    readonly attackerId?: EntityId | undefined;
    readonly attackContext?: IncomingAttackContinuationOptions | undefined;
    readonly saveModifier?: number | undefined;
    readonly saveEffect?: 'negates' | 'half' | 'partial' | 'disbelief' | 'none' | undefined;
    readonly effectId?: string | undefined;
    readonly sourceEntityId?: number | undefined;
    readonly forcedNaturalRoll?: number | undefined;
    readonly allowAutoPausePrompt?: boolean | undefined;
    readonly autoApplyModifiers?: boolean | undefined;
    readonly isOnTurn?: boolean | undefined;
    readonly forceImmediatePromptChoice?: string | undefined;
  }
): StatusDischargeResult {
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statusComp || statusComp.activeEffects.length === 0) {
    return {
      state,
      triggered: false,
      promptedForReaction: false,
      dischargedEffectIds: [],
      grantedModifiers: [],
      totalSaveBonus: 0
    };
  }

  const doc = getComponent(state, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined;
  const policies = doc?.reactionPolicies ?? {};
  const dndData = getDnD35EntityData(state, actorId);
  let runningState = state;
  const dischargedEffectIds: string[] = [];
  const allGrantedModifiers: StatModifier[] = [];
  let totalSaveBonus = 0;

  for (const eff of statusComp.activeEffects) {
    if (!eff.dischargePayload || (eff.duration <= 0 && eff.isPermanent !== true)) continue;
    if (options?.forceImmediatePromptChoice && eff.effectId !== options.forceImmediatePromptChoice) continue;
    if (!matchesDischargeTriggerWindow(eff.dischargePayload.triggerWindows, triggerWindow)) continue;

    if (options?.skillId && triggerWindow === 'on_skill_check') {
      const targetStatSkill = `skill:${options.skillId}`;
      const appliesToSkill = eff.dischargePayload.grantedModifiers.some(
        (m) =>
          m.targetStat === 'all_skills' ||
          m.targetStat === 'skill_all' ||
          m.targetStat === 'skills' ||
          m.targetStat === 'skill_check' ||
          m.targetStat === targetStatSkill
      );
      if (!appliesToSkill) continue;
    }

    const bareEffectId = eff.effectId.startsWith('spell:') ? eff.effectId.slice('spell:'.length) : eff.effectId;
    const statusKeyBare = `${STATUS_REACTION_POLICY_PREFIX}${bareEffectId}`;
    const statusKeyPrefixed = `${STATUS_REACTION_POLICY_PREFIX}${eff.effectId}`;
    const policyKey =
      policies[statusKeyBare] !== undefined
        ? statusKeyBare
        : policies[statusKeyPrefixed] !== undefined
          ? statusKeyPrefixed
          : policies[eff.effectId] !== undefined
            ? eff.effectId
            : policies[bareEffectId] !== undefined
              ? bareEffectId
              : statusKeyBare;
    const policy: ImmediateReactionPolicy | undefined = policies[policyKey];
    if (policy && !policy.enabled) continue;

    const isPlayerControlled = isPlayerOrCompanionReactor(runningState, actorId);
    const defaultPolicyMode = isPlayerControlled ? 'pre_arm_next_roll' : 'auto_trigger';
    const { eligible, mode } = options?.forceImmediatePromptChoice
      ? { eligible: !(policy && !policy.enabled), mode: 'auto_trigger' as const }
      : resolveReactionPolicyMode(policy, defaultPolicyMode);
    if (!eligible) continue;

    const isOnTurn =
      options?.isOnTurn ??
      (isEntityCurrentlyOnTurn(runningState, actorId) ||
        (triggerWindow === 'on_skill_check' && (dndData.actionBudget?.swiftRemaining ?? 1) >= 1));
    const immCheck =
      eff.dischargePayload.actionCost === 'immediate'
        ? validateImmediateOrSwiftAction(runningState, actorId, 'immediate', {
            isOnTurn,
            enforceMode: 'always'
          })
        : { allowed: true as const };
    if (!immCheck.allowed) continue;

    const actorName = resolveEntityDisplayName(runningState, actorId, 'Actor');
    if (
      mode === 'auto_pause_prompt' &&
      options?.allowAutoPausePrompt !== false &&
      isPlayerControlled &&
      !runningState.pendingReactionPrompt
    ) {
      const option = buildDnD35ReactionOption(
        {
          optionId: `discharge:${actorId}:${eff.effectId}`,
          reactionKey: policyKey,
          label: `Discharge ${eff.displayName ?? eff.effectId}`,
          detail: `${eff.dischargePayload.actionCost === 'immediate' ? 'Immediate' : 'Free'} Action — Expend ward for immediate bonus`,
          actionCost: eff.dischargePayload.actionCost,
          reactorId: actorId
        },
        {
          kind: 'discharge_status',
          statusEffectId: eff.effectId
        }
      );
      let deferredContext: PendingReactionDeferredContext;
      if (triggerWindow === 'on_skill_check') {
        deferredContext = buildDnD35DeferredContext({
          kind: 'skill_check',
          actorId,
          skillId: options?.skillId ?? '',
          dc: options?.dc ?? 0,
          ...(options?.takeMode !== undefined ? { takeMode: options.takeMode } : {}),
          ...(options?.effectTags !== undefined ? { effectTags: options.effectTags } : {}),
          ...(options?.forcedD20 !== undefined ? { forcedD20: options.forcedD20 } : {})
        });
      } else if (triggerWindow === 'before_melee_attack' || triggerWindow === 'before_any_attack') {
        deferredContext = buildDnD35DeferredContext({
          kind: 'incoming_attack',
          attackerId: options?.attackerId ?? actorId,
          defenderId: actorId,
          ...(options?.attackContext?.isChargeAttack !== undefined
            ? { isChargeAttack: options.attackContext.isChargeAttack }
            : {}),
          ...(options?.attackContext?.skipActionBudgetCheck !== undefined
            ? { skipActionBudgetCheck: options.attackContext.skipActionBudgetCheck }
            : {}),
          ...(options?.attackContext?.flatAttackBonus !== undefined
            ? { flatAttackBonus: options.attackContext.flatAttackBonus }
            : {}),
          ...(options?.attackContext?.damageBonus !== undefined
            ? { damageBonus: options.attackContext.damageBonus }
            : {}),
          ...(options?.attackContext?.interaction !== undefined
            ? { interaction: options.attackContext.interaction }
            : {}),
          ...(options?.attackContext?.deferredStrikeManeuver !== undefined
            ? { deferredStrikeManeuver: options.attackContext.deferredStrikeManeuver }
            : {}),
          ...(options?.attackContext?.deferredDeckRecovery !== undefined
            ? { deferredDeckRecovery: options.attackContext.deferredDeckRecovery }
            : {})
        });
      } else {
        deferredContext = buildDnD35DeferredContext({
          kind: 'incoming_save',
          targetId: actorId,
          saveType: triggerWindow === 'on_fort_save' ? 'fort' : triggerWindow === 'on_ref_save' ? 'ref' : 'will',
          saveModifier: options?.saveModifier ?? 0,
          dc: options?.dc ?? 0,
          ...(options?.saveEffect !== undefined ? { saveEffect: options.saveEffect } : {}),
          ...(options?.effectId !== undefined ? { effectId: options.effectId } : {}),
          ...(options?.effectTags !== undefined ? { effectTags: options.effectTags } : {}),
          ...(options?.sourceEntityId !== undefined ? { sourceEntityId: options.sourceEntityId } : {}),
          ...(options?.forcedNaturalRoll !== undefined ? { forcedNaturalRoll: options.forcedNaturalRoll } : {})
        });
      }
      const pausedState = raisePendingReactionPrompt(runningState, {
        reactorId: actorId,
        trigger: triggerWindow,
        title: `Discharge Ward (${actorName})`,
        summary: `Discharge ${eff.displayName ?? eff.effectId} now?`,
        options: [option],
        deferredContext,
        logDetail: `Discharge ${eff.displayName ?? eff.effectId}?`
      });
      return {
        state: pausedState,
        triggered: false,
        promptedForReaction: true,
        dischargedEffectIds: [],
        grantedModifiers: [],
        totalSaveBonus: 0
      };
    }

    // Consume dormant buff cleanly
    const curStatuses = getComponent(runningState, actorId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    const filteredStatuses = (curStatuses?.activeEffects ?? []).filter((e) => e.effectId !== eff.effectId);
    if (filteredStatuses.length === 0) {
      runningState = removeComponent(runningState, actorId, ComponentType.StatusEffects);
    } else if (curStatuses) {
      runningState = addComponent(runningState, actorId, { ...curStatuses, activeEffects: filteredStatuses });
    }

    const latestDnd = getDnD35EntityData(runningState, actorId);
    let nextMods = eff.sourcePath
      ? revokeModifiersByPathPrefix(latestDnd.statModifiers ?? [], eff.sourcePath)
      : [...(latestDnd.statModifiers ?? [])];

    const dischargeSourcePath = `discharge:${eff.effectId}`;
    const mappedMods: StatModifier[] = eff.dischargePayload.grantedModifiers.map((gm, idx) => {
      const cond: StatModifierCondition | undefined = gm.condition
        ? {
            ...(gm.condition.selfTagsAll ? { selfTagsAll: [...gm.condition.selfTagsAll] } : {}),
            ...(gm.condition.selfTagsAny ? { selfTagsAny: [...gm.condition.selfTagsAny] } : {}),
            ...(gm.condition.effectTagsAny ? { effectTagsAny: [...gm.condition.effectTagsAny] } : {}),
            ...(gm.condition.targetTagsAll ? { targetTagsAll: [...gm.condition.targetTagsAll] } : {}),
            ...(gm.condition.targetTagsAny ? { targetTagsAny: [...gm.condition.targetTagsAny] } : {})
          }
        : undefined;
      return {
        targetStat: gm.targetStat,
        value: gm.value,
        bonusType: gm.bonusType as BonusType,
        sourceId: gm.id ?? `${dischargeSourcePath}:${idx}`,
        sourcePath: dischargeSourcePath,
        origin: 'spell',
        ...(cond !== undefined ? { condition: cond } : {})
      };
    });

    const persistRounds =
      eff.dischargePayload.durationRoundsAfterDischarge > 0
        ? eff.dischargePayload.durationRoundsAfterDischarge
        : options?.forceImmediatePromptChoice
          ? 1
          : 0;
    const shouldPersistToActor = persistRounds > 0 || options?.autoApplyModifiers === true;

    if (shouldPersistToActor) {
      nextMods = [...revokeModifiersByPathPrefix(nextMods, dischargeSourcePath), ...mappedMods];
    }

    runningState = setDnD35EntityData(runningState, actorId, {
      ...latestDnd,
      statModifiers: nextMods,
      ...(immCheck.nextBudget !== undefined ? { actionBudget: immCheck.nextBudget } : {})
    });

    if (persistRounds > 0) {
      runningState = applyStatusEffect(
        runningState,
        actorId,
        `discharged:${eff.effectId}`,
        persistRounds,
        eff.sourceEntityId ?? actorId,
        undefined,
        {
          displayName: `${eff.displayName ?? eff.effectId} (Discharged)`,
          sourcePath: dischargeSourcePath,
          polarity: 'buff',
          replaceExisting: true
        }
      );
    }

    if (policy) {
      runningState = clearPreArmedReactionPolicy(runningState, actorId, policyKey);
    }

    dischargedEffectIds.push(eff.effectId);
    allGrantedModifiers.push(...mappedMods);

    const saveStatKey =
      triggerWindow === 'on_fort_save'
        ? 'save_fort'
        : triggerWindow === 'on_ref_save'
          ? 'save_ref'
          : triggerWindow === 'on_will_save'
            ? 'save_will'
            : undefined;
    for (const m of mappedMods) {
      if (m.targetStat === 'saves' || (saveStatKey !== undefined && m.targetStat === saveStatKey)) {
        totalSaveBonus += m.value;
      }
    }

    const summaryNums = mappedMods.map((m) => `+${m.value} ${m.targetStat}`).join(', ');
    runningState = addFloatingText(runningState, actorId, 'DISCHARGED!', '#facc15');
    runningState = addMessage(
      runningState,
      `[${eff.dischargePayload.actionCost === 'immediate' ? 'Immediate' : 'Free'} Action] ${actorName} discharges ${eff.displayName ?? eff.effectId} (${summaryNums})!`,
      MessageLogCategory.System
    );
    break;
  }

  return {
    state: runningState,
    triggered: dischargedEffectIds.length > 0,
    promptedForReaction: false,
    dischargedEffectIds,
    grantedModifiers: allGrantedModifiers,
    totalSaveBonus
  };
}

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
  return !evaluateSpatialCoverInState(state, actorPos, { x: targetX, y: targetY }, { isWallAt, attackerId: actorId })
    .blocksLineOfEffect;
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
  const immCheck = validateImmediateOrSwiftAction(state, actorId, 'immediate', {
    isOnTurn,
    enforceMode: 'always'
  });
  if (!immCheck.allowed) {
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
  const nextState = commitValidatedActionBudget(consumed.state, actorId, immCheck.nextBudget);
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
  if (!validateImmediateOrSwiftAction(state, actorId, 'immediate', { isOnTurn: true, enforceMode: 'always' }).allowed) {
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
    context: { verb: DND35E_REACTION_KEY.VerbImmediateEvadeTeleport, spellId: poolId }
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

  if (!isTileValidEvadeDestination(state, actorId, actorPos, targetX, targetY, maxTiles)) {
    const err = `${abilityName}: Destination must be an unoccupied, visible walkable square within ${maxTiles * FEET_PER_GRID_SQUARE} ft.`;
    return { state: addMessage(state, err, MessageLogCategory.System), success: false };
  }

  const consumed = tryConsumeImmediatePoolAndAction(state, actorId, poolId, abilityName, isOnTurn);
  if (!consumed.allowed) return { state: consumed.state, success: false };

  const teleportRes = displaceEntityStep({
    state: consumed.state,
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

  let next = teleportRes.state;
  const name = resolveEntityDisplayName(next, actorId, 'Actor');
  const distFt = Math.max(Math.abs(targetX - actorPos.x), Math.abs(targetY - actorPos.y)) * FEET_PER_GRID_SQUARE;
  next = addFloatingText(next, actorId, options?.floatingText ?? 'JAUNT!', '#74b9ff');
  const log = `[Immediate Action] ${name} ${actionVerb} ${distFt} ft to (${targetX}, ${targetY}) via ${abilityName}!`;
  return { state: addMessage(next, log, MessageLogCategory.System), success: true };
}

/** Finds the farthest valid evade destination tile within `maxTiles` of `defenderPos`. */
export function findBestEvadeTile(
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

/** Finds the closest valid open tile adjacent to `targetPos` within `maxTiles` of `moverPos`. */
export function findBestApproachTile(
  state: GameState,
  moverId: EntityId,
  moverPos: PositionComponent,
  targetPos: PositionComponent,
  maxTiles: number
): { readonly x: number; readonly y: number } | undefined {
  let bestTile: { readonly x: number; readonly y: number } | undefined;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const cx = targetPos.x + dx;
      const cy = targetPos.y + dy;
      if (!isTileValidEvadeDestination(state, moverId, moverPos, cx, cy, maxTiles)) continue;
      const moveDist = Math.max(Math.abs(cx - moverPos.x), Math.abs(cy - moverPos.y));
      if (moveDist < bestDist) {
        bestDist = moveDist;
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
  defenderId: EntityId,
  attackContext?: IncomingAttackContinuationOptions
): {
  readonly state: GameState;
  readonly triggered: boolean;
  readonly defenderTeleportedOutOfReach: boolean;
  readonly promptedForReaction: boolean;
  readonly defenseAcFloor?: number | undefined;
  readonly attackNegated?: boolean | undefined;
} {
  if (triggeringActorId === defenderId || !isHostile(state, triggeringActorId, defenderId)) {
    return { state, triggered: false, defenderTeleportedOutOfReach: false, promptedForReaction: false };
  }
  const defenderOnTurn = isEntityCurrentlyOnTurn(state, defenderId);
  let workingState = state;
  let wardTriggered = false;
  if (triggerWindow === 'before_melee_attack' || triggerWindow === 'before_any_attack') {
    const wardRes = tryDischargeActiveStatusReaction(workingState, defenderId, triggerWindow, {
      attackerId: triggeringActorId,
      ...(attackContext !== undefined ? { attackContext } : {}),
      autoApplyModifiers: true,
      isOnTurn: defenderOnTurn
    });
    workingState = wardRes.state;
    wardTriggered = wardRes.triggered;
    if (wardRes.promptedForReaction) {
      return {
        state: workingState,
        triggered: false,
        defenderTeleportedOutOfReach: false,
        promptedForReaction: true
      };
    }
  }
  const policies = (
    getComponent(workingState, defenderId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined
  )?.reactionPolicies;
  if (!policies) {
    return {
      state: workingState,
      triggered: wardTriggered,
      defenderTeleportedOutOfReach: false,
      promptedForReaction: false
    };
  }

  const matchesWindow = (t: string): boolean =>
    t !== 'off' && (t === triggerWindow || (t === 'before_any_attack' && triggerWindow === 'before_melee_attack'));

  const dndData = getDnD35EntityData(workingState, defenderId);
  const sysContent = getDnD35SystemContent(workingState.campaign);
  const poolComp = getComponent(workingState, defenderId, ComponentType.ResourcePool) as
    ResourcePoolComponent | undefined;

  const buildAttackDeferredContext = (): PendingReactionDeferredContext =>
    buildDnD35DeferredContext({
      kind: 'incoming_attack',
      attackerId: triggeringActorId,
      defenderId,
      ...(attackContext?.isChargeAttack !== undefined ? { isChargeAttack: attackContext.isChargeAttack } : {}),
      ...(attackContext?.skipActionBudgetCheck !== undefined
        ? { skipActionBudgetCheck: attackContext.skipActionBudgetCheck }
        : {}),
      ...(attackContext?.flatAttackBonus !== undefined ? { flatAttackBonus: attackContext.flatAttackBonus } : {}),
      ...(attackContext?.damageBonus !== undefined ? { damageBonus: attackContext.damageBonus } : {}),
      ...(attackContext?.defenseAcFloor !== undefined ? { defenseAcFloor: attackContext.defenseAcFloor } : {}),
      ...(attackContext?.interaction !== undefined ? { interaction: attackContext.interaction } : {}),
      ...(attackContext?.deferredStrikeManeuver !== undefined
        ? { deferredStrikeManeuver: attackContext.deferredStrikeManeuver }
        : {}),
      ...(attackContext?.deferredDeckRecovery !== undefined
        ? { deferredDeckRecovery: attackContext.deferredDeckRecovery }
        : {})
    });

  const reactionHooks: IncomingPoolReactionHooks = {
    findBestEvadeTile,
    executeEvadeTeleport: executeAbruptJauntTeleport,
    executeSelfStatus: executeImmediateSelfStatusReaction
  };

  for (const [poolId, policy] of Object.entries(policies)) {
    if (!matchesWindow(policy.trigger)) continue;
    const { eligible, mode } = resolveReactionPolicyMode(policy, 'auto_trigger');
    if (!eligible) continue;

    const desc =
      findActorResourcePoolDescriptor(dndData, poolId, sysContent) ??
      (poolComp?.pools[poolId] !== undefined ? findSystemResourcePoolDescriptor(poolId, sysContent) : undefined);
    const poolAction = desc?.poolDesc.poolAction;
    if (
      !desc ||
      !poolAction ||
      !isIncomingReactionPoolKind(poolAction.kind) ||
      poolAction.kind === 'ally_attack_intercept'
    ) {
      continue;
    }

    if (
      (poolComp?.pools[poolId]?.current ?? 0) <= 0 ||
      !validateImmediateOrSwiftAction(workingState, defenderId, 'immediate', {
        isOnTurn: defenderOnTurn,
        enforceMode: 'always'
      }).allowed
    ) {
      continue;
    }

    const unit = INCOMING_REACTION_POOL_UNITS[poolAction.kind];
    const unitCtx = {
      state: workingState,
      reactorId: defenderId,
      attackerId: triggeringActorId,
      poolId,
      abilityLabel: desc.label,
      isOnTurn: defenderOnTurn,
      poolAction,
      hooks: reactionHooks
    };
    if (!unit.canEvaluatePrompt(unitCtx)) continue;

    if (
      mode === 'auto_pause_prompt' &&
      isPlayerOrCompanionReactor(workingState, defenderId) &&
      !workingState.pendingReactionPrompt
    ) {
      const defName = resolveEntityDisplayName(workingState, defenderId, 'Defender');
      const atkName = resolveEntityDisplayName(workingState, triggeringActorId, 'Attacker');
      const pausedState = raisePendingReactionPrompt(workingState, {
        reactorId: defenderId,
        trigger: triggerWindow,
        title: `Reaction Opportunity (${defName})`,
        summary: `${atkName} threatens ${defName}! Trigger ${desc.label}?`,
        options: [unit.buildPromptOption(unitCtx, atkName)],
        deferredContext: buildAttackDeferredContext(),
        logDetail: `Trigger ${desc.label}?`
      });
      return {
        state: pausedState,
        triggered: false,
        defenderTeleportedOutOfReach: false,
        promptedForReaction: true
      };
    }

    const execRes = unit.execute(unitCtx);
    if (execRes.triggered) {
      return {
        state: execRes.state,
        triggered: true,
        defenderTeleportedOutOfReach: execRes.defenderTeleportedOutOfReach,
        promptedForReaction: false
      };
    }
  }

  const counterRes = evaluateAttackMartialCounters({
    state: workingState,
    defenderId,
    attackerId: triggeringActorId,
    triggerWindow,
    forcedNaturalRoll: attackContext?.forcedCounterNaturalRoll,
    switchToStanceId: attackContext?.switchToStanceId,
    allowAutoPausePrompt: true,
    deferredContext: buildAttackDeferredContext(),
    hooks: {
      findBestEvadeTile,
      findBestApproachTile,
      ...(attackContext?.resolveDefenderAttackBonus !== undefined
        ? { resolveMeleeAttackBonus: attackContext.resolveDefenderAttackBonus }
        : {}),
      ...(attackContext?.resolveSkillBonus !== undefined ? { resolveSkillBonus: attackContext.resolveSkillBonus } : {}),
      ...(attackContext?.resolveShieldAcBonus !== undefined
        ? { resolveShieldAcBonus: attackContext.resolveShieldAcBonus }
        : {}),
      ...(attackContext?.executeCounterAttack !== undefined
        ? { executeCounterAttack: attackContext.executeCounterAttack }
        : {}),
      ...(attackContext?.executeTouchCounterAttack !== undefined
        ? { executeTouchCounterAttack: attackContext.executeTouchCounterAttack }
        : {}),
      ...(attackContext?.applyImmediateBuffEffect !== undefined
        ? { applyImmediateBuffEffect: attackContext.applyImmediateBuffEffect }
        : {})
    }
  });
  if (counterRes.promptedForReaction) {
    return {
      state: counterRes.state,
      triggered: false,
      defenderTeleportedOutOfReach: false,
      promptedForReaction: true
    };
  }
  if (counterRes.triggered) {
    return {
      state: counterRes.state,
      triggered: true,
      defenderTeleportedOutOfReach: counterRes.defenderTeleportedOutOfReach,
      promptedForReaction: false,
      ...(counterRes.defenseAcFloor !== undefined ? { defenseAcFloor: counterRes.defenseAcFloor } : {}),
      ...(counterRes.attackNegated ? { attackNegated: true } : {})
    };
  }

  return {
    state: workingState,
    triggered: wardTriggered,
    defenderTeleportedOutOfReach: false,
    promptedForReaction: false
  };
}

/** Resolves an actor's effective reaction policy for a resource pool, defaulting `ally_attack_intercept` ON when `defaultPolicyEnabled === true`. */
export function resolveEffectivePoolReactionPolicy(
  poolAction: { readonly kind: string; readonly defaultPolicyEnabled?: boolean | undefined } | undefined,
  explicitPolicy: ImmediateReactionPolicy | undefined
): ImmediateReactionPolicy | undefined {
  if (explicitPolicy !== undefined) return explicitPolicy;
  if (
    getPoolActionDescriptor(poolAction as Parameters<typeof getPoolActionDescriptor>[0])?.reactionFamily ===
      'ally_attack_intercept' &&
    poolAction?.kind === 'ally_attack_intercept' &&
    poolAction.defaultPolicyEnabled === true
  ) {
    return { enabled: true, trigger: 'before_any_attack', mode: 'auto_trigger' };
  }
  return undefined;
}

/**
 * Evaluates ally-targeted `ally_attack_intercept` immediate reaction pools (e.g., *Good Karma*)
 * across living allies within `rangeFt` of `defenderId`.
 */
export function evaluateAllyAttackInterceptReactions(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId,
  attackContext?: IncomingAttackContinuationOptions & {
    readonly isRangedAttack?: boolean | undefined;
    readonly maxRangedRangeFt?: number | undefined;
  }
): {
  readonly state: GameState;
  readonly intercepted: boolean;
  readonly redirectedToId?: EntityId | undefined;
  readonly incomingDamageMultiplier?: number | undefined;
  readonly allyAcBonus?: number | undefined;
  readonly defenseAcFloor?: number | undefined;
  readonly attackNegated?: boolean | undefined;
  readonly promptedForReaction: boolean;
} {
  const sysContent = getDnD35SystemContent(state.campaign);
  const candidates = queryEntities(state, [ComponentType.ResourcePool, ComponentType.Fighter]);
  const matchesAttackWindow = (trigger: ImmediateReactionTrigger): boolean => {
    if (trigger === 'off') return false;
    if (trigger === 'before_any_attack') return true;
    return trigger === 'before_melee_attack' && attackContext?.isRangedAttack !== true;
  };

  for (const allyId of candidates) {
    if (allyId === attackerId || allyId === defenderId) continue;
    const allyFighter = getComponent(state, allyId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!allyFighter || allyFighter.hp <= 0) continue;
    if (isHostile(state, allyId, defenderId)) continue;

    const poolComp = getComponent(state, allyId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
    if (!poolComp) continue;
    const allyDnd = getDnD35EntityData(state, allyId);
    const explicitPolicies = (
      getComponent(state, allyId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined
    )?.reactionPolicies;

    for (const [poolId, poolEntry] of Object.entries(poolComp.pools)) {
      if (poolEntry.current <= 0) continue;
      const desc =
        findActorResourcePoolDescriptor(allyDnd, poolId, sysContent) ??
        findSystemResourcePoolDescriptor(poolId, sysContent);
      const poolAction = desc?.poolDesc.poolAction;
      if (
        !desc ||
        !poolAction ||
        getPoolActionDescriptor(poolAction)?.reactionFamily !== 'ally_attack_intercept' ||
        poolAction.kind !== 'ally_attack_intercept'
      )
        continue;

      const policy = resolveEffectivePoolReactionPolicy(poolAction, explicitPolicies?.[poolId]);
      if (!policy?.enabled || !matchesAttackWindow(policy.trigger)) continue;
      const mode = policy.mode ?? 'auto_trigger';
      if (mode === 'pre_arm_next_roll' && policy.preArmed !== true) continue;

      const allyPos = getComponent(state, allyId, ComponentType.Position) as PositionComponent | undefined;
      const defPos = getComponent(state, defenderId, ComponentType.Position) as PositionComponent | undefined;
      if (allyPos && defPos) {
        const distFt = measureFootprintToFootprintDistanceFt(
          allyPos.x,
          allyPos.y,
          allyPos.footprintWidth ?? 1,
          allyPos.footprintHeight ?? 1,
          defPos.x,
          defPos.y,
          defPos.footprintWidth ?? 1,
          defPos.footprintHeight ?? 1
        );
        if (distFt > poolAction.rangeFt) continue;
      }

      if (attackContext?.isRangedAttack === true) {
        const atkPos = getComponent(state, attackerId, ComponentType.Position) as PositionComponent | undefined;
        if (atkPos && allyPos && attackContext.maxRangedRangeFt !== undefined) {
          const atkToAllyFt = measureFootprintToFootprintDistanceFt(
            atkPos.x,
            atkPos.y,
            atkPos.footprintWidth ?? 1,
            atkPos.footprintHeight ?? 1,
            allyPos.x,
            allyPos.y,
            allyPos.footprintWidth ?? 1,
            allyPos.footprintHeight ?? 1
          );
          if (atkToAllyFt > attackContext.maxRangedRangeFt) continue;
        }
      } else if (!isTargetWithinMeleeReach(state, attackerId, allyId).inReach) {
        continue;
      }

      const allyOnTurn = isEntityCurrentlyOnTurn(state, allyId);
      if (
        !validateImmediateOrSwiftAction(state, allyId, 'immediate', {
          isOnTurn: allyOnTurn,
          enforceMode: 'always'
        }).allowed
      ) {
        continue;
      }

      const defName = resolveEntityDisplayName(state, defenderId, 'Ally');
      if (mode === 'auto_pause_prompt' && isPlayerOrCompanionReactor(state, allyId)) {
        if (attackContext?.isRangedAttack === true || state.pendingReactionPrompt) {
          continue;
        }
        const allyName = resolveEntityDisplayName(state, allyId, 'Ally');
        const atkName = resolveEntityDisplayName(state, attackerId, 'Attacker');
        const option = buildDnD35ReactionOption(
          {
            optionId: `pool:${allyId}:${poolId}`,
            reactionKey: poolId,
            label: `Use ${desc.label}`,
            detail: `Immediate Action — Redirect ${atkName}'s attack from ${defName} onto ${allyName} (${poolAction.incomingDamageMultiplier}× dmg)`,
            actionCost: 'immediate',
            reactorId: allyId
          },
          {
            kind: 'pool_ability',
            poolId
          }
        );
        const deferredContext: PendingReactionDeferredContext = buildDnD35DeferredContext({
          kind: 'incoming_attack',
          attackerId,
          defenderId,
          ...(attackContext?.isRangedAttack !== undefined ? { isRangedAttack: attackContext.isRangedAttack } : {}),
          ...(attackContext?.isChargeAttack !== undefined ? { isChargeAttack: attackContext.isChargeAttack } : {}),
          ...(attackContext?.skipActionBudgetCheck !== undefined
            ? { skipActionBudgetCheck: attackContext.skipActionBudgetCheck }
            : {}),
          ...(attackContext?.flatAttackBonus !== undefined ? { flatAttackBonus: attackContext.flatAttackBonus } : {}),
          ...(attackContext?.damageBonus !== undefined ? { damageBonus: attackContext.damageBonus } : {}),
          ...(attackContext?.defenseAcFloor !== undefined ? { defenseAcFloor: attackContext.defenseAcFloor } : {}),
          ...(attackContext?.interaction !== undefined ? { interaction: attackContext.interaction } : {}),
          ...(attackContext?.deferredStrikeManeuver !== undefined
            ? { deferredStrikeManeuver: attackContext.deferredStrikeManeuver }
            : {}),
          ...(attackContext?.deferredDeckRecovery !== undefined
            ? { deferredDeckRecovery: attackContext.deferredDeckRecovery }
            : {})
        });
        const pausedState = raisePendingReactionPrompt(state, {
          reactorId: allyId,
          trigger: attackContext?.isRangedAttack ? 'before_any_attack' : 'before_melee_attack',
          title: `Reaction Opportunity (${allyName})`,
          summary: `${atkName} attacks ${defName}! Intercept with ${desc.label}?`,
          options: [option],
          deferredContext,
          logDetail: `Intercept for ${defName} with ${desc.label}?`
        });
        return { state: pausedState, intercepted: false, promptedForReaction: true };
      }

      const interceptRes = INCOMING_REACTION_POOL_UNITS.ally_attack_intercept.execute({
        state,
        reactorId: allyId,
        attackerId,
        poolId,
        abilityLabel: desc.label,
        isOnTurn: allyOnTurn,
        poolAction,
        protectedTargetName: defName,
        hooks: {
          findBestEvadeTile,
          executeEvadeTeleport: executeAbruptJauntTeleport,
          executeSelfStatus: executeImmediateSelfStatusReaction
        }
      });
      if (!interceptRes.triggered) continue;
      return {
        state: interceptRes.state,
        intercepted: true,
        redirectedToId: interceptRes.redirectedToId ?? allyId,
        incomingDamageMultiplier: interceptRes.incomingDamageMultiplier ?? poolAction.incomingDamageMultiplier,
        promptedForReaction: false
      };
    }
  }

  const deckCandidates = queryEntities(state, [ComponentType.TacticalDeck, ComponentType.Fighter]);
  const triggerWindow: 'before_melee_attack' | 'before_any_attack' =
    attackContext?.isRangedAttack === true ? 'before_any_attack' : 'before_melee_attack';
  const allyDeferredContext: PendingReactionDeferredContext = buildDnD35DeferredContext({
    kind: 'incoming_attack',
    attackerId,
    defenderId,
    ...(attackContext?.isRangedAttack !== undefined ? { isRangedAttack: attackContext.isRangedAttack } : {}),
    ...(attackContext?.isChargeAttack !== undefined ? { isChargeAttack: attackContext.isChargeAttack } : {}),
    ...(attackContext?.skipActionBudgetCheck !== undefined
      ? { skipActionBudgetCheck: attackContext.skipActionBudgetCheck }
      : {}),
    ...(attackContext?.flatAttackBonus !== undefined ? { flatAttackBonus: attackContext.flatAttackBonus } : {}),
    ...(attackContext?.damageBonus !== undefined ? { damageBonus: attackContext.damageBonus } : {}),
    ...(attackContext?.defenseAcFloor !== undefined ? { defenseAcFloor: attackContext.defenseAcFloor } : {}),
    ...(attackContext?.interaction !== undefined ? { interaction: attackContext.interaction } : {}),
    ...(attackContext?.deferredStrikeManeuver !== undefined
      ? { deferredStrikeManeuver: attackContext.deferredStrikeManeuver }
      : {}),
    ...(attackContext?.deferredDeckRecovery !== undefined
      ? { deferredDeckRecovery: attackContext.deferredDeckRecovery }
      : {})
  });
  for (const allyId of deckCandidates) {
    if (allyId === attackerId || allyId === defenderId) continue;
    const allyFighter = getComponent(state, allyId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!allyFighter || allyFighter.hp <= 0 || isHostile(state, allyId, defenderId)) continue;
    const allyCounterRes = evaluateAllyMartialCounter({
      state,
      allyId,
      defenderId,
      attackerId,
      triggerWindow,
      allowAutoPausePrompt: attackContext?.isRangedAttack !== true,
      deferredContext: allyDeferredContext,
      hooks: {
        findBestEvadeTile,
        findBestApproachTile,
        ...(attackContext?.resolveDefenderAttackBonus !== undefined
          ? { resolveMeleeAttackBonus: attackContext.resolveDefenderAttackBonus }
          : {}),
        ...(attackContext?.resolveSkillBonus !== undefined
          ? { resolveSkillBonus: attackContext.resolveSkillBonus }
          : {}),
        ...(attackContext?.resolveShieldAcBonus !== undefined
          ? { resolveShieldAcBonus: attackContext.resolveShieldAcBonus }
          : {}),
        ...(attackContext?.executeCounterAttack !== undefined
          ? { executeCounterAttack: attackContext.executeCounterAttack }
          : {}),
        ...(attackContext?.executeTouchCounterAttack !== undefined
          ? { executeTouchCounterAttack: attackContext.executeTouchCounterAttack }
          : {}),
        ...(attackContext?.applyImmediateBuffEffect !== undefined
          ? { applyImmediateBuffEffect: attackContext.applyImmediateBuffEffect }
          : {})
      }
    });
    if (allyCounterRes.promptedForReaction) {
      return { state: allyCounterRes.state, intercepted: false, promptedForReaction: true };
    }
    if (allyCounterRes.triggered) {
      return {
        state: allyCounterRes.state,
        intercepted: false,
        promptedForReaction: false,
        ...(allyCounterRes.allyAcBonus !== undefined ? { allyAcBonus: allyCounterRes.allyAcBonus } : {}),
        ...(allyCounterRes.defenseAcFloor !== undefined ? { defenseAcFloor: allyCounterRes.defenseAcFloor } : {}),
        ...(allyCounterRes.attackNegated ? { attackNegated: true } : {})
      };
    }
  }

  return { state, intercepted: false, promptedForReaction: false };
}

/** Evaluates armed Immediate Action save-boosting reaction policies (e.g. *Empty Mind*) before rolling a save. */
export function evaluateSaveImmediateReaction(
  state: GameState,
  entityId: EntityId,
  saveType: SaveType,
  options?: {
    readonly dc?: number | undefined;
    readonly saveModifier?: number | undefined;
    readonly saveEffect?: 'negates' | 'half' | 'partial' | 'disbelief' | 'none' | undefined;
    readonly effectId?: string | undefined;
    readonly effectTags?: ReadonlyArray<string> | undefined;
    readonly sourceEntityId?: number | undefined;
    readonly forcedNaturalRoll?: number | undefined;
    readonly forcedCounterNaturalRoll?: number | undefined;
    readonly switchToStanceId?: string | undefined;
    readonly resolveSkillBonus?: ((state: GameState, actorId: EntityId, skillId: string) => number) | undefined;
    readonly applyImmediateBuffEffect?: MartialCounterExecutionHooks['applyImmediateBuffEffect'] | undefined;
    readonly allowAutoPausePrompt?: boolean | undefined;
  }
): {
  readonly state: GameState;
  readonly saveBonus: number;
  readonly promptedForReaction: boolean;
  readonly triggeredFeatureName?: string | undefined;
  readonly replacementSaveTotal?: number | undefined;
  readonly replacementSaveNaturalRoll?: number | undefined;
  readonly replacementAllowAutoFailOnOne?: boolean | undefined;
} {
  const expectedWindow = saveType === 'will' ? 'on_will_save' : saveType === 'fort' ? 'on_fort_save' : 'on_ref_save';
  const dischargeRes = tryDischargeActiveStatusReaction(state, entityId, expectedWindow, {
    ...(options?.dc !== undefined ? { dc: options.dc } : {}),
    ...(options?.saveModifier !== undefined ? { saveModifier: options.saveModifier } : {}),
    ...(options?.saveEffect !== undefined ? { saveEffect: options.saveEffect } : {}),
    ...(options?.effectId !== undefined ? { effectId: options.effectId } : {}),
    ...(options?.effectTags !== undefined ? { effectTags: options.effectTags } : {}),
    ...(options?.sourceEntityId !== undefined ? { sourceEntityId: options.sourceEntityId } : {}),
    ...(options?.forcedNaturalRoll !== undefined ? { forcedNaturalRoll: options.forcedNaturalRoll } : {}),
    ...(options?.allowAutoPausePrompt !== undefined ? { allowAutoPausePrompt: options.allowAutoPausePrompt } : {}),
    autoApplyModifiers: true
  });
  const runningState = dischargeRes.state;
  if (dischargeRes.promptedForReaction) {
    return {
      state: runningState,
      saveBonus: 0,
      promptedForReaction: true
    };
  }
  const accumulatedBonus = dischargeRes.totalSaveBonus;
  const triggeredName = dischargeRes.dischargedEffectIds[0];

  const policies = (
    getComponent(runningState, entityId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined
  )?.reactionPolicies;
  if (!policies) {
    return {
      state: runningState,
      saveBonus: accumulatedBonus,
      promptedForReaction: false,
      ...(triggeredName !== undefined ? { triggeredFeatureName: triggeredName } : {})
    };
  }

  const sysContent = getDnD35SystemContent(runningState.campaign);
  const dndData = getDnD35EntityData(runningState, entityId);
  const isOnTurn = isEntityCurrentlyOnTurn(runningState, entityId);
  const activeStatuses = (
    getComponent(runningState, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined
  )?.activeEffects;

  if (sysContent?.psionicPowers) {
    for (const [policyKey, policy] of Object.entries(policies)) {
      if (!policy.enabled) continue;
      if (policy.trigger !== expectedWindow && policy.trigger !== 'on_any_save') continue;
      const mode = policy.mode ?? 'auto_trigger';
      if (mode === 'pre_arm_next_roll' && policy.preArmed !== true) continue;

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
      const consumed = tryConsumeImmediatePoolAndAction(runningState, entityId, poolId, powerDef.name, isOnTurn, cost);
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
      nextState = clearPreArmedReactionPolicy(nextState, entityId, policyKey);
      if (reaction.floatingText) {
        nextState = addFloatingText(nextState, entityId, reaction.floatingText, '#74b9ff');
      }
      nextState = addMessage(
        nextState,
        `[Immediate Action] ${powerDef.name} grants +${totalBonus} on ${saveType.toUpperCase()} saves!`,
        MessageLogCategory.System
      );
      return {
        state: nextState,
        saveBonus: accumulatedBonus + totalBonus,
        promptedForReaction: false,
        triggeredFeatureName: powerDef.name
      };
    }
  }

  const saveDeferredContext: PendingReactionDeferredContext | undefined =
    options?.dc !== undefined
      ? buildDnD35DeferredContext({
          kind: 'incoming_save',
          targetId: entityId,
          saveType,
          saveModifier: options.saveModifier ?? 0,
          dc: options.dc,
          ...(options.saveEffect !== undefined ? { saveEffect: options.saveEffect } : {}),
          ...(options.effectId !== undefined ? { effectId: options.effectId } : {}),
          ...(options.effectTags !== undefined ? { effectTags: options.effectTags } : {}),
          ...(options.sourceEntityId !== undefined ? { sourceEntityId: options.sourceEntityId } : {}),
          ...(options.forcedNaturalRoll !== undefined ? { forcedNaturalRoll: options.forcedNaturalRoll } : {})
        })
      : undefined;

  const counterSaveRes = evaluateSaveMartialCounters({
    state: runningState,
    entityId,
    saveType,
    forcedNaturalRoll: options?.forcedCounterNaturalRoll,
    switchToStanceId: options?.switchToStanceId,
    allowAutoPausePrompt: options?.allowAutoPausePrompt,
    deferredContext: saveDeferredContext,
    ...(options?.resolveSkillBonus !== undefined || options?.applyImmediateBuffEffect !== undefined
      ? {
          hooks: {
            ...(options?.resolveSkillBonus !== undefined ? { resolveSkillBonus: options.resolveSkillBonus } : {}),
            ...(options?.applyImmediateBuffEffect !== undefined
              ? { applyImmediateBuffEffect: options.applyImmediateBuffEffect }
              : {})
          }
        }
      : {})
  });
  if (counterSaveRes.promptedForReaction) {
    return {
      state: counterSaveRes.state,
      saveBonus: accumulatedBonus,
      promptedForReaction: true
    };
  }
  if (counterSaveRes.triggered) {
    return {
      state: counterSaveRes.state,
      saveBonus: accumulatedBonus + counterSaveRes.saveBonus,
      promptedForReaction: false,
      ...(counterSaveRes.triggeredManeuverName !== undefined
        ? { triggeredFeatureName: counterSaveRes.triggeredManeuverName }
        : triggeredName !== undefined
          ? { triggeredFeatureName: triggeredName }
          : {}),
      ...(counterSaveRes.replacementSaveTotal !== undefined
        ? { replacementSaveTotal: counterSaveRes.replacementSaveTotal }
        : {}),
      ...(counterSaveRes.replacementSaveNaturalRoll !== undefined
        ? { replacementSaveNaturalRoll: counterSaveRes.replacementSaveNaturalRoll }
        : {}),
      ...(counterSaveRes.replacementAllowAutoFailOnOne !== undefined
        ? { replacementAllowAutoFailOnOne: counterSaveRes.replacementAllowAutoFailOnOne }
        : {})
    };
  }

  return {
    state: runningState,
    saveBonus: accumulatedBonus,
    promptedForReaction: false,
    ...(triggeredName !== undefined ? { triggeredFeatureName: triggeredName } : {})
  };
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
  const isOnTurn = isEntityCurrentlyOnTurn(state, targetId);

  for (const [policyKey, policy] of Object.entries(policies)) {
    if (!policy.enabled || policy.trigger !== 'on_incoming_psionic_or_spell') continue;
    const mode = policy.mode ?? 'auto_trigger';
    if (mode === 'pre_arm_next_roll' && policy.preArmed !== true) continue;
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
        `${DND35E_PSIONICS_KEY.ReactivePrStatusPrefix}${powerDef.id}`,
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
        DND35E_PSIONICS_KEY.HalfMagicPsionicDamageStatusId,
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
    nextState = clearPreArmedReactionPolicy(nextState, targetId, policyKey);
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

/**
 * Commits a deferred `incoming_attack` immediate reaction pool option (e.g., *Abrupt Jaunt* or *Invisible Fist*)
 * chosen via `PendingReactionPrompt`.
 */
export function executeIncomingReactionOption(
  state: GameState,
  defenderId: EntityId,
  attackerId: EntityId,
  poolId: string
): {
  readonly state: GameState;
  readonly triggered: boolean;
  readonly defenderTeleportedOutOfReach: boolean;
  readonly redirectedToId?: EntityId | undefined;
  readonly incomingDamageMultiplier?: number | undefined;
} {
  const dndData = getDnD35EntityData(state, defenderId);
  const sysContent = getDnD35SystemContent(state.campaign);
  const poolComp = getComponent(state, defenderId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const desc =
    findActorResourcePoolDescriptor(dndData, poolId, sysContent) ??
    (poolComp?.pools[poolId] !== undefined ? findSystemResourcePoolDescriptor(poolId, sysContent) : undefined);
  const poolAction = desc?.poolDesc.poolAction;
  if (!desc || !poolAction || !isIncomingReactionPoolKind(poolAction.kind)) {
    return { state, triggered: false, defenderTeleportedOutOfReach: false };
  }

  const unit = INCOMING_REACTION_POOL_UNITS[poolAction.kind];
  return unit.execute({
    state,
    reactorId: defenderId,
    attackerId,
    poolId,
    abilityLabel: desc.label,
    isOnTurn: isEntityCurrentlyOnTurn(state, defenderId),
    poolAction,
    hooks: {
      findBestEvadeTile,
      executeEvadeTeleport: executeAbruptJauntTeleport,
      executeSelfStatus: executeImmediateSelfStatusReaction
    }
  });
}

/** Cycles a reaction policy's execution mode across `'auto_trigger'`, `'auto_pause_prompt'`, and `'pre_arm_next_roll'`. */
export function getNextReactionMode(
  currentMode: ImmediateReactionPolicy['mode']
): NonNullable<ImmediateReactionPolicy['mode']> {
  if (currentMode === 'auto_pause_prompt') return 'pre_arm_next_roll';
  if (currentMode === 'pre_arm_next_roll') return 'auto_trigger';
  return 'auto_pause_prompt';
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
