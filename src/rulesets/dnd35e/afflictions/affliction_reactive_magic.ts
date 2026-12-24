import { addComponent, getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { collectSuspendedStatusSets, isStatusEffectSuspended } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type FieldComponent,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { DND35E_TAINT_METADATA_KEY } from '../constants/protocol_keys.constants.ts';
import { resolveDispelCheck } from '../magic/metamagic_dispel.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { diagnoseActorAfflictions, type DiagnosedAfflictionEntry } from './affliction_cure.ts';
import { exposeActorToAffliction } from './affliction_exposure.ts';

const FT_PER_TILE = 5;

function measureChebyshevDistanceFt(a: PositionComponent, b: PositionComponent): number {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  const dz = Math.abs((a.z ?? 0) - (b.z ?? 0));
  return Math.max(dx, dy, dz) * FT_PER_TILE;
}

/**
 * Minimal invocation descriptor shared by spells and psionic powers for matching
 * `reactiveSpellTrigger` wards (e.g., *BoVD Psychic Poison*).
 */
export interface ReactiveMagicInvocation {
  readonly school?: string | undefined;
  readonly descriptors: ReadonlyArray<string>;
  readonly tags?: ReadonlyArray<string> | undefined;
  readonly isPsionic?: boolean | undefined;
}

function normalizeToken(token: string): string {
  return token.toLowerCase().replace(/-/g, '_');
}

function matchesReactiveTrigger(
  trigger: {
    readonly schoolsAny: ReadonlyArray<string>;
    readonly descriptorsAny: ReadonlyArray<string>;
    readonly triggerOnPsionics: boolean;
  },
  invocation: ReactiveMagicInvocation
): boolean {
  const schoolNorm = normalizeToken(invocation.school ?? '');
  const descriptorsNorm = invocation.descriptors.map(normalizeToken);
  const tagsNorm = (invocation.tags ?? []).map(normalizeToken);
  const isPsionic =
    invocation.isPsionic === true ||
    tagsNorm.includes('psionic') ||
    descriptorsNorm.includes('psionic') ||
    descriptorsNorm.includes('psychic');

  if (trigger.triggerOnPsionics && isPsionic) return true;
  if (schoolNorm.length > 0 && trigger.schoolsAny.some((s) => normalizeToken(s) === schoolNorm)) return true;
  if (trigger.descriptorsAny.some((d) => descriptorsNorm.includes(normalizeToken(d)))) return true;
  return false;
}

/**
 * Triggers reactive spell/psionic affliction wards (such as *BoVD Psychic Poison*) stored on
 * targeted actors (`ActiveStatusEffect.reactiveAfflictionId`) or fields at caster/target tiles.
 */
export function triggerReactiveSpellAfflictions(
  state: GameState,
  params: {
    readonly casterId: EntityId;
    readonly targetIds: ReadonlyArray<EntityId>;
    readonly spell: ReactiveMagicInvocation;
    readonly casterPos?: PositionComponent | undefined;
    readonly targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
    readonly forcedSaveRoll?: number | undefined;
  }
): { readonly state: GameState; readonly triggeredCount: number } {
  const sysContent = getDnD35SystemContent(state.campaign);
  if (!sysContent) return { state, triggeredCount: 0 };

  let runningState = state;
  let triggeredCount = 0;

  for (const targetId of params.targetIds) {
    if (targetId === params.casterId) continue;
    const statusComp = getComponent(runningState, targetId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    if (!statusComp || statusComp.activeEffects.length === 0) continue;
    const suspended = collectSuspendedStatusSets(statusComp.activeEffects);

    for (const eff of statusComp.activeEffects) {
      const reactiveId = eff.reactiveAfflictionId;
      if (!reactiveId) continue;
      const statusDef = runningState.campaign.status[eff.baseStatusId ?? eff.effectId];
      if (isStatusEffectSuspended(eff, statusDef, suspended)) continue;

      const affDef = sysContent.poisons?.[reactiveId] ?? sysContent.diseases?.[reactiveId];
      if (!affDef?.reactiveSpellTrigger) continue;
      if (!matchesReactiveTrigger(affDef.reactiveSpellTrigger, params.spell)) continue;

      const casterName = resolveEntityDisplayName(runningState, params.casterId, 'Caster');
      runningState = addMessage(
        runningState,
        `[Reactive Ward] ${affDef.name} lashes back at ${casterName}!`,
        MessageLogCategory.CombatHit
      );
      const res = exposeActorToAffliction({
        state: runningState,
        targetId: params.casterId,
        afflictionId: reactiveId,
        sourceEntityId: targetId,
        vectorOverride: 'spell',
        ...(eff.reactiveAfflictionDc !== undefined ? { dcOverride: eff.reactiveAfflictionDc } : {}),
        ...(params.forcedSaveRoll !== undefined ? { forcedSaveRoll: params.forcedSaveRoll } : {}),
        sourcePath: `reactive_ward:${reactiveId}`
      });
      runningState = res.state;
      if (res.exposed) triggeredCount += 1;
    }
  }

  const probeCoords: ReadonlyArray<{ readonly x: number; readonly y: number; readonly z?: number | undefined }> = [
    ...(params.targetPos ? [params.targetPos] : []),
    ...(params.casterPos ? [params.casterPos] : [])
  ];
  if (probeCoords.length > 0) {
    const firedFieldIds = new Set<EntityId>();
    for (const entId of runningState.entities) {
      const fieldComp = getComponent(runningState, entId, ComponentType.Field) as FieldComponent | undefined;
      if (!fieldComp || firedFieldIds.has(entId)) continue;
      const fDef = runningState.campaign.fields[fieldComp.fieldType];
      if (!fDef?.hazardPayloadId) continue;
      const affDef = sysContent.poisons?.[fDef.hazardPayloadId] ?? sysContent.diseases?.[fDef.hazardPayloadId];
      if (!affDef?.reactiveSpellTrigger) continue;
      if (!matchesReactiveTrigger(affDef.reactiveSpellTrigger, params.spell)) continue;

      const fPos = getComponent(runningState, entId, ComponentType.Position) as PositionComponent | undefined;
      if (!fPos) continue;
      const matchesTile = probeCoords.some((c) => c.x === fPos.x && c.y === fPos.y && (c.z ?? 0) === (fPos.z ?? 0));
      if (!matchesTile) continue;

      firedFieldIds.add(entId);
      const res = exposeActorToAffliction({
        state: runningState,
        targetId: params.casterId,
        afflictionId: affDef.id,
        vectorOverride: 'spell',
        ...(fDef.hazardDc !== undefined ? { dcOverride: fDef.hazardDc } : {}),
        ...(fieldComp.sourceEntityId !== undefined ? { sourceEntityId: fieldComp.sourceEntityId } : {}),
        ...(params.forcedSaveRoll !== undefined ? { forcedSaveRoll: params.forcedSaveRoll } : {}),
        sourcePath: `reactive_field:${fieldComp.fieldType}:${affDef.id}`
      });
      runningState = res.state;
      if (res.exposed) triggeredCount += 1;
    }
  }

  return { state: runningState, triggeredCount };
}

/** Structured tainted item finding returned by `executeDetectDiseaseScan`. */
export interface DetectedTaintedItem {
  readonly itemEntityId: EntityId;
  readonly itemName: string;
  readonly afflictionId: string;
}

/**
 * Scans living creatures (diagnosing hidden incubating diseases and asymptomatic carriers) and
 * tainted consumable items within `rangeFt` of `casterId` (used by *Detect Disease*).
 */
export function executeDetectDiseaseScan(
  state: GameState,
  casterId: EntityId,
  rangeFt: number,
  detectTaintedConsumables = true
): {
  readonly state: GameState;
  readonly creatures: ReadonlyArray<{
    readonly entityId: EntityId;
    readonly findings: ReadonlyArray<DiagnosedAfflictionEntry>;
  }>;
  readonly taintedItems: ReadonlyArray<DetectedTaintedItem>;
} {
  const casterPos = getComponent(state, casterId, ComponentType.Position) as PositionComponent | undefined;
  let runningState = state;
  const creatures: Array<{ readonly entityId: EntityId; readonly findings: ReadonlyArray<DiagnosedAfflictionEntry> }> =
    [];
  const taintedItemIds = new Set<EntityId>();

  for (const entityId of runningState.entities) {
    const pos = getComponent(runningState, entityId, ComponentType.Position) as PositionComponent | undefined;
    if (entityId !== casterId && casterPos && (!pos || measureChebyshevDistanceFt(casterPos, pos) > rangeFt)) {
      continue;
    }

    if (getComponent(runningState, entityId, ComponentType.StatusEffects) !== undefined) {
      const diag = diagnoseActorAfflictions({
        state: runningState,
        targetId: entityId
      });
      runningState = diag.state;
      if (diag.findings.length > 0) {
        creatures.push({ entityId, findings: diag.findings });
      }
    }

    if (detectTaintedConsumables) {
      if (getComponent(runningState, entityId, ComponentType.Item) !== undefined) {
        taintedItemIds.add(entityId);
      }
      const inv = getComponent(runningState, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
      for (const itemId of inv?.items ?? []) taintedItemIds.add(itemId);
    }
  }

  const taintedItems: DetectedTaintedItem[] = [];
  for (const itemEntityId of taintedItemIds) {
    const itemComp = getComponent(runningState, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
    const affId = itemComp?.customMetadata?.[DND35E_TAINT_METADATA_KEY.AfflictionId];
    if (!itemComp || typeof affId !== 'string' || affId.length === 0) continue;
    taintedItems.push({
      itemEntityId,
      itemName: resolveEntityDisplayName(runningState, itemEntityId, itemComp.itemId),
      afflictionId: affId
    });
  }

  const parts: string[] = [];
  for (const entry of creatures) {
    const name = resolveEntityDisplayName(runningState, entry.entityId, 'Creature');
    const details = entry.findings
      .map((f) => (f.asymptomaticCarrier ? `${f.name} (Asymptomatic Carrier)` : `${f.name} (${f.stage})`))
      .join(', ');
    parts.push(`${name}: ${details}`);
  }
  for (const item of taintedItems) {
    parts.push(`Tainted ${item.itemName} (${item.afflictionId})`);
  }

  runningState = addMessage(
    runningState,
    parts.length === 0
      ? `Detect Disease: No diseases or tainted consumables detected within ${rangeFt} ft.`
      : `Detect Disease: ${parts.join('; ')}.`,
    MessageLogCategory.System
  );

  return { state: runningState, creatures, taintedItems };
}

/**
 * Attempts to dispel active afflictions on `targetId` declaring `cureRequirements.dispellableCasterLevel`
 * via RAW *Dispel Magic* / *Greater Dispel Magic* CL check (`1d20 + min(CL, cap) vs 11 + dispellableCasterLevel`).
 */
export function dispelMagicAfflictionsOnTarget(
  state: GameState,
  targetId: EntityId,
  effectiveCasterLevel: number,
  isGreaterDispel?: boolean,
  forcedRoll?: number
): { readonly state: GameState; readonly dispelledCount: number } {
  const statusComp = getComponent(state, targetId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statusComp || statusComp.activeEffects.length === 0) {
    return { state, dispelledCount: 0 };
  }
  const sysContent = getDnD35SystemContent(state.campaign);
  if (!sysContent) return { state, dispelledCount: 0 };

  let dispelledCount = 0;
  const removedConditions: string[] = [];
  const remaining = statusComp.activeEffects.filter((eff) => {
    const prog = eff.progressionState;
    if (!prog || prog.stage === 'recovered') return true;
    const affDef = sysContent.poisons?.[prog.payloadId] ?? sysContent.diseases?.[prog.payloadId];
    const targetCl = affDef?.cureRequirements.dispellableCasterLevel;
    if (targetCl === undefined) return true;

    const check = resolveDispelCheck(effectiveCasterLevel, targetCl, isGreaterDispel, forcedRoll);
    if (!check.dispelled) return true;
    dispelledCount += 1;
    if (eff.linkedConditionId) removedConditions.push(eff.linkedConditionId);
    return false;
  });

  if (dispelledCount === 0) {
    return { state, dispelledCount: 0 };
  }

  let runningState =
    remaining.length === 0
      ? removeComponent(state, targetId, ComponentType.StatusEffects)
      : addComponent(state, targetId, { ...statusComp, activeEffects: remaining });

  if (removedConditions.length > 0) {
    const targetDnd = getDnD35EntityData(runningState, targetId);
    const nextConds = (targetDnd.conditions ?? []).filter((cond) => {
      if (!removedConditions.includes(cond)) return true;
      return remaining.some((rem) => rem.linkedConditionId === cond);
    });
    runningState = setDnD35EntityData(runningState, targetId, {
      ...targetDnd,
      conditions: nextConds
    });
  }

  return { state: runningState, dispelledCount };
}
