/**
 * @file Self-contained polymorphic reactive combat trigger units (`REACTIVE_COMBAT_TRIGGER_UNITS`).
 * Every `DnD35ReactiveCombatTrigger['kind']` owns its trigger event and execution logic so
 * `stance_reactive_triggers.ts` dispatches uniformly with zero scattered `if (trigger.kind === ...)` branches.
 */

import { AttackDeliveryKind } from '../../../constants/friendly_fire.constants.ts';
import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { canAttackHarmTarget } from '../../../systems/combat/friendly_fire.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { displaceEntityStep } from '../../../systems/movement_displacement.ts';
import { canUseTriggeredReactionThisRound, incrementTriggeredReactionUse } from '../../../systems/stance.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { canMakeAttackOfOpportunity, consumeAttackOfOpportunity } from '../action_economy.ts';
import { executeUnifiedCapabilityEffects } from '../capabilities/capability_effect_bridge.ts';
import {
  computeActorTacticalLandSpeedFt,
  hydrateEntityRoundActionBudget
} from '../cartridge/action_budget_hydration.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_MANEUVER_KEY, DND35E_STAT_TARGET } from '../constants/protocol_keys.constants.ts';
import { isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { isOriginSuppressedByAntimagic } from '../modifiers/capability_units.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { isTargetWithinMeleeReach, measureFootprintToFootprintDistanceFt } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { StatModifier } from '../types/dnd35e.types.ts';
import {
  DnD35EffectBundleSchema,
  type DnD35EffectBundle,
  type DnD35ReactiveCombatTrigger,
  type DnD35SpellEffectUnit,
  type DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { findBestEvadeTile } from './immediate_reactions.ts';
import { resolveManeuverSaveAbilityMod } from './maneuver_initiation_helpers.ts';
import { resolveActorSavingThrow } from './saving_throw_resolver.ts';
import { queueAndProcessStrikeDamage } from './strike_shared_phases.ts';

const DROP_AOE_FALLBACK_RADIUS_FT = 30;
const ON_DROP_AOE_TRIGGER_PREFIX = 'drop_foe_aoo:';
const ON_MISS_FREE_STEP_TRIGGER_PREFIX = 'on_miss_free_step:';
const FIRST_HIT_CLEAVE_TRIGGER_PREFIX = 'first_hit_cleave:';
const MAX_ON_MISS_FREE_STEPS_PER_ROUND = 1;
const BASE_DROP_EFFECT_SAVE_DC = 10;
const FREE_STEP_BLOCKING_CONDITIONS: ReadonlySet<string> = new Set([
  'paralyzed',
  'stunned',
  'dazed',
  'unconscious',
  'helpless',
  'nauseated',
  'prone',
  'grappled',
  'pinned'
]);
const EMPTY_EFFECT_BUNDLE: DnD35EffectBundle = DnD35EffectBundleSchema.parse({
  bundleId: 'reactive_drop_bundle',
  name: 'Reactive Drop Bundle',
  category: 'ex',
  usageMode: 'passive',
  description: 'Reactive Drop Bundle'
});

/** Lifecycle event channel on which a reactive combat trigger executes. */
export type ReactiveCombatTriggerEvent =
  | 'on_miss_vs_self'
  | 'on_miss_chance_redirect'
  | 'on_stationary_full_attack_aoe'
  | 'on_crit'
  | 'on_hit_allies'
  | 'on_drop_foe';

/** Runtime dispatch context passed to each polymorphic reactive trigger unit. */
export interface ReactiveTriggerDispatchContext {
  readonly state: GameState;
  readonly ownerId: EntityId;
  readonly attackerId: EntityId;
  readonly defenderId?: EntityId | undefined;
  readonly isOpportunistReaction?: boolean | undefined;
  readonly sourceId?: string | undefined;
  readonly sysContent: DnD35SystemContent | undefined;
  readonly executeFreeAttack?: ((state: GameState, actorId: EntityId, targetId: EntityId) => GameState) | undefined;
}

function canActorTakeFreeStep(state: Readonly<GameState>, actorId: EntityId): boolean {
  if (getComponent(state, actorId, ComponentType.Death) !== undefined) return false;
  const fighter = getComponent(state, actorId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter || fighter.hp <= 0) return false;
  const dndData = getDnD35EntityData(state, actorId);
  if ((dndData.conditions ?? []).some((c) => FREE_STEP_BLOCKING_CONDITIONS.has(c))) return false;
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (
    statusComp?.activeEffects.some(
      (e) =>
        (e.duration > 0 || e.isPermanent === true) &&
        (FREE_STEP_BLOCKING_CONDITIONS.has(e.effectId) ||
          (e.baseStatusId !== undefined && FREE_STEP_BLOCKING_CONDITIONS.has(e.baseStatusId)))
    )
  ) {
    return false;
  }
  return true;
}

/** Self-contained polymorphic handler unit for one `DnD35ReactiveCombatTrigger` variant. */
export interface ReactiveCombatTriggerUnit<T extends DnD35ReactiveCombatTrigger> {
  readonly event: ReactiveCombatTriggerEvent;
  readonly execute: (trigger: T, ctx: ReactiveTriggerDispatchContext) => GameState;
}

function measurePosDistFt(a: PositionComponent, b: PositionComponent): number {
  return measureFootprintToFootprintDistanceFt(
    a.x,
    a.y,
    a.footprintWidth ?? 1,
    a.footprintHeight ?? 1,
    b.x,
    b.y,
    b.footprintWidth ?? 1,
    b.footprintHeight ?? 1
  );
}

function incrementStackingModifierStatus(params: {
  readonly state: GameState;
  readonly entityId: EntityId;
  readonly statusId: string;
  readonly displayName: string;
  readonly maxStacks: number;
  readonly durationRounds: number;
  readonly modifiersForStacks: (stacks: number, sourcePath: string) => ReadonlyArray<StatModifier>;
}): GameState {
  const { state, entityId, statusId, displayName, maxStacks, durationRounds, modifiersForStacks } = params;
  const sourcePath = `${DND35E_MANEUVER_KEY.ReactiveStackPrefix}${statusId}`;
  const dndData = getDnD35EntityData(state, entityId);
  const stackPrefix = `${sourcePath}#`;
  let prevStacks = 0;
  for (const mod of dndData.statModifiers ?? []) {
    if (mod.sourceId?.startsWith(stackPrefix)) {
      const parsed = Number.parseInt(mod.sourceId.slice(stackPrefix.length), 10);
      if (Number.isFinite(parsed) && parsed > prevStacks) prevStacks = parsed;
    }
  }
  const statusComp = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const isActive = statusComp?.activeEffects.some((e) => e.effectId === statusId && (e.duration > 0 || e.isPermanent));
  const nextStacks = Math.min(maxStacks, (isActive ? prevStacks : 0) + 1);
  const nextMods = [
    ...revokeModifiersByPathPrefix(dndData.statModifiers ?? [], sourcePath),
    ...modifiersForStacks(nextStacks, sourcePath).map((m, idx) => ({
      ...m,
      sourceId: `${stackPrefix}${nextStacks}:${idx}`
    }))
  ];
  const nextState = setDnD35EntityData(state, entityId, { ...dndData, statModifiers: nextMods });
  return applyStatusEffect(nextState, entityId, statusId, durationRounds, entityId, undefined, {
    displayName: `${displayName} (×${nextStacks})`,
    sourcePath,
    replaceExisting: true,
    polarity: 'buff'
  });
}

function executeOnDropFoeEffect(
  trigger: Extract<DnD35ReactiveCombatTrigger, { readonly kind: 'on_drop_foe_effect' }>,
  ctx: ReactiveTriggerDispatchContext
): GameState {
  const { state, attackerId, sysContent } = ctx;
  const atkPos = getComponent(state, attackerId, ComponentType.Position) as PositionComponent | undefined;
  const hasPayload =
    trigger.statusId !== undefined ||
    trigger.conditionId !== undefined ||
    trigger.damageDice !== undefined ||
    trigger.modifiers.length > 0;
  if (!atkPos || !hasPayload) return state;

  const suppressInAntimagic = isOriginSuppressedByAntimagic(trigger.classification);
  if (suppressInAntimagic && isEntityInAntimagicZone(state, attackerId)) return state;

  const radiusFt = trigger.aoeRadiusFt ?? DROP_AOE_FALLBACK_RADIUS_FT;
  const targetIds: EntityId[] = [];
  for (const candId of state.entities) {
    if (candId === ctx.defenderId) continue;
    const candFighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
    const candPos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
    if (!candFighter || candFighter.hp <= 0 || !candPos || measurePosDistFt(atkPos, candPos) > radiusFt) continue;
    if (trigger.targetScope === 'self' && candId !== attackerId) continue;
    if (trigger.targetScope === 'allies' && isHostile(state, candId, attackerId)) continue;
    if (trigger.targetScope === 'enemies' && !isHostile(state, candId, attackerId)) continue;
    if (suppressInAntimagic && isEntityInAntimagicZone(state, candId)) continue;
    targetIds.push(candId);
  }
  if (targetIds.length === 0) return state;

  const atkData = getDnD35EntityData(state, attackerId);
  const totalHd = Math.max(
    1,
    atkData.tracks.reduce((sum, t) => sum + t.levels, 0)
  );
  const atkEval = evaluateDnD35eEntityDAG(state, attackerId);
  const abilityMod = resolveManeuverSaveAbilityMod(atkEval, trigger.saveDcAbility ?? 'cha');
  const saveDc = BASE_DROP_EFFECT_SAVE_DC + Math.floor(totalHd / 2) + abilityMod;
  const totalBab = aggregateProgressionChassis(
    atkData.tracks,
    atkEval?.dagResult.effectiveAbilityModifiers.con ?? 0,
    atkData.levelAdjustment ?? 0
  ).totalBab;

  const effectUnits: DnD35SpellEffectUnit[] = trigger.conditionId
    ? [
        {
          unitId: 'drop_condition',
          type: 'condition',
          targetRole: 'primary_target',
          conditionId: trigger.conditionId,
          duration: `${trigger.durationRounds} rounds`,
          eachRoundSaveRetry: false,
          curesConditions: []
        }
      ]
    : [];
  const effectBundle: DnD35EffectBundle | undefined =
    trigger.modifiers.length > 0 || trigger.statusId !== undefined
      ? {
          ...EMPTY_EFFECT_BUNDLE,
          modifiers: [...trigger.modifiers],
          ...(trigger.statusId !== undefined && trigger.modifiers.length === 0
            ? { grantedTags: [`reactive:${trigger.statusId}`] }
            : {})
        }
      : undefined;

  let runningState = state;
  const saveResultByTargetId: Record<string, Readonly<Record<string, boolean>>> = {};
  if (trigger.damageDice === undefined && trigger.saveType !== undefined && trigger.saveEffect !== 'none') {
    for (const candId of targetIds) {
      const tEval = evaluateDnD35eEntityDAG(runningState, candId);
      const saveRes = resolveActorSavingThrow({
        state: runningState,
        entityId: candId,
        saveType: trigger.saveType,
        saveModifier: tEval?.dagResult.saves[trigger.saveType] ?? 0,
        dc: saveDc,
        saveEffect: trigger.saveEffect,
        sourceEntityId: attackerId
      });
      runningState = saveRes.state;
      saveResultByTargetId[String(candId)] = { top_level: saveRes.success, drop_condition: saveRes.success };
    }
  }

  const effectId = trigger.statusId ?? `drop_effect_${attackerId}`;
  const sourcePath = `${DND35E_MANEUVER_KEY.ReactiveStackPrefix}drop_effect:${attackerId}:${effectId}`;
  const effectTags = ['reactive:drop_effect', ...(trigger.damageType ? [trigger.damageType] : [])];

  return executeUnifiedCapabilityEffects({
    state: runningState,
    casterId: attackerId,
    casterLevel: totalHd,
    targetPos: atkPos,
    targetIds,
    descriptor: {
      id: effectId,
      name: trigger.label ?? 'On-Drop Reactive Effect',
      level: Math.min(9, Math.max(1, Math.ceil(totalHd / 2))),
      school: 'martial',
      classification: trigger.classification,
      actionCost: 'free',
      rangeType: 'personal',
      duration: `${trigger.durationRounds} rounds`,
      aoeShape: 'burst',
      aoeRadiusFt: radiusFt,
      ...(trigger.saveType !== undefined ? { saveType: trigger.saveType } : {}),
      saveEffect: trigger.saveEffect,
      ...(effectBundle !== undefined ? { effectBundle } : {}),
      effectUnits,
      tags: effectTags
    },
    castId: `${sourcePath}:${state.globalTurn}`,
    sourcePathOverride: sourcePath,
    statusIdOverride: effectId,
    effectiveSaveDc: saveDc,
    casterAbilityMod: abilityMod,
    totalBab,
    ...(atkEval?.statModifiers !== undefined ? { casterStatModifiers: atkEval.statModifiers } : {}),
    ...(atkEval?.selfTags !== undefined ? { casterSelfTags: atkEval.selfTags } : {}),
    ...(Object.keys(saveResultByTargetId).length > 0 ? { saveResultByTargetId } : {}),
    ...(trigger.damageDice !== undefined
      ? {
          aoeSavePayload: {
            damageDice: trigger.damageDice,
            damageTypes: [trigger.damageType ?? 'untyped'],
            damageTags: effectTags,
            ...(trigger.saveType !== undefined ? { saveType: trigger.saveType } : {}),
            saveEffect: trigger.saveEffect,
            saveDc,
            checkAntimagicCone: suppressInAntimagic
          }
        }
      : {}),
    ...(sysContent !== undefined ? { sysContent } : {})
  }).state;
}

/** Exhaustive polymorphic registry of all `DnD35ReactiveCombatTrigger` handlers. */
export const REACTIVE_COMBAT_TRIGGER_UNITS: {
  readonly [K in DnD35ReactiveCombatTrigger['kind']]: ReactiveCombatTriggerUnit<
    Extract<DnD35ReactiveCombatTrigger, { readonly kind: K }>
  >;
} = {
  on_miss_vs_self_stacking_ac: {
    event: 'on_miss_vs_self',
    execute: (trigger, ctx) =>
      incrementStackingModifierStatus({
        state: ctx.state,
        entityId: ctx.ownerId,
        statusId: trigger.statusId,
        displayName: trigger.displayName,
        maxStacks: trigger.maxStacks,
        durationRounds: 1,
        modifiersForStacks: (stacks, sourcePath) => [
          {
            targetStat: DND35E_STAT_TARGET.Ac,
            value: stacks * trigger.acBonusPerStack,
            bonusType: 'dodge',
            sourceId: sourcePath,
            sourcePath,
            origin: 'ex'
          }
        ]
      })
  },
  on_miss_vs_self_free_step: {
    event: 'on_miss_vs_self',
    execute: (trigger, ctx) => {
      if (ctx.isOpportunistReaction === true) return ctx.state;
      if (!canActorTakeFreeStep(ctx.state, ctx.ownerId)) return ctx.state;
      const doctrine = getComponent(ctx.state, ctx.ownerId, ComponentType.TacticalDoctrine) as
        TacticalDoctrineComponent | undefined;
      const latchKey = `${ON_MISS_FREE_STEP_TRIGGER_PREFIX}${ctx.ownerId}`;
      const defDnd = getDnD35EntityData(ctx.state, ctx.ownerId);
      if (trigger.consumeAooBudget === true) {
        if (!canMakeAttackOfOpportunity(defDnd.actionBudget)) return ctx.state;
      } else if (!canUseTriggeredReactionThisRound(doctrine, latchKey, MAX_ON_MISS_FREE_STEPS_PER_ROUND)) {
        return ctx.state;
      }
      const defPos = getComponent(ctx.state, ctx.ownerId, ComponentType.Position) as PositionComponent | undefined;
      const atkPos = getComponent(ctx.state, ctx.attackerId, ComponentType.Position) as PositionComponent | undefined;
      if (!defPos || !atkPos) return ctx.state;
      const tile = findBestEvadeTile(
        ctx.state,
        ctx.ownerId,
        defPos,
        atkPos,
        Math.max(1, Math.floor(trigger.stepFt / FEET_PER_GRID_SQUARE))
      );
      if (!tile) return ctx.state;
      const latchedState =
        trigger.consumeAooBudget === true && defDnd.actionBudget !== undefined
          ? setDnD35EntityData(ctx.state, ctx.ownerId, {
              ...defDnd,
              actionBudget: consumeAttackOfOpportunity(defDnd.actionBudget)
            })
          : addComponent(ctx.state, ctx.ownerId, incrementTriggeredReactionUse(doctrine, latchKey));
      const moved = displaceEntityStep({
        state: latchedState,
        entityId: ctx.ownerId,
        targetX: tile.x,
        targetY: tile.y,
        context: {
          mode: 'voluntary_walk',
          isForced: false,
          provokesAoO: trigger.provokesAoO,
          sourceEntityId: ctx.ownerId
        }
      });
      if (!moved.moved) return ctx.state;
      const name = resolveEntityDisplayName(moved.state, ctx.ownerId, 'Defender');
      return addMessage(
        moved.state,
        `${name} shifts ${trigger.stepFt} ft away on the missed attack!`,
        MessageLogCategory.System
      );
    }
  },
  on_miss_chance_redirect: {
    event: 'on_miss_chance_redirect',
    execute: (trigger, ctx) => {
      if (ctx.isOpportunistReaction === true || !ctx.executeFreeAttack) return ctx.state;
      const ownerPos = getComponent(ctx.state, ctx.ownerId, ComponentType.Position) as PositionComponent | undefined;
      if (!ownerPos) return ctx.state;
      const redirectTarget = ctx.state.entities.find((candId) => {
        if (candId === ctx.ownerId || candId === ctx.attackerId) return false;
        if (getComponent(ctx.state, candId, ComponentType.Death) !== undefined) return false;
        const candFighter = getComponent(ctx.state, candId, ComponentType.Fighter) as FighterComponent | undefined;
        if (!candFighter || candFighter.hp <= 0) return false;
        const candPos = getComponent(ctx.state, candId, ComponentType.Position) as PositionComponent | undefined;
        return candPos !== undefined && measurePosDistFt(ownerPos, candPos) <= trigger.rangeFt;
      });
      if (redirectTarget === undefined) return ctx.state;
      const ownerName = resolveEntityDisplayName(ctx.state, ctx.ownerId, 'Defender');
      const targetName = resolveEntityDisplayName(ctx.state, redirectTarget, 'Target');
      const logged = addMessage(
        ctx.state,
        `${ownerName} redirects the missed attack into ${targetName}!`,
        MessageLogCategory.CombatHit
      );
      return ctx.executeFreeAttack(logged, ctx.attackerId, redirectTarget);
    }
  },
  on_stationary_full_attack_aoe: {
    event: 'on_stationary_full_attack_aoe',
    execute: (trigger, ctx) => {
      const atkPos = getComponent(ctx.state, ctx.attackerId, ComponentType.Position) as PositionComponent | undefined;
      if (!atkPos) return ctx.state;
      const targets = ctx.state.entities.filter((candId) => {
        if (candId === ctx.attackerId) return false;
        if (getComponent(ctx.state, candId, ComponentType.Death) !== undefined) return false;
        const candFighter = getComponent(ctx.state, candId, ComponentType.Fighter) as FighterComponent | undefined;
        if (!candFighter || candFighter.hp <= 0) return false;
        if (!isHostile(ctx.state, ctx.attackerId, candId)) return false;
        const candPos = getComponent(ctx.state, candId, ComponentType.Position) as PositionComponent | undefined;
        return candPos !== undefined && measurePosDistFt(atkPos, candPos) <= trigger.radiusFt;
      });
      if (targets.length === 0) return ctx.state;
      const rolledDmg = Math.max(1, evaluateDiceExpression(trigger.damageDice).total);
      let runningState = ctx.state;
      const atkName = resolveEntityDisplayName(runningState, ctx.attackerId, 'Attacker');
      for (const targetId of targets) {
        const dmgRes = queueAndProcessStrikeDamage({
          state: runningState,
          attackerId: ctx.attackerId,
          defenderId: targetId,
          entries: [{ baseAmount: rolledDmg, tags: ['energy', 'aoe', trigger.damageType] }]
        });
        runningState = dmgRes.state;
        const tName = resolveEntityDisplayName(runningState, targetId, 'Target');
        runningState = addMessage(
          runningState,
          `${atkName}'s stationary full-attack aura scorches ${tName} for ${dmgRes.totalScaledAmount} ${trigger.damageType} damage!`,
          MessageLogCategory.CombatHit
        );
      }
      return runningState;
    }
  },
  on_crit_stacking_bonus: {
    event: 'on_crit',
    execute: (trigger, ctx) => {
      const next = incrementStackingModifierStatus({
        state: ctx.state,
        entityId: ctx.ownerId,
        statusId: trigger.statusId,
        displayName: trigger.displayName,
        maxStacks: trigger.maxStacks,
        durationRounds: trigger.durationRounds,
        modifiersForStacks: (stacks, sourcePath) => [
          {
            targetStat: DND35E_STAT_TARGET.Attack,
            value: stacks * trigger.attackBonusPerStack,
            bonusType: 'untyped',
            sourceId: `${sourcePath}:atk`,
            sourcePath,
            origin: 'ex'
          },
          {
            targetStat: DND35E_STAT_TARGET.Damage,
            value: stacks * trigger.damageBonusPerStack,
            bonusType: 'untyped',
            sourceId: `${sourcePath}:dmg`,
            sourcePath,
            origin: 'ex'
          }
        ]
      });
      return addFloatingText(next, ctx.ownerId, `${trigger.displayName}!`, '#ef4444');
    }
  },
  on_hit_allies_free_step: {
    event: 'on_hit_allies',
    execute: (trigger, ctx) => {
      if (ctx.defenderId === undefined) return ctx.state;
      const atkPos = getComponent(ctx.state, ctx.attackerId, ComponentType.Position) as PositionComponent | undefined;
      const defPos = getComponent(ctx.state, ctx.defenderId, ComponentType.Position) as PositionComponent | undefined;
      if (!atkPos || !defPos) return ctx.state;
      let runningState = ctx.state;
      const maxTiles = Math.max(1, Math.floor(trigger.stepFt / FEET_PER_GRID_SQUARE));
      for (const allyId of runningState.entities) {
        if (allyId === ctx.attackerId || allyId === ctx.defenderId || isHostile(runningState, allyId, ctx.attackerId))
          continue;
        if (!canActorTakeFreeStep(runningState, allyId)) continue;
        const allyPos = getComponent(runningState, allyId, ComponentType.Position) as PositionComponent | undefined;
        if (!allyPos || measurePosDistFt(allyPos, atkPos) > trigger.rangeFt) continue;
        const tile = findBestEvadeTile(runningState, allyId, allyPos, defPos, maxTiles);
        if (!tile) continue;
        const moved = displaceEntityStep({
          state: runningState,
          entityId: allyId,
          targetX: tile.x,
          targetY: tile.y,
          context: { mode: 'voluntary_walk', isForced: false, provokesAoO: false, sourceEntityId: allyId }
        });
        if (moved.moved) runningState = moved.state;
      }
      return runningState;
    }
  },
  on_hit_allies_free_attack: {
    event: 'on_hit_allies',
    execute: (_trigger, ctx) => ctx.state
  },
  on_drop_foe_free_aoo: {
    event: 'on_drop_foe',
    execute: (trigger, ctx) => {
      if (!ctx.executeFreeAttack) return ctx.state;
      const reactorId = ctx.ownerId;
      if (getComponent(ctx.state, reactorId, ComponentType.Death) !== undefined) return ctx.state;
      const reactorFighter = getComponent(ctx.state, reactorId, ComponentType.Fighter) as FighterComponent | undefined;
      if (!reactorFighter || reactorFighter.hp <= 0) return ctx.state;
      if (reactorId !== ctx.attackerId && trigger.triggerOnAnyAttackerDrop !== true) {
        return ctx.state;
      }
      if (ctx.defenderId !== undefined && !isHostile(ctx.state, reactorId, ctx.defenderId)) {
        return ctx.state;
      }
      if (trigger.triggerRadiusFt !== undefined && ctx.defenderId !== undefined) {
        const reactorPos = getComponent(ctx.state, reactorId, ComponentType.Position) as PositionComponent | undefined;
        const defPos = getComponent(ctx.state, ctx.defenderId, ComponentType.Position) as PositionComponent | undefined;
        if (!reactorPos || !defPos || measurePosDistFt(reactorPos, defPos) > trigger.triggerRadiusFt) {
          return ctx.state;
        }
      }
      const reactorEval = evaluateDnD35eEntityDAG(ctx.state, reactorId);
      if (!reactorEval || !reactorEval.canAttack || reactorEval.attackRoutine.strikes.length === 0) {
        return ctx.state;
      }
      const doctrine = getComponent(ctx.state, reactorId, ComponentType.TacticalDoctrine) as
        TacticalDoctrineComponent | undefined;
      const latchKey = `${ON_DROP_AOE_TRIGGER_PREFIX}${reactorId}`;
      if (!canUseTriggeredReactionThisRound(doctrine, latchKey, trigger.maxPerRound)) return ctx.state;
      const altTarget = ctx.state.entities.find((candId) => {
        if (candId === reactorId || candId === ctx.defenderId) return false;
        const f = getComponent(ctx.state, candId, ComponentType.Fighter) as FighterComponent | undefined;
        return Boolean(
          f &&
          f.hp > 0 &&
          isHostile(ctx.state, reactorId, candId) &&
          canAttackHarmTarget(ctx.state, reactorId, candId, AttackDeliveryKind.SingleTarget, {
            isOffensive: true,
            allowSelfHit: false,
            isExplicitTarget: true
          }) &&
          isTargetWithinMeleeReach(ctx.state, reactorId, candId, reactorEval).inReach
        );
      });
      if (altTarget === undefined) return ctx.state;
      return ctx.executeFreeAttack(
        addComponent(ctx.state, reactorId, incrementTriggeredReactionUse(doctrine, latchKey)),
        reactorId,
        altTarget
      );
    }
  },
  on_melee_hit_free_step: {
    event: 'on_hit_allies',
    execute: (trigger, ctx) => {
      if (ctx.isOpportunistReaction === true || ctx.defenderId === undefined) return ctx.state;
      if (!canActorTakeFreeStep(ctx.state, ctx.ownerId)) return ctx.state;
      const ownerData = getDnD35EntityData(ctx.state, ctx.ownerId);
      const budget = ownerData.actionBudget ?? hydrateEntityRoundActionBudget(ctx.state, ctx.ownerId);
      const usedFreeFt = budget.freeStepsTakenFt ?? 0;
      const maxSpeedFt = computeActorTacticalLandSpeedFt(ctx.state, ctx.ownerId, ownerData.movementModes?.land);
      if (usedFreeFt + trigger.stepFt > maxSpeedFt) return ctx.state;

      const ownerPos = getComponent(ctx.state, ctx.ownerId, ComponentType.Position) as PositionComponent | undefined;
      const defPos = getComponent(ctx.state, ctx.defenderId, ComponentType.Position) as PositionComponent | undefined;
      if (!ownerPos || !defPos) return ctx.state;
      const maxTiles = Math.max(1, Math.floor(trigger.stepFt / FEET_PER_GRID_SQUARE));
      const tile = findBestEvadeTile(ctx.state, ctx.ownerId, ownerPos, defPos, maxTiles);
      if (!tile) return ctx.state;
      const moved = displaceEntityStep({
        state: ctx.state,
        entityId: ctx.ownerId,
        targetX: tile.x,
        targetY: tile.y,
        context: {
          mode: 'voluntary_walk',
          isForced: false,
          provokesAoO: trigger.provokesAoO,
          sourceEntityId: ctx.ownerId
        }
      });
      if (!moved.moved) return ctx.state;
      const postData = getDnD35EntityData(moved.state, ctx.ownerId);
      const postBudget = postData.actionBudget ?? budget;
      return setDnD35EntityData(moved.state, ctx.ownerId, {
        ...postData,
        actionBudget: {
          ...postBudget,
          freeStepsTakenFt: usedFreeFt + trigger.stepFt
        }
      });
    }
  },
  on_drop_foe_effect: {
    event: 'on_drop_foe',
    execute: executeOnDropFoeEffect
  },
  on_first_melee_hit_free_attack_other_target: {
    event: 'on_hit_allies',
    execute: (trigger, ctx) => {
      if (ctx.isOpportunistReaction === true || !ctx.executeFreeAttack) return ctx.state;
      const attackerEval = evaluateDnD35eEntityDAG(ctx.state, ctx.attackerId);
      if (!attackerEval || !attackerEval.canAttack || attackerEval.attackRoutine.strikes.length === 0) {
        return ctx.state;
      }
      const doctrine = getComponent(ctx.state, ctx.attackerId, ComponentType.TacticalDoctrine) as
        TacticalDoctrineComponent | undefined;
      const latchKey = `${FIRST_HIT_CLEAVE_TRIGGER_PREFIX}${ctx.sourceId ?? ctx.ownerId}`;
      if (!canUseTriggeredReactionThisRound(doctrine, latchKey, trigger.maxPerInitiation)) return ctx.state;
      const altTarget = ctx.state.entities.find((candId) => {
        if (candId === ctx.attackerId || candId === ctx.defenderId) return false;
        const f = getComponent(ctx.state, candId, ComponentType.Fighter) as FighterComponent | undefined;
        return Boolean(
          f &&
          f.hp > 0 &&
          isHostile(ctx.state, ctx.attackerId, candId) &&
          canAttackHarmTarget(ctx.state, ctx.attackerId, candId, AttackDeliveryKind.SingleTarget, {
            isOffensive: true,
            allowSelfHit: false,
            isExplicitTarget: true
          }) &&
          isTargetWithinMeleeReach(ctx.state, ctx.attackerId, candId, attackerEval).inReach
        );
      });
      if (altTarget === undefined) return ctx.state;
      const latchedState = addComponent(ctx.state, ctx.attackerId, incrementTriggeredReactionUse(doctrine, latchKey));
      const atkName = resolveEntityDisplayName(latchedState, ctx.attackerId, 'Attacker');
      const targetName = resolveEntityDisplayName(latchedState, altTarget, 'enemy');
      const loggedState = addMessage(
        latchedState,
        `${atkName} follows through with a free strike against ${targetName}!`,
        MessageLogCategory.CombatHit
      );
      return ctx.executeFreeAttack(loggedState, ctx.attackerId, altTarget);
    }
  }
};
