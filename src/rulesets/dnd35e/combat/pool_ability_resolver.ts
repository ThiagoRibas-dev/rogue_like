import { AttackDeliveryKind } from '../../../constants/friendly_fire.constants.ts';
import { CONSOLE_EFFECT_TAG } from '../../../constants/protocol_keys.constants.ts';
import { addComponent, getComponent, removeComponent, removeEntity } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { hasPropertyOverlaySource } from '../../../core/ecs/property_overlay.ts';
import { canAttackHarmTarget } from '../../../systems/combat/friendly_fire.ts';
import { resolveAreaVesselContext } from '../../../systems/environment_tags.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { incrementTriggeredReactionUse } from '../../../systems/stance.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { getTurnsPerDay } from '../../../systems/world_clock.system.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type CorpseComponent,
  type DamageComponent,
  type DelayedDamageBufferComponent,
  type FactionComponent,
  type FighterComponent,
  type PointAllocationComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../types/game-state.types.ts';
import { assertNever } from '../../../utils/assert.ts';
import { isHostile } from '../../../utils/faction.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import { processDnD35eDamage } from '../cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import {
  resolveDnD35eNegativeHpProfile,
  syncActorHpForEffectiveMaxHpDelta,
  syncDnD35eVitalityAfterHpChange
} from '../cartridge/dnd35e_downed_state.ts';
import { hydrateEntityRoundActionBudget } from '../cartridge/action_budget_hydration.ts';
import { enforceSummonControlBudget, spawnSummonedRaceActor } from '../companions/companion_spawning.ts';
import {
  buildBypassTag,
  DND35E_IMMUNITY_KEY,
  DND35E_INCARNUM_KEY,
  DND35E_POOL_TAG,
  DND35E_RULE_KEY,
  DND35E_SCALING_POOL_KEY,
  DR_BYPASS_KEY
} from '../constants/protocol_keys.constants.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { collectPoolIdsMatchingTag } from '../magic/spell_cast_helpers.ts';
import { executeDnD35eSpellCast } from '../magic/spell_cast_resolver.ts';
import { computeClassLevelSlotSummaries, reconcilePreparedSlots } from '../magic/spellbook_slots.ts';
import { evaluateDiceExpression, rollD20 } from '../math/dice.ts';
import { DND35E_BASE_AC } from '../modifiers.ts';
import { resolveDynamicModifierValues } from '../modifiers/dynamic_formulas.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import {
  findActorResourcePoolDescriptor,
  findSystemResourcePoolDescriptor,
  resolveEffectivePoolActionCost
} from '../progression/ledger_resource_pools.ts';
import { resolveEffectiveDomainLevel } from '../progression.ts';
import { applyNegativeLevelsToActor } from '../level_ledger.ts';
import { executeSoulmeldReshape } from '../magic/incarnum.ts';
import {
  chargeManifestedWeaponPsychicStrike,
  dismissManifestedWeapon,
  materializeManifestedWeapon
} from '../magic/manifested_weapon.ts';
import { gainPsionicFocus } from '../magic/psionic_focus.ts';
import { executeDeclarativeRitual } from '../magic/ritual_resolver.ts';
import { recoverSingleMartialManeuver } from './maneuver_resolver.ts';
import { applyTaintDelta } from '../magic/taint.ts';
import { buildCombatRuleOverridesFromActiveRules } from '../progression/ledger_modifiers.ts';
import { hasActorImmunity, projectDnD35ActorSemanticTags } from '../semantic_tags.ts';
import { resolveActorSkillCheckWithReactions } from '../skills/skill_verb_helpers.ts';
import { evaluateSpatialCoverInState } from '../spatial/cover_senses.ts';
import {
  measureFootprintToFootprintDistanceFt,
  syncDnD35eActorSpatialFootprint
} from '../spatial/footprint_resolver.ts';
import { SIZE_METRICS } from '../spatial/grid_geometry.ts';
import { executeProximitySenseSweep, executeSenseOverlayPoolAction } from '../spatial/sense_resolver.ts';
import { resolveTypedModifiers, resolveTypedModifiersWithBreakdown } from '../modifiers/stacking_engine.ts';
import { getDnD35EntityData, getDnD35Race, setDnD35EntityData } from '../srd_registry.ts';
import type {
  AbilityId,
  BonusType,
  DnD35ClassSpellbookState,
  DnD35ConditionId,
  DnD35EntityData,
  StatModifier,
  TemporaryDamageReductionEntry
} from '../types/dnd35e.types.ts';
import {
  getDnD35SystemContent,
  type DnD35PerformanceDurationModifier,
  type DnD35PerformanceEligibilityOverride,
  type DnD35PoolActionDescriptor,
  type DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { executeWildShapePoolActivation } from '../wild_shape.ts';
import { resolveAttackRoll } from './attack_roll.ts';
import { executeDragonBreathWeaponMode, executeMetaBreathToggle } from './breath_weapon_resolver.ts';
import { applyConditionWithEscalation } from './condition_registry.ts';
import { executeImmediateSelfStatusReaction, initiateImmediateEvadeTeleportTargeting } from './immediate_reactions.ts';
import { checkMagicalAbilityHealingAllowed, cureOrTreatDnD35eAfflictions } from '../afflictions/affliction_cure.ts';
import { applyDnD35eHealingToActor } from './maneuver_healing.ts';
import { armDeclaredRollBonusStatus } from './roll_intervention.ts';
import { resolveActorSavingThrow } from './saving_throw_resolver.ts';

/** Maximum burst range of Turn/Rebuke Undead in feet (`60 ft`, PHB p. 159). */
export const TURN_UNDEAD_RANGE_FT = 60;

/** Undead with HD <= floor(turningLevel / 2) are destroyed rather than turned (PHB p. 159). */
const TURN_UNDEAD_DESTROY_DIVISOR = 2;

/** Duration of Turned status effect in combat rounds (`10` rounds = 1 minute). */
const TURNED_DURATION_ROUNDS = 10;

/** Default duration for activated pool buff effects (`5` rounds). */
const POOL_BUFF_DURATION_ROUNDS = 5;

/** Turning Check table threshold step (`3` per +/-1 HD shift). */
const TURNING_CHECK_STEP = 3;

/** Baseline turning check threshold yielding `+0` HD delta (`10`). */
const TURNING_CHECK_BASELINE = 10;

/** Minimum/maximum turning check relative HD shift (`-4` to `+4`). */
const TURNING_CHECK_MAX_DELTA = 4;

/** Turning damage dice expression (`2d6`). */
const TURNING_DAMAGE_DICE = '2d6';

/** Bonus to turning damage per effective turning level (`+1`). */
const TURNING_DAMAGE_PER_LEVEL = 1;

/** Duration in rounds that an armed Smite status persists before expiring if unused (`2`). */
const ARMED_SMITE_DURATION_ROUNDS = 2;

/** Overkill padding added above target HP when a Death Touch threshold succeeds so death pipeline fires cleanly. */
const LETHAL_DEATH_TOUCH_OVERKILL = 15;

function scaleDicePerLevelExpression(dicePerLevel: string, level: number): string {
  const safeLevel = Math.max(1, level);
  const match = /^(\d+)d(\d+)$/i.exec(dicePerLevel.trim());
  if (match) {
    const count = Number(match[1]) * safeLevel;
    const sides = Number(match[2]);
    return `${count}d${sides}`;
  }
  return `${safeLevel}${dicePerLevel}`;
}

function resolveMeleeTouchDeathTarget(
  state: GameState,
  actorId: EntityId,
  action: Extract<DnD35PoolActionDescriptor, { readonly kind: 'melee_touch_hp_threshold_death' }>,
  label: string,
  options?: { readonly targetEntityId?: EntityId | undefined }
):
  | { readonly ok: true; readonly targetId: EntityId; readonly targetFighter: FighterComponent }
  | { readonly ok: false; readonly message: string } {
  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, action.rangeFt, [
    'pool_action:melee_touch_hp_threshold_death'
  ]);
  let targetId = options?.targetEntityId;
  if (targetId !== undefined && actorPos) {
    const expPos = getComponent(state, targetId, ComponentType.Position) as PositionComponent | undefined;
    if (expPos) {
      const distFt = measureFootprintToFootprintDistanceFt(
        actorPos.x,
        actorPos.y,
        actorPos.footprintWidth ?? 1,
        actorPos.footprintHeight ?? 1,
        expPos.x,
        expPos.y,
        expPos.footprintWidth ?? 1,
        expPos.footprintHeight ?? 1
      );
      if (distFt > effectiveRangeFt) {
        return {
          ok: false,
          message: `${label}: Target is out of melee touch range (${distFt} ft > ${effectiveRangeFt} ft).`
        };
      }
    }
  }
  if (targetId === undefined && actorPos) {
    let bestDist = Number.POSITIVE_INFINITY;
    for (const candId of state.entities) {
      if (candId === actorId) continue;
      const fighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
      const candPos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
      if (!fighter || fighter.hp <= 0 || getComponent(state, candId, ComponentType.Death) || !candPos) {
        continue;
      }
      if (
        !canAttackHarmTarget(state, actorId, candId, AttackDeliveryKind.SingleTarget, {
          isOffensive: true,
          skipAllies: true,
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
      if (distFt <= effectiveRangeFt && distFt < bestDist) {
        bestDist = distFt;
        targetId = candId;
      }
    }
  }
  if (targetId === undefined) {
    return { ok: false, message: `${label}: No valid living target within ${effectiveRangeFt} ft.` };
  }
  const targetFighter = getComponent(state, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!targetFighter || targetFighter.hp <= 0 || getComponent(state, targetId, ComponentType.Death)) {
    return { ok: false, message: `${label}: Target is no longer living.` };
  }
  if (
    !canAttackHarmTarget(state, actorId, targetId, AttackDeliveryKind.SingleTarget, {
      isOffensive: true,
      skipAllies: false,
      allowSelfHit: false
    })
  ) {
    return { ok: false, message: `${label}: Target cannot be harmed.` };
  }
  return { ok: true, targetId, targetFighter };
}

function resolveMeleeSaveOrEffectTarget(
  state: GameState,
  actorId: EntityId,
  action: Extract<DnD35PoolActionDescriptor, { readonly kind: 'melee_save_or_effect' }>,
  label: string,
  options?: { readonly targetEntityId?: EntityId | undefined }
):
  | { readonly ok: true; readonly targetId: EntityId; readonly targetFighter: FighterComponent }
  | { readonly ok: false; readonly message: string } {
  if (action.requireUnarmed) {
    const actorDag = evaluateDnD35eEntityDAG(state, actorId);
    if (actorDag?.resolvedWeapons.primaryWeapon.isArmed === true) {
      return {
        ok: false,
        message: `${label}: Requires an unarmed strike (primary hand must be unarmed).`
      };
    }
  }
  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, action.rangeFt, [
    'pool_action:melee_save_or_effect',
    ...action.effectTags
  ]);
  let targetId = options?.targetEntityId;
  if (targetId !== undefined && actorPos) {
    const expPos = getComponent(state, targetId, ComponentType.Position) as PositionComponent | undefined;
    if (expPos) {
      const distFt = measureFootprintToFootprintDistanceFt(
        actorPos.x,
        actorPos.y,
        actorPos.footprintWidth ?? 1,
        actorPos.footprintHeight ?? 1,
        expPos.x,
        expPos.y,
        expPos.footprintWidth ?? 1,
        expPos.footprintHeight ?? 1
      );
      if (distFt > effectiveRangeFt) {
        return {
          ok: false,
          message: `${label}: Target is out of melee range (${distFt} ft > ${effectiveRangeFt} ft).`
        };
      }
    }
  }
  if (targetId === undefined && actorPos) {
    let bestDist = Number.POSITIVE_INFINITY;
    for (const candId of state.entities) {
      if (candId === actorId) continue;
      const fighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
      const candPos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
      if (!fighter || fighter.hp <= 0 || getComponent(state, candId, ComponentType.Death) || !candPos) {
        continue;
      }
      if (
        !canAttackHarmTarget(state, actorId, candId, AttackDeliveryKind.SingleTarget, {
          isOffensive: true,
          skipAllies: true,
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
      if (distFt <= effectiveRangeFt && distFt < bestDist) {
        bestDist = distFt;
        targetId = candId;
      }
    }
  }
  if (targetId === undefined) {
    return { ok: false, message: `${label}: No valid living target within ${effectiveRangeFt} ft.` };
  }
  const targetFighter = getComponent(state, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!targetFighter || targetFighter.hp <= 0 || getComponent(state, targetId, ComponentType.Death)) {
    return { ok: false, message: `${label}: Target is no longer living.` };
  }
  if (
    !canAttackHarmTarget(state, actorId, targetId, AttackDeliveryKind.SingleTarget, {
      isOffensive: true,
      skipAllies: false,
      allowSelfHit: false
    })
  ) {
    return { ok: false, message: `${label}: Target cannot be harmed.` };
  }
  return { ok: true, targetId, targetFighter };
}

/**
 * Resolves an actor's effective range in feet for a pool-activated ability after applying
 * conditional `pool_action_range_multiplier` StatModifiers (e.g., Ranged Inspiration `x2`, `B3.11`).
 *
 * @param state Current immutable GameState.
 * @param actorId Actor executing the pool ability.
 * @param baseRangeFt Unmodified pool ability range in feet.
 * @param poolActionEffectTags Semantic effect tags describing the pool ability (`['pool_action:turning']`, `['pool_action:bardic_music']`, etc.).
 * @returns Effective range in feet.
 */
export function resolveEffectivePoolActionRangeFt(
  state: GameState,
  actorId: EntityId,
  baseRangeFt: number,
  poolActionEffectTags: ReadonlyArray<string> = []
): number {
  const dag = evaluateDnD35eEntityDAG(state, actorId);
  const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
  const rangeMods = (dag?.statModifiers ?? dndData.statModifiers ?? []).filter(
    (m) => m.targetStat === 'pool_action_range_multiplier'
  );
  if (rangeMods.length === 0) return baseRangeFt;
  const breakdown = resolveTypedModifiersWithBreakdown(rangeMods, {
    selfTags: dag?.selfTags ?? [],
    effectTags: poolActionEffectTags
  });
  let multiplier = 1;
  for (const mod of breakdown.activeModifiers) {
    if (mod.value > 0) {
      multiplier *= mod.value;
    }
  }
  return Math.max(5, Math.floor(baseRangeFt * multiplier));
}

function getEffectiveActorLevel(dndData: DnD35EntityData): number {
  let total = 0;
  for (const track of dndData.tracks) {
    total += track.levels;
  }
  return Math.max(1, total);
}

/** Default semantic tag predicate matching Undead creatures for turning/rebuking actions. */
const DEFAULT_TURN_UNDEAD_CONDITION = { targetTagsAll: ['type:undead'] } as const;

/** Default summoned base race fallback when animating an unrecognized corpse entry. */
const DEFAULT_ANIMATED_CORPSE_RACE_ID = 'human';

function getEffectiveTurningLevel(
  dndData: DnD35EntityData,
  statModifiers: ReadonlyArray<StatModifier> = [],
  selfTags: ReadonlyArray<string> = [],
  levelSourceId: string = DND35E_SCALING_POOL_KEY.TurnUndeadEffectiveLevel
): number {
  const poolLvl =
    dndData.scalingPools?.[levelSourceId] ??
    dndData.scalingPools?.[DND35E_SCALING_POOL_KEY.TurnUndeadEffectiveLevel] ??
    dndData.scalingPools?.[DND35E_SCALING_POOL_KEY.LegacyTurnUndeadLevel];
  const baseLevel = poolLvl !== undefined && poolLvl > 0 ? poolLvl : getEffectiveActorLevel(dndData);
  const bonus = resolveTypedModifiers(
    statModifiers.filter((m) => m.targetStat === 'effective_turning_level'),
    { selfTags }
  );
  return Math.max(1, baseLevel + bonus);
}

function computeTurnCheckMaxHdDelta(checkTotal: number): number {
  if (checkTotal <= 0) return -TURNING_CHECK_MAX_DELTA;
  const raw = Math.floor((checkTotal - TURNING_CHECK_BASELINE) / TURNING_CHECK_STEP);
  return Math.max(-TURNING_CHECK_MAX_DELTA, Math.min(TURNING_CHECK_MAX_DELTA, raw));
}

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

  // Affect closest eligible targets first (PHB p. 159)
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

    // Rebuking / Commanding Undead (PHB p. 159)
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

/** Optional execution parameters for parameterized pool abilities. */
export interface ResourcePoolExecutionOptions {
  readonly sacrificedSpellSlotLevel?: number | undefined;
  readonly preferredPoolId?: string | undefined;
  readonly forcedSaveRoll?: number | undefined;
  readonly forcedRechargeRoll?: number | undefined;
  readonly forceEntangle?: boolean | undefined;
  readonly targetEntityId?: EntityId | undefined;
  readonly targetPos?: { readonly x: number; readonly y: number } | undefined;
  readonly sacrificeSteps?: number | undefined;
  readonly forcedAttackerRoll?: number | undefined;
  readonly forcedDefenderRoll?: number | undefined;
  readonly formId?: string | undefined;
  readonly unshapeMeldId?: string | undefined;
  readonly shapeMeldId?: string | undefined;
  readonly receptacleId?: string | undefined;
  readonly participantIds?: ReadonlyArray<EntityId> | undefined;
  readonly cooperativeXpContributors?:
    ReadonlyArray<{ readonly entityId: EntityId; readonly xpShare: number }> | undefined;
  readonly advanceTime?: boolean | undefined;
  readonly maneuverId?: string | undefined;
}

function orderPoolIdsWithPreference(matchingSet: ReadonlySet<string>, preferredPoolId?: string): string[] {
  const list = Array.from(matchingSet);
  if (preferredPoolId && list.includes(preferredPoolId)) {
    return [preferredPoolId, ...list.filter((id) => id !== preferredPoolId)];
  }
  return list;
}

interface SacrificeSlotPlan {
  readonly classId: string;
  readonly slotLevel: number;
  readonly updatedBook: DnD35ClassSpellbookState;
}

function planAndConsumeSpellSlotSacrifice(
  state: GameState,
  dndData: DnD35EntityData,
  minSlotLevel: number,
  preferredSlotLevel: number | undefined,
  sysContent: DnD35SystemContent | undefined
): SacrificeSlotPlan | undefined {
  const books = dndData.spellbooksByClass ?? {};
  const candidates: Array<{ classId: string; book: DnD35ClassSpellbookState; level: number; prepIdx?: number }> = [];

  for (const [classId, book] of Object.entries(books)) {
    if (book.castingMode === 'prepared') {
      const slots =
        book.preparedSlots && book.preparedSlots.length > 0
          ? book.preparedSlots
          : reconcilePreparedSlots(
              book,
              computeClassLevelSlotSummaries(book, dndData, dndData.abilityScores, sysContent),
              sysContent?.spells
            );
      slots.forEach((slot, idx) => {
        if (!slot.expended && slot.preparedSpellId !== undefined && slot.spellLevel >= minSlotLevel) {
          if (preferredSlotLevel === undefined || slot.spellLevel === preferredSlotLevel) {
            candidates.push({
              classId,
              book: { ...book, preparedSlots: [...slots] },
              level: slot.spellLevel,
              prepIdx: idx
            });
          }
        }
      });
    } else {
      const usedMap = book.spontaneousSlotsUsedByLevel ?? {};
      for (const [lvlStr, maxSlots] of Object.entries(book.spellsPerDay)) {
        const lvl = Number(lvlStr);
        if (Number.isNaN(lvl) || lvl < minSlotLevel) continue;
        if (preferredSlotLevel !== undefined && lvl !== preferredSlotLevel) continue;
        const used = usedMap[lvlStr] ?? 0;
        if (used < maxSlots) {
          candidates.push({ classId, book, level: lvl });
        }
      }
    }
  }

  if (candidates.length === 0) return undefined;
  candidates.sort((a, b) => a.level - b.level);
  const picked = candidates[0]!;
  if (picked.book.castingMode === 'prepared' && picked.prepIdx !== undefined) {
    const nextSlots = [...(picked.book.preparedSlots ?? [])];
    nextSlots[picked.prepIdx] = {
      ...nextSlots[picked.prepIdx]!,
      expended: true,
      castTimestampTurn: state.globalTurn
    };
    const nextIds = nextSlots
      .filter((s) => s.preparedSpellId !== undefined && !s.expended)
      .map((s) => s.preparedSpellId!);
    return {
      classId: picked.classId,
      slotLevel: picked.level,
      updatedBook: { ...picked.book, preparedSlots: nextSlots, preparedSpellIds: nextIds }
    };
  }

  const nextUsed = { ...(picked.book.spontaneousSlotsUsedByLevel ?? {}) };
  nextUsed[String(picked.level)] = (nextUsed[String(picked.level)] ?? 0) + 1;
  return {
    classId: picked.classId,
    slotLevel: picked.level,
    updatedBook: { ...picked.book, spontaneousSlotsUsedByLevel: nextUsed }
  };
}

function resolveBonusTypeByAlignment(
  alignment: string | undefined,
  map: { readonly evil: BonusType; readonly other: BonusType } | undefined,
  fallback: BonusType
): BonusType {
  if (!map) return fallback;
  const isEvil = (alignment ?? '').trim().toUpperCase().endsWith('E');
  return isEvil ? map.evil : map.other;
}

function resolvePoolRecipientTarget(
  state: GameState,
  actorId: EntityId,
  targetMode: 'self' | 'chosen_ally' | 'self_or_chosen_ally',
  rangeFt: number,
  explicitTargetId?: EntityId,
  options?: { readonly allowDyingAlly?: boolean | undefined }
): { readonly valid: boolean; readonly recipientId?: EntityId; readonly reason?: string } {
  if (targetMode === 'self') {
    if (explicitTargetId !== undefined && explicitTargetId !== actorId) {
      return { valid: false, reason: 'This ability can only target yourself.' };
    }
    return { valid: true, recipientId: actorId };
  }

  if (targetMode === 'chosen_ally') {
    if (explicitTargetId === undefined) {
      return { valid: false, reason: 'Requires an explicit ally target.' };
    }
    if (explicitTargetId === actorId) {
      return { valid: false, reason: 'Must target an ally rather than yourself.' };
    }
  }

  const candidateId = explicitTargetId ?? actorId;
  if (candidateId === actorId) {
    return { valid: true, recipientId: actorId };
  }

  const fighter = getComponent(state, candidateId, ComponentType.Fighter) as FighterComponent | undefined;
  const isDead =
    getComponent(state, candidateId, ComponentType.Death) !== undefined || fighter?.vitalityState === 'dead';
  if (!fighter || isDead || (options?.allowDyingAlly !== true && fighter.hp <= 0)) {
    return { valid: false, reason: 'Selected target is not alive.' };
  }
  if (isHostile(state, actorId, candidateId)) {
    return { valid: false, reason: 'Cannot target a hostile creature with this ability.' };
  }

  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  const candPos = getComponent(state, candidateId, ComponentType.Position) as PositionComponent | undefined;
  if (actorPos && candPos) {
    const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, rangeFt, ['pool_action:ally_target']);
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
    if (distFt > effectiveRangeFt) {
      return { valid: false, reason: `Target is outside ${effectiveRangeFt} ft range.` };
    }
  }

  return { valid: true, recipientId: candidateId };
}

function findReservePoolTarget(
  state: GameState,
  actorId: EntityId,
  rangeFt: number,
  targetCondition: Extract<DnD35PoolActionDescriptor, { kind: 'reserve_save_or_condition' }>['targetCondition'],
  actorSelfTags: ReadonlyArray<string> | undefined,
  explicitTargetId?: EntityId
): EntityId | undefined {
  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  const isWallAt = (x: number, y: number): boolean => {
    if (!isInMapBounds(state.map, x, y)) return true;
    const def = getTileDefAt(state, x, y);
    return def === undefined || !def.transparent;
  };

  const evaluateCandidate = (candId: EntityId): { readonly eligible: boolean; readonly distFt: number } => {
    if (candId === actorId) return { eligible: false, distFt: Number.POSITIVE_INFINITY };
    const fighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
    const candPos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
    if (!fighter || fighter.hp <= 0 || getComponent(state, candId, ComponentType.Death) || !candPos) {
      return { eligible: false, distFt: Number.POSITIVE_INFINITY };
    }
    if (
      !canAttackHarmTarget(state, actorId, candId, AttackDeliveryKind.SingleTarget, {
        isOffensive: true,
        skipAllies: true,
        allowSelfHit: false
      })
    ) {
      return { eligible: false, distFt: Number.POSITIVE_INFINITY };
    }
    let distFt = 0;
    if (actorPos) {
      distFt = measureFootprintToFootprintDistanceFt(
        actorPos.x,
        actorPos.y,
        actorPos.footprintWidth ?? 1,
        actorPos.footprintHeight ?? 1,
        candPos.x,
        candPos.y,
        candPos.footprintWidth ?? 1,
        candPos.footprintHeight ?? 1
      );
      if (distFt > rangeFt) return { eligible: false, distFt };
      if (evaluateSpatialCoverInState(state, actorPos, candPos, { isWallAt }).blocksLineOfEffect) {
        return { eligible: false, distFt };
      }
    }
    if (targetCondition) {
      const targetDag = evaluateDnD35eEntityDAG(state, candId);
      const targetSelfTags = targetDag?.selfTags ?? [];
      if (!matchesEntityTagCondition(targetCondition, targetSelfTags, undefined, actorSelfTags)) {
        return { eligible: false, distFt };
      }
    }
    return { eligible: true, distFt };
  };

  if (explicitTargetId !== undefined) {
    return evaluateCandidate(explicitTargetId).eligible ? explicitTargetId : undefined;
  }

  let bestId: EntityId | undefined;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const candId of state.entities) {
    const check = evaluateCandidate(candId);
    if (!check.eligible) continue;
    if (check.distFt < bestDist || (check.distFt === bestDist && (bestId === undefined || candId < bestId))) {
      bestDist = check.distFt;
      bestId = candId;
    }
  }
  return bestId;
}

function executeDeclarativePoolAction(
  state: GameState,
  actorId: EntityId,
  poolId: string,
  label: string,
  action: DnD35PoolActionDescriptor,
  owningClassId: string | undefined,
  sacrificePlan: SacrificeSlotPlan | undefined,
  options?: ResourcePoolExecutionOptions,
  poolTags: ReadonlyArray<string> = [],
  consumedChargeAmount?: number | undefined
): GameState {
  const dag = evaluateDnD35eEntityDAG(state, actorId);
  const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;

  switch (action.kind) {
    case 'turn_or_rebuke_undead':
      return resolveTurnUndeadPool(state, actorId, label, action);

    case 'aoe_damage_burst': {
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
      const rolledDmg = evaluateDiceExpression(`${burstLevel}${action.damageDiePerLevel}`).total;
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
        `${label}: Releases ${burstLevel}${action.damageDiePerLevel} ${action.damageType} burst (${rolledDmg} raw, DC ${saveDc} ${action.saveType.toUpperCase()}) within ${effectiveRangeFt} ft.`,
        MessageLogCategory.CombatHit
      );
      if (!actorPos) return nextState;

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
          const existingDmg = getComponent(nextState, candId, ComponentType.Damage) as DamageComponent | undefined;
          nextState = addComponent(nextState, candId, {
            type: ComponentType.Damage,
            instances: [
              ...(existingDmg?.instances ?? []),
              { amount: dmg, sourceEntityId: actorId, tags: damageBypassTags }
            ]
          });
        }
      }

      if (hits === 0) {
        return addMessage(
          nextState,
          `${label}: No valid targets in ${effectiveRangeFt} ft.`,
          MessageLogCategory.System
        );
      }
      return processDnD35eDamage(nextState);
    }

    case 'aoe_ally_buff': {
      let nextState = state;
      const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
      const isBardic = action.effectTags.includes('bardic_music') || action.performanceTag === 'bardic_music';
      const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, action.rangeFt, [
        'pool_action:aoe_ally_buff',
        ...action.effectTags,
        ...(isBardic ? ['pool_action:bardic_music'] : [])
      ]);

      const actorSuppressed = dndData.suppressedBundleIds ?? [];
      const eligibilityOverrides: DnD35PerformanceEligibilityOverride[] = [];
      const durationModifiers: DnD35PerformanceDurationModifier[] = [];
      if (sysContent) {
        for (const rawFeatId of dndData.feats ?? []) {
          const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
          if (actorSuppressed.includes(rawFeatId) || actorSuppressed.includes(baseFeatId)) continue;
          const fDef = sysContent.feats[rawFeatId] ?? sysContent.feats[baseFeatId];
          if (!fDef) continue;
          if (fDef.invariantProfile && actorSuppressed.includes(fDef.invariantProfile.trackId)) continue;
          eligibilityOverrides.push(
            ...(fDef.performanceEligibilityOverrides ?? []),
            ...(fDef.effectBundle?.performanceEligibilityOverrides ?? [])
          );
          durationModifiers.push(
            ...(fDef.performanceDurationModifiers ?? []),
            ...(fDef.effectBundle?.performanceDurationModifiers ?? [])
          );
        }
        for (const domId of dndData.domains ?? []) {
          if ((dndData.tradedDomainPowers ?? []).includes(domId) || actorSuppressed.includes(domId)) continue;
          const domDef = sysContent.domains[domId];
          if (domDef?.grantedPowerBundle && !actorSuppressed.includes(domDef.grantedPowerBundle.bundleId)) {
            eligibilityOverrides.push(...(domDef.grantedPowerBundle.performanceEligibilityOverrides ?? []));
            durationModifiers.push(...(domDef.grantedPowerBundle.performanceDurationModifiers ?? []));
          }
        }
      }

      const sourcePath = `pool:${poolId}/${action.statusId}`;
      const rawStatusMods: ReadonlyArray<StatModifier> = action.modifiers.map((m) => ({
        targetStat: m.target,
        value: m.value,
        ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
        ...(m.capByActorMetric !== undefined ? { capByActorMetric: m.capByActorMetric } : {}),
        ...(m.sameSourceStackKey !== undefined ? { sameSourceStackKey: m.sameSourceStackKey } : {}),
        ...(m.stackWithSameTypeGroup !== undefined ? { stackWithSameTypeGroup: m.stackWithSameTypeGroup } : {}),
        bonusType: resolveBonusTypeByAlignment(dndData.alignment, m.bonusTypeByAlignment, m.type),
        sourceId: `${poolId}:${m.id}`,
        sourcePath: `${sourcePath}/${m.id}`,
        origin: 'su',
        ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
        ...(m.condition !== undefined ? { condition: m.condition } : {})
      }));
      const statusMods = resolveDynamicModifierValues(rawStatusMods, dndData, sysContent).map(
        ({ valueFormula: _resolvedFormula, ...staticMod }): StatModifier => staticMod
      );

      let saveReplacementRoll: number | undefined;
      if (action.saveReplacementSkillId !== undefined) {
        const repCheck = resolveActorSkillCheckWithReactions(
          nextState,
          actorId,
          action.saveReplacementSkillId,
          0,
          'roll',
          undefined,
          options?.forcedAttackerRoll
        );
        nextState = repCheck.state;
        saveReplacementRoll = repCheck.check.totalRoll;
      }

      let maxTargetsLimit: number | undefined;
      if (action.maxTargetsFormula !== undefined) {
        const resolvedCap =
          resolveDynamicModifierValues(
            [
              {
                targetStat: 'attack',
                value: 1,
                valueFormula: action.maxTargetsFormula,
                bonusType: 'untyped',
                sourceId: `${poolId}:max_targets`,
                sourcePath: `${sourcePath}/max_targets`,
                origin: 'su'
              }
            ],
            dndData,
            sysContent
          )[0]?.value ?? 1;
        maxTargetsLimit = Math.max(1, resolvedCap);
      }

      const eligibleCandidates: Array<{
        readonly candId: EntityId;
        readonly distFt: number;
        readonly candDag: ReturnType<typeof evaluateDnD35eEntityDAG>;
        readonly candSelfTags: ReadonlyArray<string>;
      }> = [];

      for (const candId of nextState.entities) {
        const fighter = getComponent(nextState, candId, ComponentType.Fighter) as FighterComponent | undefined;
        const candPos = getComponent(nextState, candId, ComponentType.Position) as PositionComponent | undefined;
        if (!fighter || fighter.hp <= 0 || !candPos) continue;
        if (candId !== actorId && isHostile(nextState, actorId, candId)) continue;
        if (candId === actorId && !action.includeSelf) continue;

        let distFt = 0;
        if (actorPos && candId !== actorId) {
          distFt = measureFootprintToFootprintDistanceFt(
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
        }

        const candDag = evaluateDnD35eEntityDAG(nextState, candId);
        const candDnd = candDag?.dndData ?? getDnD35EntityData(nextState, candId);
        const candSelfTags =
          candDag?.selfTags ??
          projectDnD35ActorSemanticTags(
            candDnd,
            [],
            undefined,
            sysContent?.classes,
            sysContent?.skills,
            sysContent?.domains,
            sysContent?.feats,
            sysContent?.conditionEffects
          );

        if (
          action.targetCondition &&
          !matchesEntityTagCondition(action.targetCondition, candSelfTags, action.effectTags, dag?.selfTags)
        ) {
          continue;
        }

        const isMindImmune =
          action.isMindAffecting &&
          hasActorImmunity(candDnd.immunities, candSelfTags, DND35E_IMMUNITY_KEY.MindAffecting);
        if (isMindImmune) {
          const bypassed = eligibilityOverrides.some(
            (ov) =>
              ov.bypassMindAffectingImmunity &&
              (!ov.performanceTag || ov.performanceTag === action.performanceTag) &&
              (ov.allowTargetTagsAny.length === 0 || ov.allowTargetTagsAny.some((t) => candSelfTags.includes(t)))
          );
          if (!bypassed) continue;
        }

        eligibleCandidates.push({ candId, distFt, candDag, candSelfTags });
      }

      if (maxTargetsLimit !== undefined && eligibleCandidates.length > maxTargetsLimit) {
        eligibleCandidates.sort((a, b) => {
          if (options?.targetEntityId !== undefined) {
            if (a.candId === options.targetEntityId && b.candId !== options.targetEntityId) return -1;
            if (b.candId === options.targetEntityId && a.candId !== options.targetEntityId) return 1;
          }
          if (a.candId === actorId && b.candId !== actorId) return -1;
          if (b.candId === actorId && a.candId !== actorId) return 1;
          return a.distFt - b.distFt;
        });
      }
      const selectedCandidates =
        maxTargetsLimit !== undefined ? eligibleCandidates.slice(0, maxTargetsLimit) : eligibleCandidates;

      let affected = 0;
      for (const { candId, candDag, candSelfTags } of selectedCandidates) {
        let effectiveDuration = action.durationRounds;
        for (const durMod of durationModifiers) {
          if (durMod.performanceTag && durMod.performanceTag !== action.performanceTag) continue;
          if (durMod.targetTagsAny.length > 0 && !durMod.targetTagsAny.some((t) => candSelfTags.includes(t))) {
            continue;
          }
          effectiveDuration = Math.max(
            durMod.minDurationRounds,
            Math.floor(effectiveDuration * durMod.durationMultiplier) + durMod.bonusRounds
          );
        }

        const targetStatusMods: StatModifier[] = [...statusMods];
        if (action.bonusHpDicePerTarget !== undefined) {
          const rolledHp = evaluateDiceExpression(action.bonusHpDicePerTarget).total;
          const conModBonus =
            (action.bonusHpConMultiplier ?? 0) * (candDag?.dagResult.effectiveAbilityModifiers.con ?? 0);
          const bonusHpValue = Math.max(1, rolledHp + conModBonus);
          targetStatusMods.push({
            targetStat: 'max_hp',
            value: bonusHpValue,
            bonusType: 'untyped',
            sourceId: `${poolId}:bonus_hp`,
            sourcePath: `${sourcePath}/bonus_hp`,
            origin: 'su'
          });
        }

        const preEffectiveMaxHp = candDag?.dagResult.maxHp;
        const rawCandDnd = getDnD35EntityData(nextState, candId);
        const cleanedMods = revokeModifiersByPathPrefix(rawCandDnd.statModifiers ?? [], sourcePath);
        nextState = setDnD35EntityData(nextState, candId, {
          ...rawCandDnd,
          statModifiers: [...cleanedMods, ...targetStatusMods]
        });
        nextState = applyStatusEffect(nextState, candId, action.statusId, effectiveDuration, actorId, undefined, {
          displayName: label,
          sourcePath,
          replaceExisting: true,
          polarity: 'buff',
          ...(saveReplacementRoll !== undefined ? { saveReplacementRoll } : {}),
          ...(action.saveReplacementEffectTagsAny !== undefined
            ? { saveReplacementEffectTagsAny: action.saveReplacementEffectTagsAny }
            : {})
        });
        if (
          targetStatusMods.some(
            (m) => m.targetStat === 'con' || m.targetStat === 'ability:con' || m.targetStat === 'max_hp'
          )
        ) {
          nextState =
            preEffectiveMaxHp !== undefined
              ? syncActorHpForEffectiveMaxHpDelta(nextState, candId, preEffectiveMaxHp)
              : syncDnD35eVitalityAfterHpChange(nextState, candId);
        }
        affected += 1;
      }
      if (action.extraSelfStatusesByTag) {
        const actorSelfTags =
          dag?.selfTags ??
          projectDnD35ActorSemanticTags(
            dndData,
            [],
            undefined,
            sysContent?.classes,
            sysContent?.skills,
            sysContent?.domains,
            sysContent?.feats,
            sysContent?.conditionEffects
          );
        let selfExtraDuration = action.durationRounds;
        for (const durMod of durationModifiers) {
          if (durMod.performanceTag && durMod.performanceTag !== action.performanceTag) continue;
          if (durMod.targetTagsAny.length > 0 && !durMod.targetTagsAny.some((t) => actorSelfTags.includes(t))) {
            continue;
          }
          selfExtraDuration = Math.max(
            durMod.minDurationRounds,
            Math.floor(selfExtraDuration * durMod.durationMultiplier) + durMod.bonusRounds
          );
        }
        for (const [requiredTag, extraStatusId] of Object.entries(action.extraSelfStatusesByTag)) {
          if (actorSelfTags.includes(requiredTag)) {
            nextState = applyStatusEffect(nextState, actorId, extraStatusId, selfExtraDuration, actorId, undefined, {
              displayName: label,
              sourcePath: `${sourcePath}/${extraStatusId}`,
              replaceExisting: true,
              polarity: 'buff'
            });
          }
        }
      }
      return addMessage(
        nextState,
        `${label} inspires ${affected} ally(ies) within ${effectiveRangeFt} ft.`,
        MessageLogCategory.System
      );
    }

    case 'self_heal': {
      const targetRes = resolvePoolRecipientTarget(
        state,
        actorId,
        action.targetMode,
        action.rangeFt,
        options?.targetEntityId,
        { allowDyingAlly: true }
      );
      const recipientId = targetRes.recipientId ?? actorId;
      const fighter = getComponent(state, recipientId, ComponentType.Fighter) as FighterComponent | undefined;
      if (!fighter) return state;
      let amount = 1;
      if (action.consumeActualHealedAmount === true && consumedChargeAmount !== undefined) {
        amount = Math.max(1, consumedChargeAmount);
      } else if (action.healFormula === 'character_level') {
        amount = getEffectiveActorLevel(dndData);
      } else if (action.healFormula === 'class_level') {
        amount = owningClassId
          ? Math.max(1, dndData.tracks.find((t) => t.trackId === owningClassId)?.levels ?? 1)
          : getEffectiveActorLevel(dndData);
      } else if (action.healFormula === 'ability_modifier_min_one') {
        const abId: AbilityId = action.abilityId ?? 'con';
        const abMod = dag?.dagResult.effectiveAbilityModifiers[abId] ?? 0;
        amount = Math.max(1, abMod);
      } else {
        const abId: AbilityId = action.abilityId ?? 'cha';
        const abMod = Math.max(1, dag?.dagResult.effectiveAbilityModifiers[abId] ?? 1);
        amount = Math.max(1, getEffectiveActorLevel(dndData) * abMod);
      }
      const healRes = applyDnD35eHealingToActor(state, recipientId, amount, { sourceKind: action.healingSourceKind });
      const nextFighter = getComponent(healRes.state, recipientId, ComponentType.Fighter) as
        FighterComponent | undefined;
      const recName = resolveEntityDisplayName(healRes.state, recipientId, 'Recipient');
      const targetLabel = recipientId === actorId ? '' : ` on ${recName}`;
      return addMessage(
        healRes.state,
        `${label}${targetLabel} restores ${healRes.hpRestored} HP${healRes.bufferReduced > 0 ? ` and reduces delayed damage by ${healRes.bufferReduced}` : ''} (${nextFighter?.hp ?? fighter.hp}/${fighter.maxHp}).`,
        MessageLogCategory.System
      );
    }

    case 'arm_smite': {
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
      return addMessage(
        addFloatingText(nextState, actorId, action.smiteProfile.name.toUpperCase(), '#ffd166'),
        `${label}: Next melee attack will be a ${action.smiteProfile.name}.`,
        MessageLogCategory.System
      );
    }

    case 'spell_slot_sacrifice_buff': {
      const plan = sacrificePlan;
      if (!plan) {
        return addMessage(state, `${label}: No spell slot available to sacrifice.`, MessageLogCategory.System);
      }
      const durationClassId = action.durationSourceId ?? owningClassId;
      const durationRounds =
        action.durationSource === 'class_level' && durationClassId
          ? Math.max(1, dndData.tracks.find((t) => t.trackId === durationClassId)?.levels ?? 1)
          : (action.fixedDurationRounds ?? 1);
      const magnitude = plan.slotLevel + action.valueBaseOffset;
      const sourcePath = `pool:${poolId}/${action.statusId}`;

      const rawDnd = getDnD35EntityData(state, actorId);
      const nextBooks = { ...(rawDnd.spellbooksByClass ?? {}), [plan.classId]: plan.updatedBook };
      let nextMods = revokeModifiersByPathPrefix(rawDnd.statModifiers ?? [], sourcePath);
      let nextTempDr: ReadonlyArray<TemporaryDamageReductionEntry> = (rawDnd.temporaryDamageReductions ?? []).filter(
        (d) => d.sourcePath !== sourcePath
      );

      if (action.effectKind === 'damage_reduction') {
        nextTempDr = [
          ...nextTempDr,
          {
            sourcePath,
            amount: magnitude,
            bypassTags: action.drBypassTags
          }
        ];
      } else {
        nextMods = [
          ...nextMods,
          {
            targetStat: 'strike_damage',
            value: magnitude,
            bonusType: action.bonusType,
            sourceId: `${poolId}:${action.statusId}`,
            sourcePath,
            origin: 'sp',
            condition: {
              effectTagsAny: [
                'attack_source:manufactured_primary',
                'attack_source:manufactured_offhand',
                'attack_source:natural_primary',
                'attack_source:natural_secondary'
              ]
            }
          }
        ];
      }

      let nextState = setDnD35EntityData(state, actorId, {
        ...rawDnd,
        spellbooksByClass: nextBooks,
        statModifiers: nextMods,
        ...(nextTempDr.length > 0 ? { temporaryDamageReductions: nextTempDr } : {})
      });
      nextState = applyStatusEffect(nextState, actorId, action.statusId, durationRounds, actorId, undefined, {
        displayName: label,
        sourcePath,
        replaceExisting: true,
        polarity: 'buff'
      });
      return addMessage(
        nextState,
        `${label}: Sacrificed level ${plan.slotLevel} slot for ${action.effectKind === 'damage_reduction' ? `DR ${magnitude}/${action.drBypassTags.join(', ')}` : `+${magnitude} melee damage`} (${durationRounds} rounds).`,
        MessageLogCategory.System
      );
    }

    case 'modal_allocation_buff': {
      const sourcePath = `pool:${poolId}/${action.statusId}`;
      const rawDnd = getDnD35EntityData(state, actorId);
      const cleanedMods = revokeModifiersByPathPrefix(rawDnd.statModifiers ?? [], sourcePath);
      const bonusType = resolveBonusTypeByAlignment(rawDnd.alignment, action.bonusTypeByAlignment, 'sacred');

      const generatedMods: StatModifier[] = action.modes.map((mode) => ({
        targetStat: mode.targetStat as StatModifier['targetStat'],
        value: 0,
        valueFormula: {
          kind: 'level_matrix',
          source: 'character_level',
          valuesByLevel: action.valuesByCharacterLevel
        },
        bonusType,
        sourceId: `${poolId}:${mode.modeId}`,
        sourcePath: `${sourcePath}/${mode.modeId}`,
        origin: 'su',
        condition: {
          selfTagsAll: [`status:${action.statusId}`, `stance:${action.toggleGroup}:${mode.modeId}`]
        }
      }));

      let nextState = setDnD35EntityData(state, actorId, {
        ...rawDnd,
        statModifiers: [...cleanedMods, ...generatedMods]
      });

      const doctrine = getComponent(nextState, actorId, ComponentType.TacticalDoctrine) as
        TacticalDoctrineComponent | undefined;
      if (!doctrine?.activeStanceGroups?.[action.toggleGroup]) {
        nextState = addComponent(nextState, actorId, {
          type: ComponentType.TacticalDoctrine,
          powerAttackAmount: doctrine?.powerAttackAmount ?? 0,
          combatExpertiseAmount: doctrine?.combatExpertiseAmount ?? 0,
          fightingDefensively: doctrine?.fightingDefensively ?? false,
          totalDefense: doctrine?.totalDefense ?? false,
          gripMode: doctrine?.gripMode ?? 'one_handed',
          ...(doctrine ?? {}),
          activeStanceGroups: {
            ...(doctrine?.activeStanceGroups ?? {}),
            [action.toggleGroup]: action.defaultModeId
          }
        });
      }

      nextState = applyStatusEffect(nextState, actorId, action.statusId, action.durationRounds, actorId, undefined, {
        displayName: label,
        sourcePath,
        replaceExisting: true,
        polarity: 'buff'
      });
      return addMessage(
        addFloatingText(nextState, actorId, label.toUpperCase(), '#ffd166'),
        `Activated ${label} for ${action.durationRounds} rounds.`,
        MessageLogCategory.System
      );
    }

    case 'status_buff': {
      const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
      const recipientId =
        resolvePoolRecipientTarget(state, actorId, action.targetMode, action.rangeFt, options?.targetEntityId)
          .recipientId ?? actorId;
      const recRawDnd = getDnD35EntityData(state, recipientId);
      const sourcePath = `pool:${poolId}/${action.statusId}`;
      if (action.toggleOffIfActive === true) {
        const existingStatuses = getComponent(state, recipientId, ComponentType.StatusEffects) as
          StatusEffectsComponent | undefined;
        if (existingStatuses?.activeEffects.some((e) => e.effectId === action.statusId)) {
          const preToggleMaxHp = evaluateDnD35eEntityDAG(state, recipientId)?.dagResult.maxHp;
          const remaining = existingStatuses.activeEffects.filter((e) => e.effectId !== action.statusId);
          let toggledState =
            remaining.length === 0
              ? removeComponent(state, recipientId, ComponentType.StatusEffects)
              : addComponent(state, recipientId, { ...existingStatuses, activeEffects: remaining });
          const cleaned = revokeModifiersByPathPrefix(recRawDnd.statModifiers ?? [], sourcePath);
          if (cleaned.length !== (recRawDnd.statModifiers ?? []).length) {
            toggledState = setDnD35EntityData(toggledState, recipientId, { ...recRawDnd, statModifiers: cleaned });
            if (preToggleMaxHp !== undefined) {
              toggledState = syncActorHpForEffectiveMaxHpDelta(toggledState, recipientId, preToggleMaxHp);
            }
          }
          return addMessage(toggledState, `Deactivated ${label}.`, MessageLogCategory.System);
        }
      }
      let reserveRangeNote = '';
      if (action.requiredReserveFormula !== undefined) {
        const reserveLevel =
          resolveDynamicModifierValues(
            [
              {
                targetStat: 'attack',
                value: 0,
                valueFormula: action.requiredReserveFormula,
                bonusType: 'untyped',
                sourceId: poolId,
                sourcePath: `pool:${poolId}`,
                origin: 'su'
              }
            ],
            dndData,
            sysContent
          )[0]?.value ?? 0;
        const minLvl = action.minSpellLevel ?? 1;
        if (reserveLevel < minLvl) {
          return addMessage(
            state,
            `${label}: Requires an available spell level of ${minLvl}+ in reserve.`,
            MessageLogCategory.System
          );
        }
        if (action.rangeFtPerReserveLevel !== undefined) {
          reserveRangeNote = `, ${reserveLevel * action.rangeFtPerReserveLevel} ft range`;
        }
      }
      const preBuffMaxHp = evaluateDnD35eEntityDAG(state, recipientId)?.dagResult.maxHp;
      const cleanedMods = revokeModifiersByPathPrefix(recRawDnd.statModifiers ?? [], sourcePath);
      const abDurMod =
        action.abilityDurationStat !== undefined
          ? (dag?.dagResult.effectiveAbilityModifiers[action.abilityDurationStat] ?? 0)
          : 0;
      let effectiveDuration =
        action.abilityDurationStat !== undefined
          ? Math.max(action.minDurationRounds ?? 1, action.durationRounds + abDurMod)
          : action.durationRounds;

      const rawBuffMods: ReadonlyArray<StatModifier> = action.modifiers.map((m) => ({
        targetStat: m.target,
        value: m.value,
        ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
        ...(m.capByActorMetric !== undefined ? { capByActorMetric: m.capByActorMetric } : {}),
        ...(m.sameSourceStackKey !== undefined ? { sameSourceStackKey: m.sameSourceStackKey } : {}),
        ...(m.stackWithSameTypeGroup !== undefined ? { stackWithSameTypeGroup: m.stackWithSameTypeGroup } : {}),
        bonusType: resolveBonusTypeByAlignment(
          dndData.alignment,
          m.bonusTypeByAlignment ?? action.bonusTypeByAlignment,
          m.type
        ),
        sourceId: `${poolId}:${m.id}`,
        sourcePath: `${sourcePath}/${m.id}`,
        origin: 'su',
        ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
        ...(m.condition !== undefined ? { condition: m.condition } : {})
      }));
      const buffMods = resolveDynamicModifierValues(rawBuffMods, dndData, sysContent, {
        ...(dag?.ruleOverrides !== undefined ? { ruleOverrides: dag.ruleOverrides } : {})
      }).map(({ valueFormula: _resolvedFormula, ...staticMod }): StatModifier => staticMod);
      let nextState =
        buffMods.length > 0 || cleanedMods.length !== (recRawDnd.statModifiers ?? []).length
          ? setDnD35EntityData(state, recipientId, { ...recRawDnd, statModifiers: [...cleanedMods, ...buffMods] })
          : state;
      nextState = applyStatusEffect(nextState, recipientId, action.statusId, effectiveDuration, actorId, undefined, {
        displayName: label,
        sourcePath,
        replaceExisting: true,
        polarity: 'buff',
        ...(action.isPermanent === true ? { isPermanent: true } : {}),
        ...(action.grantedTags.length > 0 ? { grantedTags: action.grantedTags } : {}),
        ...(action.onExpireConditionId !== undefined ? { onExpireConditionId: action.onExpireConditionId } : {}),
        ...(action.onExpireDurationRounds !== undefined
          ? { onExpireDurationRounds: action.onExpireDurationRounds }
          : {}),
        ...(action.onExpireSuppressedByTags !== undefined
          ? { onExpireSuppressedByTags: action.onExpireSuppressedByTags }
          : {})
      });
      if (action.includeGrantedAbilityModInDuration === true && action.abilityDurationStat !== undefined) {
        const postDag = evaluateDnD35eEntityDAG(nextState, recipientId);
        const postAbMod = postDag?.dagResult.effectiveAbilityModifiers[action.abilityDurationStat] ?? abDurMod;
        const postDuration = Math.max(action.minDurationRounds ?? 1, action.durationRounds + postAbMod);
        if (postDuration !== effectiveDuration) {
          effectiveDuration = postDuration;
          const postStatuses = getComponent(nextState, recipientId, ComponentType.StatusEffects) as
            StatusEffectsComponent | undefined;
          if (postStatuses) {
            nextState = addComponent(nextState, recipientId, {
              ...postStatuses,
              activeEffects: postStatuses.activeEffects.map((e) =>
                e.effectId === action.statusId ? { ...e, duration: postDuration } : e
              )
            });
          }
        }
      }
      if (buffMods.some((m) => m.targetStat === 'con' || m.targetStat === 'ability:con' || m.targetStat === 'max_hp')) {
        nextState =
          preBuffMaxHp !== undefined
            ? syncActorHpForEffectiveMaxHpDelta(nextState, recipientId, preBuffMaxHp)
            : syncDnD35eVitalityAfterHpChange(nextState, recipientId);
      }
      const recName = resolveEntityDisplayName(nextState, recipientId, 'Recipient');
      return addMessage(
        nextState,
        recipientId === actorId
          ? `Activated ${label} (${effectiveDuration} rounds${reserveRangeNote}).`
          : `Activated ${label} on ${recName} (${effectiveDuration} rounds${reserveRangeNote}).`,
        MessageLogCategory.System
      );
    }

    case 'shed_negative_level_will': {
      const currentNeg = dndData.negativeLevels ?? 0;
      if (currentNeg <= 0) {
        return addMessage(state, `${label}: You have no negative levels to shed.`, MessageLogCategory.System);
      }
      const willBonus = dag?.dagResult.saves.will ?? 0;
      const saveRes = resolveActorSavingThrow({
        state,
        entityId: actorId,
        saveType: 'will',
        saveModifier: willBonus,
        dc: action.defaultDc,
        ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
      });
      const saveRoll = { total: saveRes.total };
      const saved = saveRes.success;
      if (!saved) {
        return addMessage(
          saveRes.state,
          `${label}: Will save ${saveRoll.total} vs DC ${action.defaultDc} failed; negative levels remain (${currentNeg}).`,
          MessageLogCategory.System
        );
      }
      const nextState = applyNegativeLevelsToActor(saveRes.state, actorId, currentNeg - 1);
      return addMessage(
        addFloatingText(nextState, actorId, '-1 NEG LVL', '#2ecc71'),
        `${label}: Will save ${saveRoll.total} vs DC ${action.defaultDc} succeeded — shed 1 negative level (${currentNeg - 1} remaining)!`,
        MessageLogCategory.System
      );
    }

    case 'aoe_remove_negative_levels_turning': {
      const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, action.rangeFt, [
        'pool_action:turning'
      ]);
      const chaMod = dag?.dagResult.effectiveAbilityModifiers.cha ?? 0;
      const turningLevel = getEffectiveTurningLevel(
        dndData,
        dag?.statModifiers ?? dndData.statModifiers ?? [],
        dag?.selfTags ?? []
      );
      const checkRoll =
        options?.forcedSaveRoll !== undefined
          ? {
              total: options.forcedSaveRoll + chaMod,
              isAutoSuccess: false,
              isAutoFailure: false
            }
          : rollD20('ability_check', chaMod);
      let remainingClearBudget = Math.max(1, turningLevel + computeTurnCheckMaxHdDelta(checkRoll.total));
      let totalCleared = 0;
      let nextState = state;

      for (const candId of nextState.entities) {
        if (remainingClearBudget <= 0) break;
        const fighter = getComponent(nextState, candId, ComponentType.Fighter) as FighterComponent | undefined;
        const candPos = getComponent(nextState, candId, ComponentType.Position) as PositionComponent | undefined;
        if (!fighter || fighter.hp <= 0 || !candPos) continue;
        if (candId !== actorId && isHostile(nextState, actorId, candId)) continue;
        if (actorPos && candId !== actorId) {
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
        }
        const candDnd = getDnD35EntityData(nextState, candId);
        const candNeg = candDnd.negativeLevels ?? 0;
        if (candNeg <= 0) continue;
        const clearHere = Math.min(candNeg, remainingClearBudget);
        nextState = applyNegativeLevelsToActor(nextState, candId, candNeg - clearHere);
        remainingClearBudget -= clearHere;
        totalCleared += clearHere;
      }

      return addMessage(
        nextState,
        `${label}: Turning check ${checkRoll.total} clears ${totalCleared} negative level(s) within ${effectiveRangeFt} ft.`,
        MessageLogCategory.System
      );
    }

    case 'roll_reroll':
    case 'immediate_self_status':
    case 'immediate_evade_teleport':
      return addMessage(
        state,
        `${label} triggers through its roll or immediate reaction handler.`,
        MessageLogCategory.System
      );

    case 'arm_declared_roll_bonus': {
      const targetRes = resolvePoolRecipientTarget(
        state,
        actorId,
        action.targetMode,
        action.rangeFt,
        options?.targetEntityId
      );
      if (!targetRes.valid || targetRes.recipientId === undefined) {
        return addMessage(
          state,
          `${label}: ${targetRes.reason ?? 'No valid ally target in range.'}`,
          MessageLogCategory.System
        );
      }
      return armDeclaredRollBonusStatus({
        state,
        sourceEntityId: actorId,
        targetEntityId: targetRes.recipientId,
        poolId,
        label,
        action
      }).state;
    }

    case 'wild_shape': {
      const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
      const wsLevel = Math.max(
        1,
        dndData.scalingPools?.[action.levelSourceId] ??
          (owningClassId ? dndData.tracks.find((t) => t.trackId === owningClassId)?.levels : undefined) ??
          getEffectiveActorLevel(dndData)
      );
      const wsResult = executeWildShapePoolActivation({
        state,
        actorId,
        druidLevel: wsLevel,
        races: sysContent?.races ?? {},
        label,
        allowedCreatureTypes: action.allowedCreatureTypes,
        consumeActionAndCharge: (s) => ({ state: s, allowed: true })
      });
      return wsResult.success ? syncDnD35eActorSpatialFootprint(wsResult.state, actorId) : wsResult.state;
    }

    case 'reserve_save_or_condition': {
      const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
      const reserveLevel =
        resolveDynamicModifierValues(
          [
            {
              targetStat: 'attack',
              value: 0,
              valueFormula: action.requiredReserveFormula,
              bonusType: 'untyped',
              sourceId: poolId,
              sourcePath: `pool:${poolId}`,
              origin: 'su'
            }
          ],
          dndData,
          sysContent
        )[0]?.value ?? 0;
      if (reserveLevel < action.minSpellLevel) {
        return addMessage(
          state,
          `${label}: Requires an available spell slot/level of ${action.minSpellLevel}+ in reserve.`,
          MessageLogCategory.System
        );
      }
      const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, action.rangeFt, [
        'pool_action:reserve_save_or_condition'
      ]);
      const targetId = findReservePoolTarget(
        state,
        actorId,
        effectiveRangeFt,
        action.targetCondition,
        dag?.selfTags,
        options?.targetEntityId
      );
      if (targetId === undefined) {
        return addMessage(
          state,
          `${label}: No eligible hostile target within ${effectiveRangeFt} ft.`,
          MessageLogCategory.System
        );
      }
      const dcAbMod = action.saveDcAbility ? (dag?.dagResult.effectiveAbilityModifiers[action.saveDcAbility] ?? 0) : 0;
      const dc = 10 + reserveLevel + dcAbMod;
      const targetDag = evaluateDnD35eEntityDAG(state, targetId);
      const targetSaveBonus = targetDag?.dagResult.saves[action.saveType] ?? 0;
      const saveRes = resolveActorSavingThrow({
        state,
        entityId: targetId,
        saveType: action.saveType,
        saveModifier: targetSaveBonus,
        dc,
        saveEffect: 'negates',
        ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
      });
      let nextState = saveRes.state;
      const targetName = resolveEntityDisplayName(nextState, targetId, `Creature #${targetId}`);
      if (saveRes.success) {
        return addMessage(
          nextState,
          `${label}: ${targetName} succeeds on a ${action.saveType.toUpperCase()} save (${saveRes.total} vs DC ${dc}) and resists ${action.statusId.replace(/_/g, ' ')}.`,
          MessageLogCategory.System
        );
      }

      const sourcePath = `pool:${poolId}/${action.statusId}`;
      const rawMods: ReadonlyArray<StatModifier> = action.modifiers.map((m) => ({
        targetStat: m.target,
        value: m.value,
        ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
        bonusType: m.type,
        sourceId: `${poolId}:${m.id}`,
        sourcePath: `${sourcePath}/${m.id}`,
        origin: 'su',
        ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
        ...(m.condition !== undefined ? { condition: m.condition } : {})
      }));
      const resolvedMods = resolveDynamicModifierValues(rawMods, dndData, sysContent).map(
        ({ valueFormula: _resolvedFormula, ...staticMod }): StatModifier => staticMod
      );
      if (resolvedMods.length > 0) {
        const rawTgtDnd = getDnD35EntityData(nextState, targetId);
        const cleanedMods = revokeModifiersByPathPrefix(rawTgtDnd.statModifiers ?? [], sourcePath);
        nextState = setDnD35EntityData(nextState, targetId, {
          ...rawTgtDnd,
          statModifiers: [...cleanedMods, ...resolvedMods]
        });
      }
      nextState = applyStatusEffect(nextState, targetId, action.statusId, action.durationRounds, actorId, undefined, {
        displayName: label,
        sourcePath,
        replaceExisting: true,
        polarity: 'debuff',
        ...(action.grantedTags.length > 0 ? { grantedTags: action.grantedTags } : {})
      });
      return addMessage(
        addFloatingText(nextState, targetId, action.statusId.toUpperCase(), '#a855f7'),
        `${label}: ${targetName} fails ${action.saveType.toUpperCase()} save (${saveRes.total} vs DC ${dc}) and suffers ${action.statusId.replace(/_/g, ' ')} for ${action.durationRounds} round(s)!`,
        MessageLogCategory.CombatHit
      );
    }

    case 'ranged_touch_ray': {
      const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
      let baseRangeFt = action.rangeFt;
      let diceCount: number;
      if (action.requiredReserveFormula !== undefined) {
        const reserveLevel =
          resolveDynamicModifierValues(
            [
              {
                targetStat: 'attack',
                value: 0,
                valueFormula: action.requiredReserveFormula,
                bonusType: 'untyped',
                sourceId: poolId,
                sourcePath: `pool:${poolId}`,
                origin: 'su'
              }
            ],
            dndData,
            sysContent
          )[0]?.value ?? 0;
        const minLvl = action.minSpellLevel ?? 1;
        if (reserveLevel < minLvl) {
          return addMessage(
            state,
            `${label}: Requires an available spell level of ${minLvl}+ in reserve.`,
            MessageLogCategory.System
          );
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
            return addMessage(
              state,
              `${label}: Target is out of range (${explicitDistFt} ft > ${effectiveRangeFt} ft).`,
              MessageLogCategory.System
            );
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
        return addMessage(
          state,
          `${label}: No valid hostile target within ${effectiveRangeFt} ft.`,
          MessageLogCategory.System
        );
      }
      const targetDag = evaluateDnD35eEntityDAG(state, bestTargetId);
      const targetMatchesTags =
        action.targetTagsAll.length === 0 ||
        (targetDag !== undefined && action.targetTagsAll.every((t) => targetDag.selfTags.includes(t)));
      const targetName = resolveEntityDisplayName(state, bestTargetId, `Creature #${bestTargetId}`);
      if (!targetMatchesTags) {
        return addMessage(state, `${label}: ${targetName} is unaffected by the ray.`, MessageLogCategory.CombatMiss);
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
        return addMessage(
          state,
          `${label}: ${useRegularAc ? 'Ranged attack' : 'Ranged touch attack'} (${atkRoll}) misses ${targetName} (${acLabel} ${targetAc}).`,
          MessageLogCategory.CombatMiss
        );
      }
      const dmgTotal = Math.max(1, evaluateDiceExpression(`${diceCount}d${action.dieSides}`).total);
      const existingDmg = getComponent(state, bestTargetId, ComponentType.Damage) as DamageComponent | undefined;
      let nextState = addComponent(state, bestTargetId, {
        type: ComponentType.Damage,
        instances: [
          ...(existingDmg?.instances ?? []),
          {
            amount: dmgTotal,
            sourceEntityId: actorId,
            tags: useRegularAc ? ['ranged', action.damageType] : ['ranged_touch', 'light_ray', action.damageType]
          }
        ]
      });
      nextState = addMessage(
        nextState,
        `${label}: Strikes ${targetName} (${atkRoll} vs ${acLabel} ${targetAc}) for ${dmgTotal} (${diceCount}d${action.dieSides}) damage!`,
        MessageLogCategory.CombatHit
      );
      return processDnD35eDamage(nextState);
    }

    case 'con_sacrifice_touch_heal': {
      const stepsRequested = Math.max(1, options?.sacrificeSteps ?? 1);
      const conDamage = Math.min(action.maxConDamagePerUse, stepsRequested * action.stepConDamage);
      const effectiveSteps = Math.max(1, Math.floor(conDamage / action.stepConDamage));
      const curCon = dndData.abilityScores.con;
      if (curCon.base === null || curCon.base - curCon.damage - conDamage <= 0) {
        return addMessage(
          state,
          `${label}: Insufficient Constitution to bear the sacrifice.`,
          MessageLogCategory.System
        );
      }
      let nextState = setDnD35EntityData(state, actorId, {
        ...dndData,
        abilityScores: {
          ...dndData.abilityScores,
          con: { ...curCon, damage: curCon.damage + conDamage }
        }
      });
      const recId = options?.targetEntityId ?? actorId;
      const casterHd = getEffectiveActorLevel(dndData);
      const hpHealed = effectiveSteps * casterHd * action.hpPerHdPerStep;
      const healRes = applyDnD35eHealingToActor(nextState, recId, hpHealed);
      nextState = healRes.state;
      if (action.abilityDamageHealPerStep > 0 && recId !== actorId) {
        const abHealCheck = checkMagicalAbilityHealingAllowed({
          state: nextState,
          targetId: recId,
          casterLevel: casterHd
        });
        nextState = abHealCheck.state;
        if (abHealCheck.allowed) {
          const recDnd = getDnD35EntityData(nextState, recId);
          const abRestore = effectiveSteps * action.abilityDamageHealPerStep;
          const abs = { ...recDnd.abilityScores };
          for (const abKey of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) {
            if (abs[abKey].damage > 0) {
              abs[abKey] = { ...abs[abKey], damage: Math.max(0, abs[abKey].damage - abRestore) };
            }
          }
          nextState = setDnD35EntityData(nextState, recId, { ...recDnd, abilityScores: abs });
        }
      }
      if (action.grantsDiseaseAndPoisonNeutralize) {
        nextState = cureOrTreatDnD35eAfflictions({
          state: nextState,
          targetId: recId,
          cureTags: ['diseased', 'poisoned'],
          casterLevel: casterHd
        }).state;
      }
      const recName = resolveEntityDisplayName(nextState, recId, 'Ally');
      return addMessage(
        nextState,
        `${label}: Martyr sacrifices ${conDamage} CON to heal ${recName} for ${hpHealed} HP and purge affliction.`,
        MessageLogCategory.System
      );
    }

    case 'breath_weapon_mode':
      return executeDragonBreathWeaponMode(state, actorId, action.modeId, {
        ...(options?.targetEntityId !== undefined ? { targetEntityId: options.targetEntityId } : {}),
        ...(options?.targetPos !== undefined ? { targetPos: options.targetPos } : {}),
        ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {}),
        ...(options?.forcedRechargeRoll !== undefined ? { forcedRechargeRoll: options.forcedRechargeRoll } : {}),
        ...(options?.forceEntangle !== undefined ? { forceEntangle: options.forceEntangle } : {})
      });

    case 'toggle_meta_breath':
      return executeMetaBreathToggle(state, actorId, action.featId).state;

    case 'animate_corpse_zone': {
      const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
      const turningLevel = getEffectiveTurningLevel(
        dndData,
        dag?.statModifiers ?? dndData.statModifiers ?? [],
        dag?.selfTags ?? [],
        action.levelSourceId
      );
      const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, action.rangeFt, [
        'pool_action:turning',
        'pool_action:animate_corpse_zone'
      ]);
      const actorFaction = getComponent(state, actorId, ComponentType.Faction) as FactionComponent | undefined;
      const controllerFaction = actorFaction?.factionId ?? 'player';
      const maxAnimatedHd = Math.max(1, turningLevel * action.maxHdMultiplier);
      const turnsPerDay = getTurnsPerDay(state);
      const recentThresholdTurns = action.recentCorpseThresholdDays * turnsPerDay;

      const isWallAt = (x: number, y: number): boolean => {
        if (!isInMapBounds(state.map, x, y)) return true;
        const def = getTileDefAt(state, x, y);
        return def === undefined || !def.transparent;
      };

      interface CorpseCandidate {
        readonly entityId: EntityId;
        readonly corpse: CorpseComponent;
        readonly pos: PositionComponent;
        readonly distFt: number;
      }

      const corpses: CorpseCandidate[] = [];
      for (const eid of state.entities) {
        const corpse = getComponent(state, eid, ComponentType.Corpse) as CorpseComponent | undefined;
        const pos = getComponent(state, eid, ComponentType.Position) as PositionComponent | undefined;
        if (!corpse || !pos) continue;
        if (actorPos) {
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
          if (evaluateSpatialCoverInState(state, actorPos, pos, { isWallAt }).blocksLineOfEffect) continue;
          corpses.push({ entityId: eid, corpse, pos, distFt });
        } else {
          corpses.push({ entityId: eid, corpse, pos, distFt: 0 });
        }
      }

      corpses.sort((a, b) => a.distFt - b.distFt || a.entityId - b.entityId);

      let currentlyControlledHd = 0;
      for (const eid of state.entities) {
        const link = getComponent(state, eid, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
        if (!link || link.controllerEntityId !== actorId || link.controlPoolKey !== action.controlPoolKey) continue;
        const f = getComponent(state, eid, ComponentType.Fighter) as FighterComponent | undefined;
        if (!f || f.hp <= 0 || getComponent(state, eid, ComponentType.Death)) continue;
        currentlyControlledHd += link.controlCostHd ?? f.level;
      }

      let nextState = state;
      let usedHd = currentlyControlledHd;
      let animatedCount = 0;

      for (const cand of corpses) {
        const raceId = cand.corpse.sourceRaceId ?? DEFAULT_ANIMATED_CORPSE_RACE_ID;
        const raceDef =
          getDnD35Race(nextState.campaign.systemContent, raceId) ??
          getDnD35Race(nextState.campaign.systemContent, DEFAULT_ANIMATED_CORPSE_RACE_ID);
        if (!raceDef) continue;

        const diedAt = cand.corpse.diedAtTurn ?? 0;
        const ageTurns = Math.max(0, nextState.globalTurn - diedAt);
        const templateId = ageTurns <= recentThresholdTurns ? action.recentTemplateId : action.agedTemplateId;
        const tplDef = sysContent?.templates?.[templateId];
        const baseHd = Math.max(1, raceDef.racialHitDice?.count ?? 1);
        const expectedHd = Math.max(1, Math.floor(baseHd * (tplDef?.hdMultiplier ?? 1)) + (tplDef?.bonusHitDice ?? 0));
        if (usedHd + expectedHd > maxAnimatedHd) continue;

        const spawned = spawnSummonedRaceActor({
          state: nextState,
          raceDef,
          x: cand.pos.x,
          y: cand.pos.y,
          ...(cand.pos.z !== undefined ? { z: cand.pos.z } : {}),
          factionId: controllerFaction,
          controllerEntityId: actorId,
          expirationTurn: nextState.globalTurn + action.durationRounds,
          ...(tplDef ? { templateIds: [tplDef.templateId] } : {}),
          controlLinkMeta: {
            controlPoolKey: action.controlPoolKey,
            controlCostHd: expectedHd,
            onControlLost: 'dismiss'
          },
          ...(sysContent ? { sysContent } : {})
        });

        const budgetRes = enforceSummonControlBudget(spawned.state, actorId, spawned.entityId, {
          poolKey: action.controlPoolKey,
          maxTotalHd: maxAnimatedHd,
          overflowPolicy: 'block_new'
        });
        if (!budgetRes.allowed) continue;

        nextState = removeEntity(budgetRes.state, cand.entityId);
        usedHd = budgetRes.totalControlledHd;
        animatedCount += 1;
        nextState = addFloatingText(nextState, spawned.entityId, 'ANIMATED!', '#a855f7');
      }

      if (animatedCount === 0) {
        return addMessage(
          nextState,
          `${label}: No eligible corpses within ${effectiveRangeFt} ft could be animated within control capacity (${usedHd}/${maxAnimatedHd} HD).`,
          MessageLogCategory.System
        );
      }

      return addMessage(
        nextState,
        `${label}: Animated ${animatedCount} corpse(s) within ${effectiveRangeFt} ft (${usedHd}/${maxAnimatedHd} HD controlled).`,
        MessageLogCategory.CombatHit
      );
    }

    case 'sense_overlay':
      return executeSenseOverlayPoolAction(state, actorId, action, label);

    case 'proximity_sense_sweep':
      return executeProximitySenseSweep(state, actorId, action, label);

    case 'opposed_social_attack': {
      const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
      const vesselCtx = resolveAreaVesselContext(state);
      const effectiveRangeFt =
        action.useVesselSightingRange && vesselCtx?.sightingRangeFt !== undefined
          ? vesselCtx.sightingRangeFt
          : action.rangeFt;
      const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
      if (!actorPos) {
        return addMessage(state, `${label}: Cannot determine position for social attack.`, MessageLogCategory.System);
      }

      const candidateIds: EntityId[] = [];
      for (const eid of state.entities) {
        if (eid === actorId) continue;
        if (options?.targetEntityId !== undefined && eid !== options.targetEntityId) continue;
        const fighter = getComponent(state, eid, ComponentType.Fighter) as FighterComponent | undefined;
        const pos = getComponent(state, eid, ComponentType.Position) as PositionComponent | undefined;
        if (!fighter || fighter.hp <= 0 || !pos || !isHostile(state, actorId, eid)) continue;
        if (
          measureFootprintToFootprintDistanceFt(
            actorPos.x,
            actorPos.y,
            actorPos.footprintWidth ?? 1,
            actorPos.footprintHeight ?? 1,
            pos.x,
            pos.y,
            pos.footprintWidth ?? 1,
            pos.footprintHeight ?? 1
          ) <= effectiveRangeFt
        ) {
          candidateIds.push(eid);
        }
      }

      if (candidateIds.length === 0) {
        return addMessage(
          state,
          `${label}: No eligible hostile targets within ${effectiveRangeFt} ft.`,
          MessageLogCategory.System
        );
      }

      const atkCheck = resolveActorSkillCheckWithReactions(
        state,
        actorId,
        action.attackerSkillId,
        0,
        'roll',
        undefined,
        options?.forcedAttackerRoll
      );
      let nextState = atkCheck.state;
      const attackerTotal = atkCheck.check.totalRoll;
      let affectedCount = 0;

      for (const targetId of candidateIds) {
        const targetEval = evaluateDnD35eEntityDAG(nextState, targetId);
        const targetTags = targetEval?.selfTags ?? [];
        if (
          action.requiresTargetTagsAny.length > 0 &&
          !action.requiresTargetTagsAny.some((tag) => targetTags.includes(tag))
        ) {
          continue;
        }

        let defenderTotal = 0;
        if (action.defenderResistanceMode === 'skill') {
          const defCheck = resolveActorSkillCheckWithReactions(
            nextState,
            targetId,
            action.defenderSkillId ?? 'sense_motive',
            0,
            'roll',
            undefined,
            options?.forcedDefenderRoll
          );
          nextState = defCheck.state;
          defenderTotal = defCheck.check.totalRoll;
        } else {
          const targetDnd = targetEval?.dndData ?? getDnD35EntityData(nextState, targetId);
          const targetHd = getEffectiveActorLevel(targetDnd);
          const targetWisMod = targetEval?.dagResult.effectiveAbilityModifiers.wis ?? 0;
          const defRoll = rollD20('ability_check', targetHd + targetWisMod, options?.forcedDefenderRoll);
          defenderTotal = defRoll.total;
        }

        const margin = attackerTotal - defenderTotal;
        const matchedTier = action.outcomeTiers.find(
          (t) =>
            (t.minMargin === undefined || margin >= t.minMargin) && (t.maxMargin === undefined || margin <= t.maxMargin)
        );
        if (!matchedTier) continue;

        const targetDndNow = getDnD35EntityData(nextState, targetId);
        let appliedStatusId = matchedTier.statusId;
        if (matchedTier.escalateFear) {
          const updatedConds = applyConditionWithEscalation(
            targetDndNow.conditions,
            matchedTier.statusId as DnD35ConditionId,
            sysContent?.conditionEffects
          );
          const newlyAdded = updatedConds.find((c) => !targetDndNow.conditions.includes(c));
          if (newlyAdded) appliedStatusId = newlyAdded;
          nextState = setDnD35EntityData(nextState, targetId, { ...targetDndNow, conditions: updatedConds });
        }

        nextState = applyStatusEffect(
          nextState,
          targetId,
          appliedStatusId,
          matchedTier.durationRounds,
          actorId,
          undefined,
          {
            linkedConditionId: appliedStatusId,
            replaceExisting: true,
            polarity: 'debuff',
            ...(matchedTier.sightAnchored
              ? { sightAnchoredToEntityId: actorId, afterSightLostRounds: matchedTier.afterSightLostRounds }
              : {})
          }
        );
        affectedCount += 1;
        nextState = addFloatingText(nextState, targetId, appliedStatusId.toUpperCase(), '#f97316');
      }

      return addMessage(
        nextState,
        `${label}: Opposed ${action.attackerSkillId} (${attackerTotal}) affected ${affectedCount} target(s) within ${effectiveRangeFt} ft.`,
        affectedCount > 0 ? MessageLogCategory.CombatHit : MessageLogCategory.System
      );
    }

    case 'modify_taint': {
      const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
      let targetId: EntityId | undefined = action.targetMode === 'self' ? actorId : options?.targetEntityId;
      if (targetId === undefined && action.targetMode === 'chosen_target') {
        const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
        let bestDist = action.rangeFt + 1;
        for (const eid of state.entities) {
          if (eid === actorId || !isHostile(state, actorId, eid)) continue;
          const fighter = getComponent(state, eid, ComponentType.Fighter) as FighterComponent | undefined;
          const pos = getComponent(state, eid, ComponentType.Position) as PositionComponent | undefined;
          if (!fighter || fighter.hp <= 0 || !pos || !actorPos) continue;
          const dist = measureFootprintToFootprintDistanceFt(
            actorPos.x,
            actorPos.y,
            actorPos.footprintWidth ?? 1,
            actorPos.footprintHeight ?? 1,
            pos.x,
            pos.y,
            pos.footprintWidth ?? 1,
            pos.footprintHeight ?? 1
          );
          if (dist <= action.rangeFt && dist < bestDist) {
            bestDist = dist;
            targetId = eid;
          }
        }
      }
      if (targetId === undefined) {
        return addMessage(state, `${label}: No valid target within ${action.rangeFt} ft.`, MessageLogCategory.System);
      }
      let nextState = state;
      if (action.saveType && targetId !== actorId) {
        const atkDag = evaluateDnD35eEntityDAG(nextState, actorId);
        const atkDnd = atkDag?.dndData ?? getDnD35EntityData(nextState, actorId);
        const hd = getEffectiveActorLevel(atkDnd);
        const abMod = atkDag?.dagResult.effectiveAbilityModifiers[action.saveAbility ?? 'cha'] ?? 0;
        const dc = 10 + (action.saveDcFormula === '10_plus_level_plus_ability' ? hd : Math.floor(hd / 2)) + abMod;
        const defDag = evaluateDnD35eEntityDAG(nextState, targetId);
        const baseSave = defDag?.dagResult.saves[action.saveType] ?? 0;
        const saveRes = resolveActorSavingThrow({
          state: nextState,
          entityId: targetId,
          saveType: action.saveType,
          saveModifier: baseSave,
          dc,
          forcedNaturalRoll: options?.forcedSaveRoll,
          allowReroll: true
        });
        nextState = saveRes.state;
        if (saveRes.success) {
          return addMessage(
            nextState,
            `${label}: Target succeeded on ${action.saveType.toUpperCase()} save (DC ${dc}).`,
            MessageLogCategory.System
          );
        }
      }
      const taintRes = applyTaintDelta(nextState, targetId, {
        axis: action.axis,
        delta: action.delta,
        reasonLabel: label,
        explicitDndData: getDnD35EntityData(nextState, targetId)
      });
      nextState = taintRes.state;
      if (action.statusId) {
        const sourcePath = `pool:${poolId}`;
        const updatedTarget = getDnD35EntityData(nextState, targetId);
        const rawMods: StatModifier[] = action.modifiers.map((m) => ({
          targetStat: m.target,
          value: m.value,
          ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
          bonusType: m.type,
          sourceId: `${poolId}:${m.id}`,
          sourcePath: `${sourcePath}/${m.id}`,
          origin: 'su',
          ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
          ...(m.condition !== undefined ? { condition: m.condition } : {})
        }));
        const resolvedMods = resolveDynamicModifierValues(rawMods, updatedTarget, sysContent).map(
          ({ valueFormula: _f, ...staticMod }): StatModifier => staticMod
        );
        const cleaned = revokeModifiersByPathPrefix(updatedTarget.statModifiers ?? [], sourcePath);
        nextState = setDnD35EntityData(nextState, targetId, {
          ...updatedTarget,
          statModifiers: [...cleaned, ...resolvedMods]
        });
        nextState = applyStatusEffect(
          nextState,
          targetId,
          action.statusId,
          action.durationRounds ?? POOL_BUFF_DURATION_ROUNDS,
          actorId,
          undefined,
          { displayName: label, sourcePath, replaceExisting: true, polarity: 'buff' }
        );
      }
      return nextState;
    }

    case 'essentia_capacity_override': {
      const pc = getComponent(state, actorId, ComponentType.PointAllocation) as PointAllocationComponent | undefined;
      const essPool = pc?.pools[DND35E_INCARNUM_KEY.EssentiaPoolId];
      if (!pc || !essPool) {
        return addMessage(state, `${label}: No active Essentia pool to overcharge.`, MessageLogCategory.System);
      }
      const targetRec =
        options?.receptacleId ??
        Object.keys(essPool.capacityByReceptacle).find((id) =>
          action.targetReceptacleFilter === 'feat_only'
            ? id.startsWith(DND35E_INCARNUM_KEY.FeatReceptaclePrefix)
            : action.targetReceptacleFilter === 'soulmeld_only'
              ? !id.startsWith(DND35E_INCARNUM_KEY.FeatReceptaclePrefix) &&
                !id.startsWith(DND35E_INCARNUM_KEY.ClassReceptaclePrefix)
              : !(essPool.lockedReceptacleIds ?? []).includes(id)
        ) ??
        Object.keys(essPool.capacityByReceptacle)[0];
      if (!targetRec) {
        return addMessage(state, `${label}: No eligible Essentia receptacle found.`, MessageLogCategory.System);
      }
      const cap = essPool.capacityByReceptacle[targetRec] ?? essPool.defaultCapacity;
      const updatedPool = {
        ...essPool,
        effectivePointOverrides: {
          ...(essPool.effectivePointOverrides ?? {}),
          [targetRec]: { points: cap, expiresTurn: state.globalTurn + action.durationRounds }
        }
      };
      const nextState = addComponent(state, actorId, {
        ...pc,
        pools: { ...pc.pools, [DND35E_INCARNUM_KEY.EssentiaPoolId]: updatedPool }
      });
      return addMessage(
        nextState,
        `${label}: ${targetRec} treated at full Essentia capacity (${cap}) for ${action.durationRounds} round(s).`,
        MessageLogCategory.System
      );
    }

    case 'manifest_weapon_action': {
      if (action.subAction === 'charge_psychic_strike') {
        return chargeManifestedWeaponPsychicStrike(state, actorId).state;
      }
      if (action.subAction === 'dismiss') {
        return dismissManifestedWeapon(state, actorId);
      }
      return materializeManifestedWeapon(state, actorId, options?.formId ?? action.formId).state;
    }

    case 'reshape_soulmeld': {
      if (!options?.unshapeMeldId || !options?.shapeMeldId) {
        return addMessage(
          state,
          `${label}: Specify unshape and target soulmeld IDs to reshape.`,
          MessageLogCategory.System
        );
      }
      return executeSoulmeldReshape(state, actorId, options.unshapeMeldId, options.shapeMeldId, {
        actionCost: action.actionCost,
        blocksChakraBindUntilRest: action.blocksChakraBindUntilRest,
        consumeAction: false
      }).state;
    }

    case 'perform_ritual': {
      const sysContent = getDnD35SystemContent(state.campaign);
      const dnd = getDnD35EntityData(state, actorId);
      let foundProfile = undefined;
      for (const rawFeatId of dnd.feats ?? []) {
        const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
        const fDef = sysContent?.feats?.[rawFeatId] ?? sysContent?.feats?.[baseFeatId];
        const rp = fDef?.ritualProfile ?? fDef?.effectBundle?.ritualProfile;
        if (rp && rp.ritualId === action.ritualId) {
          foundProfile = rp;
          break;
        }
      }
      if (!foundProfile) {
        return addMessage(
          state,
          `${label}: No active ritual profile found for "${action.ritualId}".`,
          MessageLogCategory.System
        );
      }
      return executeDeclarativeRitual(state, actorId, foundProfile, {
        participantIds: options?.participantIds,
        cooperativeXpContributors: options?.cooperativeXpContributors,
        advanceTime: options?.advanceTime
      }).state;
    }

    case 'gain_psionic_focus':
      return gainPsionicFocus(state, actorId, { concentrationDc: action.concentrationDc, skipActionCost: true }).state;

    case 'recover_single_maneuver': {
      if (!options?.maneuverId) {
        return addMessage(state, `${label}: Specify a maneuver ID to recover.`, MessageLogCategory.System);
      }
      return recoverSingleMartialManeuver(state, actorId, options.maneuverId, {
        focusCost: action.focusCost,
        ppPerManeuverLevel: action.ppPerManeuverLevel,
        skipActionCost: true
      }).state;
    }

    case 'melee_touch_hp_threshold_death': {
      const targetRes = resolveMeleeTouchDeathTarget(state, actorId, action, label, options);
      if (!targetRes.ok) {
        return addMessage(state, targetRes.message, MessageLogCategory.System);
      }
      const { targetId, targetFighter } = targetRes;
      const targetDag = evaluateDnD35eEntityDAG(state, targetId);
      const targetDnd = targetDag?.dndData ?? getDnD35EntityData(state, targetId);
      const targetSelfTags = targetDag?.selfTags ?? [];
      const targetName = resolveEntityDisplayName(state, targetId, `Creature #${targetId}`);

      if (
        action.targetCondition &&
        !matchesEntityTagCondition(action.targetCondition, targetSelfTags, undefined, dag?.selfTags)
      ) {
        return addMessage(state, `${label}: ${targetName} is unaffected.`, MessageLogCategory.CombatMiss);
      }
      if (
        action.isDeathEffect &&
        hasActorImmunity(targetDnd.immunities, targetSelfTags, DND35E_IMMUNITY_KEY.DeathEffects)
      ) {
        return addMessage(state, `${label}: ${targetName} is immune to death effects.`, MessageLogCategory.CombatMiss);
      }

      const bab = dag?.dagResult.effectiveBab ?? dag?.dagResult.attackBonus ?? 0;
      const strMod = dag?.dagResult.effectiveAbilityModifiers.str ?? 0;
      const dexMod = dag?.dagResult.effectiveAbilityModifiers.dex ?? 0;
      const hasWeaponFinesse = buildCombatRuleOverridesFromActiveRules(
        dag?.ruleOverrides ?? [],
        false
      ).hasWeaponFinesse;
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
        return addMessage(
          state,
          `${label}: Melee touch attack (${atkRes.totalAttackRoll}) misses ${targetName} (Touch AC ${touchAc}).`,
          MessageLogCategory.CombatMiss
        );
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
        return addMessage(
          state,
          `${label}: Touches ${targetName} (${atkRes.totalAttackRoll} vs Touch AC ${touchAc}) — rolled ${thresholdRoll} (${diceExpr}), insufficient to slay (${targetFighter.hp} HP).`,
          MessageLogCategory.CombatMiss
        );
      }

      const negHpProfile = resolveDnD35eNegativeHpProfile(state, targetId);
      const deathThreshold = negHpProfile.deathHpThreshold;
      const lethalAmount = Math.max(
        targetFighter.hp + LETHAL_DEATH_TOUCH_OVERKILL,
        targetFighter.hp - deathThreshold + 1
      );
      const existingDmg = getComponent(state, targetId, ComponentType.Damage) as DamageComponent | undefined;
      let nextState = addComponent(state, targetId, {
        type: ComponentType.Damage,
        instances: [
          ...(existingDmg?.instances ?? []),
          {
            amount: lethalAmount,
            sourceEntityId: actorId,
            tags: [
              CONSOLE_EFFECT_TAG.Supernatural,
              'melee_touch',
              ...(action.isDeathEffect ? ['death_effect'] : []),
              buildBypassTag(DR_BYPASS_KEY.All),
              buildBypassTag(DR_BYPASS_KEY.Incorporeal)
            ]
          }
        ]
      });
      nextState = addFloatingText(nextState, targetId, 'DEATH TOUCH!', '#a855f7');
      nextState = addMessage(
        nextState,
        `${label}: Touches ${targetName} (${atkRes.totalAttackRoll} vs Touch AC ${touchAc}) — rolled ${thresholdRoll} (${diceExpr} >= ${targetFighter.hp} HP), slaying ${targetName}!`,
        MessageLogCategory.CombatHit
      );
      return processDnD35eDamage(nextState);
    }

    case 'cast_sla_spell': {
      let targetId = options?.targetEntityId ?? actorId;
      if (action.targetMode !== undefined && action.targetMode !== 'any') {
        const targetCheck = resolvePoolRecipientTarget(
          state,
          actorId,
          action.targetMode,
          action.rangeFt ?? 30,
          options?.targetEntityId
        );
        if (!targetCheck.valid) {
          return addMessage(state, `${label}: ${targetCheck.reason ?? 'Invalid target.'}`, MessageLogCategory.System);
        }
        targetId = targetCheck.recipientId ?? targetId;
      }
      const expTargetPos = getComponent(state, targetId, ComponentType.Position) as PositionComponent | undefined;
      const effectiveTargetPos = options?.targetPos ?? expTargetPos ?? actorPos ?? { x: 0, y: 0 };
      const sysContent = getDnD35SystemContent(state.campaign);
      const scalingClassId = action.classId ?? owningClassId ?? 'cleric';
      const rawCasterLevel =
        action.casterLevelSource === 'fixed'
          ? Math.max(1, action.fixedCasterLevel ?? 1)
          : action.casterLevelSource === 'domain_level'
            ? resolveEffectiveDomainLevel(dndData, sysContent, {
                ...(action.domainId !== undefined ? { domainId: action.domainId } : {}),
                ...(dag?.ruleOverrides !== undefined ? { ruleOverrides: dag.ruleOverrides } : {})
              })
            : action.casterLevelSource === 'class_level'
              ? Math.max(1, dndData.tracks.find((t) => t.trackId === scalingClassId)?.levels ?? 1)
              : getEffectiveActorLevel(dndData);
      const casterLevel =
        action.casterLevelDivisor !== undefined && action.casterLevelDivisor > 0
          ? Math.max(1, Math.floor(rawCasterLevel / action.casterLevelDivisor))
          : rawCasterLevel;
      const castResult = executeDnD35eSpellCast(state, actorId, effectiveTargetPos, {
        classId: scalingClassId,
        spellId: action.spellId,
        isSpellLikeAbility: true,
        bypassSlotSpend: true,
        bypassActionCost: true,
        casterLevelOverride: casterLevel,
        slaSaveAbilityId: action.scalingAbility
      });
      return castResult.state;
    }

    case 'melee_save_or_effect': {
      const targetRes = resolveMeleeSaveOrEffectTarget(state, actorId, action, label, options);
      if (!targetRes.ok) {
        return addMessage(state, targetRes.message, MessageLogCategory.System);
      }
      const { targetId, targetFighter } = targetRes;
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
        return addMessage(
          state,
          `${label}: Melee attack (${strikeRes.totalAttackRoll}) misses ${targetName} (AC ${targetFullAc}).`,
          MessageLogCategory.CombatMiss
        );
      }

      const hpBeforeStrike = targetFighter.hp;
      const existingPreDmg = getComponent(state, targetId, ComponentType.Damage) as DamageComponent | undefined;
      let nextState = addComponent(state, targetId, {
        type: ComponentType.Damage,
        instances: [
          ...(existingPreDmg?.instances ?? []),
          {
            amount: Math.max(1, strikeRes.totalDamage),
            sourceEntityId: actorId,
            tags: [strike?.weaponDamageType ?? 'bludgeoning', ...(strike?.bypassTags ?? ['bludgeoning'])]
          }
        ]
      });
      nextState = processDnD35eDamage(nextState);

      const postStrikeFighter = getComponent(nextState, targetId, ComponentType.Fighter) as
        FighterComponent | undefined;
      const targetAlreadyDead = getComponent(nextState, targetId, ComponentType.Death) !== undefined;
      const dealtDamage = postStrikeFighter !== undefined && postStrikeFighter.hp < hpBeforeStrike;
      if (targetAlreadyDead) {
        return addMessage(
          nextState,
          `${label}: Strike hits ${targetName} (${strikeRes.totalAttackRoll} vs AC ${targetFullAc}), slaying ${targetName}!`,
          MessageLogCategory.CombatHit
        );
      }
      if (!dealtDamage) {
        return addMessage(
          nextState,
          `${label}: Strike hits ${targetName} (${strikeRes.totalAttackRoll} vs AC ${targetFullAc}) but deals no damage; secondary effect fails to take hold.`,
          MessageLogCategory.CombatMiss
        );
      }

      if (
        action.targetCondition &&
        !matchesEntityTagCondition(action.targetCondition, targetSelfTags, action.effectTags, dag?.selfTags)
      ) {
        return addMessage(nextState, `${label}: ${targetName} is unaffected.`, MessageLogCategory.CombatMiss);
      }
      if (
        action.effectKind === 'death' &&
        hasActorImmunity(targetDnd.immunities, targetSelfTags, DND35E_IMMUNITY_KEY.DeathEffects)
      ) {
        return addMessage(
          nextState,
          `${label}: ${targetName} is immune to death effects.`,
          MessageLogCategory.CombatMiss
        );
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
        return addMessage(
          saveRes.state,
          `${label}: ${targetName} succeeds on ${action.saveType.toUpperCase()} save (${saveRes.total} vs DC ${dc})!`,
          MessageLogCategory.CombatMiss
        );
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
        const existingDmg = getComponent(nextState, targetId, ComponentType.Damage) as DamageComponent | undefined;
        nextState = addComponent(nextState, targetId, {
          type: ComponentType.Damage,
          instances: [
            ...(existingDmg?.instances ?? []),
            {
              amount: lethalAmount,
              sourceEntityId: actorId,
              tags: [
                CONSOLE_EFFECT_TAG.Supernatural,
                'death_effect',
                ...action.effectTags,
                buildBypassTag(DR_BYPASS_KEY.All),
                buildBypassTag(DR_BYPASS_KEY.Incorporeal)
              ]
            }
          ]
        });
        nextState = addFloatingText(nextState, targetId, label.toUpperCase(), '#a855f7');
        nextState = addMessage(
          nextState,
          `${label}: ${targetName} fails ${action.saveType.toUpperCase()} save (${saveRes.total} vs DC ${dc}) and dies!`,
          MessageLogCategory.CombatHit
        );
        return processDnD35eDamage(nextState);
      }

      if (action.conditionId) {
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
      return addMessage(
        nextState,
        `${label}: ${targetName} fails ${action.saveType.toUpperCase()} save (${saveRes.total} vs DC ${dc})!`,
        MessageLogCategory.CombatHit
      );
    }

    case 'ally_attack_intercept': {
      return addMessage(
        state,
        `${label} triggers automatically (or prompts) when an adjacent ally is attacked.`,
        MessageLogCategory.System
      );
    }

    case 'lethal_stabilize_intercept': {
      return addMessage(
        state,
        `${label} triggers automatically on lethal damage when you are at ${action.minPreviousHp}+ HP, leaving you at ${action.clampHp} HP and stable.`,
        MessageLogCategory.System
      );
    }

    default:
      return assertNever(action);
  }
}

/**
 * Executes an activated class or domain resource-pool ability from the hotbar
 * (e.g., Turn Undead, Destroy Undead, Lay on Hands, Barbarian Rage, Smite, Law Devotion).
 * Validates remaining pool charges (including `alternatePoolTag` / `extraUsePoolTag` fallback)
 * and declarative action cost (`standard`, `swift`, `move`, `full_round`, `free`) before resolving.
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
  const label = entry?.label ?? resolvedDesc?.label ?? poolId.replace(/_/g, ' ');
  const normalizedId = poolId.toLowerCase();
  const actionCostRes = resolveEffectivePoolActionCost(state, actorId, poolId, entry, sysContent);
  const actionCost = actionCostRes.actionCost;
  const suppressedIds = dndData.suppressedBundleIds ?? [];

  if (
    suppressedIds.includes(poolId) ||
    suppressedIds.includes(normalizedId) ||
    (resolvedDesc?.owningClassId !== undefined && suppressedIds.includes(`casting:${resolvedDesc.owningClassId}`))
  ) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Suppressed',
        logMessage: `Cannot use ${label}: ability is currently suppressed by a violated oath or patron code.`
      }),
      success: false
    };
  }

  if (poolAction?.kind === 'gain_psionic_focus') {
    const gainRes = gainPsionicFocus(state, actorId, {
      concentrationDc: poolAction.concentrationDc,
      actionCost,
      ...(options?.forcedSaveRoll !== undefined ? { forcedRoll: options.forcedSaveRoll } : {})
    });
    return { state: gainRes.state, success: gainRes.success };
  }
  if (poolAction?.kind === 'recover_single_maneuver') {
    if (!options?.maneuverId) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'No Maneuver',
          logMessage: `${label}: Specify a maneuver ID to recover.`
        }),
        success: false
      };
    }
    const recRes = recoverSingleMartialManeuver(state, actorId, options.maneuverId, {
      focusCost: poolAction.focusCost,
      ppPerManeuverLevel: poolAction.ppPerManeuverLevel
    });
    return { state: recRes.state, success: recRes.success };
  }
  if (poolAction?.kind === 'immediate_self_status') {
    return executeImmediateSelfStatusReaction(state, actorId, {
      poolId,
      abilityName: label,
      statusId: poolAction.statusId,
      durationRounds: poolAction.durationRounds,
      cooldownStatusId: poolAction.cooldownStatusId,
      cooldownRounds: poolAction.cooldownRounds,
      floatingText: poolAction.floatingText,
      isOnTurn: true
    });
  }
  if (poolAction?.kind === 'immediate_evade_teleport') {
    return initiateImmediateEvadeTeleportTargeting(state, actorId, poolId, label, poolAction.maxRangeTiles);
  }
  if (poolAction?.kind === 'breath_weapon_mode' && (dndData.breathCooldownRemainingRounds ?? 0) > 0) {
    const actorName = resolveEntityDisplayName(state, actorId, 'Dragon');
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Recharging',
        logMessage: `${actorName}'s breath weapon is recharging (${dndData.breathCooldownRemainingRounds} round(s) remaining).`
      }),
      success: false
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
          state: reportActorActionBlocked(state, actorId, {
            headText: `Requires ${minRanks} Ranks`,
            logMessage: `${label}: Requires at least ${minRanks} ranks in ${reqSkillId} (have ${bestRanks}).`
          }),
          success: false
        };
      }
    }
  }

  if (poolAction?.kind === 'status_buff' || poolAction?.kind === 'arm_declared_roll_bonus') {
    const targetRes = resolvePoolRecipientTarget(
      state,
      actorId,
      poolAction.targetMode,
      poolAction.rangeFt,
      options?.targetEntityId
    );
    if (!targetRes.valid) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Invalid Target',
          logMessage: `${label}: ${targetRes.reason ?? 'No valid ally target in range.'}`
        }),
        success: false
      };
    }
    if (poolAction.kind === 'status_buff') {
      const recId = targetRes.recipientId ?? actorId;
      if (poolAction.preventReactivateIfActive === true && poolAction.toggleOffIfActive !== true) {
        const existingStatuses = getComponent(state, recId, ComponentType.StatusEffects) as
          StatusEffectsComponent | undefined;
        if (existingStatuses?.activeEffects.some((e) => e.effectId === poolAction.statusId)) {
          return {
            state: reportActorActionBlocked(state, actorId, {
              headText: 'Already Active',
              logMessage: `${label}: Already active.`
            }),
            success: false
          };
        }
      }
      if (poolAction.blockedBySelfTagsAny && poolAction.blockedBySelfTagsAny.length > 0) {
        const actorDag = evaluateDnD35eEntityDAG(state, actorId);
        const actorTags = actorDag?.selfTags ?? [];
        const blockingTag = poolAction.blockedBySelfTagsAny.find((t) => actorTags.includes(t));
        if (blockingTag !== undefined) {
          return {
            state: reportActorActionBlocked(state, actorId, {
              headText: 'Blocked',
              logMessage: `${label}: Cannot activate while affected by ${blockingTag.replace(/^[^:]+:/, '')}.`
            }),
            success: false
          };
        }
      }
    }
  }

  if (poolAction?.kind === 'cast_sla_spell' && poolAction.targetMode !== undefined && poolAction.targetMode !== 'any') {
    const slaTargetRes = resolvePoolRecipientTarget(
      state,
      actorId,
      poolAction.targetMode,
      poolAction.rangeFt ?? 30,
      options?.targetEntityId
    );
    if (!slaTargetRes.valid) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Invalid Target',
          logMessage: `${label}: ${slaTargetRes.reason ?? 'No valid ally target in range.'}`
        }),
        success: false
      };
    }
  }

  if (poolAction?.kind === 'reshape_soulmeld') {
    if (!options?.unshapeMeldId || !options?.shapeMeldId) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Invalid Reshape',
          logMessage: `${label}: Specify both unshape and target soulmeld IDs before reshaping.`
        }),
        success: false
      };
    }
    const dryRes = executeSoulmeldReshape(state, actorId, options.unshapeMeldId, options.shapeMeldId, {
      consumeAction: false
    });
    if (!dryRes.success) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Reshape Blocked',
          logMessage: dryRes.reason ?? `${label}: Cannot reshape soulmeld.`
        }),
        success: false
      };
    }
  }

  const reserveFormulaCheck =
    poolAction?.kind === 'reserve_save_or_condition'
      ? { formula: poolAction.requiredReserveFormula, minSpellLevel: poolAction.minSpellLevel }
      : (poolAction?.kind === 'ranged_touch_ray' || poolAction?.kind === 'status_buff') &&
          poolAction.requiredReserveFormula !== undefined
        ? { formula: poolAction.requiredReserveFormula, minSpellLevel: poolAction.minSpellLevel ?? 1 }
        : undefined;
  if (reserveFormulaCheck !== undefined) {
    const reserveLevel =
      resolveDynamicModifierValues(
        [
          {
            targetStat: 'attack',
            value: 0,
            valueFormula: reserveFormulaCheck.formula,
            bonusType: 'untyped',
            sourceId: poolId,
            sourcePath: `pool:${poolId}`,
            origin: 'su'
          }
        ],
        dndData,
        sysContent
      )[0]?.value ?? 0;
    if (reserveLevel < reserveFormulaCheck.minSpellLevel) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: `Requires Lv ${reserveFormulaCheck.minSpellLevel}+`,
          logMessage: `${label}: Requires an available spell level of ${reserveFormulaCheck.minSpellLevel}+ in reserve.`
        }),
        success: false
      };
    }
    if (
      poolAction?.kind === 'ranged_touch_ray' &&
      options?.targetEntityId !== undefined &&
      poolAction.rangeFtPerReserveLevel !== undefined
    ) {
      const effectiveRayRangeFt = Math.max(5, reserveLevel * poolAction.rangeFtPerReserveLevel);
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
            state: reportActorActionBlocked(state, actorId, {
              headText: 'Out of Range',
              logMessage: `${label}: Target is ${distFt} ft away (max range ${effectiveRayRangeFt} ft).`
            }),
            success: false
          };
        }
      }
    }
  }

  let sacrificePlan: SacrificeSlotPlan | undefined;
  if (poolAction?.kind === 'spell_slot_sacrifice_buff') {
    sacrificePlan = planAndConsumeSpellSlotSacrifice(
      state,
      dndData,
      poolAction.minSlotLevel,
      options?.sacrificedSpellSlotLevel,
      sysContent
    );
    if (!sacrificePlan) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'No Spell Slots',
          logMessage: `${label}: Requires an unexpended spell slot of level ${poolAction.minSlotLevel}+ to sacrifice.`
        }),
        success: false
      };
    }
  }

  const alternatePoolTag =
    poolAction?.kind === 'arm_smite'
      ? poolAction.smiteProfile.alternatePoolTag
      : poolAction?.kind === 'modal_allocation_buff'
        ? poolAction.extraUsePoolTag
        : poolAction?.kind === 'status_buff' ||
            poolAction?.kind === 'aoe_remove_negative_levels_turning' ||
            poolAction?.kind === 'animate_corpse_zone'
          ? (poolAction.alternatePoolTag ?? entry?.fuelPoolTag)
          : entry?.fuelPoolTag;
  const alternatePoolCost =
    poolAction?.kind === 'arm_smite'
      ? poolAction.smiteProfile.alternatePoolCost
      : poolAction?.kind === 'modal_allocation_buff'
        ? (poolAction.extraUsePoolCost ?? 3)
        : poolAction?.kind === 'status_buff' ||
            poolAction?.kind === 'aoe_remove_negative_levels_turning' ||
            poolAction?.kind === 'animate_corpse_zone'
          ? (poolAction.alternatePoolCost ?? entry?.fuelPoolCost ?? 1)
          : (entry?.fuelPoolCost ?? 1);
  const maxUses = entry?.max ?? resolvedDesc?.poolDesc.maxBase ?? 0;
  const isUnlimitedPool =
    ((entry?.unlimitedUses === true || resolvedDesc?.poolDesc.unlimitedUses === true) &&
      !(alternatePoolTag !== undefined && maxUses <= 0)) ||
    poolAction?.kind === 'spell_slot_sacrifice_buff' ||
    poolAction?.kind === 'shed_negative_level_will' ||
    poolAction?.kind === 'toggle_meta_breath' ||
    poolAction?.kind === 'reserve_save_or_condition';

  const consumeActionAndCharges = (
    baseState: GameState,
    spendCharge: boolean,
    chargeAmount = 1
  ): { readonly state: GameState; readonly allowed: boolean } => {
    const baseDnd = getDnD35EntityData(baseState, actorId);
    let nextBudget = baseDnd.actionBudget;
    if (baseState.engineMode === EngineMode.TurnBased || baseDnd.actionBudget !== undefined) {
      const activeBudget = baseDnd.actionBudget ?? hydrateEntityRoundActionBudget(baseState, actorId);
      const actionRes = consumeActionCostFromBudget(activeBudget, actionCost);
      if (!actionRes.allowed) {
        return {
          state: reportActorActionBlocked(baseState, actorId, {
            headText: actionRes.shortLabel ?? 'No Action',
            logMessage: `${label}: ${actionRes.reason ?? `No ${actionCost} action remaining this round.`}`
          }),
          allowed: false
        };
      }
      nextBudget = actionRes.budget;
    }

    let next = baseState;
    if (spendCharge) {
      const currentPools = getComponent(baseState, actorId, ComponentType.ResourcePool) as
        ResourcePoolComponent | undefined;
      const curEntry = currentPools?.pools[poolId];
      if (curEntry && curEntry.current > 0) {
        const consumed = consumeResourcePool(next, actorId, poolId, chargeAmount);
        if (!consumed.allowed) {
          return {
            state: reportActorActionBlocked(baseState, actorId, {
              headText: maxUses > 0 ? `0/${maxUses} Uses` : '0 Uses',
              logMessage: `${label}: Unable to expend pool charge.`
            }),
            allowed: false
          };
        }
        next = consumed.state;
      } else if (alternatePoolTag) {
        const tagIds = collectPoolIdsMatchingTag(baseDnd, alternatePoolTag, sysContent);
        const compIds = Object.entries(currentPools?.pools ?? {})
          .filter(([, entryObj]) => entryObj.poolTags?.includes(alternatePoolTag))
          .map(([id]) => id);
        const matchingIds = orderPoolIdsWithPreference(
          new Set<string>([...tagIds, ...compIds]),
          options?.preferredPoolId
        );
        const totalAvailable = matchingIds.reduce((sum, mid) => sum + (currentPools?.pools[mid]?.current ?? 0), 0);
        if (totalAvailable < alternatePoolCost) {
          return {
            state: reportActorActionBlocked(baseState, actorId, {
              headText: `${totalAvailable}/${alternatePoolCost} Uses`,
              logMessage: `${label}: Requires ${alternatePoolCost} uses of ${alternatePoolTag} (only ${totalAvailable} available).`
            }),
            allowed: false
          };
        }
        let remainingToSpend = alternatePoolCost;
        for (const mid of matchingIds) {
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
      } else {
        return {
          state: reportActorActionBlocked(baseState, actorId, {
            headText: maxUses > 0 ? `0/${maxUses} Uses` : '0 Uses',
            logMessage: `${label}: No uses remaining.`
          }),
          allowed: false
        };
      }
    }

    if (actionCostRes.appliedOverrideFuelPoolId !== undefined) {
      const fuelId = actionCostRes.appliedOverrideFuelPoolId;
      const fuelCost = actionCostRes.appliedOverrideFuelPoolCost ?? 1;
      const fuelConsumed = consumeResourcePool(next, actorId, fuelId, fuelCost);
      if (!fuelConsumed.allowed) {
        return {
          state: reportActorActionBlocked(baseState, actorId, {
            headText: `Requires ${fuelCost} ${fuelId}`,
            logMessage: `${label}: Requires ${fuelCost} use(s) of ${fuelId}.`
          }),
          allowed: false
        };
      }
      next = fuelConsumed.state;
    }

    if (nextBudget !== undefined) {
      const latestDnd = getDnD35EntityData(next, actorId);
      next = setDnD35EntityData(next, actorId, { ...latestDnd, actionBudget: nextBudget });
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
    return { state: next, allowed: true };
  };

  if (poolAction?.kind === 'wild_shape') {
    const wsLevel = Math.max(
      1,
      dndData.scalingPools?.[poolAction.levelSourceId] ??
        (resolvedDesc?.owningClassId
          ? dndData.tracks.find((t) => t.trackId === resolvedDesc.owningClassId)?.levels
          : undefined) ??
        getEffectiveActorLevel(dndData)
    );
    const hadWildOverlay = hasPropertyOverlaySource(state, actorId, 'wild_shape:');
    const wsResult = executeWildShapePoolActivation({
      state,
      actorId,
      druidLevel: wsLevel,
      races: sysContent?.races ?? {},
      label,
      allowedCreatureTypes: poolAction.allowedCreatureTypes,
      consumeActionAndCharge: consumeActionAndCharges
    });
    if (!wsResult.success) return wsResult;
    let finalState = syncDnD35eActorSpatialFootprint(wsResult.state, actorId);
    if (!hadWildOverlay && poolAction.healPerRestoredHd > 0) {
      const hdHeal = getEffectiveActorLevel(dndData) * poolAction.healPerRestoredHd;
      finalState = applyDnD35eHealingToActor(finalState, actorId, hdHeal, { sourceKind: 'pool' }).state;
    }
    return { state: finalState, success: true };
  }

  const hasOwnCharges = (entry?.current ?? 0) > 0;
  const matchingAltIds = alternatePoolTag
    ? orderPoolIdsWithPreference(
        new Set<string>([
          ...collectPoolIdsMatchingTag(dndData, alternatePoolTag, sysContent),
          ...Object.entries(poolComp?.pools ?? {})
            .filter(([, entryObj]) => entryObj.poolTags?.includes(alternatePoolTag))
            .map(([id]) => id)
        ]),
        options?.preferredPoolId
      )
    : [];
  const altTotalAvailable = alternatePoolTag
    ? matchingAltIds.reduce((sum, mid) => sum + (poolComp?.pools[mid]?.current ?? 0), 0)
    : 0;
  const hasAltCharges = alternatePoolTag !== undefined && altTotalAvailable >= alternatePoolCost;

  if (!isUnlimitedPool && !hasOwnCharges && !hasAltCharges) {
    if (alternatePoolTag && altTotalAvailable > 0) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: `${altTotalAvailable}/${alternatePoolCost} Uses`,
          logMessage: `${label}: Requires ${alternatePoolCost} uses of ${alternatePoolTag} (only ${altTotalAvailable} available).`
        }),
        success: false
      };
    }
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: maxUses > 0 ? `0/${maxUses} Uses` : '0 Uses',
        logMessage: `${label}: No uses remaining.`
      }),
      success: false
    };
  }

  if (poolAction?.kind === 'melee_touch_hp_threshold_death') {
    const preflight = resolveMeleeTouchDeathTarget(state, actorId, poolAction, label, options);
    if (!preflight.ok) {
      return {
        state: addMessage(state, preflight.message, MessageLogCategory.System),
        success: false
      };
    }
  }
  if (poolAction?.kind === 'melee_save_or_effect') {
    const preflight = resolveMeleeSaveOrEffectTarget(state, actorId, poolAction, label, options);
    if (!preflight.ok) {
      return {
        state: addMessage(state, preflight.message, MessageLogCategory.System),
        success: false
      };
    }
  }

  let chargeAmountToSpend = 1;
  if (poolAction?.kind === 'self_heal' && poolAction.consumeActualHealedAmount === true) {
    const healTargetRes = resolvePoolRecipientTarget(
      state,
      actorId,
      poolAction.targetMode,
      poolAction.rangeFt,
      options?.targetEntityId,
      { allowDyingAlly: true }
    );
    if (!healTargetRes.valid) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Invalid Target',
          logMessage: `${label}: ${healTargetRes.reason ?? 'No valid ally target in range.'}`
        }),
        success: false
      };
    }
    const recId = healTargetRes.recipientId ?? actorId;
    const recFighter = getComponent(state, recId, ComponentType.Fighter) as FighterComponent | undefined;
    const recBuf = getComponent(state, recId, ComponentType.DelayedDamageBuffer) as
      DelayedDamageBufferComponent | undefined;
    const recDag = evaluateDnD35eEntityDAG(state, recId);
    const effectiveRecMaxHp = recFighter ? Math.max(recFighter.maxHp, recDag?.dagResult.maxHp ?? recFighter.maxHp) : 0;
    const missingHp = recFighter ? Math.max(0, effectiveRecMaxHp - recFighter.hp) + (recBuf?.bufferedAmount ?? 0) : 0;
    if (!recFighter || missingHp <= 0) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Full HP',
          logMessage: `${label}: Target is already at full HP.`
        }),
        success: false
      };
    }
    const avail = entry?.current ?? 0;
    chargeAmountToSpend = Math.min(avail, missingHp);
    if (chargeAmountToSpend <= 0) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: maxUses > 0 ? `0/${maxUses} Uses` : '0 Uses',
          logMessage: `${label}: No healing points remaining.`
        }),
        success: false
      };
    }
  }

  const step = consumeActionAndCharges(state, !isUnlimitedPool, chargeAmountToSpend);
  if (!step.allowed) return { state: step.state, success: false };
  let nextState = step.state;

  if (poolAction) {
    const resolvedPoolTags = entry?.poolTags ?? resolvedDesc?.poolDesc.poolTags ?? [];
    return {
      state: executeDeclarativePoolAction(
        nextState,
        actorId,
        poolId,
        label,
        poolAction,
        resolvedDesc?.owningClassId,
        sacrificePlan,
        options,
        resolvedPoolTags,
        chargeAmountToSpend
      ),
      success: true
    };
  }

  const buffStatusId = `pool_${normalizedId}_active`;
  nextState = applyStatusEffect(nextState, actorId, buffStatusId, POOL_BUFF_DURATION_ROUNDS, actorId);
  nextState = addFloatingText(nextState, actorId, label.toUpperCase(), '#ffd166');
  const activationMsg = `Activated ${label} (${Math.max(0, (entry?.current ?? 1) - 1)}/${entry?.max ?? 1} uses remaining).`;
  return {
    state: addMessage(nextState, activationMsg, MessageLogCategory.System),
    success: true
  };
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
 *
 * @param params - Monk levels, other levels, and bonus use modifiers.
 * @returns Total daily Stunning Fist uses.
 */
export function computeStunningFistDailyUses(params: ComputeStunningFistDailyUsesParams): number {
  return Math.max(
    0,
    params.monkLevels + Math.floor(Math.max(0, params.otherLevels) / 4) + (params.extraStunningModifiers ?? 0)
  );
}

/**
 * Parameters for resolving a pre-attack Stunning Fist declaration and on-hit Fortitude save.
 */
export interface ResolveStunningFistStrikeParams {
  /** Remaining daily uses of Stunning Fist before declaring the strike. */
  readonly currentUses: number;
  /** Whether the unarmed attack roll hit the target. */
  readonly attackHit: boolean;
  /** Attacker's total Hit Dice / character level. */
  readonly attackerHd: number;
  /** Attacker's Wisdom modifier. */
  readonly wisMod: number;
  /** Optional bonus to Stunning Fist save DC (e.g., Ability Focus +2). */
  readonly specialAbilityDcBonus?: number;
  /** Target's Fortitude save modifier. */
  readonly targetFortSaveMod: number;
  /** Target's semantic tags / immunities (construct, undead, plant, elemental, ooze, incorporeal, immune:stun, immune:stunning, immune:critical_hits). */
  readonly targetTags?: ReadonlyArray<string>;
  /** Optional explicit target immunities list (`DnD35EntityData.immunities`). */
  readonly targetImmunities?: ReadonlyArray<string>;
  /** Optional deterministic d20 roll for the target's Fortitude save. */
  readonly forcedSaveRoll?: number;
}

/**
 * Result of resolving a Stunning Fist strike declaration.
 */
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
 *
 * @param params - Stunning Fist strike parameters.
 * @returns Updated remaining uses, save DC, immunity check, and stun outcome.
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

  // Use is consumed on declaration prior to attack roll, even if the attack misses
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
 * daily uses in `ResourcePoolComponent` (`stunning_fist`), invoking {@link resolveStunningFistStrike},
 * and applying the `'stunned'` condition on a failed Fortitude save.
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
  const specialAbilityDcBonus =
    dcMods.length > 0
      ? resolveTypedModifiers(dcMods, {
          selfTags: attackerDag.selfTags,
          effectTags: ['ability:stunning_fist']
        })
      : 0;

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

  const monkLevels = (attackerDnd.tracks ?? [])
    .filter((t) => t.trackId === 'monk')
    .reduce((sum, t) => sum + t.levels, 0);
  const otherLevels = Math.max(0, totalHd - monkLevels);
  const extraUseMods = (attackerDag.statModifiers ?? []).filter((m) => m.targetStat === 'stunning_fist_uses');
  const extraStunningModifiers =
    extraUseMods.length > 0 ? resolveTypedModifiers(extraUseMods, { selfTags: attackerDag.selfTags }) : 0;
  const computedMax = Math.max(
    1,
    computeStunningFistDailyUses({
      monkLevels,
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
