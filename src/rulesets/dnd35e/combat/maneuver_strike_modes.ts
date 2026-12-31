/**
 * @file Modular Tome of Battle Strike mode helpers:
 * pre-attack skill checks (fixed DC / target AC / multipliers / negates), multi-target reach selection
 * reusing `resolveWhirlwindTargets`, `postHitAoe` blast resolution routed through `executeUnifiedCapabilityEffects`,
 * and ranged-touch strike execution reusing `resolveRangedTouchAttackRoll`.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { expendTacticalDeckCard } from '../../../systems/tactical_deck.system.ts';
import { ComponentType, type FighterComponent, type PositionComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { commitCapabilityActionCost, type CapabilityActionCost } from '../capabilities/capability_action_economy.ts';
import { executeUnifiedCapabilityEffects } from '../capabilities/capability_effect_bridge.ts';
import { processDnD35eDamage } from '../cartridge/dnd35e_damage_processor.ts';
import { evaluateDnD35eEntityDAG, type DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_MANEUVER_KEY } from '../constants/protocol_keys.constants.ts';
import { isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import { rollD20 } from '../math/dice.ts';
import { isOriginSuppressedByAntimagic } from '../modifiers/capability_units.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { getDnD35eActorSkillModifier } from '../skills/trade_social_checks.ts';
import {
  isTargetWithinMeleeReach,
  measureFootprintToFootprintDistanceFt,
  resolveActorMeleeReachBand
} from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE, measureFootprintToFootprintDistance3DFt } from '../spatial/grid_geometry.ts';
import type {
  DnD35ManeuverDefinition,
  DnD35ManeuverStrikeProfile,
  DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { resolveAoESaveTargetIds } from './aoe_save_payload_engine.ts';
import { resolveRangedTouchAttackRoll } from './attack_roll.ts';
import { resolveWhirlwindTargets } from './cleave_whirlwind.ts';
import {
  blockManeuverInitiation,
  resolveManeuverRangeFt,
  resolveManeuverSaveAbilityMod,
  resolveManeuverStatBonus,
  type ManeuverInitiationOptions,
  type ManeuverInitiationResult,
  type ManeuverTypeExecutionContext
} from './maneuver_initiation_helpers.ts';
import { queueAndProcessStrikeDamage } from './strike_shared_phases.ts';

/** Resolved outcome of a `strikeProfile.preAttackSkillCheck` evaluation. */
export interface PreAttackSkillCheckOutcome {
  readonly negated: boolean;
  readonly flatFooted: boolean;
  readonly extraDamageDice?: string | undefined;
  readonly attackBonusOffset: number;
  readonly critConfirmBonusOffset?: number | undefined;
  readonly damageMultiplier?: number | undefined;
  readonly skillRollTotal?: number | undefined;
  readonly skillSucceeded?: boolean | undefined;
  readonly log?: { readonly text: string; readonly category: MessageLogCategory } | undefined;
}

/** Evaluates `preAttackSkillCheck` supporting `dcMode: 'target_ac' | 'fixed'`, bonus, multiplier, and negate-on-fail. */
export function resolvePreAttackSkillCheckOutcome(
  state: Readonly<GameState>,
  actorId: EntityId,
  targetEntityId: EntityId,
  maneuverDef: DnD35ManeuverDefinition,
  options?: ManeuverInitiationOptions
): PreAttackSkillCheckOutcome {
  const preSkillCheck = maneuverDef.strikeProfile?.preAttackSkillCheck;
  if (!preSkillCheck) {
    return { negated: false, flatFooted: false, attackBonusOffset: 0 };
  }
  const defenderEval = evaluateDnD35eEntityDAG(state, targetEntityId);
  const dc =
    preSkillCheck.dcMode === 'fixed'
      ? (preSkillCheck.fixedDc ?? 15)
      : (defenderEval?.dagResult.acBreakdown.fullAC ?? 10);
  const dcLabel = preSkillCheck.dcMode === 'fixed' ? `DC ${dc}` : `AC ${dc}`;
  const skillMod = getDnD35eActorSkillModifier(state, actorId, preSkillCheck.skillId);
  const skillRoll = rollD20('skill_check', skillMod, options?.forcedPreAttackSkillRoll);
  if (skillRoll.total >= dc) {
    return {
      negated: false,
      flatFooted: preSkillCheck.onSuccessFlatFooted,
      ...(preSkillCheck.onSuccessExtraDamageDice !== undefined
        ? { extraDamageDice: preSkillCheck.onSuccessExtraDamageDice }
        : {}),
      attackBonusOffset: preSkillCheck.onSuccessAttackBonus ?? 0,
      ...(preSkillCheck.onSuccessCritConfirmBonus !== undefined
        ? { critConfirmBonusOffset: preSkillCheck.onSuccessCritConfirmBonus }
        : {}),
      ...(preSkillCheck.onSuccessDamageMultiplier !== undefined
        ? { damageMultiplier: preSkillCheck.onSuccessDamageMultiplier }
        : {}),
      skillRollTotal: skillRoll.total,
      skillSucceeded: true,
      log: {
        text: `${maneuverDef.name} (${preSkillCheck.skillId} ${skillRoll.total} vs ${dcLabel}): Success!`,
        category: MessageLogCategory.CombatHit
      }
    };
  }
  if (preSkillCheck.onFailureNegatesAttack === true) {
    return {
      negated: true,
      flatFooted: false,
      attackBonusOffset: 0,
      skillRollTotal: skillRoll.total,
      skillSucceeded: false,
      log: {
        text: `${maneuverDef.name} (${preSkillCheck.skillId} ${skillRoll.total} vs ${dcLabel}): Failed — strike negated.`,
        category: MessageLogCategory.CombatMiss
      }
    };
  }
  return {
    negated: false,
    flatFooted: false,
    attackBonusOffset: preSkillCheck.onFailureAttackPenalty,
    skillRollTotal: skillRoll.total,
    skillSucceeded: false,
    log: {
      text: `${maneuverDef.name} (${preSkillCheck.skillId} ${skillRoll.total} vs ${dcLabel}): Failed (${preSkillCheck.onFailureAttackPenalty} attack penalty).`,
      category: MessageLogCategory.CombatMiss
    }
  };
}

/** Resolves target list for `multiTargetMode` reusing `resolveWhirlwindTargets` and canonical `isHostile`. */
export function resolveStrikeMultiTargets(
  state: Readonly<GameState>,
  actorId: EntityId,
  primaryTargetId: EntityId,
  mode: DnD35ManeuverStrikeProfile['multiTargetMode'],
  attackerEval: DnD35EntityDAGResult | null | undefined,
  adjacentOnly = false
): ReadonlyArray<EntityId> {
  if (mode === 'single') return [primaryTargetId];
  const atkPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!atkPos) return [primaryTargetId];
  const reachBand = resolveActorMeleeReachBand(state, actorId, attackerEval ?? undefined);
  const candidates: Array<{ readonly entityId: number; readonly pos: { readonly x: number; readonly y: number } }> = [];
  for (const id of state.entities) {
    if (id === actorId || !isHostile(state, actorId, id)) continue;
    const f = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
    const p = getComponent(state, id, ComponentType.Position) as PositionComponent | undefined;
    if (!f || f.hp <= 0 || !p) continue;
    candidates.push({ entityId: id, pos: { x: p.x, y: p.y } });
  }
  const inReach = resolveWhirlwindTargets(atkPos, reachBand.maxReachFt, candidates) as EntityId[];
  const verifiedInReach = inReach.filter((id) => {
    if (!isTargetWithinMeleeReach(state, actorId, id, attackerEval ?? undefined).inReach) return false;
    if (!adjacentOnly || mode !== 'all_in_reach') return true;
    const targetPos = getComponent(state, id, ComponentType.Position) as PositionComponent | undefined;
    if (!targetPos) return false;
    return (
      measureFootprintToFootprintDistanceFt(
        atkPos.x,
        atkPos.y,
        atkPos.footprintWidth ?? 1,
        atkPos.footprintHeight ?? 1,
        targetPos.x,
        targetPos.y,
        targetPos.footprintWidth ?? 1,
        targetPos.footprintHeight ?? 1
      ) <= FEET_PER_GRID_SQUARE
    );
  });
  const ordered = [primaryTargetId, ...verifiedInReach.filter((id) => id !== primaryTargetId)];
  return mode === 'up_to_two_in_reach' ? ordered.slice(0, 2) : ordered;
}

/** Resolves `postHitAoe` burst/cone/line damage and `effectUnits` via `executeUnifiedCapabilityEffects`. */
export function executeManeuverPostHitAoe(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly centerTargetId: EntityId;
  readonly maneuverId: string;
  readonly maneuverName: string;
  readonly disciplineId?: string | undefined;
  readonly level?: number | undefined;
  readonly initiatorLevel: number;
  readonly classification?: 'ex' | 'su' | undefined;
  readonly saveDc: number;
  readonly casterAbilityMod: number;
  readonly totalBab: number;
  readonly casterSelfTags: ReadonlyArray<string>;
  readonly postHitAoe: NonNullable<DnD35ManeuverStrikeProfile['postHitAoe']>;
  readonly sysContent?: DnD35SystemContent | null | undefined;
  readonly forcedSaveRoll?: number | undefined;
}): GameState {
  const { attackerId, centerTargetId, maneuverId, maneuverName, postHitAoe, saveDc } = params;
  const classification = params.classification ?? 'ex';
  if (isOriginSuppressedByAntimagic(classification) && isEntityInAntimagicZone(params.state, attackerId)) {
    return params.state;
  }
  const originEntityId = postHitAoe.centerOn === 'attacker' ? attackerId : centerTargetId;
  const centerPos = getComponent(params.state, originEntityId, ComponentType.Position) as PositionComponent | undefined;
  if (!centerPos) return params.state;

  const defenderSize =
    postHitAoe.radiusFtByTargetSize !== undefined
      ? evaluateDnD35eEntityDAG(params.state, centerTargetId)?.dagResult.effectiveSize
      : undefined;
  const effectiveRadiusFt =
    (defenderSize !== undefined ? postHitAoe.radiusFtByTargetSize?.[defenderSize] : undefined) ?? postHitAoe.radiusFt;

  const candidateIds = resolveAoESaveTargetIds(params.state, {
    attackerId,
    shape: postHitAoe.shape,
    rangeFt: effectiveRadiusFt,
    targetPos: centerPos,
    useGeometricShapeTiles: true,
    excludeSelf: postHitAoe.excludeSelf,
    excludeAllies: postHitAoe.excludeAllies
  }).filter((tid) => {
    if (postHitAoe.excludeSelf && tid === attackerId) return false;
    if (postHitAoe.excludeAllies && tid !== attackerId && !isHostile(params.state, attackerId, tid)) return false;
    return true;
  });
  if (candidateIds.length === 0) return params.state;

  const tags = [
    'maneuver:aoe',
    'maneuver:strike',
    ...(params.disciplineId ? [`discipline:${params.disciplineId}`] : [])
  ];
  const saveType = postHitAoe.saveType;
  const saveEffect = postHitAoe.saveEffect;
  return executeUnifiedCapabilityEffects({
    state: params.state,
    casterId: attackerId,
    casterLevel: params.initiatorLevel,
    targetPos: centerPos,
    targetIds: candidateIds,
    descriptor: {
      id: `${maneuverId}:post_hit_aoe`,
      name: maneuverName,
      sourceOrigin: 'non_srd',
      description: maneuverName,
      level: params.level ?? 1,
      school: params.disciplineId ?? 'martial',
      classification,
      actionCost: 'standard',
      rangeType: 'fixed',
      aoeShape: postHitAoe.shape,
      aoeRadiusFt: effectiveRadiusFt,
      ...(saveType !== undefined ? { saveType } : {}),
      saveEffect,
      effectUnits: postHitAoe.effectUnits,
      tags
    },
    castId: `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${maneuverId}:aoe:${params.state.globalTurn}`,
    effectiveSaveDc: saveDc,
    casterAbilityMod: params.casterAbilityMod,
    totalBab: params.totalBab,
    casterSelfTags: params.casterSelfTags,
    ...(params.forcedSaveRoll !== undefined ? { forcedSaveRoll: params.forcedSaveRoll } : {}),
    ...(postHitAoe.damageDice !== undefined
      ? {
          aoeSavePayload: {
            damageDice: postHitAoe.damageDice,
            damageTypes: [postHitAoe.damageType ?? 'fire'],
            damageTags: tags,
            saveType: saveType ?? 'ref',
            saveEffect,
            saveDc,
            checkAntimagicCone: isOriginSuppressedByAntimagic(classification),
            ...(params.forcedSaveRoll !== undefined ? { forcedSaveRoll: params.forcedSaveRoll } : {})
          }
        }
      : {}),
    ...(params.sysContent ? { sysContent: params.sysContent } : {})
  }).state;
}

/** Resolves a `rangedTouchAttack: true` martial strike via `resolveRangedTouchAttackRoll`. */
export function executeManeuverRangedTouchStrike(
  ctx: ManeuverTypeExecutionContext,
  deckId: string,
  initiatorLevel: number,
  costGate: { readonly allowed: true; readonly consumedDualBoostLatch: boolean }
): ManeuverInitiationResult {
  const { state, actorId, maneuverDef, rawDnd, sysContent, targetEntityId, options } = ctx;
  if (targetEntityId === undefined) {
    return blockManeuverInitiation(state, actorId, 'No Target', `${maneuverDef.name}: requires a target.`);
  }
  const defFighter = getComponent(state, targetEntityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!defFighter || defFighter.hp <= 0) {
    return blockManeuverInitiation(state, actorId, 'Invalid Target', `${maneuverDef.name}: requires a living target.`);
  }
  const atkPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  const defPos = getComponent(state, targetEntityId, ComponentType.Position) as PositionComponent | undefined;
  if (!atkPos || !defPos) return { state, success: false, reason: 'Missing position.' };
  const rangeFt = resolveManeuverRangeFt(maneuverDef, initiatorLevel);
  const distFt = measureFootprintToFootprintDistance3DFt(atkPos, defPos);
  if (distFt > rangeFt) {
    return blockManeuverInitiation(
      state,
      actorId,
      'Out of Range',
      `${maneuverDef.name}: target is ${distFt} ft away (range ${rangeFt} ft).`
    );
  }
  const actorEval = evaluateDnD35eEntityDAG(state, actorId);
  if (actorEval && !actorEval.canAttack) {
    return blockManeuverInitiation(
      state,
      actorId,
      'Total Defense',
      `Cannot initiate ${maneuverDef.name} while in Total Defense stance!`,
      MessageLogCategory.CombatMiss
    );
  }
  const defenderEval = evaluateDnD35eEntityDAG(state, targetEntityId);
  const strikeTags = ['maneuver:strike', 'ranged', 'touch', `discipline:${maneuverDef.discipline}`];
  const sp = maneuverDef.strikeProfile;
  if (
    sp?.targetCondition !== undefined &&
    !matchesEntityTagCondition(
      sp.targetCondition,
      defenderEval?.selfTags ?? [],
      strikeTags,
      actorEval?.selfTags ?? ctx.selfTags
    )
  ) {
    return blockManeuverInitiation(
      state,
      actorId,
      'Invalid Target',
      `${maneuverDef.name}: target does not meet required condition.`
    );
  }
  const dexMod = actorEval?.dagResult.effectiveAbilityModifiers.dex ?? 0;
  const totalBab = aggregateProgressionChassis(
    rawDnd.tracks,
    actorEval?.dagResult.effectiveAbilityModifiers.con ?? 0,
    rawDnd.levelAdjustment ?? 0
  ).totalBab;
  const atkBonus = totalBab + dexMod + resolveManeuverStatBonus(actorEval, 'maneuver_strike_attack', strikeTags);
  const touchAc = defenderEval?.dagResult.acBreakdown.touchAC ?? 10;
  const dmgType = sp?.convertsAllWeaponDamageType ?? sp?.aoeDamageType ?? 'untyped';
  const roll = resolveRangedTouchAttackRoll({
    attackBonus: atkBonus,
    targetTouchAC: touchAc,
    damageDice: sp?.extraDamageDice ?? '1d6',
    flatDamageBonus:
      (sp?.extraFlatDamage ?? 0) + resolveManeuverStatBonus(actorEval, 'maneuver_strike_damage', strikeTags),
    ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {})
  });
  let runningState = state;
  const atkName = resolveEntityDisplayName(runningState, actorId, 'Initiator');
  const defName = resolveEntityDisplayName(runningState, targetEntityId, 'Target');
  if (roll.hit) {
    runningState = queueAndProcessStrikeDamage({
      state: runningState,
      attackerId: actorId,
      defenderId: targetEntityId,
      entries: [{ baseAmount: roll.totalDamage, tags: ['ranged', 'touch', dmgType, ...strikeTags] }],
      processImmediately: false
    }).state;
    if (maneuverDef.effectUnits?.length) {
      const saveMod = resolveManeuverSaveAbilityMod(actorEval, maneuverDef.saveDcAbility);
      const saveDc =
        10 + maneuverDef.level + saveMod + resolveManeuverStatBonus(actorEval, 'maneuver_save_dc', strikeTags);
      runningState = executeUnifiedCapabilityEffects({
        state: runningState,
        casterId: actorId,
        casterLevel: initiatorLevel,
        targetPos: defPos,
        targetIds: [targetEntityId],
        descriptor: {
          id: maneuverDef.id,
          name: maneuverDef.name,
          sourceOrigin: maneuverDef.sourceOrigin,
          description: maneuverDef.description,
          level: maneuverDef.level,
          school: maneuverDef.discipline,
          classification: maneuverDef.classification,
          actionCost: maneuverDef.actionCost,
          rangeType: 'fixed',
          ...(maneuverDef.saveType !== undefined ? { saveType: maneuverDef.saveType } : {}),
          ...(maneuverDef.saveEffect !== undefined ? { saveEffect: maneuverDef.saveEffect } : {}),
          effectUnits: maneuverDef.effectUnits,
          tags: strikeTags
        },
        castId: `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${maneuverDef.id}:${runningState.globalTurn}`,
        effectiveSaveDc: saveDc,
        casterAbilityMod: saveMod,
        totalBab,
        casterSelfTags: actorEval?.selfTags ?? ctx.selfTags,
        ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {}),
        sysContent
      }).state;
    }
    runningState = addMessage(
      runningState,
      `[Ranged Touch d20:${roll.naturalAttackRoll}+${atkBonus}=${roll.totalAttackRoll} vs Touch AC ${touchAc}] ${atkName}'s ${maneuverDef.name} hits ${defName} for ${roll.totalDamage} ${dmgType} damage!`,
      MessageLogCategory.CombatHit
    );
  } else {
    runningState = addMessage(
      runningState,
      `[Ranged Touch d20:${roll.naturalAttackRoll}+${atkBonus}=${roll.totalAttackRoll} vs Touch AC ${touchAc}] ${atkName}'s ${maneuverDef.name} misses ${defName}!`,
      MessageLogCategory.CombatMiss
    );
  }
  runningState = expendTacticalDeckCard(runningState, actorId, deckId, maneuverDef.id).state;
  runningState = commitCapabilityActionCost(runningState, actorId, maneuverDef.actionCost as CapabilityActionCost, {
    skipActionBudgetCheck: options?.skipActionBudgetCheck,
    consumedDualBoostLatch: costGate.consumedDualBoostLatch
  });
  return { state: processDnD35eDamage(runningState), success: true };
}
