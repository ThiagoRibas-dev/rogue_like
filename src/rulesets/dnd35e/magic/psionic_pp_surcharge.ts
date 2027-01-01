/**
 * @file Inbound Psionic PP Surcharge resolver (`psionic_pp_surcharge.ts` — Gap 20, *Psionic Hole*).
 * Reads the target's declarative `inbound_psionic_pp_surcharge` `StatModifier`s and drains or
 * negates a manifester's Power Points according to `inboundPpSurchargePolicy`.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import {
  ComponentType,
  type FieldComponent,
  type PositionComponent,
  type ResourcePoolComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_PSIONICS_KEY } from '../constants/protocol_keys.constants.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { resolveDnD35eRulesetOptions } from '../srd_registry.ts';
import { clearPsionicFocusOnZeroPpOrSleep } from './psionic_focus.ts';

const FT_PER_TILE = 5;

/** Outcome of applying an inbound PP surcharge to a manifester. */
export interface InboundPpSurchargeResult {
  readonly state: GameState;
  readonly negated: boolean;
  readonly surcharge: number;
  readonly drained: number;
}

/**
 * Evaluates active spatial `FieldComponent` entities whose `inboundResourceSurcharge` matches
 * `poolId` and covers `actorId`'s position (e.g. *Catapsi* +2 PP tax inside a 30-ft field).
 * Returns the maximum applicable surcharge (non-stacking overlap policy).
 */
export function resolveSpatialFieldResourceSurcharge(
  state: Readonly<GameState>,
  actorId: EntityId,
  poolId: string
): number {
  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!actorPos) return 0;
  let maxSurcharge = 0;
  for (const fieldEntId of state.entities) {
    const field = getComponent(state, fieldEntId, ComponentType.Field) as FieldComponent | undefined;
    const tax = field?.inboundResourceSurcharge;
    if (!field || !tax || tax.poolId !== poolId || tax.surchargeAmount <= 0) continue;
    if (tax.excludeSource === true && field.sourceEntityId === actorId) continue;
    const anchorPos =
      field.anchorEntityId !== undefined
        ? (getComponent(state, field.anchorEntityId, ComponentType.Position) as PositionComponent | undefined)
        : (getComponent(state, fieldEntId, ComponentType.Position) as PositionComponent | undefined);
    if (!anchorPos) continue;
    const dx = actorPos.x - anchorPos.x;
    const dy = actorPos.y - anchorPos.y;
    const distFt = Math.hypot(dx, dy) * FT_PER_TILE;
    const radiusFt = field.radiusFt ?? 0;
    if (distFt <= radiusFt + 0.01) {
      maxSurcharge = Math.max(maxSurcharge, Math.floor(tax.surchargeAmount));
    }
  }
  return maxSurcharge;
}

/**
 * Applies the target's `inbound_psionic_pp_surcharge` against the manifester's `power_points` pool.
 * `drain_reserve` drains up to the surcharge (clamped at 0); `surcharge_or_negate` negates the power
 * when the manifester cannot pay the full surcharge. Dropping to 0 PP loses Psionic Focus.
 */
export function applyInboundPpSurcharge(
  state: GameState,
  casterId: EntityId,
  targetId: EntityId,
  effectTags?: ReadonlyArray<string>
): InboundPpSurchargeResult {
  if (targetId === casterId) return { state, negated: false, surcharge: 0, drained: 0 };
  const targetDag = evaluateDnD35eEntityDAG(state, targetId);
  const surcharge = Math.max(
    0,
    resolveTypedModifiers(
      (targetDag?.statModifiers ?? []).filter((m) => m.targetStat === DND35E_PSIONICS_KEY.InboundPpSurchargeStat),
      effectTags ? { effectTags } : undefined
    )
  );
  if (surcharge <= 0) return { state, negated: false, surcharge: 0, drained: 0 };

  const pools = getComponent(state, casterId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const pp = pools?.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId];
  if (!pools || !pp) return { state, negated: false, surcharge, drained: 0 };

  const policy = resolveDnD35eRulesetOptions(state.campaign).inboundPpSurchargePolicy;
  if (policy === 'surcharge_or_negate' && pp.current < surcharge) {
    return { state, negated: true, surcharge, drained: 0 };
  }
  const drained = Math.min(pp.current, surcharge);
  const drainedState = addComponent(state, casterId, {
    ...pools,
    pools: {
      ...pools.pools,
      [DND35E_PSIONICS_KEY.PowerPointsPoolId]: { ...pp, current: pp.current - drained }
    }
  });
  return {
    state: clearPsionicFocusOnZeroPpOrSleep(drainedState, casterId, 'zero_pp_check'),
    negated: false,
    surcharge,
    drained
  };
}
