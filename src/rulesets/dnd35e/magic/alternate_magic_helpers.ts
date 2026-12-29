/**
 * @file Shared alternate-magic execution helpers (spatial field suppression checks and
 * declarative `spellEffectUnits` / `effectBundle` delivery through `spell_cast_effects.ts`).
 */

import { getComponent, queryEntities } from '../../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { collectTargetsInScope } from '../../../systems/targeting_primitives.ts';
import {
  ComponentType,
  type FieldComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { processDnD35eDamage } from '../cartridge/dnd35e_combat_adapter.ts';
import { resolveActorSaveModifierFromDAG } from '../combat/save_modifier_helper.ts';
import { resolveActorSavingThrow } from '../combat/saving_throw_resolver.ts';
import { getCapabilityUnit } from '../modifiers/capability_units.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { measureDnD35Distance3DFt } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { type CapabilityClassification } from '../types/dnd35e.types.ts';
import { type DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35EffectBundle } from '../types/system/effect_system.types.ts';
import type { DnD35SpellDefinition, DnD35SpellEffectUnit } from '../types/system/spell_system.types.ts';
import { resolveEffectiveResistanceAgainstEffect, rollResistancePenetrationCheck } from './resistance_resolver.ts';
import { applyResolvedSpellEffectsToTarget } from './spell_cast_effects.ts';

/** Parameters for resolving targets and applying declarative effect bundles from alternate magic. */
export interface DeclarativeMagicDispatchParams {
  readonly state: GameState;
  readonly casterId: EntityId;
  readonly effectId: string;
  readonly displayName: string;
  readonly level: number;
  readonly classification: CapabilityClassification;
  readonly duration: string;
  readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly targetScope: 'self' | 'single_creature' | 'ally' | 'enemy' | 'area' | 'creature' | 'object';
  readonly areaRadiusFt?: number | undefined;
  readonly saveType: 'none' | 'fort' | 'ref' | 'will';
  readonly saveEffect: 'none' | 'half' | 'negates' | 'partial';
  readonly saveDc: number;
  readonly casterLevel: number;
  readonly casterAbilityMod: number;
  readonly allowsSpellResistance: boolean;
  readonly units: ReadonlyArray<DnD35SpellEffectUnit>;
  readonly effectBundle?: DnD35EffectBundle | undefined;
  readonly sysContent: DnD35SystemContent | undefined;
  readonly statusIdOverride?: string | undefined;
  readonly sourcePathOverride?: string | undefined;
  readonly forcedSaveRoll?: number | undefined;
  readonly forcedSrRoll?: number | undefined;
}

/** Returns true if `actorId` stands inside a spatial field matching `fieldType` or suppressing `suppressedTag`. */
export function isActorUnderSpatialSuppression(
  state: Readonly<GameState>,
  actorId: EntityId,
  fieldType: string,
  suppressedTag: string
): boolean {
  const pos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) return false;
  for (const fid of queryEntities(state, [ComponentType.Field])) {
    const field = getComponent(state, fid, ComponentType.Field) as FieldComponent | undefined;
    const fpos = getComponent(state, fid, ComponentType.Position) as PositionComponent | undefined;
    if (!field || !fpos || (fpos.z ?? 0) !== (pos.z ?? 0)) continue;
    if (field.fieldType !== fieldType && !(field.suppressedTags ?? []).includes(suppressedTag)) continue;
    const distFt = measureDnD35Distance3DFt(fpos.x, fpos.y, fpos.z ?? 0, pos.x, pos.y, pos.z ?? 0);
    if (distFt <= (field.radiusFt ?? 0)) return true;
  }
  return false;
}

/** Resolves all living targets in scope around `targetPos` via Tier 1 `collectTargetsInScope`. */
function collectTargetEntityIds(
  state: Readonly<GameState>,
  casterId: EntityId,
  targetScope: DeclarativeMagicDispatchParams['targetScope'],
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  areaRadiusFt: number
): ReadonlyArray<EntityId> {
  return collectTargetsInScope(state, casterId, targetScope, targetPos, areaRadiusFt, measureDnD35Distance3DFt);
}

/**
 * Read-only Zone 1 preflight verifying that `units` include a spatial field or at least one valid target exists.
 */
export function hasValidDeclarativeMagicTarget(params: {
  readonly state: Readonly<GameState>;
  readonly casterId: EntityId;
  readonly targetScope: DeclarativeMagicDispatchParams['targetScope'];
  readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly areaRadiusFt?: number | undefined;
  readonly units: ReadonlyArray<DnD35SpellEffectUnit>;
}): boolean {
  if (params.units.some((u) => u.type === 'spatial_field')) {
    return true;
  }
  return (
    collectTargetEntityIds(
      params.state,
      params.casterId,
      params.targetScope,
      params.targetPos,
      params.areaRadiusFt ?? 0
    ).length > 0
  );
}

/** Dispatches declarative `spellEffectUnits` and `effectBundle` from Pact, Shadow, or Truename abilities. */
export function applyDeclarativeMagicEffects(params: DeclarativeMagicDispatchParams): {
  readonly state: GameState;
  readonly hitCount: number;
  readonly blockedBySrCount: number;
  readonly noValidTarget: boolean;
} {
  let runningState = params.state;
  const fieldUnits = params.units.filter((u) => u.type === 'spatial_field');
  const targetUnits = params.units.filter((u) => u.type !== 'spatial_field');
  const targets = collectTargetEntityIds(
    runningState,
    params.casterId,
    params.targetScope,
    params.targetPos,
    params.areaRadiusFt ?? 0
  );
  if (targets.length === 0 && fieldUnits.length === 0) {
    return {
      state: reportActorActionBlocked(runningState, params.casterId, {
        headText: 'No Target',
        logMessage: `${params.displayName}: No valid target at destination.`
      }),
      hitCount: 0,
      blockedBySrCount: 0,
      noValidTarget: true
    };
  }

  const casterDnd = getDnD35EntityData(runningState, params.casterId);
  const totalBab = aggregateProgressionChassis(casterDnd.tracks, 0, casterDnd.levelAdjustment ?? 0).totalBab;
  const synthSpell: DnD35SpellDefinition = {
    id: params.effectId,
    name: params.displayName,
    sourceOrigin: 'non_srd',
    description: params.displayName,
    level: params.level,
    levelByClass: {},
    levelByDomain: {},
    levelByAccessTag: {},
    school: 'universal',
    descriptors: [],
    classification: params.classification,
    castingTime: 'standard',
    range: 'close',
    duration: params.duration,
    components: {
      verbal: false,
      somatic: false,
      material: false,
      focus: false,
      divineFocus: false,
      xpCost: 0,
      sacrifice: false,
      corrupt: false,
      casterCosts: []
    },
    allowsSpellResistance: params.allowsSpellResistance,
    aoeShape: params.areaRadiusFt ? 'burst' : 'single',
    aoeRadiusFt: params.areaRadiusFt ?? 0,
    effectUnits: [...params.units],
    ...(params.effectBundle !== undefined ? { effectBundle: params.effectBundle } : {}),
    tags: []
  };

  let hitCount = 0;
  let blockedBySrCount = 0;
  const castId = `alt_${runningState.globalTurn}_${params.effectId}`;

  if (fieldUnits.length > 0) {
    runningState = applyResolvedSpellEffectsToTarget({
      state: runningState,
      casterId: params.casterId,
      targetId: params.casterId,
      targetPos: params.targetPos,
      spell: synthSpell,
      units: fieldUnits,
      casterLevel: params.casterLevel,
      castId,
      metamagic: {},
      casterAbilityMod: params.casterAbilityMod,
      totalBab,
      saveResultByUnitId: {},
      sysContent: params.sysContent,
      ...(params.statusIdOverride !== undefined ? { statusIdOverride: params.statusIdOverride } : {}),
      ...(params.sourcePathOverride !== undefined ? { sourcePathOverride: params.sourcePathOverride } : {})
    });
    hitCount += 1;
  }

  const effectiveTargetUnits = targetUnits.length > 0 || fieldUnits.length > 0 ? targetUnits : params.units;

  for (const tid of targets) {
    if (effectiveTargetUnits.length === 0 && !params.effectBundle) {
      continue;
    }
    const checkSr =
      getCapabilityUnit(params.classification).checksSpellResistance(params.allowsSpellResistance) &&
      tid !== params.casterId &&
      isHostile(runningState, params.casterId, tid);
    if (checkSr) {
      const res = resolveEffectiveResistanceAgainstEffect(runningState, tid, 'magic');
      if (res.effectiveResistance > 0) {
        const pen = rollResistancePenetrationCheck({
          casterOrManifesterLevel: params.casterLevel,
          targetResistance: res.effectiveResistance,
          ...(params.forcedSrRoll !== undefined ? { forcedRoll: params.forcedSrRoll } : {})
        });
        if (!pen.penetrated) {
          blockedBySrCount += 1;
          runningState = addMessage(
            runningState,
            `${params.displayName} failed to overcome Spell Resistance (${pen.total} vs SR ${res.effectiveResistance}).`,
            MessageLogCategory.CombatMiss
          );
          continue;
        }
      }
    }

    const saveResultByUnitId: Record<string, boolean> = {};
    if (params.saveType !== 'none' && params.saveEffect !== 'none') {
      const saveRes = resolveActorSavingThrow({
        state: runningState,
        entityId: tid,
        saveType: params.saveType,
        saveModifier: resolveActorSaveModifierFromDAG(runningState, tid, params.saveType),
        dc: params.saveDc,
        saveEffect: params.saveEffect,
        effectId: params.effectId,
        sourceEntityId: params.casterId,
        ...(params.forcedSaveRoll !== undefined ? { forcedNaturalRoll: params.forcedSaveRoll } : {})
      });
      runningState = saveRes.state;
      saveResultByUnitId['top_level'] = saveRes.success;
      for (const u of params.units) {
        saveResultByUnitId[u.unitId] = saveRes.success;
      }
      if (saveRes.success && params.saveEffect === 'negates') {
        continue;
      }
    }

    runningState = applyResolvedSpellEffectsToTarget({
      state: runningState,
      casterId: params.casterId,
      targetId: tid,
      targetPos: params.targetPos,
      spell: synthSpell,
      units: effectiveTargetUnits,
      casterLevel: params.casterLevel,
      castId,
      metamagic: {},
      casterAbilityMod: params.casterAbilityMod,
      totalBab,
      saveResultByUnitId,
      sysContent: params.sysContent,
      ...(params.statusIdOverride !== undefined ? { statusIdOverride: params.statusIdOverride } : {}),
      ...(params.sourcePathOverride !== undefined ? { sourcePathOverride: params.sourcePathOverride } : {})
    });
    hitCount += 1;
  }

  if (hitCount > 0) {
    runningState = processDnD35eDamage(runningState);
  }
  return { state: runningState, hitCount, blockedBySrCount, noValidTarget: false };
}

/** Checks whether any active `StatusEffectsComponent` entry on any entity matches `statusPrefix`. */
export function hasActiveStatusPrefixAcrossEntities(state: Readonly<GameState>, statusPrefix: string): boolean {
  for (const eid of state.entities) {
    const comp = getComponent(state, eid, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
    if (!comp) continue;
    for (const eff of comp.activeEffects) {
      if (eff.effectId.startsWith(statusPrefix) && (eff.duration > 0 || eff.isPermanent === true)) {
        return true;
      }
    }
  }
  return false;
}
