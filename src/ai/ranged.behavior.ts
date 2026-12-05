import {
  AttackDeliveryKind,
  FF_DEFAULT_AOE_RADIUS_TILES,
  type FriendlyFireDisposition
} from '../constants/friendly_fire.constants.ts';
import { getComponent } from '../core/ecs/ecs_core.ts';
import { computeFOV } from '../map/fov.ts';
import {
  evaluateDispositionAllowsAttack,
  predictFriendlyFireExposure,
  resolveActorFriendlyFireDisposition
} from '../systems/combat/friendly_fire.ts';
import { ComponentType, type PositionComponent } from '../types/components.types.ts';
import { type EntityId, type GameState } from '../types/game-state.types.ts';
import { IntentType } from '../types/intents/intent.enum.ts';
import { type Intent } from '../types/intents/intent.union.ts';
import { DEFAULT_RANGED_SPELL_RANGE, resolveAITarget } from './companion_targeting.ts';

/**
 * Ranged behavior: finds the highest-priority hostile entity within range.
 * Evaluates line-of-fire / AoE exposure against the actor's {@link FriendlyFireDisposition}
 * before firing a ranged effect or throwing an item.
 */
export function rangedBehavior(
  state: GameState,
  entityId: EntityId,
  params: Readonly<Record<string, unknown>>
): Intent | null {
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) return null;

  // 1. Determine available spells and throwables
  // If no spell is explicitly configured, default spellRange to 0 so we don't hallucinate spells.
  const spellEffectId = (params.effectId as string | undefined) ?? (params.spellId as string | undefined);
  const spellRange = spellEffectId ? ((params.range as number) ?? DEFAULT_RANGED_SPELL_RANGE) : 0;

  let maxThrowableRange = 0;
  let bestThrowableId: EntityId | undefined;

  const inventory = getComponent(state, entityId, ComponentType.Inventory);
  if (inventory && 'items' in inventory) {
    for (const itemId of inventory.items) {
      const itemComp = getComponent(state, itemId, ComponentType.Item);
      if (itemComp && 'itemId' in itemComp) {
        const itemDef = state.campaign.items[itemComp.itemId];
        if (itemDef?.throwable) {
          if (itemDef.throwable.range > maxThrowableRange) {
            maxThrowableRange = itemDef.throwable.range;
            bestThrowableId = itemId;
          }
        }
      }
    }
  }

  const effectiveRange = Math.max(spellRange, maxThrowableRange);
  if (effectiveRange === 0) return null; // No ranged capabilities

  const fov = computeFOV(state, pos.x, pos.y, effectiveRange);
  const resolved = resolveAITarget(state, entityId, effectiveRange, fov, false);
  if (!resolved) return null;

  const nearestTarget = resolved.targetId;
  const minDistance = resolved.distance;
  const targetPos = (getComponent(state, nearestTarget, ComponentType.Position) as PositionComponent | undefined) ?? {
    x: pos.x + resolved.dx,
    y: pos.y + resolved.dy,
    z: pos.z ?? 0
  };
  const dispositionOverride = params.friendlyFireDisposition as FriendlyFireDisposition | undefined;
  const disposition = resolveActorFriendlyFireDisposition(state, entityId, dispositionOverride);

  // 2. Decide action
  // Prefer spell if we have one and it's in range
  if (spellEffectId && minDistance <= spellRange) {
    const effectDef = state.campaign.effects[spellEffectId];
    if (effectDef) {
      const isArea = effectDef.type === 'damage_area';
      const exposure = predictFriendlyFireExposure(state, entityId, {
        deliveryKind: isArea ? AttackDeliveryKind.AreaEffect : AttackDeliveryKind.LineOfFire,
        originPos: { x: pos.x, y: pos.y, z: pos.z ?? 0 },
        targetPos: isArea
          ? { x: pos.x, y: pos.y, z: pos.z ?? 0 }
          : { x: targetPos.x, y: targetPos.y, z: targetPos.z ?? pos.z ?? 0 },
        ...(isArea
          ? { radiusTiles: effectDef.radius ?? FF_DEFAULT_AOE_RADIUS_TILES }
          : { traceLineOfFire: true, maxRangeTiles: spellRange }),
        isOffensive: true,
        skipAllies: effectDef.targetFilters?.factions?.includes('hostile') === true,
        allowSelfHit: false
      });
      if (evaluateDispositionAllowsAttack(disposition, exposure)) {
        return {
          type: IntentType.UseAbility,
          entityId,
          effectId: spellEffectId,
          abilityName: (params.abilityName as string) ?? 'spell'
        };
      }
    }
  }

  // Otherwise fallback to throwable if line of fire is permitted by disposition
  if (bestThrowableId && minDistance <= maxThrowableRange) {
    const throwExposure = predictFriendlyFireExposure(state, entityId, {
      deliveryKind: AttackDeliveryKind.LineOfFire,
      originPos: { x: pos.x, y: pos.y, z: pos.z ?? 0 },
      targetPos: { x: targetPos.x, y: targetPos.y, z: targetPos.z ?? pos.z ?? 0 },
      traceLineOfFire: true,
      maxRangeTiles: maxThrowableRange,
      isOffensive: true,
      allowSelfHit: false
    });
    if (evaluateDispositionAllowsAttack(disposition, throwExposure)) {
      return {
        type: IntentType.Apply,
        entityId,
        verb: 'throw',
        target: { type: 'entity', entityId: nearestTarget },
        toolEntityId: bestThrowableId
      };
    }
  }

  return null;
}
