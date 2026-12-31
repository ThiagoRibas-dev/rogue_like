/**
 * @file Tome of Battle Strike maneuver execution unit (`executeStrikeUnit` + `executeAoEStrike`).
 * Enforces Rule #22 `Validate → Execute → Commit` with zero early commit on deferred prompts.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { evaluateTileTraversal, getEntityMovementModes } from '../../../systems/movement_displacement.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { expendTacticalDeckCard } from '../../../systems/tactical_deck.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type ItemComponent,
  type PositionComponent,
  type StructuralComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { IntentType } from '../../../types/intents/intent.enum.ts';
import { commitCapabilityActionCost, type CapabilityActionCost } from '../capabilities/capability_action_economy.ts';
import { executeUnifiedCapabilityEffects } from '../capabilities/capability_effect_bridge.ts';
import { processDnD35eDamage, resolveDnD35eMeleeAttack } from '../cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { resolveDnD35eRangedAttack } from '../cartridge/dnd35e_ranged_adapter.ts';
import { computeActorTacticalLandSpeedFt } from '../cartridge/action_budget_hydration.ts';
import { DND35E_MANEUVER_KEY, DND35E_RULE_KEY, DR_BYPASS_KEY } from '../constants/protocol_keys.constants.ts';
import { classifyDnD35eItemRole } from '../equipment/item_role.ts';
import { isHandWieldSlot } from '../../../utils/equipment.ts';
import { evaluateDiceExpression, rollD20 } from '../math/dice.ts';
import { isOriginSuppressedByAntimagic } from '../modifiers/capability_units.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { isTargetWithinMeleeReach, measureFootprintToFootprintDistanceFt } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, getDnD35ItemDefinition, setDnD35EntityData } from '../srd_registry.ts';
import type { StatModifier } from '../types/dnd35e.types.ts';
import { resolveAoESaveTargetIds } from './aoe_save_payload_engine.ts';
import { applyDnD35eAbilityLossToActor } from './ability_loss_helper.ts';
import { buildAlignmentRelationalTags } from '../semantic_tags_context.ts';
import { executeDnD35eChargeAction } from './charge_resolver.ts';
import {
  applyOccupyLargerTargetSquare,
  executeTrampleMoveStrike,
  isSizeStrictlyLarger
} from './maneuver_movement_helpers.ts';
import { resolveActorSavingThrow } from './saving_throw_resolver.ts';
import { applyDeclarativeWeaponStrikeRidersOnHit } from './strike_declarative_rider_apply.ts';
import type { StrikeManeuverOverlay } from './strike_on_hit_effects.ts';
import {
  executeManeuverRangedTouchStrike,
  resolvePreAttackSkillCheckOutcome,
  resolveStrikeMultiTargets
} from './maneuver_strike_modes.ts';
import { isHostile } from '../../../utils/faction.ts';
import {
  blockManeuverInitiation,
  checkInitiationActionCost,
  resolveManeuverSaveAbilityMod,
  resolveManeuverStatBonus,
  resolveOwningDeckAndIl,
  type ManeuverInitiationResult,
  type ManeuverTypeExecutionContext
} from './maneuver_initiation_helpers.ts';

const AOE_MANEUVER_SHAPES: ReadonlySet<string> = new Set(['cone', 'line', 'burst', 'spread', 'emanation', 'cylinder']);
const SIMPLE_DICE_EXPR_REGEX = /^(\d+d\d+(?:kh\d+)?)(?:([+-])(\d+))?$/i;

function combineDiceWithFlatBonus(baseDice: string | undefined, extraFlat: number): string {
  const flat = Math.max(0, extraFlat);
  if (!baseDice) return String(Math.max(1, flat));
  if (flat === 0) return baseDice;
  const trimmed = baseDice.replace(/\s+/g, '');
  const match = SIMPLE_DICE_EXPR_REGEX.exec(trimmed);
  if (!match) return trimmed;
  const dicePart = match[1]!;
  const existingSign = match[2] === '-' ? -1 : 1;
  const existingConst = match[3] !== undefined ? Number.parseInt(match[3], 10) : 0;
  const combined = existingSign * existingConst + flat;
  if (combined === 0) return dicePart;
  return combined > 0 ? `${dicePart}+${combined}` : `${dicePart}${combined}`;
}

function scaleDiceExpression(diceExpr: string, count: number): string | undefined {
  if (count <= 0) return undefined;
  const trimmed = diceExpr.replace(/\s+/g, '');
  const match = /^(\d+)d(\d+)$/i.exec(trimmed);
  if (match) {
    const diceCount = Number.parseInt(match[1]!, 10) * count;
    return `${diceCount}d${match[2]!}`;
  }
  return Array.from({ length: count }, () => trimmed).join('+');
}

function hasEquippedManufacturedWeapon(state: Readonly<GameState>, entityId: EntityId): boolean {
  const eq = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (!eq) return false;
  for (const slot of eq.slots) {
    if (!isHandWieldSlot(slot)) continue;
    if (slot.equippedItem === null) continue;
    const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) continue;
    const itemDef = getDnD35ItemDefinition(state.campaign, itemComp.itemId);
    const role = classifyDnD35eItemRole(itemDef, slot.slotType);
    if (!role.isWeapon) continue;
    const tags = itemDef?.tags ?? [];
    if (tags.includes('unarmed') || tags.includes('natural')) continue;
    if (itemComp.itemId === 'unarmed' || itemComp.itemId === 'unarmed_strike') continue;
    return true;
  }
  return false;
}

function executeAoEStrike(
  ctx: ManeuverTypeExecutionContext,
  deckId: string,
  initiatorLevel: number,
  costGate: { readonly allowed: true; readonly consumedDualBoostLatch: boolean }
): ManeuverInitiationResult {
  const { state, actorId, maneuverDef, rawDnd, sysContent, options } = ctx;
  const strikeProfile = maneuverDef.strikeProfile;
  const strikeTags = ['maneuver:strike', `discipline:${maneuverDef.discipline}`];
  const actorEval = evaluateDnD35eEntityDAG(state, actorId);
  const saveDcBonus = resolveManeuverStatBonus(actorEval, 'maneuver_save_dc', strikeTags);
  const abilityMod = resolveManeuverSaveAbilityMod(actorEval, maneuverDef.saveDcAbility);
  const totalBab = aggregateProgressionChassis(
    rawDnd.tracks,
    actorEval?.dagResult.effectiveAbilityModifiers.con ?? 0,
    rawDnd.levelAdjustment ?? 0
  ).totalBab;
  const primaryStrike = actorEval?.attackRoutine.strikes[0];

  let runningState = state;
  let saveDc = 10 + maneuverDef.level + abilityMod + saveDcBonus + (strikeProfile?.aoeSaveDcBonus ?? 0);
  if (strikeProfile?.aoeUseMeleeAttackRollAsReflexDc === true) {
    const atkBonus = primaryStrike?.attackBonus ?? totalBab;
    const atkRoll = rollD20('attack', atkBonus, options?.forcedAttackRoll);
    saveDc = atkRoll.total;
    const atkName = resolveEntityDisplayName(runningState, actorId, 'Initiator');
    runningState = addMessage(
      runningState,
      `${atkName} hurls their weapon with ${maneuverDef.name} (attack roll ${atkRoll.naturalRoll}+${atkBonus}=${atkRoll.total} as Reflex DC) and catches it as it returns!`,
      MessageLogCategory.CombatHit
    );
  }

  let effectiveAoeDamageDice = strikeProfile?.aoeDamageDice;
  if (strikeProfile?.aoeIncludeFullWeaponDamage === true && primaryStrike) {
    const weaponRollTotal = Math.max(1, evaluateDiceExpression(primaryStrike.weaponDice).total);
    const weaponFlatBonus =
      primaryStrike.strDamageBonus + primaryStrike.doctrineDamageBonus + primaryStrike.flatDamageBonus;
    const fullWeaponDamage = Math.max(1, weaponRollTotal + weaponFlatBonus);
    effectiveAoeDamageDice = combineDiceWithFlatBonus(strikeProfile?.aoeDamageDice, fullWeaponDamage);
  }

  const aoeShape = maneuverDef.aoeShape ?? 'cone';
  const aoeRangeFt = maneuverDef.aoeRadiusFt ?? 30;
  const actorPos = (getComponent(runningState, actorId, ComponentType.Position) as PositionComponent | undefined) ?? {
    x: 0,
    y: 0
  };
  const excludeSelf = maneuverDef.range === 'personal' || strikeProfile?.aoeExcludeAllyTags === true;
  const excludeAllies = strikeProfile?.aoeExcludeAllyTags === true && strikeProfile?.aoeIncludeAllies !== true;
  let targetIds = resolveAoESaveTargetIds(runningState, {
    attackerId: actorId,
    shape: strikeProfile?.enclosingTrailBurst === true ? 'burst' : aoeShape,
    rangeFt: aoeRangeFt,
    targetPos: strikeProfile?.bendableGroundPath === true ? (options?.targetPos ?? actorPos) : options?.targetPos,
    useGeometricShapeTiles: true,
    ...(strikeProfile?.aoeIgnoreWalls === true ? { requireLos: false } : {}),
    ...(excludeSelf ? { excludeSelf: true } : {}),
    ...(excludeAllies ? { excludeAllies: true } : {})
  });
  if (excludeSelf) {
    targetIds = targetIds.filter((tid) => tid !== actorId);
  }
  if (excludeAllies) {
    targetIds = targetIds.filter((tid) => isHostile(runningState, actorId, tid));
  }
  if (strikeProfile?.aoeTargetCondition !== undefined) {
    const atkSelfTags = actorEval?.selfTags ?? ctx.selfTags;
    targetIds = targetIds.filter((tid) => {
      const tEval = evaluateDnD35eEntityDAG(runningState, tid);
      const tDnd = getDnD35EntityData(runningState, tid);
      const relTags = buildAlignmentRelationalTags(rawDnd, tDnd);
      return matchesEntityTagCondition(
        strikeProfile.aoeTargetCondition!,
        Array.from(new Set([...(tEval?.selfTags ?? []), ...relTags])),
        strikeTags,
        atkSelfTags
      );
    });
  }
  if (strikeProfile?.enclosingTrailBurst === true || strikeProfile?.bendableGroundPath === true) {
    const center = options?.targetPos ?? actorPos;
    const extraIds = runningState.entities.filter((tid) => {
      if (tid === actorId) return false;
      if (targetIds.includes(tid)) return false;
      if (getComponent(runningState, tid, ComponentType.Death) !== undefined) return false;
      const f = getComponent(runningState, tid, ComponentType.Fighter) as FighterComponent | undefined;
      const p = getComponent(runningState, tid, ComponentType.Position) as PositionComponent | undefined;
      if (!f || f.hp <= 0 || !p) return false;
      if (strikeProfile?.aoeExcludeAllyTags === true && !isHostile(runningState, actorId, tid)) return false;
      return (
        measureFootprintToFootprintDistanceFt(
          center.x,
          center.y,
          1,
          1,
          p.x,
          p.y,
          p.footprintWidth ?? 1,
          p.footprintHeight ?? 1
        ) <= aoeRangeFt
      );
    });
    if (extraIds.length > 0) targetIds = [...targetIds, ...extraIds];
  }
  const saveType = strikeProfile?.aoeSaveType ?? maneuverDef.saveType ?? 'ref';
  const rawSaveEffect = strikeProfile?.aoeSaveEffect ?? maneuverDef.saveEffect ?? 'half';
  const saveEffect: 'negates' | 'half' | 'partial' | 'none' = rawSaveEffect === 'none' ? 'none' : rawSaveEffect;
  const damageTags = Array.from(new Set([...(maneuverDef.descriptors ?? []), 'maneuver', ...strikeTags]));

  const unifiedRes = executeUnifiedCapabilityEffects({
    state: runningState,
    casterId: actorId,
    casterLevel: initiatorLevel,
    targetPos: options?.targetPos ?? actorPos,
    targetIds,
    descriptor: {
      id: maneuverDef.id,
      name: maneuverDef.name,
      sourceOrigin: maneuverDef.sourceOrigin,
      description: maneuverDef.description,
      level: maneuverDef.level,
      school: maneuverDef.discipline,
      ...(maneuverDef.descriptors !== undefined ? { descriptors: maneuverDef.descriptors } : {}),
      classification: maneuverDef.classification,
      actionCost: maneuverDef.actionCost,
      rangeType: 'personal',
      ...(maneuverDef.aoeShape !== undefined ? { aoeShape: maneuverDef.aoeShape } : {}),
      aoeRadiusFt: aoeRangeFt,
      saveType,
      saveEffect,
      effectUnits: maneuverDef.effectUnits ?? [],
      tags: damageTags
    },
    castId: `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${maneuverDef.id}:${runningState.globalTurn}`,
    effectiveSaveDc: saveDc,
    casterAbilityMod: abilityMod,
    totalBab,
    ...(actorEval?.statModifiers !== undefined ? { casterStatModifiers: actorEval.statModifiers } : {}),
    casterSelfTags: actorEval?.selfTags ?? ctx.selfTags,
    ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {}),
    ...(effectiveAoeDamageDice !== undefined
      ? {
          aoeSavePayload: {
            damageDice: effectiveAoeDamageDice,
            damageTypes: [strikeProfile?.aoeDamageType ?? primaryStrike?.weaponDamageType ?? 'fire'],
            damageTags,
            saveType,
            saveEffect,
            saveDc,
            checkAntimagicCone: isOriginSuppressedByAntimagic(maneuverDef.classification),
            ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {})
          }
        }
      : {}),
    sysContent
  });

  let nextState = expendTacticalDeckCard(unifiedRes.state, actorId, deckId, maneuverDef.id).state;
  nextState = commitCapabilityActionCost(nextState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
    skipActionBudgetCheck: options?.skipActionBudgetCheck,
    consumedDualBoostLatch: costGate.consumedDualBoostLatch
  });
  return { state: nextState, success: true };
}

function findAdjacentLivingHostile(
  state: Readonly<GameState>,
  actorId: EntityId,
  actorPos: PositionComponent,
  excluded: ReadonlySet<EntityId>
): EntityId | undefined {
  for (const tid of state.entities) {
    if (tid === actorId || excluded.has(tid) || !isHostile(state, actorId, tid)) continue;
    if (getComponent(state, tid, ComponentType.Death) !== undefined) continue;
    const f = getComponent(state, tid, ComponentType.Fighter) as FighterComponent | undefined;
    const p = getComponent(state, tid, ComponentType.Position) as PositionComponent | undefined;
    if (!f || f.hp <= 0 || !p) continue;
    const dist = measureFootprintToFootprintDistanceFt(
      actorPos.x,
      actorPos.y,
      actorPos.footprintWidth ?? 1,
      actorPos.footprintHeight ?? 1,
      p.x,
      p.y,
      p.footprintWidth ?? 1,
      p.footprintHeight ?? 1
    );
    if (dist <= FEET_PER_GRID_SQUARE) return tid;
  }
  return undefined;
}

function executeMultiMoveThrowStrike(
  ctx: ManeuverTypeExecutionContext,
  deckId: string,
  initiatorLevel: number,
  costGate: { readonly allowed: true; readonly consumedDualBoostLatch: boolean }
): ManeuverInitiationResult {
  const { state, actorId, maneuverDef, options } = ctx;
  const cfg = maneuverDef.strikeProfile?.multiMoveThrow;
  const atkPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!cfg || !atkPos) return { state, success: false, reason: 'Missing position.' };
  const targetPos =
    options?.targetPos ??
    (ctx.targetEntityId !== undefined
      ? (getComponent(state, ctx.targetEntityId, ComponentType.Position) as PositionComponent | undefined)
      : undefined) ??
    atkPos;
  const modes = getEntityMovementModes(state, actorId);
  const landSpeedFt = computeActorTacticalLandSpeedFt(state, actorId, modes?.land);
  const maxSteps = Math.max(1, Math.floor((landSpeedFt * cfg.maxSpeedMultiplier) / FEET_PER_GRID_SQUARE));

  let runningState = state;
  let curPos = atkPos;
  let movedFt = 0;
  let lastTriggerFt = 0;
  const thrownIds = new Set<EntityId>();
  const riders = maneuverDef.strikeProfile?.weaponStrikeRiders ?? [];

  for (let s = 0; s < maxSteps; s++) {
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
    movedFt += FEET_PER_GRID_SQUARE;

    if (movedFt - lastTriggerFt >= cfg.stepIntervalFt) {
      const adjId = findAdjacentLivingHostile(runningState, actorId, curPos, thrownIds);
      if (adjId !== undefined) {
        lastTriggerFt = movedFt;
        thrownIds.add(adjId);
        const atkEval = evaluateDnD35eEntityDAG(runningState, actorId);
        const defEval = evaluateDnD35eEntityDAG(runningState, adjId);
        if (atkEval && defEval) {
          const bonusFromMove = Math.floor(movedFt / FEET_PER_GRID_SQUARE) * cfg.tripBonusPer5FtMoved;
          const boostedRiders = riders.map((r) =>
            r.kind === 'opposed_trip_throw' ? { ...r, checkBonus: r.checkBonus + bonusFromMove } : r
          );
          const tripRes = applyDeclarativeWeaponStrikeRidersOnHit({
            state: runningState,
            attackerId: actorId,
            defenderId: adjId,
            attackerData: getDnD35EntityData(runningState, actorId),
            attackerEval: atkEval,
            defenderEval: defEval,
            defenderSelfTags: defEval.selfTags,
            strikeWeaponTags: ['maneuver:strike', 'touch', `discipline:${maneuverDef.discipline}`],
            bypassTags: [],
            hitChain: {
              originatorEntityId: actorId,
              frames: [{ kind: 'action', actionId: maneuverDef.id, actorId }]
            },
            attackerWeaponRiders: boostedRiders,
            isCriticalConfirmed: false,
            forcedRiderSaveRoll: options?.forcedSaveRoll,
            newInstances: []
          });
          runningState = tripRes.state;
        }
      }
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

function executePathMoveStrike(
  ctx: ManeuverTypeExecutionContext,
  deckId: string,
  initiatorLevel: number,
  costGate: { readonly allowed: true; readonly consumedDualBoostLatch: boolean }
): ManeuverInitiationResult {
  const { state, actorId, maneuverDef, options } = ctx;
  const strikeProfile = maneuverDef.strikeProfile;
  const cfg = strikeProfile?.pathMoveStrike;
  const atkPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!cfg || !strikeProfile || !atkPos) return { state, success: false, reason: 'Missing position.' };
  const targetPos =
    options?.targetPos ??
    (ctx.targetEntityId !== undefined
      ? (getComponent(state, ctx.targetEntityId, ComponentType.Position) as PositionComponent | undefined)
      : undefined) ??
    atkPos;
  const modes = getEntityMovementModes(state, actorId);
  const landSpeedFt = computeActorTacticalLandSpeedFt(state, actorId, modes?.land);
  const maxSteps = Math.max(1, Math.floor((landSpeedFt * cfg.maxSpeedMultiplier) / FEET_PER_GRID_SQUARE));

  const strikeOverlay: StrikeManeuverOverlay = {
    maneuverId: maneuverDef.id,
    maneuverName: maneuverDef.name,
    initiatorLevel,
    disciplineId: maneuverDef.discipline,
    level: maneuverDef.level,
    classification: maneuverDef.classification,
    ...(strikeProfile.extraDamageDice !== undefined ? { extraDamageDice: strikeProfile.extraDamageDice } : {}),
    ...(strikeProfile.extraFlatDamage !== undefined ? { extraFlatDamage: strikeProfile.extraFlatDamage } : {}),
    ...(strikeProfile.targetFlatFooted ? { targetFlatFootedForStrike: true } : {}),
    ...(strikeProfile.weaponStrikeRiders.length ? { weaponStrikeRiders: strikeProfile.weaponStrikeRiders } : {}),
    ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {}),
    ...(options?.forcedDamageRolls !== undefined ? { forcedDamageRolls: options.forcedDamageRolls } : {})
  };

  let runningState = state;
  let curPos = atkPos;
  const struckIds = new Set<EntityId>();
  let strikesMade = 0;

  for (let s = 0; s < maxSteps; s++) {
    if (cfg.strikeAdjacentOnExit && (!cfg.singleStrikeDuringMove || strikesMade === 0)) {
      const adjId = findAdjacentLivingHostile(runningState, actorId, curPos, struckIds);
      if (adjId !== undefined) {
        struckIds.add(adjId);
        strikesMade += 1;
        runningState = resolveDnD35eMeleeAttack(
          runningState,
          { type: IntentType.MeleeAttack, entityId: actorId, defenderId: adjId },
          {
            skipActionBudgetCheck: true,
            forceSingleStrike: true,
            skipOffTurnReactions: true,
            strikeOverlay,
            ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {}),
            ...(options?.forcedDamageRolls !== undefined ? { forcedDamageRolls: options.forcedDamageRolls } : {})
          }
        ).state;
      }
    }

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

    if (cfg.singleStrikeDuringMove && strikesMade === 0) {
      const targetCand = ctx.targetEntityId ?? findAdjacentLivingHostile(runningState, actorId, curPos, struckIds);
      if (targetCand !== undefined && isTargetWithinMeleeReach(runningState, actorId, targetCand).inReach) {
        struckIds.add(targetCand);
        strikesMade += 1;
        runningState = resolveDnD35eMeleeAttack(
          runningState,
          { type: IntentType.MeleeAttack, entityId: actorId, defenderId: targetCand },
          {
            skipActionBudgetCheck: true,
            forceSingleStrike: true,
            skipOffTurnReactions: true,
            strikeOverlay,
            ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {}),
            ...(options?.forcedDamageRolls !== undefined ? { forcedDamageRolls: options.forcedDamageRolls } : {})
          }
        ).state;
      }
    }
  }

  if (cfg.preserveStealth) {
    runningState = applyStatusEffect(runningState, actorId, 'hidden', 1, actorId, undefined, {
      displayName: 'Hidden',
      polarity: 'buff',
      grantedTags: ['condition:hidden', 'concealment:stealth'],
      replaceExisting: true
    });
  }
  runningState = expendTacticalDeckCard(runningState, actorId, deckId, maneuverDef.id).state;
  runningState = commitCapabilityActionCost(runningState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
    skipActionBudgetCheck: options?.skipActionBudgetCheck,
    consumedDualBoostLatch: costGate.consumedDualBoostLatch
  });
  return { state: processDnD35eDamage(runningState), success: true };
}

/** Executes a Tome of Battle melee, charge, ranged-touch, or AoE Strike maneuver under Rule #22 `Validate → Execute → Commit`. */
export function executeStrikeUnit(ctx: ManeuverTypeExecutionContext): ManeuverInitiationResult {
  const { state, actorId, maneuverDef, rawDnd, sysContent, targetEntityId, options } = ctx;
  const strikeTags = ['maneuver:strike', `discipline:${maneuverDef.discipline}`];
  const costGate = checkInitiationActionCost(ctx, strikeTags);
  if ('result' in costGate) return costGate.result;

  const { deckId, initiatorLevel } = resolveOwningDeckAndIl(state, actorId, maneuverDef.id, rawDnd, sysContent);
  if (!deckId) {
    return blockManeuverInitiation(
      state,
      actorId,
      'Not Granted',
      `${maneuverDef.name} is not currently granted and ready to initiate.`
    );
  }

  const strikeProfile = maneuverDef.strikeProfile;
  if (strikeProfile?.trampleMoveStrike !== undefined) {
    return executeTrampleMoveStrike(ctx, deckId, initiatorLevel, costGate);
  }
  if (strikeProfile?.multiMoveThrow !== undefined) {
    return executeMultiMoveThrowStrike(ctx, deckId, initiatorLevel, costGate);
  }
  if (strikeProfile?.pathMoveStrike !== undefined) {
    return executePathMoveStrike(ctx, deckId, initiatorLevel, costGate);
  }
  if (strikeProfile?.rangedTouchAttack === true) {
    return executeManeuverRangedTouchStrike(ctx, deckId, initiatorLevel, costGate);
  }
  if (
    strikeProfile?.aoeDamageDice !== undefined ||
    (maneuverDef.aoeShape !== undefined && AOE_MANEUVER_SHAPES.has(maneuverDef.aoeShape))
  ) {
    return executeAoEStrike(ctx, deckId, initiatorLevel, costGate);
  }

  if (targetEntityId === undefined) {
    return blockManeuverInitiation(state, actorId, 'No Target', `${maneuverDef.name}: requires a target.`);
  }
  const targetFighter = getComponent(state, targetEntityId, ComponentType.Fighter) as FighterComponent | undefined;
  const targetStructural = getComponent(state, targetEntityId, ComponentType.Structural) as
    StructuralComponent | undefined;
  if (!targetFighter && targetStructural && !strikeProfile?.allowStructuralTarget) {
    return blockManeuverInitiation(state, actorId, 'Invalid Target', `${maneuverDef.name}: cannot target objects.`);
  }
  if (!targetFighter && !targetStructural) {
    return { state, success: false, reason: 'Invalid strike target.' };
  }

  const attackerEval = evaluateDnD35eEntityDAG(state, actorId);
  if (attackerEval && !attackerEval.canAttack) {
    return blockManeuverInitiation(
      state,
      actorId,
      'Total Defense',
      `Cannot initiate ${maneuverDef.name} while in Total Defense stance!`,
      MessageLogCategory.CombatMiss
    );
  }

  const defenderEvalForChecks = evaluateDnD35eEntityDAG(state, targetEntityId);
  const defenderDndForChecks = targetFighter ? getDnD35EntityData(state, targetEntityId) : undefined;
  const alignmentRelTags = defenderDndForChecks ? buildAlignmentRelationalTags(rawDnd, defenderDndForChecks) : [];
  const defenderTagsWithRel = Array.from(new Set([...(defenderEvalForChecks?.selfTags ?? []), ...alignmentRelTags]));

  if (strikeProfile?.targetCondition !== undefined) {
    if (
      !matchesEntityTagCondition(
        strikeProfile.targetCondition,
        defenderTagsWithRel,
        strikeTags,
        attackerEval?.selfTags ?? ctx.selfTags
      )
    ) {
      return blockManeuverInitiation(
        state,
        actorId,
        'Invalid Target',
        `${maneuverDef.name}: target does not meet required condition.`
      );
    }
  }

  if (strikeProfile?.occupyLargerTargetSquare === true && defenderDndForChecks) {
    const atkSize = attackerEval?.dagResult.effectiveSize ?? rawDnd.sizeCategory;
    const defSize = defenderEvalForChecks?.dagResult.effectiveSize ?? defenderDndForChecks.sizeCategory;
    if (!isSizeStrictlyLarger(defSize, atkSize)) {
      return blockManeuverInitiation(
        state,
        actorId,
        'Target Not Larger',
        `${maneuverDef.name}: target must be at least one size category larger than you.`
      );
    }
  }

  const hasChargeProfile = strikeProfile?.chargeProfile !== undefined;
  let thrownStrikeDelivery:
    { readonly distanceFt: number; readonly rangeIncrementFt: number; readonly weaponDice: string } | undefined;
  if (!hasChargeProfile) {
    const reachCheck = isTargetWithinMeleeReach(state, actorId, targetEntityId, attackerEval);
    if (!reachCheck.inReach) {
      const primaryWpn = attackerEval?.resolvedWeapons?.primaryWeapon;
      const allowThrownMatch = (attackerEval?.ruleOverrides ?? []).some(
        (r) =>
          r.ruleKey === DND35E_RULE_KEY.AllowThrownDisciplineStrikes &&
          (r.value === true || r.value === '*' || r.value === maneuverDef.discipline)
      );
      const thrownRangeInc = primaryWpn?.rangeIncrementFt;
      if (
        allowThrownMatch &&
        primaryWpn?.isThrown === true &&
        thrownRangeInc !== undefined &&
        thrownRangeInc > 0 &&
        reachCheck.distanceFt <= thrownRangeInc * 5
      ) {
        thrownStrikeDelivery = {
          distanceFt: reachCheck.distanceFt,
          rangeIncrementFt: thrownRangeInc,
          weaponDice: primaryWpn.weaponDice
        };
      } else {
        return blockManeuverInitiation(
          state,
          actorId,
          'Out of Reach',
          `${maneuverDef.name}: target is out of melee reach (${reachCheck.distanceFt} ft; reach ${reachCheck.band.maxReachFt} ft).`
        );
      }
    }
  }

  if (strikeProfile?.targetManufacturedWeaponOnly === true && !hasEquippedManufacturedWeapon(state, targetEntityId)) {
    return blockManeuverInitiation(
      state,
      actorId,
      'No Manufactured Weapon',
      `${maneuverDef.name}: target is not wielding a manufactured weapon.`
    );
  }

  if (strikeProfile?.dualWeaponStrike?.requireTwoWeapons) {
    const allowOffHandUnarmed = strikeProfile.dualWeaponStrike.allowOffHandUnarmed === true;
    const hasPrimary = attackerEval?.attackRoutine.strikes.some((s) => s.attackSource === 'manufactured_primary');
    const hasOffhand = attackerEval?.attackRoutine.strikes.some(
      (s) => s.attackSource === 'manufactured_offhand' || (allowOffHandUnarmed && s.isNaturalOrUnarmed)
    );
    const passesTwoWeapons = allowOffHandUnarmed
      ? hasPrimary === true || hasOffhand === true
      : hasPrimary === true && hasOffhand === true;
    if (!passesTwoWeapons) {
      return blockManeuverInitiation(
        state,
        actorId,
        'Two Weapons',
        `${maneuverDef.name}: requires wielding a weapon in each hand.`
      );
    }
  }

  if (strikeProfile?.targetManufacturedWeaponOnly === true) {
    const primaryStrike = attackerEval?.attackRoutine.strikes[0];
    const defenderEval = evaluateDnD35eEntityDAG(state, targetEntityId);
    const targetAc = defenderEval?.dagResult.acBreakdown.fullAC ?? 10;
    const atkBonus =
      (primaryStrike?.attackBonus ?? attackerEval?.dagResult.effectiveBab ?? 0) +
      (strikeProfile.attackBonusAll ?? 0) +
      (strikeProfile.attackPenaltyAll ?? 0) +
      resolveManeuverStatBonus(attackerEval, 'maneuver_strike_attack', strikeTags);
    const atkRoll = rollD20('attack', atkBonus, options?.forcedAttackRoll);
    const atkName = resolveEntityDisplayName(state, actorId, 'Initiator');
    const defName = resolveEntityDisplayName(state, targetEntityId, 'Target');
    const hit = atkRoll.naturalRoll === 20 || (atkRoll.naturalRoll !== 1 && atkRoll.total >= targetAc);
    let runningState = state;
    if (!hit) {
      runningState = addMessage(
        runningState,
        `[${maneuverDef.name} d20:${atkRoll.naturalRoll}+${atkBonus}=${atkRoll.total} vs AC ${targetAc}] ${atkName} misses ${defName}'s weapon.`,
        MessageLogCategory.CombatMiss
      );
    } else {
      runningState = addMessage(
        runningState,
        `[${maneuverDef.name} d20:${atkRoll.naturalRoll}+${atkBonus}=${atkRoll.total} vs AC ${targetAc}] ${atkName} strikes ${defName}'s weapon (no HP damage)!`,
        MessageLogCategory.CombatHit
      );
      const bundle = strikeProfile.willHalfPenaltyBundle;
      if (bundle) {
        const saveMod = resolveManeuverSaveAbilityMod(attackerEval, maneuverDef.saveDcAbility);
        const saveDc =
          10 + maneuverDef.level + saveMod + resolveManeuverStatBonus(attackerEval, 'maneuver_save_dc', strikeTags);
        const saveRes = resolveActorSavingThrow({
          state: runningState,
          entityId: targetEntityId,
          saveType: 'will',
          saveModifier: defenderEval?.dagResult.saves.will ?? 0,
          dc: saveDc,
          saveEffect: 'partial',
          sourceEntityId: actorId,
          ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
        });
        runningState = saveRes.state;
        const chosenMods = saveRes.success ? bundle.passedSaveModifiers : bundle.failedSaveModifiers;
        const sourcePath = `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${maneuverDef.id}:${bundle.statusId}`;
        const defData = getDnD35EntityData(runningState, targetEntityId);
        const newMods: StatModifier[] = chosenMods.map((m, idx) => ({
          targetStat: m.target,
          value: m.value,
          bonusType: m.type,
          sourceId: `${sourcePath}:${idx}`,
          sourcePath,
          origin: maneuverDef.classification
        }));
        runningState = setDnD35EntityData(runningState, targetEntityId, {
          ...defData,
          statModifiers: [...revokeModifiersByPathPrefix(defData.statModifiers ?? [], sourcePath), ...newMods]
        });
        runningState = applyStatusEffect(
          runningState,
          targetEntityId,
          bundle.statusId,
          bundle.durationRounds,
          actorId,
          undefined,
          {
            displayName: bundle.displayName,
            sourcePath,
            replaceExisting: true,
            polarity: 'debuff'
          }
        );
      }
    }
    runningState = expendTacticalDeckCard(runningState, actorId, deckId, maneuverDef.id).state;
    runningState = commitCapabilityActionCost(runningState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
      skipActionBudgetCheck: options?.skipActionBudgetCheck,
      consumedDualBoostLatch: costGate.consumedDualBoostLatch
    });
    return { state: runningState, success: true };
  }

  const preCheck = resolvePreAttackSkillCheckOutcome(state, actorId, targetEntityId, maneuverDef, options);
  if (preCheck.negated) {
    let failState = state;
    if (preCheck.log !== undefined) failState = addMessage(failState, preCheck.log.text, preCheck.log.category);
    failState = expendTacticalDeckCard(failState, actorId, deckId, maneuverDef.id).state;
    failState = commitCapabilityActionCost(failState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
      skipActionBudgetCheck: options?.skipActionBudgetCheck,
      consumedDualBoostLatch: costGate.consumedDualBoostLatch
    });
    return { state: failState, success: true };
  }

  let conditionalAttackBonus = 0;
  let conditionalExtraDice: string | undefined;
  if (strikeProfile?.conditionalTargetBonuses?.length) {
    for (const cb of strikeProfile.conditionalTargetBonuses) {
      if (
        matchesEntityTagCondition(
          cb.targetCondition,
          defenderTagsWithRel,
          strikeTags,
          attackerEval?.selfTags ?? ctx.selfTags
        )
      ) {
        conditionalAttackBonus += cb.attackBonus;
        if (cb.extraDamageDice) {
          conditionalExtraDice = conditionalExtraDice
            ? `${conditionalExtraDice}+${cb.extraDamageDice}`
            : cb.extraDamageDice;
        }
      }
    }
  }

  let workingState = state;
  let sacrificeAttackBonus = 0;
  let sacrificeExtraDice: string | undefined;
  let pendingConSacrificePts = 0;
  const conSacrificeCfg = strikeProfile?.voluntaryConSacrifice;
  if (conSacrificeCfg) {
    const doctrine = getComponent(workingState, actorId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const dialValue = doctrine?.settings?.[conSacrificeCfg.settingKey];
    const requestedPts = options?.voluntaryConSacrificePoints ?? (typeof dialValue === 'number' ? dialValue : 0);
    const maxPts = conSacrificeCfg.maxByInitiatorLevel ? initiatorLevel : Math.max(0, Math.floor(requestedPts));
    const clampedPts = Math.max(0, Math.min(maxPts, Math.floor(requestedPts)));
    if (clampedPts > 0) {
      pendingConSacrificePts = clampedPts;
      sacrificeAttackBonus = clampedPts * conSacrificeCfg.attackBonusPerPoint;
      sacrificeExtraDice = scaleDiceExpression(conSacrificeCfg.extraDamageDicePerPoint, clampedPts);
    }
  }

  const preLandMaxFt = strikeProfile?.preAttackSkillCheck?.onSuccessLandAdjacentToTargetMaxFt;
  if (preCheck.skillSucceeded === true && preLandMaxFt !== undefined) {
    const atkPos = getComponent(workingState, actorId, ComponentType.Position) as PositionComponent | undefined;
    const defPos = getComponent(workingState, targetEntityId, ComponentType.Position) as PositionComponent | undefined;
    if (atkPos && defPos) {
      const distFt = measureFootprintToFootprintDistanceFt(
        atkPos.x,
        atkPos.y,
        atkPos.footprintWidth ?? 1,
        atkPos.footprintHeight ?? 1,
        defPos.x,
        defPos.y,
        defPos.footprintWidth ?? 1,
        defPos.footprintHeight ?? 1
      );
      if (distFt <= preLandMaxFt) {
        const stepX =
          strikeProfile?.preAttackSkillCheck?.jumpOverTarget === true
            ? defPos.x + Math.sign(defPos.x - atkPos.x || 1)
            : defPos.x - Math.sign(defPos.x - atkPos.x || 1);
        const stepY =
          strikeProfile?.preAttackSkillCheck?.jumpOverTarget === true
            ? defPos.y + Math.sign(defPos.y - atkPos.y)
            : defPos.y - Math.sign(defPos.y - atkPos.y);
        const stepZ = atkPos.z ?? 0;
        const isPassableTile =
          isInMapBounds(workingState.map, stepX, stepY) &&
          evaluateTileTraversal(getTileDefAt(workingState, stepX, stepY), getEntityMovementModes(workingState, actorId))
            .passability !== 'solid_obstacle';
        const isTileOccupiedByOther = workingState.entities.some((eid) => {
          if (eid === actorId) return false;
          if (getComponent(workingState, eid, ComponentType.Death) !== undefined) return false;
          const f = getComponent(workingState, eid, ComponentType.Fighter) as FighterComponent | undefined;
          const p = getComponent(workingState, eid, ComponentType.Position) as PositionComponent | undefined;
          if (!f || f.hp <= 0 || !p || (p.z ?? 0) !== stepZ) return false;
          const w = p.footprintWidth ?? 1;
          const h = p.footprintHeight ?? 1;
          return stepX >= p.x && stepX < p.x + w && stepY >= p.y && stepY < p.y + h;
        });
        if (isPassableTile && !isTileOccupiedByOther) {
          workingState = addComponent(workingState, actorId, { ...atkPos, x: stepX, y: stepY });
        }
      }
    }
  }

  if (strikeProfile?.occupyLargerTargetSquare === true) {
    workingState = applyOccupyLargerTargetSquare(
      workingState,
      actorId,
      targetEntityId,
      maneuverDef.id,
      maneuverDef.name
    ).state;
  }

  const extraFlatAttack = resolveManeuverStatBonus(attackerEval, 'maneuver_strike_attack', strikeTags);
  const extraFlatDamage =
    (strikeProfile?.extraFlatDamage ?? 0) +
    resolveManeuverStatBonus(attackerEval, 'maneuver_strike_damage', strikeTags);
  const saveDcBonus = resolveManeuverStatBonus(attackerEval, 'maneuver_save_dc', strikeTags);
  const combinedAttackOffset =
    preCheck.attackBonusOffset +
    (strikeProfile?.dualWeaponStrike?.attackPenaltyAll ?? 0) +
    (strikeProfile?.attackPenaltyAll ?? 0) +
    (strikeProfile?.attackBonusAll ?? 0) +
    conditionalAttackBonus +
    sacrificeAttackBonus +
    extraFlatAttack;
  const diceParts = [
    preCheck.extraDamageDice ?? strikeProfile?.extraDamageDice,
    conditionalExtraDice,
    sacrificeExtraDice
  ].filter((d): d is string => d !== undefined && d.length > 0);
  const effectiveExtraDamageDice = diceParts.length > 0 ? diceParts.join('+') : undefined;
  const combinedDamageMult = (strikeProfile?.damageMultiplier ?? 1) * (preCheck.damageMultiplier ?? 1);
  const routineMode =
    strikeProfile?.dualWeaponStrike !== undefined &&
    (strikeProfile.attackRoutineMode === undefined || strikeProfile.attackRoutineMode === 'single')
      ? 'dual_weapon'
      : (strikeProfile?.attackRoutineMode ?? 'single');

  const strikeOverlay: StrikeManeuverOverlay = {
    maneuverId: maneuverDef.id,
    maneuverName: maneuverDef.name,
    initiatorLevel,
    disciplineId: maneuverDef.discipline,
    level: maneuverDef.level,
    classification: maneuverDef.classification,
    ...((maneuverDef.saveType ?? strikeProfile?.saveType)
      ? { saveType: maneuverDef.saveType ?? strikeProfile?.saveType }
      : {}),
    ...((maneuverDef.saveEffect ?? strikeProfile?.saveEffect)
      ? { saveEffect: maneuverDef.saveEffect ?? strikeProfile?.saveEffect }
      : {}),
    ...(maneuverDef.saveDcAbility !== undefined ? { saveDcAbility: maneuverDef.saveDcAbility } : {}),
    ...(effectiveExtraDamageDice !== undefined ? { extraDamageDice: effectiveExtraDamageDice } : {}),
    ...(extraFlatDamage !== 0 ? { extraFlatDamage } : {}),
    ...(combinedDamageMult !== 1 ? { damageMultiplier: combinedDamageMult } : {}),
    ...(saveDcBonus !== 0 ? { saveDcBonus } : {}),
    extraBypassTags: strikeProfile?.bypassesAllDrAndHardness ? [DR_BYPASS_KEY.All] : [],
    ...(strikeProfile?.bypassDamageReductionTypes?.length
      ? { bypassDamageReductionTypes: strikeProfile.bypassDamageReductionTypes }
      : {}),
    ...(strikeProfile?.convertsAllWeaponDamageType !== undefined
      ? { convertsAllWeaponDamageType: strikeProfile.convertsAllWeaponDamageType }
      : {}),
    ...(strikeProfile?.noStrengthBonus === true ? { noStrengthBonus: true } : {}),
    ...(strikeProfile?.dualD20ChoiceBonus !== undefined
      ? { dualD20ChoiceBonus: strikeProfile.dualD20ChoiceBonus }
      : {}),
    ...(strikeProfile?.skillReplacesDamage !== undefined
      ? { skillReplacesDamage: strikeProfile.skillReplacesDamage }
      : {}),
    ...(strikeProfile?.woundedTargetBonusDice !== undefined
      ? { woundedTargetBonusDice: strikeProfile.woundedTargetBonusDice }
      : {}),
    ...(strikeProfile?.postHitAoe !== undefined ? { postHitAoe: strikeProfile.postHitAoe } : {}),
    ...(maneuverDef.effectUnits?.length ? { effectUnits: maneuverDef.effectUnits } : {}),
    ...(strikeProfile?.reactiveTriggers?.length ? { reactiveTriggers: strikeProfile.reactiveTriggers } : {}),
    ...(strikeProfile?.onHitTargetStatus !== undefined ? { onHitTargetStatus: strikeProfile.onHitTargetStatus } : {}),
    ...(strikeProfile?.onHitHeal !== undefined ? { onHitHeal: strikeProfile.onHitHeal } : {}),
    ...(strikeProfile?.touchAttackOnly === true ? { touchAttackOnly: true } : {}),
    ...(strikeProfile?.dealsNoHpDamage === true ? { dealsNoHpDamage: true } : {}),
    ...(strikeProfile?.weaponStrikeRiders?.length ? { weaponStrikeRiders: strikeProfile.weaponStrikeRiders } : {}),
    ...(preCheck.flatFooted || strikeProfile?.targetFlatFooted === true ? { targetFlatFootedForStrike: true } : {}),
    ...(combinedAttackOffset !== 0 ? { attackBonusOffset: combinedAttackOffset } : {}),
    ...(preCheck.critConfirmBonusOffset !== undefined
      ? { critConfirmBonusOffset: preCheck.critConfirmBonusOffset }
      : {}),
    ...(preCheck.skillRollTotal !== undefined ? { preAttackSkillRollTotal: preCheck.skillRollTotal } : {}),
    ...(preCheck.skillSucceeded !== undefined ? { preAttackSkillSucceeded: preCheck.skillSucceeded } : {}),
    ...(options?.preferredHealRecipientId !== undefined
      ? { preferredHealRecipientId: options.preferredHealRecipientId }
      : {}),
    ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {}),
    ...(options?.forcedDamageRolls !== undefined ? { forcedDamageRolls: options.forcedDamageRolls } : {})
  };

  const deferredStrikeManeuver = {
    deckId,
    maneuverId: maneuverDef.id,
    actionCost: maneuverDef.actionCost,
    ...(costGate.consumedDualBoostLatch ? { consumedDualBoostLatch: true } : {}),
    ...(options?.skipActionBudgetCheck === true ? { skipActionBudgetCheck: true } : {}),
    ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {}),
    ...(options?.forcedPreAttackSkillRoll !== undefined
      ? { forcedPreAttackSkillRoll: options.forcedPreAttackSkillRoll }
      : {}),
    ...(options?.preferredHealRecipientId !== undefined
      ? { preferredHealRecipientId: options.preferredHealRecipientId }
      : {})
  };

  const applySelfBundle = (s: GameState): GameState => {
    const selfRider = strikeProfile?.onInitiateSelfStatusBundle;
    if (!selfRider) return s;
    const selfEvalAfter = evaluateDnD35eEntityDAG(s, actorId);
    if (!selfEvalAfter) return s;
    return applyDeclarativeWeaponStrikeRidersOnHit({
      state: s,
      attackerId: actorId,
      defenderId: actorId,
      attackerData: getDnD35EntityData(s, actorId),
      attackerEval: selfEvalAfter,
      defenderEval: selfEvalAfter,
      defenderSelfTags: selfEvalAfter.selfTags,
      strikeWeaponTags: strikeTags,
      bypassTags: [],
      hitChain: {
        originatorEntityId: actorId,
        frames: [{ kind: 'action', actionId: maneuverDef.id, actorId }]
      },
      attackerWeaponRiders: [selfRider],
      isCriticalConfirmed: false,
      forcedRiderSaveRoll: options?.forcedSaveRoll,
      newInstances: []
    }).state;
  };

  if (strikeProfile?.chargeProfile) {
    const chargeRes = executeDnD35eChargeAction(workingState, actorId, targetEntityId, {
      ...(options?.chargeWaypointPos
        ? { waypointPos: { x: options.chargeWaypointPos.x, y: options.chargeWaypointPos.y } }
        : {}),
      chargeProfileOverride: strikeProfile.chargeProfile,
      ...(options?.skipChargeMovementOnReplay === true ? { skipChargeMovementOnReplay: true } : {}),
      skipActionBudgetCheck: true,
      strikeOverlay,
      attackRoutineMode: routineMode,
      ...(options?.skipOffTurnReactions === true ? { skipOffTurnReactions: true } : {}),
      ...(options?.defenseAcFloor !== undefined ? { defenseAcFloor: options.defenseAcFloor } : {}),
      ...(options?.extraDefenderAcBonus !== undefined ? { extraDefenderAcBonus: options.extraDefenderAcBonus } : {}),
      ...(options?.incomingDamageMultiplier !== undefined
        ? { incomingDamageMultiplier: options.incomingDamageMultiplier }
        : {}),
      ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {}),
      ...(options?.forcedDamageRolls !== undefined ? { forcedDamageRolls: options.forcedDamageRolls } : {}),
      deferredStrikeManeuver
    });
    if (!chargeRes.success) return { state, success: false };
    if (chargeRes.deferred === true) return { state: chargeRes.state, success: true, deferred: true };
    let runningState = chargeRes.state;
    if (pendingConSacrificePts > 0) {
      runningState = applyDnD35eAbilityLossToActor(
        runningState,
        actorId,
        [{ ability: 'con', kind: 'damage', amount: pendingConSacrificePts }],
        { killerId: actorId }
      ).state;
    }
    runningState = applySelfBundle(runningState);
    if (preCheck.log !== undefined) runningState = addMessage(runningState, preCheck.log.text, preCheck.log.category);
    runningState = expendTacticalDeckCard(runningState, actorId, deckId, maneuverDef.id).state;
    runningState = commitCapabilityActionCost(runningState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
      skipActionBudgetCheck: options?.skipActionBudgetCheck,
      consumedDualBoostLatch: costGate.consumedDualBoostLatch
    });
    return { state: processDnD35eDamage(runningState), success: true };
  }

  if (thrownStrikeDelivery !== undefined) {
    const primaryWpn = attackerEval?.resolvedWeapons?.primaryWeapon;
    const rangedRes = resolveDnD35eRangedAttack(workingState, actorId, targetEntityId, {
      distanceFt: thrownStrikeDelivery.distanceFt,
      rangeIncrementFt: thrownStrikeDelivery.rangeIncrementFt,
      weaponCategory: 'thrown',
      weaponDice: thrownStrikeDelivery.weaponDice,
      ...(primaryWpn?.weaponDamageType !== undefined ? { damageType: primaryWpn.weaponDamageType } : {}),
      ...(primaryWpn?.critThreatMin !== undefined ? { critThreatMin: primaryWpn.critThreatMin } : {}),
      ...(primaryWpn?.critMultiplier !== undefined ? { critMultiplier: primaryWpn.critMultiplier } : {}),
      ...(primaryWpn?.isReturning === true ? { returning: true } : {}),
      forceSingleShot: true,
      ...(combinedAttackOffset !== 0 ? { extraAttackBonus: combinedAttackOffset } : {}),
      ...(extraFlatDamage !== 0 ? { extraFlatDamage } : {}),
      ...(effectiveExtraDamageDice !== undefined ? { extraDamageDice: effectiveExtraDamageDice } : {}),
      ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {})
    });
    if (!rangedRes.allowed) return { state, success: false };
    let thrownState = rangedRes.state;
    if (pendingConSacrificePts > 0) {
      thrownState = applyDnD35eAbilityLossToActor(
        thrownState,
        actorId,
        [{ ability: 'con', kind: 'damage', amount: pendingConSacrificePts }],
        { killerId: actorId }
      ).state;
    }
    thrownState = applySelfBundle(thrownState);
    if (preCheck.log !== undefined) thrownState = addMessage(thrownState, preCheck.log.text, preCheck.log.category);
    thrownState = expendTacticalDeckCard(thrownState, actorId, deckId, maneuverDef.id).state;
    thrownState = commitCapabilityActionCost(thrownState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
      skipActionBudgetCheck: options?.skipActionBudgetCheck,
      consumedDualBoostLatch: costGate.consumedDualBoostLatch
    });
    return { state: processDnD35eDamage(thrownState), success: true };
  }

  const targetList = resolveStrikeMultiTargets(
    workingState,
    actorId,
    targetEntityId,
    strikeProfile?.multiTargetMode ?? 'single',
    attackerEval,
    strikeProfile?.adjacentOnly ?? false
  );
  let runningState = workingState;
  let anySucceeded = false;
  for (let i = 0; i < targetList.length; i++) {
    const tid = targetList[i]!;
    const meleeRes = resolveDnD35eMeleeAttack(
      runningState,
      { type: IntentType.MeleeAttack, entityId: actorId, defenderId: tid },
      {
        skipActionBudgetCheck: true,
        forceSingleStrike: routineMode === 'single',
        ...(routineMode === 'dual_weapon' ? { dualWeaponStrike: true } : {}),
        ...(strikeProfile?.extraFullBabAttacks !== undefined
          ? { extraFullBabAttacks: strikeProfile.extraFullBabAttacks }
          : {}),
        attackRoutineMode: routineMode,
        allowStructuralTarget: strikeProfile?.allowStructuralTarget ?? false,
        enforceReach: true,
        strikeOverlay,
        ...(i > 0 || options?.skipOffTurnReactions === true ? { skipOffTurnReactions: true } : {}),
        ...(i === 0 && options?.defenseAcFloor !== undefined ? { defenseAcFloor: options.defenseAcFloor } : {}),
        ...(i === 0 && options?.extraDefenderAcBonus !== undefined
          ? { extraDefenderAcBonus: options.extraDefenderAcBonus }
          : {}),
        ...(options?.incomingDamageMultiplier !== undefined
          ? { incomingDamageMultiplier: options.incomingDamageMultiplier }
          : {}),
        ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {}),
        ...(options?.forcedDamageRolls !== undefined ? { forcedDamageRolls: options.forcedDamageRolls } : {}),
        ...(i === 0 ? { deferredStrikeManeuver } : {})
      }
    );
    runningState = meleeRes.state;
    if (meleeRes.deferred === true) return { state: runningState, success: true, deferred: true };
    if (meleeRes.success) anySucceeded = true;
  }
  if (!anySucceeded) return { state, success: false };

  if (pendingConSacrificePts > 0) {
    runningState = applyDnD35eAbilityLossToActor(
      runningState,
      actorId,
      [{ ability: 'con', kind: 'damage', amount: pendingConSacrificePts }],
      { killerId: actorId }
    ).state;
  }
  runningState = applySelfBundle(runningState);
  if (preCheck.log !== undefined) runningState = addMessage(runningState, preCheck.log.text, preCheck.log.category);
  runningState = expendTacticalDeckCard(runningState, actorId, deckId, maneuverDef.id).state;
  runningState = commitCapabilityActionCost(runningState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
    skipActionBudgetCheck: options?.skipActionBudgetCheck,
    consumedDualBoostLatch: costGate.consumedDualBoostLatch
  });
  return { state: processDnD35eDamage(runningState), success: true };
}
