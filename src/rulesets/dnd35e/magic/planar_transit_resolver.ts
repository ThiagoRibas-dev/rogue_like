/**
 * @file D&D 3.5e Planar Transit & Dimensional Lock Resolver (`B3.15`, `Gap 26`).
 * Handles *Dimension Door*, *Teleport*, *Psionic Teleport*, *Ethereal Jaunt*, *Blink*,
 * *Astral Projection*, *Dream Travel*, *Astral Seed*, *Genesis*, silver-cord return anchors,
 * O(1) turn-stamped gestation timers, planar-phase barriers, and *Dimensional Lock* checks.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { getEntitiesAtPosition, patchSpatialIndexForEntity } from '../../../core/ecs/ecs_spatial.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { queryActiveFieldsAtPosition } from '../../../systems/field.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { getTurnsPerDay } from '../../../systems/world_clock.system.ts';
import {
  type ActiveStatusEffect,
  ComponentType,
  type PositionComponent,
  type StatusEffectsComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { assertNever } from '../../../utils/assert.ts';
import { isHostile } from '../../../utils/faction.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_PSIONICS_KEY, DND35E_RULE_KEY, DND35E_TRANSIT_LOCK_TAG } from '../constants/protocol_keys.constants.ts';
import { syncDnD35eActorSpatialFootprint } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35PlanarTransitDescriptor } from '../types/system/effect_system.types.ts';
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

const FIELD_SUPPRESSED_TRANSIT_TAGS: ReadonlySet<string> = new Set(['teleportation', 'planar_transit']);
const PHASE_BARRIER_SET: ReadonlySet<string> = new Set(['ethereal', 'astral', 'dream', 'demiplane']);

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
  for (const t of tagComp?.tags ?? []) tags.add(t);
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  for (const eff of statusComp?.activeEffects ?? []) {
    for (const t of eff.grantedTags ?? []) tags.add(t);
  }
  const dag = evaluateDnD35eEntityDAG(state as GameState, actorId);
  for (const t of dag?.selfTags ?? []) tags.add(t);
  const pos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (pos) {
    for (const lockTag of collectFieldTransitLockTagsAtPos(state, pos.x, pos.y, pos.z ?? 0)) tags.add(lockTag);
  }
  return Array.from(tags);
}

/** Checks whether an actor is barred from extradimensional travel or teleportation by `transit_lock:*` tags. */
export function isActorTransitBlocked(state: Readonly<GameState>, actorId: EntityId): TransitLockCheckResult {
  const matchedTags = collectActorTransitTags(state, actorId).filter(
    (tag) =>
      tag === DND35E_TRANSIT_LOCK_TAG.LockAll ||
      tag === DND35E_TRANSIT_LOCK_TAG.DimensionalAnchor ||
      tag === DND35E_TRANSIT_LOCK_TAG.DimensionalLock ||
      tag.startsWith(DND35E_TRANSIT_LOCK_TAG.LockPrefix)
  );
  if (matchedTags.length === 0) return { blocked: false, matchedTags };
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
    case 'dream':
      return DND35E_TRANSIT_LOCK_TAG.PlanarPhaseDream;
    case 'demiplane':
      return DND35E_TRANSIT_LOCK_TAG.PlanarPhaseDemiplane;
    case 'material':
      return undefined;
    default:
      return assertNever(phase);
  }
}

/** Checks if planar phase differences block an attack/power between `attacker` and `defender` unless `transdimensional` bypass applies. */
export function isAttackBlockedByPlanarPhase(
  attackerData: Pick<DnD35EntityData, 'planarPhase'>,
  defenderData: Pick<DnD35EntityData, 'planarPhase'>,
  effectTags?: ReadonlyArray<string> | undefined
): { readonly blocked: boolean; readonly reason?: string } {
  const aPhase = attackerData.planarPhase ?? 'material';
  const dPhase = defenderData.planarPhase ?? 'material';
  if (aPhase === dPhase) return { blocked: false };
  if (effectTags?.includes(DND35E_PSIONICS_KEY.MetapsionicTagTransdimensional)) return { blocked: false };
  if (PHASE_BARRIER_SET.has(aPhase) || PHASE_BARRIER_SET.has(dPhase)) {
    return { blocked: true, reason: `Planar phase separation (${aPhase} vs ${dPhase}) prevents direct contact.` };
  }
  return { blocked: false };
}

function canFootprintOccupySwapDestination(
  state: GameState,
  anchorX: number,
  anchorY: number,
  width: number,
  height: number,
  z: number,
  ignoredIds: ReadonlySet<EntityId>
): boolean {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  for (let dy = 0; dy < safeH; dy++) {
    for (let dx = 0; dx < safeW; dx++) {
      const tx = anchorX + dx;
      const ty = anchorY + dy;
      if (!isInMapBounds(state.map, tx, ty, z)) {
        return false;
      }
      const tileDef = getTileDefAt(state, tx, ty, z);
      if (!tileDef || !tileDef.walkable) {
        return false;
      }
      const occupants = getEntitiesAtPosition(state, tx, ty, z);
      for (const occId of occupants) {
        if (ignoredIds.has(occId)) continue;
        const isBlocking =
          getComponent(state, occId, ComponentType.Fighter) !== undefined ||
          getComponent(state, occId, ComponentType.Actor) !== undefined ||
          getComponent(state, occId, ComponentType.Structural) !== undefined;
        if (isBlocking) {
          return false;
        }
      }
    }
  }
  return true;
}

/**
 * Shared SPOC for tactical position swaps across spells (*Benign Transposition*, *Baleful Transposition*,
 * *Protective Interposition*) and psionic powers (*Dimension Swap*).
 * Validates dimensional anchors, willing-ally constraints, and destination footprint clearance.
 */
export function executePositionSwap(params: {
  readonly state: GameState;
  readonly casterId: EntityId;
  readonly targetId: EntityId;
  readonly effectName: string;
  readonly requireWillingAlly: boolean;
  readonly provokesAoO: boolean;
  readonly maxRangeFt?: number | undefined;
}): { readonly state: GameState; readonly swapped: boolean } {
  const { state, casterId, targetId, effectName, requireWillingAlly, provokesAoO, maxRangeFt } = params;
  if (targetId === casterId) return { state, swapped: false };

  const casterLock = isActorTransitBlocked(state, casterId);
  if (casterLock.blocked) {
    return {
      state: addMessage(
        state,
        casterLock.reason ?? `${effectName}: Caster is anchored against position swaps.`,
        MessageLogCategory.CombatMiss
      ),
      swapped: false
    };
  }
  const targetLock = isActorTransitBlocked(state, targetId);
  if (targetLock.blocked) {
    return {
      state: addMessage(
        state,
        targetLock.reason ?? `${effectName}: Target is anchored against position swaps.`,
        MessageLogCategory.CombatMiss
      ),
      swapped: false
    };
  }
  if (requireWillingAlly && isHostile(state, casterId, targetId)) {
    const targetName = resolveEntityDisplayName(state, targetId, 'Target');
    return {
      state: addMessage(
        state,
        `${effectName}: Hostile ${targetName} refuses tactical position swap.`,
        MessageLogCategory.CombatMiss
      ),
      swapped: false
    };
  }

  const casterPos = getComponent(state, casterId, ComponentType.Position) as PositionComponent | undefined;
  const otherPos = getComponent(state, targetId, ComponentType.Position) as PositionComponent | undefined;
  if (!casterPos || !otherPos) return { state, swapped: false };

  if (maxRangeFt !== undefined && maxRangeFt > 0) {
    const distSquares = Math.max(Math.abs(otherPos.x - casterPos.x), Math.abs(otherPos.y - casterPos.y));
    if (distSquares * FEET_PER_GRID_SQUARE > maxRangeFt) {
      return {
        state: addMessage(
          state,
          `${effectName} fails: target exceeds maximum swap range of ${maxRangeFt} ft.`,
          MessageLogCategory.System
        ),
        swapped: false
      };
    }
  }

  const casterW = Math.max(1, casterPos.footprintWidth ?? 1);
  const casterH = Math.max(1, casterPos.footprintHeight ?? 1);
  const otherW = Math.max(1, otherPos.footprintWidth ?? 1);
  const otherH = Math.max(1, otherPos.footprintHeight ?? 1);
  const swapPairIds = new Set<EntityId>([casterId, targetId]);
  const casterFitsAtOther = canFootprintOccupySwapDestination(
    state,
    otherPos.x,
    otherPos.y,
    casterW,
    casterH,
    otherPos.z ?? 0,
    swapPairIds
  );
  const otherFitsAtCaster = canFootprintOccupySwapDestination(
    state,
    casterPos.x,
    casterPos.y,
    otherW,
    otherH,
    casterPos.z ?? 0,
    swapPairIds
  );
  const casterName = resolveEntityDisplayName(state, casterId, 'Caster');
  const otherName = resolveEntityDisplayName(state, targetId, 'Ally');
  if (!casterFitsAtOther || !otherFitsAtCaster) {
    return {
      state: addMessage(
        state,
        `${effectName}: Insufficient clear space to swap positions between ${casterName} and ${otherName}.`,
        MessageLogCategory.CombatMiss
      ),
      swapped: false
    };
  }

  const nextCasterPos: PositionComponent = {
    ...casterPos,
    x: otherPos.x,
    y: otherPos.y,
    ...(otherPos.z !== undefined ? { z: otherPos.z } : {})
  };
  const nextOtherPos: PositionComponent = {
    ...otherPos,
    x: casterPos.x,
    y: casterPos.y,
    ...(casterPos.z !== undefined ? { z: casterPos.z } : {})
  };
  let nextState = addComponent(state, casterId, nextCasterPos);
  nextState = addComponent(nextState, targetId, nextOtherPos);
  nextState = syncDnD35eActorSpatialFootprint(nextState, casterId);
  nextState = syncDnD35eActorSpatialFootprint(nextState, targetId);
  return {
    state: addMessage(
      nextState,
      `${effectName}: ${casterName} and ${otherName} swap positions cleanly${provokesAoO ? '' : ' without provoking AoOs'}!`,
      MessageLogCategory.System
    ),
    swapped: true
  };
}

/** Shared generalized planar transit resolver for spells, psionic powers, PLAs & linked willing allies (`Gap 26`). */
export function executePlanarTransitEffect(params: {
  readonly state: GameState;
  readonly casterId: EntityId;
  readonly targetId: EntityId;
  readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly effectId: string;
  readonly effectName: string;
  readonly descriptor: DnD35PlanarTransitDescriptor;
  readonly casterOrManifesterLevel: number;
  readonly sourcePath: string;
  readonly durationRoundsOverride?: number | undefined;
  readonly linkedTargetIds?: ReadonlyArray<EntityId> | undefined;
}): { readonly state: GameState; readonly success: boolean } {
  const {
    state,
    casterId,
    targetId,
    targetPos,
    effectId,
    effectName,
    descriptor,
    casterOrManifesterLevel,
    sourcePath
  } = params;
  const casterLock = isActorTransitBlocked(state, casterId);
  if (casterLock.blocked) {
    return {
      state: addMessage(
        state,
        casterLock.reason ?? `${effectName} fails: caster is dimensionally anchored.`,
        MessageLogCategory.CombatMiss
      ),
      success: false
    };
  }

  let nextState = state;
  if (descriptor.transitKind === 'swap_positions') {
    const swapTargetId = targetId !== casterId ? targetId : (params.linkedTargetIds?.[0] ?? targetId);
    const swapRes = executePositionSwap({
      state: nextState,
      casterId,
      targetId: swapTargetId,
      effectName,
      requireWillingAlly: descriptor.requireWillingAlly ?? true,
      provokesAoO: descriptor.provokesAoO ?? false,
      ...(descriptor.maxRangeFt !== undefined ? { maxRangeFt: descriptor.maxRangeFt } : {})
    });
    return { state: swapRes.state, success: swapRes.swapped };
  }

  const recipients = Array.from(
    new Set([targetId, ...(params.linkedTargetIds ?? []).slice(0, descriptor.linkedWillingMaxTargets)])
  );

  const isCoordinateShift =
    descriptor.transitKind === 'plane_shift' &&
    (() => {
      const cPos = getComponent(nextState, targetId, ComponentType.Position) as PositionComponent | undefined;
      if (!cPos) return false;
      const destZ = targetPos.z ?? cPos.z ?? 0;
      return targetPos.x !== cPos.x || targetPos.y !== cPos.y || destZ !== (cPos.z ?? 0);
    })();

  if (
    descriptor.transitKind === 'short_range_teleport' ||
    descriptor.transitKind === 'long_range_teleport' ||
    isCoordinateShift
  ) {
    const casterPos = getComponent(nextState, targetId, ComponentType.Position) as PositionComponent | undefined;
    const destZ = targetPos.z ?? casterPos?.z ?? 0;
    if (!isInMapBounds(nextState.map, targetPos.x, targetPos.y, destZ)) {
      return {
        state: addMessage(nextState, `${effectName} fails: destination is out of bounds.`, MessageLogCategory.System),
        success: false
      };
    }
    const destLocks = collectFieldTransitLockTagsAtPos(nextState, targetPos.x, targetPos.y, destZ);
    if (destLocks.length > 0) {
      return {
        state: addMessage(
          nextState,
          `${effectName} fails: destination is barred against extradimensional travel (${destLocks[0]}).`,
          MessageLogCategory.CombatMiss
        ),
        success: false
      };
    }
    if (casterPos && descriptor.maxRangeFt !== undefined && descriptor.maxRangeFt > 0) {
      const distSquares = Math.max(Math.abs(targetPos.x - casterPos.x), Math.abs(targetPos.y - casterPos.y));
      if (distSquares * FEET_PER_GRID_SQUARE > descriptor.maxRangeFt) {
        return {
          state: addMessage(
            nextState,
            `${effectName} fails: destination exceeds maximum range of ${descriptor.maxRangeFt} ft.`,
            MessageLogCategory.System
          ),
          success: false
        };
      }
    }

    for (const rid of recipients) {
      const rLock = rid !== casterId ? isActorTransitBlocked(nextState, rid) : casterLock;
      if (rLock.blocked) {
        nextState = addMessage(
          nextState,
          `${rLock.reason ?? 'Target anchored'} — left behind by ${effectName}.`,
          MessageLogCategory.CombatMiss
        );
        continue;
      }
      const prevPos = getComponent(nextState, rid, ComponentType.Position) as PositionComponent | undefined;
      const nextPos: PositionComponent = {
        ...(prevPos ?? { type: ComponentType.Position }),
        type: ComponentType.Position,
        x: targetPos.x,
        y: targetPos.y,
        ...(destZ !== 0 || prevPos?.z !== undefined ? { z: destZ } : {})
      };
      nextState = addComponent(nextState, rid, nextPos);
      nextState = {
        ...nextState,
        spatialIndex: patchSpatialIndexForEntity(nextState.spatialIndex, rid, prevPos, nextPos)
      };
      nextState = addMessage(
        nextState,
        `${effectName} transports ${resolveEntityDisplayName(nextState, rid, `Actor #${rid}`)} to (${targetPos.x}, ${targetPos.y})!`,
        MessageLogCategory.System
      );
    }

    if (descriptor.endsCasterTurnAfterTransit) {
      const casterDag = evaluateDnD35eEntityDAG(nextState, casterId);
      const isQuickened =
        casterDag?.ruleOverrides?.some(
          (ro) => ro.ruleKey === DND35E_RULE_KEY.QuickenedPlanarTransit && ro.value === true
        ) ?? false;
      if (!isQuickened) {
        const casterDnd = getDnD35EntityData(nextState, casterId);
        const pb = casterDnd.actionBudget;
        nextState = setDnD35EntityData(nextState, casterId, {
          ...casterDnd,
          actionBudget: {
            standardRemaining: 0,
            moveRemaining: 0,
            movementRemainingFt: 0,
            swiftRemaining: 0,
            immediateUsedOffTurn: pb?.immediateUsedOffTurn ?? false,
            fiveFootStepAvailable: false,
            canMoveFurtherThisRound: false,
            distanceMovedThisRoundFt: pb?.distanceMovedThisRoundFt ?? 0,
            aooRemaining: pb?.aooRemaining ?? 1,
            aooMax: pb?.aooMax ?? 1,
            isFlatFooted: pb?.isFlatFooted ?? false,
            hasCombatReflexes: pb?.hasCombatReflexes ?? false,
            reactorsThisOpportunity: pb?.reactorsThisOpportunity ?? [],
            movementAoOReactorsThisRound: pb?.movementAoOReactorsThisRound ?? [],
            hasActedThisRound: true
          }
        });
      }
    }
    return { state: nextState, success: true };
  }

  if (descriptor.gestationDays > 0) {
    const tDnd = getDnD35EntityData(nextState, targetId);
    const turns = descriptor.gestationDays * getTurnsPerDay(nextState);
    const completesAtTurn = (nextState.globalTurn ?? 0) + turns;
    nextState = setDnD35EntityData(nextState, targetId, {
      ...tDnd,
      pendingPlanarGestation: {
        transitId: effectId,
        plane: descriptor.transitKind === 'astral_seed' ? 'astral_seed' : 'demiplane',
        completesAtTurn,
        label: effectName
      }
    });
    return {
      state: addMessage(
        nextState,
        `${effectName} begins (${descriptor.gestationDays} day gestation, completes turn ${completesAtTurn}).`,
        MessageLogCategory.System
      ),
      success: true
    };
  }

  const nextPhase: Exclude<NonNullable<DnD35EntityData['planarPhase']>, 'material'> = descriptor.transitKind ===
  'ethereal_jaunt'
    ? 'ethereal'
    : descriptor.transitKind === 'blink'
      ? 'blinking'
      : descriptor.transitKind === 'dream'
        ? 'dream'
        : descriptor.transitKind === 'demiplane'
          ? 'demiplane'
          : 'astral';
  const durationRounds =
    params.durationRoundsOverride ??
    (descriptor.durationHours !== undefined
      ? Math.max(1, Math.round((descriptor.durationHours / 24) * getTurnsPerDay(nextState)))
      : Math.max(
          1,
          (descriptor.durationRoundsBase ?? 0) + (descriptor.durationRoundsPerMl ?? 1) * casterOrManifesterLevel
        ));
  const expiresTurn = (nextState.globalTurn ?? 0) + durationRounds;
  const phaseTag = resolvePlanarPhaseTag(nextPhase);

  for (const rid of recipients) {
    const rLock = rid !== casterId ? isActorTransitBlocked(nextState, rid) : casterLock;
    if (rLock.blocked) {
      nextState = addMessage(
        nextState,
        `${rLock.reason ?? 'Target anchored'} — skipped by ${effectName}.`,
        MessageLogCategory.CombatMiss
      );
      continue;
    }
    const rPos = getComponent(nextState, rid, ComponentType.Position) as PositionComponent | undefined;
    const rDnd = getDnD35EntityData(nextState, rid);
    nextState = setDnD35EntityData(nextState, rid, {
      ...rDnd,
      planarPhase: nextPhase,
      planarPhaseExpiresTurn: expiresTurn,
      ...(descriptor.createSilverCord && rPos && nextPhase !== 'blinking'
        ? {
            planarCordAnchor: {
              phase: nextPhase,
              originPos: { x: rPos.x, y: rPos.y, ...(rPos.z !== undefined ? { z: rPos.z } : {}) }
            }
          }
        : {})
    });
    const statusComp = getComponent(nextState, rid, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
    const nextStatus: ActiveStatusEffect = {
      effectId,
      displayName: effectName,
      duration: durationRounds,
      polarity: 'buff',
      casterLevel: casterOrManifesterLevel,
      sourcePath,
      ...(phaseTag !== undefined ? { grantedTags: [phaseTag] } : {})
    };
    nextState = addComponent(nextState, rid, {
      type: ComponentType.StatusEffects,
      activeEffects: [...(statusComp?.activeEffects ?? []).filter((e) => e.effectId !== effectId), nextStatus]
    });
    nextState = addMessage(
      nextState,
      `${resolveEntityDisplayName(nextState, rid, `Actor #${rid}`)} shifts into ${nextPhase} phase (${effectName}, ${durationRounds} rd).`,
      MessageLogCategory.System
    );
  }
  return { state: nextState, success: true };
}

/** Executes a declarative `planar_transit` spell effect unit via `executePlanarTransitEffect`. */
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
  const extend = params.metamagic?.extend === true || params.metamagic?.flags?.extend === true;
  const baseRounds = params.unit.durationRoundsScaling
    ? evaluateSpellScalingRule(params.unit.durationRoundsScaling, params.casterLevel)
    : parseSpellDurationTurns(params.spell.duration, params.casterLevel, { extend: false }).durationTurns;
  return executePlanarTransitEffect({
    state: params.state,
    casterId: params.casterId,
    targetId: params.targetId,
    targetPos: params.targetPos,
    effectId: `spell:${params.spell.id}`,
    effectName: params.spell.name,
    descriptor: {
      transitKind: params.unit.transitKind,
      endsCasterTurnAfterTransit: params.unit.endsCasterTurnAfterTransit,
      createSilverCord: params.unit.transitKind === 'astral_projection',
      gestationDays: 0,
      linkedWillingMaxTargets: 0,
      ...(params.unit.maxRangeFt !== undefined ? { maxRangeFt: params.unit.maxRangeFt } : {})
    },
    casterOrManifesterLevel: params.casterLevel,
    sourcePath: `spell:${params.spell.id}:${params.castId}`,
    durationRoundsOverride: Math.max(1, baseRounds * (extend ? EXTEND_METAMAGIC_DURATION_MULTIPLIER : 1))
  }).state;
}

/** Returns an actor along their silver cord anchor back to `material` phase at `originPos` (`Gap 26`). */
export function returnFromPlanarTransit(state: GameState, actorId: EntityId): GameState {
  const dndData = getDnD35EntityData(state, actorId);
  const { planarPhase: _p, planarPhaseExpiresTurn: _e, planarCordAnchor: anchor, ...rest } = dndData;
  let nextState = setDnD35EntityData(state, actorId, rest);
  if (anchor) {
    const prevPos = getComponent(nextState, actorId, ComponentType.Position) as PositionComponent | undefined;
    const nextPos: PositionComponent = {
      ...(prevPos ?? { type: ComponentType.Position }),
      type: ComponentType.Position,
      x: anchor.originPos.x,
      y: anchor.originPos.y,
      ...(anchor.originPos.z !== undefined ? { z: anchor.originPos.z } : {})
    };
    nextState = addComponent(nextState, actorId, nextPos);
    nextState = {
      ...nextState,
      spatialIndex: patchSpatialIndexForEntity(nextState.spatialIndex, actorId, prevPos, nextPos)
    };
  }
  return addMessage(
    nextState,
    `${resolveEntityDisplayName(nextState, actorId, `Actor #${actorId}`)} returns along their silver cord to the Material Plane.`,
    MessageLogCategory.System
  );
}

/** Expires timed `planarPhase` overlays and completes O(1) planar gestations at turn start (`Gap 26`). */
export function tickActorPlanarPhaseOnTurnStart(state: GameState, entityId: EntityId): GameState {
  let nextState = state;
  const dndData = getDnD35EntityData(nextState, entityId);
  if (dndData.pendingPlanarGestation && nextState.globalTurn >= dndData.pendingPlanarGestation.completesAtTurn) {
    const done = dndData.pendingPlanarGestation;
    const { pendingPlanarGestation: _cleared, ...restG } = dndData;
    nextState = setDnD35EntityData(nextState, entityId, {
      ...restG,
      ...(done.plane === 'demiplane' ? { planarPhase: 'demiplane' as const } : {})
    });
    nextState = addMessage(nextState, `${done.label} completes (${done.plane})!`, MessageLogCategory.System);
  }
  const postData = getDnD35EntityData(nextState, entityId);
  if (postData.planarPhaseExpiresTurn !== undefined && nextState.globalTurn >= postData.planarPhaseExpiresTurn) {
    if (postData.planarCordAnchor) {
      return returnFromPlanarTransit(nextState, entityId);
    }
    const expiredPhase = postData.planarPhase ?? 'planar';
    const { planarPhase: _clearedPhase, planarPhaseExpiresTurn: _clearedExpiry, ...rest } = postData;
    nextState = setDnD35EntityData(nextState, entityId, rest);
    nextState = addMessage(
      nextState,
      `${resolveEntityDisplayName(nextState, entityId, `Actor #${entityId}`)} returns from the ${expiredPhase} phase.`,
      MessageLogCategory.System
    );
  }
  return nextState;
}
