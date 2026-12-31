import { AttackDeliveryKind } from '../../../../constants/friendly_fire.constants.ts';
import { getComponent } from '../../../../core/ecs/ecs_core.ts';
import { canAttackHarmTarget } from '../../../../systems/combat/friendly_fire.ts';
import { matchesEntityTagCondition } from '../../../../systems/reaction.system.ts';
import { ComponentType, type FighterComponent, type PositionComponent } from '../../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import { isHostile } from '../../../../utils/faction.ts';
import { getTileDefAt, isInMapBounds } from '../../../../map/map_accessor.ts';
import { evaluateDnD35eEntityDAG } from '../../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_SCALING_POOL_KEY } from '../../constants/protocol_keys.constants.ts';
import { computeClassLevelSlotSummaries, reconcilePreparedSlots } from '../../magic/spellbook_slots.ts';
import { resolveDynamicModifierValues } from '../../modifiers/dynamic_formulas.ts';
import { resolveTypedModifiers, resolveTypedModifiersWithBreakdown } from '../../modifiers/stacking_engine.ts';
import { evaluateSpatialCoverInState } from '../../spatial/cover_senses.ts';
import { measureFootprintToFootprintDistanceFt } from '../../spatial/footprint_resolver.ts';
import { getDnD35EntityData } from '../../srd_registry.ts';
import type { BonusType, DnD35ClassSpellbookState, DnD35EntityData, StatModifier } from '../../types/dnd35e.types.ts';
import type { DnD35PoolActionDescriptor, DnD35SystemContent } from '../../types/dnd35e_system.types.ts';
import type { PoolActionKind } from '../pool_action_descriptors.ts';

/** Maximum burst range of Turn/Rebuke Undead in feet (`60 ft`, PHB p. 159). */
export const TURN_UNDEAD_RANGE_FT = 60;

/** Undead with HD <= floor(turningLevel / 2) are destroyed rather than turned (PHB p. 159). */
export const TURN_UNDEAD_DESTROY_DIVISOR = 2;

/** Duration of Turned status effect in combat rounds (`10` rounds = 1 minute). */
export const TURNED_DURATION_ROUNDS = 10;

/** Default duration for activated pool buff effects (`5` rounds). */
export const POOL_BUFF_DURATION_ROUNDS = 5;

/** Turning Check table threshold step (`3` per +/-1 HD shift). */
export const TURNING_CHECK_STEP = 3;

/** Baseline turning check threshold yielding `+0` HD delta (`10`). */
export const TURNING_CHECK_BASELINE = 10;

/** Minimum/maximum turning check relative HD shift (`-4` to `+4`). */
export const TURNING_CHECK_MAX_DELTA = 4;

/** Turning damage dice expression (`2d6`). */
export const TURNING_DAMAGE_DICE = '2d6';

/** Bonus to turning damage per effective turning level (`+1`). */
export const TURNING_DAMAGE_PER_LEVEL = 1;

/** Duration in rounds that an armed Smite status persists before expiring if unused (`2`). */
export const ARMED_SMITE_DURATION_ROUNDS = 2;

/** Overkill padding added above target HP when a Death Touch threshold succeeds so death pipeline fires cleanly. */
export const LETHAL_DEATH_TOUCH_OVERKILL = 15;

/** Default semantic tag predicate matching Undead creatures for turning/rebuking actions. */
export const DEFAULT_TURN_UNDEAD_CONDITION = { targetTagsAll: ['type:undead'] } as const;

/** Default summoned base race fallback when animating an unrecognized corpse entry. */
export const DEFAULT_ANIMATED_CORPSE_RACE_ID = 'human';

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

/** Planned spell-slot sacrifice produced during validation. */
export interface SacrificeSlotPlan {
  readonly classId: string;
  readonly slotLevel: number;
  readonly updatedBook: DnD35ClassSpellbookState;
}

/** Context passed to a polymorphic `PoolActionUnit.validate(...)` call. */
export interface PoolActionValidationContext<K extends PoolActionKind = PoolActionKind> {
  readonly state: GameState;
  readonly actorId: EntityId;
  readonly poolId: string;
  readonly label: string;
  readonly action: Extract<DnD35PoolActionDescriptor, { readonly kind: K }>;
  readonly owningClassId: string | undefined;
  readonly poolTags: ReadonlyArray<string>;
  readonly options: ResourcePoolExecutionOptions | undefined;
  readonly dndData: DnD35EntityData;
  readonly sysContent: DnD35SystemContent | undefined;
  readonly actionCost: string;
  readonly availableOwnCharges: number;
}

/** Result returned by `PoolActionUnit.validate(...)`. */
export type PoolActionValidationResult =
  | {
      readonly ok: true;
      readonly chargeAmountToSpend?: number;
      readonly skipStandardCostAndCommit?: boolean;
      readonly sacrificePlan?: SacrificeSlotPlan;
      readonly recipientId?: EntityId;
    }
  | {
      readonly ok: false;
      readonly state: GameState;
    };

/** Context passed to a polymorphic `PoolActionUnit.execute(...)` call. */
export interface PoolActionExecutionContext<K extends PoolActionKind = PoolActionKind> {
  readonly state: GameState;
  readonly actorId: EntityId;
  readonly poolId: string;
  readonly label: string;
  readonly action: Extract<DnD35PoolActionDescriptor, { readonly kind: K }>;
  readonly owningClassId: string | undefined;
  readonly poolTags: ReadonlyArray<string>;
  readonly options: ResourcePoolExecutionOptions | undefined;
  readonly sacrificePlan: SacrificeSlotPlan | undefined;
  readonly consumedChargeAmount: number | undefined;
  readonly actionCost: string;
}

/** Result returned by `PoolActionUnit.execute(...)`. */
export interface PoolActionExecutionResult {
  readonly state: GameState;
  readonly success: boolean;
}

/**
 * Self-contained polymorphic unit for a single `PoolAction['kind']`.
 * Bundles its own pre-commit validation and execution logic (`unit.validate(...)` / `unit.execute(...)`)
 * so callers dispatch through `POOL_ACTION_UNITS[action.kind]` with zero scattered switches.
 */
export interface PoolActionUnit<K extends PoolActionKind = PoolActionKind> {
  readonly kind: K;
  readonly validate?: (ctx: PoolActionValidationContext<K>) => PoolActionValidationResult;
  readonly execute: (ctx: PoolActionExecutionContext<K>) => PoolActionExecutionResult;
}

/**
 * Scales a `XdY` dice-per-level expression by `level` (minimum 1).
 */
export function scaleDicePerLevelExpression(dicePerLevel: string, level: number): string {
  const safeLevel = Math.max(1, level);
  const match = /^(\d+)d(\d+)$/i.exec(dicePerLevel.trim());
  if (match) {
    const count = Number(match[1]) * safeLevel;
    const sides = Number(match[2]);
    return `${count}d${sides}`;
  }
  return `${safeLevel}${dicePerLevel}`;
}

/**
 * Resolves an actor's effective range in feet for a pool-activated ability after applying
 * conditional `pool_action_range_multiplier` StatModifiers (e.g., Ranged Inspiration `x2`, `B3.11`).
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

/** Sums all progression track levels for an actor (minimum 1). */
export function getEffectiveActorLevel(dndData: DnD35EntityData): number {
  let total = 0;
  for (const track of dndData.tracks) {
    total += track.levels;
  }
  return Math.max(1, total);
}

/** Computes effective turning level from scaling pools and `effective_turning_level` modifiers. */
export function getEffectiveTurningLevel(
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

/** Computes turning check HD delta from total check result (`-4` to `+4`, PHB p. 159). */
export function computeTurnCheckMaxHdDelta(checkTotal: number): number {
  if (checkTotal <= 0) return -TURNING_CHECK_MAX_DELTA;
  const raw = Math.floor((checkTotal - TURNING_CHECK_BASELINE) / TURNING_CHECK_STEP);
  return Math.max(-TURNING_CHECK_MAX_DELTA, Math.min(TURNING_CHECK_MAX_DELTA, raw));
}

/** Orders pool IDs matching an alternate fuel tag with optional preferred ID first. */
export function orderPoolIdsWithPreference(matchingSet: ReadonlySet<string>, preferredPoolId?: string): string[] {
  const list = Array.from(matchingSet);
  if (preferredPoolId && list.includes(preferredPoolId)) {
    return [preferredPoolId, ...list.filter((id) => id !== preferredPoolId)];
  }
  return list;
}

/** Plans a spell-slot sacrifice without mutating `GameState`. */
export function planAndConsumeSpellSlotSacrifice(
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

/** Resolves evil-vs-other bonus type mapping against an actor's alignment. */
export function resolveBonusTypeByAlignment(
  alignment: string | undefined,
  map: { readonly evil: BonusType; readonly other: BonusType } | undefined,
  fallback: BonusType
): BonusType {
  if (!map) return fallback;
  const isEvil = (alignment ?? '').trim().toUpperCase().endsWith('E');
  return isEvil ? map.evil : map.other;
}

/** Resolves a self / chosen-ally / self-or-ally / chosen-enemy recipient target within range. */
export function resolvePoolRecipientTarget(
  state: GameState,
  actorId: EntityId,
  targetMode: 'self' | 'chosen_ally' | 'self_or_chosen_ally' | 'chosen_enemy',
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

  if (targetMode === 'chosen_enemy') {
    if (explicitTargetId === undefined) {
      return { valid: false, reason: 'Requires an explicit enemy target.' };
    }
    if (explicitTargetId === actorId) {
      return { valid: false, reason: 'Must target an enemy rather than yourself.' };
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
  const targetIsHostile = isHostile(state, actorId, candidateId);
  if (targetMode === 'chosen_enemy') {
    if (!targetIsHostile) {
      return { valid: false, reason: 'Must target a hostile creature with this ability.' };
    }
  } else if (targetIsHostile) {
    return { valid: false, reason: 'Cannot target a hostile creature with this ability.' };
  }

  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  const candPos = getComponent(state, candidateId, ComponentType.Position) as PositionComponent | undefined;
  if (actorPos && candPos) {
    const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, rangeFt, [
      targetMode === 'chosen_enemy' ? 'pool_action:enemy_target' : 'pool_action:ally_target'
    ]);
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

/** Shared melee footprint target resolver for melee touch death & melee save-or-effect actions. */
export function resolveMeleePoolTarget(
  state: GameState,
  actorId: EntityId,
  params: {
    readonly rangeFt: number;
    readonly effectTags: ReadonlyArray<string>;
    readonly rangeLabel: string;
    readonly requireUnarmed?: boolean;
  },
  label: string,
  options?: { readonly targetEntityId?: EntityId | undefined }
):
  | { readonly ok: true; readonly targetId: EntityId; readonly targetFighter: FighterComponent }
  | { readonly ok: false; readonly message: string } {
  if (params.requireUnarmed) {
    const actorDag = evaluateDnD35eEntityDAG(state, actorId);
    if (actorDag?.resolvedWeapons.primaryWeapon.isArmed === true) {
      return {
        ok: false,
        message: `${label}: Requires an unarmed strike (primary hand must be unarmed).`
      };
    }
  }
  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, params.rangeFt, params.effectTags);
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
          message: `${label}: Target is out of ${params.rangeLabel} (${distFt} ft > ${effectiveRangeFt} ft).`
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

/** Evaluates a reserve-feat formula against an actor's current live state. */
export function evaluateReserveFormulaLevel(
  poolId: string,
  formula: NonNullable<
    Extract<DnD35PoolActionDescriptor, { readonly kind: 'reserve_save_or_condition' }>['requiredReserveFormula']
  >,
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | undefined
): number {
  return (
    resolveDynamicModifierValues(
      [
        {
          targetStat: 'attack',
          value: 0,
          valueFormula: formula,
          bonusType: 'untyped',
          sourceId: poolId,
          sourcePath: `pool:${poolId}`,
          origin: 'su'
        }
      ],
      dndData,
      sysContent
    )[0]?.value ?? 0
  );
}

/** Finds an eligible living hostile target in range and line-of-effect for a reserve pool action. */
export function findReservePoolTarget(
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
