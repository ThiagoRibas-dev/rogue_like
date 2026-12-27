import { addComponent, getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import {
  collectSuspendedStatusSets,
  isStatusEffectSuspended
} from '../../../systems/status/status_condition_semantics.ts';
import {
  ComponentType,
  type ActiveStatusEffect,
  type FieldComponent,
  type FieldInteractionWard,
  type FieldInteractionWardAction,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { isEntityInAntimagicZone, isPositionInAntimagicZone } from '../magic/antimagic_zone.ts';
import {
  resolveEffectiveResistanceAgainstEffect,
  rollResistancePenetrationCheck
} from '../magic/resistance_resolver.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent, type DnD35InteractionWard } from '../types/dnd35e_system.types.ts';
import { resolveActorSavingThrow } from './saving_throw_resolver.ts';

/** Default save DC fallback when a ward status lacks explicit spell metadata. */
const DEFAULT_WARD_SAVE_DC_BASE = 11;

/** Outcome returned by `evaluateIncomingInteractionWards` and `evaluateMovementApproachWards`. */
export interface InteractionWardCheckResult {
  readonly state: GameState;
  readonly blocked: boolean;
  readonly blockingWardId?: string | undefined;
  readonly reason?: string | undefined;
}

interface CollectedWardSource {
  readonly ward: FieldInteractionWard | DnD35InteractionWard;
  readonly ownerEntityId: EntityId;
  readonly sourceKind: 'status' | 'field';
  readonly sourceId: string;
  readonly sourceLabel: string;
  readonly casterLevel: number;
  readonly saveDc: number;
  readonly isSpellSourced: boolean;
  readonly fieldRadiusFt?: number | undefined;
  readonly fieldPos?: { readonly x: number; readonly y: number; readonly z: number } | undefined;
}

function measureChebyshevDistanceFt(
  a: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  b: { readonly x: number; readonly y: number; readonly z?: number | undefined }
): number {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  const dz = Math.abs((a.z ?? 0) - (b.z ?? 0));
  return Math.max(dx, dy, dz) * FEET_PER_GRID_SQUARE;
}

function computeWardSaveDc(
  state: GameState,
  sourceEntityId: EntityId | undefined,
  spellLevel: number | undefined,
  casterLevel: number
): number {
  if (spellLevel !== undefined && sourceEntityId !== undefined) {
    const srcDag = evaluateDnD35eEntityDAG(state, sourceEntityId);
    if (srcDag) {
      const mods = srcDag.dagResult.effectiveAbilityModifiers;
      const bestMental = Math.max(mods.wis, mods.cha, mods.int, 0);
      return 10 + spellLevel + bestMental;
    }
  }
  return DEFAULT_WARD_SAVE_DC_BASE + Math.floor(casterLevel / 2);
}

function collectStatusWardsOnEntity(state: GameState, entityId: EntityId): ReadonlyArray<CollectedWardSource> {
  const sysContent = getDnD35SystemContent(state.campaign);
  const statusComp = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statusComp || !sysContent) return [];

  const suspended = collectSuspendedStatusSets(statusComp.activeEffects);
  const inAntimagic = isEntityInAntimagicZone(state, entityId);
  const out: CollectedWardSource[] = [];

  for (const eff of statusComp.activeEffects) {
    if (eff.duration <= 0 && eff.isPermanent !== true) continue;
    const statusDef = state.campaign.status[eff.baseStatusId ?? eff.effectId];
    if (isStatusEffectSuspended(eff, statusDef, suspended)) continue;

    const spellId = eff.effectId.startsWith('spell:') ? eff.effectId.slice('spell:'.length) : eff.effectId;
    const spellDef = sysContent.spells?.[spellId];
    if (!spellDef) continue;
    if (inAntimagic && spellDef.classification !== 'ex') continue;

    const casterLevel = eff.casterLevel ?? 1;
    const saveDc = computeWardSaveDc(state, eff.sourceEntityId ?? entityId, spellDef.level, casterLevel);
    const brokenIds = eff.brokenWardIds ?? [];
    const pushWards = (wards: ReadonlyArray<DnD35InteractionWard> | undefined): void => {
      if (!wards) return;
      for (const ward of wards) {
        if (brokenIds.includes(ward.id)) continue;
        out.push({
          ward,
          ownerEntityId: entityId,
          sourceKind: 'status',
          sourceId: eff.effectId,
          sourceLabel: eff.displayName ?? spellDef.name,
          casterLevel,
          saveDc,
          isSpellSourced: spellDef.classification !== 'ex'
        });
      }
    };

    pushWards(spellDef.effectBundle?.interactionWards);
    for (const unit of spellDef.effectUnits ?? []) {
      if (unit.type === 'stat_bundle') {
        pushWards(unit.effectBundle?.interactionWards);
      }
    }
  }

  return out;
}

function collectFieldWardsAffectingPosition(
  state: GameState,
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined }
): ReadonlyArray<CollectedWardSource> {
  const sysContent = getDnD35SystemContent(state.campaign);
  const out: CollectedWardSource[] = [];

  for (const rawId of state.entities) {
    const fieldId = rawId as EntityId;
    const field = getComponent(state, fieldId, ComponentType.Field) as FieldComponent | undefined;
    if (!field || !field.interactionWards || field.interactionWards.length === 0) continue;

    const anchorPos =
      field.anchorEntityId !== undefined
        ? (getComponent(state, field.anchorEntityId, ComponentType.Position) as PositionComponent | undefined)
        : (getComponent(state, fieldId, ComponentType.Position) as PositionComponent | undefined);
    if (!anchorPos) continue;

    const ownerEntityId = field.anchorEntityId ?? field.sourceEntityId ?? fieldId;
    if (isPositionInAntimagicZone(state, anchorPos, field.anchorEntityId)) continue;

    const radiusFt = field.radiusFt ?? FEET_PER_GRID_SQUARE;
    const distFt = measureChebyshevDistanceFt(anchorPos, targetPos);
    if (distFt > radiusFt) continue;

    const spellDef = field.spellId ? sysContent?.spells?.[field.spellId] : undefined;
    const casterLevel = field.casterLevel ?? field.intensity ?? 1;
    const saveDc = computeWardSaveDc(state, field.sourceEntityId ?? ownerEntityId, spellDef?.level, casterLevel);
    const label = spellDef?.name ?? field.fieldType;
    const brokenFieldWardIds = field.brokenWardIds ?? [];

    for (const ward of field.interactionWards) {
      if (brokenFieldWardIds.includes(ward.id)) continue;
      out.push({
        ward,
        ownerEntityId,
        sourceKind: 'field',
        sourceId: String(fieldId),
        sourceLabel: label,
        casterLevel,
        saveDc,
        isSpellSourced: spellDef?.classification !== 'ex',
        fieldRadiusFt: radiusFt,
        fieldPos: { x: anchorPos.x, y: anchorPos.y, z: anchorPos.z ?? 0 }
      });
    }
  }

  return out;
}

function evaluateSingleWardGate(params: {
  readonly state: GameState;
  readonly source: CollectedWardSource;
  readonly actingEntityId: EntityId;
  readonly wardedEntityId: EntityId;
  readonly actionKind: FieldInteractionWardAction;
  readonly effectTags: ReadonlyArray<string>;
  readonly forcedSaveRoll?: number | undefined;
  readonly forcedSrRoll?: number | undefined;
}): InteractionWardCheckResult {
  const { state, source, actingEntityId, wardedEntityId, actionKind, effectTags } = params;
  const ward = source.ward;
  if (!ward.gatedActions.includes(actionKind)) {
    return { state, blocked: false };
  }
  if (actingEntityId === wardedEntityId || actingEntityId === source.ownerEntityId) {
    return { state, blocked: false };
  }

  const actingDag = evaluateDnD35eEntityDAG(state, actingEntityId);
  const wardedDag = evaluateDnD35eEntityDAG(state, wardedEntityId);
  const actingSelfTags = actingDag?.selfTags ?? [];
  const wardedSelfTags = wardedDag?.selfTags ?? [];

  if (ward.condition && !matchesEntityTagCondition(ward.condition, actingSelfTags, effectTags, wardedSelfTags)) {
    return { state, blocked: false };
  }

  const actingName = resolveEntityDisplayName(state, actingEntityId, 'Creature');
  const wardedName = resolveEntityDisplayName(state, wardedEntityId, 'target');

  if (ward.bypassGate === 'none') {
    const reason = `${source.sourceLabel} blocks ${actingName} from affecting ${wardedName}.`;
    return {
      state: addMessage(state, reason, MessageLogCategory.CombatMiss),
      blocked: true,
      blockingWardId: ward.id,
      reason
    };
  }

  if (ward.bypassGate === 'save') {
    const saveType = ward.saveType ?? 'will';
    const saveModifier = actingDag?.dagResult.saves[saveType] ?? 0;
    const saveRes = resolveActorSavingThrow({
      state,
      entityId: actingEntityId,
      saveType,
      saveModifier,
      dc: source.saveDc,
      effectTags: ['magic', 'abjuration', ...effectTags],
      ...(params.forcedSaveRoll !== undefined ? { forcedNaturalRoll: params.forcedSaveRoll } : {})
    });
    if (saveRes.success) {
      return { state: saveRes.state, blocked: false };
    }
    const reason = `${actingName} fails ${saveType.toUpperCase()} save (DC ${source.saveDc}) against ${source.sourceLabel} and cannot ${actionKind.replace(/_/g, ' ')}.`;
    return {
      state: addMessage(saveRes.state, reason, MessageLogCategory.CombatMiss),
      blocked: true,
      blockingWardId: ward.id,
      reason
    };
  }

  // bypassGate === 'sr': ward holds unless acting creature's SR beats caster's CL check.
  const actingSr = actingDag
    ? resolveEffectiveResistanceAgainstEffect(state, actingEntityId, 'magic', {
        targetDndData: actingDag.dndData,
        targetModifiers: actingDag.statModifiers,
        targetSelfTags: actingDag.selfTags
      }).effectiveResistance
    : 0;
  if (actingSr <= 0) {
    const reason = `${source.sourceLabel} hedges out ${actingName}!`;
    return {
      state: addMessage(state, reason, MessageLogCategory.CombatMiss),
      blocked: true,
      blockingWardId: ward.id,
      reason
    };
  }
  const srCheck = rollResistancePenetrationCheck({
    casterOrManifesterLevel: source.casterLevel,
    targetResistance: actingSr,
    ...(params.forcedSrRoll !== undefined ? { forcedRoll: params.forcedSrRoll } : {})
  });
  if (srCheck.penetrated) {
    const reason = `${source.sourceLabel} holds back ${actingName} (SR ${actingSr} overcome by CL ${source.casterLevel}).`;
    return {
      state: addMessage(state, reason, MessageLogCategory.CombatMiss),
      blocked: true,
      blockingWardId: ward.id,
      reason
    };
  }
  return { state, blocked: false };
}

/**
 * Evaluates all active declarative `interactionWards` protecting `wardedEntityId` against
 * an incoming interaction (`melee_contact`, `attack`, or `targeted_spell`) from `actingEntityId`.
 * Respects antimagic suppression and status suspension.
 */
export function evaluateIncomingInteractionWards(params: {
  readonly state: GameState;
  readonly actingEntityId: EntityId;
  readonly wardedEntityId: EntityId;
  readonly actionKind: FieldInteractionWardAction;
  readonly effectTags: ReadonlyArray<string>;
  readonly forcedSaveRoll?: number | undefined;
  readonly forcedSrRoll?: number | undefined;
}): InteractionWardCheckResult {
  let runningState = params.state;
  const sources: CollectedWardSource[] = [...collectStatusWardsOnEntity(runningState, params.wardedEntityId)];
  const wardedPos = getComponent(runningState, params.wardedEntityId, ComponentType.Position) as
    PositionComponent | undefined;
  if (wardedPos) {
    sources.push(...collectFieldWardsAffectingPosition(runningState, wardedPos));
  }

  for (const source of sources) {
    const res = evaluateSingleWardGate({
      state: runningState,
      source,
      actingEntityId: params.actingEntityId,
      wardedEntityId: params.wardedEntityId,
      actionKind: params.actionKind,
      effectTags: params.effectTags,
      ...(params.forcedSaveRoll !== undefined ? { forcedSaveRoll: params.forcedSaveRoll } : {}),
      ...(params.forcedSrRoll !== undefined ? { forcedSrRoll: params.forcedSrRoll } : {})
    });
    runningState = res.state;
    if (res.blocked) return res;
  }

  return { state: runningState, blocked: false };
}

/**
 * Evaluates declarative `'approach'` wards on active `FieldComponent` barriers when `movingEntityId`
 * attempts to step from `fromPos` to `toPos`.
 */
export function evaluateMovementApproachWards(params: {
  readonly state: GameState;
  readonly movingEntityId: EntityId;
  readonly fromPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly toPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly forcedSaveRoll?: number | undefined;
  readonly forcedSrRoll?: number | undefined;
}): InteractionWardCheckResult {
  let runningState = params.state;
  const fieldWards = collectFieldWardsAffectingPosition(runningState, params.toPos);

  for (const source of fieldWards) {
    if (!source.ward.gatedActions.includes('approach') || !source.fieldPos || source.fieldRadiusFt === undefined) {
      continue;
    }
    const prevDistFt = measureChebyshevDistanceFt(source.fieldPos, params.fromPos);
    const nextDistFt = measureChebyshevDistanceFt(source.fieldPos, params.toPos);
    // Gate entering the barrier radius or moving strictly closer to its center.
    if (prevDistFt <= source.fieldRadiusFt && nextDistFt >= prevDistFt) {
      continue;
    }
    const res = evaluateSingleWardGate({
      state: runningState,
      source,
      actingEntityId: params.movingEntityId,
      wardedEntityId: source.ownerEntityId,
      actionKind: 'approach',
      effectTags: ['movement', 'approach'],
      ...(params.forcedSaveRoll !== undefined ? { forcedSaveRoll: params.forcedSaveRoll } : {}),
      ...(params.forcedSrRoll !== undefined ? { forcedSrRoll: params.forcedSrRoll } : {})
    });
    runningState = res.state;
    if (res.blocked) return res;
  }

  return { state: runningState, blocked: false };
}

/**
 * Breaks any active `breaksOnHostileAction` statuses (e.g., *Invisibility*) and any active
 * `interactionWards` owned by `attackerId` whose `breaksOnWardedAttack === true`
 * when `attackerId` initiates a hostile attack or targeted spell against `targetId`.
 */
export function breakWardsOnHostileAction(state: GameState, attackerId: EntityId, targetId: EntityId): GameState {
  let runningState = state;
  const statusComp = getComponent(runningState, attackerId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  const sysContent = getDnD35SystemContent(runningState.campaign);
  const attackerDag = evaluateDnD35eEntityDAG(runningState, attackerId);
  const targetDag = evaluateDnD35eEntityDAG(runningState, targetId);
  const attackerSelfTags = attackerDag?.selfTags ?? [];
  const targetSelfTags = targetDag?.selfTags ?? [];

  if (statusComp) {
    const surviving: ActiveStatusEffect[] = [];
    const revokedSourcePaths: string[] = [];
    const revokedLinkedConditionIds: string[] = [];
    let statusChanged = false;
    for (const eff of statusComp.activeEffects) {
      const spellId = eff.effectId.startsWith('spell:') ? eff.effectId.slice('spell:'.length) : eff.effectId;
      const spellDef = sysContent?.spells?.[spellId];
      const breaksOnHostile =
        eff.breaksOnHostileAction === true ||
        spellDef?.effectBundle?.breaksOnHostileAction === true ||
        (spellDef?.effectUnits ?? []).some(
          (u) => u.type === 'stat_bundle' && u.effectBundle?.breaksOnHostileAction === true
        );
      if (breaksOnHostile) {
        statusChanged = true;
        if (eff.sourcePath) {
          revokedSourcePaths.push(eff.sourcePath);
        }
        if (eff.linkedConditionId) {
          revokedLinkedConditionIds.push(eff.linkedConditionId);
        }
        runningState = addMessage(
          runningState,
          `${resolveEntityDisplayName(runningState, attackerId, 'Actor')}'s ${eff.displayName ?? spellDef?.name ?? eff.effectId} breaks upon taking a hostile action!`,
          MessageLogCategory.System
        );
        continue;
      }

      const existingBrokenIds = eff.brokenWardIds ?? [];
      const wards: DnD35InteractionWard[] = [
        ...(spellDef?.effectBundle?.interactionWards ?? []),
        ...(spellDef?.effectUnits ?? []).flatMap((u) =>
          u.type === 'stat_bundle' ? (u.effectBundle?.interactionWards ?? []) : []
        )
      ];
      const triggeredWards = wards.filter(
        (w) =>
          w.breaksOnWardedAttack &&
          !existingBrokenIds.includes(w.id) &&
          (!w.condition || matchesEntityTagCondition(w.condition, targetSelfTags, [], attackerSelfTags))
      );
      if (triggeredWards.length === 0) {
        surviving.push(eff);
        continue;
      }
      statusChanged = true;
      const breaksEntireEffect = triggeredWards.some((w) => (w.breakScope ?? 'entire_effect') === 'entire_effect');
      if (breaksEntireEffect) {
        if (eff.sourcePath) {
          revokedSourcePaths.push(eff.sourcePath);
        }
        if (eff.linkedConditionId) {
          revokedLinkedConditionIds.push(eff.linkedConditionId);
        }
        runningState = addMessage(
          runningState,
          `${resolveEntityDisplayName(runningState, attackerId, 'Actor')}'s ${eff.displayName ?? spellDef?.name ?? eff.effectId} breaks upon attacking!`,
          MessageLogCategory.System
        );
      } else {
        const nextBrokenIds = Array.from(new Set([...existingBrokenIds, ...triggeredWards.map((w) => w.id)]));
        surviving.push({
          ...eff,
          brokenWardIds: nextBrokenIds
        });
        runningState = addMessage(
          runningState,
          `${resolveEntityDisplayName(runningState, attackerId, 'Actor')}'s ${eff.displayName ?? spellDef?.name ?? eff.effectId} hedging barrier breaks upon attacking (ward bonuses remain)!`,
          MessageLogCategory.System
        );
      }
    }
    if (statusChanged) {
      runningState =
        surviving.length === 0
          ? removeComponent(runningState, attackerId, ComponentType.StatusEffects)
          : addComponent(runningState, attackerId, { ...statusComp, activeEffects: surviving });
    }
    if (revokedSourcePaths.length > 0 || revokedLinkedConditionIds.length > 0) {
      const attackerDnd = getDnD35EntityData(runningState, attackerId);
      let nextMods = attackerDnd.statModifiers ?? [];
      let nextTempDr = attackerDnd.temporaryDamageReductions ?? [];
      for (const path of revokedSourcePaths) {
        nextMods = revokeModifiersByPathPrefix(nextMods, path);
        nextTempDr = nextTempDr.filter(
          (entry) => entry.sourcePath !== path && !entry.sourcePath.startsWith(`${path}/`)
        );
      }
      let nextConditions = attackerDnd.conditions ?? [];
      if (revokedLinkedConditionIds.length > 0) {
        const survivingLinked = new Set(
          surviving.map((s) => s.linkedConditionId).filter((id): id is string => id !== undefined)
        );
        nextConditions = nextConditions.filter((c) => !revokedLinkedConditionIds.includes(c) || survivingLinked.has(c));
      }
      runningState = setDnD35EntityData(runningState, attackerId, {
        ...attackerDnd,
        statModifiers: nextMods,
        conditions: nextConditions,
        ...(nextTempDr.length > 0
          ? { temporaryDamageReductions: nextTempDr }
          : { temporaryDamageReductions: undefined })
      });
    }
  }

  for (const rawId of runningState.entities) {
    const fieldId = rawId as EntityId;
    const field = getComponent(runningState, fieldId, ComponentType.Field) as FieldComponent | undefined;
    if (!field || !field.interactionWards || field.interactionWards.length === 0) continue;
    const owner = field.anchorEntityId ?? field.sourceEntityId;
    if (owner !== attackerId) continue;
    const existingBrokenIds = field.brokenWardIds ?? [];
    const triggeredWards = field.interactionWards.filter(
      (w) =>
        w.breaksOnWardedAttack &&
        !existingBrokenIds.includes(w.id) &&
        (!w.condition || matchesEntityTagCondition(w.condition, targetSelfTags, [], attackerSelfTags))
    );
    if (triggeredWards.length === 0) continue;
    const breaksEntireField = triggeredWards.some((w) => (w.breakScope ?? 'entire_effect') === 'entire_effect');
    if (breaksEntireField) {
      runningState = removeComponent(runningState, fieldId, ComponentType.Field);
    } else {
      const nextBrokenIds = Array.from(new Set([...existingBrokenIds, ...triggeredWards.map((w) => w.id)]));
      runningState = addComponent(runningState, fieldId, {
        ...field,
        brokenWardIds: nextBrokenIds
      });
    }
  }

  return runningState;
}
