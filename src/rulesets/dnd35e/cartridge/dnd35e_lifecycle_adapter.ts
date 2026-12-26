import { addComponent, getComponent, removeComponent, isPlayerEntity } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { computeCalendarDayFromState, refreshResourcePools } from '../../../core/ecs/ecs_lifecycle.ts';
import { resetPointAllocationTurnFlags } from '../../../systems/point_allocation.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { queryActiveFieldsAtPosition } from '../../../systems/field.system.ts';
import { isTileKeyInFov } from '../../../map/map_accessor.ts';
import {
  ComponentType,
  type FieldComponent,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { DisplacementContext } from '../../../types/ruleset.types.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { getEffectiveWorldClockConfig } from '../../../systems/world_clock.system.ts';
import { getTurnsPerHour } from '../../../utils/duration.ts';
import { evaluateAbilityCollapseState } from '../abilities.ts';
import type { AbilityId, AbilityScoresRecord } from '../types/stats.types.ts';
import { DND35E_DEATH_HP_THRESHOLD } from '../combat/damage_vitality.ts';
import { applyDnD35eHealingToActor } from '../combat/maneuver_healing.ts';
import { evaluateActorFloorStepHazards } from '../combat/floor_hazard_resolver.ts';
import { evaluateHarrierBaffleOnTurnStart, evaluateHarrierFalterOnMovementStep } from '../combat/harrier_orders.ts';
import { resolveActorSaveDcBonusFromModifiers } from '../combat/invariant_scaling.ts';
import { collectActorRegenerationProfiles } from '../combat/regeneration_helper.ts';
import { resolveTypedModifiers, resolveTypedModifiersWithBreakdown } from '../modifiers/stacking_engine.ts';
import { processTurnStartBreathAndOngoingEffects } from '../combat/breath_weapon_resolver.ts';
import { applyConditionWithEscalation } from '../combat/condition_registry.ts';
import { evaluateSimpleDurationRounds } from '../combat/item_overlay_triggers.ts';
import {
  evaluateActorAlignmentInvariants,
  evaluateActorGearInvariants,
  evaluatePeaceAndMenaceAuras,
  reconcileTimedInvariantTrackRecoveries
} from '../combat/invariant_enforcement.ts';
import { evaluateAdjacentEnemyReactionsOnMove } from '../combat/immediate_reactions.ts';
import { consumeArmedDeclaredRollBonus, tryExecuteDeclarativeRollReroll } from '../combat/roll_intervention.ts';
import { pruneExpiredStolenArcana } from '../combat/steal_arcana_state.ts';
import { processPendingSaveRetryOnTurnStart } from '../combat/saving_throw_resolver.ts';
import { rollD20 } from '../math/dice.ts';
import { processPendingDawnCompanionRespawns, syncDeadCompanionRespawnMarkers } from '../companions.ts';
import { handleSummonControlLostByCastId } from '../companions/companion_spawning.ts';
import {
  DND35E_MANEUVER_KEY,
  DND35E_PACT_KEY,
  DND35E_RULE_KEY,
  DND35E_STAT_TARGET,
  DND35E_TRAIT_TAG
} from '../constants/protocol_keys.constants.ts';
import { isHostile } from '../../../utils/faction.ts';
import { expireNegativeLevelGraceIfElapsed } from '../level_ledger.ts';
import { tickActorConcentrationOnTurnStart } from '../magic/concentration_lifecycle.ts';
import { tickActorPlanarPhaseOnTurnStart } from '../magic/planar_transit_resolver.ts';
import { resolveAuraFirstEntrySaveAndSr } from '../magic/spell_aura_resolver.ts';
import { buildCasterTargetRelationalTags } from '../magic/spell_cast_helpers.ts';
import { processPendingSpellEchoesOnTurnStart } from '../magic/spell_cast_resolver.ts';
import { POLARITY_COLORS } from '../magic/spell_duration.ts';
import { projectSpellEffectTags } from '../magic/spell_effects.ts';
import { resolveEffectiveResistanceAgainstEffect } from '../magic/resistance_resolver.ts';
import {
  DISTRACTED_FLANKED_STATUS_ID,
  removeStatusEffectById,
  syncSpatialFlankingGraph
} from '../spatial/flanking_graph.ts';
import { resolveTileLightReading } from '../spatial/cover_senses.ts';
import { processActorEnvironmentalTemperatureExposure } from '../spatial/environmental_exposure.ts';
import { syncDnD35eActorSpatialFootprint } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { evaluateActorLightExposure } from '../spatial/light_exposure.ts';
import { evaluateStealthDetection, isActorStealthed } from '../spatial/stealth_resolver.ts';
import { evaluateActorTileHazardOccupation } from '../spatial/terrain_traversal_resolver.ts';
import { evaluateAndRecordMonsterLore } from '../skills/monster_lore_tracker.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ConditionId } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { evaluateDnD35eEntityDAG } from './dnd35e_dag_adapter.ts';
import { syncDnD35eVitalityAfterHpChange } from './dnd35e_downed_state.ts';
import { hydrateEntityRoundActionBudget } from './action_budget_hydration.ts';
import {
  canDnD35eActorPerformIntent,
  evaluateDnD35eActorIntentAffordability,
  hasDnD35eActorActedThisTurn,
  hasDnD35eActorMovementInProgress,
  resolveDnD35eActionEnergyCost
} from './dnd35e_turn_budget.ts';

export {
  canDnD35eActorPerformIntent,
  evaluateDnD35eActorIntentAffordability,
  hasDnD35eActorActedThisTurn,
  hasDnD35eActorMovementInProgress,
  hydrateEntityRoundActionBudget,
  resolveDnD35eActionEnergyCost
};

/** Default caster level fallback when not specified on FieldComponent (`1`). */
const DEFAULT_CASTER_LEVEL = 1;

/** Standard base DC constant (`10`). */
const BASE_SPELL_DC = 10;

/**
 * Maximum Chebyshev tile radius (`12` = 60 ft, covering Colossal footprints + 30 ft reach) within which
 * another living combatant triggers flanking graph recalculation on a 5-ft movement step.
 */
const MAX_FLANKING_STEP_CHECK_RADIUS_TILES = 12;

function hasRelevantFlankingNeighborForStep(
  state: GameState,
  entityId: EntityId,
  fromPos: { readonly x: number; readonly y: number },
  toPos: { readonly x: number; readonly y: number }
): boolean {
  const moverData = getDnD35EntityData(state, entityId);
  if (
    (moverData.flankingRelations?.flankingTargetIds.length ?? 0) > 0 ||
    (moverData.flankingRelations?.flankedByEntityIds.length ?? 0) > 0
  ) {
    return true;
  }

  for (const otherId of state.entities) {
    if (otherId === entityId) continue;
    const otherFighter = getComponent(state, otherId, ComponentType.Fighter) as FighterComponent | undefined;
    const otherPos = getComponent(state, otherId, ComponentType.Position) as PositionComponent | undefined;
    if (!otherFighter || otherFighter.hp <= 0 || !otherPos) continue;

    const distFrom = Math.max(Math.abs(otherPos.x - fromPos.x), Math.abs(otherPos.y - fromPos.y));
    const distTo = Math.max(Math.abs(otherPos.x - toPos.x), Math.abs(otherPos.y - toPos.y));
    if (distFrom <= MAX_FLANKING_STEP_CHECK_RADIUS_TILES || distTo <= MAX_FLANKING_STEP_CHECK_RADIUS_TILES) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluates active spell emanation fields covering `occupantId` and automatically triggers
 * first-entry saving throw and Spell Resistance checks for any hostile/save-requiring units
 * not yet recorded in `field.auraSaveMemory`.
 *
 * @param state Current immutable GameState.
 * @param occupantId The creature entering or occupying the field.
 * @returns Updated GameState with save outcomes recorded in `auraSaveMemory`.
 */
export function evaluateActorAuraEntrySaves(state: GameState, occupantId: EntityId): GameState {
  const occPos = getComponent(state, occupantId, ComponentType.Position) as PositionComponent | undefined;
  if (!occPos) return state;

  const activeFields = queryActiveFieldsAtPosition(state, occPos.x, occPos.y);
  if (activeFields.length === 0) return state;

  const sysContent = getDnD35SystemContent(state.campaign);
  let runningState = state;

  for (const { field, entityId: fieldEntityId } of activeFields) {
    if (!field.spellId) continue;
    if (occupantId === field.anchorEntityId || occupantId === field.sourceEntityId) continue;
    const spell = sysContent?.spells?.[field.spellId];
    if (!spell) continue;

    const memoryKey = String(occupantId);
    if (field.auraSaveMemory?.[memoryKey] !== undefined) continue;

    for (const unit of spell.effectUnits) {
      if (unit.targetRole !== 'secondary_enemy' && unit.targetRole !== 'area_occupant') continue;
      if (!unit.savingThrow && !unit.allowsSpellResistance) continue;

      const dag = evaluateDnD35eEntityDAG(runningState, occupantId);
      if (!dag) continue;

      if (unit.condition) {
        const relationalTags =
          field.sourceEntityId !== undefined
            ? buildCasterTargetRelationalTags(runningState, field.sourceEntityId, occupantId)
            : [];
        const sourceSelfTags =
          field.sourceEntityId !== undefined
            ? (evaluateDnD35eEntityDAG(runningState, field.sourceEntityId)?.selfTags ?? [])
            : [];
        const effectTags = Array.from(new Set([...projectSpellEffectTags(spell), ...relationalTags]));
        if (!matchesEntityTagCondition(unit.condition, dag.selfTags, effectTags, sourceSelfTags)) {
          continue;
        }
      }

      const saveType = unit.savingThrow?.saveType ?? 'will';
      const saveMod = saveType === 'none' ? 0 : dag.dagResult.saves[saveType];
      const cl = field.casterLevel ?? DEFAULT_CASTER_LEVEL;
      const sourceDag =
        field.sourceEntityId !== undefined ? evaluateDnD35eEntityDAG(runningState, field.sourceEntityId) : undefined;
      let casterAbMod = Math.floor(cl / 2);
      let dcBonus = 0;
      if (sourceDag) {
        const spellbooks = Object.values(sourceDag.dndData.spellbooksByClass ?? {});
        const firstBook = spellbooks[0];
        const governingAbility = firstBook?.saveDcAbility ?? firstBook?.governingAbility ?? 'wis';
        casterAbMod = sourceDag.dagResult.effectiveAbilityModifiers[governingAbility] ?? casterAbMod;
        const auraEffectTags = projectSpellEffectTags(spell);
        const sourceMods = sourceDag.statModifiers ?? sourceDag.dndData.statModifiers ?? [];
        const dcMods = sourceMods.filter((m) => m.targetStat === 'spell_save_dc' || m.targetStat === 'spell_dc');
        dcBonus =
          resolveTypedModifiers(dcMods, {
            selfTags: sourceDag.selfTags,
            targetTags: dag.selfTags,
            effectTags: auraEffectTags
          }) +
          resolveActorSaveDcBonusFromModifiers(
            sourceDag.dndData,
            sysContent,
            sourceDag.selfTags,
            dag.selfTags,
            auraEffectTags
          );
      }
      const saveDc = BASE_SPELL_DC + spell.level + casterAbMod + dcBonus;
      const sr = resolveEffectiveResistanceAgainstEffect(runningState, occupantId, 'magic', {
        targetDndData: dag.dndData,
        targetModifiers: dag.statModifiers,
        targetSelfTags: dag.selfTags
      }).effectiveResistance;

      const [nextState, outcome] = resolveAuraFirstEntrySaveAndSr(runningState, fieldEntityId, occupantId, {
        saveDc,
        occupantSaveModifier: saveMod,
        ...(saveType !== 'none' ? { saveType } : {}),
        casterLevel: cl,
        ...(sr !== undefined && sr > 0 ? { occupantSpellResistance: sr } : {})
      });
      runningState = nextState;

      const occupantName = resolveEntityDisplayName(runningState, occupantId, `Creature #${occupantId}`);
      if (outcome === 'saved') {
        runningState = addMessage(
          runningState,
          `${occupantName} resists ${spell.name} emanation (Save Success)!`,
          MessageLogCategory.CombatHit
        );
      } else if (outcome === 'sr_blocked') {
        runningState = addMessage(
          runningState,
          `${occupantName}'s Spell Resistance repels ${spell.name} emanation!`,
          MessageLogCategory.CombatHit
        );
      } else {
        if (unit.type === 'condition' && unit.conditionId !== 'none') {
          const occDnd = getDnD35EntityData(runningState, occupantId);
          const nextConds = applyConditionWithEscalation(
            occDnd.conditions ?? [],
            unit.conditionId as DnD35ConditionId,
            sysContent?.conditionEffects
          );
          runningState = setDnD35EntityData(runningState, occupantId, { ...occDnd, conditions: nextConds });
          const durRounds = evaluateSimpleDurationRounds(unit.duration ?? spell.duration, cl);
          runningState = applyStatusEffect(
            runningState,
            occupantId,
            `spell:${spell.id}:${unit.unitId}`,
            durRounds,
            field.sourceEntityId,
            undefined,
            {
              displayName: `${spell.name} (${unit.conditionId})`,
              linkedConditionId: unit.conditionId,
              polarity: 'debuff',
              color: POLARITY_COLORS.debuff,
              casterLevel: cl,
              replaceExisting: true
            }
          );
        }
        runningState = addMessage(
          runningState,
          `${occupantName} succumbs to ${spell.name} emanation (Save Failed)!`,
          MessageLogCategory.CombatHit
        );
      }
      break;
    }
  }

  return runningState;
}

/**
 * D&D 3.5e Ruleset Turn-Start hook:
 * 1. Hydrates a fresh per-entity 6-second `DnD35ActionBudget` (`hydrateEntityRoundActionBudget`).
 * 2. Evaluates active aura entry saves and water/pit occupation hazards for the actor.
 *
 * @param state Current immutable GameState.
 * @param entityId The actor whose turn is starting.
 * @returns Updated GameState.
 */
export function onDnD35eActorTurnStart(state: GameState, entityId: EntityId): GameState {
  let nextState = syncDnD35eActorSpatialFootprint(state, entityId);
  nextState = resetPointAllocationTurnFlags(nextState, entityId);
  nextState = expireNegativeLevelGraceIfElapsed(nextState, entityId);
  nextState = evaluateActorLightExposure(nextState, entityId, 'turn_start');
  const dndData = getDnD35EntityData(nextState, entityId);
  const freshBudget = hydrateEntityRoundActionBudget(nextState, entityId);
  const statusComp = getComponent(nextState, entityId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  const hasSuppressAoo =
    statusComp?.activeEffects.some((e) => e.effectId === DND35E_MANEUVER_KEY.StatusSuppressAoO && e.duration > 0) ??
    false;
  const adjustedBudget = hasSuppressAoo ? { ...freshBudget, aooRemaining: 0, unlimitedAoO: false } : freshBudget;
  const hasUntilTurnStartFf =
    statusComp?.activeEffects.some((e) => e.effectId === DND35E_MANEUVER_KEY.StatusFlatFootedUntilTurnStart) ?? false;
  const remainingStatuses =
    hasUntilTurnStartFf && statusComp
      ? statusComp.activeEffects.filter((e) => e.effectId !== DND35E_MANEUVER_KEY.StatusFlatFootedUntilTurnStart)
      : (statusComp?.activeEffects ?? []);
  if (hasUntilTurnStartFf && statusComp) {
    if (remainingStatuses.length === 0) {
      nextState = removeComponent(nextState, entityId, ComponentType.StatusEffects);
    } else {
      nextState = addComponent(nextState, entityId, { ...statusComp, activeEffects: remainingStatuses });
    }
  }
  const hasAbilityCollapseParalysis = evaluateAbilityCollapseState(dndData.abilityScores) === 'helpless_paralyzed';
  const hasBackingActiveStatusForCondition = (condId: DnD35ConditionId): boolean =>
    remainingStatuses.some(
      (e) => (e.isPermanent === true || e.duration > 0) && (e.linkedConditionId === condId || e.effectId === condId)
    );
  const refreshedConditions = (dndData.conditions ?? []).filter((c) => {
    if (c === 'charging') return false;
    if (c === 'flat_footed') {
      return hasBackingActiveStatusForCondition('flat_footed');
    }
    if (c === 'paralyzed') {
      return hasAbilityCollapseParalysis || hasBackingActiveStatusForCondition('paralyzed');
    }
    if (c === 'sickened') {
      return hasBackingActiveStatusForCondition('sickened');
    }
    return true;
  });

  const currentTurn = nextState.globalTurn ?? 0;
  const hasLivingHostile = nextState.entities.some((otherId) => {
    if (otherId === entityId) return false;
    const otherFighter = getComponent(nextState, otherId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!otherFighter || otherFighter.hp <= 0) return false;
    if (getComponent(nextState, otherId, ComponentType.Death) !== undefined) return false;
    return isHostile(nextState, entityId, otherId);
  });
  const clearSrSuppression =
    dndData.srSuppressedUntilTurn !== undefined && currentTurn >= dndData.srSuppressedUntilTurn;
  const clearImbuedTouch = dndData.imbuedTouchSpell !== undefined && currentTurn > dndData.imbuedTouchSpell.expiresTurn;
  const nextSrSuppressedUntilTurn = clearSrSuppression ? undefined : dndData.srSuppressedUntilTurn;
  const nextImbuedTouchSpell = clearImbuedTouch ? undefined : dndData.imbuedTouchSpell;
  const nextCombatStartedTurn = hasLivingHostile ? (dndData.combatStartedTurn ?? currentTurn) : undefined;
  const {
    srSuppressedUntilTurn: _prevSrSuppressed,
    imbuedTouchSpell: _prevImbuedTouch,
    combatStartedTurn: _prevCombatStarted,
    ...baseDndData
  } = dndData;

  nextState = setDnD35EntityData(nextState, entityId, {
    ...baseDndData,
    ...(nextSrSuppressedUntilTurn !== undefined ? { srSuppressedUntilTurn: nextSrSuppressedUntilTurn } : {}),
    ...(nextImbuedTouchSpell !== undefined ? { imbuedTouchSpell: nextImbuedTouchSpell } : {}),
    ...(nextCombatStartedTurn !== undefined ? { combatStartedTurn: nextCombatStartedTurn } : {}),
    conditions: refreshedConditions,
    actionBudget: adjustedBudget
  });
  nextState = syncDeadCompanionRespawnMarkers(nextState, entityId);
  nextState = evaluateHarrierBaffleOnTurnStart(nextState, entityId);
  nextState = evaluateActorAlignmentInvariants(nextState, entityId);
  nextState = evaluateActorGearInvariants(nextState, entityId);
  const pendingRetry = getDnD35EntityData(nextState, entityId).pendingSaveRetry;
  if (pendingRetry) {
    const retryEffectTags = Array.from(
      new Set([`effect:${pendingRetry.effectId}`, pendingRetry.effectId, ...(pendingRetry.effectTags ?? [])])
    );
    const retryDag = evaluateDnD35eEntityDAG(nextState, entityId, { effectTags: retryEffectTags });
    nextState = processPendingSaveRetryOnTurnStart(
      nextState,
      entityId,
      retryDag ? { liveSaveTotals: retryDag.dagResult.saves } : undefined
    );
  }
  nextState = evaluatePeaceAndMenaceAuras(nextState, entityId);
  nextState = processTurnStartBreathAndOngoingEffects(nextState, entityId);
  nextState = tickActorPlanarPhaseOnTurnStart(nextState, entityId);
  nextState = tickActorConcentrationOnTurnStart(nextState, entityId);
  nextState = processPendingSpellEchoesOnTurnStart(nextState, entityId);
  nextState = pruneExpiredStolenArcana(nextState, entityId);
  const preVestiges = getDnD35EntityData(nextState, entityId).boundVestiges;
  if (preVestiges && preVestiges.some((b) => b.expiresAtTurn <= currentTurn)) {
    const activeVestiges = preVestiges.filter((b) => b.expiresAtTurn > currentTurn);
    for (const exp of preVestiges) {
      if (exp.expiresAtTurn <= currentTurn) {
        nextState = handleSummonControlLostByCastId(
          nextState,
          entityId,
          `${DND35E_PACT_KEY.CompanionCastPrefix}${exp.vestigeId}`
        );
      }
    }
    const postVestigeDnd = getDnD35EntityData(nextState, entityId);
    nextState = setDnD35EntityData(nextState, entityId, { ...postVestigeDnd, boundVestiges: activeVestiges });
  }

  const turnStartFighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  const isDead = getComponent(nextState, entityId, ComponentType.Death) !== undefined;
  if (
    turnStartFighter &&
    !isDead &&
    (turnStartFighter.hp < 0 ||
      turnStartFighter.vitalityState === 'dying' ||
      turnStartFighter.vitalityState === 'stable')
  ) {
    nextState = syncDnD35eVitalityAfterHpChange(nextState, entityId);
  }
  const reconciledTurnStartFighter = getComponent(nextState, entityId, ComponentType.Fighter) as
    FighterComponent | undefined;
  if (reconciledTurnStartFighter && !isDead) {
    const fastHealDag = evaluateDnD35eEntityDAG(nextState, entityId);
    if (fastHealDag) {
      const fastHealAmt = resolveTypedModifiersWithBreakdown(
        (fastHealDag.statModifiers ?? []).filter((m) => m.targetStat === 'fast_healing'),
        { selfTags: fastHealDag.selfTags }
      ).total;
      const isLiving =
        fastHealDag.dndData.creatureType !== 'undead' && fastHealDag.dndData.creatureType !== 'construct';
      const minAliveHp = isLiving ? (fastHealDag.dagResult.deathHpThreshold ?? DND35E_DEATH_HP_THRESHOLD) : 0;
      const hasSuppressDeathThreshold =
        fastHealDag.ruleOverrides?.some(
          (r) => r.ruleKey === DND35E_RULE_KEY.SuppressHpDeathThreshold && r.value === true
        ) ?? false;
      if (fastHealAmt > 0 && (reconciledTurnStartFighter.hp > minAliveHp || hasSuppressDeathThreshold)) {
        const wasDyingOrUnstable = reconciledTurnStartFighter.hp <= 0 || fastHealDag.dndData.isStable === false;
        const healRes = applyDnD35eHealingToActor(nextState, entityId, fastHealAmt, {
          maxHpOverride: fastHealDag.dagResult.maxHp,
          sourceKind: 'fast_healing'
        });
        nextState = healRes.state;
        if (wasDyingOrUnstable) {
          const curDnd = getDnD35EntityData(nextState, entityId);
          nextState = setDnD35EntityData(nextState, entityId, { ...curDnd, isStable: true });
        }
        if (healRes.hpRestored > 0 || healRes.bufferReduced > 0) {
          const actorName = resolveEntityDisplayName(nextState, entityId, 'Creature');
          nextState = addMessage(
            nextState,
            `${actorName}'s Fast Healing ${fastHealAmt} restores ${healRes.hpRestored} HP${healRes.bufferReduced > 0 ? ` (-${healRes.bufferReduced} delayed pool)` : ''}.`,
            MessageLogCategory.System
          );
        }
      }
      const regenProfiles = collectActorRegenerationProfiles(
        nextState,
        entityId,
        fastHealDag.dndData,
        getDnD35SystemContent(nextState.campaign) ?? undefined
      );
      if (regenProfiles.length > 0) {
        const regenRate = Math.max(...regenProfiles.map((p) => p.ratePerRound));
        const curDnd = getDnD35EntityData(nextState, entityId);
        if (regenRate > 0 && curDnd.nonlethalDamage > 0) {
          const healed = Math.min(curDnd.nonlethalDamage, regenRate);
          nextState = setDnD35EntityData(nextState, entityId, {
            ...curDnd,
            nonlethalDamage: curDnd.nonlethalDamage - healed
          });
          nextState = syncDnD35eVitalityAfterHpChange(nextState, entityId);
          const actorName = resolveEntityDisplayName(nextState, entityId, 'Creature');
          nextState = addMessage(
            nextState,
            `${actorName}'s Regeneration heals ${healed} nonlethal damage.`,
            MessageLogCategory.System
          );
        }
      }
      const abilityDmgHealAmt = resolveTypedModifiersWithBreakdown(
        (fastHealDag.statModifiers ?? []).filter(
          (m) => m.targetStat === DND35E_STAT_TARGET.AbilityDamageHealingPerRound
        ),
        { selfTags: fastHealDag.selfTags }
      ).total;
      const turnsPerHour = Math.max(1, Math.round(getTurnsPerHour(getEffectiveWorldClockConfig(nextState))));
      const isHourBoundary = (nextState.globalTurn ?? 0) > 0 && (nextState.globalTurn ?? 0) % turnsPerHour === 0;
      const abilityDrainHealAmt = isHourBoundary
        ? resolveTypedModifiersWithBreakdown(
            (fastHealDag.statModifiers ?? []).filter(
              (m) => m.targetStat === DND35E_STAT_TARGET.AbilityDrainHealingPerHour
            ),
            { selfTags: fastHealDag.selfTags }
          ).total
        : 0;
      if (abilityDmgHealAmt > 0 || abilityDrainHealAmt > 0) {
        const curDnd = getDnD35EntityData(nextState, entityId);
        const abilityKeys: ReadonlyArray<AbilityId> = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
        const updatedScores: Record<AbilityId, AbilityScoresRecord[AbilityId]> = { ...curDnd.abilityScores };
        let totalDmgHealed = 0;
        let totalDrainHealed = 0;
        for (const ab of abilityKeys) {
          const entry = updatedScores[ab];
          if (!entry || entry.base === null) continue;
          let nextDamage = entry.damage;
          let nextDrain = entry.drain;
          if (abilityDmgHealAmt > 0 && nextDamage > 0) {
            const heal = Math.min(nextDamage, abilityDmgHealAmt);
            nextDamage -= heal;
            totalDmgHealed += heal;
          }
          if (abilityDrainHealAmt > 0 && nextDrain > 0) {
            const heal = Math.min(nextDrain, abilityDrainHealAmt);
            nextDrain -= heal;
            totalDrainHealed += heal;
          }
          if (nextDamage !== entry.damage || nextDrain !== entry.drain) {
            updatedScores[ab] = { ...entry, damage: nextDamage, drain: nextDrain };
          }
        }
        if (totalDmgHealed > 0 || totalDrainHealed > 0) {
          nextState = setDnD35EntityData(nextState, entityId, {
            ...curDnd,
            abilityScores: updatedScores
          });
          const actorName = resolveEntityDisplayName(nextState, entityId, 'Creature');
          const parts: string[] = [];
          if (totalDmgHealed > 0) parts.push(`${totalDmgHealed} ability damage`);
          if (totalDrainHealed > 0) parts.push(`${totalDrainHealed} ability drain`);
          nextState = addMessage(nextState, `${actorName} heals ${parts.join(' and ')}.`, MessageLogCategory.System);
        }
      }
    }
  }

  const actorPos = getComponent(nextState, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (actorPos) {
    nextState = evaluateActorTileHazardOccupation(nextState, entityId, actorPos.x, actorPos.y, { isTurnStart: true });
  }

  for (const otherId of nextState.entities) {
    nextState = removeStatusEffectById(nextState, otherId, DISTRACTED_FLANKED_STATUS_ID, entityId);
  }
  nextState = syncSpatialFlankingGraph(nextState);

  if (isActorStealthed(nextState, entityId)) {
    nextState = evaluateStealthDetection(nextState, entityId, 'round_cadence').state;
  }

  if (isPlayerEntity(nextState, entityId) && nextState.cachedFov.size > 0) {
    for (const otherId of nextState.entities) {
      if (otherId === entityId) continue;
      const otherFighter = getComponent(nextState, otherId, ComponentType.Fighter) as FighterComponent | undefined;
      const otherPos = getComponent(nextState, otherId, ComponentType.Position) as PositionComponent | undefined;
      if (!otherFighter || otherFighter.hp <= 0 || !otherPos) continue;
      if (isTileKeyInFov(nextState, otherPos.x, otherPos.y)) {
        nextState = evaluateAndRecordMonsterLore(nextState, entityId, otherId).state;
      }
    }
  }

  return evaluateActorAuraEntrySaves(nextState, entityId);
}

/**
 * D&D 3.5e Ruleset Turn-End hook.
 * Note: `DelayedDamageBufferComponent` draining (including Crusader Steely Resolve) is now
 * owned canonically by Tier 1 Console `runActorTurnEnd` to prevent double-draining.
 *
 * @param state Current immutable GameState.
 * @param _entityId The actor whose turn is ending.
 * @returns Updated GameState.
 */
export function onDnD35eActorTurnEnd(state: GameState, _entityId: EntityId): GameState {
  return state;
}

/**
 * D&D 3.5e Ruleset Movement-Step hook:
 * 1. Triggers automatic aura entry saves, water/pit terrain checks, and floor step hazards (`caltrops`, `marbles`, `grease`) at the destination tile.
 * 2. If the moving actor carries any anchored emanation fields, sweeps all occupants now
 *    within the relocated field's radius so newly engulfed creatures immediately roll their
 *    first-entry save / Spell Resistance check.
 *
 * @param state Current immutable GameState.
 * @param entityId The moving entity.
 * @param _fromPos Origin coordinates.
 * @param toPos Destination coordinates.
 * @param displacementContext Optional Tier 1 displacement policy metadata.
 * @returns Updated GameState.
 */
export function onDnD35eActorMovementStep(
  state: GameState,
  entityId: EntityId,
  fromPos: { readonly x: number; readonly y: number },
  toPos: { readonly x: number; readonly y: number },
  displacementContext?: DisplacementContext
): GameState {
  let nextState = evaluateActorAuraEntrySaves(state, entityId);
  nextState = evaluateActorTileHazardOccupation(nextState, entityId, toPos.x, toPos.y);
  nextState = evaluateActorFloorStepHazards(nextState, entityId, toPos.x, toPos.y, {
    isChargingOrRunning: displacementContext?.mode === 'charge_step',
    ...(displacementContext?.interaction !== undefined ? { interaction: displacementContext.interaction } : {})
  });

  if (isActorStealthed(nextState, entityId)) {
    const fromLight = resolveTileLightReading(nextState, fromPos.x, fromPos.y).level;
    const toLight = resolveTileLightReading(nextState, toPos.x, toPos.y).level;
    const rank = (lvl: 'darkness' | 'shadowy' | 'bright'): number =>
      lvl === 'darkness' ? 0 : lvl === 'shadowy' ? 1 : 2;
    if (rank(toLight) > rank(fromLight)) {
      nextState = evaluateStealthDetection(nextState, entityId, 'light_band_change').state;
    }
  }

  let maxAnchoredRadiusTiles = -1;
  for (const candId of nextState.entities) {
    const field = getComponent(nextState, candId, ComponentType.Field) as FieldComponent | undefined;
    if (!field || field.anchorEntityId !== entityId || !field.spellId) continue;
    const radiusTiles = field.radiusFt !== undefined ? Math.floor(field.radiusFt / FEET_PER_GRID_SQUARE) : 0;
    if (radiusTiles > maxAnchoredRadiusTiles) {
      maxAnchoredRadiusTiles = radiusTiles;
    }
  }

  if (maxAnchoredRadiusTiles >= 0) {
    for (const otherId of nextState.entities) {
      if (otherId === entityId) continue;
      const otherFighter = getComponent(nextState, otherId, ComponentType.Fighter) as FighterComponent | undefined;
      const otherPos = getComponent(nextState, otherId, ComponentType.Position) as PositionComponent | undefined;
      if (!otherFighter || otherFighter.hp <= 0 || !otherPos) continue;
      const dist = Math.max(Math.abs(otherPos.x - toPos.x), Math.abs(otherPos.y - toPos.y));
      if (dist <= maxAnchoredRadiusTiles) {
        nextState = evaluateActorAuraEntrySaves(nextState, otherId);
      }
    }
  }

  if (hasRelevantFlankingNeighborForStep(nextState, entityId, fromPos, toPos)) {
    nextState = syncSpatialFlankingGraph(nextState);
  }
  nextState = evaluateActorLightExposure(nextState, entityId, 'move_or_field');
  nextState = evaluatePeaceAndMenaceAuras(nextState, entityId);

  const entityTagsComp = getComponent(nextState, entityId, ComponentType.Tags) as TagsComponent | undefined;
  const noProvokeMovementAoo = entityTagsComp?.tags.includes(DND35E_TRAIT_TAG.NoProvokeMovementAoo) === true;

  const isSingleTileStep = Math.max(Math.abs(toPos.x - fromPos.x), Math.abs(toPos.y - fromPos.y)) <= 1;
  const isFiveFootStep =
    !noProvokeMovementAoo &&
    displacementContext?.mode !== 'teleport' &&
    displacementContext?.isForced !== true &&
    isSingleTileStep &&
    (getDnD35EntityData(nextState, entityId).actionBudget?.distanceMovedThisRoundFt ?? 0) <= FEET_PER_GRID_SQUARE &&
    displacementContext?.provokesAoO === false;
  const falterRes = evaluateHarrierFalterOnMovementStep(nextState, entityId, fromPos, toPos, isFiveFootStep);
  nextState = falterRes.state;

  const skipAdjacentReactions =
    noProvokeMovementAoo ||
    falterRes.provokedFiveFootAoo ||
    (displacementContext?.isForced === true && !displacementContext.provokesAoO) ||
    displacementContext?.mode === 'teleport';
  if (!skipAdjacentReactions) {
    nextState = evaluateAdjacentEnemyReactionsOnMove(nextState, entityId, toPos);
  }

  return nextState;
}

/**
 * D&D 3.5e World-Hour-Elapsed hook:
 * Recovers nonlethal damage naturally at `1 * totalHD` points per hour for all living actors
 * (`CON` not a non-ability) per PHB p. 146, and respawns any `next_dawn` companions whose dawn has arrived.
 *
 * @param state Current immutable GameState.
 * @param hoursElapsed Positive count of whole game hours crossed.
 * @returns Updated GameState.
 */
export function onDnD35eWorldHourElapsed(state: GameState, hoursElapsed: number): GameState {
  if (hoursElapsed <= 0) return state;
  let nextState = processPendingDawnCompanionRespawns(state);
  const currentDay = computeCalendarDayFromState(nextState);

  for (const entityId of nextState.entities) {
    nextState = refreshResourcePools(nextState, entityId, 'daily', currentDay);
    const fighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!fighter || fighter.hp <= 0) continue;

    nextState = expireNegativeLevelGraceIfElapsed(nextState, entityId);
    nextState = reconcileTimedInvariantTrackRecoveries(nextState, entityId);
    let dndData = getDnD35EntityData(nextState, entityId);
    if (
      dndData.metaSlaUsesRemainingByKey !== undefined &&
      dndData.metaSlaLastRefreshedDay !== undefined &&
      currentDay > dndData.metaSlaLastRefreshedDay
    ) {
      const { metaSlaUsesRemainingByKey: _cleared, ...restDnd } = dndData;
      dndData = { ...restDnd, metaSlaLastRefreshedDay: currentDay };
      nextState = setDnD35EntityData(nextState, entityId, dndData);
    }
    const exposureRes = processActorEnvironmentalTemperatureExposure(nextState, entityId, hoursElapsed);
    nextState = exposureRes.state;
    if (exposureRes.inHarshEnvironment) continue;

    dndData = getDnD35EntityData(nextState, entityId);
    if (dndData.nonlethalDamage <= 0) continue;
    if (dndData.abilityScores?.con?.base === null) continue;

    const dag = evaluateDnD35eEntityDAG(nextState, entityId);
    if (dag?.dagResult.abilityBreakdowns?.con?.effectiveScore === null) continue;

    const trackLevels = dndData.tracks.reduce((sum, t) => sum + t.levels, 0);
    const totalHd = Math.max(1, trackLevels > 0 ? trackLevels : fighter.level || 1);
    const healedNonlethal = Math.min(dndData.nonlethalDamage, totalHd * hoursElapsed);
    if (healedNonlethal <= 0) continue;

    nextState = setDnD35EntityData(nextState, entityId, {
      ...dndData,
      nonlethalDamage: dndData.nonlethalDamage - healedNonlethal
    });
  }

  return nextState;
}

/** Expected average value of an unmodified d20 roll (`10.5`) used for initiative reroll heuristics. */
const D20_EXPECTED_AVERAGE = 10.5;

/** Result returned by `resolveDnD35eInitiativeRoll`. */
export interface DnD35eInitiativeRollResult {
  readonly state: GameState;
  readonly naturalRoll: number;
  readonly initiativeBonus: number;
  readonly total: number;
  readonly rerolled: boolean;
  readonly rerolledByFeatureName?: string | undefined;
}

/**
 * Resolves a D&D 3.5e Initiative check (`1d20 + initiativeBonus`), consuming any armed
 * `declaredRollBonus` for `'initiative'` and invoking `tryExecuteDeclarativeRollReroll`
 * so luck/reroll feats such as *Lucky Start* execute live at combat start.
 *
 * @param state Current immutable GameState.
 * @param entityId Actor rolling initiative.
 * @param options Optional deterministic roll overrides for tests.
 * @returns Updated GameState and resolved initiative check breakdown.
 */
export function resolveDnD35eInitiativeRoll(
  state: GameState,
  entityId: EntityId,
  options?: {
    readonly forcedNaturalRoll?: number | undefined;
    readonly forcedRerollNaturalRoll?: number | undefined;
  }
): DnD35eInitiativeRollResult {
  const dag = evaluateDnD35eEntityDAG(state, entityId);
  const baseInitBonus = dag?.dagResult.initiativeBonus ?? 0;

  const armed = consumeArmedDeclaredRollBonus(state, entityId, 'initiative');
  let nextState = armed.state;
  const totalBonus = baseInitBonus + armed.bonusValue;

  const initialNatural =
    options?.forcedNaturalRoll !== undefined ? options.forcedNaturalRoll : rollD20('initiative', 0).naturalRoll;
  const initialTotal = initialNatural + totalBonus;

  const rerollRes = tryExecuteDeclarativeRollReroll({
    state: nextState,
    entityId,
    rollKind: 'initiative',
    initialNaturalRoll: initialNatural,
    initialTotal,
    expectedAverage: D20_EXPECTED_AVERAGE + totalBonus,
    rollLabel: 'initiative check',
    rerollFn: (bonusDelta) => {
      const retryNat =
        options?.forcedRerollNaturalRoll !== undefined
          ? options.forcedRerollNaturalRoll
          : rollD20('initiative', 0).naturalRoll;
      return {
        naturalRoll: retryNat,
        total: retryNat + totalBonus + bonusDelta,
        succeeded: true
      };
    }
  });
  nextState = rerollRes.state;

  const actorName = resolveEntityDisplayName(nextState, entityId, `Actor #${entityId}`);
  const sign = totalBonus >= 0 ? `+${totalBonus}` : `${totalBonus}`;
  nextState = addMessage(
    nextState,
    `${actorName} rolls Initiative: ${rerollRes.total} (d20 ${rerollRes.naturalRoll} ${sign}).`,
    MessageLogCategory.System
  );

  return {
    state: nextState,
    naturalRoll: rerollRes.naturalRoll,
    initiativeBonus: totalBonus,
    total: rerollRes.total,
    rerolled: rerollRes.rerolled,
    ...(rerollRes.rerolledByFeatureName !== undefined ? { rerolledByFeatureName: rerollRes.rerolledByFeatureName } : {})
  };
}

/**
 * D&D 3.5e Combat-Start hook: hydrates the actor's round action budget (including Combat Reflexes
 * `aooMax`) and resolves their initial combat Initiative roll (triggering declarative rerolls
 * such as *Lucky Start*).
 *
 * @param state Current immutable GameState.
 * @param entityId Actor entering combat.
 * @returns Updated GameState.
 */
export function onDnD35eCombatStart(state: GameState, entityId: EntityId): GameState {
  const freshBudget = hydrateEntityRoundActionBudget(state, entityId);
  const dndData = getDnD35EntityData(state, entityId);
  const hydratedState = setDnD35EntityData(state, entityId, {
    ...dndData,
    actionBudget: freshBudget
  });
  return resolveDnD35eInitiativeRoll(hydratedState, entityId).state;
}
