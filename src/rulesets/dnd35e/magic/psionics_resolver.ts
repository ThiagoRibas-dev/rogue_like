/**
 * @file XPH Psionics & Psi-Like Ability Manifestation Resolver (`psionics_resolver.ts`).
 * Executes psionic power manifestations and auto-augmented Psi-Like Abilities (PLAs),
 * honoring `power_points` pools, `basePp + augment <= ML` caps, `psionicsMagicTransparency`,
 * and off-turn Immediate Action defense windows.
 */

import { AttackDeliveryKind } from '../../../constants/friendly_fire.constants.ts';
import { getComponent, addComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import {
  canConsumeResourcePool,
  consumeResourcePool,
  transferResourcePoolCharge
} from '../../../core/ecs/ecs_lifecycle.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import { rng } from '../../../core/rng.ts';
import { CONSOLE_EFFECT_TAG } from '../../../constants/protocol_keys.constants.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { queueDamageInstance } from '../../../systems/combat/damage_queue.ts';
import { canAttackHarmTarget } from '../../../systems/combat/friendly_fire.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { runValidatedAction } from '../../../systems/effects/action_transaction.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { resolveCardinalFacingVector } from '../../../systems/movement_footprint.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { enterTargetingMode } from '../../../systems/targeting_primitives.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type ResourcePoolComponent
} from '../../../types/components.types.ts';
import { type EntityId, type GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import { triggerReactiveSpellAfflictions } from '../afflictions/affliction_reactive_magic.ts';
import { processDnD35eDamage } from '../cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { evaluateIncomingMagicOrPsionicReaction } from '../combat/immediate_reactions.ts';
import { consumeStolenArcanaEntry, findStolenArcanaEntryForSpellOrPower } from '../combat/steal_arcana_state.ts';
import { applyDnD35eHealingToActor } from '../combat/maneuver_healing.ts';
import { resolveActorSaveDcBonusFromModifiers } from '../combat/invariant_scaling.ts';
import { consumeArmedDeclaredRollBonus, tryExecuteDeclarativeRollReroll } from '../combat/roll_intervention.ts';
import { resolveActorSaveModifierFromDAG } from '../combat/save_modifier_helper.ts';
import { resolveActorSavingThrow } from '../combat/saving_throw_resolver.ts';
import {
  buildBypassTag,
  DND35E_IMMUNITY_KEY,
  DND35E_PSIONICS_KEY,
  DND35E_RULE_KEY,
  DR_BYPASS_KEY
} from '../constants/protocol_keys.constants.ts';
import { hasActorImmunity } from '../semantic_tags.ts';
import {
  computeDiceExpressionExpectedAverage,
  computeDiceExpressionMaximum,
  evaluateDiceExpression
} from '../math/dice.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { evaluateAndSpendDnD35eXp, restoreSpentDnD35eXp } from '../progression/xp_expenditure.ts';
import { measureFootprintToFootprintDistanceFt } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { buildSyntheticCapabilitySpell } from '../capabilities/capability_effect_bridge.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { StatModifier } from '../types/dnd35e.types.ts';
import { type DnD35PsionicPowerDefinition, getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { computeAoEAffectedSquares } from './aoe_rest.ts';
import { applyPermanenceToActiveEffect } from './effect_lifecycle_resolver.ts';
import { computeScalingRangeTiles } from './magic_range.ts';
import { executePlanarTransitEffect, isAttackBlockedByPlanarPhase } from './planar_transit_resolver.ts';
import { buildDnD35eTargetingSpec, isOffensiveDnD35PsionicPower } from './target_category_filter.ts';
import {
  collectActorPsiLikeAbilities,
  parsePsionicEffectId,
  resolvePlaResourcePoolId,
  resolvePowerManifestingClassTrack,
  resolvePsionicPowerScale
} from './psionics_scaling.ts';
import { resolvePsionicFocusRiders, summarizeMetapsionics } from './metapsionic_resolver.ts';
import { clearPsionicFocusOnZeroPpOrSleep, expendPsionicFocus } from './psionic_focus.ts';
import { applyInboundPpSurcharge, resolveSpatialFieldResourceSurcharge } from './psionic_pp_surcharge.ts';
import {
  applyMagicPsionicDamageMitigation,
  resolveEffectiveResistanceAgainstEffect,
  rollResistancePenetrationCheck
} from './resistance_resolver.ts';
import { type MetamagicSpellModifiers } from './metamagic_dispel.ts';
import { applyResolvedSpellEffectsToTarget } from './spell_cast_effects.ts';
import { isPlacementOrFieldUnit } from './spell_cast_helpers.ts';
import { resolveHdCappedLevelBonus, resolveResistancePenetrationModifierBonus } from './spell_modifiers.ts';
import { executeDnD35eSpellCast } from './spell_cast_resolver.ts';
import { executeWishLikeEffect, type WishEffectRequest } from './wish_effect_resolver.ts';

function queuePsionicDamage(
  state: GameState,
  targetId: EntityId,
  casterId: EntityId,
  amount: number,
  damageType: string
): GameState {
  if (amount <= 0) return state;
  const queued = queueDamageInstance(state, targetId, {
    amount,
    sourceEntityId: casterId,
    tags: [CONSOLE_EFFECT_TAG.Spell, damageType, buildBypassTag(DR_BYPASS_KEY.All)]
  });
  return processDnD35eDamage(queued);
}

function resolvePowerRangeTiles(power: DnD35PsionicPowerDefinition, ml: number, rangeMultiplier = 1): number {
  const baseTiles = computeScalingRangeTiles(power.rangeType, Math.max(1, ml), power.rangeFt);
  if (power.rangeType === 'personal' || power.rangeType === 'touch' || rangeMultiplier <= 1) {
    return baseTiles;
  }
  return Math.max(baseTiles, Math.round(baseTiles * rangeMultiplier));
}

/** Execution options for `executePsionicPower`. */
export interface ExecutePsionicPowerOptions {
  readonly powerId: string;
  readonly isPsiLikeAbility: boolean;
  readonly requestedAugmentPp?: number | undefined;
  readonly metapsionicFeatIds?: ReadonlyArray<string> | undefined;
  readonly focusRiderFeatIds?: ReadonlyArray<string> | undefined;
  readonly take10MlCheck?: boolean | undefined;
  readonly bypassCost?: boolean | undefined;
  readonly requestedExtraXp?: number | undefined;
  readonly targetEffectId?: string | undefined;
  readonly linkedTargetIds?: ReadonlyArray<EntityId> | undefined;
  readonly wishRequest?: WishEffectRequest | undefined;
  readonly manifesterLevelOverride?: number | undefined;
  readonly manifestingClassId?: string | undefined;
  readonly wildSurgeBoost?: number | undefined;
  readonly overchannelBoost?: number | undefined;
  readonly forcedEnervationRoll?: number | undefined;
  readonly forcedPrRoll?: number | undefined;
  readonly forcedSaveRoll?: number | undefined;
}

/**
 * Initiates manifesting a psionic power or activating a Psi-Like Ability from `effectId`
 * (`'pla:<powerId>'` or `'psionic:<powerId>[=<augmentPp>]'`).
 * Self/burst powers manifest immediately; creature/targeted powers enter aimed targeting mode.
 */
export function initiatePsionicAbilityUse(
  state: GameState,
  actorId: EntityId,
  effectId: string
): { readonly state: GameState; readonly success: boolean } {
  const parsed = parsePsionicEffectId(effectId);
  if (!parsed) return { state, success: false };

  const sys = getDnD35SystemContent(state.campaign);
  const power = sys?.psionicPowers?.[parsed.powerId];
  if (!power) {
    return {
      state: addMessage(state, `Unknown psionic power "${parsed.powerId}".`, MessageLogCategory.System),
      success: false
    };
  }

  const pos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (power.rangeType === 'personal' || power.areaShape === 'burst_self' || power.targetScope === 'self') {
    const targetPos = pos ? { x: pos.x, y: pos.y, z: pos.z ?? 0 } : { x: 0, y: 0, z: 0 };
    return executePsionicPower(state, actorId, targetPos, {
      powerId: power.id,
      isPsiLikeAbility: parsed.mode === 'pla',
      requestedAugmentPp: parsed.explicitAugmentPp,
      ...(parsed.metapsionicFeatIds !== undefined ? { metapsionicFeatIds: parsed.metapsionicFeatIds } : {})
    });
  }

  const dndData = getDnD35EntityData(state, actorId);
  const initMeta = summarizeMetapsionics(dndData, sys, parsed.metapsionicFeatIds, power.discipline, power.id);
  if (!initMeta.valid) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Invalid Metapsionic',
        logMessage: `${power.name}: ${initMeta.reason ?? 'Invalid metapsionic selection.'}`,
        dedupeKey: `${actorId}:psionics:${power.id}:meta`
      }),
      success: false
    };
  }
  const scaled = resolvePsionicPowerScale(dndData, power, {
    isPsiLikeAbility: parsed.mode === 'pla',
    requestedAugmentPp: parsed.explicitAugmentPp,
    metapsionicPpFee: initMeta.ppFee,
    sysContent: sys
  });
  if (scaled.exceedsManifesterCap) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Exceeds ML Cap',
        logMessage: `${power.name}: Total PP (${power.basePpCost + (parsed.explicitAugmentPp ?? 0)}) exceeds Manifester Level (${scaled.manifesterLevel}).`,
        dedupeKey: `${actorId}:psionics:${power.id}:cap`
      }),
      success: false
    };
  }

  const maxRangeTiles = Math.max(1, resolvePowerRangeTiles(power, scaled.manifesterLevel, initMeta.rangeMultiplier));
  if (!pos) return { state, success: false };

  const verb = parsed.mode === 'pla' ? DND35E_PSIONICS_KEY.VerbActivatePla : DND35E_PSIONICS_KEY.VerbManifestPower;
  const normalizedAoeShape = power.areaShape === 'cone' ? 'cone' : undefined;
  const targetingSpec = buildDnD35eTargetingSpec({
    baseContext: {
      verb,
      spellId: power.id,
      ...(parsed.explicitAugmentPp !== undefined ? { requestedAugmentPp: parsed.explicitAugmentPp } : {}),
      ...(parsed.metapsionicFeatIds !== undefined ? { metapsionicFeatIds: parsed.metapsionicFeatIds } : {})
    },
    ...(normalizedAoeShape !== undefined ? { aoeShape: normalizedAoeShape } : {}),
    aoeRadiusFt: power.areaShape === 'single' ? 0 : (power.areaRadiusFt ?? 20),
    maxRangeTiles,
    isOffensive: isOffensiveDnD35PsionicPower(power, state.campaign.status),
    skipAllies: power.targetScope === 'area_enemies'
  });

  return enterTargetingMode(state, actorId, {
    initialPos: pos,
    radius: targetingSpec.radiusTiles,
    maxRangeTiles: targetingSpec.maxRangeTiles,
    context: targetingSpec.context,
    promptMessage: `${power.name}: Select target within ${maxRangeTiles * FEET_PER_GRID_SQUARE} ft (ML ${scaled.manifesterLevel}, DC ${scaled.saveDc}).`
  });
}

/**
 * Executes a Psionic Power or auto-augmented Psi-Like Ability against `(targetPos)`,
 * consuming actions and PP/PLA charges, triggering incoming PR/damage reactions, checking PR/SR
 * transparency, rolling saves, and applying damage, healing, or buff modifiers.
 */
export function executePsionicPower(
  state: GameState,
  casterId: EntityId,
  targetPos: { readonly x: number; readonly y: number; readonly z?: number },
  options: ExecutePsionicPowerOptions
): { readonly state: GameState; readonly success: boolean } {
  const sys = getDnD35SystemContent(state.campaign);
  const power = sys?.psionicPowers?.[options.powerId];
  if (!power) {
    return {
      state: addMessage(state, `Unknown psionic power "${options.powerId}".`, MessageLogCategory.System),
      success: false
    };
  }

  return runValidatedAction({
    state,
    validate: (cleanState) => {
      const casterDnd = getDnD35EntityData(cleanState, casterId);
      const stolenPower = !options.isPsiLikeAbility
        ? findStolenArcanaEntryForSpellOrPower(casterDnd, power.id, cleanState.globalTurn, 'power')
        : undefined;
      const plaEntry = options.isPsiLikeAbility
        ? collectActorPsiLikeAbilities(casterDnd, sys).find((p) => p.powerId === power.id)
        : undefined;
      const poolId = options.isPsiLikeAbility
        ? plaEntry
          ? resolvePlaResourcePoolId(plaEntry)
          : `${DND35E_PSIONICS_KEY.PsiLikeAbilityPoolPrefix}${power.id}`
        : DND35E_PSIONICS_KEY.PowerPointsPoolId;
      const meta = summarizeMetapsionics(casterDnd, sys, options.metapsionicFeatIds, power.discipline, power.id);
      if (!meta.valid) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, casterId, {
            headText: 'Invalid Metapsionic',
            logMessage: `${power.name}: ${meta.reason ?? 'Invalid metapsionic selection.'}`,
            dedupeKey: `${casterId}:psionics:${power.id}:meta`
          })
        };
      }
      const focusRider = resolvePsionicFocusRiders(casterDnd, sys, 'on_manifest_power', options.focusRiderFeatIds);
      const focusNeeded = meta.focusCost + focusRider.totalFocusCost;
      if (
        focusNeeded > 0 &&
        !canConsumeResourcePool(cleanState, casterId, DND35E_PSIONICS_KEY.PsionicFocusPoolId, focusNeeded).allowed
      ) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, casterId, {
            headText: 'No Psionic Focus',
            logMessage: `${power.name}: Requires ${focusNeeded} Psionic Focus.`,
            dedupeKey: `${casterId}:psionics:${power.id}:focus`
          })
        };
      }
      const manifestAction = meta.actionOverride ?? power.manifestingTime;
      const wildSurgeBoost = !options.isPsiLikeAbility ? Math.max(0, Math.floor(options.wildSurgeBoost ?? 0)) : 0;
      const overchannelBoost = !options.isPsiLikeAbility ? Math.max(0, Math.floor(options.overchannelBoost ?? 0)) : 0;
      const casterDag = !options.isPsiLikeAbility ? evaluateDnD35eEntityDAG(cleanState, casterId) : null;
      const hasZeroPpCost =
        !options.isPsiLikeAbility &&
        (casterDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.PsionicZeroPpCost && r.value === true) ??
          false);
      let wildSurgeEffectiveLevel = 0;
      if (wildSurgeBoost > 0) {
        const maxWildSurgeBoost = Math.max(
          0,
          Math.floor(
            resolveTypedModifiers(
              (casterDag?.statModifiers ?? []).filter(
                (m) => m.targetStat === DND35E_PSIONICS_KEY.WildSurgeMaxBoostStat
              ),
              { selfTags: casterDag?.selfTags ?? [] }
            )
          )
        );
        if (maxWildSurgeBoost <= 0 || wildSurgeBoost > maxWildSurgeBoost) {
          return {
            ok: false,
            state: reportActorActionBlocked(cleanState, casterId, {
              headText: 'Invalid Wild Surge',
              logMessage: `${power.name}: Wild Surge +${wildSurgeBoost} exceeds maximum Wild Surge (+${maxWildSurgeBoost}).`,
              dedupeKey: `${casterId}:psionics:${power.id}:wild_surge`
            })
          };
        }
        wildSurgeEffectiveLevel = Math.max(
          0,
          Math.floor(
            resolveTypedModifiers(
              (casterDag?.statModifiers ?? []).filter(
                (m) => m.targetStat === DND35E_PSIONICS_KEY.WildSurgeEffectiveLevelBonusStat
              ),
              { selfTags: casterDag?.selfTags ?? [] }
            )
          )
        );
      }
      if (overchannelBoost > 0) {
        const maxOverchannelBoost = Math.max(
          0,
          Math.floor(
            resolveTypedModifiers(
              (casterDag?.statModifiers ?? []).filter(
                (m) => m.targetStat === DND35E_PSIONICS_KEY.OverchannelMaxMlBoostStat
              ),
              { selfTags: casterDag?.selfTags ?? [] }
            )
          )
        );
        if (maxOverchannelBoost <= 0 || overchannelBoost > maxOverchannelBoost) {
          return {
            ok: false,
            state: reportActorActionBlocked(cleanState, casterId, {
              headText: 'Invalid Overchannel',
              logMessage: `${power.name}: Overchannel +${overchannelBoost} exceeds maximum Overchannel (+${maxOverchannelBoost}).`,
              dedupeKey: `${casterId}:psionics:${power.id}:overchannel`
            })
          };
        }
      }

      const totalHd = Math.max(
        1,
        aggregateProgressionChassis(casterDnd.tracks ?? [], 0, casterDnd.levelAdjustment ?? 0).totalHD
      );
      const baseTrackForCap = !options.isPsiLikeAbility
        ? resolvePowerManifestingClassTrack(casterDnd, power, sys, options.manifestingClassId)
        : undefined;
      const baseMlForCap = baseTrackForCap?.manifesterLevel ?? 0;
      const bonusManifesterLevel = !options.isPsiLikeAbility
        ? Math.max(
            0,
            Math.floor(
              resolveHdCappedLevelBonus({
                baseLevel: baseMlForCap,
                totalHd,
                modifiers: casterDag?.statModifiers ?? [],
                targetStats: [
                  DND35E_PSIONICS_KEY.ManifesterLevelPoolId,
                  ...(baseTrackForCap ? [`manifester_level:${baseTrackForCap.classId}`] : [])
                ],
                selfTags: casterDag?.selfTags ?? []
              }) - baseMlForCap
            )
          ) + overchannelBoost
        : 0;
      const scaled = resolvePsionicPowerScale(casterDnd, power, {
        isPsiLikeAbility: options.isPsiLikeAbility,
        requestedAugmentPp: options.requestedAugmentPp,
        metapsionicPpFee: meta.ppFee,
        bonusManifesterLevel,
        wildSurgeBoost,
        manifestingClassId: options.manifestingClassId,
        sysContent: sys,
        manifesterLevelOverride:
          options.manifesterLevelOverride ??
          (stolenPower !== undefined ? stolenPower.casterOrManifesterLevel : undefined)
      });
      const poolComp = getComponent(cleanState, casterId, ComponentType.ResourcePool) as
        ResourcePoolComponent | undefined;
      const knownCasterPowers = Object.values(casterDnd.knownPsionicPowersByClass ?? {}).flat();
      const useStolenPower =
        stolenPower !== undefined &&
        !options.isPsiLikeAbility &&
        (!knownCasterPowers.includes(power.id) || (poolComp?.pools[poolId]?.current ?? 0) < scaled.ppSpentFromPool);

      const manifestingTrack = resolvePowerManifestingClassTrack(casterDnd, power, sys, options.manifestingClassId);
      const manifestingClassDef = manifestingTrack ? sys.classes[manifestingTrack.classId] : undefined;
      const uniqueCapMap = manifestingClassDef?.psionicProfile?.uniquePowersPerDayByClassLevel;
      let trackUniquePowerId: string | undefined;
      if (uniqueCapMap && manifestingTrack && !options.isPsiLikeAbility && !useStolenPower && !options.bypassCost) {
        let uniqueCap = 0;
        let bestLvl = -1;
        for (const [k, v] of Object.entries(uniqueCapMap)) {
          const n = Number(k);
          if (!Number.isNaN(n) && n <= manifestingTrack.classLevel && n > bestLvl) {
            bestLvl = n;
            uniqueCap = v;
          }
        }
        const usedIds = casterDnd.eruditeManifestedUniquePowerIdsToday ?? [];
        if (uniqueCap > 0 && !usedIds.includes(power.id) && usedIds.length >= uniqueCap) {
          return {
            ok: false,
            state: reportActorActionBlocked(cleanState, casterId, {
              headText: 'Unique Power Limit',
              logMessage: `${power.name}: Daily unique powers per day limit (${uniqueCap}) reached for ${manifestingClassDef?.name ?? manifestingTrack.classId}.`,
              dedupeKey: `${casterId}:psionics:${power.id}:unique_power_cap`
            })
          };
        }
        trackUniquePowerId = power.id;
      }

      if (!useStolenPower && scaled.exceedsManifesterCap) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, casterId, {
            headText: 'Exceeds ML Cap',
            logMessage: `${power.name}: Total Power Points (${power.basePpCost + (options.requestedAugmentPp ?? 0)}) exceed Manifester Level (${scaled.manifesterLevel}).`,
            dedupeKey: `${casterId}:psionics:${power.id}:cap`
          })
        };
      }
      const extraXp = power.allowExtraXpSpend
        ? Math.min(Math.max(0, options.requestedExtraXp ?? 0), power.maxExtraXpSpend ?? Number.MAX_SAFE_INTEGER)
        : 0;
      const totalXpCost =
        options.isPsiLikeAbility || options.bypassCost || power.wishDescriptor !== undefined
          ? 0
          : power.xpCost + scaled.augmentSteps * (power.augmentation?.xpCostPerStep ?? 0) + extraXp;
      if (totalXpCost > 0) {
        const xpDry = evaluateAndSpendDnD35eXp(cleanState, casterId, totalXpCost, power.name, { dryRun: true });
        if (!xpDry.ok) {
          return {
            ok: false,
            state: reportActorActionBlocked(cleanState, casterId, {
              headText: 'Insufficient XP',
              logMessage: xpDry.reason ?? `${power.name}: Requires ${totalXpCost} XP above level floor.`
            })
          };
        }
      }
      if (casterDnd.actionBudget && !options.bypassCost) {
        const costRes = consumeActionCostFromBudget(casterDnd.actionBudget, manifestAction);
        if (!costRes.allowed) {
          return {
            ok: false,
            state: reportActorActionBlocked(cleanState, casterId, {
              headText: costRes.shortLabel ?? 'No Action',
              logMessage: costRes.reason ?? `${power.name}: No ${manifestAction} action remaining.`,
              dedupeKey: `${casterId}:psionics:${power.id}:action`
            })
          };
        }
      }
      const fieldPpSurcharge = options.isPsiLikeAbility
        ? 0
        : resolveSpatialFieldResourceSurcharge(cleanState, casterId, DND35E_PSIONICS_KEY.PowerPointsPoolId);
      const chargeCost = options.isPsiLikeAbility ? 1 : hasZeroPpCost ? 0 : scaled.ppSpentFromPool + fieldPpSurcharge;
      if (
        !options.bypassCost &&
        !useStolenPower &&
        chargeCost > 0 &&
        !canConsumeResourcePool(cleanState, casterId, poolId, chargeCost).allowed
      ) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, casterId, {
            headText: options.isPsiLikeAbility ? '0 Uses' : 'No Power Points',
            logMessage: `${power.name}: Insufficient ${options.isPsiLikeAbility ? 'PLA uses' : 'Power Points'}.`,
            dedupeKey: `${casterId}:psionics:${power.id}:pool`
          })
        };
      }
      const hasPlacementOrFieldUnit = (power.effectUnits ?? []).some(isPlacementOrFieldUnit);
      if (
        power.targetScope !== 'self' &&
        power.areaShape === 'single' &&
        !power.wishDescriptor &&
        !power.planarTransit &&
        !power.effectLifecycle &&
        !hasPlacementOrFieldUnit
      ) {
        const offensivePre = isOffensiveDnD35PsionicPower(power, cleanState.campaign.status);
        const occupants = getEntitiesAtPosition(cleanState, targetPos.x, targetPos.y, targetPos.z ?? 0);
        const hasTarget = occupants.some((id) => {
          const f = getComponent(cleanState, id, ComponentType.Fighter) as FighterComponent | undefined;
          if (!f || f.hp <= 0) return false;
          if (
            offensivePre &&
            !canAttackHarmTarget(cleanState, casterId, id, AttackDeliveryKind.SingleTarget, {
              isOffensive: true,
              isExplicitTarget: true,
              allowSelfHit: id === casterId
            })
          ) {
            return false;
          }
          return true;
        });
        if (!hasTarget) {
          return {
            ok: false,
            state: reportActorActionBlocked(cleanState, casterId, {
              headText: 'No Target',
              logMessage: `${power.name}: No valid target at destination.`,
              dedupeKey: `${casterId}:psionics:${power.id}:no_target`
            })
          };
        }
      }
      return {
        ok: true,
        plan: {
          casterDnd,
          stolenPower,
          useStolenPower,
          poolId,
          chargeCost,
          meta,
          focusRider,
          focusNeeded,
          manifestAction,
          scaled,
          wildSurgeBoost,
          overchannelBoost,
          wildSurgeEffectiveLevel,
          trackUniquePowerId,
          extraXp,
          totalXpCost
        }
      };
    },
    execute: (cleanState, plan) => {
      const { casterDnd, meta, focusRider, scaled, extraXp } = plan;
      let runningState = cleanState;
      const casterPos = getComponent(runningState, casterId, ComponentType.Position) as PositionComponent | undefined;
      const offensivePower = isOffensiveDnD35PsionicPower(power, runningState.campaign.status);
      const targets: EntityId[] = [];
      if (power.targetScope === 'self') {
        targets.push(casterId);
      } else if (power.areaShape === 'burst_self' || power.areaShape === 'cone') {
        const radiusFt = Math.round((power.areaRadiusFt ?? 20) * (meta.areaMultiplier ?? 1));
        let coneTileSet: ReadonlySet<string> | undefined;
        if (power.areaShape === 'cone' && casterPos) {
          const facingVec = resolveCardinalFacingVector(casterPos.facing);
          const aimX =
            targetPos.x !== casterPos.x || targetPos.y !== casterPos.y ? targetPos.x : casterPos.x + facingVec.dx;
          const aimY =
            targetPos.x !== casterPos.x || targetPos.y !== casterPos.y ? targetPos.y : casterPos.y + facingVec.dy;
          const isWallAt = (x: number, y: number): boolean =>
            !isInMapBounds(runningState.map, x, y) || !(getTileDefAt(runningState, x, y)?.transparent ?? false);
          const coneTiles = computeAoEAffectedSquares('cone', casterPos, { x: aimX, y: aimY }, radiusFt, isWallAt, {
            state: runningState
          });
          coneTileSet = new Set(coneTiles.map((sq) => `${sq.x},${sq.y}`));
        }
        for (const candId of runningState.entities) {
          const f = getComponent(runningState, candId, ComponentType.Fighter) as FighterComponent | undefined;
          const p = getComponent(runningState, candId, ComponentType.Position) as PositionComponent | undefined;
          if (!f || f.hp <= 0 || !p || !casterPos) continue;
          if (power.targetScope === 'area_allies') {
            if (candId !== casterId && isHostile(runningState, casterId, candId)) continue;
          } else if (
            offensivePower &&
            !canAttackHarmTarget(runningState, casterId, candId, AttackDeliveryKind.AreaEffect, {
              isOffensive: true,
              skipAllies: power.targetScope === 'area_enemies',
              allowSelfHit: false
            })
          ) {
            continue;
          }
          if (coneTileSet) {
            const fw = p.footprintWidth ?? 1;
            const fh = p.footprintHeight ?? 1;
            let overlapsCone = false;
            for (let oy = 0; oy < fh && !overlapsCone; oy++) {
              for (let ox = 0; ox < fw && !overlapsCone; ox++) {
                if (coneTileSet.has(`${p.x + ox},${p.y + oy}`)) {
                  overlapsCone = true;
                }
              }
            }
            if (overlapsCone) {
              targets.push(candId);
            }
            continue;
          }
          const distFt = measureFootprintToFootprintDistanceFt(
            casterPos.x,
            casterPos.y,
            casterPos.footprintWidth ?? 1,
            casterPos.footprintHeight ?? 1,
            p.x,
            p.y,
            p.footprintWidth ?? 1,
            p.footprintHeight ?? 1
          );
          if (distFt <= radiusFt) {
            targets.push(candId);
          }
        }
      } else {
        const occupants = getEntitiesAtPosition(runningState, targetPos.x, targetPos.y, targetPos.z ?? 0);
        const eligibleOccupants = occupants.filter((id) => {
          const f = getComponent(runningState, id, ComponentType.Fighter) as FighterComponent | undefined;
          if (!f || f.hp <= 0) return false;
          if (
            offensivePower &&
            !canAttackHarmTarget(runningState, casterId, id, AttackDeliveryKind.SingleTarget, {
              isOffensive: true,
              isExplicitTarget: true,
              allowSelfHit: id === casterId
            })
          ) {
            return false;
          }
          return true;
        });
        const chosen =
          (power.targetScope === 'hostile'
            ? eligibleOccupants.find((id) => isHostile(runningState, casterId, id))
            : undefined) ?? eligibleOccupants[0];
        if (chosen !== undefined) targets.push(chosen);
      }

      const primaryTargetId = targets[0];
      if (power.areaShape === 'single' && primaryTargetId !== undefined && (meta.chainSecondaryTargets ?? 0) > 0) {
        const primaryPos = getComponent(runningState, primaryTargetId, ComponentType.Position) as
          PositionComponent | undefined;
        if (primaryPos) {
          const chainMaxSecondary = meta.chainSecondaryTargets!;
          const secondaryCandidates: Array<{ readonly id: EntityId; readonly distFt: number }> = [];
          for (const candId of runningState.entities) {
            if (candId === primaryTargetId || candId === casterId) continue;
            const f = getComponent(runningState, candId, ComponentType.Fighter) as FighterComponent | undefined;
            const p = getComponent(runningState, candId, ComponentType.Position) as PositionComponent | undefined;
            if (!f || f.hp <= 0 || !p) continue;
            if (
              offensivePower &&
              !canAttackHarmTarget(runningState, casterId, candId, AttackDeliveryKind.AreaEffect, {
                isOffensive: true,
                skipAllies: true,
                allowSelfHit: false
              })
            ) {
              continue;
            }
            const distFt = measureFootprintToFootprintDistanceFt(
              primaryPos.x,
              primaryPos.y,
              primaryPos.footprintWidth ?? 1,
              primaryPos.footprintHeight ?? 1,
              p.x,
              p.y,
              p.footprintWidth ?? 1,
              p.footprintHeight ?? 1
            );
            if (distFt <= 30) {
              secondaryCandidates.push({ id: candId, distFt });
            }
          }
          secondaryCandidates.sort((a, b) => a.distFt - b.distFt);
          for (const cand of secondaryCandidates.slice(0, chainMaxSecondary)) {
            targets.push(cand.id);
          }
        }
      }

      const casterName = resolveEntityDisplayName(runningState, casterId, `Actor #${casterId}`);
      const effDurationRounds = Math.floor(scaled.durationRounds * (meta.extendDurationMultiplier ?? 1));
      const preCasterDag = evaluateDnD35eEntityDAG(runningState, casterId);
      const allowTake10Ml =
        options.take10MlCheck !== false &&
        (preCasterDag?.ruleOverrides?.some(
          (r) => r.ruleKey === DND35E_RULE_KEY.AllowTake10ManifesterLevelCheck && r.value === true
        ) ??
          false);
      const modeLabel = options.isPsiLikeAbility ? 'PLA' : `${scaled.ppSpentFromPool} PP`;
      runningState = addMessage(
        runningState,
        `${casterName} manifests ${power.name} (${modeLabel}, ML ${scaled.manifesterLevel}, DC ${scaled.saveDc}).`,
        MessageLogCategory.System
      );

      const reactivePsionicRes = triggerReactiveSpellAfflictions(runningState, {
        casterId,
        targetIds: targets,
        spell: {
          school: power.discipline,
          descriptors: power.descriptors,
          isPsionic: true
        },
        ...(casterPos !== undefined ? { casterPos } : {}),
        targetPos
      });
      runningState = reactivePsionicRes.state;

      if (power.wishDescriptor !== undefined) {
        const wishRes = executeWishLikeEffect({
          state: runningState,
          casterId,
          targetPos,
          effectId: power.id,
          effectName: power.name,
          descriptor: power.wishDescriptor,
          casterOrManifesterLevel: scaled.manifesterLevel,
          sourcePath: `psionic:${power.id}`,
          request: options.wishRequest,
          duplicateSpell: (s, dupSpellId, dupClassId) => {
            const dupRes = executeDnD35eSpellCast(s, casterId, targetPos, {
              classId: dupClassId,
              spellId: dupSpellId,
              bypassSlotSpend: true,
              bypassActionCost: true,
              casterLevelOverride: scaled.manifesterLevel
            });
            return { state: dupRes.state, success: dupRes.success };
          },
          duplicatePower: (s, dupPowerId) =>
            executePsionicPower(s, casterId, targetPos, {
              powerId: dupPowerId,
              isPsiLikeAbility: false,
              bypassCost: true,
              manifesterLevelOverride: scaled.manifesterLevel
            })
        });
        return { state: wishRes.state, success: wishRes.success };
      }

      if (power.planarTransit !== undefined) {
        const tr = executePlanarTransitEffect({
          state: runningState,
          casterId,
          targetId: targets[0] ?? casterId,
          targetPos,
          effectId: `psionic:${power.id}`,
          effectName: power.name,
          descriptor: power.planarTransit,
          casterOrManifesterLevel: scaled.manifesterLevel,
          sourcePath: `psionic:${power.id}`,
          ...(options.linkedTargetIds !== undefined ? { linkedTargetIds: options.linkedTargetIds } : {})
        });
        return { state: tr.state, success: tr.success };
      }

      if (power.effectLifecycle !== undefined) {
        const lifeRes = applyPermanenceToActiveEffect(
          runningState,
          casterId,
          targets[0] ?? casterId,
          power.effectLifecycle,
          `psionic:${power.id}`,
          { targetEffectId: options.targetEffectId, casterLevel: scaled.manifesterLevel }
        );
        runningState = lifeRes.state;
      }

      if (power.restoresSpentXp) {
        runningState = restoreSpentDnD35eXp(
          runningState,
          targets[0] ?? casterId,
          Math.max(100, extraXp * 10),
          power.name
        ).state;
      }

      const powerEffectUnits = power.effectUnits ?? [];
      const placementEffectUnits = powerEffectUnits.filter(isPlacementOrFieldUnit);
      const targetEffectUnits = powerEffectUnits.filter((u) => !isPlacementOrFieldUnit(u));
      const synthPowerSpell =
        powerEffectUnits.length > 0
          ? buildSyntheticCapabilitySpell({
              id: power.id,
              name: power.name,
              sourceOrigin: power.sourceOrigin,
              level: power.level,
              school: power.discipline,
              descriptors: power.descriptors,
              classification: options.isPsiLikeAbility ? 'sp' : 'su',
              actionCost: power.manifestingTime,
              rangeType: power.rangeType === 'fixed_ft' ? 'close' : power.rangeType,
              duration: `${Math.max(1, scaled.durationRounds)} rounds`,
              allowsResistance: power.allowsPowerResistance,
              aoeShape: power.areaShape === 'cone' ? 'cone' : power.areaShape === 'single' ? 'single' : 'burst',
              aoeRadiusFt: power.areaRadiusFt ?? 0,
              effectUnits: powerEffectUnits
            })
          : null;
      const manifestCastId = `psi_${runningState.globalTurn}_${power.id}`;
      const casterTotalBab = aggregateProgressionChassis(casterDnd.tracks, 0, casterDnd.levelAdjustment ?? 0).totalBab;
      const mappedMetamagic: MetamagicSpellModifiers = {
        ...(meta.maximizeDice ? { maximize: true } : {}),
        ...((meta.damageMultiplier ?? 1) > 1 ? { empower: true } : {}),
        ...((meta.extendDurationMultiplier ?? 1) > 1 ? { extend: true } : {})
      };
      const basePowerSaveDc = scaled.saveDc + focusRider.saveDcBonus;
      if (synthPowerSpell && placementEffectUnits.length > 0) {
        runningState = applyResolvedSpellEffectsToTarget({
          state: runningState,
          casterId,
          targetId: casterId,
          targetPos,
          spell: synthPowerSpell,
          units: placementEffectUnits,
          casterLevel: scaled.manifesterLevel,
          castId: manifestCastId,
          metamagic: mappedMetamagic,
          effectiveSaveDc: basePowerSaveDc,
          casterAbilityMod: computeAbilityModifier(
            computeEffectiveAbilityScore(casterDnd.abilityScores[scaled.governingAbility]) ?? 10
          ),
          totalBab: casterTotalBab,
          saveResultByUnitId: {},
          sysContent: sys ?? undefined,
          sourcePathOverride: `${options.isPsiLikeAbility ? 'pla' : 'psionic'}:${power.id}`
        });
      }

      const metaPhaseTags = meta.transdimensionalBypass
        ? [DND35E_PSIONICS_KEY.MetapsionicTagTransdimensional]
        : undefined;
      for (const targetId of targets) {
        if (!options.isPsiLikeAbility && targetId !== casterId) {
          const surchargeEffectTags = [
            'psionic',
            `discipline:${power.discipline}`,
            ...(power.descriptors ?? []).map((d) => `descriptor:${d}`)
          ];
          const surchargeRes = applyInboundPpSurcharge(runningState, casterId, targetId, surchargeEffectTags);
          runningState = surchargeRes.state;
          if (surchargeRes.negated) {
            runningState = addMessage(
              runningState,
              `${power.name} is negated by ${resolveEntityDisplayName(runningState, targetId, `Actor #${targetId}`)}'s inbound Power Point surcharge (${surchargeRes.surcharge} PP).`,
              MessageLogCategory.CombatMiss
            );
            continue;
          }
        }
        if (targetId !== casterId) {
          runningState = evaluateIncomingMagicOrPsionicReaction(runningState, targetId, casterId).state;
        }

        const targetDnd = getDnD35EntityData(runningState, targetId);
        const phaseCheck = isAttackBlockedByPlanarPhase(casterDnd, targetDnd, metaPhaseTags);
        if (phaseCheck.blocked) {
          runningState = addMessage(
            runningState,
            phaseCheck.reason ?? `${power.name} cannot cross planar phases.`,
            MessageLogCategory.CombatMiss
          );
          continue;
        }
        const targetDag = power.descriptors.includes('mind_affecting')
          ? evaluateDnD35eEntityDAG(runningState, targetId)
          : null;
        if (
          power.descriptors.includes('mind_affecting') &&
          hasActorImmunity(
            targetDag?.dndData.immunities ?? targetDnd.immunities,
            targetDag?.selfTags ?? [],
            DND35E_IMMUNITY_KEY.MindAffecting
          ) &&
          !(meta.negativeEnergyUndeadMode && targetDnd.creatureType === 'undead')
        ) {
          runningState = addMessage(
            runningState,
            `${resolveEntityDisplayName(runningState, targetId, `Actor #${targetId}`)} is immune to mind-affecting powers.`,
            MessageLogCategory.CombatMiss
          );
          continue;
        }

        if (power.allowsPowerResistance && targetId !== casterId) {
          const resCheck = resolveEffectiveResistanceAgainstEffect(runningState, targetId, 'psionic', {
            targetDndData: targetDnd
          });
          if (resCheck.effectiveResistance > 0) {
            const armedMl = consumeArmedDeclaredRollBonus(runningState, casterId, 'manifester_level_check');
            runningState = armedMl.state;
            const mlPenBonus =
              armedMl.bonusValue +
              resolveResistancePenetrationModifierBonus({
                modifiers: preCasterDag?.statModifiers ?? [],
                selfTags: preCasterDag?.selfTags ?? [],
                effectTags: [...power.descriptors, `discipline:${power.discipline}`, 'psionic'],
                includePsionicStat: true
              });
            let pen = rollResistancePenetrationCheck({
              casterOrManifesterLevel: scaled.manifesterLevel,
              penetrationBonus: mlPenBonus,
              targetResistance: resCheck.effectiveResistance,
              forcedRoll: options.forcedPrRoll,
              ...(allowTake10Ml ? { take10: true } : {})
            });
            const mlReroll = tryExecuteDeclarativeRollReroll({
              state: runningState,
              entityId: casterId,
              rollKind: 'manifester_level_check',
              initialNaturalRoll: pen.naturalRoll,
              initialTotal: pen.total,
              succeeded: pen.penetrated,
              rollLabel: `${power.name} manifester level check vs PR ${resCheck.effectiveResistance}`,
              rerollFn: (bonusDelta) => {
                const retry = rollResistancePenetrationCheck({
                  casterOrManifesterLevel: scaled.manifesterLevel,
                  penetrationBonus: mlPenBonus + bonusDelta,
                  targetResistance: resCheck.effectiveResistance
                });
                return {
                  naturalRoll: retry.naturalRoll,
                  total: retry.total,
                  succeeded: retry.penetrated
                };
              }
            });
            runningState = mlReroll.state;
            if (mlReroll.rerolled) {
              pen = {
                naturalRoll: mlReroll.naturalRoll,
                total: mlReroll.total,
                penetrated: mlReroll.succeeded
              };
            }
            if (!pen.penetrated) {
              runningState = addMessage(
                runningState,
                `${resolveEntityDisplayName(runningState, targetId, `Actor #${targetId}`)}'s resistance (${resCheck.effectiveResistance}) negates ${power.name}!`,
                MessageLogCategory.CombatMiss
              );
              continue;
            }
          }
        }

        if (power.maxTargetHp !== undefined) {
          const targetFighter = getComponent(runningState, targetId, ComponentType.Fighter) as
            FighterComponent | undefined;
          if (targetFighter && targetFighter.hp > power.maxTargetHp) {
            runningState = addMessage(
              runningState,
              `${power.name} fails: target HP (${targetFighter.hp}) exceeds ${power.maxTargetHp} HP limit.`,
              MessageLogCategory.CombatMiss
            );
            continue;
          }
        }

        let saved = false;
        let saveMult: 0 | 0.5 | 1 = 1;
        const isChainSecondary =
          power.areaShape === 'single' &&
          (meta.chainSecondaryTargets ?? 0) > 0 &&
          primaryTargetId !== undefined &&
          targetId !== primaryTargetId;
        let effectivePowerSaveDc = basePowerSaveDc - (isChainSecondary ? 4 : 0);
        if (power.saveType !== 'none' && targetId !== casterId) {
          const targetDag = evaluateDnD35eEntityDAG(runningState, targetId);
          const saveMod = resolveActorSaveModifierFromDAG(runningState, targetId, power.saveType, targetDnd);
          const powerEffectTags: string[] = [
            'classification:psionic',
            `discipline:${power.discipline}`,
            ...(meta.burrowThroughCover ? [DND35E_PSIONICS_KEY.MetapsionicTagBurrowing] : []),
            ...(power.descriptors ?? []).map((d) => `descriptor:${d}`),
            ...(power.descriptors ?? []),
            ...(scaled.damageDiceCount === 0 && power.damageDice === undefined ? ['damage_mode:nonlethal'] : [])
          ];
          const psionicSys = getDnD35SystemContent(runningState.campaign) ?? undefined;
          const casterDag = evaluateDnD35eEntityDAG(runningState, casterId);
          const powerDcBonus = resolveActorSaveDcBonusFromModifiers(
            casterDnd,
            psionicSys,
            casterDag?.selfTags ?? [],
            targetDag?.selfTags,
            powerEffectTags
          );
          effectivePowerSaveDc = basePowerSaveDc + powerDcBonus - (isChainSecondary ? 4 : 0);
          const saveRes = resolveActorSavingThrow({
            state: runningState,
            entityId: targetId,
            saveType: power.saveType,
            saveModifier: saveMod + (power.saveModifierBonus ?? 0),
            dc: effectivePowerSaveDc,
            saveEffect: power.saveEffect,
            forcedNaturalRoll: options.forcedSaveRoll,
            effectId: power.id,
            effectTags: powerEffectTags,
            sourceEntityId: casterId
          });
          runningState = saveRes.state;
          saved = saveRes.success;
          saveMult = saveRes.damageMultiplier;
        }

        if (
          (!saved || power.saveEffect !== 'negates') &&
          (power.modifiers.length > 0 ||
            (power.grantedTags?.length ?? 0) > 0 ||
            power.grantedPrFormulaBase !== undefined ||
            power.halvesIncomingMagicOrPsionicDamage)
        ) {
          const sourcePath = `${options.isPsiLikeAbility ? 'pla' : 'psionic'}:${power.id}`;
          const latestTgt = getDnD35EntityData(runningState, targetId);
          const cleanedMods = revokeModifiersByPathPrefix(latestTgt.statModifiers ?? [], sourcePath);
          const emittedMods: StatModifier[] = power.modifiers.map((m) => ({
            targetStat: m.target,
            value: m.value < 0 ? m.value - scaled.modifierValueBonus : m.value + scaled.modifierValueBonus,
            bonusType: m.type,
            sourceId: `${sourcePath}:${m.id}`,
            sourcePath: `${sourcePath}/${m.id}`,
            origin: options.isPsiLikeAbility ? 'sp' : 'su',
            ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
            ...(m.condition !== undefined ? { condition: m.condition } : {})
          }));
          runningState = setDnD35EntityData(runningState, targetId, {
            ...latestTgt,
            statModifiers: [...cleanedMods, ...emittedMods]
          });
          const statusId =
            power.grantedPrFormulaBase !== undefined
              ? `${DND35E_PSIONICS_KEY.ReactivePrStatusPrefix}${power.id}`
              : `psionic_${power.id}`;
          const potency = power.grantedPrFormulaBase !== undefined ? scaled.grantedPr : 1 + scaled.modifierValueBonus;
          const isDebuffPower = offensivePower || power.modifiers.some((m) => m.value < 0);
          const appliedStatusDuration =
            saved && power.saveEffect === 'partial' && power.partialSaveDurationRounds !== undefined
              ? power.partialSaveDurationRounds
              : Math.max(1, effDurationRounds);
          runningState = applyStatusEffect(
            runningState,
            targetId,
            statusId,
            appliedStatusDuration,
            casterId,
            undefined,
            {
              displayName: power.name,
              sourcePath,
              casterLevel: potency,
              ...(power.grantedTags && power.grantedTags.length > 0 ? { grantedTags: power.grantedTags } : {}),
              replaceExisting: true,
              polarity: isDebuffPower ? 'debuff' : 'buff'
            }
          );
          if (power.halvesIncomingMagicOrPsionicDamage) {
            runningState = applyStatusEffect(
              runningState,
              targetId,
              DND35E_PSIONICS_KEY.HalfMagicPsionicDamageStatusId,
              Math.max(1, effDurationRounds),
              casterId,
              undefined,
              { displayName: `${power.name} (1/2 Dmg)`, sourcePath, replaceExisting: true, polarity: 'buff' }
            );
          }
        }

        if (scaled.healDiceCount > 0 || power.healDice) {
          const expr = power.healDice ?? `${scaled.healDiceCount}d${power.healDieSides}`;
          const healTotal = evaluateDiceExpression(expr).total;
          const healRes = applyDnD35eHealingToActor(runningState, targetId, healTotal, { sourceKind: 'psionic' });
          runningState = healRes.state;
          if (healRes.hpRestored > 0) {
            runningState = addFloatingText(runningState, targetId, `+${healRes.hpRestored} HP`, '#2ecc71');
          }
        }

        if (power.dropHpToNegativeOneOnFailedSave) {
          const targetFighter = getComponent(runningState, targetId, ComponentType.Fighter) as
            FighterComponent | undefined;
          if (!saved && targetFighter) {
            const dropDmg = Math.max(0, targetFighter.hp + 1);
            runningState = queuePsionicDamage(runningState, targetId, casterId, dropDmg, power.damageType ?? 'untyped');
          } else if (saved && power.partialSaveDamageDice) {
            const partialDmg = applyMagicPsionicDamageMitigation(
              runningState,
              targetId,
              evaluateDiceExpression(power.partialSaveDamageDice).total
            );
            runningState = queuePsionicDamage(
              runningState,
              targetId,
              casterId,
              partialDmg,
              power.damageType ?? 'untyped'
            );
          }
          continue;
        }

        if (scaled.damageDiceCount > 0 || power.damageDice) {
          if (saved && power.saveEffect === 'negates') {
            continue;
          }
          const expr =
            scaled.augmentSteps > 0 && scaled.damageDiceCount > 0
              ? `${scaled.damageDiceCount}d${power.damageDieSides}`
              : (power.damageDice ?? `${scaled.damageDiceCount}d${power.damageDieSides}`);
          const armedDmg = consumeArmedDeclaredRollBonus(runningState, casterId, 'power_damage');
          runningState = armedDmg.state;
          const initialRolled =
            (meta.maximizeDice ? computeDiceExpressionMaximum(expr) : evaluateDiceExpression(expr).total) +
            armedDmg.bonusValue;
          const expectedAvg = computeDiceExpressionExpectedAverage(expr) + armedDmg.bonusValue;
          const dmgReroll = tryExecuteDeclarativeRollReroll({
            state: runningState,
            entityId: casterId,
            rollKind: 'power_damage',
            initialNaturalRoll: initialRolled,
            initialTotal: initialRolled,
            expectedAverage: expectedAvg,
            succeeded: false,
            rollLabel: `${power.name} damage (${expr})`,
            rerollFn: (bonusDelta) => {
              const rerolledDmg = evaluateDiceExpression(expr).total + armedDmg.bonusValue + bonusDelta;
              return {
                naturalRoll: rerolledDmg,
                total: rerolledDmg,
                succeeded: true
              };
            }
          });
          runningState = dmgReroll.state;
          const effectiveDamageType = meta.energyDamageTypeOverride ?? power.damageType ?? 'untyped';
          const powerDamageModBonus = Math.floor(
            resolveTypedModifiers(
              (preCasterDag?.statModifiers ?? []).filter((m) => m.targetStat === DND35E_PSIONICS_KEY.PowerDamageStat),
              {
                selfTags: preCasterDag?.selfTags ?? [],
                effectTags: [
                  'classification:psionic',
                  `discipline:${power.discipline}`,
                  effectiveDamageType,
                  ...(power.descriptors ?? [])
                ]
              }
            )
          );
          const chainMult = isChainSecondary ? 0.5 : 1;
          const baseTotalDmg = Math.max(0, dmgReroll.total + scaled.damageFlatBonus + powerDamageModBonus);
          const rawDmg =
            baseTotalDmg > 0 && saveMult > 0
              ? Math.max(1, Math.floor(baseTotalDmg * saveMult * chainMult * (meta.damageMultiplier ?? 1)))
              : 0;
          const dmg = applyMagicPsionicDamageMitigation(runningState, targetId, rawDmg);
          for (let pass = 0; pass < (meta.twinResolution ? 2 : 1) && dmg > 0; pass++) {
            runningState = queuePsionicDamage(runningState, targetId, casterId, dmg, effectiveDamageType);
          }
          if (dmg > 0 && meta.proneOnDamage) {
            runningState = applyStatusEffect(runningState, targetId, 'prone', 1, casterId, undefined, {
              displayName: 'Knocked Prone',
              linkedConditionId: 'prone',
              polarity: 'debuff'
            });
          }
          if (dmg > 0 && meta.drainPpOnHitDice) {
            const leechAmt = Math.max(1, evaluateDiceExpression(meta.drainPpOnHitDice).total);
            runningState = transferResourcePoolCharge(
              runningState,
              targetId,
              casterId,
              DND35E_PSIONICS_KEY.PowerPointsPoolId,
              leechAmt
            ).state;
          }
          const isEnergyPower =
            ['fire', 'cold', 'electricity', 'sonic', 'acid'].includes(effectiveDamageType) ||
            (power.descriptors ?? []).some((d) => ['fire', 'cold', 'electricity', 'sonic', 'acid'].includes(d));
          if (dmg > 0 && isEnergyPower && focusRider.dazzleRoundsOnEnergyPower > 0) {
            runningState = applyStatusEffect(
              runningState,
              targetId,
              'dazzled',
              focusRider.dazzleRoundsOnEnergyPower,
              casterId,
              undefined,
              {
                displayName: 'Dazzling Energy',
                linkedConditionId: 'dazzled',
                polarity: 'debuff',
                replaceExisting: true
              }
            );
          }
        }

        if (power.appliesStatusId && (!saved || power.saveEffect === 'none' || power.saveEffect === 'partial')) {
          const dur =
            saved && power.saveEffect === 'partial' && power.partialSaveDurationRounds !== undefined
              ? power.partialSaveDurationRounds
              : Math.max(1, effDurationRounds);
          runningState = applyStatusEffect(runningState, targetId, power.appliesStatusId, dur, casterId, undefined, {
            displayName: power.name,
            linkedConditionId: power.appliesStatusId,
            polarity: offensivePower ? 'debuff' : 'buff'
          });
        }

        if (synthPowerSpell && targetEffectUnits.length > 0 && (!saved || power.saveEffect !== 'negates')) {
          const saveResultByUnitId: Record<string, boolean> = { top_level: saved };
          for (const u of targetEffectUnits) {
            saveResultByUnitId[u.unitId] = saved;
          }
          runningState = applyResolvedSpellEffectsToTarget({
            state: runningState,
            casterId,
            targetId,
            targetPos,
            spell: synthPowerSpell,
            units: targetEffectUnits,
            casterLevel: scaled.manifesterLevel,
            castId: manifestCastId,
            metamagic: mappedMetamagic,
            effectiveSaveDc: effectivePowerSaveDc,
            casterAbilityMod: computeAbilityModifier(
              computeEffectiveAbilityScore(casterDnd.abilityScores[scaled.governingAbility]) ?? 10
            ),
            totalBab: casterTotalBab,
            saveResultByUnitId,
            sysContent: sys ?? undefined,
            sourcePathOverride: `${options.isPsiLikeAbility ? 'pla' : 'psionic'}:${power.id}`
          });
          runningState = processDnD35eDamage(runningState);
        }
      }

      return { state: runningState, success: true };
    },
    commit: (executedState, plan) => {
      if (options.bypassCost) return executedState;
      let committed =
        plan.useStolenPower && plan.stolenPower
          ? consumeStolenArcanaEntry(executedState, casterId, plan.stolenPower.id)
          : consumeResourcePool(executedState, casterId, plan.poolId, plan.chargeCost).state;
      if (plan.focusNeeded > 0) {
        committed = expendPsionicFocus(committed, casterId, plan.focusNeeded).state;
      }
      if (!options.isPsiLikeAbility && !plan.useStolenPower) {
        committed = clearPsionicFocusOnZeroPpOrSleep(committed, casterId, 'zero_pp_check');
      }
      if (plan.totalXpCost > 0) {
        committed = evaluateAndSpendDnD35eXp(committed, casterId, plan.totalXpCost, power.name, {
          dryRun: false
        }).state;
      }
      const latestCasterDnd = getDnD35EntityData(committed, casterId);
      const nextUniquePowers =
        plan.trackUniquePowerId !== undefined &&
        !(latestCasterDnd.eruditeManifestedUniquePowerIdsToday ?? []).includes(plan.trackUniquePowerId)
          ? [...(latestCasterDnd.eruditeManifestedUniquePowerIdsToday ?? []), plan.trackUniquePowerId]
          : latestCasterDnd.eruditeManifestedUniquePowerIdsToday;
      if (latestCasterDnd.actionBudget || nextUniquePowers !== latestCasterDnd.eruditeManifestedUniquePowerIdsToday) {
        committed = setDnD35EntityData(committed, casterId, {
          ...latestCasterDnd,
          ...(latestCasterDnd.actionBudget
            ? { actionBudget: consumeActionCostFromBudget(latestCasterDnd.actionBudget, plan.manifestAction).budget }
            : {}),
          ...(nextUniquePowers !== undefined ? { eruditeManifestedUniquePowerIdsToday: nextUniquePowers } : {})
        });
      }

      if (plan.overchannelBoost > 0 && !options.isPsiLikeAbility && !plan.useStolenPower) {
        const ocDag = evaluateDnD35eEntityDAG(committed, casterId);
        const negatedLevels = Math.max(
          0,
          Math.floor(
            resolveTypedModifiers(
              (ocDag?.statModifiers ?? []).filter(
                (m) => m.targetStat === DND35E_PSIONICS_KEY.OverchannelDamageNegatedStat
              ),
              { selfTags: ocDag?.selfTags ?? [] }
            )
          )
        );
        if (negatedLevels < plan.overchannelBoost) {
          const selfDiceCount = Math.max(1, plan.overchannelBoost * 2 - 1);
          const selfDmg = evaluateDiceExpression(`${selfDiceCount}d8`).total;
          committed = queuePsionicDamage(committed, casterId, casterId, selfDmg, 'untyped');
          committed = addMessage(
            committed,
            `Overchannel (+${plan.overchannelBoost} ML) inflicts ${selfDmg} self-damage (${selfDiceCount}d8).`,
            MessageLogCategory.CombatMiss
          );
        } else {
          committed = addMessage(
            committed,
            `Talented negates Overchannel (+${plan.overchannelBoost} ML) self-damage!`,
            MessageLogCategory.System
          );
        }
      }

      if (plan.wildSurgeBoost > 0 && !options.isPsiLikeAbility && !plan.useStolenPower) {
        const enervationChancePct = plan.wildSurgeBoost * 5;
        const d100 = options.forcedEnervationRoll ?? Math.floor(rng.getUniform() * 100) + 1;
        if (d100 <= enervationChancePct) {
          const enervDag = evaluateDnD35eEntityDAG(committed, casterId);
          const enervReduction = Math.max(
            0,
            Math.floor(
              resolveTypedModifiers(
                (enervDag?.statModifiers ?? []).filter(
                  (m) => m.targetStat === DND35E_PSIONICS_KEY.EnervationDamageReductionStat
                ),
                { selfTags: enervDag?.selfTags ?? [] }
              )
            )
          );
          const postponeRounds = Math.max(
            0,
            Math.floor(
              resolveTypedModifiers(
                (enervDag?.statModifiers ?? []).filter(
                  (m) => m.targetStat === DND35E_PSIONICS_KEY.PostponeEnervationRoundsStat
                ),
                { selfTags: enervDag?.selfTags ?? [] }
              )
            )
          );
          const baseDrainTarget = Math.max(1, plan.wildSurgeEffectiveLevel || plan.scaled.manifesterLevel);
          const drainTarget = Math.max(0, baseDrainTarget - enervReduction);
          const poolComp = getComponent(committed, casterId, ComponentType.ResourcePool) as
            ResourcePoolComponent | undefined;
          const ppPool = poolComp?.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId];
          const ppDrained = ppPool ? Math.min(ppPool.current, drainTarget) : 0;
          if (poolComp && ppPool && ppDrained > 0) {
            committed = addComponent(committed, casterId, {
              ...poolComp,
              pools: {
                ...poolComp.pools,
                [DND35E_PSIONICS_KEY.PowerPointsPoolId]: { ...ppPool, current: ppPool.current - ppDrained }
              }
            });
            committed = clearPsionicFocusOnZeroPpOrSleep(committed, casterId, 'zero_pp_check');
          }
          if (postponeRounds > 0) {
            committed = applyStatusEffect(
              committed,
              casterId,
              DND35E_PSIONICS_KEY.StatusPostponedEnervation,
              postponeRounds,
              casterId,
              undefined,
              {
                displayName: `Postponed Enervation (${postponeRounds} rd)`,
                polarity: 'debuff',
                replaceExisting: true
              }
            );
            committed = addMessage(
              committed,
              `Psychic Enervation postponed for ${postponeRounds} round(s); drained ${ppDrained} PP.`,
              MessageLogCategory.CombatMiss
            );
          } else {
            const curDnd = getDnD35EntityData(committed, casterId);
            if (!(curDnd.conditions ?? []).includes('dazed')) {
              committed = setDnD35EntityData(committed, casterId, {
                ...curDnd,
                conditions: [...(curDnd.conditions ?? []), 'dazed']
              });
            }
            committed = applyStatusEffect(
              committed,
              casterId,
              DND35E_PSIONICS_KEY.StatusDazed,
              1,
              casterId,
              undefined,
              {
                displayName: 'Psychic Enervation (Dazed)',
                linkedConditionId: DND35E_PSIONICS_KEY.StatusDazed,
                polarity: 'debuff',
                grantedTags: ['condition:dazed'],
                replaceExisting: true
              }
            );
            committed = addMessage(
              committed,
              `Psychic Enervation! Wild Surge (+${plan.wildSurgeBoost}) dazes the manifester for 1 round and drains ${ppDrained} PP.`,
              MessageLogCategory.CombatMiss
            );
          }
        } else {
          const postDag = evaluateDnD35eEntityDAG(committed, casterId);
          if (postDag?.selfTags.includes('feature:surging_euphoria')) {
            committed = applyStatusEffect(
              committed,
              casterId,
              DND35E_PSIONICS_KEY.StatusSurgingEuphoria,
              plan.wildSurgeBoost,
              casterId,
              undefined,
              {
                displayName: 'Surging Euphoria',
                polarity: 'buff',
                grantedTags: [`status:${DND35E_PSIONICS_KEY.StatusSurgingEuphoria}`],
                replaceExisting: true
              }
            );
            committed = addMessage(
              committed,
              `Surging Euphoria empowers the manifester for ${plan.wildSurgeBoost} round(s)!`,
              MessageLogCategory.System
            );
          }
        }
      }
      return committed;
    }
  });
}
