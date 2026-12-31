/**
 * @file Declarative Reactive Combat Trigger Dispatcher (`stance_reactive_triggers.ts`).
 * Collects `DnD35ReactiveCombatTrigger` entries uniformly across Effect Bundles, active Martial Stances,
 * active Capability Statuses (Antimagic-gated), and optional Strike Overlays, then dispatches through
 * the polymorphic `REACTIVE_COMBAT_TRIGGER_UNITS` registry.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { ComponentType, type StatusEffectsComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { resolveActiveStatusCapabilitySource } from '../capabilities/capability_status_source.ts';
import { collectActorEffectBundles } from '../effect_bundle.ts';
import { isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import { isOriginSuppressedByAntimagic } from '../modifiers/capability_units.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import type { StatModifier } from '../types/dnd35e.types.ts';
import {
  getDnD35SystemContent,
  type DnD35ReactiveCombatTrigger,
  type DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { resolveActiveMartialStanceDefinitions } from './maneuver_stance_helpers.ts';
import {
  REACTIVE_COMBAT_TRIGGER_UNITS,
  type ReactiveCombatTriggerEvent,
  type ReactiveCombatTriggerUnit,
  type ReactiveTriggerDispatchContext
} from './stance_reactive_units.ts';

function resolveBundleAntimagicOrigin(category: string): StatModifier['origin'] {
  if (category === 'su' || category === 'sp' || category === 'ex' || category === 'spell') {
    return category;
  }
  return undefined;
}

/** Collects all active, non-suppressed `DnD35ReactiveCombatTrigger` entries on `actorId`. */
export function collectActorReactiveCombatTriggers(
  state: Readonly<GameState>,
  actorId: EntityId,
  sysContent: DnD35SystemContent | null | undefined,
  extraTriggers?: ReadonlyArray<DnD35ReactiveCombatTrigger>
): ReadonlyArray<DnD35ReactiveCombatTrigger> {
  const results: DnD35ReactiveCombatTrigger[] = [];
  if (extraTriggers && extraTriggers.length > 0) {
    results.push(...extraTriggers);
  }
  if (!sysContent) return results;

  const actorData = getDnD35EntityData(state, actorId);
  const inAntimagic = isEntityInAntimagicZone(state, actorId);

  for (const { bundle } of collectActorEffectBundles(actorData, sysContent)) {
    if (inAntimagic && isOriginSuppressedByAntimagic(resolveBundleAntimagicOrigin(bundle.category))) continue;
    if (bundle.reactiveTriggers && bundle.reactiveTriggers.length > 0) {
      results.push(...bundle.reactiveTriggers);
    }
  }

  for (const stanceDef of resolveActiveMartialStanceDefinitions(state, actorId, sysContent, inAntimagic)) {
    const rt = stanceDef.stanceProfile?.effectBundle?.reactiveTriggers;
    if (rt && rt.length > 0) {
      results.push(...rt);
    }
  }

  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (statusComp) {
    for (const eff of statusComp.activeEffects) {
      if (eff.duration <= 0 && eff.isPermanent !== true) continue;
      const capSrc = resolveActiveStatusCapabilitySource(eff.effectId, sysContent, { sourcePath: eff.sourcePath });
      if (!capSrc) continue;
      if (inAntimagic && isOriginSuppressedByAntimagic(capSrc.classification)) continue;
      const rt = capSrc.effectBundle?.reactiveTriggers;
      if (rt && rt.length > 0) {
        results.push(...rt);
      }
      if (capSrc.capabilityKind === 'maneuver') {
        const boostRt = sysContent.maneuvers?.[capSrc.id]?.boostProfile?.reactiveTriggers;
        if (boostRt && boostRt.length > 0) {
          results.push(...boostRt);
        }
      }
    }
  }

  return results;
}

function executeTriggerUnit<K extends DnD35ReactiveCombatTrigger['kind']>(
  trigger: Extract<DnD35ReactiveCombatTrigger, { readonly kind: K }>,
  event: ReactiveCombatTriggerEvent,
  ctx: ReactiveTriggerDispatchContext
): GameState {
  const unit = REACTIVE_COMBAT_TRIGGER_UNITS[trigger.kind] as ReactiveCombatTriggerUnit<typeof trigger>;
  return unit.event === event ? unit.execute(trigger, ctx) : ctx.state;
}

function dispatchReactiveCombatTriggers(params: {
  readonly event: ReactiveCombatTriggerEvent;
  readonly state: GameState;
  readonly ownerId: EntityId;
  readonly attackerId: EntityId;
  readonly defenderId?: EntityId | undefined;
  readonly isReactiveFollowup?: boolean | undefined;
  readonly extraTriggers?: ReadonlyArray<DnD35ReactiveCombatTrigger> | undefined;
  readonly executeFreeAttack?: ((state: GameState, actorId: EntityId, targetId: EntityId) => GameState) | undefined;
}): GameState {
  if (params.isReactiveFollowup) return params.state;
  const sysContent = getDnD35SystemContent(params.state.campaign);
  const triggers = collectActorReactiveCombatTriggers(params.state, params.ownerId, sysContent, params.extraTriggers);
  if (triggers.length === 0) return params.state;

  let runningState = params.state;
  for (const trigger of triggers) {
    runningState = executeTriggerUnit(trigger, params.event, {
      state: runningState,
      ownerId: params.ownerId,
      attackerId: params.attackerId,
      ...(params.defenderId !== undefined ? { defenderId: params.defenderId } : {}),
      ...(params.isReactiveFollowup !== undefined ? { isOpportunistReaction: params.isReactiveFollowup } : {}),
      sysContent: sysContent ?? undefined,
      ...(params.executeFreeAttack !== undefined ? { executeFreeAttack: params.executeFreeAttack } : {})
    });
  }
  return runningState;
}

/** Fires `on_miss_vs_self_*` reactive triggers when an attack misses `defenderId`. */
export function resolveOnMissReactiveTriggers(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly isReactiveFollowup?: boolean | undefined;
}): GameState {
  return dispatchReactiveCombatTriggers({
    event: 'on_miss_vs_self',
    state: params.state,
    ownerId: params.defenderId,
    attackerId: params.attackerId,
    defenderId: params.defenderId,
    isReactiveFollowup: params.isReactiveFollowup
  });
}

/** Fires `on_crit_*` reactive triggers when `attackerId` confirms a critical hit. */
export function resolveOnCritReactiveTriggers(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly isReactiveFollowup?: boolean | undefined;
  readonly extraTriggers?: ReadonlyArray<DnD35ReactiveCombatTrigger> | undefined;
}): GameState {
  return dispatchReactiveCombatTriggers({
    event: 'on_crit',
    state: params.state,
    ownerId: params.attackerId,
    attackerId: params.attackerId,
    isReactiveFollowup: params.isReactiveFollowup,
    extraTriggers: params.extraTriggers
  });
}

/** Fires `on_hit_allies_free_step` and `on_first_melee_hit_free_attack_other_target` triggers on melee hit. */
export function resolveOnHitAllyStepTriggers(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly isReactiveFollowup?: boolean | undefined;
  readonly extraTriggers?: ReadonlyArray<DnD35ReactiveCombatTrigger> | undefined;
  readonly executeFreeAttack?: ((state: GameState, actorId: EntityId, targetId: EntityId) => GameState) | undefined;
}): GameState {
  return dispatchReactiveCombatTriggers({
    event: 'on_hit_allies',
    state: params.state,
    ownerId: params.attackerId,
    attackerId: params.attackerId,
    defenderId: params.defenderId,
    isReactiveFollowup: params.isReactiveFollowup,
    extraTriggers: params.extraTriggers,
    executeFreeAttack: params.executeFreeAttack
  });
}

/** Fires `on_drop_foe_*` reactive triggers when `defenderId` drops to `<= 0` HP. */
export function resolveOnDropReactiveTriggers(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly isReactiveFollowup?: boolean | undefined;
  readonly extraTriggers?: ReadonlyArray<DnD35ReactiveCombatTrigger> | undefined;
  readonly executeFreeAttack?: ((state: GameState, actorId: EntityId, targetId: EntityId) => GameState) | undefined;
}): GameState {
  let runningState = dispatchReactiveCombatTriggers({
    event: 'on_drop_foe',
    state: params.state,
    ownerId: params.attackerId,
    attackerId: params.attackerId,
    defenderId: params.defenderId,
    isReactiveFollowup: params.isReactiveFollowup,
    extraTriggers: params.extraTriggers,
    executeFreeAttack: params.executeFreeAttack
  });
  const sysContent = getDnD35SystemContent(runningState.campaign);
  const entityIds = [...runningState.entities];
  for (const candId of entityIds) {
    if (candId === params.attackerId || candId === params.defenderId) continue;
    const triggers = collectActorReactiveCombatTriggers(runningState, candId, sysContent).filter(
      (t) => t.kind === 'on_drop_foe_free_aoo' && t.triggerOnAnyAttackerDrop === true
    );
    for (const trig of triggers) {
      runningState = executeTriggerUnit(trig, 'on_drop_foe', {
        state: runningState,
        ownerId: candId,
        attackerId: params.attackerId,
        defenderId: params.defenderId,
        ...(params.isReactiveFollowup !== undefined ? { isOpportunistReaction: params.isReactiveFollowup } : {}),
        sysContent: sysContent ?? undefined,
        ...(params.executeFreeAttack !== undefined ? { executeFreeAttack: params.executeFreeAttack } : {})
      });
    }
  }
  return runningState;
}
