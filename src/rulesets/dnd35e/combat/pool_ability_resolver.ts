import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { canConsumeResourcePool, consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { runValidatedAction } from '../../../systems/effects/action_transaction.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { incrementTriggeredReactionUse } from '../../../systems/stance.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../types/game-state.types.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import { hydrateEntityRoundActionBudget } from '../cartridge/action_budget_hydration.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_IMMUNITY_KEY, DND35E_RULE_KEY, DND35E_SCALING_POOL_KEY } from '../constants/protocol_keys.constants.ts';
import { collectPoolIdsMatchingTag } from '../magic/spell_cast_helpers.ts';
import { rollD20 } from '../math/dice.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import {
  findActorResourcePoolDescriptor,
  findSystemResourcePoolDescriptor,
  resolveEffectivePoolActionCost
} from '../progression/ledger_resource_pools.ts';
import { hasActorImmunity } from '../semantic_tags.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { applyConditionWithEscalation } from './condition_registry.ts';
import { getPoolActionDescriptor, resolvePoolFuelSpec } from './pool_action_descriptors.ts';
import { executePoolActionUnit, validatePoolActionUnit } from './pool_actions/pool_action_registry.ts';
import {
  POOL_BUFF_DURATION_ROUNDS,
  TURN_UNDEAD_RANGE_FT,
  getEffectiveActorLevel,
  orderPoolIdsWithPreference,
  resolveEffectivePoolActionRangeFt,
  type ResourcePoolExecutionOptions,
  type SacrificeSlotPlan
} from './pool_actions/pool_action_unit.types.ts';

export { TURN_UNDEAD_RANGE_FT, resolveEffectivePoolActionRangeFt, type ResourcePoolExecutionOptions };

interface PoolExecutionPlan {
  readonly chargeAmountToSpend: number;
  readonly skipStandardCostAndCommit: boolean;
  readonly sacrificePlan: SacrificeSlotPlan | undefined;
  readonly spendCharge: boolean;
  readonly matchingAltIds: ReadonlyArray<string>;
}

/**
 * Executes an activated class or domain resource-pool ability from the hotbar
 * (e.g., Turn Undead, Destroy Undead, Lay on Hands, Barbarian Rage, Smite, Law Devotion).
 * Runs strict **Validate -> Execute -> Commit** (Rule #22) via Tier 1 `runValidatedAction`:
 * read-only action budget, charge/fuel, skill-rank, and polymorphic `PoolActionUnit.validate`
 * checks run before execution, and charges/action pips are committed strictly after execution succeeds.
 *
 * @param state Current immutable GameState.
 * @param actorId Entity activating the pool ability.
 * @param poolId ResourcePoolComponent key (e.g., `'turn_undead'`, `'destroy_undead'`, `'law_devotion'`).
 * @param options Optional sacrifice level, preferred alternate pool, or deterministic save roll.
 * @returns `{ state, success }`.
 */
export function executeDnD35eResourcePoolAbility(
  state: GameState,
  actorId: EntityId,
  poolId: string,
  options?: ResourcePoolExecutionOptions
): { readonly state: GameState; readonly success: boolean } {
  const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const entry = poolComp?.pools[poolId];
  const dndData = getDnD35EntityData(state, actorId);
  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
  const resolvedDesc =
    findActorResourcePoolDescriptor(dndData, poolId, sysContent, statusComp) ??
    (entry !== undefined ? findSystemResourcePoolDescriptor(poolId, sysContent) : undefined);
  const poolAction = resolvedDesc?.poolDesc.poolAction;
  const descriptor = getPoolActionDescriptor(poolAction);
  const label = entry?.label ?? resolvedDesc?.label ?? poolId.replace(/_/g, ' ');
  const normalizedId = poolId.toLowerCase();
  const actionCostRes = resolveEffectivePoolActionCost(state, actorId, poolId, entry, sysContent);
  const actionCost = actionCostRes.actionCost;
  const suppressedIds = dndData.suppressedBundleIds ?? [];

  const fuelSpec = resolvePoolFuelSpec(poolAction, entry);
  const alternatePoolTag = fuelSpec.fuelPoolTag;
  const alternatePoolCost = fuelSpec.fuelPoolCost ?? 1;
  const maxUses = entry?.max ?? resolvedDesc?.poolDesc.maxBase ?? 0;
  const isUnlimitedPool =
    ((entry?.unlimitedUses === true || resolvedDesc?.poolDesc.unlimitedUses === true) &&
      !(alternatePoolTag !== undefined && maxUses <= 0)) ||
    (poolAction !== undefined && descriptor !== undefined && descriptor.isUnlimitedUsesAtRuntime(poolAction));
  const resolvedPoolTags = entry?.poolTags ?? resolvedDesc?.poolDesc.poolTags ?? [];

  return runValidatedAction<PoolExecutionPlan, { readonly state: GameState; readonly success: boolean }>({
    state,
    validate: (cleanState) => {
      if (
        suppressedIds.includes(poolId) ||
        suppressedIds.includes(normalizedId) ||
        (resolvedDesc?.owningClassId !== undefined && suppressedIds.includes(`casting:${resolvedDesc.owningClassId}`))
      ) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'Suppressed',
            logMessage: `Cannot use ${label}: ability is currently suppressed by a violated oath or patron code.`
          })
        };
      }

      if (resolvedDesc?.poolDesc.minSkillRanks) {
        for (const [reqSkillId, minRanks] of Object.entries(resolvedDesc.poolDesc.minSkillRanks)) {
          let bestRanks = dndData.skillRanks[reqSkillId] ?? 0;
          const prefix = `${reqSkillId}:`;
          for (const [k, v] of Object.entries(dndData.skillRanks)) {
            if (k.startsWith(prefix) && v > bestRanks) {
              bestRanks = v;
            }
          }
          if (bestRanks < minRanks) {
            return {
              ok: false,
              state: reportActorActionBlocked(cleanState, actorId, {
                headText: `Requires ${minRanks} Ranks`,
                logMessage: `${label}: Requires at least ${minRanks} ranks in ${reqSkillId} (have ${bestRanks}).`
              })
            };
          }
        }
      }

      let chargeAmountToSpend = 1;
      let skipStandardCostAndCommit = false;
      let sacrificePlan: SacrificeSlotPlan | undefined;

      if (poolAction) {
        const unitValidation = validatePoolActionUnit({
          state: cleanState,
          actorId,
          poolId,
          label,
          action: poolAction,
          owningClassId: resolvedDesc?.owningClassId,
          poolTags: resolvedPoolTags,
          options,
          dndData,
          sysContent,
          actionCost,
          availableOwnCharges: entry?.current ?? 0
        });
        if (!unitValidation.ok) {
          return { ok: false, state: unitValidation.state };
        }
        chargeAmountToSpend = unitValidation.chargeAmountToSpend ?? 1;
        skipStandardCostAndCommit = unitValidation.skipStandardCostAndCommit === true;
        sacrificePlan = unitValidation.sacrificePlan;
      }

      if (skipStandardCostAndCommit) {
        return {
          ok: true,
          plan: {
            chargeAmountToSpend,
            skipStandardCostAndCommit: true,
            sacrificePlan,
            spendCharge: false,
            matchingAltIds: []
          }
        };
      }

      // Read-only action budget check
      const baseDnd = getDnD35EntityData(cleanState, actorId);
      if (cleanState.engineMode === EngineMode.TurnBased || baseDnd.actionBudget !== undefined) {
        const activeBudget = baseDnd.actionBudget ?? hydrateEntityRoundActionBudget(cleanState, actorId);
        const actionCheck = consumeActionCostFromBudget(activeBudget, actionCost);
        if (!actionCheck.allowed) {
          return {
            ok: false,
            state: reportActorActionBlocked(cleanState, actorId, {
              headText: actionCheck.shortLabel ?? 'No Action',
              logMessage: `${label}: ${actionCheck.reason ?? `No ${actionCost} action remaining this round.`}`
            })
          };
        }
      }

      // Read-only own-charge / alternate-fuel-pool check
      const curPoolComp = getComponent(cleanState, actorId, ComponentType.ResourcePool) as
        ResourcePoolComponent | undefined;
      const ownCanConsume =
        chargeAmountToSpend <= 0 || canConsumeResourcePool(cleanState, actorId, poolId, chargeAmountToSpend).allowed;
      const matchingAltIds = alternatePoolTag
        ? orderPoolIdsWithPreference(
            new Set<string>([
              ...collectPoolIdsMatchingTag(dndData, alternatePoolTag, sysContent),
              ...Object.entries(curPoolComp?.pools ?? {})
                .filter(([, entryObj]) => entryObj.poolTags?.includes(alternatePoolTag))
                .map(([id]) => id)
            ]),
            options?.preferredPoolId
          )
        : [];
      const altTotalAvailable = alternatePoolTag
        ? matchingAltIds.reduce((sum, mid) => sum + (curPoolComp?.pools[mid]?.current ?? 0), 0)
        : 0;
      const hasAltCharges = alternatePoolTag !== undefined && altTotalAvailable >= alternatePoolCost;

      if (!isUnlimitedPool && !ownCanConsume && !hasAltCharges) {
        if (alternatePoolTag && altTotalAvailable > 0) {
          return {
            ok: false,
            state: reportActorActionBlocked(cleanState, actorId, {
              headText: `${altTotalAvailable}/${alternatePoolCost} Uses`,
              logMessage: `${label}: Requires ${alternatePoolCost} uses of ${alternatePoolTag} (only ${altTotalAvailable} available).`
            })
          };
        }
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: maxUses > 0 ? `0/${maxUses} Uses` : '0 Uses',
            logMessage: `${label}: No uses remaining.`
          })
        };
      }

      // Read-only action-cost-override fuel pool check
      if (actionCostRes.appliedOverrideFuelPoolId !== undefined) {
        const fuelId = actionCostRes.appliedOverrideFuelPoolId;
        const fuelCost = actionCostRes.appliedOverrideFuelPoolCost ?? 1;
        if (!canConsumeResourcePool(cleanState, actorId, fuelId, fuelCost).allowed) {
          return {
            ok: false,
            state: reportActorActionBlocked(cleanState, actorId, {
              headText: `Requires ${fuelCost} ${fuelId}`,
              logMessage: `${label}: Requires ${fuelCost} use(s) of ${fuelId}.`
            })
          };
        }
      }

      return {
        ok: true,
        plan: {
          chargeAmountToSpend,
          skipStandardCostAndCommit: false,
          sacrificePlan,
          spendCharge: !isUnlimitedPool && chargeAmountToSpend > 0,
          matchingAltIds
        }
      };
    },
    execute: (cleanState, plan) => {
      if (poolAction) {
        return executePoolActionUnit({
          state: cleanState,
          actorId,
          poolId,
          label,
          action: poolAction,
          owningClassId: resolvedDesc?.owningClassId,
          poolTags: resolvedPoolTags,
          options,
          sacrificePlan: plan.sacrificePlan,
          consumedChargeAmount: plan.chargeAmountToSpend,
          actionCost
        });
      }

      const buffStatusId = `pool_${normalizedId}_active`;
      let nextState = applyStatusEffect(cleanState, actorId, buffStatusId, POOL_BUFF_DURATION_ROUNDS, actorId);
      nextState = addFloatingText(nextState, actorId, label.toUpperCase(), '#ffd166');
      const activationMsg = isUnlimitedPool
        ? `Activated ${label}.`
        : `Activated ${label} (${Math.max(0, (entry?.current ?? 1) - 1)}/${entry?.max ?? 1} uses remaining).`;
      return {
        state: addMessage(nextState, activationMsg, MessageLogCategory.System),
        success: true
      };
    },
    commit: (executedState, plan) => {
      if (plan.skipStandardCostAndCommit) {
        return executedState;
      }

      let next = executedState;
      const latestDnd = getDnD35EntityData(next, actorId);
      if (next.engineMode === EngineMode.TurnBased || latestDnd.actionBudget !== undefined) {
        const activeBudget = latestDnd.actionBudget ?? hydrateEntityRoundActionBudget(next, actorId);
        const actionRes = consumeActionCostFromBudget(activeBudget, actionCost);
        if (actionRes.allowed) {
          next = setDnD35EntityData(next, actorId, { ...latestDnd, actionBudget: actionRes.budget });
        }
      }

      if (plan.spendCharge) {
        const ownConsumed = consumeResourcePool(next, actorId, poolId, plan.chargeAmountToSpend);
        if (ownConsumed.allowed) {
          next = ownConsumed.state;
        } else if (alternatePoolTag && plan.matchingAltIds.length > 0) {
          let remainingToSpend = alternatePoolCost;
          for (const mid of plan.matchingAltIds) {
            if (remainingToSpend <= 0) break;
            const avail =
              (getComponent(next, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined)?.pools[mid]
                ?.current ?? 0;
            if (avail <= 0) continue;
            const spendHere = Math.min(avail, remainingToSpend);
            const subConsumed = consumeResourcePool(next, actorId, mid, spendHere);
            if (subConsumed.allowed) {
              next = subConsumed.state;
              remainingToSpend -= spendHere;
            }
          }
        }
      }

      if (actionCostRes.appliedOverrideFuelPoolId !== undefined) {
        const fuelId = actionCostRes.appliedOverrideFuelPoolId;
        const fuelCost = actionCostRes.appliedOverrideFuelPoolCost ?? 1;
        const fuelConsumed = consumeResourcePool(next, actorId, fuelId, fuelCost);
        if (fuelConsumed.allowed) {
          next = fuelConsumed.state;
        }
      }

      if (actionCostRes.appliedOverrideId !== undefined && actionCostRes.appliedOverrideMaxUsesPerRound !== undefined) {
        const doctrine = getComponent(next, actorId, ComponentType.TacticalDoctrine) as
          TacticalDoctrineComponent | undefined;
        next = addComponent(
          next,
          actorId,
          incrementTriggeredReactionUse(doctrine, `pool_cost_override:${actionCostRes.appliedOverrideId}`)
        );
      }

      return next;
    }
  });
}

/**
 * Parameters for computing an actor's daily Stunning Fist uses
 * (`cartridge:stunning-fist-use-economy`).
 */
export interface ComputeStunningFistDailyUsesParams {
  /** Total levels in Monk (or classes with 1/level Stunning Fist scaling). */
  readonly monkLevels: number;
  /** Total levels in non-Monk classes (contribute 1 use per 4 levels). */
  readonly otherLevels: number;
  /** Bonus uses from `stunning_fist_uses` StatModifiers (e.g., Extra Stunning feat +3). */
  readonly extraStunningModifiers?: number;
}

/**
 * Computes canonical SRD Stunning Fist daily uses:
 * `monkLevels + floor(otherLevels / 4) + extraStunningModifiers`
 * (`cartridge:stunning-fist-use-economy`).
 */
export function computeStunningFistDailyUses(params: ComputeStunningFistDailyUsesParams): number {
  return Math.max(
    0,
    params.monkLevels + Math.floor(Math.max(0, params.otherLevels) / 4) + (params.extraStunningModifiers ?? 0)
  );
}

/** Parameters for resolving a pre-attack Stunning Fist declaration and on-hit Fortitude save. */
export interface ResolveStunningFistStrikeParams {
  readonly currentUses: number;
  readonly attackHit: boolean;
  readonly attackerHd: number;
  readonly wisMod: number;
  readonly specialAbilityDcBonus?: number;
  readonly targetFortSaveMod: number;
  readonly targetTags?: ReadonlyArray<string>;
  readonly targetImmunities?: ReadonlyArray<string>;
  readonly forcedSaveRoll?: number;
}

/** Result of resolving a Stunning Fist strike declaration. */
export interface StunningFistStrikeResolutionResult {
  readonly declared: boolean;
  readonly remainingUses: number;
  readonly saveDc: number;
  readonly targetImmune: boolean;
  readonly saveRollTotal?: number;
  readonly stunned: boolean;
  readonly stunDurationRounds: number;
}

/**
 * Resolves a Stunning Fist declaration before the attack roll (consuming 1 daily use even on a miss
 * per PHB p. 101) and evaluates the Fortitude save (`DC 10 + floor(HD / 2) + WIS mod + DC bonus`)
 * on a hit (`cartridge:stunning-fist-use-economy`).
 */
export function resolveStunningFistStrike(params: ResolveStunningFistStrikeParams): StunningFistStrikeResolutionResult {
  const saveDc = 10 + Math.floor(params.attackerHd / 2) + params.wisMod + (params.specialAbilityDcBonus ?? 0);

  if (params.currentUses <= 0) {
    return {
      declared: false,
      remainingUses: 0,
      saveDc,
      targetImmune: false,
      stunned: false,
      stunDurationRounds: 0
    };
  }

  const remainingUses = params.currentUses - 1;
  if (!params.attackHit) {
    return {
      declared: true,
      remainingUses,
      saveDc,
      targetImmune: false,
      stunned: false,
      stunDurationRounds: 0
    };
  }

  const tags = params.targetTags ?? [];
  const targetImmunities = params.targetImmunities ?? [];
  const targetImmune =
    hasActorImmunity(targetImmunities, tags, DND35E_IMMUNITY_KEY.Stunning) ||
    hasActorImmunity(targetImmunities, tags, DND35E_IMMUNITY_KEY.CriticalHits) ||
    tags.some(
      (t) =>
        t === 'immune:stun' ||
        t === 'immune:stunning' ||
        t === 'immune:critical' ||
        t === 'immune:critical_hits' ||
        t === 'type:construct' ||
        t === 'type:undead' ||
        t === 'type:plant' ||
        t === 'type:ooze' ||
        t === 'type:elemental' ||
        t === 'subtype:incorporeal' ||
        t === 'incorporeal'
    );
  if (targetImmune) {
    return {
      declared: true,
      remainingUses,
      saveDc,
      targetImmune: true,
      stunned: false,
      stunDurationRounds: 0
    };
  }

  const saveRoll = rollD20('save', params.targetFortSaveMod, params.forcedSaveRoll);
  const stunned = saveRoll.total < saveDc;

  return {
    declared: true,
    remainingUses,
    saveDc,
    targetImmune: false,
    saveRollTotal: saveRoll.total,
    stunned,
    stunDurationRounds: stunned ? 1 : 0
  };
}

/**
 * Live-state Stunning Fist SPOC checking `stunning_fist_attack` rule override, hydrating/consuming
 * daily uses in `ResourcePoolComponent` (`stunning_fist`) using the data-driven
 * `stunning_fist_full_progression_level` scaling pool instead of hardcoded class checks.
 */
export function resolveActorStunningFistAttempt(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly attackHit: boolean;
  readonly forcedSaveRoll?: number | undefined;
}): {
  readonly state: GameState;
  readonly resolution: StunningFistStrikeResolutionResult;
  readonly reason?: string | undefined;
} {
  const { state, attackerId, defenderId, attackHit } = params;
  const attackerDag = evaluateDnD35eEntityDAG(state, attackerId);
  const defenderDag = evaluateDnD35eEntityDAG(state, defenderId);
  if (!attackerDag || !defenderDag) {
    return {
      state,
      resolution: {
        declared: false,
        remainingUses: 0,
        saveDc: 10,
        targetImmune: false,
        stunned: false,
        stunDurationRounds: 0
      },
      reason: 'Missing D&D 3.5e entity data.'
    };
  }

  const hasStunningFist =
    attackerDag.ruleOverrides?.some(
      (r) =>
        r.ruleKey === DND35E_RULE_KEY.StunningFistAttack &&
        r.value === true &&
        (!r.condition || matchesEntityTagCondition(r.condition, undefined, undefined, attackerDag.selfTags))
    ) === true;
  const attackerDnd = attackerDag.dndData;
  const totalHd = getEffectiveActorLevel(attackerDnd);
  const wisMod = attackerDag.dagResult.effectiveAbilityModifiers.wis;
  const dcMods = (attackerDag.statModifiers ?? []).filter((m) => m.targetStat === 'special_ability_save_dc');
  const mutualBlindDcBonus =
    (attackerDag.ruleOverrides ?? []).some(
      (r) => r.ruleKey === DND35E_RULE_KEY.SelfBlindCounterBlind && r.value === true
    ) &&
    attackerDag.selfTags.includes('condition:blinded') &&
    defenderDag.selfTags.includes('condition:blinded')
      ? 2
      : 0;
  const specialAbilityDcBonus =
    (dcMods.length > 0
      ? resolveTypedModifiers(dcMods, {
          selfTags: attackerDag.selfTags,
          effectTags: ['ability:stunning_fist']
        })
      : 0) + mutualBlindDcBonus;

  if (!hasStunningFist) {
    return {
      state,
      resolution: {
        declared: false,
        remainingUses: 0,
        saveDc: 10 + Math.floor(totalHd / 2) + wisMod + specialAbilityDcBonus,
        targetImmune: false,
        stunned: false,
        stunDurationRounds: 0
      },
      reason: 'Requires Stunning Fist (stunning_fist_attack).'
    };
  }

  const fullProgressionLevels = Math.min(
    totalHd,
    Math.max(0, attackerDnd.scalingPools?.[DND35E_SCALING_POOL_KEY.StunningFistFullLevel] ?? 0)
  );
  const otherLevels = Math.max(0, totalHd - fullProgressionLevels);
  const extraUseMods = (attackerDag.statModifiers ?? []).filter((m) => m.targetStat === 'stunning_fist_uses');
  const extraStunningModifiers =
    extraUseMods.length > 0 ? resolveTypedModifiers(extraUseMods, { selfTags: attackerDag.selfTags }) : 0;
  const computedMax = Math.max(
    1,
    computeStunningFistDailyUses({
      monkLevels: fullProgressionLevels,
      otherLevels,
      extraStunningModifiers
    })
  );

  const poolComp = getComponent(state, attackerId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const existingPool = poolComp?.pools['stunning_fist'];
  const currentUses = existingPool?.current ?? computedMax;
  const maxUses = existingPool?.max ?? computedMax;

  const resolution = resolveStunningFistStrike({
    currentUses,
    attackHit,
    attackerHd: totalHd,
    wisMod,
    specialAbilityDcBonus,
    targetFortSaveMod: defenderDag.dagResult.saves.fort,
    targetTags: defenderDag.selfTags,
    targetImmunities: defenderDag.dndData.immunities ?? [],
    ...(params.forcedSaveRoll !== undefined ? { forcedSaveRoll: params.forcedSaveRoll } : {})
  });

  if (!resolution.declared) {
    return {
      state: reportActorActionBlocked(state, attackerId, {
        headText: '0 Uses',
        logMessage: 'Stunning Fist: No daily uses remaining.'
      }),
      resolution,
      reason: 'No daily uses remaining.'
    };
  }

  let nextState = addComponent(state, attackerId, {
    type: ComponentType.ResourcePool,
    pools: {
      ...(poolComp?.pools ?? {}),
      stunning_fist: {
        current: resolution.remainingUses,
        max: maxUses,
        resetOnRest: existingPool?.resetOnRest ?? true,
        refreshCycle: existingPool?.refreshCycle ?? 'rest_8h',
        label: existingPool?.label ?? 'Stunning Fist',
        poolTags: existingPool?.poolTags ?? ['stunning_fist', 'monk']
      }
    }
  });

  const targetName = resolveEntityDisplayName(nextState, defenderId, 'Target');
  if (!attackHit) {
    nextState = addMessage(
      nextState,
      `Stunning Fist misses ${targetName} (${resolution.remainingUses}/${maxUses} uses remaining).`,
      MessageLogCategory.CombatMiss
    );
    return { state: nextState, resolution };
  }

  if (resolution.targetImmune) {
    nextState = addMessage(nextState, `${targetName} is immune to Stunning Fist!`, MessageLogCategory.CombatMiss);
    return { state: nextState, resolution };
  }

  if (resolution.stunned) {
    const sysContent = getDnD35SystemContent(nextState.campaign) ?? undefined;
    const defDnd = getDnD35EntityData(nextState, defenderId);
    nextState = setDnD35EntityData(nextState, defenderId, {
      ...defDnd,
      conditions: applyConditionWithEscalation(defDnd.conditions, 'stunned', sysContent?.conditionEffects)
    });
    nextState = applyStatusEffect(nextState, defenderId, 'stunning_fist_stunned', 1, attackerId, undefined, {
      displayName: 'Stunned (Stunning Fist)',
      polarity: 'debuff',
      replaceExisting: true,
      linkedConditionId: 'stunned',
      grantedTags: ['condition:stunned']
    });
    nextState = addMessage(
      addFloatingText(nextState, defenderId, 'STUNNED!', '#f59e0b'),
      `Stunning Fist: ${targetName} fails Fortitude save (${resolution.saveRollTotal ?? 0} vs DC ${resolution.saveDc}) and is stunned for 1 round!`,
      MessageLogCategory.CombatHit
    );
    return { state: nextState, resolution };
  }

  nextState = addMessage(
    nextState,
    `Stunning Fist: ${targetName} succeeds on Fortitude save (${resolution.saveRollTotal ?? 0} vs DC ${resolution.saveDc}).`,
    MessageLogCategory.CombatMiss
  );
  return { state: nextState, resolution };
}
