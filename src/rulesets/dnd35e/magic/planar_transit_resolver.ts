/**
 * @file D&D 3.5e Planar Transit & Dimensional Lock Resolver (`B3.15`).
 * Handles *Dimension Door*, *Teleport*, *Ethereal Jaunt*, *Blink*, *Astral Projection*,
 * and *Dimensional Anchor* / *Dimensional Lock* checks (`DND35E_TRANSIT_LOCK_TAG`).
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { patchSpatialIndexForEntity } from '../../../core/ecs/ecs_spatial.ts';
import { isInMapBounds } from '../../../map/map_accessor.ts';
import { queryActiveFieldsAtPosition } from '../../../systems/field.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  type ActiveStatusEffect,
  ComponentType,
  type PositionComponent,
  type StatusEffectsComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_RULE_KEY, DND35E_TRANSIT_LOCK_TAG } from '../constants/protocol_keys.constants.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35SpellDefinition, DnD35SpellEffectUnit } from '../types/system/spell_system.types.ts';
import { EXTEND_METAMAGIC_DURATION_MULTIPLIER, parseSpellDurationTurns } from './spell_duration.ts';
import { evaluateSpellScalingRule } from './spell_effects.ts';

/** Result of evaluating dimensional-anchor / transit-lock tags on an actor (`B3.15`). */
export interface TransitLockCheckResult {
  readonly blocked: boolean;
  readonly matchedTags: ReadonlyArray<string>;
  readonly reason?: string | undefined;
}

/** Metamagic subset accepted by planar transit effects. */
export interface PlanarTransitMetamagicInput {
  readonly extend?: boolean | undefined;
  readonly widen?: boolean | undefined;
  readonly flags?: { readonly extend?: boolean | undefined } | undefined;
}

/** Field `suppressedTags` values that bar extradimensional travel / planar transit (*Dimensional Lock*). */
const FIELD_SUPPRESSED_TRANSIT_TAGS: ReadonlySet<string> = new Set(['teleportation', 'planar_transit']);

function collectFieldTransitLockTagsAtPos(
  state: Readonly<GameState>,
  x: number,
  y: number,
  z: number
): ReadonlyArray<string> {
  const locked: string[] = [];
  for (const { field } of queryActiveFieldsAtPosition(state as GameState, x, y, z)) {
    for (const supTag of field.suppressedTags ?? []) {
      if (supTag.startsWith(DND35E_TRANSIT_LOCK_TAG.LockPrefix)) {
        locked.push(supTag);
      } else if (FIELD_SUPPRESSED_TRANSIT_TAGS.has(supTag)) {
        locked.push(DND35E_TRANSIT_LOCK_TAG.DimensionalLock);
      }
    }
  }
  return locked;
}

function collectActorTransitTags(state: Readonly<GameState>, actorId: EntityId): ReadonlyArray<string> {
  const tags = new Set<string>();
  const tagComp = getComponent(state, actorId, ComponentType.Tags) as TagsComponent | undefined;
  for (const t of tagComp?.tags ?? []) {
    tags.add(t);
  }
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  for (const eff of statusComp?.activeEffects ?? []) {
    for (const t of eff.grantedTags ?? []) {
      tags.add(t);
    }
  }
  const dag = evaluateDnD35eEntityDAG(state as GameState, actorId);
  for (const t of dag?.selfTags ?? []) {
    tags.add(t);
  }
  const pos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (pos) {
    for (const lockTag of collectFieldTransitLockTagsAtPos(state, pos.x, pos.y, pos.z ?? 0)) {
      tags.add(lockTag);
    }
  }
  return Array.from(tags);
}

/**
 * Checks whether an actor is barred from extradimensional travel or teleportation by
 * `transit_lock:*` tags (*Dimensional Anchor*, *Dimensional Lock*, etc.).
 *
 * @param state Readonly GameState.
 * @param actorId Actor entity ID to inspect.
 * @returns Lock status and matching transit-lock tags.
 */
export function isActorTransitBlocked(state: Readonly<GameState>, actorId: EntityId): TransitLockCheckResult {
  const matchedTags = collectActorTransitTags(state, actorId).filter(
    (tag) =>
      tag === DND35E_TRANSIT_LOCK_TAG.LockAll ||
      tag === DND35E_TRANSIT_LOCK_TAG.DimensionalAnchor ||
      tag === DND35E_TRANSIT_LOCK_TAG.DimensionalLock ||
      tag.startsWith(DND35E_TRANSIT_LOCK_TAG.LockPrefix)
  );
  if (matchedTags.length === 0) {
    return { blocked: false, matchedTags };
  }
  const actorName = resolveEntityDisplayName(state, actorId, `Entity #${actorId}`);
  return {
    blocked: true,
    matchedTags,
    reason: `${actorName} is anchored against extradimensional travel (${matchedTags[0]}).`
  };
}

function resolvePlanarPhaseTag(phase: NonNullable<DnD35EntityData['planarPhase']>): string | undefined {
  switch (phase) {
    case 'ethereal':
      return DND35E_TRANSIT_LOCK_TAG.PlanarPhaseEthereal;
    case 'blinking':
      return DND35E_TRANSIT_LOCK_TAG.PlanarPhaseBlinking;
    case 'astral':
      return DND35E_TRANSIT_LOCK_TAG.PlanarPhaseAstral;
    case 'material':
      return undefined;
  }
}

/**
 * Executes a declarative `planar_transit` spell effect unit (*Dimension Door*, *Teleport*,
 * *Ethereal Jaunt*, *Blink*, *Astral Projection*), respecting dimensional locks and
 * `DND35E_RULE_KEY.QuickenedPlanarTransit` (*Quicken Manifestation*).
 *
 * @param params Transit resolution inputs.
 * @returns Updated GameState.
 */
export function executeDnD35ePlanarTransit(params: {
  readonly state: GameState;
  readonly casterId: EntityId;
  readonly targetId: EntityId;
  readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly spell: DnD35SpellDefinition;
  readonly unit: Extract<DnD35SpellEffectUnit, { type: 'planar_transit' }>;
  readonly casterLevel: number;
  readonly castId: string;
  readonly metamagic?: PlanarTransitMetamagicInput | undefined;
}): GameState {
  const { state, casterId, targetId, targetPos, spell, unit, casterLevel, castId } = params;

  const casterLock = isActorTransitBlocked(state, casterId);
  if (casterLock.blocked) {
    return addMessage(
      state,
      casterLock.reason ?? `${spell.name} fails: caster is dimensionally anchored.`,
      MessageLogCategory.CombatMiss
    );
  }
  if (targetId !== casterId) {
    const targetLock = isActorTransitBlocked(state, targetId);
    if (targetLock.blocked) {
      return addMessage(
        state,
        targetLock.reason ?? `${spell.name} fails: target is dimensionally anchored.`,
        MessageLogCategory.CombatMiss
      );
    }
  }

  let nextState = state;
  const targetName = resolveEntityDisplayName(nextState, targetId, `Entity #${targetId}`);

  if (unit.transitKind === 'short_range_teleport' || unit.transitKind === 'long_range_teleport') {
    const prevPos = getComponent(nextState, targetId, ComponentType.Position) as PositionComponent | undefined;
    const destZ = targetPos.z ?? prevPos?.z ?? 0;
    if (!isInMapBounds(nextState.map, targetPos.x, targetPos.y, destZ)) {
      return addMessage(nextState, `${spell.name} fails: destination is out of bounds.`, MessageLogCategory.System);
    }

    const destLocks = collectFieldTransitLockTagsAtPos(nextState, targetPos.x, targetPos.y, destZ);
    if (destLocks.length > 0) {
      return addMessage(
        nextState,
        `${spell.name} fails: destination is barred against extradimensional travel (${destLocks[0]}).`,
        MessageLogCategory.CombatMiss
      );
    }

    if (prevPos && unit.maxRangeFt !== undefined && unit.maxRangeFt > 0) {
      const distSquares = Math.max(Math.abs(targetPos.x - prevPos.x), Math.abs(targetPos.y - prevPos.y));
      if (distSquares * FEET_PER_GRID_SQUARE > unit.maxRangeFt) {
        return addMessage(
          nextState,
          `${spell.name} fails: destination exceeds maximum range of ${unit.maxRangeFt} ft.`,
          MessageLogCategory.System
        );
      }
    }

    const nextPos: PositionComponent = {
      ...(prevPos ?? { type: ComponentType.Position }),
      type: ComponentType.Position,
      x: targetPos.x,
      y: targetPos.y,
      ...(destZ !== 0 || prevPos?.z !== undefined ? { z: destZ } : {})
    };
    nextState = addComponent(nextState, targetId, nextPos);
    nextState = {
      ...nextState,
      spatialIndex: patchSpatialIndexForEntity(nextState.spatialIndex, targetId, prevPos, nextPos)
    };

    if (unit.endsCasterTurnAfterTransit) {
      const casterDag = evaluateDnD35eEntityDAG(nextState, casterId);
      const isQuickened =
        casterDag?.ruleOverrides?.some(
          (ro) => ro.ruleKey === DND35E_RULE_KEY.QuickenedPlanarTransit && ro.value === true
        ) ?? false;

      if (!isQuickened) {
        const casterDnd = getDnD35EntityData(nextState, casterId);
        const prevBudget = casterDnd.actionBudget;
        nextState = setDnD35EntityData(nextState, casterId, {
          ...casterDnd,
          actionBudget: {
            standardRemaining: 0,
            moveRemaining: 0,
            movementRemainingFt: 0,
            swiftRemaining: 0,
            immediateUsedOffTurn: prevBudget?.immediateUsedOffTurn ?? false,
            fiveFootStepAvailable: false,
            canMoveFurtherThisRound: false,
            distanceMovedThisRoundFt: prevBudget?.distanceMovedThisRoundFt ?? 0,
            aooRemaining: prevBudget?.aooRemaining ?? 1,
            aooMax: prevBudget?.aooMax ?? 1,
            isFlatFooted: prevBudget?.isFlatFooted ?? false,
            hasCombatReflexes: prevBudget?.hasCombatReflexes ?? false,
            reactorsThisOpportunity: prevBudget?.reactorsThisOpportunity ?? [],
            movementAoOReactorsThisRound: prevBudget?.movementAoOReactorsThisRound ?? [],
            hasActedThisRound: true
          }
        });
      }
    }

    return addMessage(
      nextState,
      `${spell.name} transports ${targetName} to (${targetPos.x}, ${targetPos.y})!`,
      MessageLogCategory.System
    );
  }

  const nextPhase: NonNullable<DnD35EntityData['planarPhase']> =
    unit.transitKind === 'ethereal_jaunt' ? 'ethereal' : unit.transitKind === 'blink' ? 'blinking' : 'astral';
  const extend = params.metamagic?.extend === true || params.metamagic?.flags?.extend === true;
  const baseRounds = unit.durationRoundsScaling
    ? evaluateSpellScalingRule(unit.durationRoundsScaling, casterLevel)
    : parseSpellDurationTurns(spell.duration, casterLevel, { extend: false }).durationTurns;
  const durationRounds = Math.max(1, baseRounds * (extend ? EXTEND_METAMAGIC_DURATION_MULTIPLIER : 1));
  const expiresTurn = (nextState.globalTurn ?? 0) + durationRounds;

  const targetDnd = getDnD35EntityData(nextState, targetId);
  nextState = setDnD35EntityData(nextState, targetId, {
    ...targetDnd,
    planarPhase: nextPhase,
    planarPhaseExpiresTurn: expiresTurn
  });

  const phaseTag = resolvePlanarPhaseTag(nextPhase);
  const statusComp = getComponent(nextState, targetId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  const statusId = `spell:${spell.id}`;
  const filteredEffects = (statusComp?.activeEffects ?? []).filter((e) => e.effectId !== statusId);
  const nextStatus: ActiveStatusEffect = {
    effectId: statusId,
    displayName: spell.name,
    duration: durationRounds,
    polarity: 'buff',
    casterLevel,
    sourcePath: `spell:${spell.id}:${castId}`,
    ...(phaseTag !== undefined ? { grantedTags: [phaseTag] } : {})
  };
  nextState = addComponent(nextState, targetId, {
    type: ComponentType.StatusEffects,
    activeEffects: [...filteredEffects, nextStatus]
  });

  return addMessage(
    nextState,
    `${targetName} shifts into the ${nextPhase} phase (${spell.name}, ${durationRounds} rounds).`,
    MessageLogCategory.System
  );
}

/**
 * Expires timed `planarPhase` overlays (*Ethereal Jaunt*, *Blink*, *Astral Projection*)
 * at the start of an actor's turn once `state.globalTurn >= dndData.planarPhaseExpiresTurn`.
 *
 * @param state Current GameState.
 * @param entityId Actor entity ID whose turn is starting.
 * @returns Updated GameState.
 */
export function tickActorPlanarPhaseOnTurnStart(state: GameState, entityId: EntityId): GameState {
  const dndData = getDnD35EntityData(state, entityId);
  if (dndData.planarPhaseExpiresTurn === undefined || state.globalTurn < dndData.planarPhaseExpiresTurn) {
    return state;
  }
  const expiredPhase = dndData.planarPhase ?? 'planar';
  const { planarPhase: _clearedPhase, planarPhaseExpiresTurn: _clearedExpiry, ...rest } = dndData;
  const nextState = setDnD35EntityData(state, entityId, rest);
  const actorName = resolveEntityDisplayName(nextState, entityId, `Actor #${entityId}`);
  return addMessage(nextState, `${actorName} returns from the ${expiredPhase} phase.`, MessageLogCategory.System);
}
