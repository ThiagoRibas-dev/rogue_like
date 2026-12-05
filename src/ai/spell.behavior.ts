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
import { ComponentType } from '../types/components.types.ts';
import { type EntityId, type GameState } from '../types/game-state.types.ts';
import { IntentType } from '../types/intents/intent.enum.ts';
import { type Intent } from '../types/intents/intent.union.ts';
import { resolveAITarget } from './companion_targeting.ts';

interface AbilityDef {
  readonly effectId: string;
  readonly abilityName?: string;
  readonly range: number;
  readonly cooldown: number;
  readonly aoeRadiusTiles?: number;
  readonly skipAlliesInAoE?: boolean;
}

/**
 * Spell casting behavior: evaluates a list of abilities and casts the first valid one
 * on the highest-priority hostile target in range while honoring the actor's
 * {@link FriendlyFireDisposition} and the active {@link FriendlyFirePolicy} SPOC.
 */
export function spellBehavior(
  state: GameState,
  entityId: EntityId,
  params: Readonly<Record<string, unknown>>
): Intent | null {
  const pos = getComponent(state, entityId, ComponentType.Position);
  if (!pos) return null;

  const abilities = (params.abilities as ReadonlyArray<AbilityDef>) ?? [];
  if (abilities.length === 0) return null;

  const maxRange = Math.max(...abilities.map((a) => a.range));
  const fov = computeFOV(state, pos.x, pos.y, maxRange);

  const aiComp = getComponent(state, entityId, ComponentType.AI);
  const cooldowns = aiComp?.cooldowns ?? {};

  const resolved = resolveAITarget(state, entityId, maxRange, fov, false);
  if (!resolved) return null;

  const minDistance = resolved.distance;
  const targetX = pos.x + resolved.dx;
  const targetY = pos.y + resolved.dy;
  const dispositionOverride = params.friendlyFireDisposition as FriendlyFireDisposition | undefined;
  const disposition = resolveActorFriendlyFireDisposition(state, entityId, dispositionOverride);

  // Try to use the first ability that is in range, off cooldown, and approved by disposition
  for (const ability of abilities) {
    if (minDistance > ability.range) continue;
    if ((cooldowns[ability.effectId] ?? 0) > 0) continue;

    const effectDef = state.campaign.effects[ability.effectId];
    if (!effectDef) continue;

    const skipAllies =
      ability.skipAlliesInAoE === true || effectDef.targetFilters?.factions?.includes('hostile') === true;

    if (effectDef.type === 'damage_area') {
      const radius = ability.aoeRadiusTiles ?? effectDef.radius ?? FF_DEFAULT_AOE_RADIUS_TILES;
      const exposure = predictFriendlyFireExposure(state, entityId, {
        deliveryKind: AttackDeliveryKind.AreaEffect,
        originPos: { x: pos.x, y: pos.y, z: pos.z ?? 0 },
        targetPos: { x: pos.x, y: pos.y, z: pos.z ?? 0 },
        radiusTiles: radius,
        isOffensive: true,
        skipAllies,
        allowSelfHit: false
      });
      if (!evaluateDispositionAllowsAttack(disposition, exposure)) {
        continue;
      }
    } else if ((ability.aoeRadiusTiles ?? 0) > 0) {
      const exposure = predictFriendlyFireExposure(state, entityId, {
        deliveryKind: AttackDeliveryKind.AreaEffect,
        originPos: { x: pos.x, y: pos.y, z: pos.z ?? 0 },
        targetPos: { x: targetX, y: targetY, z: pos.z ?? 0 },
        radiusTiles: ability.aoeRadiusTiles!,
        isOffensive: true,
        skipAllies,
        allowSelfHit: true
      });
      if (!evaluateDispositionAllowsAttack(disposition, exposure)) {
        continue;
      }
    }

    return {
      type: IntentType.UseAbility,
      entityId,
      effectId: ability.effectId,
      abilityName: ability.abilityName ?? 'spell',
      cooldown: ability.cooldown
    };
  }

  return null;
}
