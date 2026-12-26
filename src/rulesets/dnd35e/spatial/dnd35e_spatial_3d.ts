import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import {
  ComponentType,
  type DamageComponent,
  type FighterComponent,
  type MovementModes,
  type PositionComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { resolveSplitMoveAttackEligibility } from '../combat/split_move_attack.ts';
import { DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { evaluateDiceExpression, rollD20 } from '../math/dice.ts';
import { resolveTypedModifiersWithBreakdown } from '../modifiers/stacking_engine.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { DEFAULT_FEET_PER_Z_LEVEL } from '../../../constants/world_chunk.constants.ts';

/** Standard melee attack bonus granted by occupying higher ground (PHB p. 151). */
export const HIGH_GROUND_MELEE_ATTACK_BONUS = 1;

/** Default Fly speed in feet when granted via rule override (`can_fly`) without an explicit speed modifier. */
const DEFAULT_MAGIC_FLY_SPEED_FT = 60;

/** Distance fallen in feet per 1d6 bludgeoning falling damage in D&D 3.5e (PHB p. 303). */
const DND35_FALLING_FEET_PER_DIE = 10;

/** Tumble DC to treat a fall as 10 feet shorter when conscious (PHB p. 84). */
const TUMBLE_FALL_REDUCTION_DC = 15;

/** Feet negated per successful Tumble falling check. */
const TUMBLE_FALL_REDUCTION_FT = 10;

/** Default Climb DC for rough/climbable vertical surfaces (PHB p. 69). */
const DEFAULT_CLIMB_CHECK_DC = 15;

/** Climb DC for steeper/difficult vertical obstacle tiles (`movementCost >= 200`). */
const STEEP_CLIMB_CHECK_DC = 20;

const CARDINAL_NEIGHBOR_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1]
];

/** Standard D&D 3.5e Medium biped land speed in feet when no explicit mode is declared. */
const DEFAULT_DND35_LAND_SPEED_FT = 30;

const IGNORE_DIFFICULT_TERRAIN_RULE_PREFIX = 'ignore_difficult_terrain:';

/**
 * Resolves live D&D 3.5e `MovementModes` by combining intrinsic entity movement speeds
 * with active DAG semantic flight tags (`fly_active`, `flying`, `flight:good`) and
 * `ignore_difficult_terrain:*` rule overrides (e.g. Woodland Stride, Snowshoes).
 */
export function resolveDnD35eMovementModes(state: GameState, entityId: EntityId): MovementModes | undefined {
  const staticModes = getDnD35EntityData(state, entityId).movementModes;
  const dag = evaluateDnD35eEntityDAG(state, entityId);
  const canFlyOverride =
    dag?.ruleOverrides?.some((r) => r.ruleKey === 'can_fly' && r.value === true) === true ||
    dag?.selfTags.includes('fly_active') === true ||
    dag?.selfTags.includes('flying') === true ||
    dag?.selfTags.some((t) => t.startsWith('flight:')) === true;

  const ignoreDifficultTerrainTags: string[] = [];
  if (dag?.ruleOverrides) {
    for (const ro of dag.ruleOverrides) {
      if (ro.value !== true || !ro.ruleKey.startsWith(IGNORE_DIFFICULT_TERRAIN_RULE_PREFIX)) continue;
      if (ro.condition && !matchesEntityTagCondition(ro.condition, undefined, undefined, dag.selfTags)) continue;
      const terrainTag = ro.ruleKey.slice(IGNORE_DIFFICULT_TERRAIN_RULE_PREFIX.length);
      if (terrainTag.length > 0 && !ignoreDifficultTerrainTags.includes(terrainTag)) {
        ignoreDifficultTerrainTags.push(terrainTag);
      }
    }
  }

  const derived = dag?.dagResult.derivedMovementSpeedsFt;
  const staticFly = staticModes?.fly ?? 0;
  const hasFlyFromLandOverride =
    dag?.ruleOverrides?.some(
      (r) =>
        r.ruleKey === DND35E_RULE_KEY.FlySpeedFromLandMultiplier &&
        typeof r.value === 'number' &&
        Number.isFinite(r.value) &&
        r.value > 0 &&
        (!r.condition || matchesEntityTagCondition(r.condition, undefined, undefined, dag.selfTags))
    ) === true;
  const hasFlightSource = canFlyOverride || hasFlyFromLandOverride || staticFly > 0;
  const hasDerivedNonLand =
    (hasFlightSource && derived?.fly !== undefined) ||
    derived?.swim !== undefined ||
    derived?.climb !== undefined ||
    derived?.burrow !== undefined;

  if (!canFlyOverride && !hasDerivedNonLand && ignoreDifficultTerrainTags.length === 0) {
    return staticModes;
  }

  const effectiveFly = hasFlightSource
    ? derived?.fly !== undefined
      ? derived.fly
      : canFlyOverride
        ? Math.max(staticFly, DEFAULT_MAGIC_FLY_SPEED_FT)
        : staticModes?.fly
    : staticModes?.fly;
  const effectiveSwim =
    derived?.swim !== undefined ? Math.max(staticModes?.swim ?? 0, derived.swim) : staticModes?.swim;
  const effectiveClimb =
    derived?.climb !== undefined ? Math.max(staticModes?.climb ?? 0, derived.climb) : staticModes?.climb;
  const effectiveBurrow =
    derived?.burrow !== undefined ? Math.max(staticModes?.burrow ?? 0, derived.burrow) : staticModes?.burrow;
  return {
    ...(staticModes ?? {}),
    land: staticModes?.land ?? dag?.dagResult.speed ?? DEFAULT_DND35_LAND_SPEED_FT,
    ...(effectiveFly !== undefined ? { fly: effectiveFly } : {}),
    ...(effectiveSwim !== undefined ? { swim: effectiveSwim } : {}),
    ...(effectiveClimb !== undefined ? { climb: effectiveClimb } : {}),
    ...(effectiveBurrow !== undefined ? { burrow: effectiveBurrow } : {}),
    ...(ignoreDifficultTerrainTags.length > 0 ? { ignoreDifficultTerrainTags } : {})
  };
}

/**
 * Evaluates D&D 3.5e High Ground melee combat modifier:
 * an attacker standing strictly above the defender (`attackerPos.z > defenderPos.z`) gains `+1` on melee attacks.
 */
export function evaluateDnD35eElevationCombat(
  state: Readonly<GameState>,
  attackerId: EntityId,
  defenderId: EntityId
): { readonly attackBonus: number; readonly label?: string | undefined } {
  const attackerPos = getComponent(state as GameState, attackerId, ComponentType.Position) as
    PositionComponent | undefined;
  const defenderPos = getComponent(state as GameState, defenderId, ComponentType.Position) as
    PositionComponent | undefined;
  if (!attackerPos || !defenderPos) return { attackBonus: 0 };

  if ((attackerPos.z ?? 0) > (defenderPos.z ?? 0)) {
    return { attackBonus: HIGH_GROUND_MELEE_ATTACK_BONUS, label: 'High Ground +1' };
  }
  return { attackBonus: 0 };
}

/**
 * Resolves D&D 3.5e falling impact when an entity lands after dropping `fellLevels`:
 * honors `immune_falling_damage` rule overrides (*Feather Fall*), `slow_fall_ft` modifiers,
 * DC 15 Tumble checks (`-10 ft`), and `1d6` per `10 ft` lethal bludgeoning damage.
 */
export function resolveDnD35eFallLanded(
  state: GameState,
  entityId: EntityId,
  fellLevels: number,
  _landX: number,
  _landY: number,
  _landZ: number
): GameState {
  if (fellLevels <= 0) return state;

  const feetPerZ = state.campaign.rules.map.feetPerZLevel ?? DEFAULT_FEET_PER_Z_LEVEL;
  const rawFallFt = fellLevels * feetPerZ;
  const name = resolveEntityDisplayName(state, entityId, 'Someone');
  const dag = evaluateDnD35eEntityDAG(state, entityId);

  if (
    dag?.ruleOverrides?.some((r) => r.ruleKey === 'immune_falling_damage' && r.value === true) === true ||
    dag?.selfTags.includes('feather_fall_active') === true ||
    dag?.selfTags.includes('immune_falling_damage') === true
  ) {
    return addMessage(
      state,
      `${name} floats gently down via Feather Fall (0 falling damage).`,
      MessageLogCategory.System
    );
  }

  const dndData = getDnD35EntityData(state, entityId);
  const slowFallMods = (dag?.statModifiers ?? dndData.statModifiers ?? []).filter(
    (m) => m.targetStat === 'slow_fall_ft'
  );
  const slowFallFt =
    slowFallMods.length > 0
      ? resolveTypedModifiersWithBreakdown(slowFallMods, { selfTags: dag?.selfTags ?? [] }).total
      : 0;

  let effectiveFallFt = Math.max(0, rawFallFt - slowFallFt);

  // Intentional/trained fall: automatic DC 15 Tumble check to treat fall as 10 ft shorter
  if (effectiveFallFt > 0 && dag) {
    const tumbleMod = dag.resolvedSkills['tumble']?.totalModifier ?? 0;
    if ((dndData.skillRanks?.['tumble'] ?? 0) > 0) {
      const tumbleRoll = rollD20('skill_check', tumbleMod);
      if (tumbleRoll.total >= TUMBLE_FALL_REDUCTION_DC) {
        effectiveFallFt = Math.max(0, effectiveFallFt - TUMBLE_FALL_REDUCTION_FT);
      }
    }
  }

  const diceCount = Math.floor(effectiveFallFt / DND35_FALLING_FEET_PER_DIE);
  if (diceCount <= 0) {
    return addMessage(
      state,
      `${name} drops ${rawFallFt} ft and lands safely without injury.`,
      MessageLogCategory.System
    );
  }

  const dmgAmount = Math.max(1, evaluateDiceExpression(`${diceCount}d6`).total);
  let nextState = addMessage(
    state,
    `${name} falls ${rawFallFt} ft and suffers ${dmgAmount} falling damage (${diceCount}d6)!`,
    MessageLogCategory.CombatHit
  );

  const fighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (fighter) {
    const existingDmg = getComponent(nextState, entityId, ComponentType.Damage) as DamageComponent | undefined;
    const instance = {
      amount: dmgAmount,
      tags: ['falling', 'bludgeoning'] as const
    };
    nextState = addComponent(nextState, entityId, {
      type: ComponentType.Damage,
      instances: existingDmg ? [...existingDmg.instances, instance] : [instance]
    });
  }

  return nextState;
}

/**
 * Validates and resolves D&D 3.5e vertical movement adjustments via Flight, Stairs/Ladders/Ramps,
 * native Climb speeds, or Climb skill checks adjacent to climbable wall faces.
 */
export function evaluateDnD35eAltitudeAdjustment(
  state: Readonly<GameState>,
  entityId: EntityId,
  _dz: number,
  targetX: number,
  targetY: number,
  targetZ: number
): { readonly allowed: boolean; readonly reason?: string | undefined } {
  const pos = getComponent(state as GameState, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) return { allowed: false };
  const fromZ = pos.z ?? 0;

  const modes = resolveDnD35eMovementModes(state as GameState, entityId);
  if (modes?.fly !== undefined && modes.fly > 0) {
    return { allowed: true };
  }

  const curDef = getTileDefAt(state, pos.x, pos.y, fromZ);
  const targetDef = getTileDefAt(state, targetX, targetY, targetZ);
  if (curDef?.verticalLink !== undefined || targetDef?.verticalLink !== undefined) {
    return { allowed: true };
  }

  const isAdjacentClimbable = CARDINAL_NEIGHBOR_OFFSETS.some(([ox, oy]) => {
    const curWall = isInMapBounds(state.map, pos.x + ox, pos.y + oy, fromZ)
      ? getTileDefAt(state, pos.x + ox, pos.y + oy, fromZ)
      : undefined;
    const tgtWall = isInMapBounds(state.map, targetX + ox, targetY + oy, targetZ)
      ? getTileDefAt(state, targetX + ox, targetY + oy, targetZ)
      : undefined;
    return curWall?.isClimbable === true || tgtWall?.isClimbable === true;
  });

  if (curDef?.isClimbable !== true && targetDef?.isClimbable !== true && !isAdjacentClimbable) {
    return { allowed: true };
  }

  if (modes?.climb !== undefined && modes.climb > 0) {
    return { allowed: true };
  }

  const dag = evaluateDnD35eEntityDAG(state as GameState, entityId);
  const climbMod = dag?.resolvedSkills['climb']?.totalModifier ?? dag?.dagResult.effectiveAbilityModifiers.str ?? 0;
  const climbDc = (targetDef?.movementCost ?? 100) >= 200 ? STEEP_CLIMB_CHECK_DC : DEFAULT_CLIMB_CHECK_DC;
  const climbRoll = rollD20('skill_check', climbMod);
  if (climbRoll.total >= climbDc) {
    return { allowed: true };
  }
  return {
    allowed: false,
    reason: `Climb check failed (${climbRoll.total} vs DC ${climbDc})!`
  };
}

/**
 * Parameters for resolving elevation and fall movement riders
 * (`cartridge:elevation-and-fall-movement-riders`).
 */
export interface ElevationAndFallMovementRiderParams {
  /** Starting Z elevation in grid units. */
  readonly fromZ: number;
  /** Ending Z elevation in grid units. */
  readonly toZ: number;
  /** Feet per Z level (default 5 ft). */
  readonly feetPerZLevel?: number;
  /** Whether the actor is executing a flying dive charge/attack. */
  readonly isDiveAttack?: boolean;
  /** Whether the weapon used in a dive is piercing/slashing or claw/talon. */
  readonly isPiercingOrSlashingOrClawWeapon?: boolean;
  /** Whether the drop was an intentional jump down rather than an accidental fall. */
  readonly isPurposefulDrop?: boolean;
  /** Total Jump check result (DC 15 converts first 10 ft to nonlethal or ignores if purposeful). */
  readonly jumpCheckTotal?: number;
  /** Total Tumble check result (DC 15 reduces effective falling distance by 10 ft). */
  readonly tumbleCheckTotal?: number;
}

/**
 * Resolved elevation and fall movement rider summary.
 */
export interface ElevationAndFallMovementRiderResult {
  readonly deltaZ: number;
  readonly fallDistanceFt: number;
  readonly effectiveLethalFallDistanceFt: number;
  readonly effectiveNonlethalFallDice6: number;
  readonly effectiveLethalFallDice6: number;
  readonly highGroundMeleeAttackBonus: number;
  readonly diveAttackDamageMultiplier: number;
}

/**
 * Resolves elevation-delta riders (high-ground +1 melee attack bonus, dive attack 2x damage,
 * and purposeful Jump/Tumble fall-distance reductions per SRD Falling & Jump/Tumble rules)
 * (`cartridge:elevation-and-fall-movement-riders`).
 *
 * @param params - Elevation and fall rider parameters.
 * @returns Resolved elevation and fall movement rider summary.
 */
export function resolveElevationAndFallMovementRiders(
  params: ElevationAndFallMovementRiderParams
): ElevationAndFallMovementRiderResult {
  const feetPerZ = params.feetPerZLevel ?? 5;
  const deltaZ = params.toZ - params.fromZ;
  const fallDistanceFt = deltaZ < 0 ? Math.abs(deltaZ) * feetPerZ : 0;

  let reducedFallFt = fallDistanceFt;
  let nonlethalDice = 0;

  if (fallDistanceFt > 0) {
    // Tumble DC 15 reduces effective fall distance by 10 ft
    if ((params.tumbleCheckTotal ?? 0) >= 15) {
      reducedFallFt = Math.max(0, reducedFallFt - 10);
    }
    // Purposeful drop with Jump DC 15 ignores first 10 ft entirely; without DC 15 converts first 10 ft to nonlethal
    if (params.isPurposefulDrop === true && reducedFallFt > 0) {
      if ((params.jumpCheckTotal ?? 0) >= 15) {
        reducedFallFt = Math.max(0, reducedFallFt - 10);
      } else {
        reducedFallFt = Math.max(0, reducedFallFt - 10);
        nonlethalDice += 1;
      }
    } else if ((params.jumpCheckTotal ?? 0) >= 15 && reducedFallFt > 0) {
      reducedFallFt = Math.max(0, reducedFallFt - 10);
      nonlethalDice += 1;
    }
  }

  const effectiveLethalFallDice6 = Math.min(20, Math.floor(reducedFallFt / 10));
  const highGroundMeleeAttackBonus = params.fromZ > params.toZ ? 1 : 0;
  const diveAttackDamageMultiplier =
    params.isDiveAttack === true && deltaZ <= -2 && params.isPiercingOrSlashingOrClawWeapon !== false ? 2 : 1;

  return {
    deltaZ,
    fallDistanceFt,
    effectiveLethalFallDistanceFt: reducedFallFt,
    effectiveNonlethalFallDice6: nonlethalDice,
    effectiveLethalFallDice6,
    highGroundMeleeAttackBonus,
    diveAttackDamageMultiplier
  };
}

/**
 * Checks whether an actor can hover in place while flying via `DND35E_RULE_KEY.FlyHoverInPlace`
 * (*Hover* feat, MM p. 304) or good/perfect maneuverability.
 *
 * @param state Current game state.
 * @param entityId Flying actor entity ID.
 * @returns `true` if the actor may halt mid-air without moving forward.
 */
export function canDnD35eActorHoverInPlace(state: GameState, entityId: EntityId): boolean {
  const modes = resolveDnD35eMovementModes(state, entityId);
  if (modes?.fly === undefined || modes.fly <= 0) return false;
  const dag = evaluateDnD35eEntityDAG(state, entityId);
  if (
    dag?.ruleOverrides?.some(
      (r) =>
        r.ruleKey === DND35E_RULE_KEY.FlyHoverInPlace &&
        r.value === true &&
        (!r.condition || matchesEntityTagCondition(r.condition, undefined, undefined, dag.selfTags))
    ) === true
  ) {
    return true;
  }
  return dag?.selfTags.includes('flight:good') === true || dag?.selfTags.includes('flight:perfect') === true;
}

/**
 * Validates and resolves a **Flyby Attack** (*MM p. 303*) split move-action-move flight sequence
 * driven declaratively by `DND35E_RULE_KEY.FlybySplitMoveStandard`.
 *
 * @param params Flight movement legs and actor state flags.
 * @returns Whether the split flying standard action is allowed and total distance flown.
 */
export function executeDnD35eFlybyAttackFlow(params: {
  readonly state: GameState;
  readonly entityId: EntityId;
  readonly preActionDistanceFt: number;
  readonly postActionDistanceFt: number;
}): {
  readonly allowed: boolean;
  readonly totalDistanceFt: number;
  readonly maxFlySpeedFt: number;
  readonly reason?: string | undefined;
} {
  const modes = resolveDnD35eMovementModes(params.state, params.entityId);
  const maxFlySpeedFt = modes?.fly ?? 0;
  if (maxFlySpeedFt <= 0) {
    return {
      allowed: false,
      totalDistanceFt: 0,
      maxFlySpeedFt: 0,
      reason: 'Flyby Attack requires an active fly speed.'
    };
  }
  const splitRes = resolveSplitMoveAttackEligibility(params.state, params.entityId, {
    modality: 'fly',
    movedBeforeFt: params.preActionDistanceFt,
    moveAfterFt: params.postActionDistanceFt,
    maxSpeedFt: maxFlySpeedFt
  });
  if (!splitRes.allowed) {
    return {
      allowed: false,
      totalDistanceFt: splitRes.totalDistanceFt,
      maxFlySpeedFt,
      reason: splitRes.reason ?? 'Requires Flyby Attack (flyby_split_move_standard rule override).'
    };
  }
  return {
    allowed: true,
    totalDistanceFt: splitRes.totalDistanceFt,
    maxFlySpeedFt
  };
}

/** Flight Wingover free 180-degree turn movement cost (`10 ft`, MM p. 304). */
const WINGOVER_TURN_MOVEMENT_COST_FT = 10;

/**
 * Evaluates whether a flying actor with *Wingover* (`fly_wingover_turn`) can perform a free
 * 180-degree turn once per round while expending `10 ft` of movement.
 */
export function resolveFlyingWingoverTurn(
  state: GameState,
  entityId: EntityId,
  usedThisRound = false
): {
  readonly allowed: boolean;
  readonly movementCostFt: number;
  readonly maxTurnDegrees: number;
  readonly reason?: string | undefined;
} {
  const modes = resolveDnD35eMovementModes(state, entityId);
  if (modes?.fly === undefined || modes.fly <= 0) {
    return { allowed: false, movementCostFt: 0, maxTurnDegrees: 0, reason: 'Wingover requires an active fly speed.' };
  }
  if (usedThisRound) {
    return {
      allowed: false,
      movementCostFt: 0,
      maxTurnDegrees: 0,
      reason: 'Wingover may only be used once per round.'
    };
  }
  const dag = evaluateDnD35eEntityDAG(state, entityId);
  const hasWingover =
    dag?.ruleOverrides?.some(
      (r) =>
        r.ruleKey === DND35E_RULE_KEY.FlyWingoverTurn &&
        r.value === true &&
        (!r.condition || matchesEntityTagCondition(r.condition, undefined, undefined, dag.selfTags))
    ) === true;
  if (!hasWingover) {
    return {
      allowed: false,
      movementCostFt: 0,
      maxTurnDegrees: 0,
      reason: 'Requires Wingover (fly_wingover_turn).'
    };
  }
  return {
    allowed: true,
    movementCostFt: WINGOVER_TURN_MOVEMENT_COST_FT,
    maxTurnDegrees: 180
  };
}
