import { AttackDeliveryKind } from '../../../constants/friendly_fire.constants.ts';
import { CONSOLE_EFFECT_TAG } from '../../../constants/protocol_keys.constants.ts';
import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { canAttackHarmTarget } from '../../../systems/combat/friendly_fire.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type DamageComponent,
  type FighterComponent,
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
import { hydrateEntityRoundActionBudget } from '../cartridge/dnd35e_turn_budget.ts';
import { buildBypassTag, DND35E_SCALING_POOL_KEY, DR_BYPASS_KEY } from '../constants/protocol_keys.constants.ts';
import { collectPoolIdsMatchingTag } from '../magic/spell_cast_helpers.ts';
import { computeClassLevelSlotSummaries, reconcilePreparedSlots } from '../magic/spellbook_slots.ts';
import { evaluateDiceExpression, rollD20 } from '../math/dice.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import {
  findActorResourcePoolDescriptor,
  findSystemResourcePoolDescriptor,
  resolveResourcePoolActionCost
} from '../progression/ledger_resource_pools.ts';
import { applyNegativeLevelsToActor } from '../level_ledger.ts';
import { evaluateSpatialCoverInState } from '../spatial/cover_senses.ts';
import {
  measureFootprintToFootprintDistanceFt,
  syncDnD35eActorSpatialFootprint
} from '../spatial/footprint_resolver.ts';
import { resolveTypedModifiers, resolveTypedModifiersWithBreakdown } from '../modifiers/stacking_engine.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type {
  AbilityId,
  DnD35ClassSpellbookState,
  DnD35EntityData,
  StatModifier,
  TemporaryDamageReductionEntry
} from '../types/dnd35e.types.ts';
import {
  getDnD35SystemContent,
  type DnD35PoolActionDescriptor,
  type DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { executeWildShapePoolActivation } from '../wild_shape.ts';
import { executeDragonBreathWeaponMode, executeMetaBreathToggle } from './breath_weapon_resolver.ts';
import { executeImmediateSelfStatusReaction, initiateImmediateEvadeTeleportTargeting } from './immediate_reactions.ts';
import { applyDnD35eHealingToActor } from './maneuver_healing.ts';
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

/** Minimum total HD on a lay-on-hands / healing pool fallback (`2`). */
const HEAL_POOL_FALLBACK_MULTIPLIER = 2;

/** Duration in rounds that an armed Smite status persists before expiring if unused (`2`). */
const ARMED_SMITE_DURATION_ROUNDS = 2;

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

function getEffectiveTurningLevel(
  dndData: DnD35EntityData,
  statModifiers: ReadonlyArray<StatModifier> = [],
  selfTags: ReadonlyArray<string> = []
): number {
  const poolLvl =
    dndData.scalingPools?.[DND35E_SCALING_POOL_KEY.TurnUndeadEffectiveLevel] ??
    dndData.scalingPools?.[DND35E_SCALING_POOL_KEY.LegacyTurnUndeadLevel];
  const clericTrack = dndData.tracks.find((t) => t.trackId === 'cleric');
  const baseLevel =
    poolLvl !== undefined && poolLvl > 0
      ? poolLvl
      : clericTrack && clericTrack.levels > 0
        ? clericTrack.levels
        : getEffectiveActorLevel(dndData);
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

function isTargetUndead(state: GameState, targetId: EntityId): { readonly undead: boolean; readonly hd: number } {
  const targetData = getDnD35EntityData(state, targetId);
  const creatureType = targetData.creatureType?.toLowerCase() ?? '';
  const hasUndeadTag =
    creatureType === 'undead' ||
    (targetData.subtypes?.some((t) => t.toLowerCase().includes('undead')) ?? false) ||
    targetData.raceId?.toLowerCase().includes('undead') === true ||
    targetData.abilityScores?.con?.base === null;

  const isConstruct = creatureType === 'construct';
  const undead = creatureType === 'undead' || (hasUndeadTag && !isConstruct);
  const hd = Math.max(
    1,
    targetData.tracks.reduce((sum, t) => sum + t.levels, 0)
  );
  return { undead, hd };
}

function resolveTurnUndeadPool(
  state: GameState,
  actorId: EntityId,
  poolId: string,
  abilityLabel: string,
  explicitGreaterTurning?: boolean
): GameState {
  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  const dag = evaluateDnD35eEntityDAG(state, actorId);
  const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
  const chaMod = dag?.dagResult.effectiveAbilityModifiers.cha ?? 0;
  const turningLevel = getEffectiveTurningLevel(
    dndData,
    dag?.statModifiers ?? dndData.statModifiers ?? [],
    dag?.selfTags ?? []
  );
  const isGreaterTurning = explicitGreaterTurning === true || poolId.includes('greater');

  const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, TURN_UNDEAD_RANGE_FT, [
    'pool_action:turning'
  ]);
  const checkRoll = rollD20('ability_check', chaMod);
  const maxHdAffected = turningLevel + computeTurnCheckMaxHdDelta(checkRoll.total);
  const dmgRoll = evaluateDiceExpression(TURNING_DAMAGE_DICE);
  let remainingHdBudget = Math.max(0, dmgRoll.total + turningLevel * TURNING_DAMAGE_PER_LEVEL + chaMod);

  let nextState = addMessage(
    state,
    `${abilityLabel}: Turning check ${checkRoll.total} (up to ${maxHdAffected} HD), Turning damage ${remainingHdBudget} HD within ${effectiveRangeFt} ft.`,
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
    readonly hd: number;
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

    const undeadCheck = isTargetUndead(nextState, candId);
    if (!undeadCheck.undead) continue;

    candidates.push({
      id: candId,
      distFt,
      hd: undeadCheck.hd,
      name: resolveEntityDisplayName(nextState, candId, `Undead #${candId}`)
    });
  }

  // Turn closest eligible undead first (PHB p. 159)
  candidates.sort((a, b) => a.distFt - b.distFt || a.hd - b.hd);

  let affectedCount = 0;
  for (const cand of candidates) {
    if (cand.hd > maxHdAffected || cand.hd > remainingHdBudget) continue;
    remainingHdBudget -= cand.hd;
    affectedCount += 1;

    const destroyThreshold = Math.floor(turningLevel / TURN_UNDEAD_DESTROY_DIVISOR);
    if (isGreaterTurning || cand.hd <= destroyThreshold) {
      const targetFighter = getComponent(nextState, cand.id, ComponentType.Fighter) as FighterComponent | undefined;
      if (targetFighter) {
        nextState = addComponent(nextState, cand.id, { ...targetFighter, hp: 0 });
      }
      nextState = addComponent(nextState, cand.id, { type: ComponentType.Death, killerId: actorId });
      nextState = addFloatingText(nextState, cand.id, 'DESTROYED!', '#f1c40f');
      nextState = addMessage(
        nextState,
        `${cand.name} (${cand.hd} HD) is destroyed by radiant turning energy!`,
        MessageLogCategory.CombatHit
      );
    } else {
      nextState = applyStatusEffect(nextState, cand.id, 'turned', TURNED_DURATION_ROUNDS, actorId);
      nextState = applyStatusEffect(nextState, cand.id, 'stun', 1, actorId);
      nextState = addFloatingText(nextState, cand.id, 'TURNED!', '#ffeaa7');
      nextState = addMessage(
        nextState,
        `${cand.name} (${cand.hd} HD) recoils in terror (Turned for ${TURNED_DURATION_ROUNDS} rounds)!`,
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

function executeDeclarativePoolAction(
  state: GameState,
  actorId: EntityId,
  poolId: string,
  label: string,
  action: DnD35PoolActionDescriptor,
  owningClassId: string | undefined,
  sacrificePlan: SacrificeSlotPlan | undefined,
  options?: ResourcePoolExecutionOptions
): GameState {
  const dag = evaluateDnD35eEntityDAG(state, actorId);
  const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;

  switch (action.kind) {
    case 'turn_or_rebuke_undead':
      return resolveTurnUndeadPool(state, actorId, poolId, label, action.isGreaterTurning);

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
        ...(poolId.includes('turn') || poolId.includes('rebuke') ? ['pool_action:turning'] : [])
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
      const isBardic =
        poolId.includes('bardic') ||
        poolId.includes('inspire') ||
        poolId.includes('song') ||
        poolId.includes('music') ||
        action.effectTags.includes('bardic_music');
      const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, action.rangeFt, [
        'pool_action:aoe_ally_buff',
        ...action.effectTags,
        ...(isBardic ? ['pool_action:bardic_music'] : [])
      ]);
      const sourcePath = `pool:${poolId}/${action.statusId}`;
      const statusMods: ReadonlyArray<StatModifier> = action.modifiers.map((m) => ({
        targetStat: m.target,
        value: m.value,
        ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
        bonusType: m.type,
        sourceId: `${poolId}:${m.id}`,
        sourcePath: `${sourcePath}/${m.id}`,
        origin: 'ex',
        ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
        ...(m.condition !== undefined ? { condition: m.condition } : {})
      }));

      let affected = 0;
      for (const candId of nextState.entities) {
        const fighter = getComponent(nextState, candId, ComponentType.Fighter) as FighterComponent | undefined;
        const candPos = getComponent(nextState, candId, ComponentType.Position) as PositionComponent | undefined;
        if (!fighter || fighter.hp <= 0 || !candPos) continue;
        if (candId !== actorId && isHostile(nextState, actorId, candId)) continue;
        if (candId === actorId && !action.includeSelf) continue;

        if (actorPos) {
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
        const cleanedMods = revokeModifiersByPathPrefix(candDnd.statModifiers ?? [], sourcePath);
        nextState = setDnD35EntityData(nextState, candId, {
          ...candDnd,
          statModifiers: [...cleanedMods, ...statusMods]
        });
        nextState = applyStatusEffect(nextState, candId, action.statusId, action.durationRounds, actorId, undefined, {
          displayName: label,
          sourcePath,
          replaceExisting: true,
          polarity: 'buff'
        });
        affected += 1;
      }
      return addMessage(
        nextState,
        `${label} inspires ${affected} ally(ies) for ${action.durationRounds} round(s).`,
        MessageLogCategory.System
      );
    }

    case 'self_heal': {
      const fighter = getComponent(state, actorId, ComponentType.Fighter) as FighterComponent | undefined;
      if (!fighter) return state;
      let amount = 1;
      if (action.healFormula === 'character_level') {
        amount = getEffectiveActorLevel(dndData);
      } else if (action.healFormula === 'class_level') {
        amount = owningClassId
          ? Math.max(1, dndData.tracks.find((t) => t.trackId === owningClassId)?.levels ?? 1)
          : getEffectiveActorLevel(dndData);
      } else {
        const abId: AbilityId = action.abilityId ?? 'cha';
        const abMod = Math.max(1, dag?.dagResult.effectiveAbilityModifiers[abId] ?? 1);
        amount = Math.max(1, getEffectiveActorLevel(dndData) * abMod);
      }
      const healRes = applyDnD35eHealingToActor(state, actorId, amount);
      const nextFighter = getComponent(healRes.state, actorId, ComponentType.Fighter) as FighterComponent | undefined;
      return addMessage(
        healRes.state,
        `${label} restores ${healRes.hpRestored} HP${healRes.bufferReduced > 0 ? ` and reduces delayed damage by ${healRes.bufferReduced}` : ''} (${nextFighter?.hp ?? fighter.hp}/${fighter.maxHp}).`,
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

      const isEvil = (rawDnd.alignment ?? '').endsWith('E');
      const bonusType = isEvil
        ? (action.bonusTypeByAlignment?.evil ?? 'profane')
        : (action.bonusTypeByAlignment?.other ?? 'sacred');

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
      const sourcePath = `pool:${poolId}/${action.statusId}`;
      const rawDnd = getDnD35EntityData(state, actorId);
      const cleanedMods = revokeModifiersByPathPrefix(rawDnd.statModifiers ?? [], sourcePath);
      const buffMods: ReadonlyArray<StatModifier> = action.modifiers.map((m) => ({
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
      let nextState =
        buffMods.length > 0 || cleanedMods.length !== (rawDnd.statModifiers ?? []).length
          ? setDnD35EntityData(state, actorId, { ...rawDnd, statModifiers: [...cleanedMods, ...buffMods] })
          : state;
      nextState = applyStatusEffect(nextState, actorId, action.statusId, action.durationRounds, actorId, undefined, {
        displayName: label,
        sourcePath,
        replaceExisting: true,
        polarity: 'buff'
      });
      return addMessage(nextState, `Activated ${label} (${action.durationRounds} rounds).`, MessageLogCategory.System);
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

    case 'failed_save_reroll':
    case 'immediate_self_status':
    case 'immediate_evade_teleport':
      return addMessage(state, `${label} triggers through its immediate reaction handler.`, MessageLogCategory.System);

    case 'ranged_touch_ray': {
      const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, action.rangeFt, [
        'pool_action:ranged_touch_ray'
      ]);
      const totalHd = getEffectiveActorLevel(dndData);
      const diceCount = Math.min(action.maxDice, Math.max(1, Math.floor(totalHd / 2) * action.dicePerTwoHd));
      let bestTargetId = options?.targetEntityId;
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
      const bab = dag?.dagResult.attackBonus ?? 0;
      const touchAc = targetDag?.dagResult.acBreakdown.touchAC ?? 10;
      const atkRoll =
        options?.forcedSaveRoll !== undefined
          ? options.forcedSaveRoll + dexMod + bab
          : rollD20('attack', dexMod + bab).total;
      if (atkRoll < touchAc) {
        return addMessage(
          state,
          `${label}: Ranged touch attack (${atkRoll}) misses ${targetName} (Touch AC ${touchAc}).`,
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
            tags: ['ranged_touch', 'light_ray', action.damageType]
          }
        ]
      });
      nextState = addMessage(
        nextState,
        `${label}: Strikes ${targetName} (${atkRoll} vs Touch AC ${touchAc}) for ${dmgTotal} (${diceCount}d${action.dieSides}) damage!`,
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
      if (action.grantsDiseaseAndPoisonNeutralize) {
        const recDnd = getDnD35EntityData(nextState, recId);
        nextState = setDnD35EntityData(nextState, recId, {
          ...recDnd,
          conditions: recDnd.conditions.filter((c) => c !== 'diseased')
        });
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
  const actionCost = resolveResourcePoolActionCost(poolId, entry, sysContent);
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
        : poolAction?.kind === 'status_buff' || poolAction?.kind === 'aoe_remove_negative_levels_turning'
          ? poolAction.alternatePoolTag
          : entry?.fuelPoolTag;
  const alternatePoolCost =
    poolAction?.kind === 'arm_smite'
      ? poolAction.smiteProfile.alternatePoolCost
      : poolAction?.kind === 'modal_allocation_buff'
        ? (poolAction.extraUsePoolCost ?? 3)
        : poolAction?.kind === 'status_buff' || poolAction?.kind === 'aoe_remove_negative_levels_turning'
          ? (poolAction.alternatePoolCost ?? 1)
          : (entry?.fuelPoolCost ?? 1);
  const isUnlimitedPool =
    entry?.unlimitedUses === true ||
    resolvedDesc?.poolDesc.unlimitedUses === true ||
    poolAction?.kind === 'spell_slot_sacrifice_buff' ||
    poolAction?.kind === 'shed_negative_level_will' ||
    poolAction?.kind === 'toggle_meta_breath';

  const maxUses = entry?.max ?? resolvedDesc?.poolDesc.maxBase ?? 0;

  const consumeActionAndCharges = (
    baseState: GameState,
    spendCharge: boolean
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
        const consumed = consumeResourcePool(next, actorId, poolId, 1);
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

    if (nextBudget !== undefined) {
      const latestDnd = getDnD35EntityData(next, actorId);
      next = setDnD35EntityData(next, actorId, { ...latestDnd, actionBudget: nextBudget });
    }
    return { state: next, allowed: true };
  };

  if (normalizedId === 'wild_shape') {
    const druidLevel = Math.max(
      1,
      dndData.scalingPools?.['wild_shape_level'] ??
        dndData.tracks.find((t) => t.trackId === 'druid')?.levels ??
        getEffectiveActorLevel(dndData)
    );
    const wsResult = executeWildShapePoolActivation({
      state,
      actorId,
      druidLevel,
      races: sysContent?.races ?? {},
      label,
      consumeActionAndCharge: consumeActionAndCharges
    });
    return wsResult.success
      ? { state: syncDnD35eActorSpatialFootprint(wsResult.state, actorId), success: true }
      : wsResult;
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

  const step = consumeActionAndCharges(state, !isUnlimitedPool);
  if (!step.allowed) return { state: step.state, success: false };
  let nextState = step.state;

  if (poolAction) {
    return {
      state: executeDeclarativePoolAction(
        nextState,
        actorId,
        poolId,
        label,
        poolAction,
        resolvedDesc?.owningClassId,
        sacrificePlan,
        options
      ),
      success: true
    };
  }

  if (normalizedId.includes('turn') || normalizedId.includes('rebuke')) {
    return {
      state: resolveTurnUndeadPool(nextState, actorId, normalizedId, label),
      success: true
    };
  }

  if (normalizedId.includes('lay_on_hands') || normalizedId.includes('wholeness') || normalizedId.includes('heal')) {
    const fighter = getComponent(nextState, actorId, ComponentType.Fighter) as FighterComponent | undefined;
    if (fighter) {
      const dag = evaluateDnD35eEntityDAG(nextState, actorId);
      const chaMod = Math.max(1, dag?.dagResult.effectiveAbilityModifiers.cha ?? 1);
      const level = getEffectiveActorLevel(dndData);
      const healAmount = Math.max(HEAL_POOL_FALLBACK_MULTIPLIER, level * chaMod);
      const healRes = applyDnD35eHealingToActor(nextState, actorId, healAmount);
      nextState = healRes.state;
      const postFighter = getComponent(nextState, actorId, ComponentType.Fighter) as FighterComponent | undefined;
      const curHp = postFighter?.hp ?? fighter.hp;
      const delaySuffix = healRes.bufferReduced > 0 ? ` (-${healRes.bufferReduced} delayed pool)` : '';
      nextState = addMessage(
        nextState,
        `${label} restores ${healRes.hpRestored} HP${delaySuffix} (${curHp}/${fighter.maxHp}).`,
        MessageLogCategory.System
      );
      return { state: nextState, success: true };
    }
  }

  const hasHealingHymn =
    (dndData.activeClassFeatures ?? []).includes('healing_hymn') ||
    (dndData.feats ?? []).includes('healing_hymn') ||
    normalizedId === 'healing_hymn';

  let buffStatusId: string;
  if (normalizedId.includes('rage')) {
    buffStatusId = 'rage_active';
  } else if (normalizedId === 'healing_hymn' || (normalizedId === 'bardic_music' && hasHealingHymn)) {
    buffStatusId = 'healing_hymn_active';
  } else {
    buffStatusId = `pool_${normalizedId}_active`;
  }
  nextState = applyStatusEffect(nextState, actorId, buffStatusId, POOL_BUFF_DURATION_ROUNDS, actorId);
  nextState = addFloatingText(nextState, actorId, label.toUpperCase(), '#ffd166');
  const activationMsg =
    buffStatusId === 'healing_hymn_active'
      ? `Activated ${label} (${Math.max(0, (entry?.current ?? 1) - 1)}/${entry?.max ?? 1} uses remaining): Healing spells within 30 ft are empowered.`
      : `Activated ${label} (${Math.max(0, (entry?.current ?? 1) - 1)}/${entry?.max ?? 1} uses remaining).`;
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
  /** Target's semantic tags / immunities (construct, undead, plant, elemental, ooze, incorporeal, immune:stun, immune:critical). */
  readonly targetTags?: ReadonlyArray<string>;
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
  const targetImmune = tags.some(
    (t) =>
      t === 'immune:stun' ||
      t === 'immune:critical' ||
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
