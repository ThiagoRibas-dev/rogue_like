/**
 * @file Unified AoE Target Acquisition, Saving Throw, Evasion, and Payload Delivery Engine.
 * Shared SPOC backing both `executeDragonBreathWeaponMode` and `executeLiveDnD35eSpecialAttackUnit`
 * inside `breath_weapon_resolver.ts` while keeping the module graph strictly acyclic (zero spell-cast imports).
 */

import { AttackDeliveryKind } from '../../../constants/friendly_fire.constants.ts';
import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { has3DLineOfSight } from '../../../map/fov_3d.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { canAttackHarmTarget } from '../../../systems/combat/friendly_fire.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { resolveCardinalFacingVector } from '../../../systems/movement_footprint.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type DamageComponent,
  type FighterComponent,
  type PositionComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG, type DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from '../cartridge/dnd35e_damage_processor.ts';
import { DND35E_FEATURE_TAG } from '../constants/protocol_keys.constants.ts';
import { isTargetInsideEmitterAntimagicCone } from '../magic/antimagic_zone.ts';
import { computeAoEAffectedSquares } from '../magic/aoe_rest.ts';
import { dndFloor } from '../math/multipliers.ts';
import { hasActorImmunity } from '../semantic_tags.ts';
import { FEET_PER_GRID_SQUARE, measureFootprintToFootprintDistance3DFt } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { AbilityId, DnD35ConditionId, SaveType } from '../types/dnd35e.types.ts';
import { applyDnD35eAbilityLossToActor } from './ability_loss_helper.ts';
import { applyConditionWithEscalation } from './condition_registry.ts';
import { resolveActorSavingThrow } from './saving_throw_resolver.ts';

/** Evasion tier derived from defender self-tags on Reflex saves. */
export type ReflexEvasionTier = 'none' | 'evasion' | 'improved_evasion';

/** Parameters controlling unified AoE / explicit target acquisition. */
export interface AoETargetAcquisitionParams {
  readonly attackerId: EntityId;
  readonly targetEntityId?: EntityId | undefined;
  readonly validateExplicitTarget?: boolean | undefined;
  readonly shape?: 'cone' | 'line' | 'radius' | 'emanation' | 'burst' | 'spread' | 'cylinder' | string | undefined;
  readonly rangeFt: number;
  readonly targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
  readonly useGeometricShapeTiles?: boolean | undefined;
  readonly requireLos?: boolean | undefined;
  readonly excludeSelf?: boolean | undefined;
  readonly excludeAllies?: boolean | undefined;
}

const RADIAL_CENTERED_AOE_SHAPES: ReadonlySet<string> = new Set(['burst', 'spread', 'emanation', 'cylinder', 'radius']);

/** Resolves the Reflex evasion tier (`none | evasion | improved_evasion`) for an actor. */
export function resolveTargetEvasionTier(
  saveType: SaveType,
  targetSelfTags: ReadonlyArray<string> | undefined
): ReflexEvasionTier {
  if (saveType !== 'ref' || !targetSelfTags) return 'none';
  if (targetSelfTags.includes(DND35E_FEATURE_TAG.ImprovedEvasion)) return 'improved_evasion';
  if (targetSelfTags.includes(DND35E_FEATURE_TAG.Evasion)) return 'evasion';
  return 'none';
}

function buildDirectionalAoETileSet(
  state: GameState,
  actorPos: PositionComponent,
  shape: 'cone' | 'line',
  rangeFt: number,
  rawAim?: { readonly x: number; readonly y: number }
): ReadonlySet<string> {
  const fw = actorPos.footprintWidth ?? 1;
  const fh = actorPos.footprintHeight ?? 1;
  const facingVec = resolveCardinalFacingVector(actorPos.facing);
  const minX = actorPos.x;
  const maxX = actorPos.x + fw - 1;
  const minY = actorPos.y;
  const maxY = actorPos.y + fh - 1;

  let originX: number;
  let originY: number;
  let dirX: number;
  let dirY: number;

  if (rawAim && (rawAim.x < minX || rawAim.x > maxX || rawAim.y < minY || rawAim.y > maxY)) {
    if (rawAim.x > maxX) {
      originX = maxX;
      dirX = rawAim.x - maxX;
    } else if (rawAim.x < minX) {
      originX = minX;
      dirX = rawAim.x - minX;
    } else {
      originX = rawAim.x;
      dirX = 0;
    }

    if (rawAim.y > maxY) {
      originY = maxY;
      dirY = rawAim.y - maxY;
    } else if (rawAim.y < minY) {
      originY = minY;
      dirY = rawAim.y - minY;
    } else {
      originY = rawAim.y;
      dirY = 0;
    }
  } else {
    dirX = facingVec.dx || 1;
    dirY = facingVec.dy;
    originX = dirX > 0 ? maxX : dirX < 0 ? minX : actorPos.x + Math.floor((fw - 1) / 2);
    originY = dirY > 0 ? maxY : dirY < 0 ? minY : actorPos.y + Math.floor((fh - 1) / 2);
  }

  const origin = { x: originX, y: originY };
  const tileRadius = Math.max(1, dndFloor(rangeFt / FEET_PER_GRID_SQUARE));
  const len = Math.hypot(dirX, dirY) || 1;
  const aimTarget =
    shape === 'line'
      ? {
          x: origin.x + Math.round((dirX / len) * tileRadius),
          y: origin.y + Math.round((dirY / len) * tileRadius)
        }
      : rawAim && (rawAim.x !== origin.x || rawAim.y !== origin.y)
        ? rawAim
        : { x: origin.x + (Math.sign(dirX) || 1), y: origin.y + Math.sign(dirY) };
  const isWallAt = (x: number, y: number): boolean =>
    !isInMapBounds(state.map, x, y) || !(getTileDefAt(state, x, y)?.transparent ?? false);
  const affectedSquares = computeAoEAffectedSquares(shape, origin, aimTarget, rangeFt, isWallAt, { state });
  return new Set(affectedSquares.map((sq) => `${sq.x},${sq.y}`));
}

/**
 * Resolves valid target entity IDs for a breath weapon or monster special attack using
 * shared cone/line tile geometry, 3D footprint range, optional 3D LOS, and friendly-fire filtering.
 */
export function resolveAoESaveTargetIds(state: GameState, params: AoETargetAcquisitionParams): ReadonlyArray<EntityId> {
  const excludeSelf = params.excludeSelf ?? true;
  const allowSelfHit = !excludeSelf;
  const skipAllies = params.excludeAllies === true;

  if (params.targetEntityId !== undefined) {
    if (params.validateExplicitTarget !== true) {
      return [params.targetEntityId];
    }
    return canAttackHarmTarget(state, params.attackerId, params.targetEntityId, AttackDeliveryKind.Breath, {
      isOffensive: true,
      isExplicitTarget: true,
      allowSelfHit,
      ...(skipAllies ? { skipAllies: true } : {})
    })
      ? [params.targetEntityId]
      : [];
  }

  const actorPos = getComponent(state, params.attackerId, ComponentType.Position) as PositionComponent | undefined;
  const isDirectionalShape =
    params.useGeometricShapeTiles === true && (params.shape === 'cone' || params.shape === 'line');
  const aoeTileSet =
    actorPos && isDirectionalShape
      ? buildDirectionalAoETileSet(state, actorPos, params.shape as 'cone' | 'line', params.rangeFt, params.targetPos)
      : undefined;
  const radialOriginPos =
    !isDirectionalShape &&
    params.targetPos !== undefined &&
    (params.shape === undefined || RADIAL_CENTERED_AOE_SHAPES.has(params.shape))
      ? {
          x: params.targetPos.x,
          y: params.targetPos.y,
          z: params.targetPos.z ?? actorPos?.z ?? 0
        }
      : actorPos;

  const targets: EntityId[] = [];
  for (const candId of state.entities) {
    if (excludeSelf && candId === params.attackerId) continue;
    const fighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
    const candPos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
    if (!fighter || fighter.hp <= 0 || !candPos) continue;
    if (
      !canAttackHarmTarget(state, params.attackerId, candId, AttackDeliveryKind.Breath, {
        isOffensive: true,
        allowSelfHit,
        ...(skipAllies ? { skipAllies: true } : {})
      })
    ) {
      continue;
    }

    if (aoeTileSet) {
      const cw = candPos.footprintWidth ?? 1;
      const ch = candPos.footprintHeight ?? 1;
      let overlaps = false;
      for (let oy = 0; oy < ch && !overlaps; oy++) {
        for (let ox = 0; ox < cw && !overlaps; ox++) {
          if (aoeTileSet.has(`${candPos.x + ox},${candPos.y + oy}`)) {
            overlaps = true;
          }
        }
      }
      if (!overlaps) continue;
    } else if (radialOriginPos && params.rangeFt > 0) {
      const distFt = measureFootprintToFootprintDistance3DFt(radialOriginPos, candPos);
      if (distFt > params.rangeFt) continue;
      if (
        params.requireLos === true &&
        !has3DLineOfSight(
          state,
          radialOriginPos.x,
          radialOriginPos.y,
          radialOriginPos.z ?? 0,
          candPos.x,
          candPos.y,
          candPos.z ?? 0
        )
      ) {
        continue;
      }
    }
    targets.push(candId);
  }
  return targets;
}

/**
 * Splits `totalAmount` evenly across `damageTypes`, queues `DamageComponent` instances onto `targetId`,
 * and invokes `processDnD35eDamage`.
 */
export function queueAndProcessTypedAoEDamage(
  state: GameState,
  attackerId: EntityId,
  targetId: EntityId,
  totalAmount: number,
  damageTypes: ReadonlyArray<string>,
  baseTags: ReadonlyArray<string>
): GameState {
  if (totalAmount <= 0) return state;
  const types = damageTypes.length > 0 ? damageTypes : ['untyped'];
  const existingDmg = getComponent(state, targetId, ComponentType.Damage) as DamageComponent | undefined;
  const perType = Math.floor(totalAmount / types.length);
  const remainder = totalAmount % types.length;
  const instances = types
    .map((dType, idx) => ({
      amount: perType + (idx === 0 ? remainder : 0),
      sourceEntityId: attackerId,
      tags: [...baseTags, dType]
    }))
    .filter((inst) => inst.amount > 0);
  if (instances.length === 0) return state;
  const queued = addComponent(state, targetId, {
    type: ComponentType.Damage,
    instances: existingDmg ? [...existingDmg.instances, ...instances] : instances
  });
  return processDnD35eDamage(queued);
}

/**
 * Applies a condition ID (with escalation) and linked debuff `ActiveStatusEffect` onto `targetId`.
 */
export function applyConditionStatusPayload(
  state: GameState,
  attackerId: EntityId,
  targetId: EntityId,
  params: {
    readonly statusId: string;
    readonly displayName: string;
    readonly conditionId: string;
    readonly durationRounds: number;
    readonly shouldEscalateCondition: boolean;
    readonly grantedTags?: ReadonlyArray<string> | undefined;
    readonly isPermanent?: boolean | undefined;
  }
): GameState {
  let nextState = state;
  if (params.shouldEscalateCondition) {
    const tDnd = getDnD35EntityData(nextState, targetId);
    nextState = setDnD35EntityData(nextState, targetId, {
      ...tDnd,
      conditions: applyConditionWithEscalation(tDnd.conditions, params.conditionId as DnD35ConditionId)
    });
  }
  return applyStatusEffect(nextState, targetId, params.statusId, params.durationRounds, attackerId, undefined, {
    displayName: params.displayName,
    ...(params.shouldEscalateCondition ? { linkedConditionId: params.conditionId } : {}),
    ...(params.grantedTags && params.grantedTags.length > 0 ? { grantedTags: params.grantedTags } : {}),
    ...(params.isPermanent === true ? { isPermanent: true } : {}),
    replaceExisting: true,
    polarity: 'debuff'
  });
}

/** Applies ability damage to a target and returns both the updated state and total applied loss. */
export function applyAbilityDamagePayload(
  state: GameState,
  attackerId: EntityId,
  targetId: EntityId,
  ability: AbilityId,
  amount: number
): { readonly state: GameState; readonly appliedAmount: number } {
  const lossRes = applyDnD35eAbilityLossToActor(state, targetId, [{ ability, kind: 'damage', amount }], {
    killerId: attackerId
  });
  return {
    state: lossRes.state,
    appliedAmount: lossRes.applied.reduce((sum, entry) => sum + entry.amount, 0)
  };
}

/** Per-target damage specification for `executeAoESavePayloadLoop`. */
export interface AoEDamagePayloadConfig {
  readonly rollBaseDamage: () => number;
  readonly scaleDamageOnSave?: ((baseAmount: number, damageMultiplier: number) => number) | undefined;
  readonly damageTypes: ReadonlyArray<string>;
  readonly damageTags: ReadonlyArray<string>;
  readonly logOnDamage?:
    | ((
        targetName: string,
        amount: number,
        types: ReadonlyArray<string>,
        saveSucceeded: boolean,
        saveTotal: number
      ) => string)
    | undefined;
  readonly logOnEvaded?: ((targetName: string) => string) | undefined;
  readonly onDamageApplied?:
    ((state: GameState, targetId: EntityId, targetName: string, types: ReadonlyArray<string>) => GameState) | undefined;
}

/** Per-target secondary payload (conditions, ongoing burn, ability loss, negative levels) for `executeAoESavePayloadLoop`. */
export interface AoESecondaryPayloadConfig {
  readonly resolveCondition?:
    | (() => {
        readonly statusId: string;
        readonly displayName: string;
        readonly conditionId: string;
        readonly durationRounds: number;
        readonly shouldEscalateCondition: boolean;
        readonly grantedTags?: ReadonlyArray<string> | undefined;
        readonly isPermanent?: boolean | undefined;
        readonly logMessage: (targetName: string) => string;
      })
    | undefined;
  readonly ongoingBurn?:
    | {
        readonly statusId: string;
        readonly displayName: string;
        readonly durationRounds: number;
        readonly damageDice: string;
        readonly damageType: string;
      }
    | undefined;
  readonly resolveAbilityDamage?:
    | (() => {
        readonly ability: AbilityId;
        readonly amount: number;
        readonly logMessage?: ((targetName: string, appliedAmount: number) => string) | undefined;
      })
    | undefined;
  readonly negativeLevels?: number | undefined;
}

/** Pre-save hook allowing callers to run touch-attack gating or custom delegation (e.g., spell-cast special attacks). */
export type AoEPreSaveTargetHook = (ctx: {
  readonly state: GameState;
  readonly targetId: EntityId;
  readonly targetName: string;
  readonly targetDag: DnD35EntityDAGResult | undefined;
}) => {
  readonly state: GameState;
  readonly handled: boolean;
  readonly recordAffected?: boolean | undefined;
};

/** Declarative parameters for the unified per-target AoE save/immunity/damage/payload loop. */
export interface AoESavePayloadLoopParams {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly attackerName: string;
  readonly effectName: string;
  readonly effectId: string;
  readonly targetIds: ReadonlyArray<EntityId>;
  readonly effectTags: ReadonlyArray<string>;
  readonly attackerSelfTags?: ReadonlyArray<string> | undefined;
  readonly defaultTargetLabelPrefix?: string | undefined;
  readonly checkAntimagicCone?: boolean | undefined;
  readonly excludedTargetTagsAny?: ReadonlyArray<string> | undefined;
  readonly immunityTokens?: ReadonlyArray<string> | undefined;
  readonly immuneLogCategory?: MessageLogCategory | undefined;
  readonly saveType?: SaveType | undefined;
  readonly saveDc: number;
  readonly saveEffect: 'negates' | 'half' | 'partial' | 'disbelief' | 'none';
  readonly forcedSaveRoll?: number | undefined;
  readonly beforeTargetSave?: AoEPreSaveTargetHook | undefined;
  readonly damagePayload?: AoEDamagePayloadConfig | undefined;
  readonly secondaryPayload?: AoESecondaryPayloadConfig | undefined;
  readonly skipSecondaryOnDamageMode?: boolean | undefined;
  readonly logOnSecondaryResisted?: ((targetName: string, saveTotal: number) => string) | undefined;
}

/**
 * Unified per-target AoE save & payload execution loop shared by dragon breath weapons
 * and monster special attacks: antimagic cone check -> DAG & immunity gate -> pre-save gate ->
 * saving throw with Evasion -> typed damage -> secondary payloads (condition, burn, ability damage, negative levels).
 */
export function executeAoESavePayloadLoop(params: AoESavePayloadLoopParams): {
  readonly state: GameState;
  readonly affectedTargetIds: ReadonlyArray<EntityId>;
  readonly savedTargetIds: ReadonlyArray<EntityId>;
} {
  let runningState = params.state;
  const affectedTargetIds: EntityId[] = [];
  const savedTargetIds: EntityId[] = [];
  const defaultPrefix = params.defaultTargetLabelPrefix ?? 'Target';

  for (const tid of params.targetIds) {
    if (
      params.checkAntimagicCone === true &&
      isTargetInsideEmitterAntimagicCone(runningState, params.attackerId, tid)
    ) {
      const blockedName = resolveEntityDisplayName(runningState, tid, defaultPrefix);
      runningState = addMessage(
        runningState,
        `${params.attackerName}'s ${params.effectName} fizzles against ${blockedName} inside the antimagic cone.`,
        MessageLogCategory.System
      );
      continue;
    }

    const tName = resolveEntityDisplayName(runningState, tid, `${defaultPrefix} #${tid}`);
    const tDag =
      evaluateDnD35eEntityDAG(runningState, tid, {
        effectTags: params.effectTags,
        ...(params.attackerSelfTags !== undefined ? { targetTags: params.attackerSelfTags } : {})
      }) ?? evaluateDnD35eEntityDAG(runningState, tid);
    const targetTags = tDag?.selfTags ?? [];

    if (
      params.excludedTargetTagsAny &&
      params.excludedTargetTagsAny.length > 0 &&
      params.excludedTargetTagsAny.some((t) => targetTags.includes(t))
    ) {
      continue;
    }

    if (params.immunityTokens && params.immunityTokens.length > 0) {
      const targetImmunities = tDag?.dndData.immunities ?? getDnD35EntityData(runningState, tid).immunities;
      if (params.immunityTokens.some((tok) => hasActorImmunity(targetImmunities, targetTags, tok))) {
        runningState = addMessage(
          runningState,
          `${tName} is immune to ${params.effectName}!`,
          params.immuneLogCategory ?? MessageLogCategory.System
        );
        continue;
      }
    }

    if (params.beforeTargetSave !== undefined) {
      const preRes = params.beforeTargetSave({
        state: runningState,
        targetId: tid,
        targetName: tName,
        targetDag: tDag
      });
      runningState = preRes.state;
      if (preRes.handled) {
        if (preRes.recordAffected === true) affectedTargetIds.push(tid);
        continue;
      }
    }

    let saveSucceeded = false;
    let saveTotal = 0;
    let damageMultiplier = 1;
    if (params.saveType !== undefined) {
      const saveMod = tDag?.dagResult.saves[params.saveType] ?? 0;
      const evasionTier = resolveTargetEvasionTier(params.saveType, targetTags);
      const saveRes = resolveActorSavingThrow({
        state: runningState,
        entityId: tid,
        saveType: params.saveType,
        saveModifier: saveMod,
        dc: params.saveDc,
        saveEffect: params.saveEffect,
        evasionTier,
        effectId: params.effectId,
        effectTags: params.effectTags,
        sourceEntityId: params.attackerId,
        ...(params.forcedSaveRoll !== undefined ? { forcedNaturalRoll: params.forcedSaveRoll } : {})
      });
      runningState = saveRes.state;
      saveSucceeded = saveRes.success;
      saveTotal = saveRes.total;
      damageMultiplier = saveRes.damageMultiplier;
      if (saveSucceeded) {
        savedTargetIds.push(tid);
      }
    }

    let targetDamaged = false;
    if (params.damagePayload !== undefined) {
      const baseDmg = params.damagePayload.rollBaseDamage();
      const finalAmt =
        damageMultiplier <= 0
          ? 0
          : params.damagePayload.scaleDamageOnSave !== undefined
            ? params.damagePayload.scaleDamageOnSave(baseDmg, damageMultiplier)
            : Math.floor(baseDmg * damageMultiplier);
      if (finalAmt > 0) {
        targetDamaged = true;
        const types = params.damagePayload.damageTypes.length > 0 ? params.damagePayload.damageTypes : ['untyped'];
        if (params.damagePayload.logOnDamage !== undefined) {
          runningState = addMessage(
            runningState,
            params.damagePayload.logOnDamage(tName, finalAmt, types, saveSucceeded, saveTotal),
            MessageLogCategory.CombatHit
          );
        }
        runningState = queueAndProcessTypedAoEDamage(
          runningState,
          params.attackerId,
          tid,
          finalAmt,
          types,
          params.damagePayload.damageTags
        );
        if (params.damagePayload.onDamageApplied !== undefined) {
          runningState = params.damagePayload.onDamageApplied(runningState, tid, tName, types);
        }
      } else if (params.damagePayload.logOnEvaded !== undefined) {
        runningState = addMessage(runningState, params.damagePayload.logOnEvaded(tName), MessageLogCategory.CombatMiss);
      }
      if (params.skipSecondaryOnDamageMode === true) {
        if (finalAmt > 0) affectedTargetIds.push(tid);
        continue;
      }
    }

    const blocksSecondary = saveSucceeded && (params.saveEffect === 'negates' || params.saveEffect === 'half');
    if (blocksSecondary) {
      if (targetDamaged) {
        affectedTargetIds.push(tid);
      }
      if (params.logOnSecondaryResisted !== undefined) {
        runningState = addMessage(
          runningState,
          params.logOnSecondaryResisted(tName, saveTotal),
          MessageLogCategory.CombatMiss
        );
      }
      continue;
    }

    affectedTargetIds.push(tid);
    const sec = params.secondaryPayload;
    if (!sec) continue;

    if (sec.resolveCondition !== undefined) {
      const cond = sec.resolveCondition();
      runningState = applyConditionStatusPayload(runningState, params.attackerId, tid, {
        statusId: cond.statusId,
        displayName: cond.displayName,
        conditionId: cond.conditionId,
        durationRounds: cond.durationRounds,
        shouldEscalateCondition: cond.shouldEscalateCondition,
        ...(cond.grantedTags !== undefined ? { grantedTags: cond.grantedTags } : {}),
        ...(cond.isPermanent !== undefined ? { isPermanent: cond.isPermanent } : {})
      });
      runningState = addMessage(runningState, cond.logMessage(tName), MessageLogCategory.CombatHit);
    }
    if (sec.ongoingBurn !== undefined) {
      runningState = applyStatusEffect(
        runningState,
        tid,
        sec.ongoingBurn.statusId,
        sec.ongoingBurn.durationRounds,
        params.attackerId,
        undefined,
        {
          displayName: sec.ongoingBurn.displayName,
          replaceExisting: true,
          polarity: 'debuff',
          ongoingBurn: { damageDice: sec.ongoingBurn.damageDice, damageType: sec.ongoingBurn.damageType }
        }
      );
    }
    if (sec.resolveAbilityDamage !== undefined) {
      const ab = sec.resolveAbilityDamage();
      const lossRes = applyAbilityDamagePayload(runningState, params.attackerId, tid, ab.ability, ab.amount);
      runningState = lossRes.state;
      if (lossRes.appliedAmount > 0 && ab.logMessage !== undefined) {
        runningState = addMessage(
          runningState,
          ab.logMessage(tName, lossRes.appliedAmount),
          MessageLogCategory.CombatHit
        );
      }
    }
    if (sec.negativeLevels !== undefined && sec.negativeLevels > 0) {
      const tDnd = getDnD35EntityData(runningState, tid);
      runningState = setDnD35EntityData(runningState, tid, {
        ...tDnd,
        negativeLevels: (tDnd.negativeLevels ?? 0) + sec.negativeLevels
      });
    }
  }

  return { state: runningState, affectedTargetIds, savedTargetIds };
}
