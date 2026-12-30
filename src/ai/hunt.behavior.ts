import { type GameState, type EntityId } from '../types/game-state.types.ts';
import { type Intent } from '../types/intents/intent.union.ts';
import { IntentType } from '../types/intents/intent.enum.ts';
import { ComponentType } from '../types/components.types.ts';
import { getComponent } from '../core/ecs/ecs_core.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import { DEFAULT_AI_AGGRO_RADIUS, resolveAITarget } from './companion_targeting.ts';
import { computeNextStepToward } from './follow.behavior.ts';
import { canActorPerformIntent, hasActorMovementInProgress } from '../systems/lifecycle.system.ts';
import { getEntitySpatialProfile } from '../systems/movement_footprint.ts';
import { resolveCompanionStanceProfile } from '../utils/companion_profiles.ts';

/**
 * Hunt behavior: finds the highest-priority hostile entity within aggroRadius
 * (respecting companion stances, focus-target orders, and leash bounds).
 * If adjacent, returns a MeleeAttackIntent (when attack action is available).
 * If further (and not holding position), checks explicit Charge eligibility via `RulesetContract`
 * or returns a path-aware MoveIntent towards the target when the actor can still attack or finish stepping.
 */
export function huntBehavior(
  state: GameState,
  entityId: EntityId,
  params: Readonly<Record<string, unknown>>
): Intent | null {
  const aggroRadius = typeof params.aggroRadius === 'number' ? params.aggroRadius : DEFAULT_AI_AGGRO_RADIUS;
  const resolved = resolveAITarget(state, entityId, aggroRadius, undefined, true);
  if (!resolved) return null;

  const attackIntent: Intent = {
    type: IntentType.MeleeAttack,
    entityId,
    defenderId: resolved.targetId
  };

  const naturalReachTiles = getEntitySpatialProfile(state, entityId).naturalReachTiles;
  if (resolved.distance <= naturalReachTiles) {
    return canActorPerformIntent(state, attackIntent) ? attackIntent : null;
  }

  const link = getComponent(state, entityId, ComponentType.ControllerLink);
  if (link && !resolveCompanionStanceProfile(link.stance).allowsMeleeAdvance) {
    return null;
  }

  // Prevent ranged/caster units (or already-attacked units) from starting a fresh melee charge
  // after spending their Standard action, while still allowing mid-move entities to finish stepping.
  const canStillAttack = canActorPerformIntent(state, attackIntent);
  if (!canStillAttack && !hasActorMovementInProgress(state, entityId)) {
    return null;
  }

  const activeRuleset = getActiveRuleset(state);
  if (
    params.allowCharge === true &&
    activeRuleset.evaluateCombatChargeIntent?.(state, entityId, resolved.targetId) === true
  ) {
    const chargeIntent: Intent = {
      type: IntentType.Apply,
      entityId,
      verb: 'charge',
      target: { type: 'entity', entityId: resolved.targetId }
    };
    if (canActorPerformIntent(state, chargeIntent)) {
      return chargeIntent;
    }
  }

  const pos = getComponent(state, entityId, ComponentType.Position);
  if (!pos) return null;

  const curZ = pos.z ?? 0;
  const step = computeNextStepToward(
    state,
    entityId,
    pos.x,
    pos.y,
    pos.x + resolved.dx,
    pos.y + resolved.dy,
    curZ,
    curZ + (resolved.dz ?? 0)
  );
  if (!step) return null;

  const moveIntent: Intent = {
    type: IntentType.Move,
    entityId,
    dx: step.dx,
    dy: step.dy,
    ...(step.dz !== undefined ? { dz: step.dz } : {})
  };
  return canActorPerformIntent(state, moveIntent) ? moveIntent : null;
}
