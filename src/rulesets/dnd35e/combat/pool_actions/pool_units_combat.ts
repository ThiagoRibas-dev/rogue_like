import { AttackDeliveryKind } from '../../../../constants/friendly_fire.constants.ts';
import { CONSOLE_EFFECT_TAG } from '../../../../constants/protocol_keys.constants.ts';
import { addComponent, getComponent } from '../../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../../core/ecs/ecs_display.ts';
import { canAttackHarmTarget } from '../../../../systems/combat/friendly_fire.ts';
import { queueDamageInstance } from '../../../../systems/combat/damage_queue.ts';
import { addFloatingText } from '../../../../systems/damage.system.ts';
import { reportActorActionBlocked } from '../../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../../systems/reaction.system.ts';
import { applyStatusEffect } from '../../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FactionComponent,
  type FighterComponent,
  type PositionComponent
} from '../../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import { isHostile } from '../../../../utils/faction.ts';
import { getTileDefAt, isInMapBounds } from '../../../../map/map_accessor.ts';
import { processDnD35eDamage } from '../../cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../cartridge/dnd35e_dag_adapter.ts';
import { resolveDnD35eNegativeHpProfile } from '../../cartridge/dnd35e_downed_state.ts';
import { enforceSummonControlBudget } from '../../companions/companion_spawning.ts';
import {
  buildBypassTag,
  DND35E_IMMUNITY_KEY,
  DND35E_POOL_TAG,
  DND35E_SCALING_POOL_KEY,
  DR_BYPASS_KEY
} from '../../constants/protocol_keys.constants.ts';
import { evaluateDiceExpression, rollD20 } from '../../math/dice.ts';
import { DND35E_BASE_AC } from '../../modifiers.ts';
import { resolveTypedModifiers } from '../../modifiers/stacking_engine.ts';
import { resolveEffectiveDomainLevel } from '../../progression.ts';
import { buildCombatRuleOverridesFromActiveRules } from '../../progression/ledger_modifiers.ts';
import { hasActorImmunity, projectDnD35ActorSemanticTags } from '../../semantic_tags.ts';
import { evaluateSpatialCoverInState } from '../../spatial/cover_senses.ts';
import { measureFootprintToFootprintDistanceFt } from '../../spatial/footprint_resolver.ts';
import { SIZE_METRICS } from '../../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../srd_registry.ts';
import type { DnD35ConditionId } from '../../types/dnd35e.types.ts';
import {
  getDnD35SystemContent,
  type DnD35PoolActionDescriptor,
  type DnD35SystemContent
} from '../../types/dnd35e_system.types.ts';
import { resolveAttackRoll } from '../attack_roll.ts';
import { executeDragonBreathWeaponMode, executeMetaBreathToggle } from '../breath_weapon_resolver.ts';
import { applyConditionWithEscalation } from '../condition_registry.ts';
import { executeImmediateSelfStatusReaction, initiateImmediateEvadeTeleportTargeting } from '../immediate_reactions.ts';
import { resolveActorSavingThrow } from '../saving_throw_resolver.ts';
import {
  ARMED_SMITE_DURATION_ROUNDS,
  DEFAULT_TURN_UNDEAD_CONDITION,
  LETHAL_DEATH_TOUCH_OVERKILL,
  TURN_UNDEAD_DESTROY_DIVISOR,
  TURNED_DURATION_ROUNDS,
  TURNING_DAMAGE_DICE,
  TURNING_DAMAGE_PER_LEVEL,
  computeTurnCheckMaxHdDelta,
  evaluateReserveFormulaLevel,
  getEffectiveActorLevel,
  getEffectiveTurningLevel,
  resolveEffectivePoolActionRangeFt,
  resolveMeleePoolTarget,
  scaleDicePerLevelExpression,
  type PoolActionUnit
} from './pool_action_unit.types.ts';

function resolveTurnCandidateEligibility(
  state: GameState,
  targetId: EntityId,
  actorSelfTags: ReadonlyArray<string>,
  targetCondition: Extract<DnD35PoolActionDescriptor, { kind: 'turn_or_rebuke_undead' }>['targetCondition'],
  turnResistanceStat: string,
  sysContent: DnD35SystemContent | undefined
): { readonly eligible: boolean; readonly baseHd: number; readonly effectiveHd: number } {
  const targetDag = evaluateDnD35eEntityDAG(state, targetId);
  const targetData = targetDag?.dndData ?? getDnD35EntityData(state, targetId);
  const targetSelfTags =
    targetDag?.selfTags ??
    projectDnD35ActorSemanticTags(
      targetData,
      [],
      undefined,
      sysContent?.classes,
      sysContent?.skills,
      sysContent?.domains,
      sysContent?.feats,
      sysContent?.conditionEffects,
      sysContent?.maneuvers,
      sysContent?.creatureTypes,
      sysContent?.subtypes,
      sysContent?.templates
    );
  const condition = targetCondition ?? DEFAULT_TURN_UNDEAD_CONDITION;
  const eligible = matchesEntityTagCondition(condition, targetSelfTags, undefined, actorSelfTags);
  const baseHd = Math.max(
    1,
    targetData.tracks.reduce((sum, t) => sum + t.levels, 0)
  );
  const turnResistance = eligible
    ? Math.max(
        0,
        resolveTypedModifiers(
          (targetDag?.statModifiers ?? targetData.statModifiers ?? []).filter(
            (m) => m.targetStat === turnResistanceStat
          ),
          { selfTags: targetSelfTags }
        )
      )
    : 0;
  return { eligible, baseHd, effectiveHd: baseHd + turnResistance };
}

function resolveTurnUndeadPool(
  state: GameState,
  actorId: EntityId,
  abilityLabel: string,
  action: Extract<DnD35PoolActionDescriptor, { kind: 'turn_or_rebuke_undead' }>
): GameState {
  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  const actorFaction = getComponent(state, actorId, ComponentType.Faction) as FactionComponent | undefined;
  const dag = evaluateDnD35eEntityDAG(state, actorId);
  const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
  const chaMod = dag?.dagResult.effectiveAbilityModifiers.cha ?? 0;
  const turningLevel = getEffectiveTurningLevel(
    dndData,
    dag?.statModifiers ?? dndData.statModifiers ?? [],
    dag?.selfTags ?? [],
    action.levelSourceId
  );
  const effectiveMode: 'turn' | 'rebuke' =
    action.mode === 'by_alignment' ? (dndData.alignment?.endsWith('E') ? 'rebuke' : 'turn') : action.mode;

  const chaCheckMods = (dag?.statModifiers ?? []).filter((m) => m.targetStat === 'cha_check');
  const chaCheckBonus =
    chaCheckMods.length > 0
      ? resolveTypedModifiers(chaCheckMods, {
          selfTags: dag?.selfTags ?? [],
          effectTags: [DND35E_POOL_TAG.PoolActionTurning]
        })
      : 0;
  const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, action.rangeFt, [
    DND35E_POOL_TAG.PoolActionTurning
  ]);
  const checkRoll = rollD20('ability_check', chaMod + chaCheckBonus);
  const maxHdAffected = turningLevel + computeTurnCheckMaxHdDelta(checkRoll.total);
  const dmgRoll = evaluateDiceExpression(action.turningDamageDice || TURNING_DAMAGE_DICE);
  let remainingHdBudget = Math.max(0, dmgRoll.total + turningLevel * TURNING_DAMAGE_PER_LEVEL + chaMod);

  const verbLabel = effectiveMode === 'rebuke' ? 'Rebuke' : 'Turning';
  let nextState = addMessage(
    state,
    `${abilityLabel}: ${verbLabel} check ${checkRoll.total} (up to ${maxHdAffected} HD), ${verbLabel.toLowerCase()} damage ${remainingHdBudget} HD within ${effectiveRangeFt} ft.`,
    MessageLogCategory.CombatHit
  );

  if (!actorPos) {
    return nextState;
  }

  const isWallAt = (x: number, y: number): boolean => {
    if (!isInMapBounds(state.map, x, y)) return true;
    const def = getTileDefAt(state, x, y);
    return def === undefined || !def.transparent;
  };

  interface TurnCandidate {
    readonly id: EntityId;
    readonly distFt: number;
    readonly baseHd: number;
    readonly effectiveHd: number;
    readonly name: string;
  }

  const candidates: TurnCandidate[] = [];
  for (const candId of nextState.entities) {
    if (candId === actorId) continue;
    const fighter = getComponent(nextState, candId, ComponentType.Fighter) as FighterComponent | undefined;
    const pos = getComponent(nextState, candId, ComponentType.Position) as PositionComponent | undefined;
    if (!fighter || fighter.hp <= 0 || !pos) continue;
    if (!isHostile(nextState, actorId, candId)) continue;

    const distFt = measureFootprintToFootprintDistanceFt(
      actorPos.x,
      actorPos.y,
      actorPos.footprintWidth ?? 1,
      actorPos.footprintHeight ?? 1,
      pos.x,
      pos.y,
      pos.footprintWidth ?? 1,
      pos.footprintHeight ?? 1
    );
    if (distFt > effectiveRangeFt) continue;

    const cover = evaluateSpatialCoverInState(nextState, actorPos, pos, { isWallAt });
    if (cover.blocksLineOfEffect) continue;

    const eligibility = resolveTurnCandidateEligibility(
      nextState,
      candId,
      dag?.selfTags ?? [],
      action.targetCondition,
      action.turnResistanceStat,
      sysContent
    );
    if (!eligibility.eligible) continue;

    candidates.push({
      id: candId,
      distFt,
      baseHd: eligibility.baseHd,
      effectiveHd: eligibility.effectiveHd,
      name: resolveEntityDisplayName(nextState, candId, `Undead #${candId}`)
    });
  }

  candidates.sort((a, b) => a.distFt - b.distFt || a.effectiveHd - b.effectiveHd);

  const destroyDivisor = Math.max(1, action.destroyHdDivisor || TURN_UNDEAD_DESTROY_DIVISOR);
  const destroyThreshold = Math.floor(turningLevel / destroyDivisor);
  let affectedCount = 0;

  for (const cand of candidates) {
    if (cand.effectiveHd > maxHdAffected || cand.effectiveHd > remainingHdBudget) continue;
    remainingHdBudget -= cand.effectiveHd;
    affectedCount += 1;

    if (effectiveMode === 'turn') {
      if (action.isGreaterTurning || cand.effectiveHd <= destroyThreshold) {
        const targetFighter = getComponent(nextState, cand.id, ComponentType.Fighter) as FighterComponent | undefined;
        if (targetFighter) {
          nextState = addComponent(nextState, cand.id, { ...targetFighter, hp: 0 });
        }
        nextState = addComponent(nextState, cand.id, { type: ComponentType.Death, killerId: actorId });
        nextState = addFloatingText(nextState, cand.id, 'DESTROYED!', '#f1c40f');
        nextState = addMessage(
          nextState,
          `${cand.name} (${cand.baseHd} HD) is destroyed by radiant turning energy!`,
          MessageLogCategory.CombatHit
        );
      } else {
        nextState = applyStatusEffect(nextState, cand.id, action.turnedStatusId, TURNED_DURATION_ROUNDS, actorId);
        nextState = applyStatusEffect(nextState, cand.id, 'stun', 1, actorId);
        nextState = addFloatingText(nextState, cand.id, 'TURNED!', '#ffeaa7');
        nextState = addMessage(
          nextState,
          `${cand.name} (${cand.baseHd} HD) recoils in terror (Turned for ${TURNED_DURATION_ROUNDS} rounds)!`,
          MessageLogCategory.CombatHit
        );
      }
      continue;
    }

    let currentlyCommandedHd = 0;
    for (const eid of nextState.entities) {
      const link = getComponent(nextState, eid, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
      if (!link || link.controllerEntityId !== actorId || link.controlPoolKey !== action.controlPoolKey) continue;
      const f = getComponent(nextState, eid, ComponentType.Fighter) as FighterComponent | undefined;
      if (!f || f.hp <= 0 || getComponent(nextState, eid, ComponentType.Death)) continue;
      currentlyCommandedHd += link.controlCostHd ?? f.level;
    }

    const canCommand =
      cand.effectiveHd <= destroyThreshold && currentlyCommandedHd + cand.baseHd <= Math.max(1, turningLevel);
    if (canCommand) {
      const controllerFaction = actorFaction?.factionId ?? 'player';
      nextState = addComponent(nextState, cand.id, { type: ComponentType.Faction, factionId: controllerFaction });
      nextState = addComponent(nextState, cand.id, { type: ComponentType.Attitude, attitude: 'helpful' });
      nextState = addComponent(nextState, cand.id, {
        type: ComponentType.ControllerLink,
        controllerEntityId: actorId,
        tags: ['commanded_undead', 'undead'],
        shareInitiative: true,
        stance: 'aggressive',
        controlPoolKey: action.controlPoolKey,
        controlCostHd: cand.baseHd,
        onControlLost: 'turn_hostile'
      });
      nextState = applyStatusEffect(nextState, cand.id, action.commandedStatusId, 1, actorId, undefined, {
        isPermanent: true,
        displayName: 'Commanded Undead'
      });
      const budgetRes = enforceSummonControlBudget(nextState, actorId, cand.id, {
        poolKey: action.controlPoolKey,
        maxTotalHd: Math.max(1, turningLevel),
        overflowPolicy: 'block_new'
      });
      nextState = budgetRes.state;
      nextState = addFloatingText(nextState, cand.id, 'COMMANDED!', '#a855f7');
      nextState = addMessage(
        nextState,
        `${cand.name} (${cand.baseHd} HD) falls under your dark command (${budgetRes.totalControlledHd}/${turningLevel} HD)!`,
        MessageLogCategory.CombatHit
      );
    } else {
      nextState = applyStatusEffect(nextState, cand.id, action.rebukedStatusId, TURNED_DURATION_ROUNDS, actorId);
      nextState = applyStatusEffect(nextState, cand.id, 'stun', 1, actorId);
      nextState = addFloatingText(nextState, cand.id, 'REBUKED!', '#c084fc');
      nextState = addMessage(
        nextState,
        `${cand.name} (${cand.baseHd} HD) cowers in awe (Rebuked for ${TURNED_DURATION_ROUNDS} rounds)!`,
        MessageLogCategory.CombatHit
      );
    }
  }

  if (affectedCount === 0) {
    nextState = addMessage(
      nextState,
      `No eligible undead within ${effectiveRangeFt} ft were affected.`,
      MessageLogCategory.System
    );
  }

  return nextState;
}

export const turnOrRebukeUndeadUnit: PoolActionUnit<'turn_or_rebuke_undead'> = {
  kind: 'turn_or_rebuke_undead',
  execute: ({ state, actorId, label, action }) => ({
    state: resolveTurnUndeadPool(state, actorId, label, action),
    success: true
  })
};

export const aoeDamageBurstUnit: PoolActionUnit<'aoe_damage_burst'> = {
  kind: 'aoe_damage_burst',
  execute: ({ state, actorId, label, action, owningClassId, poolTags, options }) => {
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
    const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;

    let burstLevel = 1;
    if (action.levelSource === 'scaling_pool') {
      const key = action.levelSourceId ?? DND35E_SCALING_POOL_KEY.TurnUndeadEffectiveLevel;
      burstLevel =
        dndData.scalingPools?.[key] ??
        dndData.scalingPools?.[DND35E_SCALING_POOL_KEY.LegacyTurnUndeadLevel] ??
        getEffectiveTurningLevel(dndData, dag?.statModifiers ?? [], dag?.selfTags ?? []);
    } else if (action.levelSource === 'class_level' && (action.levelSourceId ?? owningClassId)) {
      const cid = action.levelSourceId ?? owningClassId!;
      burstLevel = Math.max(1, dndData.tracks.find((t) => t.trackId === cid)?.levels ?? 1);
    } else {
      burstLevel = getEffectiveActorLevel(dndData);
    }
    const diceExpr = action.fixedDamageDice ?? `${burstLevel}${action.damageDiePerLevel}`;
    const rolledDmg = evaluateDiceExpression(diceExpr).total;
    const abMod = dag?.dagResult.effectiveAbilityModifiers[action.saveAbility] ?? 0;
    const saveDc =
      action.saveDcFormula === '10_plus_half_level_plus_ability'
        ? 10 + Math.floor(burstLevel / 2) + abMod
        : 10 + burstLevel + abMod;

    const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, action.rangeFt, [
      'pool_action:aoe_damage_burst',
      ...(poolTags.includes('turning') ? ['pool_action:turning'] : [])
    ]);

    let nextState = addMessage(
      state,
      `${label}: Releases ${diceExpr} ${action.damageType} burst (${rolledDmg} raw, DC ${saveDc} ${action.saveType.toUpperCase()}) within ${effectiveRangeFt} ft.`,
      MessageLogCategory.CombatHit
    );
    if (!actorPos) return { state: nextState, success: true };

    const isWallAt = (x: number, y: number): boolean => {
      if (!isInMapBounds(nextState.map, x, y)) return true;
      const def = getTileDefAt(nextState, x, y);
      return def === undefined || !def.transparent;
    };

    const damageBypassTags: string[] = [
      CONSOLE_EFFECT_TAG.Supernatural,
      action.damageType,
      buildBypassTag(DR_BYPASS_KEY.All),
      ...(action.ignoreIncorporealMiss ? [buildBypassTag(DR_BYPASS_KEY.Incorporeal)] : [])
    ];

    let hits = 0;
    for (const candId of nextState.entities) {
      if (candId === actorId) continue;
      const fighter = getComponent(nextState, candId, ComponentType.Fighter) as FighterComponent | undefined;
      const candPos = getComponent(nextState, candId, ComponentType.Position) as PositionComponent | undefined;
      if (!fighter || fighter.hp <= 0 || !candPos) continue;
      if (
        !canAttackHarmTarget(nextState, actorId, candId, AttackDeliveryKind.AreaEffect, {
          isOffensive: true,
          skipAllies: action.excludeAllies ?? true,
          allowSelfHit: false
        })
      ) {
        continue;
      }

      const distFt = measureFootprintToFootprintDistanceFt(
        actorPos.x,
        actorPos.y,
        actorPos.footprintWidth ?? 1,
        actorPos.footprintHeight ?? 1,
        candPos.x,
        candPos.y,
        candPos.footprintWidth ?? 1,
        candPos.footprintHeight ?? 1
      );
      if (distFt > effectiveRangeFt) continue;
      if (evaluateSpatialCoverInState(nextState, actorPos, candPos, { isWallAt }).blocksLineOfEffect) continue;

      const targetDag = evaluateDnD35eEntityDAG(nextState, candId);
      const targetSelfTags = targetDag?.selfTags ?? [];
      if (
        action.targetCondition &&
        !matchesEntityTagCondition(action.targetCondition, targetSelfTags, undefined, dag?.selfTags)
      ) {
        continue;
      }

      const saveBonus = targetDag?.dagResult.saves[action.saveType] ?? 0;
      const saveRes = resolveActorSavingThrow({
        state: nextState,
        entityId: candId,
        saveType: action.saveType,
        saveModifier: saveBonus,
        dc: saveDc,
        saveEffect: action.saveHalfDamage ? 'half' : 'negates',
        ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
      });
      nextState = saveRes.state;
      const saved = saveRes.success;
      let dmg = action.saveHalfDamage ? Math.floor(rolledDmg * saveRes.damageMultiplier) : saved ? 0 : rolledDmg;
      if (action.subtractTargetStat) {
        const statMods = (targetDag?.statModifiers ?? []).filter((m) => m.targetStat === action.subtractTargetStat);
        const subtracted = resolveTypedModifiers(statMods, { selfTags: targetSelfTags });
        dmg = Math.max(0, dmg - subtracted);
      }
      hits += 1;
      if (dmg > 0) {
        nextState = queueDamageInstance(nextState, candId, {
          amount: dmg,
          sourceEntityId: actorId,
          tags: damageBypassTags
        });
      }
      if (action.proneOnFail === true && !saved) {
        const sysContent = getDnD35SystemContent(nextState.campaign);
        const candDnd = getDnD35EntityData(nextState, candId);
        nextState = setDnD35EntityData(nextState, candId, {
          ...candDnd,
          conditions: applyConditionWithEscalation(candDnd.conditions ?? [], 'prone', sysContent?.conditionEffects)
        });
        nextState = applyStatusEffect(nextState, candId, 'prone', 100, actorId, undefined, {
          displayName: 'Prone',
          linkedConditionId: 'prone',
          isPermanent: true,
          polarity: 'debuff',
          replaceExisting: true
        });
      }
    }

    if (hits === 0) {
      return {
        state: addMessage(
          nextState,
          `${label}: No valid targets in ${effectiveRangeFt} ft.`,
          MessageLogCategory.System
        ),
        success: true
      };
    }
    return { state: processDnD35eDamage(nextState), success: true };
  }
};

export const armSmiteUnit: PoolActionUnit<'arm_smite'> = {
  kind: 'arm_smite',
  execute: ({ state, actorId, poolId, label, action }) => {
    const sourcePath = `pool:${poolId}/smite:${action.smiteProfile.smiteId}`;
    const nextState = applyStatusEffect(
      state,
      actorId,
      action.smiteProfile.armedStatusId,
      ARMED_SMITE_DURATION_ROUNDS,
      actorId,
      undefined,
      {
        displayName: action.smiteProfile.name,
        sourcePath,
        replaceExisting: true,
        polarity: 'buff'
      }
    );
    return {
      state: addMessage(
        addFloatingText(nextState, actorId, action.smiteProfile.name.toUpperCase(), '#ffd166'),
        `${label}: Next melee attack will be a ${action.smiteProfile.name}.`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};

export const rangedTouchRayUnit: PoolActionUnit<'ranged_touch_ray'> = {
  kind: 'ranged_touch_ray',
  validate: ({ state, actorId, poolId, label, action, dndData, sysContent, options }) => {
    if (action.requiredReserveFormula === undefined) return { ok: true };
    const reserveLevel = evaluateReserveFormulaLevel(poolId, action.requiredReserveFormula, dndData, sysContent);
    const minLvl = action.minSpellLevel ?? 1;
    if (reserveLevel < minLvl) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: `Requires Lv ${minLvl}+`,
          logMessage: `${label}: Requires an available spell level of ${minLvl}+ in reserve.`
        })
      };
    }
    if (options?.targetEntityId !== undefined && action.rangeFtPerReserveLevel !== undefined) {
      const effectiveRayRangeFt = Math.max(5, reserveLevel * action.rangeFtPerReserveLevel);
      const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
      const targetPos = getComponent(state, options.targetEntityId, ComponentType.Position) as
        PositionComponent | undefined;
      if (actorPos && targetPos) {
        const distFt = measureFootprintToFootprintDistanceFt(
          actorPos.x,
          actorPos.y,
          Math.max(1, actorPos.footprintWidth ?? 1),
          Math.max(1, actorPos.footprintHeight ?? 1),
          targetPos.x,
          targetPos.y,
          Math.max(1, targetPos.footprintWidth ?? 1),
          Math.max(1, targetPos.footprintHeight ?? 1)
        );
        if (distFt > effectiveRayRangeFt) {
          return {
            ok: false,
            state: reportActorActionBlocked(state, actorId, {
              headText: 'Out of Range',
              logMessage: `${label}: Target is ${distFt} ft away (max range ${effectiveRayRangeFt} ft).`
            })
          };
        }
      }
    }
    return { ok: true };
  },
  execute: ({ state, actorId, poolId, label, action, options }) => {
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
    const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
    const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
    let baseRangeFt = action.rangeFt;
    let diceCount: number;
    if (action.requiredReserveFormula !== undefined) {
      const reserveLevel = evaluateReserveFormulaLevel(poolId, action.requiredReserveFormula, dndData, sysContent);
      const minLvl = action.minSpellLevel ?? 1;
      if (reserveLevel < minLvl) {
        return {
          state: addMessage(
            state,
            `${label}: Requires an available spell level of ${minLvl}+ in reserve.`,
            MessageLogCategory.System
          ),
          success: false
        };
      }
      if (action.rangeFtPerReserveLevel !== undefined) {
        baseRangeFt = reserveLevel * action.rangeFtPerReserveLevel;
      }
      diceCount = Math.min(action.maxDice, Math.max(1, reserveLevel));
    } else {
      const totalHd = getEffectiveActorLevel(dndData);
      diceCount = Math.min(action.maxDice, Math.max(1, Math.floor(totalHd / 2) * action.dicePerTwoHd));
    }
    const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, baseRangeFt, [
      'pool_action:ranged_touch_ray'
    ]);
    let bestTargetId = options?.targetEntityId;
    if (bestTargetId !== undefined && actorPos) {
      const explicitTargetPos = getComponent(state, bestTargetId, ComponentType.Position) as
        PositionComponent | undefined;
      if (explicitTargetPos) {
        const explicitDistFt = measureFootprintToFootprintDistanceFt(
          actorPos.x,
          actorPos.y,
          actorPos.footprintWidth ?? 1,
          actorPos.footprintHeight ?? 1,
          explicitTargetPos.x,
          explicitTargetPos.y,
          explicitTargetPos.footprintWidth ?? 1,
          explicitTargetPos.footprintHeight ?? 1
        );
        if (explicitDistFt > effectiveRangeFt) {
          return {
            state: addMessage(
              state,
              `${label}: Target is out of range (${explicitDistFt} ft > ${effectiveRangeFt} ft).`,
              MessageLogCategory.System
            ),
            success: false
          };
        }
      }
    }
    if (bestTargetId === undefined) {
      let bestDist = Number.POSITIVE_INFINITY;
      for (const candId of state.entities) {
        if (candId === actorId || !isHostile(state, actorId, candId)) continue;
        const fighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
        const candPos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
        if (!fighter || fighter.hp <= 0 || !candPos || !actorPos) continue;
        const distFt = measureFootprintToFootprintDistanceFt(
          actorPos.x,
          actorPos.y,
          actorPos.footprintWidth ?? 1,
          actorPos.footprintHeight ?? 1,
          candPos.x,
          candPos.y,
          candPos.footprintWidth ?? 1,
          candPos.footprintHeight ?? 1
        );
        if (distFt <= effectiveRangeFt && distFt < bestDist) {
          bestDist = distFt;
          bestTargetId = candId;
        }
      }
    }
    if (bestTargetId === undefined) {
      return {
        state: addMessage(
          state,
          `${label}: No valid hostile target within ${effectiveRangeFt} ft.`,
          MessageLogCategory.System
        ),
        success: false
      };
    }
    const targetDag = evaluateDnD35eEntityDAG(state, bestTargetId);
    const targetMatchesTags =
      action.targetTagsAll.length === 0 ||
      (targetDag !== undefined && action.targetTagsAll.every((t) => targetDag.selfTags.includes(t)));
    const targetName = resolveEntityDisplayName(state, bestTargetId, `Creature #${bestTargetId}`);
    if (!targetMatchesTags) {
      return {
        state: addMessage(state, `${label}: ${targetName} is unaffected by the ray.`, MessageLogCategory.CombatMiss),
        success: true
      };
    }
    const dexMod = dag?.dagResult.effectiveAbilityModifiers.dex ?? 0;
    const bab = dag?.dagResult.effectiveBab ?? dag?.dagResult.attackBonus ?? 0;
    const useRegularAc = action.useRegularRangedAttack === true;
    const targetAc = useRegularAc
      ? (targetDag?.dagResult.acBreakdown.fullAC ?? 10)
      : (targetDag?.dagResult.acBreakdown.touchAC ?? 10);
    const acLabel = useRegularAc ? 'AC' : 'Touch AC';
    const atkRoll =
      options?.forcedSaveRoll !== undefined
        ? options.forcedSaveRoll + dexMod + bab
        : rollD20('attack', dexMod + bab).total;
    if (atkRoll < targetAc) {
      return {
        state: addMessage(
          state,
          `${label}: ${useRegularAc ? 'Ranged attack' : 'Ranged touch attack'} (${atkRoll}) misses ${targetName} (${acLabel} ${targetAc}).`,
          MessageLogCategory.CombatMiss
        ),
        success: true
      };
    }
    const dmgTotal = Math.max(1, evaluateDiceExpression(`${diceCount}d${action.dieSides}`).total);
    let nextState = queueDamageInstance(state, bestTargetId, {
      amount: dmgTotal,
      sourceEntityId: actorId,
      tags: useRegularAc ? ['ranged', action.damageType] : ['ranged_touch', 'light_ray', action.damageType]
    });
    nextState = addMessage(
      nextState,
      `${label}: Strikes ${targetName} (${atkRoll} vs ${acLabel} ${targetAc}) for ${dmgTotal} (${diceCount}d${action.dieSides}) damage!`,
      MessageLogCategory.CombatHit
    );
    return { state: processDnD35eDamage(nextState), success: true };
  }
};

export const meleeTouchHpThresholdDeathUnit: PoolActionUnit<'melee_touch_hp_threshold_death'> = {
  kind: 'melee_touch_hp_threshold_death',
  validate: ({ state, actorId, label, action, options }) => {
    const preflight = resolveMeleePoolTarget(
      state,
      actorId,
      {
        rangeFt: action.rangeFt,
        effectTags: ['pool_action:melee_touch_hp_threshold_death'],
        rangeLabel: 'melee touch range'
      },
      label,
      options
    );
    if (!preflight.ok) {
      return { ok: false, state: addMessage(state, preflight.message, MessageLogCategory.System) };
    }
    return { ok: true };
  },
  execute: ({ state, actorId, label, action, owningClassId, options }) => {
    const targetRes = resolveMeleePoolTarget(
      state,
      actorId,
      {
        rangeFt: action.rangeFt,
        effectTags: ['pool_action:melee_touch_hp_threshold_death'],
        rangeLabel: 'melee touch range'
      },
      label,
      options
    );
    if (!targetRes.ok) {
      return { state: addMessage(state, targetRes.message, MessageLogCategory.System), success: false };
    }
    const { targetId, targetFighter } = targetRes;
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
    const targetDag = evaluateDnD35eEntityDAG(state, targetId);
    const targetDnd = targetDag?.dndData ?? getDnD35EntityData(state, targetId);
    const targetSelfTags = targetDag?.selfTags ?? [];
    const targetName = resolveEntityDisplayName(state, targetId, `Creature #${targetId}`);

    if (
      action.targetCondition &&
      !matchesEntityTagCondition(action.targetCondition, targetSelfTags, undefined, dag?.selfTags)
    ) {
      return {
        state: addMessage(state, `${label}: ${targetName} is unaffected.`, MessageLogCategory.CombatMiss),
        success: true
      };
    }
    if (
      action.isDeathEffect &&
      hasActorImmunity(targetDnd.immunities, targetSelfTags, DND35E_IMMUNITY_KEY.DeathEffects)
    ) {
      return {
        state: addMessage(state, `${label}: ${targetName} is immune to death effects.`, MessageLogCategory.CombatMiss),
        success: true
      };
    }

    const bab = dag?.dagResult.effectiveBab ?? dag?.dagResult.attackBonus ?? 0;
    const strMod = dag?.dagResult.effectiveAbilityModifiers.str ?? 0;
    const dexMod = dag?.dagResult.effectiveAbilityModifiers.dex ?? 0;
    const hasWeaponFinesse = buildCombatRuleOverridesFromActiveRules(dag?.ruleOverrides ?? [], false).hasWeaponFinesse;
    const abilityAttackMod = hasWeaponFinesse ? Math.max(strMod, dexMod) : strMod;
    const sizeMod =
      SIZE_METRICS[dag?.dagResult.effectiveSize ?? dag?.dndData.sizeCategory ?? 'medium'].attackAndAcModifier;
    const extraAttackMods = resolveTypedModifiers(
      (dag?.statModifiers ?? []).filter(
        (m) => m.targetStat === 'attack' || m.targetStat === 'attack_melee' || m.targetStat === 'attack_melee_touch'
      ),
      { selfTags: dag?.selfTags ?? [], targetTags: targetSelfTags }
    );
    const touchAttackBonus = bab + abilityAttackMod + sizeMod + extraAttackMods;
    const touchAc = targetDag?.dagResult.acBreakdown.touchAC ?? DND35E_BASE_AC;
    const atkRes = resolveAttackRoll({
      attackBonus: touchAttackBonus,
      targetAC: touchAc,
      weaponDice: '0',
      strModifier: 0,
      handedness: 'one_handed',
      flatDamageBonus: 0,
      critThreatMin: 20,
      critMultiplier: 2,
      ...(options?.forcedAttackerRoll !== undefined ? { forcedAttackRoll: options.forcedAttackerRoll } : {})
    });
    if (!atkRes.hit) {
      return {
        state: addMessage(
          state,
          `${label}: Melee touch attack (${atkRes.totalAttackRoll}) misses ${targetName} (Touch AC ${touchAc}).`,
          MessageLogCategory.CombatMiss
        ),
        success: true
      };
    }

    const sysContent = getDnD35SystemContent(state.campaign);
    const scalingClassId = action.classId ?? owningClassId;
    const scalingLevel =
      action.levelSource === 'domain_level'
        ? resolveEffectiveDomainLevel(dndData, sysContent, {
            ...(action.domainId !== undefined ? { domainId: action.domainId } : {}),
            ...(dag?.ruleOverrides !== undefined ? { ruleOverrides: dag.ruleOverrides } : {})
          })
        : action.levelSource === 'class_level' && scalingClassId
          ? Math.max(1, dndData.tracks.find((t) => t.trackId === scalingClassId)?.levels ?? 1)
          : getEffectiveActorLevel(dndData);
    const diceExpr = scaleDicePerLevelExpression(action.dicePerLevel, scalingLevel);
    const thresholdRoll = Math.max(1, evaluateDiceExpression(diceExpr).total);

    if (thresholdRoll < targetFighter.hp) {
      return {
        state: addMessage(
          state,
          `${label}: Touches ${targetName} (${atkRes.totalAttackRoll} vs Touch AC ${touchAc}) — rolled ${thresholdRoll} (${diceExpr}), insufficient to slay (${targetFighter.hp} HP).`,
          MessageLogCategory.CombatMiss
        ),
        success: true
      };
    }

    const negHpProfile = resolveDnD35eNegativeHpProfile(state, targetId);
    const deathThreshold = negHpProfile.deathHpThreshold;
    const lethalAmount = Math.max(
      targetFighter.hp + LETHAL_DEATH_TOUCH_OVERKILL,
      targetFighter.hp - deathThreshold + 1
    );
    let nextState = queueDamageInstance(state, targetId, {
      amount: lethalAmount,
      sourceEntityId: actorId,
      tags: [
        CONSOLE_EFFECT_TAG.Supernatural,
        'melee_touch',
        ...(action.isDeathEffect ? ['death_effect'] : []),
        buildBypassTag(DR_BYPASS_KEY.All),
        buildBypassTag(DR_BYPASS_KEY.Incorporeal)
      ]
    });
    nextState = addFloatingText(nextState, targetId, 'DEATH TOUCH!', '#a855f7');
    nextState = addMessage(
      nextState,
      `${label}: Touches ${targetName} (${atkRes.totalAttackRoll} vs Touch AC ${touchAc}) — rolled ${thresholdRoll} (${diceExpr} >= ${targetFighter.hp} HP), slaying ${targetName}!`,
      MessageLogCategory.CombatHit
    );
    return { state: processDnD35eDamage(nextState), success: true };
  }
};

export const meleeSaveOrEffectUnit: PoolActionUnit<'melee_save_or_effect'> = {
  kind: 'melee_save_or_effect',
  validate: ({ state, actorId, label, action, options }) => {
    const preflight = resolveMeleePoolTarget(
      state,
      actorId,
      {
        rangeFt: action.rangeFt,
        effectTags: ['pool_action:melee_save_or_effect', ...action.effectTags],
        rangeLabel: 'melee range',
        requireUnarmed: action.requireUnarmed
      },
      label,
      options
    );
    if (!preflight.ok) {
      return { ok: false, state: addMessage(state, preflight.message, MessageLogCategory.System) };
    }
    return { ok: true };
  },
  execute: ({ state, actorId, label, action, owningClassId, options }) => {
    const targetRes = resolveMeleePoolTarget(
      state,
      actorId,
      {
        rangeFt: action.rangeFt,
        effectTags: ['pool_action:melee_save_or_effect', ...action.effectTags],
        rangeLabel: 'melee range',
        requireUnarmed: action.requireUnarmed
      },
      label,
      options
    );
    if (!targetRes.ok) {
      return { state: addMessage(state, targetRes.message, MessageLogCategory.System), success: false };
    }
    const { targetId, targetFighter } = targetRes;
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
    const targetDag = evaluateDnD35eEntityDAG(state, targetId);
    const targetDnd = targetDag?.dndData ?? getDnD35EntityData(state, targetId);
    const targetSelfTags = targetDag?.selfTags ?? [];
    const targetName = resolveEntityDisplayName(state, targetId, `Creature #${targetId}`);

    const strikes = dag?.attackRoutine.strikes ?? [];
    const strike = action.requireUnarmed
      ? (strikes.find(
          (s) => s.baseWeaponId === 'unarmed_strike' || s.weaponId === 'unarmed_strike' || s.isNaturalOrUnarmed
        ) ?? strikes[0])
      : strikes[0];
    const strikeAttackBonus = strike?.attackBonus ?? dag?.dagResult.attackBonus ?? 0;
    const strikeWeaponDice = strike?.weaponDice ?? '1d3';
    const strikeFlatDamage =
      (strike?.strDamageBonus ?? dag?.dagResult.effectiveAbilityModifiers.str ?? 0) +
      (strike?.doctrineDamageBonus ?? 0) +
      (strike?.flatDamageBonus ?? 0);
    const targetFullAc = targetDag?.dagResult.acBreakdown.fullAC ?? DND35E_BASE_AC;
    const strikeRes = resolveAttackRoll({
      attackBonus: strikeAttackBonus,
      targetAC: targetFullAc,
      weaponDice: strikeWeaponDice,
      strModifier: 0,
      handedness: strike?.handedness ?? 'one_handed',
      flatDamageBonus: strikeFlatDamage,
      critThreatMin: strike?.critThreatMin ?? 20,
      critMultiplier: strike?.critMultiplier ?? 2,
      ...(options?.forcedAttackerRoll !== undefined ? { forcedAttackRoll: options.forcedAttackerRoll } : {})
    });
    if (!strikeRes.hit) {
      return {
        state: addMessage(
          state,
          `${label}: Melee attack (${strikeRes.totalAttackRoll}) misses ${targetName} (AC ${targetFullAc}).`,
          MessageLogCategory.CombatMiss
        ),
        success: true
      };
    }

    const hpBeforeStrike = targetFighter.hp;
    let nextState = queueDamageInstance(state, targetId, {
      amount: Math.max(1, strikeRes.totalDamage),
      sourceEntityId: actorId,
      tags: [strike?.weaponDamageType ?? 'bludgeoning', ...(strike?.bypassTags ?? ['bludgeoning'])]
    });
    nextState = processDnD35eDamage(nextState);

    const postStrikeFighter = getComponent(nextState, targetId, ComponentType.Fighter) as FighterComponent | undefined;
    const targetAlreadyDead = getComponent(nextState, targetId, ComponentType.Death) !== undefined;
    const dealtDamage = postStrikeFighter !== undefined && postStrikeFighter.hp < hpBeforeStrike;
    if (targetAlreadyDead) {
      return {
        state: addMessage(
          nextState,
          `${label}: Strike hits ${targetName} (${strikeRes.totalAttackRoll} vs AC ${targetFullAc}), slaying ${targetName}!`,
          MessageLogCategory.CombatHit
        ),
        success: true
      };
    }
    if (!dealtDamage) {
      return {
        state: addMessage(
          nextState,
          `${label}: Strike hits ${targetName} (${strikeRes.totalAttackRoll} vs AC ${targetFullAc}) but deals no damage; secondary effect fails to take hold.`,
          MessageLogCategory.CombatMiss
        ),
        success: true
      };
    }

    if (
      action.targetCondition &&
      !matchesEntityTagCondition(action.targetCondition, targetSelfTags, action.effectTags, dag?.selfTags)
    ) {
      return {
        state: addMessage(nextState, `${label}: ${targetName} is unaffected.`, MessageLogCategory.CombatMiss),
        success: true
      };
    }
    if (
      action.effectKind === 'death' &&
      hasActorImmunity(targetDnd.immunities, targetSelfTags, DND35E_IMMUNITY_KEY.DeathEffects)
    ) {
      return {
        state: addMessage(
          nextState,
          `${label}: ${targetName} is immune to death effects.`,
          MessageLogCategory.CombatMiss
        ),
        success: true
      };
    }

    const dcClassId = action.dcClassId ?? owningClassId;
    const levelForDc =
      action.dcLevelSource === 'class_level' && dcClassId
        ? Math.max(1, dndData.tracks.find((t) => t.trackId === dcClassId)?.levels ?? 1)
        : getEffectiveActorLevel(dndData);
    const abilityMod = dag?.dagResult.effectiveAbilityModifiers[action.dcAbility] ?? 0;
    const dc = action.dcBase + Math.floor(levelForDc / Math.max(1, action.dcLevelDivisor)) + abilityMod;

    const saveRes = resolveActorSavingThrow({
      state: nextState,
      entityId: targetId,
      saveType: action.saveType,
      saveModifier: targetDag?.dagResult.saves[action.saveType] ?? 0,
      dc,
      saveEffect: 'negates',
      effectTags: action.effectTags,
      sourceEntityId: actorId,
      ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
    });
    if (saveRes.success) {
      return {
        state: addMessage(
          saveRes.state,
          `${label}: ${targetName} succeeds on ${action.saveType.toUpperCase()} save (${saveRes.total} vs DC ${dc})!`,
          MessageLogCategory.CombatMiss
        ),
        success: true
      };
    }

    nextState = saveRes.state;
    if (action.effectKind === 'death') {
      const latestTargetFighter =
        (getComponent(nextState, targetId, ComponentType.Fighter) as FighterComponent | undefined) ?? targetFighter;
      const negHpProfile = resolveDnD35eNegativeHpProfile(nextState, targetId);
      const deathThreshold = negHpProfile.deathHpThreshold;
      const lethalAmount = Math.max(
        latestTargetFighter.hp + LETHAL_DEATH_TOUCH_OVERKILL,
        latestTargetFighter.hp - deathThreshold + 1
      );
      nextState = queueDamageInstance(nextState, targetId, {
        amount: lethalAmount,
        sourceEntityId: actorId,
        tags: [
          CONSOLE_EFFECT_TAG.Supernatural,
          'death_effect',
          ...action.effectTags,
          buildBypassTag(DR_BYPASS_KEY.All),
          buildBypassTag(DR_BYPASS_KEY.Incorporeal)
        ]
      });
      nextState = addFloatingText(nextState, targetId, label.toUpperCase(), '#a855f7');
      nextState = addMessage(
        nextState,
        `${label}: ${targetName} fails ${action.saveType.toUpperCase()} save (${saveRes.total} vs DC ${dc}) and dies!`,
        MessageLogCategory.CombatHit
      );
      return { state: processDnD35eDamage(nextState), success: true };
    }

    if (action.effectKind === 'status' && action.statusId) {
      nextState = applyStatusEffect(nextState, targetId, action.statusId, action.durationRounds, actorId, undefined, {
        displayName: label,
        polarity: 'debuff',
        replaceExisting: true
      });
    } else if (action.conditionId) {
      const sysContent = getDnD35SystemContent(nextState.campaign);
      const rawTargetDnd = getDnD35EntityData(nextState, targetId);
      const condId = action.conditionId as DnD35ConditionId;
      nextState = setDnD35EntityData(nextState, targetId, {
        ...rawTargetDnd,
        conditions: applyConditionWithEscalation(rawTargetDnd.conditions, condId, sysContent?.conditionEffects)
      });
      nextState = applyStatusEffect(nextState, targetId, condId, action.durationRounds, actorId, undefined, {
        displayName: label,
        linkedConditionId: condId,
        polarity: 'debuff',
        replaceExisting: true
      });
    }
    return {
      state: addMessage(
        nextState,
        `${label}: ${targetName} fails ${action.saveType.toUpperCase()} save (${saveRes.total} vs DC ${dc})!`,
        MessageLogCategory.CombatHit
      ),
      success: true
    };
  }
};

export const breathWeaponModeUnit: PoolActionUnit<'breath_weapon_mode'> = {
  kind: 'breath_weapon_mode',
  validate: ({ state, actorId, dndData }) => {
    if ((dndData.breathCooldownRemainingRounds ?? 0) > 0) {
      const actorName = resolveEntityDisplayName(state, actorId, 'Dragon');
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Recharging',
          logMessage: `${actorName}'s breath weapon is recharging (${dndData.breathCooldownRemainingRounds} round(s) remaining).`
        })
      };
    }
    return { ok: true };
  },
  execute: ({ state, actorId, action, options }) => ({
    state: executeDragonBreathWeaponMode(state, actorId, action.modeId, {
      ...(options?.targetEntityId !== undefined ? { targetEntityId: options.targetEntityId } : {}),
      ...(options?.targetPos !== undefined ? { targetPos: options.targetPos } : {}),
      ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {}),
      ...(options?.forcedRechargeRoll !== undefined ? { forcedRechargeRoll: options.forcedRechargeRoll } : {}),
      ...(options?.forceEntangle !== undefined ? { forceEntangle: options.forceEntangle } : {})
    }),
    success: true
  })
};

export const toggleMetaBreathUnit: PoolActionUnit<'toggle_meta_breath'> = {
  kind: 'toggle_meta_breath',
  execute: ({ state, actorId, action }) => {
    const res = executeMetaBreathToggle(state, actorId, action.featId);
    return { state: res.state, success: true };
  }
};

export const rollRerollUnit: PoolActionUnit<'roll_reroll'> = {
  kind: 'roll_reroll',
  validate: ({ state, actorId, label }) => ({
    ok: false,
    state: reportActorActionBlocked(state, actorId, {
      headText: 'Passive Reaction',
      logMessage: `${label} triggers through its roll or immediate reaction handler.`
    })
  }),
  execute: ({ state, label }) => ({
    state: addMessage(
      state,
      `${label} triggers through its roll or immediate reaction handler.`,
      MessageLogCategory.System
    ),
    success: false
  })
};

export const immediateSelfStatusUnit: PoolActionUnit<'immediate_self_status'> = {
  kind: 'immediate_self_status',
  validate: () => ({ ok: true, skipStandardCostAndCommit: true }),
  execute: ({ state, actorId, poolId, label, action }) =>
    executeImmediateSelfStatusReaction(state, actorId, {
      poolId,
      abilityName: label,
      statusId: action.statusId,
      durationRounds: action.durationRounds,
      cooldownStatusId: action.cooldownStatusId,
      cooldownRounds: action.cooldownRounds,
      floatingText: action.floatingText,
      isOnTurn: true
    })
};

export const immediateEvadeTeleportUnit: PoolActionUnit<'immediate_evade_teleport'> = {
  kind: 'immediate_evade_teleport',
  validate: () => ({ ok: true, skipStandardCostAndCommit: true }),
  execute: ({ state, actorId, poolId, label, action }) =>
    initiateImmediateEvadeTeleportTargeting(state, actorId, poolId, label, action.maxRangeTiles)
};

export const allyAttackInterceptUnit: PoolActionUnit<'ally_attack_intercept'> = {
  kind: 'ally_attack_intercept',
  validate: ({ state, actorId, label }) => ({
    ok: false,
    state: reportActorActionBlocked(state, actorId, {
      headText: 'Passive Reaction',
      logMessage: `${label} triggers automatically (or prompts) when an adjacent ally is attacked.`
    })
  }),
  execute: ({ state, label }) => ({
    state: addMessage(
      state,
      `${label} triggers automatically (or prompts) when an adjacent ally is attacked.`,
      MessageLogCategory.System
    ),
    success: false
  })
};

export const lethalStabilizeInterceptUnit: PoolActionUnit<'lethal_stabilize_intercept'> = {
  kind: 'lethal_stabilize_intercept',
  validate: ({ state, actorId, label, action }) => ({
    ok: false,
    state: reportActorActionBlocked(state, actorId, {
      headText: 'Passive Reaction',
      logMessage: `${label} triggers automatically on lethal damage when you are at ${action.minPreviousHp}+ HP, leaving you at ${action.clampHp} HP and stable.`
    })
  }),
  execute: ({ state, label, action }) => ({
    state: addMessage(
      state,
      `${label} triggers automatically on lethal damage when you are at ${action.minPreviousHp}+ HP, leaving you at ${action.clampHp} HP and stable.`,
      MessageLogCategory.System
    ),
    success: false
  })
};
