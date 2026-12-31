/**
 * @file Leaf execution helpers for Tome of Battle movement-coupled maneuvers:
 * - `executeTrampleMoveStrike` (`mountain_avalanche`)
 * - `applyOccupyLargerTargetSquare` (`wolf_climbs_the_mountain`)
 * - `executeJumpBoostMove` (`sudden_leap`)
 * - `executeOverrunBoostCheck` (`boulder_roll`)
 * - `executeDropBurstBoost` (`blood_in_the_water` / `foehammer` / drop-triggered burst boosts)
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  displaceEntityAlongVector,
  evaluateTileTraversal,
  getEntityMovementModes
} from '../../../systems/movement_displacement.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { expendTacticalDeckCard } from '../../../systems/tactical_deck.system.ts';
import {
  ComponentType,
  type DamageComponent,
  type FighterComponent,
  type PositionComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { commitCapabilityActionCost, type CapabilityActionCost } from '../capabilities/capability_action_economy.ts';
import { computeActorTacticalLandSpeedFt } from '../cartridge/action_budget_hydration.ts';
import { processDnD35eDamage } from '../cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { evaluateDiceExpression, rollD20 } from '../math/dice.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent, type DnD35ManeuverDefinition } from '../types/dnd35e_system.types.ts';
import type { CreatureSizeCategory } from '../types/stats.types.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import {
  resolveManeuverSaveAbilityMod,
  resolveManeuverStatBonus,
  type ManeuverInitiationResult,
  type ManeuverTypeExecutionContext
} from './maneuver_initiation_helpers.ts';
import { resolveCombatManeuver } from './maneuvers_conditions.ts';
import { resolveActorSavingThrow } from './saving_throw_resolver.ts';

const CREATURE_SIZE_RANK: Readonly<Record<CreatureSizeCategory, number>> = {
  fine: 0,
  diminutive: 1,
  tiny: 2,
  small: 3,
  medium: 4,
  large: 5,
  huge: 6,
  gargantuan: 7,
  colossal: 8
};

/** Status effect ID granting +4 cover AC while occupying a larger target's space. */
export const SHARED_SQUARE_COVER_STATUS_ID = 'status:shared_square_cover';

/** Returns true if `sizeA` is strictly larger than `sizeB`. */
export function isSizeStrictlyLarger(sizeA: CreatureSizeCategory, sizeB: CreatureSizeCategory): boolean {
  return CREATURE_SIZE_RANK[sizeA] > CREATURE_SIZE_RANK[sizeB];
}

/**
 * Returns true if `targetSize` qualifies under a trample relative size threshold.
 */
function targetQualifiesForTrample(
  attackerSize: CreatureSizeCategory,
  targetSize: CreatureSizeCategory,
  mode: 'same_or_smaller' | 'smaller'
): boolean {
  const atkRank = CREATURE_SIZE_RANK[attackerSize];
  const tgtRank = CREATURE_SIZE_RANK[targetSize];
  return mode === 'smaller' ? tgtRank < atkRank : tgtRank <= atkRank;
}

/**
 * Executes a `strikeProfile.trampleMoveStrike` maneuver (e.g., *Mountain Avalanche*):
 * moves the initiator up to `maxSpeedMultiplier * landSpeedFt` toward the target position,
 * crushing every hostile creature matching `maxTargetSizeRelative` along the path with
 * `damageDice + floor(strMod * strMultiplier)` bludgeoning damage (save half).
 */
export function executeTrampleMoveStrike(
  ctx: ManeuverTypeExecutionContext,
  deckId: string,
  initiatorLevel: number,
  costGate: { readonly allowed: true; readonly consumedDualBoostLatch: boolean }
): ManeuverInitiationResult {
  const { state, actorId, maneuverDef, options } = ctx;
  const cfg = maneuverDef.strikeProfile?.trampleMoveStrike;
  const atkPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!cfg || !atkPos) {
    return { state, success: false, reason: 'Missing position or trample profile.' };
  }

  const targetPos =
    options?.targetPos ??
    (ctx.targetEntityId !== undefined
      ? (getComponent(state, ctx.targetEntityId, ComponentType.Position) as PositionComponent | undefined)
      : undefined) ??
    atkPos;
  const modes = getEntityMovementModes(state, actorId);
  const landSpeedFt = computeActorTacticalLandSpeedFt(state, actorId, modes?.land);
  const maxSteps = Math.max(1, Math.floor((landSpeedFt * cfg.maxSpeedMultiplier) / FEET_PER_GRID_SQUARE));

  const atkEval = evaluateDnD35eEntityDAG(state, actorId);
  const atkSize = atkEval?.dagResult.effectiveSize ?? getDnD35EntityData(state, actorId).sizeCategory;
  const strMod = atkEval?.dagResult.effectiveAbilityModifiers.str ?? 0;
  const dcAbilityMod = cfg.saveDcAbility === 'dex' ? (atkEval?.dagResult.effectiveAbilityModifiers.dex ?? 0) : strMod;
  const strikeTags = ['maneuver:strike', `discipline:${maneuverDef.discipline}`];
  const saveDcBonus = resolveManeuverStatBonus(atkEval, 'maneuver_save_dc', strikeTags);
  const saveDc =
    10 +
    maneuverDef.level +
    (maneuverDef.saveDcAbility ? resolveManeuverSaveAbilityMod(atkEval, maneuverDef.saveDcAbility) : dcAbilityMod) +
    saveDcBonus;
  const atkName = resolveEntityDisplayName(state, actorId, 'Initiator');

  let runningState = state;
  let curPos = atkPos;
  const trampledIds = new Set<EntityId>();

  for (let step = 0; step < maxSteps; step++) {
    const dx = Math.sign(targetPos.x - curPos.x);
    const dy = Math.sign(targetPos.y - curPos.y);
    if (dx === 0 && dy === 0) break;
    const nx = curPos.x + dx;
    const ny = curPos.y + dy;
    if (!isInMapBounds(runningState.map, nx, ny)) break;
    const trav = evaluateTileTraversal(getTileDefAt(runningState, nx, ny, curPos.z ?? 0), modes, runningState, nx, ny);
    if (trav.passability === 'solid_obstacle') break;

    curPos = { ...curPos, x: nx, y: ny };
    runningState = addComponent(runningState, actorId, curPos);

    for (const tid of runningState.entities) {
      if (tid === actorId || trampledIds.has(tid) || !isHostile(runningState, actorId, tid)) continue;
      if (getComponent(runningState, tid, ComponentType.Death) !== undefined) continue;
      const tFighter = getComponent(runningState, tid, ComponentType.Fighter) as FighterComponent | undefined;
      const tPos = getComponent(runningState, tid, ComponentType.Position) as PositionComponent | undefined;
      if (!tFighter || tFighter.hp <= 0 || !tPos) continue;
      const tW = tPos.footprintWidth ?? 1;
      const tH = tPos.footprintHeight ?? 1;
      if (nx < tPos.x || nx >= tPos.x + tW || ny < tPos.y || ny >= tPos.y + tH) continue;

      const tEval = evaluateDnD35eEntityDAG(runningState, tid);
      const tSize = tEval?.dagResult.effectiveSize ?? getDnD35EntityData(runningState, tid).sizeCategory;
      if (!targetQualifiesForTrample(atkSize, tSize, cfg.maxTargetSizeRelative)) continue;

      trampledIds.add(tid);
      const baseRoll = evaluateDiceExpression(cfg.damageDice).total;
      const rawDmg = Math.max(1, baseRoll + Math.floor(strMod * cfg.strMultiplier));
      const saveRes = resolveActorSavingThrow({
        state: runningState,
        entityId: tid,
        saveType: cfg.saveType,
        saveModifier: tEval?.dagResult.saves[cfg.saveType] ?? 0,
        dc: saveDc,
        saveEffect: 'half',
        sourceEntityId: actorId,
        ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
      });
      runningState = saveRes.state;
      const finalDmg = saveRes.success ? Math.floor(rawDmg / 2) : rawDmg;
      if (finalDmg > 0) {
        const existingDmg = getComponent(runningState, tid, ComponentType.Damage) as DamageComponent | undefined;
        runningState = addComponent(runningState, tid, {
          type: ComponentType.Damage,
          instances: [
            ...(existingDmg?.instances ?? []),
            {
              amount: finalDmg,
              sourceEntityId: actorId,
              tags: [
                'melee',
                'physical',
                cfg.damageType,
                'maneuver',
                'maneuver:strike',
                `discipline:${maneuverDef.discipline}`
              ]
            }
          ]
        });
      }
      const defName = resolveEntityDisplayName(runningState, tid, 'Target');
      runningState = addMessage(
        runningState,
        `[${maneuverDef.name}] ${atkName} tramples ${defName} for ${finalDmg} ${cfg.damageType} damage${saveRes.success ? ' (saved for half)' : ''}!`,
        MessageLogCategory.CombatHit
      );
    }
  }

  void initiatorLevel;
  runningState = expendTacticalDeckCard(runningState, actorId, deckId, maneuverDef.id).state;
  runningState = commitCapabilityActionCost(runningState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
    skipActionBudgetCheck: options?.skipActionBudgetCheck,
    consumedDualBoostLatch: costGate.consumedDualBoostLatch
  });
  return { state: processDnD35eDamage(runningState), success: true };
}

/**
 * Moves `attackerId` into a strictly larger `defenderId`'s occupied square and binds mutual
 * `sharedSquareAnchorEntityId` status metadata granting `+4` cover AC while overlapping the living host
 * (e.g., *Wolf Climbs the Mountain*).
 */
export function applyOccupyLargerTargetSquare(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId,
  maneuverId: string,
  maneuverName: string
): { readonly state: GameState; readonly entered: boolean } {
  const atkPos = getComponent(state, attackerId, ComponentType.Position) as PositionComponent | undefined;
  const defPos = getComponent(state, defenderId, ComponentType.Position) as PositionComponent | undefined;
  if (!atkPos || !defPos) return { state, entered: false };

  const atkEval = evaluateDnD35eEntityDAG(state, attackerId);
  const defEval = evaluateDnD35eEntityDAG(state, defenderId);
  const atkSize = atkEval?.dagResult.effectiveSize ?? getDnD35EntityData(state, attackerId).sizeCategory;
  const defSize = defEval?.dagResult.effectiveSize ?? getDnD35EntityData(state, defenderId).sizeCategory;
  if (!isSizeStrictlyLarger(defSize, atkSize)) {
    return { state, entered: false };
  }

  let nextState = addComponent(state, attackerId, {
    ...atkPos,
    x: defPos.x,
    y: defPos.y,
    ...(defPos.z !== undefined ? { z: defPos.z } : {})
  });
  const sourcePath = `maneuver:${maneuverId}:shared_square`;
  nextState = applyStatusEffect(nextState, attackerId, SHARED_SQUARE_COVER_STATUS_ID, 999, defenderId, undefined, {
    displayName: `${maneuverName} (Cover)`,
    summary: '+4 cover AC while inside target square',
    polarity: 'buff',
    sourcePath,
    grantedTags: [SHARED_SQUARE_COVER_STATUS_ID],
    sharedSquareAnchorEntityId: defenderId,
    replaceExisting: true
  });
  nextState = applyStatusEffect(
    nextState,
    defenderId,
    `${SHARED_SQUARE_COVER_STATUS_ID}:host`,
    999,
    attackerId,
    undefined,
    {
      displayName: 'Shared Square Occupant',
      polarity: 'debuff',
      sourcePath,
      sharedSquareAnchorEntityId: attackerId,
      replaceExisting: true
    }
  );
  return { state: nextState, entered: true };
}

/**
 * Executes a `boostProfile.jumpBoostMove` boost (e.g., *Sudden Leap*):
 * rolls a Jump check, converts the total into horizontal distance (rounded down to 5-ft squares),
 * and displaces the actor toward `targetPos` in a straight line.
 */
export function executeJumpBoostMove(
  state: GameState,
  actorId: EntityId,
  maneuverDef: DnD35ManeuverDefinition,
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined,
  forcedJumpRoll?: number
): GameState {
  const cfg = maneuverDef.boostProfile?.jumpBoostMove;
  const atkPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!cfg || !atkPos || !targetPos) return state;

  const actorEval = evaluateDnD35eEntityDAG(state, actorId);
  const alwaysRunning =
    actorEval?.ruleOverrides?.some((ro) => ro.ruleKey === DND35E_RULE_KEY.AlwaysRunningJump && ro.value === true) ===
    true;
  const evalForJump = alwaysRunning
    ? evaluateDnD35eEntityDAG(state, actorId, { effectTags: ['skill_context:running_jump'] })
    : actorEval;
  const jumpMod =
    evalForJump?.resolvedSkills['jump']?.totalModifier ?? evalForJump?.dagResult.effectiveAbilityModifiers.str ?? 0;
  const jumpRoll = rollD20('skill_check', jumpMod, forcedJumpRoll);
  const maxJumpFt = Math.max(0, Math.floor(Math.max(0, jumpRoll.total) / FEET_PER_GRID_SQUARE) * FEET_PER_GRID_SQUARE);
  const desiredSteps = Math.max(Math.abs(targetPos.x - atkPos.x), Math.abs(targetPos.y - atkPos.y));
  const maxSteps = Math.min(desiredSteps, Math.floor(maxJumpFt / FEET_PER_GRID_SQUARE));
  if (maxSteps <= 0) {
    const actorName = resolveEntityDisplayName(state, actorId, 'Initiator');
    return addMessage(
      state,
      `[${maneuverDef.name}] ${actorName} rolls Jump ${jumpRoll.total} and cannot clear a 5-ft square.`,
      MessageLogCategory.CombatMiss
    );
  }

  const dx = Math.sign(targetPos.x - atkPos.x);
  const dy = Math.sign(targetPos.y - atkPos.y);
  const disp = displaceEntityAlongVector({
    state,
    entityId: actorId,
    maxSteps,
    dx,
    dy,
    context: {
      mode: 'voluntary_walk',
      isForced: false,
      provokesAoO: cfg.provokesAoo,
      sourceEntityId: actorId
    }
  });
  const actorName = resolveEntityDisplayName(disp.state, actorId, 'Initiator');
  return addMessage(
    disp.state,
    `[${maneuverDef.name}] ${actorName} leaps ${disp.stepsMoved * FEET_PER_GRID_SQUARE} ft (Jump ${jumpRoll.total})!`,
    MessageLogCategory.System
  );
}

/**
 * Executes a `boostProfile.overrunBoostProfile` boost (e.g., *Boulder Roll*):
 * resolves an opposed Overrun Strength check with `strCheckBonus`, suppressing AoOs
 * and preventing prone-on-failure when configured.
 */
export function executeOverrunBoostCheck(
  state: GameState,
  actorId: EntityId,
  targetEntityId: EntityId | undefined,
  maneuverDef: DnD35ManeuverDefinition,
  forcedOpposedRolls?: { readonly rollA: number; readonly rollB: number }
): GameState {
  const cfg = maneuverDef.boostProfile?.overrunBoostProfile;
  if (!cfg || targetEntityId === undefined) return state;

  const atkEval = evaluateDnD35eEntityDAG(state, actorId);
  const defEval = evaluateDnD35eEntityDAG(state, targetEntityId);
  if (!atkEval || !defEval) return state;

  const res = resolveCombatManeuver({
    maneuver: 'overrun',
    attackerSize: atkEval.dagResult.effectiveSize,
    defenderSize: defEval.dagResult.effectiveSize,
    attackerBab: 0,
    defenderBab: 0,
    attackerStrMod: atkEval.dagResult.effectiveAbilityModifiers.str,
    defenderStrOrDexMod: Math.max(
      defEval.dagResult.effectiveAbilityModifiers.str,
      defEval.dagResult.effectiveAbilityModifiers.dex
    ),
    attackerTouchAttackBonus: atkEval.dagResult.attackBonus,
    defenderTouchAC: defEval.dagResult.acBreakdown.touchAC,
    hasImprovedManeuverFeat: cfg.provokesNoAoo,
    overrides: {
      opposedBonus: cfg.strCheckBonus,
      provokesAoO: !cfg.provokesNoAoo
    },
    attackerStatModifiers: atkEval.statModifiers,
    attackerSelfTags: atkEval.selfTags,
    defenderStatModifiers: defEval.statModifiers,
    defenderSelfTags: defEval.selfTags,
    ...(forcedOpposedRolls !== undefined ? { forcedOpposedRolls } : {})
  });

  const atkName = resolveEntityDisplayName(state, actorId, 'Initiator');
  const defName = resolveEntityDisplayName(state, targetEntityId, 'Target');
  if (res.opposedSuccess) {
    const defDnd = getDnD35EntityData(state, targetEntityId);
    const nextConds = defDnd.conditions.includes('prone')
      ? defDnd.conditions
      : [...defDnd.conditions, 'prone' as const];
    let nextState = setDnD35EntityData(state, targetEntityId, { ...defDnd, conditions: nextConds });
    const defPos = getComponent(nextState, targetEntityId, ComponentType.Position) as PositionComponent | undefined;
    const atkPos = getComponent(nextState, actorId, ComponentType.Position) as PositionComponent | undefined;
    if (defPos && atkPos) {
      nextState = addComponent(nextState, actorId, { ...atkPos, x: defPos.x, y: defPos.y });
    }
    return addMessage(
      nextState,
      `[${maneuverDef.name}] ${atkName} overruns ${defName} (${res.attackerTotal} vs ${res.defenderTotal}) and knocks them prone!`,
      MessageLogCategory.CombatHit
    );
  }

  let failState = state;
  if (!cfg.cannotBeKnockedProneOnFailure) {
    const atkDnd = getDnD35EntityData(failState, actorId);
    if (!atkDnd.conditions.includes('prone')) {
      failState = setDnD35EntityData(failState, actorId, { ...atkDnd, conditions: [...atkDnd.conditions, 'prone'] });
    }
  }
  return addMessage(
    failState,
    `[${maneuverDef.name}] ${atkName} fails to overrun ${defName} (${res.attackerTotal} vs ${res.defenderTotal})${cfg.cannotBeKnockedProneOnFailure ? ' but stays upright.' : '.'}`,
    MessageLogCategory.CombatMiss
  );
}

/**
 * Executes a `boostProfile.dropBurstEffect` boost triggered after dropping a foe this turn:
 * applies bonus damage to the last dropped foe and forces Will saves on nearby hostiles
 * within `radiusFt` against `conditionId` (`shaken`).
 */
export function executeDropBurstBoost(
  state: GameState,
  actorId: EntityId,
  initiatorLevel: number,
  maneuverDef: DnD35ManeuverDefinition,
  forcedSaveRoll?: number
): GameState {
  const cfg = maneuverDef.boostProfile?.dropBurstEffect;
  if (!cfg) return state;

  const rawDnd = getDnD35EntityData(state, actorId);
  const droppedCount = rawDnd.actionBudget?.foesDroppedThisTurnCount ?? 0;
  if (droppedCount <= 0) {
    return addMessage(state, `[${maneuverDef.name}] No foe was dropped this turn.`, MessageLogCategory.CombatMiss);
  }

  let nextState = state;
  const droppedId = rawDnd.actionBudget?.lastDroppedFoeEntityId as EntityId | undefined;
  if (droppedId !== undefined) {
    const bonusDmg = Math.max(1, evaluateDiceExpression(cfg.extraDamageToDroppedFoeDice).total);
    const existingDmg = getComponent(nextState, droppedId, ComponentType.Damage) as DamageComponent | undefined;
    nextState = addComponent(nextState, droppedId, {
      type: ComponentType.Damage,
      instances: [
        ...(existingDmg?.instances ?? []),
        {
          amount: bonusDmg,
          sourceEntityId: actorId,
          tags: ['maneuver', 'maneuver:boost', `discipline:${maneuverDef.discipline}`]
        }
      ]
    });
  }

  const originPos = getComponent(nextState, actorId, ComponentType.Position) as PositionComponent | undefined;
  const atkEval = evaluateDnD35eEntityDAG(nextState, actorId);
  if (originPos && atkEval) {
    void initiatorLevel;
    const dcMod = atkEval.dagResult.effectiveAbilityModifiers[cfg.dcAbility] ?? 0;
    const saveDc = cfg.dcBase + dcMod;
    const sysContent = getDnD35SystemContent(nextState.campaign);
    for (const tid of nextState.entities) {
      if (tid === actorId || !isHostile(nextState, actorId, tid)) continue;
      if (getComponent(nextState, tid, ComponentType.Death) !== undefined) continue;
      const tPos = getComponent(nextState, tid, ComponentType.Position) as PositionComponent | undefined;
      const tFighter = getComponent(nextState, tid, ComponentType.Fighter) as FighterComponent | undefined;
      if (!tPos || !tFighter || tFighter.hp <= 0) continue;
      const distFt = Math.max(Math.abs(tPos.x - originPos.x), Math.abs(tPos.y - originPos.y)) * FEET_PER_GRID_SQUARE;
      if (distFt > cfg.radiusFt) continue;

      const tEval = evaluateDnD35eEntityDAG(nextState, tid);
      const saveRes = resolveActorSavingThrow({
        state: nextState,
        entityId: tid,
        saveType: cfg.saveType,
        saveModifier: tEval?.dagResult.saves[cfg.saveType] ?? 0,
        dc: saveDc,
        saveEffect: 'negates',
        sourceEntityId: actorId,
        ...(forcedSaveRoll !== undefined ? { forcedNaturalRoll: forcedSaveRoll } : {})
      });
      nextState = saveRes.state;
      if (!saveRes.success) {
        const condKnown = sysContent?.conditionEffects?.[cfg.conditionId] !== undefined;
        nextState = applyStatusEffect(
          nextState,
          tid,
          `maneuver:${maneuverDef.id}:${cfg.conditionId}`,
          cfg.durationRounds,
          actorId,
          undefined,
          {
            displayName: `${maneuverDef.name} (${cfg.conditionId})`,
            polarity: 'debuff',
            ...(condKnown ? { linkedConditionId: cfg.conditionId } : {}),
            replaceExisting: true
          }
        );
      }
    }
  }
  return processDnD35eDamage(nextState);
}
