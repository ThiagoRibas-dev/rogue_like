import { addComponent, getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { DND35E_FEATURE_TAG, DND35E_STATUS_TAG, DND35E_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { getFactionRelation, isHostile } from '../../../utils/faction.ts';
import { isFlankingTarget } from './cover_senses.ts';
import {
  computeRectFootprintSquares,
  measureFootprintToFootprintDistanceFt,
  resolveActorMeleeReachBand
} from './footprint_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { projectDnD35ActorSemanticTags, resolveEntitySituationalTagContext } from '../semantic_tags.ts';
import { FEET_PER_GRID_SQUARE } from './grid_geometry.ts';
import type { DnD35EntityData, DnD35FlankingRelations } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';

/** Canonical status effect ID applied while an entity is actively flanking one or more targets. */
export const FLANKING_STATUS_ID = 'flanking';

/** Canonical status effect ID applied while an entity is being flanked by one or more attackers. */
export const FLANKED_STATUS_ID = 'flanked';

/** Canonical status effect ID applied by Ranger's Distracting Attack (`until start of attacker's next turn`). */
export const DISTRACTED_FLANKED_STATUS_ID = 'distracted_flanked';

/** Sentinel duration for geometry-synchronized flanking statuses (managed by `syncSpatialFlankingGraph`). */
const GEOMETRY_SYNC_STATUS_DURATION = 9999;

/** Minimum rogue-level advantage needed to out-flank Improved Uncanny Dodge (`4`). */
const UNCANNY_DODGE_OUTFLANK_MARGIN = 4;

/**
 * Removes a specific status effect by `effectId` from an entity's `StatusEffectsComponent`.
 */
export function removeStatusEffectById(
  state: GameState,
  entityId: EntityId,
  effectId: string,
  onlySourceEntityId?: EntityId
): GameState {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) return state;

  const filtered = statuses.activeEffects.filter((eff) => {
    if (eff.effectId !== effectId) return true;
    if (onlySourceEntityId !== undefined && eff.sourceEntityId !== onlySourceEntityId) return true;
    return false;
  });

  if (filtered.length === statuses.activeEffects.length) return state;
  if (filtered.length === 0) {
    return removeComponent(state, entityId, ComponentType.StatusEffects);
  }
  return addComponent(state, entityId, {
    type: ComponentType.StatusEffects,
    activeEffects: filtered
  });
}

function getActiveStatusIds(state: GameState, entityId: EntityId): ReadonlyArray<string> {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses) return [];
  return statuses.activeEffects.filter((e) => e.duration > 0).map((e) => e.effectId);
}

interface SpatialFootprintRef {
  readonly x: number;
  readonly y: number;
  readonly footprintWidth?: number | undefined;
  readonly footprintHeight?: number | undefined;
}

function canThreatenTarget(
  posA: SpatialFootprintRef,
  posB: SpatialFootprintRef,
  reachTiles: number,
  tagsA: ReadonlyArray<string>,
  dataA: DnD35EntityData
): boolean {
  if (reachTiles <= 0) {
    return false;
  }
  const conditions = dataA.conditions ?? [];
  if (
    conditions.includes('helpless') ||
    conditions.includes('paralyzed') ||
    conditions.includes('stunned') ||
    conditions.includes('unconscious') ||
    tagsA.includes('condition:helpless')
  ) {
    return false;
  }
  const distFt = measureFootprintToFootprintDistanceFt(
    posA.x,
    posA.y,
    posA.footprintWidth ?? 1,
    posA.footprintHeight ?? 1,
    posB.x,
    posB.y,
    posB.footprintWidth ?? 1,
    posB.footprintHeight ?? 1
  );
  return distFt <= reachTiles * FEET_PER_GRID_SQUARE;
}

function isDefenderImmuneToFlanking(
  defenderData: DnD35EntityData,
  defenderTags: ReadonlyArray<string>,
  attackerData: DnD35EntityData
): boolean {
  if (
    defenderTags.includes(DND35E_TRAIT_TAG.AllAroundVision) ||
    defenderTags.includes(DND35E_TRAIT_TAG.ImmuneFlanking) ||
    (defenderData.immunities?.includes('flanking') ?? false)
  ) {
    return true;
  }

  const hasImprovedUncannyDodge =
    defenderTags.includes(DND35E_FEATURE_TAG.ImprovedUncannyDodge) ||
    defenderTags.includes(DND35E_TRAIT_TAG.ImprovedUncannyDodge);
  if (!hasImprovedUncannyDodge) {
    return false;
  }

  const defTracks = defenderData.tracks ?? [];
  const defUncannyLvl =
    defenderData.scalingPools?.['uncanny_dodge_effective_level'] ?? defTracks.reduce((sum, t) => sum + t.levels, 0);
  const atkRogueLvl =
    attackerData.scalingPools?.['outflank_effective_level'] ??
    attackerData.scalingPools?.['uncanny_dodge_effective_level'] ??
    attackerData.scalingPools?.['sneak_attack_dice'] ??
    0;
  return atkRogueLvl < defUncannyLvl + UNCANNY_DODGE_OUTFLANK_MARGIN;
}

/**
 * Evaluates whether `attackerId` is flanking `defenderId`, accounting for:
 * - Standard 180-degree opposite-side geometry (`isFlankingTarget`)
 * - Target-side `status:distracted_flanked` (e.g., Ranger's *Distracting Attack*)
 * - Solo flanking (`trait:flank_alone` / `rule:flank_alone`)
 * - Offset / adjacent pair flanking (`trait:offset_flanking` / `trait:island_of_blades` / `trait:adaptable_flanker`)
 * - Defender flanking immunities (`trait:all_around_vision`, `improved_uncanny_dodge`)
 */
export function evaluateEntityFlankingTarget(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly attackerPos: SpatialFootprintRef;
  readonly defenderPos: SpatialFootprintRef;
  readonly attackerData: DnD35EntityData;
  readonly defenderData: DnD35EntityData;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags: ReadonlyArray<string>;
}): boolean {
  const {
    state,
    attackerId,
    defenderId,
    attackerPos,
    defenderPos,
    attackerData,
    defenderData,
    attackerSelfTags,
    defenderSelfTags
  } = params;

  if (attackerId === defenderId) return false;

  const attackerReachFt = resolveActorMeleeReachBand(state, attackerId).maxReachFt;
  const attackerReach = Math.floor(attackerReachFt / FEET_PER_GRID_SQUARE);
  if (!canThreatenTarget(attackerPos, defenderPos, attackerReach, attackerSelfTags, attackerData)) {
    return false;
  }

  if (isDefenderImmuneToFlanking(defenderData, defenderSelfTags, attackerData)) {
    return false;
  }

  // Target-side virtual flanked condition (e.g. Distracting Attack)
  const defenderStatuses = getActiveStatusIds(state, defenderId);
  if (
    defenderSelfTags.includes(DND35E_STATUS_TAG.DistractedFlanked) ||
    defenderStatuses.includes(DISTRACTED_FLANKED_STATUS_ID)
  ) {
    return true;
  }

  // Solo flanking rule override
  if (attackerSelfTags.includes(DND35E_TRAIT_TAG.FlankAlone) || attackerSelfTags.includes('rule:flank_alone')) {
    return true;
  }

  const threateningAllyPositions: Array<{ readonly x: number; readonly y: number }> = [];
  for (const otherId of state.entities) {
    if (otherId === attackerId || otherId === defenderId) continue;
    const otherFighter = getComponent(state, otherId, ComponentType.Fighter) as FighterComponent | undefined;
    const otherPos = getComponent(state, otherId, ComponentType.Position) as PositionComponent | undefined;
    if (!otherFighter || otherFighter.hp <= 0 || !otherPos) continue;

    const isAlly =
      getFactionRelation(state, attackerId, otherId) === 'friendly' ||
      (!isHostile(state, attackerId, otherId) && isHostile(state, otherId, defenderId));
    if (!isAlly) continue;

    const otherReachFt = resolveActorMeleeReachBand(state, otherId).maxReachFt;
    const otherReach = Math.floor(otherReachFt / FEET_PER_GRID_SQUARE);
    if (otherReach <= 0) continue;
    const distToDefFt = measureFootprintToFootprintDistanceFt(
      otherPos.x,
      otherPos.y,
      otherPos.footprintWidth ?? 1,
      otherPos.footprintHeight ?? 1,
      defenderPos.x,
      defenderPos.y,
      defenderPos.footprintWidth ?? 1,
      defenderPos.footprintHeight ?? 1
    );
    if (distToDefFt <= otherReach * FEET_PER_GRID_SQUARE) {
      const allySquares = computeRectFootprintSquares(
        otherPos.x,
        otherPos.y,
        otherPos.footprintWidth ?? 1,
        otherPos.footprintHeight ?? 1
      );
      for (const sq of allySquares) {
        threateningAllyPositions.push(sq);
      }
    }
  }

  if (threateningAllyPositions.length === 0) {
    return false;
  }

  // Offset / Island of Blades style flanking override: any threatening ally in a distinct square suffices
  const hasOffsetFlanking =
    attackerSelfTags.includes(DND35E_TRAIT_TAG.OffsetFlanking) ||
    attackerSelfTags.includes(DND35E_TRAIT_TAG.IslandOfBlades) ||
    attackerSelfTags.includes(DND35E_TRAIT_TAG.AdaptableFlanker);
  if (hasOffsetFlanking) {
    return threateningAllyPositions.some((ally) => ally.x !== attackerPos.x || ally.y !== attackerPos.y);
  }

  const attackerSquares = computeRectFootprintSquares(
    attackerPos.x,
    attackerPos.y,
    attackerPos.footprintWidth ?? 1,
    attackerPos.footprintHeight ?? 1
  );
  const defenderSquares = computeRectFootprintSquares(
    defenderPos.x,
    defenderPos.y,
    defenderPos.footprintWidth ?? 1,
    defenderPos.footprintHeight ?? 1
  );

  for (const atkSq of attackerSquares) {
    for (const defSq of defenderSquares) {
      if (isFlankingTarget(atkSq, threateningAllyPositions, defSq, false)) {
        return true;
      }
    }
  }
  return false;
}

/** Multiplier over natural reach to conservatively cover reach weapons when pre-filtering flanking pairs. */
const MAX_TACTICAL_REACH_MULTIPLIER = 2;

/**
 * Recomputes relational flanking pairs (`flankingTargetIds`, `flankedByEntityIds`) across all living
 * combatants in `GameState`, persisting `flankingRelations` on `DnD35EntityData` and synchronizing
 * `'flanking'` and `'flanked'` status effects in `StatusEffectsComponent`.
 */
export function syncSpatialFlankingGraph(state: GameState): GameState {
  interface RawCombatantSnapshot {
    readonly id: EntityId;
    readonly pos: PositionComponent;
    readonly data: DnD35EntityData;
  }

  interface LivingActorRef {
    readonly id: EntityId;
    readonly pos: PositionComponent;
  }

  const livingRefs: LivingActorRef[] = [];
  const downedIds: EntityId[] = [];
  for (const id of state.entities) {
    const fighter = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
    if (!fighter) continue;
    if (fighter.hp <= 0) {
      downedIds.push(id);
      continue;
    }
    const pos = getComponent(state, id, ComponentType.Position) as PositionComponent | undefined;
    if (!pos) continue;
    livingRefs.push({ id, pos });
  }

  let hasAnyHostilePair = false;
  for (let i = 0; i < livingRefs.length && !hasAnyHostilePair; i++) {
    const a = livingRefs[i]!;
    for (let j = i + 1; j < livingRefs.length; j++) {
      const b = livingRefs[j]!;
      if (isHostile(state, a.id, b.id) || isHostile(state, b.id, a.id)) {
        hasAnyHostilePair = true;
        break;
      }
    }
  }

  if (!hasAnyHostilePair) {
    let runningState = state;
    const clearStaleFlanking = (entityId: EntityId): void => {
      const activeIds = getActiveStatusIds(runningState, entityId);
      if (activeIds.includes(FLANKING_STATUS_ID)) {
        runningState = removeStatusEffectById(runningState, entityId, FLANKING_STATUS_ID);
      }
      if (activeIds.includes(FLANKED_STATUS_ID)) {
        runningState = removeStatusEffectById(runningState, entityId, FLANKED_STATUS_ID);
      }
      const dndData = getDnD35EntityData(runningState, entityId);
      const prev = dndData.flankingRelations;
      if (prev !== undefined && (prev.flankingTargetIds.length > 0 || prev.flankedByEntityIds.length > 0)) {
        runningState = setDnD35EntityData(runningState, entityId, {
          ...dndData,
          flankingRelations: { flankingTargetIds: [], flankedByEntityIds: [] }
        });
      }
    };
    for (const ref of livingRefs) {
      clearStaleFlanking(ref.id);
    }
    for (const downedId of downedIds) {
      clearStaleFlanking(downedId);
    }
    return runningState;
  }

  const rawCombatants: RawCombatantSnapshot[] = livingRefs.map((ref) => ({
    id: ref.id,
    pos: ref.pos,
    data: getDnD35EntityData(state, ref.id)
  }));

  const sysContent = getDnD35SystemContent(state.campaign);
  interface FlankingCombatantSnapshot extends RawCombatantSnapshot {
    readonly maxReachFt: number;
  }

  const combatants: FlankingCombatantSnapshot[] = rawCombatants.map((c) => {
    const baseReachFt = resolveActorMeleeReachBand(state, c.id).maxReachFt;
    const maxReachFt = Math.max(
      FEET_PER_GRID_SQUARE * MAX_TACTICAL_REACH_MULTIPLIER,
      baseReachFt * MAX_TACTICAL_REACH_MULTIPLIER
    );
    return { ...c, maxReachFt };
  });

  const tagsCache = new Map<EntityId, ReadonlyArray<string>>();
  const getTags = (combatant: FlankingCombatantSnapshot): ReadonlyArray<string> => {
    const cached = tagsCache.get(combatant.id);
    if (cached !== undefined) return cached;

    const sit = resolveEntitySituationalTagContext(state, combatant.id, combatant.data);
    const rawTags = (getComponent(state, combatant.id, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    const statusTags = getActiveStatusIds(state, combatant.id).map((s) => `status:${s}`);
    const projected = projectDnD35ActorSemanticTags(
      combatant.data,
      [...rawTags, ...statusTags],
      sit,
      sysContent?.classes,
      sysContent?.skills,
      sysContent?.domains,
      sysContent?.feats,
      sysContent?.conditionEffects
    );
    tagsCache.set(combatant.id, projected);
    return projected;
  };

  const flankingMap = new Map<EntityId, number[]>();
  const flankedByMap = new Map<EntityId, number[]>();
  for (const c of combatants) {
    flankingMap.set(c.id, []);
    flankedByMap.set(c.id, []);
  }

  for (const atk of combatants) {
    for (const def of combatants) {
      if (atk.id === def.id || !isHostile(state, atk.id, def.id)) continue;

      const distFt = measureFootprintToFootprintDistanceFt(
        atk.pos.x,
        atk.pos.y,
        atk.pos.footprintWidth ?? 1,
        atk.pos.footprintHeight ?? 1,
        def.pos.x,
        def.pos.y,
        def.pos.footprintWidth ?? 1,
        def.pos.footprintHeight ?? 1
      );
      if (distFt > atk.maxReachFt) continue;

      const isFlank = evaluateEntityFlankingTarget({
        state,
        attackerId: atk.id,
        defenderId: def.id,
        attackerPos: atk.pos,
        defenderPos: def.pos,
        attackerData: atk.data,
        defenderData: def.data,
        attackerSelfTags: getTags(atk),
        defenderSelfTags: getTags(def)
      });
      if (isFlank) {
        flankingMap.get(atk.id)!.push(def.id);
        flankedByMap.get(def.id)!.push(atk.id);
      }
    }
  }

  let runningState = state;
  for (const c of combatants) {
    const flankingTargetIds = flankingMap.get(c.id) ?? [];
    const flankedByEntityIds = flankedByMap.get(c.id) ?? [];
    const nextRelations: DnD35FlankingRelations = { flankingTargetIds, flankedByEntityIds };
    const prevRelations = c.data.flankingRelations;
    const changed =
      !prevRelations ||
      prevRelations.flankingTargetIds.length !== flankingTargetIds.length ||
      prevRelations.flankedByEntityIds.length !== flankedByEntityIds.length ||
      prevRelations.flankingTargetIds.some((id, idx) => id !== flankingTargetIds[idx]) ||
      prevRelations.flankedByEntityIds.some((id, idx) => id !== flankedByEntityIds[idx]);

    if (changed) {
      runningState = setDnD35EntityData(runningState, c.id, {
        ...getDnD35EntityData(runningState, c.id),
        flankingRelations: nextRelations
      });
    }

    const activeIds = getActiveStatusIds(runningState, c.id);
    if (flankingTargetIds.length > 0 && !activeIds.includes(FLANKING_STATUS_ID)) {
      runningState = applyStatusEffect(runningState, c.id, FLANKING_STATUS_ID, GEOMETRY_SYNC_STATUS_DURATION);
    } else if (flankingTargetIds.length === 0 && activeIds.includes(FLANKING_STATUS_ID)) {
      runningState = removeStatusEffectById(runningState, c.id, FLANKING_STATUS_ID);
    }

    if (flankedByEntityIds.length > 0 && !activeIds.includes(FLANKED_STATUS_ID)) {
      runningState = applyStatusEffect(runningState, c.id, FLANKED_STATUS_ID, GEOMETRY_SYNC_STATUS_DURATION);
    } else if (flankedByEntityIds.length === 0 && activeIds.includes(FLANKED_STATUS_ID)) {
      runningState = removeStatusEffectById(runningState, c.id, FLANKED_STATUS_ID);
    }
  }

  return runningState;
}
