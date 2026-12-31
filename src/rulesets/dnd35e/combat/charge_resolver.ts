import { addComponent, createEntity, getComponent, removeEntity } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { createInteractionChain } from '../../../systems/interaction_provenance.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { isHostile } from '../../../utils/faction.ts';
import {
  displaceEntityAlongVector,
  evaluateTileTraversal,
  getEntityMovementModes
} from '../../../systems/movement_displacement.ts';
import {
  computeRectNearestDelta,
  evaluateFootprintOccupancy,
  resolveMovementFootprintPlacement
} from '../../../systems/movement_footprint.ts';
import type { TileDefinition } from '../../../types/campaign/world.ts';
import {
  ComponentType,
  type DamageComponent,
  type FieldComponent,
  type FighterComponent,
  type MovementModes,
  type PositionComponent,
  type PropertyOverlayComponent,
  type ResourcePoolComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { DnD35DeferredStrikeManeuver } from '../types/dnd35e_reaction.types.ts';
import type { DnD35ChargeProfile } from '../types/system/effect_system.types.ts';
import { resolveBullRushImpact } from './bull_rush_resolver.ts';
import type { StrikeManeuverOverlay } from './strike_on_hit_effects.ts';
import { IntentType } from '../../../types/intents/intent.enum.ts';
import { isInMapBounds } from '../../../map/map_accessor.ts';
import { resolveDnD35eMeleeAttack } from '../cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import {
  computeActorTacticalLandSpeedFt,
  hydrateEntityRoundActionBudget
} from '../cartridge/action_budget_hydration.ts';
import {
  isWithinMeleeReachBand,
  measureFootprintToFootprintDistanceFt,
  resolveActorMeleeReachBand,
  resolveDnD35eActorSpatialProfile
} from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent, type DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { resolveEffectiveEntityDataWithOverlays } from '../wild_shape.ts';
import { DND35E_PSIONICS_KEY, DND35E_RULE_KEY, DND35E_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { buildAlignmentRelationalTags } from '../semantic_tags_context.ts';
import { resolvePsionicFocusRiders } from '../magic/metapsionic_resolver.ts';
import { expendPsionicFocus } from '../magic/psionic_focus.ts';
import { processDnD35eDamage } from '../cartridge/dnd35e_combat_adapter.ts';
import { CHARGE_MOVEMENT_MIN_FT } from './combat_acf_riders.ts';
import { evaluateAttackMartialCounters } from './maneuver_counter_units.ts';
import { applyConditionWithEscalation } from './maneuvers_conditions.ts';
import {
  evaluateSplitMoveAttackEligibility,
  resolveSplitMoveAttackEligibility,
  type SplitMoveAttackEligibilityResult
} from './split_move_attack.ts';

/** Standard Charge full-round speed multiplier (`2x` tactical speed, PHB p. 154). */
const CHARGE_SPEED_MULTIPLIER = 2;

/** Minimum number of grid squares moved required for a Charge (`2` squares = `10 ft`, PHB p. 154). */
const CHARGE_MIN_STEPS = 2;

/** Alternating even-diagonal grid cost in feet (`10 ft`). */
const EVEN_DIAGONAL_COST_FT = 10;

/** Condition tags/IDs that physically prevent executing a Charge action. */
const CHARGE_BLOCKING_CONDITIONS: ReadonlySet<string> = new Set([
  'prone',
  'paralyzed',
  'helpless',
  'stunned',
  'unconscious',
  'grappled',
  'panicked'
]);

/** Structured validation output produced by `validateChargeLine`. */
export interface ChargeValidationResult {
  readonly valid: boolean;
  readonly shortLabel?: string | undefined;
  readonly reason?: string | undefined;
  readonly stepDeltas: ReadonlyArray<{ readonly dx: number; readonly dy: number }>;
  readonly totalDistanceFt: number;
  readonly ignoresDifficultTerrainForCharge: boolean;
  readonly landingPos?: { readonly x: number; readonly y: number } | undefined;
  readonly reachFt?: number | undefined;
  readonly strikesAdjacent?: boolean | undefined;
}

function canChargeTraverseTile(
  tileDef: TileDefinition | undefined,
  movementModes: MovementModes | undefined,
  ignoresDifficultTerrain: boolean,
  state?: Readonly<GameState>,
  x?: number,
  y?: number
): boolean {
  const evalRes = evaluateTileTraversal(tileDef, movementModes, state, x, y);
  if (evalRes.passability === 'unimpeded') return true;
  if (evalRes.passability === 'difficult') {
    return ignoresDifficultTerrain && tileDef?.blocksCharge !== true;
  }
  return false;
}

function computeActorTacticalChargeSpeedFt(
  state: Readonly<GameState>,
  actorId: EntityId,
  movementModes: MovementModes | undefined
): number {
  const landSpeed = movementModes?.land ?? 0;
  const flySpeed = movementModes?.fly ?? 0;
  const swimSpeed = movementModes?.swim ?? 0;
  const burrowSpeed = movementModes?.burrow ?? 0;
  const climbSpeed = movementModes?.climb ?? 0;

  if (flySpeed > 0 && flySpeed >= landSpeed) {
    return computeActorTacticalLandSpeedFt(state, actorId, flySpeed);
  }
  if (landSpeed > 0) {
    return computeActorTacticalLandSpeedFt(state, actorId, landSpeed);
  }
  const bestAltSpeed = Math.max(flySpeed, swimSpeed, burrowSpeed, climbSpeed);
  if (bestAltSpeed > 0) {
    return computeActorTacticalLandSpeedFt(state, actorId, bestAltSpeed);
  }
  return computeActorTacticalLandSpeedFt(state, actorId, undefined);
}

function computeBresenhamSteps(
  startX: number,
  startY: number,
  endX: number,
  endY: number
): ReadonlyArray<{ readonly dx: number; readonly dy: number }> {
  const steps: Array<{ readonly dx: number; readonly dy: number }> = [];
  let x = startX;
  let y = startY;
  const totalDx = Math.abs(endX - startX);
  const totalDy = Math.abs(endY - startY);
  const sx = startX < endX ? 1 : -1;
  const sy = startY < endY ? 1 : -1;
  let err = totalDx - totalDy;

  const maxIter = Math.max(totalDx, totalDy) + 2;
  for (let i = 0; i < maxIter && (x !== endX || y !== endY); i++) {
    const e2 = 2 * err;
    let stepDx = 0;
    let stepDy = 0;
    if (e2 > -totalDy) {
      err -= totalDy;
      stepDx = sx;
    }
    if (e2 < totalDx) {
      err += totalDx;
      stepDy = sy;
    }
    if (stepDx === 0 && stepDy === 0) break;
    x += stepDx;
    y += stepDy;
    steps.push({ dx: stepDx, dy: stepDy });
  }
  return steps;
}

/**
 * Evaluates whether `attackerId` can legally execute an explicit Full-Round **Charge** action
 * against `defenderId`, checking Full-Round action availability, straight-line clear path (`charge_step`),
 * difficult terrain rules (or declarative `charge_ignores_difficult_terrain`), creature blockers,
 * minimum `10 ft` (`2` squares) distance, weapon reach band (`reachFt` and `strikesAdjacent`),
 * and maximum `2x` tactical speed range across all active movement modes (land, fly, swim, etc.).
 */
export function validateChargeLine(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId,
  options?: {
    readonly waypointPos?: { readonly x: number; readonly y: number } | undefined;
    readonly chargeProfileOverride?: DnD35ChargeProfile | undefined;
    readonly skipActionBudgetCheck?: boolean | undefined;
    readonly ignoreAlliedBlockers?: boolean | undefined;
  }
): ChargeValidationResult {
  const fail = (reason: string, shortLabel = 'Cannot Charge'): ChargeValidationResult => ({
    valid: false,
    shortLabel,
    reason,
    stepDeltas: [],
    totalDistanceFt: 0,
    ignoresDifficultTerrainForCharge: false
  });

  if (attackerId === defenderId) {
    return fail('Cannot Charge yourself.', 'Invalid Target');
  }

  const attackerFighter = getComponent(state, attackerId, ComponentType.Fighter) as FighterComponent | undefined;
  const defenderFighter = getComponent(state, defenderId, ComponentType.Fighter) as FighterComponent | undefined;
  const attackerPos = getComponent(state, attackerId, ComponentType.Position) as PositionComponent | undefined;
  const defenderPos = getComponent(state, defenderId, ComponentType.Position) as PositionComponent | undefined;

  if (!attackerFighter || attackerFighter.hp <= 0 || !attackerPos) {
    return fail('Attacker cannot act.');
  }
  if (!defenderFighter || defenderFighter.hp <= 0 || !defenderPos) {
    return fail('Charge requires a living target.', 'Invalid Target');
  }

  const attackerOverlay = getComponent(state, attackerId, ComponentType.PropertyOverlay) as
    PropertyOverlayComponent | undefined;
  const attackerData = resolveEffectiveEntityDataWithOverlays(getDnD35EntityData(state, attackerId), attackerOverlay);
  if (attackerData.conditions.some((c) => CHARGE_BLOCKING_CONDITIONS.has(c))) {
    return fail('Current condition prevents executing a Charge.');
  }

  const budget = attackerData.actionBudget;
  if (options?.skipActionBudgetCheck !== true && budget) {
    if (budget.standardRemaining < 1 || budget.moveRemaining < 1 || budget.distanceMovedThisRoundFt > 0) {
      return fail('Charge requires a Full-Round Action with no prior movement this round.', 'No Full-Round Action');
    }
  }

  const attackerEval = evaluateDnD35eEntityDAG(state, attackerId);
  if (attackerEval && !attackerEval.canAttack) {
    return fail('Cannot Charge while in Total Defense stance.', 'Total Defense');
  }
  if (attackerEval?.canCharge === false) {
    return fail('Current condition prevents executing a Charge.');
  }

  const profileOverride = options?.chargeProfileOverride;
  const ignoresDifficultTerrain =
    profileOverride?.ignoreDifficultTerrain === true ||
    profileOverride?.flyDuringCharge === true ||
    attackerEval?.chargeIgnoresDifficultTerrain === true ||
    (attackerEval?.selfTags.includes(DND35E_TRAIT_TAG.ChargeIgnoresDifficultTerrain) ?? false);
  const attackerProfile = resolveDnD35eActorSpatialProfile(state, attackerId, attackerPos.facing);
  const reachBand = resolveActorMeleeReachBand(state, attackerId, attackerEval, { primaryStrikeOnly: true });
  const reachFt = reachBand.maxReachFt;
  const strikesAdjacent = reachBand.strikesAdjacent;

  const atkW = Math.max(1, attackerPos.footprintWidth ?? attackerProfile.baseWidth);
  const atkH = Math.max(1, attackerPos.footprintHeight ?? attackerProfile.baseHeight);
  const defW = Math.max(1, defenderPos.footprintWidth ?? 1);
  const defH = Math.max(1, defenderPos.footprintHeight ?? 1);

  const rawMovementModes = getEntityMovementModes(state, attackerId) ?? attackerData.movementModes;
  const fallbackLandSpeed = computeActorTacticalLandSpeedFt(state, attackerId, rawMovementModes?.land);
  const movementModes: MovementModes | undefined =
    profileOverride?.flyDuringCharge === true
      ? {
          ...(rawMovementModes ?? {}),
          land: rawMovementModes?.land ?? fallbackLandSpeed,
          fly: Math.max(rawMovementModes?.fly ?? 0, fallbackLandSpeed)
        }
      : rawMovementModes;
  const attackerZ = attackerPos.z ?? 0;
  const defenderZ = defenderPos.z ?? 0;
  if (attackerZ !== defenderZ && (movementModes?.fly === undefined || movementModes.fly <= 0)) {
    return fail('Cannot Charge across elevation tiers without flight.', 'Path Blocked');
  }

  const hStartDistFt = measureFootprintToFootprintDistanceFt(
    attackerPos.x,
    attackerPos.y,
    atkW,
    atkH,
    defenderPos.x,
    defenderPos.y,
    defW,
    defH
  );
  const feetPerZ = state.campaign.rules.map.feetPerZLevel ?? FEET_PER_GRID_SQUARE;
  const startDistFt = Math.max(hStartDistFt, Math.abs(attackerZ - defenderZ) * feetPerZ);
  if (startDistFt <= reachFt) {
    return fail('Too close to Charge; requires moving at least 10 ft in a straight line.', 'Too Close');
  }

  const tacticalSpeedFt = computeActorTacticalChargeSpeedFt(state, attackerId, movementModes);
  const maxChargeDistanceFt = tacticalSpeedFt * CHARGE_SPEED_MULTIPLIER;

  const nearestDelta = computeRectNearestDelta(
    attackerPos.x,
    attackerPos.y,
    atkW,
    atkH,
    defenderPos.x,
    defenderPos.y,
    defW,
    defH
  );
  let rawSteps: ReadonlyArray<{ readonly dx: number; readonly dy: number }>;
  if (options?.waypointPos) {
    const wp = options.waypointPos;
    const chargeRider = resolvePsionicFocusRiders(
      attackerData,
      getDnD35SystemContent(state.campaign),
      'on_charge',
      attackerData.armedPsionicFocusRiderFeatIds ?? attackerData.feats
    );
    const poolComp = getComponent(state, attackerId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
    const focusCur = poolComp?.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.current ?? 0;
    if (!chargeRider.allowChargeTurn || chargeRider.totalFocusCost <= 0) {
      return fail('Making a turn during a Charge requires Psionic Charge.', 'Turn Blocked');
    }
    if (focusCur < chargeRider.totalFocusCost) {
      return fail('Psionic Charge requires expending Psionic Focus.', 'No Focus');
    }
    const leg2Delta = computeRectNearestDelta(wp.x, wp.y, atkW, atkH, defenderPos.x, defenderPos.y, defW, defH);
    rawSteps = [
      ...computeBresenhamSteps(attackerPos.x, attackerPos.y, wp.x, wp.y),
      ...computeBresenhamSteps(wp.x, wp.y, wp.x + leg2Delta.dx, wp.y + leg2Delta.dy)
    ];
  } else {
    rawSteps = computeBresenhamSteps(
      attackerPos.x,
      attackerPos.y,
      attackerPos.x + nearestDelta.dx,
      attackerPos.y + nearestDelta.dy
    );
  }

  const validSteps: Array<{ readonly dx: number; readonly dy: number }> = [];
  let simPos: PositionComponent = attackerPos;
  let totalDistanceFt = 0;
  let diagonalCount = 0;

  for (const step of rawSteps) {
    const nextX = simPos.x + step.dx;
    const nextY = simPos.y + step.dy;
    if (!isInMapBounds(state.map, nextX, nextY)) {
      return fail('Charge path leaves the map.', 'Path Blocked');
    }

    const placement = resolveMovementFootprintPlacement({
      state,
      entityId: attackerId,
      fromPos: simPos,
      dx: step.dx,
      dy: step.dy,
      canTraverse: (tileDef, tx, ty) =>
        canChargeTraverseTile(tileDef, movementModes, ignoresDifficultTerrain, state, tx, ty)
    });
    if (!placement.valid) {
      return fail('Charge line is blocked by an obstacle or difficult terrain.', 'Path Blocked');
    }
    if (placement.isSqueezing) {
      return fail('Cannot Charge while squeezing through a narrow space.', 'Path Blocked');
    }

    const occupancy = evaluateFootprintOccupancy({
      state,
      moverId: attackerId,
      moverPos: simPos,
      targetX: placement.anchorX,
      targetY: placement.anchorY,
      targetW: placement.width,
      targetH: placement.height
    });
    if (occupancy.blocked) {
      const onlyAlliedBlockers =
        options?.ignoreAlliedBlockers === true &&
        occupancy.meleeTargetId === undefined &&
        (occupancy.solidBlockerId === undefined || !isHostile(state, attackerId, occupancy.solidBlockerId));
      if (!onlyAlliedBlockers) {
        return fail('Charge line is obstructed by another creature.', 'Path Blocked');
      }
    }

    const isDiag = step.dx !== 0 && step.dy !== 0;
    const stepCostFt = isDiag && diagonalCount % 2 === 1 ? EVEN_DIAGONAL_COST_FT : FEET_PER_GRID_SQUARE;
    if (isDiag) diagonalCount += 1;
    totalDistanceFt += stepCostFt;
    validSteps.push(step);

    simPos = {
      ...simPos,
      x: placement.anchorX,
      y: placement.anchorY,
      footprintWidth: placement.width,
      footprintHeight: placement.height,
      ...(placement.facing !== undefined ? { facing: placement.facing } : {})
    };

    const currentDistFt = measureFootprintToFootprintDistanceFt(
      simPos.x,
      simPos.y,
      placement.width,
      placement.height,
      defenderPos.x,
      defenderPos.y,
      defW,
      defH
    );
    if (isWithinMeleeReachBand(currentDistFt, reachBand)) {
      break;
    }
  }

  const endDistFt = measureFootprintToFootprintDistanceFt(
    simPos.x,
    simPos.y,
    simPos.footprintWidth ?? atkW,
    simPos.footprintHeight ?? atkH,
    defenderPos.x,
    defenderPos.y,
    defW,
    defH
  );
  if (!isWithinMeleeReachBand(endDistFt, reachBand)) {
    return fail('Charge target cannot be reached along a clear straight line.', 'Path Blocked');
  }
  if (validSteps.length < CHARGE_MIN_STEPS || totalDistanceFt < CHARGE_MOVEMENT_MIN_FT) {
    return fail('Charge requires moving at least 10 ft (2 squares) in a straight line.', 'Too Close');
  }
  if (totalDistanceFt > maxChargeDistanceFt) {
    return fail(
      `Charge distance (${totalDistanceFt} ft) exceeds 2x tactical speed (${maxChargeDistanceFt} ft).`,
      'Out of Range'
    );
  }

  return {
    valid: true,
    stepDeltas: validSteps,
    totalDistanceFt,
    ignoresDifficultTerrainForCharge: ignoresDifficultTerrain,
    landingPos: { x: simPos.x, y: simPos.y },
    reachFt,
    strikesAdjacent
  };
}

/**
 * Initiates interactive two-step targeting mode (`verb: 'charge'`) up to `2x` tactical speed range.
 */
export function initiateDnD35eChargeTargeting(
  state: GameState,
  actorId: EntityId
): { readonly state: GameState; readonly success: boolean } {
  const pos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) return { state, success: false };

  const dndData = getDnD35EntityData(state, actorId);
  const budget = dndData.actionBudget;
  if (budget && (budget.standardRemaining < 1 || budget.moveRemaining < 1 || budget.distanceMovedThisRoundFt > 0)) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'No Full-Round Action',
        logMessage: 'Charge requires a Full-Round Action with no prior movement this round.'
      }),
      success: false
    };
  }

  const movementModes = getEntityMovementModes(state, actorId) ?? dndData.movementModes;
  const tacticalSpeedFt = computeActorTacticalChargeSpeedFt(state, actorId, movementModes);
  const maxRangeTiles = Math.floor((tacticalSpeedFt * CHARGE_SPEED_MULTIPLIER) / FEET_PER_GRID_SQUARE) + 1;
  const targetingMode = {
    active: true,
    x: pos.x,
    y: pos.y,
    maxRangeTiles,
    context: { verb: 'charge' }
  };

  return {
    state: addMessage(
      { ...state, targetingMode },
      `Charge active (range up to ${tacticalSpeedFt * CHARGE_SPEED_MULTIPLIER} ft). Select target creature and confirm.`,
      MessageLogCategory.System
    ),
    success: true
  };
}

function consumeFullRoundChargeBudget(state: GameState, actorId: EntityId, actualDistanceMovedFt: number): GameState {
  const dndData = getDnD35EntityData(state, actorId);
  if (!dndData.actionBudget) return state;
  return setDnD35EntityData(state, actorId, {
    ...dndData,
    actionBudget: {
      ...dndData.actionBudget,
      standardRemaining: 0,
      moveRemaining: 0,
      movementRemainingFt: 0,
      distanceMovedThisRoundFt: dndData.actionBudget.distanceMovedThisRoundFt + actualDistanceMovedFt,
      fiveFootStepAvailable: false,
      canMoveFurtherThisRound: false,
      hasActedThisRound: true
    }
  });
}

function computeActualChargeDistanceMovedFt(
  executedSteps: ReadonlyArray<{ readonly dx: number; readonly dy: number }>
): number {
  let distanceFt = 0;
  let diagonalCount = 0;
  for (const step of executedSteps) {
    const isDiag = step.dx !== 0 && step.dy !== 0;
    const stepCostFt = isDiag && diagonalCount % 2 === 1 ? EVEN_DIAGONAL_COST_FT : FEET_PER_GRID_SQUARE;
    if (isDiag) diagonalCount += 1;
    distanceFt += stepCostFt;
  }
  return distanceFt;
}

/**
 * Executes an explicit Full-Round **Charge** action (`PHB p. 154`) symmetrically for any actor:
 * 1. Validates straight-line Charge geometry, terrain, blockers, reach band, and Full-Round budget.
 * 2. Applies the `'charging'` condition (`-2 AC` until the start of the charger's next turn) immediately
 *    before displacement so Attacks of Opportunity during the charge movement observe the `-2 AC` penalty.
 * 3. Displaces the charger step-by-step via `displaceEntityAlongVector(..., { mode: 'charge_step', provokesAoO: true })`.
 * 4. Records actual `distanceMovedThisRoundFt` and consumes the actor's Full-Round action budget.
 * 5. Resolves melee strike(s) with `isChargeAttack: true` (`+2` charge attack bonus, single strike unless `Pounce`).
 */
export function executeDnD35eChargeAction(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId,
  options?: {
    readonly waypointPos?: { readonly x: number; readonly y: number } | undefined;
    readonly chargeProfileOverride?: DnD35ChargeProfile | undefined;
    readonly skipChargeMovementOnReplay?: boolean | undefined;
    readonly skipActionBudgetCheck?: boolean | undefined;
    readonly skipOffTurnReactions?: boolean | undefined;
    readonly strikeOverlay?: StrikeManeuverOverlay | undefined;
    readonly attackRoutineMode?:
      | 'single'
      | 'dual_weapon'
      | 'full_attack'
      | 'double_full_attack'
      | 'two_highest_bab'
      | 'iterative_avalanche'
      | undefined;
    readonly defenseAcFloor?: number | undefined;
    readonly extraDefenderAcBonus?: number | undefined;
    readonly incomingDamageMultiplier?: number | undefined;
    readonly forcedAttackRoll?: number | undefined;
    readonly forcedDamageRolls?: ReadonlyArray<number> | undefined;
    readonly deferredStrikeManeuver?: DnD35DeferredStrikeManeuver | undefined;
    readonly ignoreAlliedBlockers?: boolean | undefined;
    readonly isCoordinatedAllyFollowup?: boolean | undefined;
  }
): { readonly state: GameState; readonly success: boolean; readonly deferred?: boolean | undefined } {
  const skipMove = options?.skipChargeMovementOnReplay === true;
  const profileOverride = options?.chargeProfileOverride;
  const coordCfg = options?.isCoordinatedAllyFollowup ? undefined : profileOverride?.coordinatedAlliesCharge;
  const ignoreAlliedBlockers = options?.ignoreAlliedBlockers === true || coordCfg !== undefined;
  const validation = skipMove
    ? {
        valid: true,
        stepDeltas: [] as ReadonlyArray<{ readonly dx: number; readonly dy: number }>,
        totalDistanceFt: CHARGE_MOVEMENT_MIN_FT,
        ignoresDifficultTerrainForCharge: profileOverride?.ignoreDifficultTerrain === true
      }
    : validateChargeLine(state, attackerId, defenderId, {
        ...options,
        ...(ignoreAlliedBlockers ? { ignoreAlliedBlockers: true } : {})
      });
  if (!validation.valid) {
    return {
      state: reportActorActionBlocked(state, attackerId, {
        headText: validation.shortLabel ?? 'Cannot Charge',
        logMessage: `[Charge] ${validation.reason ?? 'Cannot Charge target.'}`,
        logCategory: MessageLogCategory.CombatMiss
      }),
      success: false
    };
  }

  const coordinatedAllies: EntityId[] = [];
  if (coordCfg !== undefined) {
    const atkPosForCoord = getComponent(state, attackerId, ComponentType.Position) as PositionComponent | undefined;
    if (atkPosForCoord) {
      const aW = Math.max(1, atkPosForCoord.footprintWidth ?? 1);
      const aH = Math.max(1, atkPosForCoord.footprintHeight ?? 1);
      for (const candId of state.entities) {
        if (candId === attackerId || candId === defenderId) continue;
        if (getComponent(state, candId, ComponentType.Death) !== undefined) continue;
        if (isHostile(state, attackerId, candId)) continue;
        const candFighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
        const candPos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
        if (!candFighter || candFighter.hp <= 0 || !candPos) continue;
        const candDnd = getDnD35EntityData(state, candId);
        if (candDnd.conditions.some((c) => CHARGE_BLOCKING_CONDITIONS.has(c))) continue;
        const candBudget = candDnd.actionBudget ?? hydrateEntityRoundActionBudget(state, candId);
        if (candBudget.swiftRemaining < 1 || candBudget.immediateUsedOffTurn) continue;
        const distFt = measureFootprintToFootprintDistanceFt(
          atkPosForCoord.x,
          atkPosForCoord.y,
          aW,
          aH,
          candPos.x,
          candPos.y,
          Math.max(1, candPos.footprintWidth ?? 1),
          Math.max(1, candPos.footprintHeight ?? 1)
        );
        if (distFt > coordCfg.allyRadiusFt) continue;
        coordinatedAllies.push(candId);
      }
    }
  }
  const totalCoordinatedChargers = 1 + coordinatedAllies.length;
  const coordinatedAttackBonus = coordCfg !== undefined ? coordCfg.bonusAttackPerCharger * totalCoordinatedChargers : 0;

  const chargeChain = createInteractionChain(attackerId, {
    kind: 'action',
    actionId: 'charge',
    actorId: attackerId
  });

  // Apply 'charging' condition (-2 AC) immediately before displacement so AoOs observe the penalty (P3.2),
  // unless profileOverride explicitly sets acPenalty === 0 (e.g. Bounding Assault).
  const preDnd = getDnD35EntityData(state, attackerId);
  let focusPreState = state;
  if (options?.waypointPos) {
    const cRider = resolvePsionicFocusRiders(
      preDnd,
      getDnD35SystemContent(state.campaign),
      'on_charge',
      preDnd.armedPsionicFocusRiderFeatIds ?? preDnd.feats
    );
    const exp = expendPsionicFocus(focusPreState, attackerId, Math.max(1, cRider.totalFocusCost));
    if (!exp.success) {
      return { state: focusPreState, success: false };
    }
    focusPreState = exp.state;
  }
  const preChargeState =
    profileOverride?.acPenalty === 0
      ? applyStatusEffect(focusPreState, attackerId, 'charge_no_ac_penalty', 1, attackerId, undefined, {
          displayName: 'Charging (No AC Penalty)',
          polarity: 'buff',
          grantedTags: ['stance:charge', 'condition:charging'],
          replaceExisting: true
        })
      : setDnD35EntityData(focusPreState, attackerId, {
          ...getDnD35EntityData(focusPreState, attackerId),
          conditions: applyConditionWithEscalation(preDnd.conditions, 'charging')
        });

  const dispRes = skipMove
    ? { state: preChargeState, stepsMoved: CHARGE_MIN_STEPS, moved: true }
    : displaceEntityAlongVector({
        state: preChargeState,
        entityId: attackerId,
        maxSteps: validation.stepDeltas.length,
        stepDeltas: validation.stepDeltas,
        context: {
          mode: 'charge_step',
          isForced: false,
          provokesAoO:
            profileOverride?.noAoO === true ||
            (profileOverride?.bullRushOnly === true && profileOverride?.bullRushNoAoo === true)
              ? false
              : true,
          sourceEntityId: attackerId,
          ignoresDifficultTerrainForCharge:
            validation.ignoresDifficultTerrainForCharge ||
            profileOverride?.ignoreDifficultTerrain === true ||
            profileOverride?.flyDuringCharge === true,
          interaction: chargeChain
        }
      });

  const executedSteps = skipMove ? [] : validation.stepDeltas.slice(0, dispRes.stepsMoved);
  const actualDistanceMovedFt = skipMove ? CHARGE_MOVEMENT_MIN_FT : computeActualChargeDistanceMovedFt(executedSteps);
  let nextState =
    options?.skipActionBudgetCheck === true
      ? dispRes.state
      : consumeFullRoundChargeBudget(dispRes.state, attackerId, actualDistanceMovedFt);

  const trailCfg = profileOverride?.spawnTrailField;
  if (trailCfg !== undefined && executedSteps.length > 0) {
    const startPos = getComponent(state, attackerId, ComponentType.Position) as PositionComponent | undefined;
    if (startPos) {
      for (const eid of [...nextState.entities]) {
        const fc = getComponent(nextState, eid, ComponentType.Field) as FieldComponent | undefined;
        if (fc && fc.fieldType === trailCfg.fieldId && fc.sourceEntityId === attackerId) {
          nextState = removeEntity(nextState, eid);
        }
      }
      let tx = startPos.x;
      let ty = startPos.y;
      const tz = startPos.z ?? 0;
      const trailPositions: Array<{ readonly x: number; readonly y: number }> = [{ x: tx, y: ty }];
      for (const step of executedSteps) {
        tx += step.dx;
        ty += step.dy;
        trailPositions.push({ x: tx, y: ty });
      }
      for (const tp of trailPositions) {
        const [createdState, fieldId] = createEntity(nextState);
        nextState = addComponent(createdState, fieldId, {
          type: ComponentType.Position,
          x: tp.x,
          y: tp.y,
          ...(tz !== 0 ? { z: tz } : {})
        });
        const fieldComp: FieldComponent = {
          type: ComponentType.Field,
          fieldType: trailCfg.fieldId,
          intensity: 1,
          duration: trailCfg.durationRounds,
          radiusFt: 0,
          sourceEntityId: attackerId,
          hazardDamage: {
            dice: trailCfg.inSquareDamageDice,
            damageType: trailCfg.damageType,
            triggerOn: ['enter', 'turn_start']
          },
          interaction: chargeChain
        };
        nextState = addComponent(nextState, fieldId, fieldComp);
      }
    }
  }

  const postAtkFighter = getComponent(nextState, attackerId, ComponentType.Fighter) as FighterComponent | undefined;
  const postAtkPos = getComponent(nextState, attackerId, ComponentType.Position) as PositionComponent | undefined;
  const postDefFighter = getComponent(nextState, defenderId, ComponentType.Fighter) as FighterComponent | undefined;
  const postDefPos = getComponent(nextState, defenderId, ComponentType.Position) as PositionComponent | undefined;

  if (
    !postAtkFighter ||
    postAtkFighter.hp <= 0 ||
    !postAtkPos ||
    !postDefFighter ||
    postDefFighter.hp <= 0 ||
    !postDefPos
  ) {
    return { state: nextState, success: dispRes.moved };
  }

  const postDnd = getDnD35EntityData(nextState, attackerId);
  if (postDnd.conditions.some((c) => CHARGE_BLOCKING_CONDITIONS.has(c))) {
    nextState = addMessage(
      nextState,
      '[Charge] Movement was interrupted before reaching melee range!',
      MessageLogCategory.CombatMiss
    );
    return { state: nextState, success: true };
  }

  const postProfile = resolveDnD35eActorSpatialProfile(nextState, attackerId, postAtkPos.facing);
  const postReachBand = resolveActorMeleeReachBand(nextState, attackerId, undefined, { primaryStrikeOnly: true });
  const postDistFt = measureFootprintToFootprintDistanceFt(
    postAtkPos.x,
    postAtkPos.y,
    postAtkPos.footprintWidth ?? postProfile.baseWidth,
    postAtkPos.footprintHeight ?? postProfile.baseHeight,
    postDefPos.x,
    postDefPos.y,
    postDefPos.footprintWidth ?? 1,
    postDefPos.footprintHeight ?? 1
  );
  if (
    !isWithinMeleeReachBand(postDistFt, postReachBand) ||
    (!skipMove && (dispRes.stepsMoved < CHARGE_MIN_STEPS || actualDistanceMovedFt < CHARGE_MOVEMENT_MIN_FT))
  ) {
    nextState = addMessage(
      nextState,
      '[Charge] Movement was interrupted before reaching melee range!',
      MessageLogCategory.CombatMiss
    );
    return { state: nextState, success: true };
  }

  const chargeSysContent = getDnD35SystemContent(nextState.campaign);
  const availableChargeProfiles = [
    ...collectActorChargeProfiles(postDnd, chargeSysContent),
    ...(profileOverride ? [{ ...profileOverride, profileId: profileOverride.id }] : [])
  ];
  const activeChargeProfile = resolveActorChargeBonusProfile({
    ...(profileOverride?.id !== undefined ? { requestedProfileId: profileOverride.id } : {}),
    availableProfiles: availableChargeProfiles,
    isFirstRoundOfCombat: (nextState.globalTurn ?? 1) <= 1
  });
  const grantsFullAttack = activeChargeProfile.grantsFullAttack || profileOverride?.grantsFullAttack === true;

  const atkName = resolveEntityDisplayName(nextState, attackerId, 'Attacker');
  const defName = resolveEntityDisplayName(nextState, defenderId, 'Target');
  const fullAtkTag = grantsFullAttack ? ', Full Attack' : '';
  nextState = addMessage(
    nextState,
    `[Charge] ${atkName} charges ${actualDistanceMovedFt} ft into ${defName} (+${activeChargeProfile.attackBonus} attack, ${activeChargeProfile.acPenalty} AC until next turn${fullAtkTag})!`,
    MessageLogCategory.CombatHit
  );

  if (profileOverride?.bullRushOnly === true) {
    const bullRushRes = resolveBullRushImpact(nextState, {
      attackerId,
      defenderId,
      isCharge: true,
      ...(profileOverride.bullRushNoAoo === true ? { hasImprovedBullRush: true } : {})
    });
    nextState = bullRushRes.state;
    if (bullRushRes.success && profileOverride.bullRushDamageDice !== undefined) {
      const atkEvalForBr = evaluateDnD35eEntityDAG(nextState, attackerId);
      const strMod = atkEvalForBr?.dagResult.effectiveAbilityModifiers.str ?? 0;
      const rolled = evaluateDiceExpression(profileOverride.bullRushDamageDice).total;
      const brDmg = Math.max(1, rolled + Math.floor(strMod * (profileOverride.bullRushDamageStrMult ?? 1)));
      const existingDmg = getComponent(nextState, defenderId, ComponentType.Damage) as DamageComponent | undefined;
      nextState = addComponent(nextState, defenderId, {
        type: ComponentType.Damage,
        instances: [
          ...(existingDmg?.instances ?? []),
          {
            amount: brDmg,
            sourceEntityId: attackerId,
            tags: ['melee', 'physical', 'bludgeoning', 'bull_rush', 'maneuver']
          }
        ]
      });
      nextState = addMessage(
        nextState,
        `[${profileOverride.name}] ${atkName} slams ${defName} for ${brDmg} bludgeoning damage (${profileOverride.bullRushDamageDice})!`,
        MessageLogCategory.CombatHit
      );
      nextState = processDnD35eDamage(nextState);
    }
    return { state: nextState, success: true };
  }

  let conditionalAttackBonus = 0;
  let conditionalExtraDice: string | undefined;
  if (profileOverride?.conditionalTargetBonuses?.length) {
    const atkEvalCond = evaluateDnD35eEntityDAG(nextState, attackerId);
    const defEvalCond = evaluateDnD35eEntityDAG(nextState, defenderId);
    const defDndCond = getDnD35EntityData(nextState, defenderId);
    const relTags = buildAlignmentRelationalTags(postDnd, defDndCond);
    const targetTagsWithRel = Array.from(new Set([...(defEvalCond?.selfTags ?? []), ...relTags]));
    for (const condBonus of profileOverride.conditionalTargetBonuses) {
      if (
        matchesEntityTagCondition(condBonus.targetCondition, targetTagsWithRel, ['charge'], atkEvalCond?.selfTags ?? [])
      ) {
        conditionalAttackBonus += condBonus.attackBonus;
        if (condBonus.extraDamageDice) {
          conditionalExtraDice = conditionalExtraDice
            ? `${conditionalExtraDice}+${condBonus.extraDamageDice}`
            : condBonus.extraDamageDice;
        }
      }
    }
  }

  let chargeExtraDefenderAcBonus = options?.extraDefenderAcBonus;
  let chargeDefenseAcFloor = options?.defenseAcFloor;
  let chargeCounterAttackBonus = 0;
  if (options?.skipOffTurnReactions !== true) {
    const chargeCounterRes = evaluateAttackMartialCounters({
      state: nextState,
      defenderId,
      attackerId,
      triggerWindow: 'on_enemy_charge_attack',
      allowAutoPausePrompt: false
    });
    nextState = chargeCounterRes.state;
    if (chargeCounterRes.triggered) {
      if (chargeCounterRes.defenseAcFloor !== undefined) {
        chargeDefenseAcFloor =
          chargeDefenseAcFloor !== undefined
            ? Math.max(chargeDefenseAcFloor, chargeCounterRes.defenseAcFloor)
            : chargeCounterRes.defenseAcFloor;
      }
      if (chargeCounterRes.allyAcBonus !== undefined) {
        chargeExtraDefenderAcBonus = (chargeExtraDefenderAcBonus ?? 0) + chargeCounterRes.allyAcBonus;
      }
      if (chargeCounterRes.attackerAttackBonus !== undefined) {
        chargeCounterAttackBonus += chargeCounterRes.attackerAttackBonus;
      }
      if (chargeCounterRes.attackNegated || chargeCounterRes.defenderTeleportedOutOfReach) {
        return { state: nextState, success: true };
      }
    }
  }

  const preDefHp = postDefFighter.hp;
  const preDefDamageCount =
    (getComponent(nextState, defenderId, ComponentType.Damage) as DamageComponent | undefined)?.instances.length ?? 0;
  const chargeAttackBonusDelta =
    activeChargeProfile.attackBonus -
    DEFAULT_CHARGE_ATTACK_BONUS +
    coordinatedAttackBonus +
    chargeCounterAttackBonus +
    conditionalAttackBonus;
  const chargeFlatDamageBonus = profileOverride?.damageBonus ?? 0;
  const baseChargeBonusDice =
    activeChargeProfile.bonusDamageDice !== undefined && conditionalExtraDice !== undefined
      ? `${activeChargeProfile.bonusDamageDice}+${conditionalExtraDice}`
      : (activeChargeProfile.bonusDamageDice ?? conditionalExtraDice);
  const hasChargeOverlayDelta =
    chargeAttackBonusDelta !== 0 ||
    chargeFlatDamageBonus !== 0 ||
    activeChargeProfile.damageMultiplier !== DEFAULT_CHARGE_DAMAGE_MULTIPLIER ||
    baseChargeBonusDice !== undefined;
  const combinedExtraDamageDice =
    options?.strikeOverlay?.extraDamageDice !== undefined && baseChargeBonusDice !== undefined
      ? `${options.strikeOverlay.extraDamageDice}+${baseChargeBonusDice}`
      : (options?.strikeOverlay?.extraDamageDice ?? baseChargeBonusDice);
  const effectiveStrikeOverlay: StrikeManeuverOverlay | undefined =
    options?.strikeOverlay !== undefined
      ? {
          ...options.strikeOverlay,
          ...(chargeAttackBonusDelta !== 0
            ? { attackBonusOffset: (options.strikeOverlay.attackBonusOffset ?? 0) + chargeAttackBonusDelta }
            : {}),
          ...(chargeFlatDamageBonus !== 0
            ? { extraFlatDamage: (options.strikeOverlay.extraFlatDamage ?? 0) + chargeFlatDamageBonus }
            : {}),
          ...(activeChargeProfile.damageMultiplier !== DEFAULT_CHARGE_DAMAGE_MULTIPLIER
            ? {
                damageMultiplier: (options.strikeOverlay.damageMultiplier ?? 1) * activeChargeProfile.damageMultiplier
              }
            : {}),
          ...(combinedExtraDamageDice !== undefined ? { extraDamageDice: combinedExtraDamageDice } : {})
        }
      : hasChargeOverlayDelta
        ? {
            maneuverId: activeChargeProfile.profileId,
            maneuverName: 'Charge',
            initiatorLevel: 1,
            ...(chargeAttackBonusDelta !== 0 ? { attackBonusOffset: chargeAttackBonusDelta } : {}),
            ...(chargeFlatDamageBonus !== 0 ? { extraFlatDamage: chargeFlatDamageBonus } : {}),
            ...(activeChargeProfile.damageMultiplier !== DEFAULT_CHARGE_DAMAGE_MULTIPLIER
              ? { damageMultiplier: activeChargeProfile.damageMultiplier }
              : {}),
            ...(activeChargeProfile.bonusDamageDice !== undefined
              ? { extraDamageDice: activeChargeProfile.bonusDamageDice }
              : {})
          }
        : undefined;
  const meleeRes = resolveDnD35eMeleeAttack(
    nextState,
    {
      type: IntentType.MeleeAttack,
      entityId: attackerId,
      defenderId,
      interaction: chargeChain
    },
    {
      isChargeAttack: true,
      interaction: chargeChain,
      skipActionBudgetCheck: true,
      ...(grantsFullAttack ? { allowFullAttackOnCharge: true } : {}),
      ...(options?.attackRoutineMode !== undefined ? { attackRoutineMode: options.attackRoutineMode } : {}),
      ...(options?.skipOffTurnReactions === true ? { skipOffTurnReactions: true } : {}),
      ...(chargeDefenseAcFloor !== undefined ? { defenseAcFloor: chargeDefenseAcFloor } : {}),
      ...(chargeExtraDefenderAcBonus !== undefined ? { extraDefenderAcBonus: chargeExtraDefenderAcBonus } : {}),
      ...(options?.incomingDamageMultiplier !== undefined
        ? { incomingDamageMultiplier: options.incomingDamageMultiplier }
        : {}),
      ...(effectiveStrikeOverlay !== undefined ? { strikeOverlay: effectiveStrikeOverlay } : {}),
      ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {}),
      ...(options?.forcedDamageRolls !== undefined ? { forcedDamageRolls: options.forcedDamageRolls } : {}),
      ...(options?.deferredStrikeManeuver !== undefined
        ? { deferredStrikeManeuver: { ...options.deferredStrikeManeuver, skipChargeMovementOnReplay: true } }
        : {})
    }
  );
  nextState = meleeRes.state;
  if (meleeRes.deferred === true) {
    return { state: nextState, success: true, deferred: true };
  }

  const initiatorDefAfter = getComponent(nextState, defenderId, ComponentType.Fighter) as FighterComponent | undefined;
  const initiatorDefDamageCount =
    (getComponent(nextState, defenderId, ComponentType.Damage) as DamageComponent | undefined)?.instances.length ?? 0;
  const initiatorHit =
    (initiatorDefAfter !== undefined && initiatorDefAfter.hp < preDefHp) || initiatorDefDamageCount > preDefDamageCount;

  if (profileOverride?.bullRushOnHit === true && meleeRes.success) {
    if (initiatorDefAfter && initiatorDefAfter.hp > 0 && initiatorHit) {
      nextState = resolveBullRushImpact(nextState, { attackerId, defenderId, isCharge: true }).state;
    }
  }

  if (coordCfg !== undefined && coordinatedAllies.length > 0) {
    let anyAllyHit = false;
    for (const allyId of coordinatedAllies) {
      const liveDef = getComponent(nextState, defenderId, ComponentType.Fighter) as FighterComponent | undefined;
      if (!liveDef || liveDef.hp <= 0) break;
      const allyValidation = validateChargeLine(nextState, allyId, defenderId, {
        skipActionBudgetCheck: true,
        ignoreAlliedBlockers: true,
        chargeProfileOverride: {
          ...profileOverride!,
          damageBonus: coordCfg.allyBonusDamage,
          noAoO: coordCfg.alliesNoAoO
        }
      });
      if (!allyValidation.valid) continue;
      const allyDnd = getDnD35EntityData(nextState, allyId);
      const allyBudget = allyDnd.actionBudget ?? hydrateEntityRoundActionBudget(nextState, allyId);
      nextState = setDnD35EntityData(nextState, allyId, {
        ...allyDnd,
        actionBudget: {
          ...allyBudget,
          swiftRemaining: Math.max(0, allyBudget.swiftRemaining - 1),
          immediateUsedOffTurn: true,
          hasActedThisRound: true
        }
      });
      const allyPreHp = liveDef.hp;
      const allyPreDmgCount =
        (getComponent(nextState, defenderId, ComponentType.Damage) as DamageComponent | undefined)?.instances.length ??
        0;
      const allyChargeRes = executeDnD35eChargeAction(nextState, allyId, defenderId, {
        skipActionBudgetCheck: true,
        skipOffTurnReactions: true,
        ignoreAlliedBlockers: true,
        isCoordinatedAllyFollowup: true,
        ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {}),
        chargeProfileOverride: {
          ...profileOverride!,
          attackBonus: DEFAULT_CHARGE_ATTACK_BONUS + coordinatedAttackBonus,
          damageBonus: coordCfg.allyBonusDamage,
          noAoO: coordCfg.alliesNoAoO
        }
      });
      nextState = allyChargeRes.state;
      const allyPostDef = getComponent(nextState, defenderId, ComponentType.Fighter) as FighterComponent | undefined;
      const allyPostDmgCount =
        (getComponent(nextState, defenderId, ComponentType.Damage) as DamageComponent | undefined)?.instances.length ??
        0;
      if ((allyPostDef !== undefined && allyPostDef.hp < allyPreHp) || allyPostDmgCount > allyPreDmgCount) {
        anyAllyHit = true;
      }
    }
    if (initiatorHit && anyAllyHit) {
      const defDnd = getDnD35EntityData(nextState, defenderId);
      nextState = setDnD35EntityData(nextState, defenderId, {
        ...defDnd,
        conditions: applyConditionWithEscalation(defDnd.conditions, 'stunned')
      });
      nextState = applyStatusEffect(
        nextState,
        defenderId,
        'coordinated_charge_stun',
        coordCfg.dualHitStunRounds,
        attackerId,
        undefined,
        {
          displayName: 'Stunned (Coordinated Charge)',
          polarity: 'debuff',
          linkedConditionId: 'stunned',
          replaceExisting: true
        }
      );
      const defNameStun = resolveEntityDisplayName(nextState, defenderId, 'Target');
      nextState = addMessage(
        nextState,
        `[Coordinated Charge] ${defNameStun} is stunned for ${coordCfg.dualHitStunRounds} round(s) (no save)!`,
        MessageLogCategory.CombatHit
      );
    }
  }

  return {
    state: nextState,
    success: true
  };
}

/**
 * Collects declarative `chargeProfile` definitions attached directly to an actor's feats
 * or their `effectBundle`s (e.g., *Dire Charge*).
 */
export function collectActorChargeProfiles(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | null | undefined
): ReadonlyArray<{
  readonly profileId: string;
  readonly attackBonus: number;
  readonly acPenalty: number;
  readonly damageMultiplier?: number | undefined;
  readonly bonusDamageDice?: string | undefined;
  readonly maxPathTurns?: number | undefined;
  readonly minTurnDistanceFt?: number | undefined;
  readonly grantsFullAttackOnFirstRound?: boolean | undefined;
}> {
  if (!sysContent?.feats) return [];
  const profiles: Array<{
    readonly profileId: string;
    readonly attackBonus: number;
    readonly acPenalty: number;
    readonly damageMultiplier?: number | undefined;
    readonly bonusDamageDice?: string | undefined;
    readonly maxPathTurns?: number | undefined;
    readonly minTurnDistanceFt?: number | undefined;
    readonly grantsFullAttackOnFirstRound?: boolean | undefined;
  }> = [];
  for (const rawFeatId of dndData.feats ?? []) {
    const baseFeatId = rawFeatId.split(':')[0] ?? rawFeatId;
    const featDef = sysContent.feats[rawFeatId] ?? sysContent.feats[baseFeatId];
    if (!featDef) continue;
    const direct = featDef.chargeProfile;
    if (direct) profiles.push({ ...direct, profileId: direct.id });
    const bundled = featDef.effectBundle?.chargeProfile;
    if (bundled && bundled.id !== direct?.id) profiles.push({ ...bundled, profileId: bundled.id });
  }
  return profiles;
}

/** Standard PHB charge attack bonus (`+2`). */
const DEFAULT_CHARGE_ATTACK_BONUS = 2;
/** Standard PHB charge AC penalty (`-2`). */
const DEFAULT_CHARGE_AC_PENALTY = -2;
/** Standard PHB charge damage multiplier (`1`). */
const DEFAULT_CHARGE_DAMAGE_MULTIPLIER = 1;

/**
 * Resolves the active `DnD35ChargeProfile` for an actor (`cartridge:charge-bonus-profile-selection`),
 * selecting a custom feat/stance profile (e.g., *Reckless Charge* `+4/-4`, *Diving Charge* `2x` damage,
 * *Powerful Charge* extra damage dice, *Dire Charge* full attack on round 1) or falling back to
 * standard PHB Charge (`+2` attack, `-2` AC, `1x` damage, `0` turns).
 */
export function resolveActorChargeBonusProfile(params: {
  readonly requestedProfileId?: string | undefined;
  readonly availableProfiles?:
    | ReadonlyArray<{
        readonly profileId: string;
        readonly attackBonus: number;
        readonly acPenalty: number;
        readonly damageMultiplier?: number | undefined;
        readonly bonusDamageDice?: string | undefined;
        readonly maxPathTurns?: number | undefined;
        readonly minTurnDistanceFt?: number | undefined;
        readonly grantsFullAttackOnFirstRound?: boolean | undefined;
      }>
    | undefined;
  readonly isFirstRoundOfCombat?: boolean | undefined;
}): {
  readonly profileId: string;
  readonly attackBonus: number;
  readonly acPenalty: number;
  readonly damageMultiplier: number;
  readonly bonusDamageDice?: string | undefined;
  readonly maxPathTurns: number;
  readonly minTurnDistanceFt: number;
  readonly grantsFullAttack: boolean;
} {
  const candidates = params.availableProfiles ?? [];
  const chosen =
    (params.requestedProfileId !== undefined
      ? candidates.find((p) => p.profileId === params.requestedProfileId)
      : candidates[0]) ?? undefined;

  if (!chosen) {
    return {
      profileId: 'standard_charge',
      attackBonus: DEFAULT_CHARGE_ATTACK_BONUS,
      acPenalty: DEFAULT_CHARGE_AC_PENALTY,
      damageMultiplier: DEFAULT_CHARGE_DAMAGE_MULTIPLIER,
      maxPathTurns: 0,
      minTurnDistanceFt: CHARGE_MOVEMENT_MIN_FT,
      grantsFullAttack: false
    };
  }

  return {
    profileId: chosen.profileId,
    attackBonus: chosen.attackBonus,
    acPenalty: chosen.acPenalty,
    damageMultiplier: chosen.damageMultiplier ?? DEFAULT_CHARGE_DAMAGE_MULTIPLIER,
    ...(chosen.bonusDamageDice !== undefined ? { bonusDamageDice: chosen.bonusDamageDice } : {}),
    maxPathTurns: chosen.maxPathTurns ?? 0,
    minTurnDistanceFt: chosen.minTurnDistanceFt ?? CHARGE_MOVEMENT_MIN_FT,
    grantsFullAttack: chosen.grantsFullAttackOnFirstRound === true && params.isFirstRoundOfCombat === true
  };
}

/**
 * Validates a multi-segment Charge path with up to `maxPathTurns` direction changes
 * (`cartridge:charge-path-single-turn-allowance`, e.g., *Twisted Charge*, *Fleet of Foot*, *Bounding Assault*),
 * enforcing minimum `10 ft` (`minTurnDistanceFt`) before turning and maximum `90-degree` turn angle.
 */
export function validateChargePathWithTurns(params: {
  readonly waypoints: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  readonly maxPathTurns: number;
  readonly minTurnDistanceFt?: number | undefined;
  readonly maxChargeDistanceFt: number;
}): {
  readonly valid: boolean;
  readonly turnCount: number;
  readonly totalDistanceFt: number;
  readonly reason?: string | undefined;
} {
  if (params.waypoints.length < 2) {
    return { valid: false, turnCount: 0, totalDistanceFt: 0, reason: 'Charge requires at least start and end points.' };
  }
  const turnCount = params.waypoints.length - 2;
  if (turnCount > params.maxPathTurns) {
    return {
      valid: false,
      turnCount,
      totalDistanceFt: 0,
      reason: `Charge path has ${turnCount} turn(s), exceeding allowed maxPathTurns (${params.maxPathTurns}).`
    };
  }

  const minLegFt = params.minTurnDistanceFt ?? CHARGE_MOVEMENT_MIN_FT;
  let totalDistanceFt = 0;

  for (let i = 0; i < params.waypoints.length - 1; i++) {
    const a = params.waypoints[i]!;
    const b = params.waypoints[i + 1]!;
    const steps = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    const legFt = steps * FEET_PER_GRID_SQUARE;
    if (i === 0 && turnCount > 0 && legFt < minLegFt) {
      return {
        valid: false,
        turnCount,
        totalDistanceFt,
        reason: `First leg (${legFt} ft) must be at least ${minLegFt} ft before turning.`
      };
    }
    if (i > 0) {
      const prev = params.waypoints[i - 1]!;
      const v1x = a.x - prev.x;
      const v1y = a.y - prev.y;
      const v2x = b.x - a.x;
      const v2y = b.y - a.y;
      const dot = v1x * v2x + v1y * v2y;
      if (dot < 0) {
        return {
          valid: false,
          turnCount,
          totalDistanceFt,
          reason: 'Charge turn angle cannot exceed 90 degrees.'
        };
      }
    }
    totalDistanceFt += legFt;
  }

  if (totalDistanceFt < CHARGE_MOVEMENT_MIN_FT) {
    return {
      valid: false,
      turnCount,
      totalDistanceFt,
      reason: 'Charge requires moving at least 10 ft.'
    };
  }
  if (totalDistanceFt > params.maxChargeDistanceFt) {
    return {
      valid: false,
      turnCount,
      totalDistanceFt,
      reason: `Total charge distance (${totalDistanceFt} ft) exceeds maximum (${params.maxChargeDistanceFt} ft).`
    };
  }

  return {
    valid: true,
    turnCount,
    totalDistanceFt
  };
}

/**
 * Resolves a **Spring Attack** (`cartridge:spring-attack-move-attack-flow`, PHB p. 100) full-round
 * move-attack-move sequence:
 * - Requires at least `5 ft` of pre-attack movement (`preAttackDistanceFt >= 5`).
 * - Total movement (`preAttackDistanceFt + postAttackDistanceFt`) cannot exceed `tacticalSpeedFt`.
 * - Cannot be used in heavy armor (`isWearingHeavyArmor !== true`).
 * - Suppresses Attacks of Opportunity from the attacked target (`provokesAoOFromTarget: false`).
 */
export function executeDnD35eSpringAttackFlow(params: {
  readonly hasSpringAttackFeat: boolean;
  readonly isWearingHeavyArmor?: boolean | undefined;
  readonly tacticalSpeedFt: number;
  readonly preAttackDistanceFt: number;
  readonly postAttackDistanceFt: number;
  readonly attackBonus: number;
  readonly targetAC: number;
  readonly forcedAttackRoll?: number | undefined;
}): {
  readonly allowed: boolean;
  readonly hit: boolean;
  readonly totalMovedFt: number;
  readonly provokesAoOFromTarget: boolean;
  readonly reason?: string | undefined;
} {
  if (params.isWearingHeavyArmor === true) {
    return {
      allowed: false,
      hit: false,
      totalMovedFt: 0,
      provokesAoOFromTarget: true,
      reason: 'Cannot use Spring Attack while wearing heavy armor.'
    };
  }
  if (params.preAttackDistanceFt < FEET_PER_GRID_SQUARE) {
    return {
      allowed: false,
      hit: false,
      totalMovedFt: 0,
      provokesAoOFromTarget: true,
      reason: 'Spring Attack requires moving at least 5 feet before attacking.'
    };
  }

  const splitRes = evaluateSplitMoveAttackEligibility({
    modality: 'melee',
    ruleOverrides: params.hasSpringAttackFeat
      ? [{ id: 'spring_attack_split_move', ruleKey: DND35E_RULE_KEY.SpringAttackSplitMove, value: true, priority: 0 }]
      : [],
    selfTags: [],
    movedBeforeFt: params.preAttackDistanceFt,
    moveAfterFt: params.postAttackDistanceFt,
    maxSpeedFt: params.tacticalSpeedFt
  });
  if (!splitRes.allowed) {
    return {
      allowed: false,
      hit: false,
      totalMovedFt: splitRes.totalDistanceFt,
      provokesAoOFromTarget: splitRes.provokesAoOFromTarget,
      reason: params.hasSpringAttackFeat
        ? `Total Spring Attack movement (${splitRes.totalDistanceFt} ft) exceeds tactical speed (${params.tacticalSpeedFt} ft).`
        : 'Requires the Spring Attack feat.'
    };
  }

  const natRoll = params.forcedAttackRoll ?? 15;
  const hit = natRoll !== 1 && (natRoll === 20 || natRoll + params.attackBonus >= params.targetAC);
  return {
    allowed: true,
    hit,
    totalMovedFt: splitRes.totalDistanceFt,
    provokesAoOFromTarget: splitRes.provokesAoOFromTarget
  };
}

/**
 * Evaluates live-state **Ride-By Attack** split-move mounted charge eligibility via the shared
 * `split_move_attack` SPOC (`ride_by_attack_charge`).
 */
export function resolveMountedRideByAttackEligibility(
  state: Readonly<GameState>,
  actorId: EntityId,
  params: {
    readonly movedBeforeFt: number;
    readonly moveAfterFt: number;
    readonly maxSpeedFt: number;
    readonly isMounted?: boolean | undefined;
  }
): SplitMoveAttackEligibilityResult {
  return resolveSplitMoveAttackEligibility(state, actorId, {
    modality: 'mounted_charge',
    movedBeforeFt: params.movedBeforeFt,
    moveAfterFt: params.moveAfterFt,
    maxSpeedFt: params.maxSpeedFt,
    ...(params.isMounted !== undefined ? { isMounted: params.isMounted } : {})
  });
}
