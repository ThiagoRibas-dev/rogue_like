/**
 * @file Harrier Tactical Orders (`harrier_orders.ts`).
 * Implements the Knight of the Raven harrier companion combat loop:
 * - `executeHarrierHarryCommand` (Swift action, 30 ft., Will DC `10 + floor(classLvl/2) + CHA` -> `-2` AC for 1 round).
 * - `evaluateHarrierBaffleOnTurnStart` (Automatic Will save at opponent turn start -> `0` AoOs if failed).
 * - `evaluateHarrierFalterOnMovementStep` (Automatic follow into vacated tile + 5-ft step provokes AoO).
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FighterComponent,
  type PositionComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { hydrateEntityRoundActionBudget } from '../cartridge/action_budget_hydration.ts';
import { DND35E_ABILITY_TAG, DND35E_SCALING_POOL_KEY } from '../constants/protocol_keys.constants.ts';
import { resolveActorSavingThrow } from './saving_throw_resolver.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { measureFootprintToFootprintDistanceFt } from '../spatial/footprint_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { evaluateAdjacentEnemyReactionsOnMove } from './immediate_reactions.ts';

/** Maximum range from Master to harried foe in feet (`30 ft`). */
export const HARRIER_COMMAND_RANGE_FT = 30;

/** Base Save DC constant for harrier abilities (`10`). */
const HARRIER_DC_BASE = 10;

/** AC penalty inflicted on a foe failing its Will save vs Harry (`-2`). */
const HARRY_AC_PENALTY = -2;

/** Status ID applied while harried (`harried_ac_penalty`). */
export const HARRIED_STATUS_ID = 'harried_ac_penalty';

/** Status ID applied while baffled (`baffled_no_aoo`). */
export const BAFFLED_STATUS_ID = 'baffled_no_aoo';

const HARRY_SOURCE_PATH = 'ability:harrier/harry';

function actorHasCompanionTag(state: GameState, entityId: EntityId, tag: string): boolean {
  const tagsComp = getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined;
  return tagsComp?.tags.includes(tag) ?? false;
}

/**
 * Resolves the active harrier companion entity controlled by `masterId` carrying `requiredAbilityTag`.
 */
export function findActiveHarrierCompanion(
  state: GameState,
  masterId: EntityId,
  requiredAbilityTag: string = DND35E_ABILITY_TAG.CompanionHarry
): EntityId | undefined {
  for (const candId of state.entities) {
    if (candId === masterId) continue;
    const link = getComponent(state, candId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
    if (!link || link.controllerEntityId !== masterId) continue;
    const fighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
    const pos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
    if (!fighter || fighter.hp <= 0 || !pos) continue;
    if (actorHasCompanionTag(state, candId, requiredAbilityTag)) {
      return candId;
    }
    const masterDnd = getDnD35EntityData(state, masterId);
    const matchingEntry = masterDnd.companions?.find((c) => c.entityId === candId);
    if (matchingEntry?.grantedTags?.includes(requiredAbilityTag)) {
      return candId;
    }
  }
  return undefined;
}

function computeHarrierSaveDc(state: GameState, masterId: EntityId, harrierEntityId: EntityId): number {
  const masterData = getDnD35EntityData(state, masterId);
  const masterDag = evaluateDnD35eEntityDAG(state, masterId);
  const matchingEntry = masterData.companions?.find((c) => c.entityId === harrierEntityId);
  const scalingClassId = matchingEntry?.scalingSourceClassId;
  const classLevels =
    scalingClassId !== undefined
      ? masterData.tracks.filter((t) => t.trackId === scalingClassId).reduce((sum, t) => sum + t.levels, 0)
      : (masterData.scalingPools?.[DND35E_SCALING_POOL_KEY.HarrierEffectiveLevel] ?? 1);
  const chaMod = masterDag?.dagResult.effectiveAbilityModifiers.cha ?? 0;
  return HARRIER_DC_BASE + Math.floor(classLevels / 2) + chaMod;
}

/**
 * Executes the Master's **Harry** swift-action command:
 * 1. Validates Master has a living harrier companion carrying `companion_ability:harry` and target is within `30 ft`.
 * 2. Consumes Master's Swift action.
 * 3. Sends the harrier onto the target's space (without provoking movement AoOs).
 * 4. Forces a Will save (`10 + floor(classLevel / 2) + CHA mod`); on failure, inflicts `-2` AC (`harried_ac_penalty`) for `1` round.
 */
export function executeHarrierHarryCommand(
  state: GameState,
  masterId: EntityId,
  targetEnemyId: EntityId,
  options?: { readonly forcedWillRoll?: number | undefined }
): { readonly state: GameState; readonly success: boolean; readonly saved?: boolean } {
  const harrierId = findActiveHarrierCompanion(state, masterId, DND35E_ABILITY_TAG.CompanionHarry);
  if (harrierId === undefined) {
    return {
      state: reportActorActionBlocked(state, masterId, {
        headText: 'No Companion',
        logMessage: 'Harry: No active Harrier companion available.',
        dedupeKey: `${masterId}:harry:no_companion`
      }),
      success: false
    };
  }

  const masterPos = getComponent(state, masterId, ComponentType.Position) as PositionComponent | undefined;
  const targetPos = getComponent(state, targetEnemyId, ComponentType.Position) as PositionComponent | undefined;
  const targetFighter = getComponent(state, targetEnemyId, ComponentType.Fighter) as FighterComponent | undefined;
  if (
    !masterPos ||
    !targetPos ||
    !targetFighter ||
    targetFighter.hp <= 0 ||
    !isHostile(state, masterId, targetEnemyId)
  ) {
    return {
      state: reportActorActionBlocked(state, masterId, {
        headText: 'Invalid Target',
        logMessage: 'Harry: Target must be a living hostile creature.',
        dedupeKey: `${masterId}:harry:invalid_target`
      }),
      success: false
    };
  }

  const distFt = measureFootprintToFootprintDistanceFt(
    masterPos.x,
    masterPos.y,
    masterPos.footprintWidth ?? 1,
    masterPos.footprintHeight ?? 1,
    targetPos.x,
    targetPos.y,
    targetPos.footprintWidth ?? 1,
    targetPos.footprintHeight ?? 1
  );
  if (distFt > HARRIER_COMMAND_RANGE_FT) {
    return {
      state: reportActorActionBlocked(state, masterId, {
        headText: 'Out of Range',
        logMessage: `Harry: Target is ${distFt} ft away (must be within ${HARRIER_COMMAND_RANGE_FT} ft).`,
        dedupeKey: `${masterId}:harry:range`
      }),
      success: false
    };
  }

  const masterDnd = getDnD35EntityData(state, masterId);
  const activeBudget = masterDnd.actionBudget ?? hydrateEntityRoundActionBudget(state, masterId);
  const swRes = consumeActionCostFromBudget(activeBudget, 'swift');
  if (!swRes.allowed) {
    return {
      state: reportActorActionBlocked(state, masterId, {
        headText: swRes.shortLabel ?? 'No Swift Action',
        logMessage: `Harry: ${swRes.reason ?? 'No Swift action remaining.'}`,
        dedupeKey: `${masterId}:harry:action`
      }),
      success: false
    };
  }

  let runningState = setDnD35EntityData(state, masterId, { ...masterDnd, actionBudget: swRes.budget });

  const harrierPos = getComponent(runningState, harrierId, ComponentType.Position) as PositionComponent | undefined;
  runningState = addComponent(runningState, harrierId, {
    ...(harrierPos ?? { type: ComponentType.Position, x: targetPos.x, y: targetPos.y }),
    x: targetPos.x,
    y: targetPos.y,
    ...(targetPos.z !== undefined ? { z: targetPos.z } : {})
  });
  const harrierLink = getComponent(runningState, harrierId, ComponentType.ControllerLink) as
    ControllerLinkComponent | undefined;
  if (harrierLink) {
    runningState = addComponent(runningState, harrierId, {
      ...harrierLink,
      commandTargetId: targetEnemyId
    });
  }

  const dc = computeHarrierSaveDc(runningState, masterId, harrierId);
  const targetDag = evaluateDnD35eEntityDAG(runningState, targetEnemyId);
  const willBonus = targetDag?.dagResult.saves.will ?? 0;
  const saveRes = resolveActorSavingThrow({
    state: runningState,
    entityId: targetEnemyId,
    saveType: 'will',
    saveModifier: willBonus,
    dc,
    ...(options?.forcedWillRoll !== undefined ? { forcedNaturalRoll: options.forcedWillRoll } : {})
  });
  runningState = saveRes.state;
  const saved = saveRes.success;
  const saveRoll = { total: saveRes.total };

  const harrierName = resolveEntityDisplayName(runningState, harrierId, 'Harrier');
  const targetName = resolveEntityDisplayName(runningState, targetEnemyId, `Target #${targetEnemyId}`);

  if (!saved) {
    const targetDnd = getDnD35EntityData(runningState, targetEnemyId);
    const cleanedMods = revokeModifiersByPathPrefix(targetDnd.statModifiers ?? [], HARRY_SOURCE_PATH);
    runningState = setDnD35EntityData(runningState, targetEnemyId, {
      ...targetDnd,
      statModifiers: [
        ...cleanedMods,
        {
          targetStat: 'ac',
          value: HARRY_AC_PENALTY,
          bonusType: 'untyped',
          sourceId: 'harrier:harry',
          sourcePath: HARRY_SOURCE_PATH,
          origin: 'ex'
        }
      ]
    });
    runningState = applyStatusEffect(runningState, targetEnemyId, HARRIED_STATUS_ID, 1, harrierId, undefined, {
      displayName: 'Harried (-2 AC)',
      sourcePath: HARRY_SOURCE_PATH,
      replaceExisting: true,
      polarity: 'debuff'
    });
    runningState = addMessage(
      runningState,
      `${harrierName} harries ${targetName} (Will ${saveRoll.total} vs DC ${dc} failed): -2 AC until next turn!`,
      MessageLogCategory.CombatHit
    );
  } else {
    runningState = addMessage(
      runningState,
      `${harrierName} flies to ${targetName}, who resists Harry (Will ${saveRoll.total} vs DC ${dc}).`,
      MessageLogCategory.System
    );
  }

  return { state: runningState, success: true, saved };
}

/**
 * Evaluates **Baffle** (`companion_ability:baffle`) automatically at the start of `actorId`'s turn:
 * if a hostile harrier carrying `baffle` occupies `actorId`'s space, `actorId` must pass a Will save
 * vs `10 + floor(classLevel / 2) + Master CHA` or lose all Attacks of Opportunity (`aooRemaining = 0`)
 * for 1 round.
 */
export function evaluateHarrierBaffleOnTurnStart(
  state: GameState,
  actorId: EntityId,
  forcedWillRoll?: number
): GameState {
  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  const actorFighter = getComponent(state, actorId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!actorPos || !actorFighter || actorFighter.hp <= 0) return state;

  const coLocated = getEntitiesAtPosition(state, actorPos.x, actorPos.y, actorPos.z ?? 0);
  let runningState = state;

  for (const candId of coLocated) {
    if (candId === actorId || !isHostile(runningState, actorId, candId)) continue;
    const candFighter = getComponent(runningState, candId, ComponentType.Fighter) as FighterComponent | undefined;
    const link = getComponent(runningState, candId, ComponentType.ControllerLink) as
      ControllerLinkComponent | undefined;
    if (!candFighter || candFighter.hp <= 0 || !link) continue;
    if (!actorHasCompanionTag(runningState, candId, DND35E_ABILITY_TAG.CompanionBaffle)) continue;

    const dc = computeHarrierSaveDc(runningState, link.controllerEntityId, candId);
    const actorDag = evaluateDnD35eEntityDAG(runningState, actorId);
    const willBonus = actorDag?.dagResult.saves.will ?? 0;
    const saveRes = resolveActorSavingThrow({
      state: runningState,
      entityId: actorId,
      saveType: 'will',
      saveModifier: willBonus,
      dc,
      ...(forcedWillRoll !== undefined ? { forcedNaturalRoll: forcedWillRoll } : {})
    });
    runningState = saveRes.state;
    const saved = saveRes.success;
    const saveRoll = { total: saveRes.total };
    const harrierName = resolveEntityDisplayName(runningState, candId, 'Harrier');
    const actorName = resolveEntityDisplayName(runningState, actorId, `Actor #${actorId}`);

    if (!saved) {
      const actorDnd = getDnD35EntityData(runningState, actorId);
      const budget = actorDnd.actionBudget ?? hydrateEntityRoundActionBudget(runningState, actorId);
      runningState = setDnD35EntityData(runningState, actorId, {
        ...actorDnd,
        actionBudget: { ...budget, aooRemaining: 0, unlimitedAoO: false }
      });
      runningState = applyStatusEffect(runningState, actorId, BAFFLED_STATUS_ID, 1, candId, undefined, {
        displayName: 'Baffled (No AoOs)',
        replaceExisting: true,
        polarity: 'debuff'
      });
      runningState = addMessage(
        runningState,
        `${harrierName}'s Baffle disorients ${actorName} (Will ${saveRoll.total} vs DC ${dc} failed): 0 AoOs this round!`,
        MessageLogCategory.CombatHit
      );
      break;
    }
    runningState = addMessage(
      runningState,
      `${actorName} resists ${harrierName}'s Baffle (Will ${saveRoll.total} vs DC ${dc}).`,
      MessageLogCategory.System
    );
  }

  return runningState;
}

/**
 * Evaluates **Falter** (`companion_ability:falter`) automatically when `moverId` moves from `fromPos` to `toPos`:
 * any hostile harrier sharing `fromPos` follows immediately onto `toPos` without provoking AoOs,
 * and if `moverId` is attempting a 5-foot step, it provokes Attacks of Opportunity from threatened foes.
 */
export function evaluateHarrierFalterOnMovementStep(
  state: GameState,
  moverId: EntityId,
  fromPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  toPos: { readonly x: number; readonly y: number },
  isFiveFootStep: boolean
): { readonly state: GameState; readonly provokedFiveFootAoo: boolean } {
  const moverFighter = getComponent(state, moverId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!moverFighter || moverFighter.hp <= 0) {
    return { state, provokedFiveFootAoo: false };
  }

  const originActors = getEntitiesAtPosition(state, fromPos.x, fromPos.y, fromPos.z ?? 0);
  let runningState = state;
  let faltered = false;

  for (const candId of originActors) {
    if (candId === moverId || !isHostile(runningState, moverId, candId)) continue;
    const candFighter = getComponent(runningState, candId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!candFighter || candFighter.hp <= 0) continue;
    if (!actorHasCompanionTag(runningState, candId, DND35E_ABILITY_TAG.CompanionFalter)) continue;

    const candPos = getComponent(runningState, candId, ComponentType.Position) as PositionComponent | undefined;
    runningState = addComponent(runningState, candId, {
      ...(candPos ?? { type: ComponentType.Position, x: toPos.x, y: toPos.y }),
      x: toPos.x,
      y: toPos.y
    });
    faltered = true;

    const harrierName = resolveEntityDisplayName(runningState, candId, 'Harrier');
    const moverName = resolveEntityDisplayName(runningState, moverId, `Actor #${moverId}`);
    if (isFiveFootStep) {
      runningState = addMessage(
        runningState,
        `${harrierName}'s Falter denies ${moverName}'s 5-ft step — movement provokes Attacks of Opportunity!`,
        MessageLogCategory.CombatHit
      );
    }
  }

  if (faltered && isFiveFootStep) {
    runningState = evaluateAdjacentEnemyReactionsOnMove(runningState, moverId, toPos);
    return { state: runningState, provokedFiveFootAoo: true };
  }

  return { state: runningState, provokedFiveFootAoo: false };
}
