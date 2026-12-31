import { addComponent, getComponent, removeComponent } from '../../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../../core/ecs/ecs_display.ts';
import { removeActor } from '../../../../core/scheduler.ts';
import { getTileDefAt, getTileIdAt } from '../../../../map/map_accessor.ts';
import { queueDamageInstance } from '../../../../systems/combat/damage_queue.ts';
import { scheduleTimedTerrainRevert, sculptTerrainVoxel } from '../../../../systems/construction.system.ts';
import { reportActorActionBlocked } from '../../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../../systems/message.system.ts';
import { grantImmediateExtraTurn, schedulePendingReformation } from '../../../../systems/reformation.system.ts';
import {
  clearFeaturePhaseState,
  enterStanceSubsumption,
  exitStanceSubsumption,
  getFeaturePhaseState,
  resolveActiveStancesInGroup,
  setFeaturePhaseState
} from '../../../../systems/stance.system.ts';
import { applyStatusEffect } from '../../../../systems/status/status_apply.ts';
import { removeStatusEffect } from '../../../../systems/status/status_mutation_helpers.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  type TacticalDeckComponent,
  type TacticalDoctrineComponent
} from '../../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import { IntentType } from '../../../../types/intents/intent.enum.ts';
import { isHostile } from '../../../../utils/faction.ts';
import { createRoundActionBudget, grantExtraActionToBudget } from '../../action_economy.ts';
import { processDnD35eDamage, resolveDnD35eMeleeAttack } from '../../cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../cartridge/dnd35e_dag_adapter.ts';
import { resolveDnD35eRangedAttack } from '../../cartridge/dnd35e_ranged_adapter.ts';
import { DND35E_BASE_AC } from '../../modifiers.ts';
import { scaleWeaponDamageDice } from '../../equipment_physics.ts';
import { evaluateDiceExpression } from '../../math/dice.ts';
import { revokeModifiersByPathPrefix } from '../../modifiers/provenance.ts';
import { getIterativeBabSequence } from '../../progression.ts';
import { measureFootprintToFootprintDistanceFt } from '../../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../srd_registry.ts';
import type { DnD35DamageType, TemporaryDamageReductionEntry } from '../../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../../types/dnd35e_system.types.ts';
import { resolveAttackRoll } from '../attack_roll.ts';
import { applyConditionWithEscalation } from '../condition_registry.ts';
import { applyDnD35eHealingToActor } from '../maneuver_healing.ts';
import { expendTacticalDeckManeuverByFilter } from '../maneuver_stance_helpers.ts';
import { resolveActorSavingThrow } from '../saving_throw_resolver.ts';
import { planAndConsumeSpellSlotSacrifice, type PoolActionUnit } from './pool_action_unit.types.ts';

/** Iterative attack penalty step per successive attack in a full attack (`-5`, PHB p. 139). */
const ITERATIVE_ATTACK_PENALTY_STEP = 5;

/** Tile IDs / tags that cannot anchor an earth-or-stone terrain pillar. */
const INVALID_PILLAR_TERRAIN_TOKENS: ReadonlyArray<string> = [
  'water',
  'lava',
  'magma',
  'void',
  'chasm',
  'pit',
  'air',
  'ice'
];

/**
 * Resolves the actor's best unarmed strike damage dice (honoring `unarmed_base_medium_dice` rule overrides
 * scaled to the actor's size category), falling back to `fallbackDice`.
 */
function resolveActorUnarmedDamageDice(dag: ReturnType<typeof evaluateDnD35eEntityDAG>, fallbackDice: string): string {
  if (!dag) return fallbackDice;
  let bestDice: string | undefined;
  let bestAvg = -1;
  for (const ro of dag.ruleOverrides ?? []) {
    if (ro.ruleKey !== 'unarmed_base_medium_dice' || typeof ro.value !== 'string') continue;
    const m = /^(\d+)d(\d+)$/.exec(ro.value);
    const avg = m ? Number(m[1]) * ((Number(m[2]) + 1) / 2) : 0;
    if (avg > bestAvg) {
      bestAvg = avg;
      bestDice = ro.value;
    }
  }
  if (bestDice) {
    return scaleWeaponDamageDice(bestDice, 'medium', dag.dndData.sizeCategory);
  }
  if (!dag.resolvedWeapons.primaryWeapon.isArmed && dag.resolvedWeapons.primaryWeapon.weaponDice) {
    return dag.resolvedWeapons.primaryWeapon.weaponDice;
  }
  return fallbackDice;
}

/**
 * Self-contained polymorphic unit for temporarily subsuming an active stance inside a Tier 1
 * stance group (`TacticalDoctrineComponent.stanceSubsumptions`), with optional spell-slot burn
 * and dual-stance retention (`keepSubsumedIfTag`).
 */
export const stanceSubsumptionUnit: PoolActionUnit<'stance_subsumption'> = {
  kind: 'stance_subsumption',
  validate: ({ state, actorId, label, action, dndData, sysContent, options }) => {
    const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const currentSub = doctrine?.stanceSubsumptions?.[action.stanceGroupId];
    if (currentSub?.overrideId === action.overrideId) {
      return { ok: true };
    }
    const currentTurn = state.globalTurn || 0;
    if (currentSub?.cannotReactivateUntilTurn !== undefined && currentTurn < currentSub.cannotReactivateUntilTurn) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'On Cooldown',
          logMessage: `${label}: Cannot be reactivated yet.`
        })
      };
    }

    const activeIds = resolveActiveStancesInGroup(doctrine, action.stanceGroupId);
    const matchingId = activeIds.find((sId) => {
      if (action.requiredDisciplines.length === 0) return true;
      const mDef = sysContent?.maneuvers?.[sId];
      return mDef !== undefined && action.requiredDisciplines.includes(mDef.discipline);
    });
    if (!matchingId) {
      const reqDesc =
        action.requiredDisciplines.length > 0 ? action.requiredDisciplines.join(' or ') : 'active martial';
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Requires Stance',
          logMessage: `${label}: Requires an active ${reqDesc} stance to subsume.`
        })
      };
    }

    if (action.optionalSpellSlotBurn && options?.sacrificedSpellSlotLevel !== undefined) {
      const plan = planAndConsumeSpellSlotSacrifice(
        state,
        dndData,
        action.optionalSpellSlotBurn.minSlotLevel,
        options.sacrificedSpellSlotLevel,
        sysContent
      );
      if (!plan) {
        return {
          ok: false,
          state: reportActorActionBlocked(state, actorId, {
            headText: 'No Spell Slot',
            logMessage: `${label}: No unexpended spell slot of level ${options.sacrificedSpellSlotLevel} available.`
          })
        };
      }
      return { ok: true, sacrificePlan: plan };
    }
    return { ok: true };
  },
  execute: ({ state, actorId, poolId, label, action, sacrificePlan }) => {
    const sysContent = getDnD35SystemContent(state.campaign);
    const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const currentSub = doctrine?.stanceSubsumptions?.[action.stanceGroupId];
    const sourcePath = `pool:${poolId}/${action.overrideId}`;

    // Toggle off cleanly if already active
    if (currentSub?.overrideId === action.overrideId) {
      const exited = exitStanceSubsumption(doctrine, action.stanceGroupId);
      const cleanedDoctrine = clearFeaturePhaseState(exited.doctrine, action.overrideId);
      let nextState = cleanedDoctrine ? addComponent(state, actorId, cleanedDoctrine) : state;
      nextState = removeStatusEffect(nextState, actorId, action.statusId);
      const rawDnd = getDnD35EntityData(nextState, actorId);
      const nextMods = revokeModifiersByPathPrefix(rawDnd.statModifiers ?? [], sourcePath);
      const nextTempDr = (rawDnd.temporaryDamageReductions ?? []).filter((d) => d.sourcePath !== sourcePath);
      nextState = setDnD35EntityData(nextState, actorId, {
        ...rawDnd,
        statModifiers: nextMods,
        ...(nextTempDr.length > 0 ? { temporaryDamageReductions: nextTempDr } : {})
      });
      return {
        state: addMessage(
          nextState,
          `${label}: Ended subsumption and resumed ${currentSub.subsumedStanceId.replace(/_/g, ' ')}.`,
          MessageLogCategory.System
        ),
        success: true
      };
    }

    const activeIds = resolveActiveStancesInGroup(doctrine, action.stanceGroupId);
    const matchingId = activeIds.find((sId) => {
      if (action.requiredDisciplines.length === 0) return true;
      const mDef = sysContent?.maneuvers?.[sId];
      return mDef !== undefined && action.requiredDisciplines.includes(mDef.discipline);
    });
    if (!matchingId) {
      return {
        state: addMessage(state, `${label}: No matching stance available to subsume.`, MessageLogCategory.System),
        success: false
      };
    }

    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const keepSubsumedActive =
      action.keepSubsumedIfTag !== undefined && (dag?.selfTags.includes(action.keepSubsumedIfTag) ?? false);
    const intMod = dag?.dagResult.effectiveAbilityModifiers.int ?? 0;
    const chaMod = dag?.dagResult.effectiveAbilityModifiers.cha ?? 0;
    const burningAura =
      sacrificePlan && action.optionalSpellSlotBurn?.auraDamageDicePerSlot !== undefined
        ? {
            damageDice: `${sacrificePlan.slotLevel}${action.optionalSpellSlotBurn.auraDamageDicePerSlot}`,
            radiusFt: action.optionalSpellSlotBurn.auraRadiusFt ?? 10,
            saveDc: 10 + sacrificePlan.slotLevel + Math.max(intMod, chaMod),
            saveType: 'ref' as const,
            halfFireHalfUntyped: true
          }
        : undefined;

    const nextDoctrine = enterStanceSubsumption(doctrine, action.stanceGroupId, {
      overrideId: action.overrideId,
      subsumedStanceId: matchingId,
      keepSubsumedActive,
      startedTurn: state.globalTurn || 0,
      statusId: action.statusId,
      ...(action.maxMoveFtPerTurn !== undefined ? { maxMoveFtPerTurn: action.maxMoveFtPerTurn } : {}),
      ...(burningAura !== undefined ? { burningAura } : {})
    });

    let nextState = addComponent(state, actorId, nextDoctrine);
    const rawDnd = getDnD35EntityData(nextState, actorId);
    let nextMods = revokeModifiersByPathPrefix(rawDnd.statModifiers ?? [], sourcePath);
    let nextTempDr: ReadonlyArray<TemporaryDamageReductionEntry> = (rawDnd.temporaryDamageReductions ?? []).filter(
      (d) => d.sourcePath !== sourcePath
    );
    let nextBooks = rawDnd.spellbooksByClass;

    if (sacrificePlan && action.optionalSpellSlotBurn) {
      nextBooks = { ...(rawDnd.spellbooksByClass ?? {}), [sacrificePlan.classId]: sacrificePlan.updatedBook };
      if (action.optionalSpellSlotBurn.drPerSlotLevel !== undefined) {
        const rawDr = sacrificePlan.slotLevel * action.optionalSpellSlotBurn.drPerSlotLevel;
        const drAmount =
          action.optionalSpellSlotBurn.maxDr !== undefined
            ? Math.min(action.optionalSpellSlotBurn.maxDr, rawDr)
            : rawDr;
        nextTempDr = [
          ...nextTempDr,
          {
            sourcePath,
            amount: drAmount,
            bypassTags: action.optionalSpellSlotBurn.drBypassTags
          }
        ];
      }
    }

    for (const mod of action.modifiers) {
      nextMods = [
        ...nextMods,
        {
          targetStat: mod.target,
          value: mod.value,
          bonusType: mod.type,
          sourceId: `${poolId}:${mod.id}`,
          sourcePath,
          origin: 'su',
          ...(mod.condition !== undefined ? { condition: mod.condition } : {})
        }
      ];
    }

    nextState = setDnD35EntityData(nextState, actorId, {
      ...rawDnd,
      ...(nextBooks !== undefined ? { spellbooksByClass: nextBooks } : {}),
      statModifiers: nextMods,
      ...(nextTempDr.length > 0 ? { temporaryDamageReductions: nextTempDr } : {})
    });

    if (action.alternatingTurnPhases && action.alternatingTurnPhases.length > 0) {
      const updatedDoc = getComponent(nextState, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
      nextState = addComponent(
        nextState,
        actorId,
        setFeaturePhaseState(updatedDoc, action.overrideId, {
          phase: action.alternatingTurnPhases[0]!,
          armedTurn: nextState.globalTurn || 0,
          cyclePhases: action.alternatingTurnPhases
        })
      );
    }

    nextState = applyStatusEffect(
      nextState,
      actorId,
      action.statusId,
      action.optionalSpellSlotBurn?.durationRounds ?? 100,
      actorId,
      undefined,
      {
        displayName: label,
        sourcePath,
        isPermanent: action.optionalSpellSlotBurn?.durationRounds === undefined,
        replaceExisting: true,
        polarity: 'buff',
        ...(action.grantedTags.length > 0 ? { grantedTags: [...action.grantedTags] } : {})
      }
    );

    return {
      state: addMessage(
        nextState,
        `${label}: ${keepSubsumedActive ? 'Maintains alongside' : 'Subsumes'} ${matchingId.replace(/_/g, ' ')}.`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};

/**
 * Self-contained polymorphic unit that validates and expends a readied/granted maneuver
 * matching `{ disciplines, maneuverTypes }` from `TacticalDeckComponent` to execute a payload.
 */
export const expendManeuverActionUnit: PoolActionUnit<'expend_maneuver_action'> = {
  kind: 'expend_maneuver_action',
  validate: ({ state, actorId, label, action, sysContent, options }) => {
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    if (action.payloadKind === 'rending_bonus_damage') {
      const statuses = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
      const isShifted =
        (dag?.selfTags.includes('trait:shifter_shifted') ?? false) ||
        (statuses?.activeEffects.some(
          (e) => e.effectId === 'bcm_shifting_active' && (e.duration > 0 || e.isPermanent)
        ) ??
          false);
      if (!isShifted) {
        return {
          ok: false,
          state: reportActorActionBlocked(state, actorId, {
            headText: 'Requires Shifting',
            logMessage: `${label}: Requires active Shifting.`
          })
        };
      }
    }
    if (action.payloadKind === 'ricochet_full_attack' || action.payloadKind === 'blade_storm_all_targets') {
      if (dag?.resolvedWeapons.primaryWeapon.isThrown !== true) {
        return {
          ok: false,
          state: reportActorActionBlocked(state, actorId, {
            headText: 'Thrown Weapon Required',
            logMessage: `${label}: Requires a thrown weapon.`
          })
        };
      }
    }

    const dryRun = expendTacticalDeckManeuverByFilter(
      state,
      actorId,
      {
        disciplines: action.disciplines,
        maneuverTypes: action.maneuverTypes,
        ...(options?.maneuverId !== undefined ? { preferredManeuverId: options.maneuverId } : {})
      },
      sysContent
    );
    if (!dryRun.success) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'No Maneuver',
          logMessage: `${label}: ${dryRun.reason}`
        })
      };
    }
    return { ok: true };
  },
  execute: ({ state, actorId, poolId, label, action, options }) => {
    const sysContent = getDnD35SystemContent(state.campaign);
    const spent = expendTacticalDeckManeuverByFilter(
      state,
      actorId,
      {
        disciplines: action.disciplines,
        maneuverTypes: action.maneuverTypes,
        ...(options?.maneuverId !== undefined ? { preferredManeuverId: options.maneuverId } : {})
      },
      sysContent
    );
    if (!spent.success) {
      return {
        state: addMessage(state, `${label}: ${spent.reason}`, MessageLogCategory.System),
        success: false
      };
    }
    let nextState = spent.state;
    const statusId = action.statusId ?? `${poolId}_${action.payloadKind}`;
    const grantedTags = action.payloadKind === 'grant_returning_buff' ? ['effect:grant_returning'] : undefined;

    nextState = applyStatusEffect(nextState, actorId, statusId, action.durationRounds, actorId, undefined, {
      displayName: label,
      sourcePath: `pool:${poolId}/${action.payloadKind}`,
      replaceExisting: true,
      polarity: 'buff',
      ...(grantedTags !== undefined ? { grantedTags } : {})
    });

    if (action.payloadKind === 'pouncing_dual_strike' && options?.targetEntityId !== undefined) {
      const strikeRes = resolveDnD35eMeleeAttack(
        nextState,
        {
          type: IntentType.MeleeAttack,
          entityId: actorId,
          defenderId: options.targetEntityId
        },
        { dualWeaponStrike: true, skipActionBudgetCheck: true }
      );
      nextState = strikeRes.state;
    } else if (action.payloadKind === 'rending_bonus_damage' && options?.targetEntityId !== undefined) {
      const bonusRoll = Math.max(1, evaluateDiceExpression(action.bonusDamageDice ?? '2d6').total);
      nextState = queueDamageInstance(nextState, options.targetEntityId, {
        amount: bonusRoll,
        sourceEntityId: actorId,
        tags: ['slashing', 'rend']
      });
      nextState = processDnD35eDamage(nextState);
    } else if (action.payloadKind === 'ricochet_full_attack' || action.payloadKind === 'blade_storm_all_targets') {
      const dag = evaluateDnD35eEntityDAG(nextState, actorId);
      const actorPos = getComponent(nextState, actorId, ComponentType.Position) as PositionComponent | undefined;
      if (dag && actorPos) {
        const primary = dag.resolvedWeapons.primaryWeapon;
        const rangeIncrementFt = Math.max(5, primary.rangeIncrementFt ?? 10);
        const maxRangeFt = action.rangeFt > 0 ? action.rangeFt : rangeIncrementFt * 5;
        const livingHostiles = nextState.entities.filter((otherId) => {
          if (otherId === actorId) return false;
          if (!isHostile(nextState, actorId, otherId)) return false;
          if (getComponent(nextState, otherId, ComponentType.Death) !== undefined) return false;
          const f = getComponent(nextState, otherId, ComponentType.Fighter) as FighterComponent | undefined;
          const p = getComponent(nextState, otherId, ComponentType.Position) as PositionComponent | undefined;
          return f !== undefined && f.hp > 0 && p !== undefined;
        });

        if (action.payloadKind === 'blade_storm_all_targets') {
          for (const targetId of livingHostiles) {
            const targetPos = getComponent(nextState, targetId, ComponentType.Position) as PositionComponent;
            const distFt = measureFootprintToFootprintDistanceFt(
              actorPos.x,
              actorPos.y,
              actorPos.footprintWidth ?? 1,
              actorPos.footprintHeight ?? 1,
              targetPos.x,
              targetPos.y,
              targetPos.footprintWidth ?? 1,
              targetPos.footprintHeight ?? 1
            );
            if (distFt > maxRangeFt) continue;
            const rangedRes = resolveDnD35eRangedAttack(nextState, actorId, targetId, {
              distanceFt: distFt,
              rangeIncrementFt,
              weaponCategory: 'thrown',
              weaponDice: primary.weaponDice,
              damageType: primary.weaponDamageType,
              critThreatMin: primary.critThreatMin,
              critMultiplier: primary.critMultiplier,
              returning: true,
              forceSingleShot: true
            });
            nextState = rangedRes.state;
          }
        } else {
          const totalBab = dag.dagResult.effectiveBab ?? 0;
          const maxAttacks = Math.max(1, getIterativeBabSequence(totalBab).length);
          const alreadyHit = new Set<EntityId>();
          let originPos: PositionComponent = actorPos;

          for (let attackIdx = 0; attackIdx < maxAttacks; attackIdx++) {
            let bestTarget:
              { readonly id: EntityId; readonly distFt: number; readonly pos: PositionComponent } | undefined;
            for (const candId of livingHostiles) {
              if (alreadyHit.has(candId)) continue;
              if (getComponent(nextState, candId, ComponentType.Death) !== undefined) continue;
              const candFighter = getComponent(nextState, candId, ComponentType.Fighter) as
                FighterComponent | undefined;
              const candPos = getComponent(nextState, candId, ComponentType.Position) as PositionComponent | undefined;
              if (!candFighter || candFighter.hp <= 0 || !candPos) continue;
              const distFt = measureFootprintToFootprintDistanceFt(
                originPos.x,
                originPos.y,
                originPos.footprintWidth ?? 1,
                originPos.footprintHeight ?? 1,
                candPos.x,
                candPos.y,
                candPos.footprintWidth ?? 1,
                candPos.footprintHeight ?? 1
              );
              if (distFt > maxRangeFt) continue;
              if (!bestTarget || distFt < bestTarget.distFt) {
                bestTarget = { id: candId, distFt, pos: candPos };
              }
            }
            if (!bestTarget) break;
            alreadyHit.add(bestTarget.id);
            const rangedRes = resolveDnD35eRangedAttack(nextState, actorId, bestTarget.id, {
              distanceFt: bestTarget.distFt,
              rangeIncrementFt,
              weaponCategory: 'thrown',
              weaponDice: primary.weaponDice,
              damageType: primary.weaponDamageType,
              critThreatMin: primary.critThreatMin,
              critMultiplier: primary.critMultiplier,
              returning: true,
              forceSingleShot: true,
              extraAttackBonus: -ITERATIVE_ATTACK_PENALTY_STEP * attackIdx
            });
            nextState = rangedRes.state;
            originPos = bestTarget.pos;
          }
        }
      }
    }

    return {
      state: addMessage(
        nextState,
        `${label}: Expended ${spent.maneuver.name} to activate ${action.payloadKind.replace(/_/g, ' ')}.`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};

/**
 * Self-contained polymorphic unit that grants an extra action (`move`, `standard`, `full_round`, or `swift`)
 * onto the actor's round action budget via `grantExtraActionToBudget` (e.g. *Divine Impetus*).
 */
export const grantExtraActionUnit: PoolActionUnit<'grant_extra_action'> = {
  kind: 'grant_extra_action',
  execute: ({ state, actorId, label, action }) => {
    const rawDnd = getDnD35EntityData(state, actorId);
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const dexMod = dag?.dagResult.effectiveAbilityModifiers.dex ?? 0;
    const currentBudget = rawDnd.actionBudget ?? createRoundActionBudget({ dexModifier: dexMod });
    const nextBudget = grantExtraActionToBudget(currentBudget, action.grantedActionKind);
    const nextState = setDnD35EntityData(state, actorId, {
      ...rawDnd,
      actionBudget: nextBudget
    });
    return {
      state: addMessage(
        nextState,
        `${label}: Granted +1 ${action.grantedActionKind.replace(/_/g, ' ')} action this round.`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};

/**
 * Self-contained polymorphic unit managing alternating two-phase touch abilities via Tier 1
 * `TacticalDoctrineComponent.featurePhases` (e.g. *Touch of the Shadow Sun*: negative→positive).
 */
export const phasedTouchAbilityUnit: PoolActionUnit<'phased_touch_ability'> = {
  kind: 'phased_touch_ability',
  validate: ({ state, actorId, label, options }) => {
    if (options?.targetEntityId === undefined) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Target Required',
          logMessage: `${label}: Select a target.`
        })
      };
    }
    return { ok: true };
  },
  execute: ({ state, actorId, label, action, options }) => {
    const targetId = options?.targetEntityId ?? actorId;
    const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const phaseState = getFeaturePhaseState(doctrine, action.featureId);
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const abilityMod = action.addAbilityMod ? (dag?.dagResult.effectiveAbilityModifiers[action.addAbilityMod] ?? 0) : 0;
    const targetDnd = getDnD35EntityData(state, targetId);
    const isUndead = targetDnd.creatureType === 'undead';

    if (!phaseState || phaseState.phase === 'phase_one') {
      const scaledDice = resolveActorUnarmedDamageDice(dag, action.baseDice);
      const diceRoll = Math.max(1, evaluateDiceExpression(scaledDice).total + abilityMod);
      let nextState = state;
      if (isUndead) {
        const healRes = applyDnD35eHealingToActor(nextState, targetId, diceRoll);
        nextState = healRes.state;
      } else {
        nextState = queueDamageInstance(nextState, targetId, {
          amount: diceRoll,
          sourceEntityId: actorId,
          tags: ['negative_energy', 'touch']
        });
        nextState = processDnD35eDamage(nextState);
      }
      nextState = addComponent(
        nextState,
        actorId,
        setFeaturePhaseState(doctrine, action.featureId, {
          phase: 'phase_two',
          armedTurn: nextState.globalTurn || 0,
          storedValue: diceRoll
        })
      );
      return {
        state: addMessage(
          nextState,
          `${label}: Channeled ${diceRoll} negative energy (${isUndead ? 'healed undead' : 'damaged foe'}); healing touch armed.`,
          MessageLogCategory.System
        ),
        success: true
      };
    }

    const healAmount = Math.max(1, phaseState.storedValue ?? 1);
    let nextState = state;
    if (isUndead) {
      nextState = queueDamageInstance(nextState, targetId, {
        amount: healAmount,
        sourceEntityId: actorId,
        tags: ['positive_energy', 'touch']
      });
      nextState = processDnD35eDamage(nextState);
    } else {
      const healRes = applyDnD35eHealingToActor(nextState, targetId, healAmount);
      nextState = healRes.state;
    }
    nextState = addComponent(
      nextState,
      actorId,
      setFeaturePhaseState(doctrine, action.featureId, {
        phase: 'phase_one',
        armedTurn: nextState.globalTurn || 0,
        storedValue: 0
      })
    );
    return {
      state: addMessage(
        nextState,
        `${label}: Released ${healAmount} positive energy (${isUndead ? 'damaged undead' : 'healed target'}); negative energy touch re-armed.`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};

/**
 * Self-contained polymorphic unit for reactive ward/charge abilities tracked in `featurePhases`
 * (e.g. *Flame of the Shadow Sun*, *Void of the Shadow Sun*).
 */
export const reactiveWardChargeUnit: PoolActionUnit<'reactive_ward_charge'> = {
  kind: 'reactive_ward_charge',
  validate: ({ state, actorId, label, action }) => {
    const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const phaseState = getFeaturePhaseState(doctrine, action.featureId);
    const currentTurn = state.globalTurn || 0;
    if (phaseState?.cooldownUntilTurn !== undefined && currentTurn < phaseState.cooldownUntilTurn) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'On Cooldown',
          logMessage: `${label}: Recharging.`
        })
      };
    }
    return { ok: true };
  },
  execute: ({ state, actorId, poolId, label, action, options }) => {
    const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const phaseState = getFeaturePhaseState(doctrine, action.featureId);
    const currentTurn = state.globalTurn || 0;

    if (
      phaseState?.phase === 'charged' &&
      (phaseState.expiresTurn === undefined || currentTurn <= phaseState.expiresTurn)
    ) {
      const dag = evaluateDnD35eEntityDAG(state, actorId);
      const pos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
      const charLevel = Math.max(
        1,
        (dag?.dndData.tracks ?? []).reduce((sum, tr) => sum + tr.levels, 0)
      );
      const wisMod = dag?.dagResult.effectiveAbilityModifiers.wis ?? 0;
      const dc = 10 + Math.floor(charLevel / 2) + wisMod;
      const dmgType = action.chargedDamageType as DnD35DamageType;
      const chargedDice = action.chargedDamageDice ?? '2d6';
      let nextState = state;
      let hitCount = 0;

      if (action.chargedRadiusFt > 0 && pos) {
        const rolledDmg = Math.max(1, evaluateDiceExpression(chargedDice).total);
        for (const otherId of [...nextState.entities]) {
          if (otherId === actorId) continue;
          if (!isHostile(nextState, actorId, otherId)) continue;
          if (getComponent(nextState, otherId, ComponentType.Death) !== undefined) continue;
          const otherPos = getComponent(nextState, otherId, ComponentType.Position) as PositionComponent | undefined;
          if (!otherPos) continue;
          const distFt = measureFootprintToFootprintDistanceFt(
            pos.x,
            pos.y,
            pos.footprintWidth ?? 1,
            pos.footprintHeight ?? 1,
            otherPos.x,
            otherPos.y,
            otherPos.footprintWidth ?? 1,
            otherPos.footprintHeight ?? 1
          );
          if (distFt > action.chargedRadiusFt) continue;
          let finalDmg = rolledDmg;
          if (action.chargedSaveType) {
            const otherDag = evaluateDnD35eEntityDAG(nextState, otherId);
            const saveMod = otherDag?.dagResult.saves[action.chargedSaveType] ?? 0;
            const saveRes = resolveActorSavingThrow({
              state: nextState,
              entityId: otherId,
              saveType: action.chargedSaveType,
              saveModifier: saveMod,
              dc,
              saveEffect: 'half',
              sourceEntityId: actorId,
              effectTags: [dmgType, 'su']
            });
            nextState = saveRes.state;
            if (saveRes.success) finalDmg = Math.floor(finalDmg / 2);
          }
          if (finalDmg > 0) {
            nextState = queueDamageInstance(nextState, otherId, {
              amount: finalDmg,
              sourceEntityId: actorId,
              tags: [dmgType, 'energy', 'su']
            });
          }
          hitCount += 1;
        }
        if (hitCount > 0) {
          nextState = processDnD35eDamage(nextState);
        }
      } else if (options?.targetEntityId !== undefined) {
        const targetId = options.targetEntityId;
        const targetPos = getComponent(nextState, targetId, ComponentType.Position) as PositionComponent | undefined;
        const distFt =
          pos && targetPos
            ? measureFootprintToFootprintDistanceFt(
                pos.x,
                pos.y,
                pos.footprintWidth ?? 1,
                pos.footprintHeight ?? 1,
                targetPos.x,
                targetPos.y,
                targetPos.footprintWidth ?? 1,
                targetPos.footprintHeight ?? 1
              )
            : 0;
        if (action.chargedRangeFt <= 0 || distFt <= action.chargedRangeFt) {
          const targetDag = evaluateDnD35eEntityDAG(nextState, targetId);
          const atkBonus = (dag?.dagResult.effectiveBab ?? 0) + (dag?.dagResult.effectiveAbilityModifiers.dex ?? 0);
          const touchAc = targetDag?.dagResult.touchAcResolution.total ?? DND35E_BASE_AC;
          const rollRes = resolveAttackRoll({
            attackBonus: atkBonus,
            targetAC: touchAc,
            weaponDice: chargedDice,
            strModifier: 0,
            handedness: 'light',
            flatDamageBonus: 0,
            critThreatMin: 20,
            critMultiplier: 2
          });
          if (rollRes.hit) {
            const rolledDmg = Math.max(1, rollRes.totalDamage);
            nextState = queueDamageInstance(nextState, targetId, {
              amount: rolledDmg,
              sourceEntityId: actorId,
              tags: [dmgType, 'energy', 'touch', 'su']
            });
            nextState = processDnD35eDamage(nextState);
            hitCount = 1;
          }
        }
      }

      const cooldownRounds = phaseState.cooldownRoundsOnDischarge ?? action.cooldownRounds;
      const latestDoc = getComponent(nextState, actorId, ComponentType.TacticalDoctrine) as
        TacticalDoctrineComponent | undefined;
      if (cooldownRounds > 0) {
        nextState = addComponent(
          nextState,
          actorId,
          setFeaturePhaseState(latestDoc, action.featureId, {
            phase: 'cooldown',
            armedTurn: currentTurn,
            cooldownUntilTurn: currentTurn + cooldownRounds
          })
        );
      } else {
        const cleared = clearFeaturePhaseState(latestDoc, action.featureId);
        if (cleared) {
          nextState = addComponent(nextState, actorId, cleared);
        }
      }

      return {
        state: addMessage(
          nextState,
          `${label}: Discharged stored ${dmgType} energy (hit ${hitCount} target(s)).`,
          MessageLogCategory.CombatHit
        ),
        success: true
      };
    }

    let nextState = addComponent(
      state,
      actorId,
      setFeaturePhaseState(doctrine, action.featureId, {
        phase: 'ward_active',
        armedTurn: currentTurn,
        expiresTurn: currentTurn + action.wardDurationRounds,
        ...(action.triggerKind !== undefined ? { reactiveTriggerKind: action.triggerKind } : {}),
        ...(action.triggerDamageType !== undefined ? { reactiveTriggerDamageType: action.triggerDamageType } : {}),
        reactiveWardStatusId: action.wardStatusId,
        ...(action.cooldownRounds > 0 ? { cooldownRoundsOnDischarge: action.cooldownRounds } : {})
      })
    );
    nextState = applyStatusEffect(
      nextState,
      actorId,
      action.wardStatusId,
      action.wardDurationRounds,
      actorId,
      undefined,
      {
        displayName: label,
        sourcePath: `pool:${poolId}/${action.featureId}`,
        replaceExisting: true,
        polarity: 'buff'
      }
    );
    return {
      state: addMessage(nextState, `${label}: Reactive ward activated.`, MessageLogCategory.System),
      success: true
    };
  }
};

/**
 * Self-contained polymorphic unit for *Eternal Training*-style modal enemy bonus OR temporary
 * maneuver grant gated by an optional `requiredSelfTag` (e.g. `companion:eb_blade_guide:active`).
 */
export const temporaryManeuverOrEnemyTrainingUnit: PoolActionUnit<'temporary_maneuver_or_enemy_training'> = {
  kind: 'temporary_maneuver_or_enemy_training',
  validate: ({ state, actorId, label, action }) => {
    if (action.requiredSelfTag) {
      const dag = evaluateDnD35eEntityDAG(state, actorId);
      if (!dag?.selfTags.includes(action.requiredSelfTag)) {
        return {
          ok: false,
          state: reportActorActionBlocked(state, actorId, {
            headText: 'Unavailable',
            logMessage: `${label}: Requires ${action.requiredSelfTag}.`
          })
        };
      }
    }
    return { ok: true };
  },
  execute: ({ state, actorId, poolId, label, action, options }) => {
    const sysContent = getDnD35SystemContent(state.campaign);
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const bonusVal = Math.max(0, dag?.dagResult.effectiveAbilityModifiers[action.bonusAbility] ?? 0);
    const sourcePath = `pool:${poolId}/${action.featureId}`;

    if (options?.maneuverId) {
      const mDef = sysContent?.maneuvers?.[options.maneuverId];
      if (!mDef || (action.allowedDisciplines.length > 0 && !action.allowedDisciplines.includes(mDef.discipline))) {
        return {
          state: addMessage(state, `${label}: Selected maneuver does not qualify.`, MessageLogCategory.System),
          success: false
        };
      }
      const deckComp = getComponent(state, actorId, ComponentType.TacticalDeck) as TacticalDeckComponent | undefined;
      if (!deckComp) {
        return {
          state: addMessage(state, `${label}: No Tactical Deck available.`, MessageLogCategory.System),
          success: false
        };
      }
      const firstDeckKey = Object.keys(deckComp.decks)[0];
      if (!firstDeckKey) {
        return {
          state: addMessage(state, `${label}: No initiator deck found.`, MessageLogCategory.System),
          success: false
        };
      }
      const deck = deckComp.decks[firstDeckKey]!;
      const nextDeck = {
        ...deck,
        readiedIds: deck.readiedIds.includes(mDef.id) ? deck.readiedIds : [...deck.readiedIds, mDef.id],
        grantedIds:
          deck.refreshPolicy === 'random_draw_auto_refresh' && !deck.grantedIds.includes(mDef.id)
            ? [...deck.grantedIds, mDef.id]
            : deck.grantedIds
      };
      const nextState = addComponent(state, actorId, {
        ...deckComp,
        decks: { ...deckComp.decks, [firstDeckKey]: nextDeck }
      });
      return {
        state: addMessage(
          nextState,
          `${label}: Temporarily unlocked maneuver ${mDef.name} for the encounter.`,
          MessageLogCategory.System
        ),
        success: true
      };
    }

    const rawDnd = getDnD35EntityData(state, actorId);
    const nextMods = [
      ...revokeModifiersByPathPrefix(rawDnd.statModifiers ?? [], sourcePath),
      {
        targetStat: 'attack',
        value: bonusVal,
        bonusType: 'insight' as const,
        sourceId: `${poolId}:attack`,
        sourcePath,
        origin: 'ex' as const
      },
      {
        targetStat: 'strike_damage',
        value: bonusVal,
        bonusType: 'insight' as const,
        sourceId: `${poolId}:damage`,
        sourcePath,
        origin: 'ex' as const
      }
    ];
    let nextState = setDnD35EntityData(state, actorId, { ...rawDnd, statModifiers: nextMods });
    nextState = applyStatusEffect(nextState, actorId, action.statusId, action.durationRounds, actorId, undefined, {
      displayName: label,
      sourcePath,
      replaceExisting: true,
      polarity: 'buff'
    });
    return {
      state: addMessage(
        nextState,
        `${label}: Gained +${bonusVal} insight bonus on attacks and damage.`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};

/**
 * Self-contained polymorphic unit for *Emerald Immolation*-style explosive self-destruction
 * that damages nearby foes (half fire / half untyped, Reflex half), banishes extraplanar foes
 * failing an additional Will save, hides the caster off-board, and schedules a non-Game-Over
 * Tier 1 `PendingReformationRecord`.
 */
export const immolationNovaUnit: PoolActionUnit<'immolation_nova'> = {
  kind: 'immolation_nova',
  execute: ({ state, actorId, poolId, label, action }) => {
    const pos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const dc = action.baseDc + (dag?.dagResult.effectiveAbilityModifiers[action.saveAbility] ?? 0);
    const totalRolled = Math.max(2, evaluateDiceExpression(action.damageDice).total);
    const halfFire = Math.floor(totalRolled / 2);
    const halfUntyped = totalRolled - halfFire;
    let nextState = state;
    let hitCount = 0;

    if (pos) {
      for (const otherId of [...nextState.entities]) {
        if (otherId === actorId) continue;
        if (!isHostile(nextState, actorId, otherId)) continue;
        if (getComponent(nextState, otherId, ComponentType.Death) !== undefined) continue;
        const otherPos = getComponent(nextState, otherId, ComponentType.Position) as PositionComponent | undefined;
        if (!otherPos) continue;
        const distFt = measureFootprintToFootprintDistanceFt(
          pos.x,
          pos.y,
          pos.footprintWidth ?? 1,
          pos.footprintHeight ?? 1,
          otherPos.x,
          otherPos.y,
          otherPos.footprintWidth ?? 1,
          otherPos.footprintHeight ?? 1
        );
        if (distFt > action.radiusFt) continue;
        const otherDag = evaluateDnD35eEntityDAG(nextState, otherId);
        const refSaveMod = otherDag?.dagResult.saves.ref ?? 0;
        const saveRes = resolveActorSavingThrow({
          state: nextState,
          entityId: otherId,
          saveType: 'ref',
          saveModifier: refSaveMod,
          dc,
          saveEffect: 'half',
          sourceEntityId: actorId,
          effectTags: ['fire', 'su']
        });
        nextState = saveRes.state;
        const dmgMult = saveRes.success ? 0.5 : 1;
        const fireDmg = Math.max(0, Math.floor(halfFire * dmgMult));
        const untypedDmg = Math.max(0, Math.floor(halfUntyped * dmgMult));
        if (fireDmg > 0) {
          nextState = queueDamageInstance(nextState, otherId, {
            amount: fireDmg,
            sourceEntityId: actorId,
            tags: ['fire', 'energy']
          });
        }
        if (untypedDmg > 0) {
          nextState = queueDamageInstance(nextState, otherId, {
            amount: untypedDmg,
            sourceEntityId: actorId,
            tags: ['untyped']
          });
        }
        hitCount += 1;

        const isExtraplanar =
          (otherDag?.selfTags.includes('subtype:extraplanar') ?? false) ||
          (otherDag?.dndData.subtypes?.includes('extraplanar') ?? false);
        if (!saveRes.success && isExtraplanar) {
          const willMod = otherDag?.dagResult.saves.will ?? 0;
          const willRes = resolveActorSavingThrow({
            state: nextState,
            entityId: otherId,
            saveType: 'will',
            saveModifier: willMod,
            dc,
            saveEffect: 'negates',
            sourceEntityId: actorId,
            effectTags: ['banishment', 'su']
          });
          nextState = willRes.state;
          if (!willRes.success) {
            const targetName = resolveEntityDisplayName(nextState, otherId, 'Extraplanar foe');
            nextState = addComponent(nextState, otherId, { type: ComponentType.Death });
            nextState = removeComponent(nextState, otherId, ComponentType.Position);
            removeActor(otherId);
            nextState = addMessage(
              nextState,
              `${label}: ${targetName} fails its Will save and is banished back to its home plane!`,
              MessageLogCategory.CombatHit
            );
          }
        }
      }
    }

    if (hitCount > 0) {
      nextState = processDnD35eDamage(nextState);
    }

    // Hide caster off-board during reformation delay
    nextState = removeComponent(nextState, actorId, ComponentType.Position);
    removeActor(actorId);

    const delayRounds = Math.max(1, evaluateDiceExpression(action.reformationDelayDice).total);
    const reformTurn = (nextState.globalTurn || 0) + delayRounds;
    nextState = schedulePendingReformation(nextState, {
      reformationId: `immolation:${actorId}:${poolId}`,
      entityId: actorId,
      areaId: nextState.currentAreaId,
      x: pos?.x ?? 0,
      y: pos?.y ?? 0,
      ...(pos?.z !== undefined ? { z: pos.z } : {}),
      reformsAtTurn: reformTurn,
      kind: 'self_reformation',
      restoreFullHp: true,
      clearConditionIds: action.clearConditionIds,
      postReformStatusId: action.postReformStatusId,
      postReformStatusDurationTurns: action.postReformStatusDurationTurns,
      logMessage: `${resolveEntityDisplayName(nextState, actorId, 'The hero')} reforms from emerald ash in a blaze of vitality!`
    });

    return {
      state: addMessage(
        nextState,
        `${label}: Exploded in emerald fire (${totalRolled} dmg, DC ${dc}, hit ${hitCount} foes). Will reform in ${delayRounds} round(s).`,
        MessageLogCategory.CombatHit
      ),
      success: true
    };
  }
};

/**
 * Self-contained polymorphic unit for *Island in Time*: grants an immediate out-of-sequence
 * extra turn via Tier 1 `grantImmediateExtraTurn` while preserving initiative order.
 */
export const immediateExtraTurnUnit: PoolActionUnit<'immediate_extra_turn'> = {
  kind: 'immediate_extra_turn',
  validate: ({ state, actorId, label, action }) => {
    if (action.disallowDuringOwnTurn && state.activeTurnEntityId === actorId) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Own Turn',
          logMessage: `${label}: Cannot be used during your own turn.`
        })
      };
    }
    if (action.requiredSelfTag) {
      const dag = evaluateDnD35eEntityDAG(state, actorId);
      if (!dag?.selfTags.includes(action.requiredSelfTag)) {
        return {
          ok: false,
          state: reportActorActionBlocked(state, actorId, {
            headText: 'Unavailable',
            logMessage: `${label}: Requires ${action.requiredSelfTag}.`
          })
        };
      }
    }
    return { ok: true };
  },
  execute: ({ state, actorId, label, action }) => {
    const nextState = grantImmediateExtraTurn(state, actorId, {
      preserveInitiativeOrder: action.preserveInitiativeOrder,
      onRefreshActionBudget: (s, id) => {
        const dnd = getDnD35EntityData(s, id);
        const actorDag = evaluateDnD35eEntityDAG(s, id);
        const dexMod = actorDag?.dagResult.effectiveAbilityModifiers.dex ?? 0;
        return setDnD35EntityData(s, id, {
          ...dnd,
          actionBudget: createRoundActionBudget({ dexModifier: dexMod })
        });
      }
    });
    return {
      state: addMessage(nextState, `${label}: Acts immediately out of sequence!`, MessageLogCategory.System),
      success: true
    };
  }
};

/**
 * Self-contained polymorphic unit for *Dragon's Tooth*: sculpts a temporary stone pillar voxel,
 * validates earth/stone terrain, allows dismissing an active pillar, forces Reflex-or-prone on
 * occupants, and schedules automatic reversion via Tier 1 `construction.system.ts`.
 */
export const createTerrainPillarUnit: PoolActionUnit<'create_terrain_pillar'> = {
  kind: 'create_terrain_pillar',
  validate: ({ state, actorId, label, action, options }) => {
    const pos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
    const targetPos = options?.targetPos;
    if (!pos || !targetPos) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Target Required',
          logMessage: `${label}: Select a valid earth or stone tile within ${action.rangeFt} ft.`
        })
      };
    }
    const distFt = measureFootprintToFootprintDistanceFt(
      pos.x,
      pos.y,
      pos.footprintWidth ?? 1,
      pos.footprintHeight ?? 1,
      targetPos.x,
      targetPos.y,
      1,
      1
    );
    if (distFt > action.rangeFt) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Out of Range',
          logMessage: `${label}: Target tile exceeds ${action.rangeFt} ft range.`
        })
      };
    }
    const z = pos.z ?? 0;
    const tileId = getTileIdAt(state.map, targetPos.x, targetPos.y, z) ?? '';
    const tileDef = getTileDefAt(state, targetPos.x, targetPos.y, z);
    const tileTokens = [tileId.toLowerCase(), ...(tileDef?.tags ?? []).map((t) => t.toLowerCase())];
    const isInvalidTerrain =
      !tileDef ||
      tileDef.isOpenAir === true ||
      tileTokens.some((tok) => INVALID_PILLAR_TERRAIN_TOKENS.some((bad) => tok.includes(bad)));
    if (isInvalidTerrain) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Invalid Terrain',
          logMessage: `${label}: Pillar can only be raised from solid earth or stone.`
        })
      };
    }
    return { ok: true };
  },
  execute: ({ state, actorId, poolId, label, action, options }) => {
    const targetPos = options?.targetPos;
    if (!targetPos) {
      return {
        state: addMessage(state, `${label}: No target tile specified.`, MessageLogCategory.System),
        success: false
      };
    }
    const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
    const z = actorPos?.z ?? 0;
    const previousTileId = getTileIdAt(state.map, targetPos.x, targetPos.y, z);
    const sourceId = `pool:${poolId}`;

    // Dismiss existing pillar if targeting one already created by this ability
    const existingReverts = state.colonyState?.timedTerrainReverts ?? [];
    const matchingRevert = existingReverts.find(
      (r) =>
        r.areaId === state.currentAreaId &&
        r.x === targetPos.x &&
        r.y === targetPos.y &&
        r.z === z &&
        r.sourceId === sourceId
    );
    if (previousTileId === action.tileId && matchingRevert) {
      let dismissedState = sculptTerrainVoxel(state, targetPos.x, targetPos.y, z, matchingRevert.revertTileId, {
        dropYield: false
      });
      if (dismissedState.colonyState) {
        dismissedState = {
          ...dismissedState,
          colonyState: {
            ...dismissedState.colonyState,
            timedTerrainReverts: dismissedState.colonyState.timedTerrainReverts.filter((r) => r !== matchingRevert)
          }
        };
      }
      return {
        state: addMessage(
          dismissedState,
          `${label}: Dismissed the stone pillar at (${targetPos.x}, ${targetPos.y}).`,
          MessageLogCategory.System
        ),
        success: true
      };
    }

    let nextState: GameState = sculptTerrainVoxel(state, targetPos.x, targetPos.y, z, action.tileId, {
      dropYield: false
    });
    if (previousTileId !== undefined && previousTileId !== action.tileId) {
      nextState = scheduleTimedTerrainRevert(nextState, {
        areaId: nextState.currentAreaId,
        x: targetPos.x,
        y: targetPos.y,
        z,
        revertTileId: previousTileId,
        revertTurn: (nextState.globalTurn || 0) + action.durationRounds,
        sourceId
      });
    }

    if (action.proneOnFail) {
      const dag = evaluateDnD35eEntityDAG(nextState, actorId);
      const charLevel = Math.max(
        1,
        (dag?.dndData.tracks ?? []).reduce((sum, tr) => sum + tr.levels, 0)
      );
      const abMod = dag?.dagResult.effectiveAbilityModifiers[action.saveAbility] ?? 0;
      const dc = action.saveDcBase + Math.floor(charLevel / 2) + abMod;
      const sysContent = getDnD35SystemContent(nextState.campaign);
      for (const occId of [...nextState.entities]) {
        if (getComponent(nextState, occId, ComponentType.Death) !== undefined) continue;
        const occPos = getComponent(nextState, occId, ComponentType.Position) as PositionComponent | undefined;
        if (!occPos || occPos.x !== targetPos.x || occPos.y !== targetPos.y || (occPos.z ?? 0) !== z) continue;
        const occDag = evaluateDnD35eEntityDAG(nextState, occId);
        const refMod = occDag?.dagResult.saves.ref ?? 0;
        const saveRes = resolveActorSavingThrow({
          state: nextState,
          entityId: occId,
          saveType: 'ref',
          saveModifier: refMod,
          dc,
          saveEffect: 'negates',
          sourceEntityId: actorId,
          effectTags: ['earth', 'su']
        });
        nextState = saveRes.state;
        if (!saveRes.success) {
          const occDnd = getDnD35EntityData(nextState, occId);
          const nextConds = applyConditionWithEscalation(
            occDnd.conditions ?? [],
            'prone',
            sysContent?.conditionEffects
          );
          nextState = setDnD35EntityData(nextState, occId, { ...occDnd, conditions: nextConds });
          nextState = applyStatusEffect(nextState, occId, 'prone', 10, actorId, undefined, {
            displayName: 'Prone',
            linkedConditionId: 'prone',
            polarity: 'debuff',
            replaceExisting: true
          });
        }
      }
    }

    return {
      state: addMessage(
        nextState,
        `${label}: Raised a stone pillar at (${targetPos.x}, ${targetPos.y}) for ${action.durationRounds} rounds.`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};
